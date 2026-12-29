import * as THREE from 'three';
import { resetDownedOperatorAnimator } from '../world/PropsAndModels';
import type { OperatorRig } from '../world/PropsAndModels';
import type { BotSystem } from './BotSystem';
import type { PlayerController } from './PlayerController';
import { FINISHERS, pickFinisher, type FinisherId, type FinisherVariant } from './finisherMoves';

/** Distância máxima (m) entre atacante e vítima de pé para iniciar a finalização. */
export const FINISHING_MAX_DISTANCE = 3.4;
/** Alvo nocautedo/caído pode ser finalizado de qualquer lado, com alcance maior. */
const FINISHING_DOWNED_DISTANCE = 4.2;
/** Fora do cone frontal de 62° do alvo conta como "pelas costas". */
const FINISHING_BEHIND_ANGLE = 62;
/** Colado e encarando o alvo: vale qualquer lado. */
const FINISHING_FRONT_DISTANCE = 2.9;
/** Muito colado: qualquer ângulo vale. */
const FINISHING_ALWAYS_DISTANCE = 2.0;
/** Folga extra entre atacante e vítima: evita corpos sobrepostos na animação. */
const FINISHER_SPACING = 1.18;
/** Duração da variação mais curta (as variações vão de 2,5 s a 4,0 s). */
export const FINISHING_DURATION = FINISHERS[0].duration;
/** Frame fatal da variação mais curta (ver `FinisherVariant.fatalTime`). */
export const FINISHING_FATAL_TIME = FINISHERS[0].fatalTime;

/** Alvo já normalizado para a timeline (bot do jogo ou jogador humano da LAN). */
export interface FinishingTargetRef {
  kind: 'bot' | 'player';
  id: string;
  name: string;
  position: THREE.Vector3;
  /** Yaw bruto de rede/simulação do alvo. */
  yaw: number;
  /** Vetor de frente real do alvo no mundo (unitário). */
  forwardX: number;
  forwardZ: number;
  downed: boolean;
  rig: OperatorRig;
  /** Rotação Y do rig que corresponde à orientação normal deste tipo de alvo. */
  rigYaw: number;
}

export interface FinishingMoveCallbacks {
  /** Executado no frame fatal: aplica o dano letal no alvo. */
  onFatal: (target: FinishingTargetRef) => void;
  /** Executado ao terminar a timeline (controle/câmera já restaurados). */
  onComplete?: () => void;
  /** Executado em cada disparo da animação (som/estampido da arma). */
  onShot?: (target: FinishingTargetRef, category: string) => void;
  /** Executado ao cancelar a timeline (a vítima online precisa ser solta). */
  onCancel?: (target: FinishingTargetRef) => void;
}

/**
 * Finalização furtiva (Finishing Move) estilo militar tático.
 *
 * Regras de ativação (permissivas de propósito, para funcionar em qualquer briga):
 *  - alvo de pé a no máximo 3,4 m, ou nocautedo/caído a até 4,2 m;
 *  - fora do cone frontal de 62° do alvo (pelas costas/lateral), OU
 *  - até 2,9 m encarando o alvo, OU ainda muito colado (2,0 m) de qualquer lado;
 *  - alvo nocautedo/caído aceita qualquer ângulo;
 *  - tecla N, botão caveira no mobile.
 *
 * São 5 variações de animação (faca, coronhada, cervical, derrubada brutal e
 * mata-leão), sorteadas a cada execução sem repetir a anterior. Cada uma tem
 * timeline, pose de atacante/vítima e câmera próprias, durando de 2,5 s a 4,0 s.
 *
 * A timeline trava o controle do jogador e a IA do alvo, alinha os dois por
 * âncoras (root motion), aplica dano letal no frame fatal e devolve a vítima
 * ao ragdoll antes de restaurar câmera/controle.
 */
export class FinishingMoveSystem {
  public active = false;
  public target: FinishingTargetRef | null = null;
  /** Variação em execução (null quando inativa). */
  public variant: FinisherVariant | null = null;

