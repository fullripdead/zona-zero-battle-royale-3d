import * as THREE from 'three';
import { resolveCamoStyle, resolveSkinPalette, WEAPONS } from '../constants';
import { GameMode, RemotePlayerNetState } from '../types';
import type { FinishingTargetRef } from './FinishingMoveSystem';
import { RagdollSystem } from './RagdollSystem';
import { groundHeightAt } from '../world/Terrain';
import { setSubtreeVisible } from '../graphics/subtreeVisibility';
import {
  applyDownedOperatorPose,
  attachWeaponToOperatorRig,
  createNameplateSprite,
  createOperatorModel,
  resetDownedOperatorAnimator,
  updateDownedOperatorGetUp,
  OperatorRig,
} from '../world/PropsAndModels';
import type { MapWorld } from '../world/MapBuilder';

interface RemoteAvatar {
  state: RemotePlayerNetState;
  rig: OperatorRig;
  nameSprite: THREE.Sprite | null;
  position: THREE.Vector3;
  netPos: THREE.Vector3;
  netVel: THREE.Vector3;
  lastNetAt: number;
  lastServerTs: number;
  yaw: number;
  walkPhase: number;
  idlePhase: number;
  currentSpeed: number;
  prevSpeed: number;
  stopBrakeTimer: number;
  stopBrakeStrength: number;
  stopBrakeSide: number;
  appearanceKey: string;
  equippedWeaponKey: string;
  wasAlive: boolean;
  ragdollActive: boolean;
  ragdollTtl: number;
}

function remoteAppearanceKey(ps: RemotePlayerNetState): string {
  const cs = ps.customSkin;
  return `${ps.skinId}|${cs ? `${cs.primary}_${cs.secondary}_${cs.accent}` : ''}`;
}

/**
 * Renderiza e interpola outros jogadores humanos conectados via Multiplayer LAN,
 * com modelo articulado, arma equipada, placa com nome e detecção de acerto/headshot.
 */
export class RemotePlayerManager {
  public avatars = new Map<string, RemoteAvatar>();
  /** Jogador remoto congelado por uma finalização local (pose controlada pelo FinishingMoveSystem). */
  public frozenPlayerId: string | null = null;
  private tmpCenter = new THREE.Vector3();
  private readonly seenIds = new Set<string>();
  private tmpToTarget = new THREE.Vector3();
  private tmpClosest = new THREE.Vector3();
  private tmpHitPoint = new THREE.Vector3();
  private ragdoll: RagdollSystem | null = null;
  private ragdollIds = new Set<string>();
  /**
   * Piso real (terreno, laje, andar ou rampa) sob mãos/joelhos do nocauteado.
   * Sem raycast de balas (que amostra o terreno a cada 3 m e fazia o corpo afundar).
   */
  private readonly sampleDownedGround = (x: number, z: number, fromY: number): number => {
    if (!this.world) return groundHeightAt(x, z);
    return this.world.getSupportHeight(x, z, fromY).y;
  };

  constructor(
    private scene: THREE.Scene,
    private world?: MapWorld
  ) {}

  /** Ragdoll físico compartilhado do jogo: operadores remotos também caem com física. */
  public setRagdollSystem(system: RagdollSystem): void {
    this.ragdoll = system;
  }

  private releaseAvatarRagdoll(av: RemoteAvatar, id: string): void {
    if (!av.ragdollActive) return;
    this.ragdoll?.release(`rp_${id}`);
    this.ragdollIds.delete(`rp_${id}`);
    av.ragdollActive = false;
    av.ragdollTtl = 0;
  }

  /** Monta o boneco com o uniforme escolhido pelo jogador (igual em todos os aparelhos). */
  private buildRemoteRig(
    ps: RemotePlayerNetState,
    isTeammate: boolean
  ): { rig: OperatorRig; nameSprite: THREE.Sprite | null } {
    const palette = resolveSkinPalette(
      ps.skinId,
      ps.customSkin
        ? { primary: ps.customSkin.primary, secondary: ps.customSkin.secondary, accent: ps.customSkin.accent }
        : null
    );
    const rig = createOperatorModel(palette);
    rig.weaponMount.visible = false;
    // Só aliados têm nome na cabeça; inimigos ficam sem etiqueta.
    const nameSprite = isTeammate ? createNameplateSprite(ps.name, 'ally') : null;
    if (nameSprite) {
      nameSprite.position.set(0, 2.28, 0);
      rig.group.add(nameSprite);
    }
    return { rig, nameSprite };
  }