  private callbacks: FinishingMoveCallbacks | null = null;
  private lastVariantId: FinisherId | null = null;
  private t = 0;
  private fatalApplied = false;
  private released = false;
  private victimPos = new THREE.Vector3();
  private victimForwardX = 0;
  private victimForwardZ = 1;
  private victimRigYaw = 0;
  private attackerYaw = 0;
  private victimGroundY = 0;
  private camInit = false;
  private camPos = new THREE.Vector3();
  private camTarget = new THREE.Vector3();
  private lookTarget = new THREE.Vector3();
  private lookSmooth = new THREE.Vector3();
  /**
   * Consulta de colisão do cenário para a câmera cinematográfica.
   * Recebe origem (o par) e destino (a câmera) e devolve a distância livre.
   */
  public cameraClearDistance:
    | ((fromX: number, fromY: number, fromZ: number, toX: number, toY: number, toZ: number) => number)
    | null = null;
  /** Clarão de boca de cano da finalização armada. */
  private muzzleFlash: THREE.Mesh | null = null;
  private flashUntil = 0;
  private shotsFired = 0;

  public get time(): number {
    return this.t;
  }

  /** Nome da variação em execução (usado no killfeed). */
  public get variantLabel(): string | null {
    return this.variant ? this.variant.label : null;
  }

  /** Existe um alvo válido para finalizar agora? */
  public canStart(player: PlayerController, candidates: FinishingTargetRef[]): boolean {
    return !this.active && this.findTarget(player, candidates) !== null;
  }

  /**
   * Distância/ângulo válidos? A frente do alvo é um vetor unitário real do mundo,
   * e a frente do jogador é (-sin yaw, -cos yaw) — mesma convenção da câmera.
   */
  private isReachable(
    player: PlayerController,
    tx: number,
    tz: number,
    fx: number,
    fz: number,
    downed: boolean
  ): boolean {
    const dx = tx - player.position.x;
    const dz = tz - player.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.15) return false;
    if (dist > (downed ? FINISHING_DOWNED_DISTANCE : FINISHING_MAX_DISTANCE)) return false;
    // Nocautedo no chão ou muito colado: qualquer lado vale.
    if (downed || dist <= FINISHING_ALWAYS_DISTANCE) return true;

    const inv = 1 / dist;
    // "Pelas costas": o jogador está fora do cone frontal do alvo.
    const behindDot = (dx * fx + dz * fz) * inv;
    if (behindDot < Math.cos(THREE.MathUtils.degToRad(FINISHING_BEHIND_ANGLE))) return true;

    // De frente, mas colado e encarando o alvo: também vale (briga corpo a corpo).
    const pfx = -Math.sin(player.yaw);
    const pfz = -Math.cos(player.yaw);
    return dist <= FINISHING_FRONT_DISTANCE && dx * pfx + dz * pfz > 0.3 * dist;
  }

  /** Procura o alvo válido mais próximo; retorna null se não houver. */
  public findTarget(player: PlayerController, candidates: FinishingTargetRef[]): FinishingTargetRef | null {
    let best: FinishingTargetRef | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c) continue;
      if (
        !this.isReachable(player, c.position.x, c.position.z, c.forwardX, c.forwardZ, c.downed)
      ) {
        continue;
      }
      const dx = c.position.x - player.position.x;
      const dz = c.position.z - player.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < bestDist) {
        best = c;
        bestDist = dist;
      }
    }
    return best;
  }

  /**
   * Inicia a timeline no alvo válido; retorna false se não houver.
   * `forcedVariant` serve para testar/repetir uma variação específica.
   */
  public tryStart(
    player: PlayerController,
    candidates: FinishingTargetRef[],
    bots: BotSystem,
    callbacks: FinishingMoveCallbacks,
    forcedVariant?: FinisherId
  ): boolean {
    if (this.active) return false;
    const best = this.findTarget(player, candidates);
    if (!best) return false;

    const variant =
      (forcedVariant ? FINISHERS.find((f) => f.id === forcedVariant) : null) ??
      pickFinisher(this.lastVariantId);

    this.active = true;
    this.target = best;
    this.callbacks = callbacks;
    this.variant = variant;
    this.lastVariantId = variant.id;
    this.t = 0;
    this.fatalApplied = false;
    this.released = false;
    this.victimPos.copy(best.position);
    // A vítima nocauteada chega com a pose do animador de rastejo (torso baixo e
    // pernas recolhidas). Sem resetar, o corpo parecia "dentro das pernas" e pequeno.
    resetDownedOperatorAnimator(best.rig, true);
    best.rig.group.scale.set(1, 1, 1);
    best.rig.torso.position.y = 0.78;
    best.rig.leftLeg.position.y = 0.78;
    best.rig.rightLeg.position.y = 0.78;
    best.rig.torso.rotation.set(0, 0, 0);
    best.rig.head.rotation.set(0, 0, 0);
    best.rig.leftArm.rotation.set(0, 0, 0);
    best.rig.rightArm.rotation.set(0, 0, 0);
    best.rig.leftForearm.rotation.set(0, 0, 0);
    best.rig.rightForearm.rotation.set(0, 0, 0);
    best.rig.leftLeg.rotation.set(0, 0, 0);
    best.rig.rightLeg.rotation.set(0, 0, 0);
    best.rig.leftShin.rotation.set(0, 0, 0);
    best.rig.rightShin.rotation.set(0, 0, 0);
    this.victimForwardX = best.forwardX;
    this.victimForwardZ = best.forwardZ;
    this.victimRigYaw = best.rigYaw;
    this.victimGroundY = this.victimPos.y;
    // Yaw do atacante para encarar a mesma direção da vítima (frente = -sin/-cos).
    this.attackerYaw = Math.atan2(-best.forwardX, -best.forwardZ);

    // Motion warping: atacante ancorado atrás da vítima, olhando na mesma direção.
    const anchor = (best.downed ? 1.15 : 1.0) * variant.anchorStart * FINISHER_SPACING;
    player.position.set(
      this.victimPos.x - best.forwardX * anchor,
      this.victimPos.y,
      this.victimPos.z - best.forwardZ * anchor
    );
    player.velocity.set(0, 0, 0);
    player.yaw = this.attackerYaw;
    player.targetYaw = player.yaw;
    player.pitch = -0.06;
    player.targetPitch = -0.06;
    player.stance = 'stand';
    player.isSliding = false;
    player.isSprinting = false;
    // Arma na mão: usa a do jogador se for da mesma categoria da variação.
    const weaponId =
      player.getActiveWeaponCategory() === variant.weapon.category
        ? player.getActiveWeaponId()
        : variant.weapon.fallbackId;
    player.enterFinishingMove(weaponId);
    this.ensureMuzzleFlash(player.getThirdPersonWeaponMount());
    this.shotsFired = 0;
    this.flashUntil = 0;

    if (best.kind === 'bot') bots.finishingBotId = best.id;
    this.camInit = false;
    return true;
  }

  /** Avança a timeline; chamado a cada frame enquanto ativa. */
  public update(delta: number, player: PlayerController, bots: BotSystem, camera: THREE.PerspectiveCamera): void {
    if (!this.active || !this.target || !this.variant) return;
    const victim = this.target;
    const variant = this.variant;
    const duration = variant.duration;
    this.t += delta;
    const t = Math.min(this.t, duration);
    const n = t / duration;

    if (!this.fatalApplied && t >= variant.fatalTime) {
      this.fatalApplied = true;
      this.callbacks?.onFatal(victim);
    }

    // Disparos da animação: clarão no cano + estampido.
    while (this.shotsFired < variant.shotTimes.length && t >= variant.shotTimes[this.shotsFired]) {
      this.shotsFired++;
      if (this.muzzleFlash) {
        this.muzzleFlash.visible = true;
        this.muzzleFlash.rotation.z = Math.random() * Math.PI;
        const s = 0.85 + Math.random() * 0.5;
        this.muzzleFlash.scale.set(s, s, s);
        this.flashUntil = t + 0.07;
      }
      this.callbacks?.onShot?.(victim, variant.weapon.category);
    }
    if (this.muzzleFlash && this.muzzleFlash.visible && t > this.flashUntil) {
      this.muzzleFlash.visible = false;
    }

    // Fase de aproximação: da âncora inicial até a distância de trabalho.
    const approach = smoothstep(0, duration * 0.16, t);
    const behind =
      (variant.anchorStart + (variant.anchorEnd - variant.anchorStart) * approach) * FINISHER_SPACING;
    player.position.set(
      this.victimPos.x - this.victimForwardX * behind,
      this.victimPos.y,
      this.victimPos.z - this.victimForwardZ * behind
    );
    player.velocity.set(0, 0, 0);
    player.applyFinishingAttackerPose(variant, t, this.victimRigYaw);

    const fall = smoothstep(variant.fallStart, variant.fallEnd, n);
    if (!this.released) {
      variant.victim(victim.rig, {
        t,
        duration,
        n,
        fall,
        x: this.victimPos.x,
        z: this.victimPos.z,
        groundY: this.victimGroundY,
        yaw: this.victimRigYaw,
      });
      if (t >= variant.releaseTime) {
        // Entrega a vítima ao ragdoll autoritativo do BotSystem (transição suave).
        // Alturas dos quadris voltam ao neutro para o ragdoll não herdar o ajoelhar.
        victim.rig.torso.position.y = 0.78;
        victim.rig.leftLeg.position.y = 0.78;
        victim.rig.rightLeg.position.y = 0.78;
        victim.rig.group.scale.set(1, 1, 1);
        victim.rig.group.rotation.set(0, this.victimRigYaw, 0, 'YXZ');
        if (victim.kind === 'bot') bots.finishingBotId = null;
        this.released = true;
      }
    }

    // Câmera cinematográfica: órbita automática ao redor do MEIO do par (os dois
    // corpos ficam sempre centralizados no quadro), começando em três-quartos na
    // frente da vítima e varrendo ~200° até o fim da animação. Nada de pé de
    // câmera fixo no perfil: o enquadramento muda o tempo todo.
    const cam = variant.camera;
    const sepX = player.position.x - this.victimPos.x;
    const sepZ = player.position.z - this.victimPos.z;
    const separation = Math.hypot(sepX, sepZ);
    const midX = this.victimPos.x + sepX * 0.5;
    const midZ = this.victimPos.z + sepZ * 0.5;
    // Direção vítima→atacante; +PI cai no lado do rosto da vítima.
    const pairYaw =
      separation > 0.05 ? Math.atan2(sepX, sepZ) : this.victimRigYaw + Math.PI;
    // Ease-in/out na varredura: gira devagar no golpe e acelera no clímax.
    const orbitN = n * n * (3 - 2 * n);
    const angle = pairYaw + Math.PI + cam.orbitStart + cam.orbitSweep * orbitN;
    // Dolly-in suave + grua: a câmera se afasta e sobe no meio, assenta no final.
    const baseRadius = cam.startRadius + (cam.endRadius - cam.startRadius) * n;
    const radius = baseRadius + 0.55 + separation * 0.3 + Math.sin(n * Math.PI) * 0.5;
    const crane = Math.sin(n * Math.PI) * 0.45;
    this.camTarget.set(
      midX + Math.sin(angle) * radius,
      this.victimGroundY +
        cam.startHeight +
        (cam.endHeight - cam.startHeight) * n +
        crane +
        0.1 +
        Math.sin(t * 1.6) * 0.02,
      midZ + Math.cos(angle) * radius
    );
    const floor = this.victimGroundY + 1.0;
    if (this.camTarget.y < floor) this.camTarget.y = floor;
    // Alvo no meio exato do par, na altura do peito: a animação fica centralizada no quadro
    // e o olhar desce junto com a queda da vítima (nunca abaixo do joelho).
    this.lookTarget.set(
      midX,
      this.victimGroundY + Math.max(0.6, cam.lookHeight - cam.lookDrop * fall) + 0.06,
      midZ
    );
    // Parede/obstáculo entre o par e a câmera: entra para dentro em vez de mostrar a parede.
    if (this.cameraClearDistance) {
      const dx = this.camTarget.x - this.lookTarget.x;
      const dy = this.camTarget.y - this.lookTarget.y;
      const dz = this.camTarget.z - this.lookTarget.z;
      const full = Math.hypot(dx, dy, dz);
      if (full > 0.001) {
        const clear = this.cameraClearDistance(
          this.lookTarget.x,
          this.lookTarget.y,
          this.lookTarget.z,
          this.camTarget.x,
          this.camTarget.y,
          this.camTarget.z
        );
        if (clear < full) {
          const k = Math.max(0.28, clear / full);
          this.camTarget.set(
            this.lookTarget.x + dx * k,
            Math.max(floor, this.lookTarget.y + dy * k),
            this.lookTarget.z + dz * k
          );
        }
      }
    }
    if (!this.camInit) {
      // Entrada cinematográfica: parte de onde a câmera do jogador estava (ombro) e voa
      // até a órbita, sem corte seco no primeiro frame.
      this.camPos.copy(camera.position);
      this.lookSmooth.copy(this.lookTarget);
      this.camInit = true;
    }
    // Perseguição mais rápida no primeiro meio segundo e constante depois (órbita suave).
    const followRate = this.t < 0.55 ? 16 : 10;
    this.camPos.lerp(this.camTarget, 1 - Math.exp(-followRate * delta));
    if (this.camPos.y < floor) this.camPos.y = floor;
    this.lookSmooth.lerp(this.lookTarget, 1 - Math.exp(-14 * delta));
    // Pancada da câmera no frame fatal (aplicada só na posição final, sem contaminar a órbita).
    let shakeX = 0;
    let shakeY = 0;
    let shakeZ = 0;
    const sinceFatal = this.t - variant.fatalTime;
    if (sinceFatal > 0 && sinceFatal < 0.22) {
      const decay = 1 - sinceFatal / 0.22;
      const amp = cam.shake * decay;
      const ph = sinceFatal * 120;
      shakeX = Math.sin(ph) * amp;
      shakeY = Math.cos(ph * 1.37) * amp * 0.8;
      shakeZ = Math.sin(ph * 0.83) * amp;
    }
    camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z + shakeZ);
    camera.lookAt(this.lookSmooth);
    camera.fov = THREE.MathUtils.damp(camera.fov, 58, 5, delta);
    camera.updateProjectionMatrix();

    if (this.t >= duration) {
      this.finish(player, bots);
    }
  }

  /** Cancela a finalização (ex.: dano de terceiro antes do frame fatal). */
  public cancel(player: PlayerController, bots: BotSystem): void {
    if (!this.active) return;
    const victim = this.target;
    if (victim && victim.kind === 'bot' && !this.released) bots.finishingBotId = null;
    if (victim) {
      this.restoreVictimPose(victim);
      this.callbacks?.onCancel?.(victim);
    }
    if (this.muzzleFlash) this.muzzleFlash.visible = false;
    this.target = null;
    this.active = false;
    this.variant = null;
    this.released = false;
    this.fatalApplied = false;
    this.callbacks = null;
    player.exitFinishingMove();
  }

  private finish(player: PlayerController, bots: BotSystem): void {
    if (this.muzzleFlash) this.muzzleFlash.visible = false;
    if (!this.released) {
      if (this.target && this.target.kind === 'bot') bots.finishingBotId = null;
      this.released = true;
    }
    this.active = false;
    this.target = null;
    this.variant = null;
    this.callbacks?.onComplete?.();
    this.callbacks = null;
    player.exitFinishingMove();
  }

  /** Cria (uma vez) o clarão de boca de cano preso ao rig do atacante. */
  private ensureMuzzleFlash(mount: THREE.Object3D): void {
    if (this.muzzleFlash) {
      // A troca de arma limpa os filhos do weaponMount: reprende o clarão.
      if (this.muzzleFlash.parent !== mount) mount.add(this.muzzleFlash);
      this.muzzleFlash.visible = false;
      return;
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffd59a, transparent: true, opacity: 0.95 })
    );
    // weaponMount fica na munheca direita, com +Z apontando para o cano.
    mesh.position.set(0, 0.04, 0.46);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mount.add(mesh);
    this.muzzleFlash = mesh;
  }

  private restoreVictimPose(victim: FinishingTargetRef): void {
    victim.rig.group.position.copy(victim.position);
    victim.rig.group.scale.set(1, 1, 1);
    victim.rig.group.rotation.set(0, this.victimRigYaw, 0, 'YXZ');
    victim.rig.torso.position.y = 0.78;
    victim.rig.torso.rotation.set(0, 0, 0);
    victim.rig.head.rotation.set(0, 0, 0);
    victim.rig.leftArm.rotation.set(0, 0, 0);
    victim.rig.rightArm.rotation.set(0, 0, 0);
    victim.rig.leftForearm.rotation.set(0, 0, 0);
    victim.rig.rightForearm.rotation.set(0, 0, 0);
    victim.rig.leftLeg.rotation.set(0, 0, 0);
    victim.rig.rightLeg.rotation.set(0, 0, 0);
    victim.rig.leftShin.rotation.set(0, 0, 0);
    victim.rig.rightShin.rotation.set(0, 0, 0);
    victim.rig.leftLeg.position.y = 0.78;
    victim.rig.rightLeg.position.y = 0.78;
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