  /** Recria o boneco quando o outro jogador troca de uniforme/cor personalizada. */
  private rebuildAvatarRig(av: RemoteAvatar, ps: RemotePlayerNetState, isTeammate: boolean): void {
    this.releaseAvatarRagdoll(av, ps.id);
    resetDownedOperatorAnimator(av.rig);
    if (av.nameSprite) {
      av.rig.group.remove(av.nameSprite);
      const mat = av.nameSprite.material as THREE.SpriteMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    const { rig, nameSprite } = this.buildRemoteRig(ps, isTeammate);
    rig.group.position.copy(av.rig.group.position);
    rig.group.rotation.copy(av.rig.group.rotation);
    rig.group.visible = av.rig.group.visible;
    rig.parachute.visible = av.rig.parachute.visible;
    this.scene.remove(av.rig.group);
    this.scene.add(rig.group);
    av.rig = rig;
    av.nameSprite = nameSprite;
    av.equippedWeaponKey = '';
  }

  public clear(): void {
    for (const av of this.avatars.values()) {
      this.scene.remove(av.rig.group);
    }
    for (const id of [...this.ragdollIds]) this.ragdoll?.release(id);
    this.ragdollIds.clear();
    this.avatars.clear();
  }

  public getAvatarPosition(id: string): THREE.Vector3 | null {
    const av = this.avatars.get(id);
    return av ? av.position : null;
  }

  public getAvatarName(id: string): string | null {
    const av = this.avatars.get(id);
    return av ? av.state.name : null;
  }

  public getAvatarYaw(id: string): number {
    const av = this.avatars.get(id);
    return av ? av.yaw : 0;
  }

  /** Alvos humanos válidos para finalização (inimigos vivos a pé). */
  public getFinishingTargets(localTeamId: number, mode: GameMode): FinishingTargetRef[] {
    const out: FinishingTargetRef[] = [];
    for (const av of this.avatars.values()) {
      const ps = av.state;
      if (!ps.alive || ps.phase !== 'GROUND' || ps.vehicleId) continue;
      if (mode !== 'solo' && ps.teamId === localTeamId) continue;
      out.push({
        kind: 'player',
        id: ps.id,
        name: ps.name,
        position: av.position,
        yaw: av.yaw,
        // Jogadores remotos usam a convenção de câmera: frente = (-sin, -cos).
        forwardX: -Math.sin(av.yaw),
        forwardZ: -Math.cos(av.yaw),
        downed: Boolean(ps.isDowned),
        rig: av.rig,
        rigYaw: av.yaw + Math.PI,
      });
    }
    return out;
  }

  public applyRagdollImpulse(playerId: string, dir: THREE.Vector3, force: number): void {
    this.ragdoll?.applyImpulse(`rp_${playerId}`, dir, force);
  }

  public getRemoteStates(): RemotePlayerNetState[] {
    const arr: RemotePlayerNetState[] = [];
    for (const av of this.avatars.values()) {
      arr.push(av.state);
    }
    return arr;
  }

  public syncPlayers(
    players: RemotePlayerNetState[],
    localPlayerId: string | null,
    localTeamId: number,
    mode: GameMode,
    dt: number
  ): void {
    const seen = this.seenIds;
    seen.clear();
    const now = performance.now();

    for (let i = 0; i < players.length; i++) {
      const ps = players[i];
      if (ps.id === localPlayerId) continue;
      seen.add(ps.id);

      let av = this.avatars.get(ps.id);
      if (!av) {
        const isTeammate = mode !== 'solo' && ps.teamId === localTeamId;
        const { rig, nameSprite } = this.buildRemoteRig(ps, isTeammate);
        rig.group.position.set(ps.x, ps.y, ps.z);
        this.scene.add(rig.group);

        av = {
          state: ps,
          rig,
          nameSprite,
          position: new THREE.Vector3(ps.x, ps.y, ps.z),
          netPos: new THREE.Vector3(ps.x, ps.y, ps.z),
          netVel: new THREE.Vector3(ps.vx || 0, ps.vy || 0, ps.vz || 0),
          lastNetAt: now,
          lastServerTs: ps.ts || 0,
          yaw: ps.yaw,
          walkPhase: 0,
          idlePhase: Math.random() * 6.28,
          currentSpeed: 0,
          prevSpeed: 0,
          stopBrakeTimer: 0,
          stopBrakeStrength: 0,
          stopBrakeSide: 1,
          appearanceKey: remoteAppearanceKey(ps),
          equippedWeaponKey: '',
          wasAlive: ps.alive,
          ragdollActive: false,
          ragdollTtl: 0,
        };
        this.avatars.set(ps.id, av);
      } else {
        const isFreshPacket =
          (ps.ts && ps.ts !== av.lastServerTs) ||
          Math.abs(ps.x - av.netPos.x) > 0.001 ||
          Math.abs(ps.y - av.netPos.y) > 0.001 ||
          Math.abs(ps.z - av.netPos.z) > 0.001;
        av.state = ps;
        if (isFreshPacket) {
          av.netPos.set(ps.x, ps.y, ps.z);
          av.netVel.set(ps.vx || 0, ps.vy || 0, ps.vz || 0);
          av.lastNetAt = now;
          if (ps.ts) av.lastServerTs = ps.ts;
        }
        const nextAppearanceKey = remoteAppearanceKey(ps);
        if (nextAppearanceKey !== av.appearanceKey) {
          av.appearanceKey = nextAppearanceKey;
          const isTeammate = mode !== 'solo' && ps.teamId === localTeamId;
          this.rebuildAvatarRig(av, ps, isTeammate);
        }
      }

      // Morte de jogador remoto: o corpo cai com ragdoll físico (igual ao offline).
      if (!ps.alive && av.wasAlive) {
        av.wasAlive = false;
        if (ps.phase !== 'PLANE' && this.ragdoll && !av.ragdollActive) {
          setSubtreeVisible(av.rig.group, true);
          av.rig.parachute.visible = false;
          av.rig.group.position.copy(av.position);
          av.rig.group.rotation.set(0, av.yaw + Math.PI, 0);
          av.rig.group.visible = true;
          av.rig.group.updateMatrixWorld(true);
          const ok = this.ragdoll.start(`rp_${ps.id}`, av.rig, {
            vx: (Math.random() - 0.5) * 1.6,
            vy: 1.2,
            vz: (Math.random() - 0.5) * 1.6,
            groundY: groundHeightAt(av.position.x, av.position.z),
          });
          if (ok) {
            av.ragdollActive = true;
            av.ragdollTtl = 7.0;
            this.ragdollIds.add(`rp_${ps.id}`);
          }
        }
      } else if (ps.alive && !av.wasAlive) {
        av.wasAlive = true;
        this.releaseAvatarRagdoll(av, ps.id);
      }
      if (av.ragdollActive) {
        av.ragdollTtl -= dt;
        if (av.ragdollTtl <= 0) this.releaseAvatarRagdoll(av, ps.id);
      }

      const prevX = av.position.x;
      const prevZ = av.position.z;
      // Corpo morto em ragdoll: a posição vem da física, não do servidor.
      if (av.ragdollActive && this.ragdoll) {
        this.ragdoll.getPosition(`rp_${ps.id}`, av.position);
      } else {
      // Dead-reckoning suave limitado a 120ms para eliminar engasgos entre snapshots sem atravessar paredes
      const ageSec = Math.min(0.12, Math.max(0, (now - av.lastNetAt) / 1000));
      const targetX = av.netPos.x + av.netVel.x * ageSec;
      const targetY = av.netPos.y + av.netVel.y * ageSec * 0.5;
      const targetZ = av.netPos.z + av.netVel.z * ageSec;

      const errSq =
        (targetX - av.position.x) ** 2 +
        (targetY - av.position.y) ** 2 +
        (targetZ - av.position.z) ** 2;

      if (errSq > 144) {
        // Teleporte real (ex: saída de avião/veículo distante)
        av.position.set(targetX, targetY, targetZ);
        av.yaw = ps.yaw;
      } else {
        const dampRate = errSq > 4 ? 22 : 16;
        av.position.x = THREE.MathUtils.damp(av.position.x, targetX, dampRate, dt);
        av.position.y = THREE.MathUtils.damp(av.position.y, targetY, dampRate, dt);
        av.position.z = THREE.MathUtils.damp(av.position.z, targetZ, dampRate, dt);

        const yawDiff = Math.atan2(Math.sin(ps.yaw - av.yaw), Math.cos(ps.yaw - av.yaw));
        av.yaw += yawDiff * (1 - Math.exp(-18 * Math.max(0.008, dt)));
      }
      }

      // Oculta completamente o boneco quando dentro de qualquer veículo para não aparecer do lado de fora
      const visible = (ps.alive && ps.phase !== 'PLANE' && !ps.vehicleId) || av.ragdollActive;
      av.rig.group.visible = visible;
      if (!visible) {
        av.rig.parachute.visible = false;
        resetDownedOperatorAnimator(av.rig, true);
        continue;
      }

      av.rig.parachute.visible = ps.phase === 'PARACHUTE';

      // Congelado por uma finalização: posição/pose são dirigidas pelo atacante.
      if (this.frozenPlayerId === ps.id) continue;

      const camo = resolveCamoStyle(
        ps.camoId,
        ps.customCamo
          ? { color: ps.customCamo.color, metalness: ps.customCamo.metalness, roughness: ps.customCamo.roughness }
          : null
      );
      const weaponKey = `${ps.weaponDefId}|${camo.color}_${camo.metalness}_${camo.roughness}`;
      if (weaponKey !== av.equippedWeaponKey) {
        av.equippedWeaponKey = weaponKey;
        attachWeaponToOperatorRig(av.rig, ps.weaponDefId || null, [], camo);
      }

      const movedDist = Math.hypot(av.position.x - prevX, av.position.z - prevZ);
      const speed = dt > 0.001 ? movedDist / dt : 0;
      av.currentSpeed = THREE.MathUtils.damp(av.currentSpeed, speed, 12, dt);
      av.walkPhase += movedDist * 2.1;

      av.rig.group.position.copy(av.position);
      av.rig.group.rotation.set(0, av.yaw + Math.PI, 0);

      const isDowned = Boolean(ps.isDowned);
      const isSliding = Boolean(ps.isSliding) && !isDowned;
      const isCrouched = ps.stance === 'crouch';
      const isProne = ps.stance === 'prone';
      // Inclinação lateral (lean Q/E) visível para os outros jogadores
      const leanAmount = THREE.MathUtils.clamp(ps.lean || 0, -1, 1) * (isDowned ? 0 : 1);

      // Frenagem de corrida estilo TLOU2 nos jogadores remotos
      if (!isDowned && !isSliding && !isProne && av.prevSpeed > 3.8 && av.currentSpeed < av.prevSpeed - 0.85 && av.currentSpeed < 2.2 && av.stopBrakeTimer <= 0.04) {
        av.stopBrakeTimer = 0.42;
        av.stopBrakeStrength = THREE.MathUtils.clamp((av.prevSpeed - 3.0) / 5.0, 0.35, 1.0);
        av.stopBrakeSide = Math.sin(av.walkPhase) >= 0 ? 1 : -1;
      }
      if (av.currentSpeed > 3.2 || isSliding) {
        av.stopBrakeTimer = Math.max(0, av.stopBrakeTimer - dt * 4.0);
      } else if (av.stopBrakeTimer > 0) {
        av.stopBrakeTimer = Math.max(0, av.stopBrakeTimer - dt);
      }
      av.prevSpeed = THREE.MathUtils.damp(av.prevSpeed, av.currentSpeed, 8, dt);

      const brakeP = av.stopBrakeTimer > 0 ? 1 - av.stopBrakeTimer / 0.42 : 0;
      const brakeCurve = av.stopBrakeTimer > 0 ? Math.sin(brakeP * Math.PI) * Math.pow(1 - brakeP, 0.4) * av.stopBrakeStrength : 0;
      const brakeFollow = av.stopBrakeTimer > 0 ? Math.sin(brakeP * Math.PI * 1.35) * (1 - brakeP) * av.stopBrakeStrength : 0;

      const moveFactor = isDowned ? 0 : THREE.MathUtils.clamp(av.currentSpeed / 6.2, 0, 1);
      const swing = Math.sin(av.walkPhase) * (ps.isSprinting ? 0.8 : 0.56) * moveFactor;
      const lLegBrake = av.stopBrakeSide > 0 ? -0.42 * brakeCurve : 0.32 * brakeCurve;
      const rLegBrake = av.stopBrakeSide > 0 ? 0.32 * brakeCurve : -0.42 * brakeCurve;

      // Nocauteado (jogador remoto/LAN): mesma pose e animações do bot nocauteado.
      if (isDowned) {
        applyDownedOperatorPose(av.rig, dt, 14, {
          moving: av.currentSpeed > 0.2,
          groundSampler: this.sampleDownedGround,
        });
      } else if (updateDownedOperatorGetUp(av.rig, dt, this.sampleDownedGround)) {
        // Animação de levantar (1 s) controla a pose antes de devolver ao estado normal.
      } else {
      av.rig.leftLeg.position.y = THREE.MathUtils.damp(
        av.rig.leftLeg.position.y,
        isProne ? 0.24 : isSliding ? 0.38 : isCrouched ? 0.56 : 0.78 - brakeCurve * 0.075,
        20,
        dt
      );
      av.rig.rightLeg.position.y = THREE.MathUtils.damp(
        av.rig.rightLeg.position.y,
        isDowned ? 0.34 : isProne ? 0.24 : isSliding ? 0.41 : isCrouched ? 0.56 : 0.78 - brakeCurve * 0.075,
        20,
        dt
      );
      av.rig.leftLeg.rotation.x = THREE.MathUtils.damp(
        av.rig.leftLeg.rotation.x,
        isDowned ? -1.15 : isProne ? 1.5 : isSliding ? -0.22 : isCrouched ? -0.58 + swing * 0.65 : swing + lLegBrake,
        20,
        dt
      );
      av.rig.rightLeg.rotation.x = THREE.MathUtils.damp(
        av.rig.rightLeg.rotation.x,
        isDowned ? 0.85 : isProne ? 1.42 : isSliding ? -1.52 : isCrouched ? -0.58 - swing * 0.65 : -swing + rLegBrake,
        20,
        dt
      );
      // Quadril inclina junto com o tronco no lean Q/E: sem descolar a cintura das pernas
      const hipLeanZ = isProne || isDowned ? 0 : leanAmount * 0.16;
      av.rig.leftLeg.rotation.z = THREE.MathUtils.damp(av.rig.leftLeg.rotation.z, (isSliding ? -1.16 : 0.03 * (1 - moveFactor)) + hipLeanZ, 18, dt);
      av.rig.rightLeg.rotation.z = THREE.MathUtils.damp(av.rig.rightLeg.rotation.z, (isSliding ? 0.08 : -0.03 * (1 - moveFactor)) + hipLeanZ, 18, dt);

      const lKneeWalk = Math.max(0, -Math.cos(av.walkPhase)) * (ps.isSprinting ? 1.0 : 0.78) * moveFactor;
      const rKneeWalk = Math.max(0, Math.cos(av.walkPhase)) * (ps.isSprinting ? 1.0 : 0.78) * moveFactor;
      av.rig.leftShin.rotation.x = THREE.MathUtils.damp(
        av.rig.leftShin.rotation.x,
        isDowned ? 0.55 : isProne ? 0.16 : isSliding ? 1.58 : isCrouched ? 0.95 + lKneeWalk * 0.4 : lKneeWalk + brakeCurve * 0.48,
        20,
        dt
      );
      av.rig.rightShin.rotation.x = THREE.MathUtils.damp(
        av.rig.rightShin.rotation.x,
        isDowned ? 0.95 : isProne ? 0.2 : isSliding ? 0.86 : isCrouched ? 0.95 + rKneeWalk * 0.4 : rKneeWalk + brakeCurve * 0.48,
        20,
        dt
      );

      const strideBounceY = -Math.abs(Math.sin(av.walkPhase)) * (ps.isSprinting ? 0.048 : 0.024) * moveFactor;
      // Respiração e balanço lateral: dá vida ao jogador parado e naturalidade ao andar
      av.idlePhase += dt;
      const idleK = 1 - moveFactor;
      const breath = Math.sin(av.idlePhase * 1.55) * idleK;
      const walkSwayX = Math.sin(av.walkPhase) * 0.016 * moveFactor;
      const walkRoll = Math.sin(av.walkPhase) * 0.036 * moveFactor;
      const groundedStand = !isDowned && !isProne && !isSliding;
      const targetTorsoY = isDowned
        ? 0.40
        : isProne
          ? 0.22
          : isSliding
            ? 0.40
            : isCrouched
              ? 0.54
              : 0.78 + strideBounceY - brakeCurve * 0.08 + breath * 0.006;
      const targetTorsoPitch = isDowned
        ? 0.42
        : isProne
          ? 1.3
          : isSliding
            ? -0.78
            : isCrouched
              ? 0.28
              : ps.isSprinting
                ? 0.24
                : moveFactor > 0.15
                  ? 0.11 * moveFactor
                  : 0.03 + brakeFollow * 0.22;
      av.rig.torso.position.y = THREE.MathUtils.damp(av.rig.torso.position.y, targetTorsoY, 18, dt);
      av.rig.torso.rotation.x = THREE.MathUtils.damp(av.rig.torso.rotation.x, targetTorsoPitch, 18, dt);
      av.rig.torso.rotation.y = THREE.MathUtils.damp(
        av.rig.torso.rotation.y,
        isSliding ? -0.26 : Math.sin(av.walkPhase) * (ps.isSprinting ? 0.13 : 0.06) * moveFactor + brakeCurve * 0.12 * av.stopBrakeSide,
        16,
        dt
      );
      av.rig.torso.rotation.z = THREE.MathUtils.damp(
        av.rig.torso.rotation.z,
        (isSliding ? 0.14 : 0) + leanAmount * 0.2 + (groundedStand ? walkRoll : 0),
        16,
        dt
      );
      av.rig.torso.position.x = THREE.MathUtils.damp(
        av.rig.torso.position.x,
        leanAmount * 0.04 + (groundedStand ? walkSwayX : 0),
        16,
        dt
      );

      av.rig.head.rotation.x = THREE.MathUtils.damp(
        av.rig.head.rotation.x,
        THREE.MathUtils.clamp(-ps.pitch + (isSliding ? 0.72 : -targetTorsoPitch * 0.5), -0.6, 0.98),
        18,
        dt
      );
      av.rig.head.rotation.y = THREE.MathUtils.damp(av.rig.head.rotation.y, isSliding ? 0.24 : 0, 18, dt);
      av.rig.head.rotation.z = THREE.MathUtils.damp(av.rig.head.rotation.z, -leanAmount * 0.22, 18, dt);

      const isOneHand = WEAPONS[ps.weaponDefId]?.category === 'pistol' || WEAPONS[ps.weaponDefId]?.category === 'melee';
      const isLowReady = ps.isSprinting && !ps.isAds && !isSliding;
      const sprintPump = Math.sin(av.walkPhase) * 0.15 * moveFactor;

      const rArm = isDowned
        ? 0.35
        : isSliding
          ? 0.42
          : ps.isAds
            ? -0.34 - targetTorsoPitch * 0.65
            : isLowReady
              ? -0.22 + sprintPump
              : -0.28 - targetTorsoPitch * 0.5 + brakeCurve * 0.14 + breath * 0.025;
      const lArm = isDowned
        ? 0.45
        : isSliding
          ? 1.62
          : isOneHand
            ? 0.08 - Math.sin(av.walkPhase) * 0.24 * moveFactor
            : ps.isAds
              ? -0.44 - targetTorsoPitch * 0.65
                              : isLowReady
                  ? -0.38 - sprintPump * 0.7
                  : -0.38 - targetTorsoPitch * 0.5 + brakeCurve * 0.14 + breath * 0.025;
      av.rig.rightArm.rotation.x = THREE.MathUtils.damp(av.rig.rightArm.rotation.x, rArm, 18, dt);
      av.rig.rightArm.rotation.y = THREE.MathUtils.damp(
        av.rig.rightArm.rotation.y,
        isSliding ? -0.22 : isLowReady && !isOneHand ? 0.32 : 0.1,
        18,
        dt
      );
      av.rig.leftArm.rotation.x = THREE.MathUtils.damp(av.rig.leftArm.rotation.x, lArm, 18, dt);
      av.rig.leftArm.rotation.y = THREE.MathUtils.damp(
        av.rig.leftArm.rotation.y,
        isSliding ? 0 : isOneHand ? -0.05 : isLowReady ? -0.5 : -0.44,
        18,
        dt
      );
      av.rig.leftArm.rotation.z = THREE.MathUtils.damp(
        av.rig.leftArm.rotation.z,
        isSliding ? 0.32 : isOneHand ? -0.08 : -0.16,
        16,
        dt
      );
      av.rig.rightArm.rotation.z = THREE.MathUtils.damp(
        av.rig.rightArm.rotation.z,
        isSliding ? 0.10 : isLowReady && !isOneHand ? 0.14 : 0.06,
        16,
        dt
      );
      av.rig.leftForearm.rotation.x = THREE.MathUtils.damp(
        av.rig.leftForearm.rotation.x,
        isSliding ? 0.24 : isOneHand ? -0.32 : ps.isAds ? -0.72 : -0.66,
        18,
        dt
      );
      av.rig.rightForearm.rotation.x = THREE.MathUtils.damp(
        av.rig.rightForearm.rotation.x,
        isSliding ? -0.64 : ps.isAds ? -0.66 : isLowReady && !isOneHand ? -0.48 : -0.70,
        16,
        dt
      );
      }
    }

    for (const [id, av] of this.avatars.entries()) {
      if (!seen.has(id)) {
        this.releaseAvatarRagdoll(av, id);
        this.scene.remove(av.rig.group);
        this.avatars.delete(id);
      }
    }
  }

  public raycastHit(
    prevPos: THREE.Vector3,
    dir: THREE.Vector3,
    stepDist: number,
    localTeamId: number,
    mode: GameMode,
    friendlyFire = false
  ): { playerId: string; dist: number; headshot: boolean; point: THREE.Vector3; ragdoll: boolean } | null {
    let bestId: string | null = null;
    let bestDist = Infinity;
    let bestHeadshot = false;
    let bestRagdoll = false;
    const rad = 0; // placeholder, set per avatar

    for (const av of this.avatars.values()) {
      const ps = av.state;
      const isDeadRagdoll = !ps.alive && av.ragdollActive;
      if (!isDeadRagdoll) {
        if (!ps.alive || ps.phase !== 'GROUND' || ps.vehicleId) continue;
        if (!friendlyFire && mode !== 'solo' && ps.teamId === localTeamId) continue;
      } else {
        if (!friendlyFire && mode !== 'solo' && ps.teamId === localTeamId) continue;
      }

      const rad = isDeadRagdoll ? 0.55 : 0.58;
      this.tmpCenter.set(av.position.x, av.position.y + (isDeadRagdoll ? 0 : 0.9), av.position.z);
      if (prevPos.distanceToSquared(this.tmpCenter) > (stepDist + 2.8) * (stepDist + 2.8)) continue;

      const maxH = isDeadRagdoll ? 0.55 : ps.isDowned ? 1.15 : ps.stance === 'prone' ? 0.8 : ps.isSliding ? 1.28 : ps.stance === 'crouch' ? 1.45 : 1.92;
      const minY = isDeadRagdoll ? -0.55 : -0.05;
      const ox = prevPos.x - av.position.x;
      const oz = prevPos.z - av.position.z;
      const a = dir.x * dir.x + dir.z * dir.z;

      let tEnter = -1;
      if (a < 1e-7) {
        if (ox * ox + oz * oz <= rad * rad) {
          if (Math.abs(dir.y) < 1e-6) {
            if (prevPos.y >= av.position.y + minY && prevPos.y <= av.position.y + maxH) tEnter = 0;
          } else {
            const ty0 = (av.position.y + minY - prevPos.y) / dir.y;
            const ty1 = (av.position.y + maxH - prevPos.y) / dir.y;
            const tMin = Math.max(0, Math.min(ty0, ty1));
            const tMax = Math.min(stepDist, Math.max(ty0, ty1));
            if (tMin <= tMax) tEnter = tMin;
          }
        }
      } else {
        const b = ox * dir.x + oz * dir.z;
        const c = ox * ox + oz * oz - rad * rad;
        const disc = b * b - a * c;
        if (disc >= 0) {
          const sqrtD = Math.sqrt(disc);
          const t0 = Math.max(0, (-b - sqrtD) / a);
          const t1 = Math.min(stepDist, (-b + sqrtD) / a);
          if (t0 <= t1) {
            if (Math.abs(dir.y) < 1e-6) {
              if (prevPos.y >= av.position.y + minY && prevPos.y <= av.position.y + maxH) tEnter = t0;
            } else {
              const ty0 = (av.position.y + minY - prevPos.y) / dir.y;
              const ty1 = (av.position.y + maxH - prevPos.y) / dir.y;
              const tMin = Math.max(t0, Math.min(ty0, ty1));
              const tMax = Math.min(t1, Math.max(ty0, ty1));
              if (tMin <= tMax) tEnter = tMin;
            }
          }
        }
      }

      if (tEnter >= 0 && tEnter < bestDist) {
        const hitY = prevPos.y + dir.y * tEnter;
        const relY = hitY - av.position.y;
        const isHead = isDeadRagdoll ? relY >= 0.35 : relY >= maxH - 0.52;
        bestId = ps.id;
        bestDist = tEnter;
        bestHeadshot = isHead;
        bestRagdoll = isDeadRagdoll;
        this.tmpHitPoint.copy(prevPos).addScaledVector(dir, tEnter);
      }
    }

    if (!bestId) return null;
    return { playerId: bestId, dist: bestDist, headshot: bestHeadshot, point: this.tmpHitPoint, ragdoll: bestRagdoll };
  }

  /** Lista autoritativa (servidor LAN) de quem embarca no helicóptero da Nuke */
  private nukeEvacIds: string[] = [];

  public setNukeEvacuees(ids: string[]): void {
    this.nukeEvacIds = ids;
  }

  public poseForNukeExfil(
    buyerTeamId: number,
    mode: GameMode,
    hideEnemies: boolean,
    placeAlly: (avatarIdx: number) => { pos: THREE.Vector3; yaw: number; seated: boolean }
  ): void {
    let allyIdx = 0;
    const evacIds = this.nukeEvacIds;
    for (const av of this.avatars.values()) {
      const isAlly =
        evacIds.length > 0
          ? evacIds.includes(av.state.id)
          : mode !== 'solo' && av.state.teamId === buyerTeamId && av.state.alive;
      if (isAlly) {
        const pose = placeAlly(allyIdx++);
        av.rig.group.visible = true;
        av.rig.parachute.visible = false;
        av.rig.group.position.copy(pose.pos);
        av.rig.group.rotation.set(0, pose.yaw + Math.PI, 0);
        if (pose.seated) {
          av.rig.torso.position.y = 0.62;
          av.rig.torso.rotation.set(0.06, 0, 0);
          av.rig.leftLeg.position.y = 0.56;
          av.rig.rightLeg.position.y = 0.56;
          av.rig.leftLeg.rotation.set(-1.18, 0, 0.08);
          av.rig.rightLeg.rotation.set(-1.18, 0, -0.08);
          av.rig.leftArm.rotation.set(-0.55, -0.25, -0.08);
          av.rig.rightArm.rotation.set(-0.62, 0.15, 0.06);
        }
      } else if (hideEnemies) {
        av.rig.group.visible = false;
      }
    }
  }
}
