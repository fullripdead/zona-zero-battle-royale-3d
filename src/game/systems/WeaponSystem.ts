import * as THREE from 'three';
import { RARITY_DAMAGE_MULT, WEAPONS } from '../constants';
import { GameMode, GrenadeType, PlayerInventory, Stance, WeaponCategory, WeaponInstance } from '../types';
import { MapWorld } from '../world/MapBuilder';
import { AudioSystem } from '../audio/AudioSystem';
import { BotAgent, BotImpact, BotSystem } from './BotSystem';
import { CreatureEntity, CreatureSystem } from './CreatureSystem';
import { ParticleSystem } from './ParticleSystem';
import { RemotePlayerManager } from './RemotePlayerManager';
import { VehicleSystem } from './VehicleSystem';

export interface RecoilImpulse {
  climbPitch: number;
  climbYaw: number;
  kickPitch: number;
  kickYaw: number;
  rollKick: number;
  recoveryRatio: number;
  recoveryRate: number;
  recoveryDelay: number;
  viewmodelKickZ: number;
  viewmodelKickPitch: number;
  viewmodelKickYaw: number;
}

interface ActiveProjectile {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  drop: number;
  distanceTraveled: number;
  maxRange: number;
  damage: number;
  headshotMult: number;
  weaponName: string;
  weaponCategory: WeaponCategory;
  suppressed: boolean;
  /** Quantos alvos extras a bala ainda atravessa (snipers = 1). */
  pierce?: number;
  /** Raio e dano da explosão (0 = projétil comum) */
  explosiveRadius?: number;
  explosiveDamage?: number;
}

interface ThrownGrenade {
  type: GrenadeType;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fuse: number;
  mesh: THREE.Mesh;
  remoteOwnerName?: string;
}

interface FireZone {
  pos: THREE.Vector3;
  radius: number;
  timer: number;
  tickAccum: number;
  remoteOwnerName?: string;
}

export interface LanShotHitReport {
  origin: THREE.Vector3;
  end: THREE.Vector3;
  weaponName: string;
  weaponCategory: WeaponCategory;
  suppressed: boolean;
  hitPlayerId?: string;
  hitBotId?: string;
  hitCreatureId?: string;
  damage?: number;
  headshot?: boolean;
}

export interface ProjectileHitContext {
  playerPos: THREE.Vector3;
  ignoreVehicleId?: string | null;
  lanMode?: boolean;
  localTeamId?: number;
  gameMode?: GameMode;
  /** Permite acertar aliados (bots e jogadores remotos). */
  friendlyFire?: boolean;
  remotePlayers?: RemotePlayerManager;
  creatures?: CreatureSystem;
  onLanHit?: (report: LanShotHitReport) => void;
  onHitFeedback: (kind: 'normal' | 'headshot' | 'kill', damageDealt: number) => void;
  onExplosionDamage: (center: THREE.Vector3, radius: number, maxDmg: number, killerName: string, weaponName: string) => void;
  onExplosionShake?: (center: THREE.Vector3) => void;
  onKill: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void;
  onCreatureKill?: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void;
}

/**
 * Sistema de Armas e Balística do Jogador:
 * - 14 armas em 6 categorias com recuo, cadência (RPM), dispersão e ADS
 * - Projéteis com velocidade + queda gravitacional (balística)
 * - Headshot multiplicador, Hitmarker & suporte a Multiplayer LAN autoritativo
 */
export class WeaponSystem {
  /**
   * Converte o projétil em impulso de ragdoll: 12 gauge arremessa o corpo inteiro,
   * sniper na cabeça joga o corpo no sentido do disparo (para longe do atirador).
   */
  private static buildBulletImpact(
    dir: THREE.Vector3,
    category: WeaponCategory,
    headshot: boolean
  ): BotImpact {
    if (category === 'shotgun') {
      return { dirX: dir.x, dirZ: dir.z, power: 1.35, kind: 'shotgun' };
    }
    if (headshot && category === 'sniper') {
      return { dirX: dir.x, dirZ: dir.z, power: 1.2, kind: 'sniperHead' };
    }
    return {
      dirX: dir.x,
      dirZ: dir.z,
      power: category === 'sniper' ? 1.1 : category === 'lmg' ? 1.05 : 1,
      kind: 'bullet',
    };
  }

  public projectiles: ActiveProjectile[] = [];
  public grenades: ThrownGrenade[] = [];
  public fireZones: FireZone[] = [];
  public fireCooldown = 0;
  public isReloading = false;
  public reloadTimer = 0;
  public reloadDuration = 1.5;

  // Estado de rajada e bloom estilo PUBG
  private burstShotCount = 0;
  private timeSinceShot = 1.0;
  private recoilBloom = 0;
  private spraySeed = Math.random() * Math.PI * 2;
  private lastFiredDefId = '';

  private grenadeGeo = new THREE.SphereGeometry(0.12, 8, 8);

  // Pools: projéteis e granadas são reaproveitados (zero "new" por tiro/granada).
  private projectilePool: ActiveProjectile[] = [];
  private grenadeMeshPool: THREE.Mesh[] = [];
  private grenadeMats = new Map<GrenadeType, THREE.MeshStandardMaterial>();

  // Vetores temporários reutilizáveis (zero GC no loop de balística)
  private tmpPrevPos = new THREE.Vector3();
  private tmpStepVec = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private tmpBotCenter = new THREE.Vector3();
  private tmpToBot = new THREE.Vector3();
  private tmpClosest = new THREE.Vector3();
  private tmpHitBotPoint = new THREE.Vector3();
  private tmpPierceStart = new THREE.Vector3();
  private tmpPierceEnd = new THREE.Vector3();
  private tmpCreatureCenter = new THREE.Vector3();
  private tmpHitCreaturePoint = new THREE.Vector3();
  private tmpNegDir = new THREE.Vector3();
  private tmpLanOrigin = new THREE.Vector3();
  private tmpLanEnd = new THREE.Vector3();
  // Base ortogonal da dispersão reaproveitada (zero alocação por disparo)
  private tmpOrthoRight = new THREE.Vector3();
  private tmpOrthoUp = new THREE.Vector3();
  private tmpUpRef = new THREE.Vector3();
  private tmpPelletDir = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    private world: MapWorld,
    private particles: ParticleSystem,
    private bots: BotSystem,
    private vehicles: VehicleSystem,
    private audio: AudioSystem
  ) {}

  public resetForMatch(): void {
    // Devolve projéteis e granadas ativos aos pools em vez de descartar os objetos.
    for (let i = 0; i < this.projectiles.length; i++) {
      this.projectilePool.push(this.projectiles[i]);
    }
    this.projectiles.length = 0;
    for (let i = 0; i < this.grenades.length; i++) {
      const g = this.grenades[i];
      this.scene.remove(g.mesh);
      this.grenadeMeshPool.push(g.mesh);
    }
    this.grenades.length = 0;
    this.fireZones.length = 0;
    this.fireCooldown = 0;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.resetSprayState();
  }

  public resetSprayState(): void {
    this.burstShotCount = 0;
    this.timeSinceShot = 1.0;
    this.recoilBloom = 0;
    this.spraySeed = Math.random() * Math.PI * 2;
  }

  public getNormalizedBloom(defId?: string): number {
    if (!defId) return 0;
    const def = WEAPONS[defId];
    if (!def || def.recoil.maxBloom <= 0) return 0;
    return THREE.MathUtils.clamp(this.recoilBloom / def.recoil.maxBloom, 0, 1);
  }

  public getEffectiveMagSize(wpn: WeaponInstance): number {
    const def = WEAPONS[wpn.defId];
    return wpn.attachments.includes('extended_mag') ? Math.ceil(def.magSize * 1.45) : def.magSize;
  }

  public startReload(inv: PlayerInventory): boolean {
    if (this.isReloading) return false;
    const wpn = inv.weapons[inv.activeSlot];
    if (!wpn) return false;
    const def = WEAPONS[wpn.defId];
    if (def.category === 'melee') return false;
    const maxMag = this.getEffectiveMagSize(wpn);
    if (wpn.ammoInMag >= maxMag) return false;
    if (inv.ammo[def.ammoType] <= 0) return false;

    this.isReloading = true;
    this.reloadDuration = def.reloadTime;
    this.reloadTimer = def.reloadTime;
    this.audio.playReload(def.reloadTime, wpn.defId);
    return true;
  }

  public cancelReload(): void {
    this.isReloading = false;
    this.reloadTimer = 0;
  }

  public tryFire(params: {
    inv: PlayerInventory;
    origin: THREE.Vector3;
    forward: THREE.Vector3;
    isAds: boolean;
    adsProgress?: number;
    moving: boolean;
    stance: Stance;
    grounded: boolean;
    inVehicle?: boolean;
    inWater?: boolean;
    vehicleSpeedRatio?: number;
    hitContext?: ProjectileHitContext;
    onRecoil: (impulse: RecoilImpulse) => void;
    onMuzzleFlash: () => void;
    onMeleeSlash?: () => void;
    onShellEject?: () => void;
    onLanShotFired?: (info: {
      origin: THREE.Vector3;
      end: THREE.Vector3;
      weaponName: string;
      weaponCategory: WeaponCategory;
      suppressed: boolean;
    }) => void;
  }): boolean {
    if (this.fireCooldown > 0) return false;
    const wpn = params.inv.weapons[params.inv.activeSlot];
    if (!wpn) return false;
    const def = WEAPONS[wpn.defId];

    // === ATAQUE CORPO A CORPO (FACA TÁTICA — SLOT 3 PERMANENTE) ===
    if (def.category === 'melee') {
      if (params.inVehicle) return false;
      if (this.isReloading) this.cancelReload();
      this.fireCooldown = 60 / def.rpm;
      params.onMeleeSlash?.();

      const reach = def.range; // ~3.2m alcance tático responsivo
      const hitCtx = params.hitContext;
      let hitTarget = false;

      if (hitCtx) {
        // 1. Jogadores Remotos LAN
        const hitRemote =
          hitCtx.lanMode && hitCtx.remotePlayers
            ? hitCtx.remotePlayers.raycastHit(
                params.origin,
                params.forward,
                reach + 0.3,
                hitCtx.localTeamId ?? 0,
                hitCtx.gameMode ?? 'solo',
                hitCtx.friendlyFire === true
              )
            : null;

        // 2. Bots no arco frontal de corte
        let bestBot: BotAgent | null = null;
        let bestBotDist = reach + 0.35;
        let bestBotHeadshot = false;
        for (let i = 0; i < this.bots.bots.length; i++) {
          const b = this.bots.bots[i];
          if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE' || (b.isTeammate && !hitCtx.friendlyFire)) continue;
          const bCenterY = b.state === 'DOWNED' ? b.position.y + 0.35 : b.position.y + (b.isSliding ? 0.55 : 1.0);
          const dx = b.position.x - params.origin.x;
          const dy = bCenterY - params.origin.y;
          const dz = b.position.z - params.origin.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist > bestBotDist || dist < 0.05) continue;
          const dot = (dx * params.forward.x + dy * params.forward.y + dz * params.forward.z) / dist;
          if (dot < 0.38 && dist > 1.35) continue;
          bestBot = b;
          bestBotDist = dist;
          bestBotHeadshot = b.state === 'DOWNED'
            ? params.origin.y + params.forward.y * dist >= b.position.y + 0.45
            : params.origin.y + params.forward.y * dist >= b.position.y + 1.35;
        }

        // 3. Monstros e Animais Selvagens no arco frontal
        let bestCreature: CreatureEntity | null = null;
        let bestCreatureDist = reach + 0.65;
        const creatureList = hitCtx.creatures?.creatures;
        if (creatureList) {
          for (let i = 0; i < creatureList.length; i++) {
            const c = creatureList[i];
            if (!c.alive) continue;
            const cCenterY = c.position.y + c.spec.bodyHeight * 0.5;
            const dx = c.position.x - params.origin.x;
            const dy = cCenterY - params.origin.y;
            const dz = c.position.z - params.origin.z;
            const dist = Math.hypot(dx, dy, dz);
            if (dist > bestCreatureDist + c.spec.radius || dist < 0.05) continue;
            const dot = (dx * params.forward.x + dy * params.forward.y + dz * params.forward.z) / dist;
            if (dot < 0.3 && dist > 1.6) continue;
            bestCreature = c;
            bestCreatureDist = dist;
          }
        }

        const remoteDist = hitRemote ? hitRemote.dist : Infinity;
        const botDist = bestBot ? bestBotDist : Infinity;
        const creatureDist = bestCreature ? bestCreatureDist : Infinity;

        if (hitRemote && remoteDist <= botDist && remoteDist <= creatureDist) {
          if (hitRemote.ragdoll) {
            hitCtx.remotePlayers?.applyRagdollImpulse(
              hitRemote.playerId,
              params.forward,
              0.9
            );
            this.particles.spawnImpact(hitRemote.point, true);
            this.audio.playHitmarker(false, false);
          } else {
            const dmg = def.damage * (hitRemote.headshot ? def.headshotMult : 1.0);
            this.particles.spawnImpact(hitRemote.point, true);
            hitCtx.onLanHit?.({
              origin: params.origin,
              end: hitRemote.point,
              weaponName: def.name,
              weaponCategory: 'melee',
              suppressed: true,
              hitPlayerId: hitRemote.playerId,
              damage: dmg,
              headshot: hitRemote.headshot,
            });
            this.audio.playHitmarker(hitRemote.headshot, false);
            hitCtx.onHitFeedback(hitRemote.headshot ? 'headshot' : 'normal', dmg);
          }
          hitTarget = true;
        } else if (bestBot && botDist <= creatureDist) {
          const dmg = def.damage * (bestBotHeadshot ? def.headshotMult : 1.0);
          const impactPt = this.tmpHitBotPoint.set(
            bestBot.position.x,
            bestBot.position.y + (bestBot.state === 'DOWNED'
              ? (bestBotHeadshot ? 0.55 : 0.35)
              : (bestBotHeadshot ? 1.48 : 1.08)),
            bestBot.position.z
          );
          this.particles.spawnImpact(impactPt, true);
          if (hitCtx.lanMode) {
            hitCtx.onLanHit?.({
              origin: params.origin,
              end: impactPt,
              weaponName: def.name,
              weaponCategory: 'melee',
              suppressed: true,
              hitBotId: bestBot.id,
              damage: dmg,
              headshot: bestBotHeadshot,
            });
            this.audio.playHitmarker(bestBotHeadshot, false);
            hitCtx.onHitFeedback(bestBotHeadshot ? 'headshot' : 'normal', dmg);
          } else {
            const res = this.bots.damageBot(
              bestBot,
              dmg,
              'player',
              'Você',
              true,
              def.name,
              bestBotHeadshot,
              hitCtx.onKill,
              {
                dirX: params.forward.x,
                dirZ: params.forward.z,
                power: 0.9,
                kind: 'melee',
              }
            );
            this.audio.playHitmarker(bestBotHeadshot, res.killed);
            hitCtx.onHitFeedback(res.killed ? 'kill' : bestBotHeadshot ? 'headshot' : 'normal', dmg);
          }
          hitTarget = true;
        } else if (bestCreature && hitCtx.creatures) {
          const dmg = def.damage * 1.25;
          const impactPt = this.tmpHitCreaturePoint.set(
            bestCreature.position.x,
            bestCreature.position.y + bestCreature.spec.bodyHeight * 0.6,
            bestCreature.position.z
          );
          this.particles.spawnImpact(impactPt, true);
          if (hitCtx.lanMode) {
            hitCtx.onLanHit?.({
              origin: params.origin,
              end: impactPt,
              weaponName: def.name,
              weaponCategory: 'melee',
              suppressed: true,
              hitCreatureId: bestCreature.id,
              damage: dmg,
              headshot: false,
            });
            // Em LAN o servidor resolve o dano/morte do animal; aqui só mostra o acerto.
            this.audio.playHitmarker(false, false);
            hitCtx.onHitFeedback('normal', dmg);
          } else {
            const res = hitCtx.creatures.damageCreature(
              bestCreature,
              dmg,
              'player',
              'VocǦ',
              true,
              def.name,
              false,
              hitCtx.onCreatureKill
            );
            this.audio.playHitmarker(false, res.killed);
            hitCtx.onHitFeedback(res.killed ? 'kill' : 'normal', dmg);
          }
          hitTarget = true;
        } else {
          // Faísca ou lasca ao cortar parede/árvore/solo próximo
          const envHit = this.world.raycastGrapple(params.origin, params.forward, 2.7);
          if (envHit.hit) {
            this.particles.spawnSurfaceImpact(envHit.point, envHit.normal, envHit.surface);
            hitTarget = true;
          }
        }
      }

      this.audio.playKnifeSlash(hitTarget);
      return true;
    }

    // Regra de balanceamento: dentro de veículo só é possível atirar enquanto estiver mirando (ADS)
    if (params.inVehicle && !params.isAds) return false;
    if (params.inWater && def.category !== 'pistol') return false;

    if (wpn.ammoInMag <= 0) {
      if (!this.isReloading) {
        this.startReload(params.inv);
      }
      return false;
    }

    // Atirar enquanto recarrega cancela a recarga imediatamente (se houver munição no carregador)
    if (this.isReloading) {
      this.cancelReload();
    }

    if (this.lastFiredDefId !== wpn.defId) {
      this.lastFiredDefId = wpn.defId;
      this.resetSprayState();
    }

    const prof = def.recoil;
    const hasSuppressor = wpn.attachments.includes('suppressor');
    const hasGrip = wpn.attachments.includes('grip');
    const hasLaser = wpn.attachments.includes('laser_tactical');
    const hasStock = wpn.attachments.includes('tactical_stock');

    wpn.ammoInMag--;
    this.fireCooldown = 60 / def.rpm;

    this.audio.playGunshot(def.category, hasSuppressor, 0, undefined, wpn.defId);
    this.bots.notifyGunshot(params.origin, 'player', hasSuppressor);
    params.onMuzzleFlash();
    params.onShellEject?.();

    // Modificadores estilo PUBG: postura (agachar/deitar + bipé em LMG), movimento, ar, veículo e acessórios
    const stanceRecoilMult =
      params.stance === 'prone'
        ? def.category === 'lmg'
          ? 0.42
          : 0.58
        : params.stance === 'crouch'
          ? def.category === 'lmg'
            ? 0.68
            : 0.78
          : 1.0;
    const stanceSpreadMult = params.stance === 'prone' ? 0.72 : params.stance === 'crouch' ? 0.85 : 1.0;

    const vehRatio = params.inVehicle ? THREE.MathUtils.clamp(params.vehicleSpeedRatio ?? 0, 0, 1) : 0;
    const moveRecoilMult = params.inVehicle
      ? 1.12 + vehRatio * 0.24
      : !params.grounded
        ? params.isAds
          ? 1.18
          : 1.45
        : params.moving
          ? params.isAds
            ? 1.08
            : 1.18
          : 1.0;

    const gripVertMult = hasGrip ? 0.72 : 1.0;
    const gripHorizMult = hasGrip ? 0.80 : 1.0;
    const stockVertMult = hasStock ? 0.82 : 1.0;
    const stockHorizMult = hasStock ? 0.80 : 1.0;
    const suppMult = hasSuppressor ? 0.92 : 1.0;
    const adsRecoilMult = params.isAds ? 0.90 : 1.0;

    const pellets = def.pellets || 1;
    const isFirstTap = this.burstShotCount === 0 && def.category !== 'shotgun';
    const adsAmount = params.adsProgress ?? (params.isAds ? 1 : 0);
    const effectiveAds = params.isAds || adsAmount > 0.45;
    const spreadBase = effectiveAds
      ? isFirstTap && params.grounded
        ? 0.0
        : def.adsSpread * 0.09
      : def.baseSpread * 0.48;
    const movePenalty = params.inVehicle
      ? 0.0008 + vehRatio * 0.0038
      : !params.grounded
        ? effectiveAds
          ? 0.0016
          : 0.020
        : params.moving && !effectiveAds
          ? 0.0065
          : 0;
    const bloomExtra = this.recoilBloom * (effectiveAds ? 0.14 : 0.78);
    const gripSpreadMult = hasGrip ? 0.72 : 1.0;
    const laserSpreadMult = hasLaser ? (effectiveAds ? 0.82 : 0.65) : 1.0;
    const spread =
      (spreadBase * stanceSpreadMult + movePenalty + bloomExtra) * gripSpreadMult * laserSpreadMult;
    const scatterScale = effectiveAds ? 1.0 : 1.22;

    const dmgBase = def.damage * RARITY_DAMAGE_MULT[wpn.rarity] * (hasSuppressor ? 0.96 : 1.0);
    const effBulletSpeed = def.bulletSpeed * 1.95;
    // Queda de bala aumentada para todas as armas (antes 0.24)
    const effDrop = def.bulletDrop * 0.6;

    // Base ortogonal para dispersão circular limpa (sem distorção em eixos)
    const nearVertical = Math.abs(params.forward.y) > 0.92;
    this.tmpUpRef.set(nearVertical ? 1 : 0, nearVertical ? 0 : 1, 0);
    const orthoRight = this.tmpOrthoRight.crossVectors(params.forward, this.tmpUpRef).normalize();
    const orthoUp = this.tmpOrthoUp.crossVectors(orthoRight, params.forward).normalize();

    for (let p = 0; p < pellets; p++) {
      // Reaproveita o vetor de direção (antes era params.forward.clone() por pellet).
      const dir = this.tmpPelletDir.copy(params.forward);
      if (spread > 0.00001) {
        const ang = Math.random() * Math.PI * 2;
        const radSpread = Math.sqrt(Math.random()) * spread * scatterScale * 0.55;
        dir.addScaledVector(orthoRight, Math.cos(ang) * radSpread);
        dir.addScaledVector(orthoUp, Math.sin(ang) * radSpread);
        dir.normalize();
      }

      // Projétil vem do pool: o objeto e os dois Vector3 internos são reutilizados.
      const pr: ActiveProjectile = this.projectilePool.pop() ?? {
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        drop: 0,
        distanceTraveled: 0,
        maxRange: 0,
        damage: 0,
        headshotMult: 1,
        weaponName: '',
        weaponCategory: 'assault',
        suppressed: false,
        pierce: 0,
      };
      pr.pos.copy(params.origin);
      pr.vel.copy(dir).multiplyScalar(effBulletSpeed);
      pr.drop = effDrop;
      pr.distanceTraveled = 0;
      pr.maxRange = def.range;
      pr.damage = dmgBase;
      pr.headshotMult = def.headshotMult;
      pr.weaponName = def.name;
      pr.weaponCategory = def.category;
      pr.suppressed = hasSuppressor;
      pr.pierce = def.category === 'sniper' ? 1 : 0;
      pr.explosiveRadius = def.explosionRadius ?? 0;
      pr.explosiveDamage = def.explosionDamage ?? 0;

      // Passo instantâneo sem queda gravitacional no frame 0 (0.075s => ~55–130m com resposta 100% imediata)
      const hitImmediately = params.hitContext
        ? this.stepProjectile(pr, 0.075, params.hitContext, true)
        : false;
      if (!hitImmediately && pr.distanceTraveled < pr.maxRange) {
        this.projectiles.push(pr);
      } else {
        this.projectilePool.push(pr);
      }
    }

    if (params.onLanShotFired) {
      this.tmpLanOrigin.copy(params.origin);
      this.tmpLanEnd.copy(params.origin).addScaledVector(params.forward, Math.min(95, def.range));
      params.onLanShotFired({
        origin: this.tmpLanOrigin,
        end: this.tmpLanEnd,
        weaponName: def.name,
        weaponCategory: def.category,
        suppressed: hasSuppressor,
      });
    }

    // Cálculo de recuo PUBG: coice de 1º tiro + subida persistente + padrão S-curve horizontal
    const firstShotBase =
      this.burstShotCount === 0
        ? prof.firstShotMult
        : this.burstShotCount === 1
          ? THREE.MathUtils.lerp(prof.firstShotMult, 1.0, 0.55)
          : 1.0;
    const firstShotFactor = 1 + (firstShotBase - 1) * (hasGrip ? 0.85 : 1.0);
    const vertRand = 0.90 + Math.random() * 0.20;

    const totalVert =
      def.recoilVertical *
      vertRand *
      firstShotFactor *
      stanceRecoilMult *
      moveRecoilMult *
      adsRecoilMult *
      gripVertMult *
      stockVertMult *
      suppMult;

    const swayWave = Math.sin(this.burstShotCount * 0.68 + this.spraySeed) * prof.horizontalSway * (params.isAds ? 0.58 : 1.0);
    const biasKick = prof.horizontalBias * def.recoilHorizontal;
    const randomHoriz = (Math.random() - 0.5) * 2.0 * def.recoilHorizontal * (params.isAds ? 0.42 : 0.90);
    const totalHoriz =
      (swayWave + biasKick + randomHoriz) *
      stanceRecoilMult *
      moveRecoilMult *
      adsRecoilMult *
      gripHorizMult *
      stockHorizMult *
      suppMult;

    const climbPitch = totalVert * prof.climbRatio;
    const kickPitch = totalVert * (1 - prof.climbRatio);
    const horizClimbRatio = prof.climbRatio * 0.85;
    const climbYaw = totalHoriz * horizClimbRatio;
    const kickYaw = totalHoriz * (1 - horizClimbRatio);
    const rollKick =
      (Math.random() - 0.5) *
      2.0 *
      prof.cameraRollKick *
      stanceRecoilMult *
      gripHorizMult *
      stockHorizMult;

    params.onRecoil({
      climbPitch,
      climbYaw,
      kickPitch,
      kickYaw,
      rollKick,
      recoveryRatio: prof.recoveryRatio,
      recoveryRate: prof.recoveryRate,
      recoveryDelay: prof.recoveryDelay,
      viewmodelKickZ: prof.viewmodelKickZ * (params.isAds ? 0.68 : 1.0),
      viewmodelKickPitch: prof.viewmodelKickPitch * (params.isAds ? 0.55 : 1.0),
      viewmodelKickYaw: totalHoriz * 0.75,
    });

    this.burstShotCount++;
    this.timeSinceShot = 0;
    this.recoilBloom = Math.min(
      prof.maxBloom,
      this.recoilBloom + prof.bloomPerShot * stanceRecoilMult * gripSpreadMult * (hasLaser ? 0.85 : 1.0)
    );

    if (wpn.ammoInMag === 0) {
      this.startReload(params.inv);
    }

    return true;
  }

  /** Material compartilhado por tipo de granada (criado uma vez). */
  private getGrenadeMaterial(type: GrenadeType): THREE.MeshStandardMaterial {
    let mat = this.grenadeMats.get(type);
    if (!mat) {
      const color =
        type === 'frag'
          ? 0x365314
          : type === 'smoke'
            ? 0x71717a
            : type === 'molotov'
              ? 0xea580c
              : 0xfacc15;
      mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.45,
        metalness: 0.4,
        emissive: type === 'molotov' ? 0xf97316 : 0x000000,
        emissiveIntensity: type === 'molotov' ? 0.65 : 0,
      });
      this.grenadeMats.set(type, mat);
    }
    return mat;
  }

  /** Pega uma malha de granada do pool (ou cria uma só na primeira vez). */
  private acquireGrenadeMesh(type: GrenadeType): THREE.Mesh {
    const mat = this.getGrenadeMaterial(type);
    const mesh = this.grenadeMeshPool.pop() ?? new THREE.Mesh(this.grenadeGeo, mat);
    mesh.material = mat;
    mesh.visible = true;
    return mesh;
  }

  public throwGrenade(
    type: GrenadeType,
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    remoteOwnerName?: string
  ): void {
    const mesh = this.acquireGrenadeMesh(type);
    mesh.position.copy(origin);
    this.scene.add(mesh);

    const vel = forward.clone().multiplyScalar(type === 'molotov' ? 25 : 24);
    vel.y += 5.5;

    this.grenades.push({
      type,
      pos: origin.clone(),
      vel,
      fuse: type === 'frag' ? 2.4 : type === 'molotov' ? 2.1 : 1.6,
      mesh,
      remoteOwnerName,
    });
  }

  public throwSmokeToward(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    remoteOwnerName?: string
  ): void {
    const mesh = this.acquireGrenadeMesh('smoke');
    mesh.position.copy(origin);
    this.scene.add(mesh);

    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    const horizDist = Math.hypot(dx, dz);
    const flightTime = THREE.MathUtils.clamp(horizDist / 20, 0.42, 1.45);
    const vel = new THREE.Vector3(
      dx / flightTime,
      (target.y + 0.3 - origin.y + 0.5 * 18 * flightTime * flightTime) / flightTime,
      dz / flightTime
    );

    this.grenades.push({
      type: 'smoke',
      pos: origin.clone(),
      vel,
      fuse: Math.min(1.55, flightTime + 0.16),
      mesh,
      remoteOwnerName,
    });
  }

  /** Detona um projétil explosivo: explosão visual, som, dano em área e em veículos próximos. */
  private detonateExplosive(
    pr: ActiveProjectile,
    point: THREE.Vector3,
    params: ProjectileHitContext
  ): void {
    const radius = pr.explosiveRadius ?? 8;
    const maxDmg = pr.explosiveDamage ?? 150;
    this.particles.spawnExplosion(point, Math.min(3.2, 1.6 + radius * 0.07));
    this.audio.playExplosion(point.distanceTo(params.playerPos), point);
    params.onExplosionShake?.(point);

    const blastR = radius + 2.0;
    for (let i = 0; i < this.vehicles.vehicles.length; i++) {
      const v = this.vehicles.vehicles[i];
      if (v.destroyed) continue;
      const d = v.position.distanceTo(point);
      if (d < blastR) {
        let vehDmg: number;
        if (pr.weaponCategory === 'launcher') {
          // Lança-míssil / lança-granada: quantidade fixa de disparos por veículo
          // (quad 2, buggy 3, jeep 4, helicóptero 5, armored_suv 6).
          const shots =
            v.type === 'quad'
              ? 2
              : v.type === 'buggy'
                ? 3
                : v.type === 'jeep'
                  ? 4
                  : v.type === 'helicopter'
                    ? 5
                    : 6;
          const perShot = Math.ceil(v.maxHp / shots);
          // Acerto próximo (até ~3,4 m do centro) aplica o dano cheio; mais longe,
          // cai com a distância da explosão.
          const falloff = d <= 3.4 ? 1 : Math.max(0.5, 1 - (d - 3.4) / blastR);
          vehDmg = perShot * falloff;
        } else {
          const falloff = Math.max(0.3, 1 - d / blastR);
          vehDmg = maxDmg * 0.8 * falloff;
        }
        this.vehicles.damageVehicle(v, vehDmg, (c, r, dmg) => {
          this.audio.playExplosion(c.distanceTo(params.playerPos), c);
          params.onExplosionShake?.(c);
          params.onExplosionDamage(c, r, dmg, 'Você', pr.weaponName);
        });
      }
    }

    params.onExplosionDamage(point, radius, maxDmg, 'Você', pr.weaponName);
  }

  private rayVerticalCylinder(
    prevPos: THREE.Vector3,
    dir: THREE.Vector3,
    stepDist: number,
    tx: number,
    ty: number,
    tz: number,
    rad: number,
    minRelY: number,
    maxRelY: number
  ): number {
    const ox = prevPos.x - tx;
    const oz = prevPos.z - tz;
    const a = dir.x * dir.x + dir.z * dir.z;
    if (a < 1e-7) {
      if (ox * ox + oz * oz > rad * rad) return -1;
      if (Math.abs(dir.y) < 1e-6) {
        return prevPos.y >= ty + minRelY && prevPos.y <= ty + maxRelY ? 0 : -1;
      }
      const ty0 = (ty + minRelY - prevPos.y) / dir.y;
      const ty1 = (ty + maxRelY - prevPos.y) / dir.y;
      const tMin = Math.max(0, Math.min(ty0, ty1));
      const tMax = Math.min(stepDist, Math.max(ty0, ty1));
      return tMin <= tMax ? tMin : -1;
    }
    const b = ox * dir.x + oz * dir.z;
    const c = ox * ox + oz * oz - rad * rad;
    const disc = b * b - a * c;
    if (disc < 0) return -1;
    const sqrtD = Math.sqrt(disc);
    const t0 = Math.max(0, (-b - sqrtD) / a);
    const t1 = Math.min(stepDist, (-b + sqrtD) / a);
    if (t0 > t1) return -1;
    if (Math.abs(dir.y) < 1e-6) {
      return prevPos.y >= ty + minRelY && prevPos.y <= ty + maxRelY ? t0 : -1;
    }
    const ty0 = (ty + minRelY - prevPos.y) / dir.y;
    const ty1 = (ty + maxRelY - prevPos.y) / dir.y;
    const tEnter = Math.max(t0, Math.min(ty0, ty1));
    const tExit = Math.min(t1, Math.max(ty0, ty1));
    return tEnter <= tExit ? tEnter : -1;
  }

  private stepProjectile(
    pr: ActiveProjectile,
    dt: number,
    params: ProjectileHitContext,
    ignoreDrop = false
  ): boolean {
    const prevPos = this.tmpPrevPos.copy(pr.pos);
    if (!ignoreDrop) {
      pr.vel.y -= pr.drop * dt;
    }
    const stepVec = this.tmpStepVec.copy(pr.vel).multiplyScalar(dt);
    const stepDist = stepVec.length();
    pr.pos.add(stepVec);
    pr.distanceTraveled += stepDist;

    const dir = stepDist > 1e-6 ? this.tmpDir.copy(stepVec).divideScalar(stepDist) : this.tmpDir.set(0, 0, -1);
    let hitSomething = false;

    // 1A. Checa acerto em Jogadores Remotos LAN
    const hitRemote =
      params.lanMode && params.remotePlayers
        ? params.remotePlayers.raycastHit(
            prevPos,
            dir,
            stepDist,
            params.localTeamId ?? 0,
            params.gameMode ?? 'solo',
            params.friendlyFire === true
          )
        : null;

    // 1B. Checa acerto em Bots (cilindro 3D exato em qualquer ângulo vertical)
    let bestBot: BotAgent | null = null;
    let bestBotDist = Infinity;
    let bestBotHeadshot = false;
    for (let bIdx = 0; bIdx < this.bots.bots.length; bIdx++) {
      const bot = this.bots.bots[bIdx];
      if (bot.state === 'PLANE') continue;
      if (bot.isTeammate && !params.friendlyFire && bot.state !== 'DEAD' && bot.state !== 'DYING') continue;
      const botIsDeadRagdoll =
        (bot.state === 'DEAD' || bot.state === 'DYING') &&
        (bot.physRagdoll || Boolean(bot.ragdoll));
      if ((bot.state === 'DEAD' || bot.state === 'DYING') && !botIsDeadRagdoll) continue;

      // Corpo morto em ragdoll físico: bot.position já é o centro do tronco.
      const botCenterOff = botIsDeadRagdoll && bot.physRagdoll
        ? 0
        : bot.state === 'DOWNED'
          ? 0.35
          : bot.isSliding
            ? 0.56
            : 0.9;
      this.tmpBotCenter.set(bot.position.x, bot.position.y + botCenterOff, bot.position.z);
      if (prevPos.distanceToSquared(this.tmpBotCenter) > (stepDist + 2.8) * (stepDist + 2.8)) continue;

      const deadRagdollPhys = botIsDeadRagdoll && bot.physRagdoll;
      const hitRadius = deadRagdollPhys
        ? 0.55
        : bot.state === 'DOWNED'
          ? 0.95
          : 0.54;
      const botMinY = deadRagdollPhys ? -0.55 : -0.05;
      const botMaxY = deadRagdollPhys
        ? 0.55
        : bot.state === 'DOWNED'
          ? 0.75
          : bot.isSliding
            ? 1.28
            : 1.92;
      const botHeadY = deadRagdollPhys
        ? 0.4
        : bot.state === 'DOWNED'
          ? 0.45
          : bot.isSliding
            ? 0.92
            : 1.35;
      const tHit = this.rayVerticalCylinder(
        prevPos,
        dir,
        stepDist,
        bot.position.x,
        bot.position.y,
        bot.position.z,
        hitRadius,
        botMinY,
        botMaxY
      );
      if (tHit >= 0 && tHit < bestBotDist) {
        const relY = prevPos.y + dir.y * tHit - bot.position.y;
        bestBot = bot;
        bestBotDist = tHit;
        bestBotHeadshot = relY >= botHeadY;
        this.tmpHitBotPoint.copy(prevPos).addScaledVector(dir, tHit);
      }
    }

    // 1C. Checa acerto em Animais Selvagens e Monstros
    let bestCreature: CreatureEntity | null = null;
    let bestCreatureDist = Infinity;
    let bestCreatureHeadshot = false;
    const creatureList = params.creatures?.creatures;
    if (creatureList) {
      for (let cIdx = 0; cIdx < creatureList.length; cIdx++) {
        const c = creatureList[cIdx];
        if (!c.alive) continue;

        this.tmpCreatureCenter.set(c.position.x, c.position.y + c.spec.bodyHeight * 0.5, c.position.z);
        const maxBroad = stepDist + c.spec.radius + 2.5;
        if (prevPos.distanceToSquared(this.tmpCreatureCenter) > maxBroad * maxBroad) continue;

        const tHit = this.rayVerticalCylinder(
          prevPos,
          dir,
          stepDist,
          c.position.x,
          c.position.y,
          c.position.z,
          c.spec.radius + 0.22,
          -0.05,
          c.spec.bodyHeight + 0.15
        );
        if (tHit >= 0 && tHit < bestCreatureDist) {
          const relY = prevPos.y + dir.y * tHit - c.position.y;
          bestCreature = c;
          bestCreatureDist = tHit;
          bestCreatureHeadshot = relY >= c.spec.headHeight * 0.85;
          this.tmpHitCreaturePoint.copy(prevPos).addScaledVector(dir, tHit);
        }
      }
    }

    // 1D. Checa acerto em Veículos (caixa orientada; funciona colado e mesmo com parede atrás)
    const vehicleHit = this.vehicles.raycastVehicles(prevPos, dir, stepDist, params.ignoreVehicleId);

    // 2. Checa acerto no mundo (paredes/terreno)
    const worldHit = this.world.raycastWorld(prevPos, dir, stepDist);
    const worldDist = worldHit.hit ? worldHit.distance : Infinity;

    const remoteDist = hitRemote && hitRemote.dist <= worldDist ? hitRemote.dist : Infinity;
    const botDist = bestBot !== null && bestBotDist <= worldDist ? bestBotDist : Infinity;
    const creatureDist = bestCreature !== null && bestCreatureDist <= worldDist ? bestCreatureDist : Infinity;
    const vehicleDist =
      vehicleHit && vehicleHit.dist <= worldDist ? vehicleHit.dist : Infinity;

    // Projéteis explosivos (lança-míssil / lança-granada): detonam no primeiro contato
    if ((pr.explosiveRadius ?? 0) > 0) {
      const expDist = Math.min(remoteDist, botDist, creatureDist, vehicleDist, worldDist);
      if (expDist < Infinity) {
        this.tmpClosest.copy(prevPos).addScaledVector(dir, expDist);
        this.tmpClosest.y += 0.05;
        const point = this.tmpClosest.clone();
        this.detonateExplosive(pr, point, params);
        return true;
      }
      return false;
    }

    if (
      hitRemote &&
      remoteDist <= botDist &&
      remoteDist <= creatureDist &&
      remoteDist <= vehicleDist &&
      remoteDist < Infinity
    ) {
      if (hitRemote.ragdoll) {
        // Cadáver em ragdoll: tiro empurra o corpo em vez de causar dano.
        params.remotePlayers?.applyRagdollImpulse(
          hitRemote.playerId,
          dir,
          Math.max(0.6, pr.damage * 0.02)
        );
        this.particles.spawnImpact(hitRemote.point, true);
        this.particles.spawnTracer(prevPos, hitRemote.point);
        this.audio.playHitmarker(false, false);
      } else {
        const dmg = pr.damage * (hitRemote.headshot ? pr.headshotMult : 1.0);
        this.particles.spawnImpact(hitRemote.point, true);
        this.particles.spawnTracer(prevPos, hitRemote.point);
        params.onLanHit?.({
          origin: prevPos,
          end: hitRemote.point,
          weaponName: pr.weaponName,
          weaponCategory: pr.weaponCategory,
          suppressed: pr.suppressed,
          hitPlayerId: hitRemote.playerId,
          damage: dmg,
          headshot: hitRemote.headshot,
        });
        this.audio.playHitmarker(hitRemote.headshot, false);
        params.onHitFeedback(hitRemote.headshot ? 'headshot' : 'normal', dmg);
      }
      hitSomething = true;
    } else if (bestBot && botDist <= creatureDist && botDist <= vehicleDist && botDist < Infinity) {
      const dmg = pr.damage * (bestBotHeadshot ? pr.headshotMult : 1.0);
      this.particles.spawnImpact(this.tmpHitBotPoint, true);
      this.particles.spawnTracer(prevPos, this.tmpHitBotPoint);
      if (bestBot.state === 'DEAD' || bestBot.state === 'DYING') {
        // Cadáver em ragdoll: tiro empurra o corpo em vez de causar dano.
        this.bots.applyRagdollImpulse(
          bestBot.id,
          dir,
          Math.max(0.6, pr.damage * 0.02)
        );
        this.particles.spawnImpact(this.tmpHitBotPoint, true);
        this.audio.playHitmarker(false, false);
      } else if (params.lanMode) {
        params.onLanHit?.({
          origin: prevPos,
          end: this.tmpHitBotPoint,
          weaponName: pr.weaponName,
          weaponCategory: pr.weaponCategory,
          suppressed: pr.suppressed,
          hitBotId: bestBot.id,
          damage: dmg,
          headshot: bestBotHeadshot,
        });
        this.audio.playHitmarker(bestBotHeadshot, false);
        params.onHitFeedback(bestBotHeadshot ? 'headshot' : 'normal', dmg);
      } else {
        const res = this.bots.damageBot(
          bestBot,
          dmg,
          'player',
          'Você',
          true,
          pr.weaponName,
          bestBotHeadshot,
          params.onKill,
          WeaponSystem.buildBulletImpact(dir, pr.weaponCategory, bestBotHeadshot)
        );
        this.audio.playHitmarker(bestBotHeadshot, res.killed);
        params.onHitFeedback(res.killed ? 'kill' : bestBotHeadshot ? 'headshot' : 'normal', dmg);
      }

      // Sniper atravessa o alvo: a mesma bala atinge quem está logo atrás.
      if ((pr.pierce ?? 0) > 0) {
        pr.pierce = (pr.pierce ?? 0) - 1;
        const pierceStart = this.tmpPierceStart.copy(this.tmpHitBotPoint).addScaledVector(dir, 0.4);
        const pierceLen = Math.max(stepDist - bestBotDist, 1.2) + 45;
        let behindBot: BotAgent | null = null;
        let behindDist = Infinity;
        let behindHead = false;
        for (let bIdx = 0; bIdx < this.bots.bots.length; bIdx++) {
          const bot = this.bots.bots[bIdx];
          if (
            bot === bestBot ||
            bot.state === 'DEAD' ||
            bot.state === 'DYING' ||
            bot.state === 'PLANE' ||
            (bot.isTeammate && !params.friendlyFire)
          ) {
            continue;
          }
          const tHit = this.rayVerticalCylinder(
            pierceStart,
            dir,
            pierceLen,
            bot.position.x,
            bot.position.y,
            bot.position.z,
            bot.state === 'DOWNED' ? 0.95 : 0.54,
            -0.05,
            bot.state === 'DOWNED' ? 0.75 : 1.92
          );
          if (tHit >= 0 && tHit < behindDist) {
            behindDist = tHit;
            behindBot = bot;
            behindHead = bot.state === 'DOWNED'
              ? (pierceStart.y + dir.y * tHit - bot.position.y) >= 0.45
              : pierceStart.y + dir.y * tHit - bot.position.y >= 1.35;
          }
        }
        if (behindBot) {
          const wallBehind = this.world.raycastWorld(pierceStart, dir, behindDist);
          if (!wallBehind.hit || wallBehind.distance >= behindDist - 0.25) {
            const behindDmg = pr.damage * (behindHead ? pr.headshotMult : 1.0);
            const behindPoint = this.tmpPierceEnd
              .copy(pierceStart)
              .addScaledVector(dir, behindDist);
            this.particles.spawnImpact(behindPoint, true);
            this.particles.spawnTracer(pierceStart, behindPoint);
            if (params.lanMode) {
              params.onLanHit?.({
                origin: pierceStart,
                end: behindPoint,
                weaponName: pr.weaponName,
                weaponCategory: pr.weaponCategory,
                suppressed: pr.suppressed,
                hitBotId: behindBot.id,
                damage: behindDmg,
                headshot: behindHead,
              });
            } else {
              this.bots.damageBot(
                behindBot,
                behindDmg,
                'player',
                'Você',
                true,
                pr.weaponName,
                behindHead,
                params.onKill,
                WeaponSystem.buildBulletImpact(dir, pr.weaponCategory, behindHead)
              );
            }
          }
        }
      }
      hitSomething = true;
    } else if (bestCreature && creatureDist <= vehicleDist && creatureDist < Infinity && params.creatures) {
      const dmg = pr.damage * (bestCreatureHeadshot ? Math.min(2.0, pr.headshotMult * 0.9) : 1.0);
      this.particles.spawnImpact(this.tmpHitCreaturePoint, true);
      this.particles.spawnTracer(prevPos, this.tmpHitCreaturePoint);
      if (params.lanMode) {
        params.onLanHit?.({
          origin: prevPos,
          end: this.tmpHitCreaturePoint,
          weaponName: pr.weaponName,
          weaponCategory: pr.weaponCategory,
          suppressed: pr.suppressed,
          hitCreatureId: bestCreature.id,
          damage: dmg,
          headshot: bestCreatureHeadshot,
        });
        // Em LAN o servidor resolve o dano/morte do animal; aqui só mostra o acerto.
        this.audio.playHitmarker(bestCreatureHeadshot, false);
        params.onHitFeedback(bestCreatureHeadshot ? 'headshot' : 'normal', dmg);
      } else {
        const res = params.creatures.damageCreature(
          bestCreature,
          dmg,
          'player',
          'Você',
          true,
          pr.weaponName,
          bestCreatureHeadshot,
          params.onCreatureKill
        );
        this.audio.playHitmarker(bestCreatureHeadshot, res.killed);
        params.onHitFeedback(res.killed ? 'kill' : bestCreatureHeadshot ? 'headshot' : 'normal', dmg);
      }
      hitSomething = true;
    } else if (vehicleHit && vehicleDist < Infinity) {
      const v = vehicleHit.vehicle;
      this.tmpClosest.copy(prevPos).addScaledVector(dir, vehicleDist);
      this.tmpNegDir.copy(dir).negate();
      this.particles.spawnSurfaceImpact(this.tmpClosest, this.tmpNegDir, 'metal');
      let vehicleDamage = pr.damage * 0.9;
      if (pr.weaponCategory === 'launcher') {
        const shots =
          v.type === 'quad'
            ? 2
            : v.type === 'buggy'
              ? 3
              : v.type === 'jeep'
                ? 4
                : v.type === 'helicopter'
                  ? 5
                  : 6;
        vehicleDamage = Math.ceil(v.maxHp / shots);
      }
      this.vehicles.damageVehicle(v, vehicleDamage, (c, r, d) => {
        this.audio.playExplosion(c.distanceTo(params.playerPos), c);
        params.onExplosionShake?.(c);
        params.onExplosionDamage(c, r, d, 'Explosão de Veículo', 'Veículo');
      });
      this.audio.playHitmarker(false, false);
      hitSomething = true;
    } else if (worldHit.hit) {
      this.particles.spawnSurfaceImpact(worldHit.point, worldHit.normal, worldHit.surface);
      this.particles.spawnTracer(prevPos, worldHit.point);
      this.audio.playBulletImpact(
        worldHit.surface,
        worldHit.point,
        worldHit.point.distanceTo(params.playerPos)
      );
      hitSomething = true;
    }

    if (!hitSomething && pr.distanceTraveled < pr.maxRange && Math.random() < 0.72) {
      this.particles.spawnTracer(prevPos, pr.pos);
    }

    return hitSomething;
  }

  public update(params: ProjectileHitContext & {
    delta: number;
    inv: PlayerInventory;
    onPlayerFlashbang: (alpha: number) => void;
    onFireDamage?: (center: THREE.Vector3, radius: number, damage: number, killerName: string, weaponName: string) => void;
  }): void {
    const { delta, inv } = params;
    if (this.fireCooldown > 0) this.fireCooldown -= delta;

    // Decaimento de rajada e bloom quando o jogador para de atirar
    this.timeSinceShot += delta;
    if (this.timeSinceShot > 0.16 && this.recoilBloom > 0) {
      this.recoilBloom = THREE.MathUtils.damp(this.recoilBloom, 0, 10, delta);
      if (this.recoilBloom < 0.0002) this.recoilBloom = 0;
    }
    if (this.timeSinceShot > 0.28 && this.burstShotCount > 0) {
      this.burstShotCount = 0;
      this.spraySeed = Math.random() * Math.PI * 2;
    }

    // Recarga
    if (this.isReloading) {
      this.reloadTimer -= delta;
      if (this.reloadTimer <= 0) {
        this.isReloading = false;
        const wpn = inv.weapons[inv.activeSlot];
        if (wpn) {
          const def = WEAPONS[wpn.defId];
          const maxMag = this.getEffectiveMagSize(wpn);
          const needed = maxMag - wpn.ammoInMag;
          const take = Math.min(needed, inv.ammo[def.ammoType]);
          wpn.ammoInMag += take;
          inv.ammo[def.ammoType] -= take;
        }
      }
    }

    // Projéteis em voo: remoção O(1) (swap com o último) e devolução ao pool.
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      const hitSomething = this.stepProjectile(pr, delta, params);
      if (!hitSomething && pr.distanceTraveled >= pr.maxRange && (pr.explosiveRadius ?? 0) > 0) {
        this.detonateExplosive(pr, pr.pos.clone(), params);
      }
      if (hitSomething || pr.distanceTraveled >= pr.maxRange) {
        const last = this.projectiles.pop()!;
        if (i < this.projectiles.length) this.projectiles[i] = last;
        this.projectilePool.push(pr);
      }
    }

    // Granadas arremessadas
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.fuse -= delta;
      g.vel.y -= 18 * delta;
      g.pos.addScaledVector(g.vel, delta);

      const sup = this.world.getSupportHeight(g.pos.x, g.pos.z, g.pos.y);
      if (g.pos.y <= sup.y + 0.12) {
        g.pos.y = sup.y + 0.12;
        if (g.type === 'molotov') {
          g.fuse = 0;
        } else {
          g.vel.y = Math.abs(g.vel.y) * 0.35;
          g.vel.x *= 0.65;
          g.vel.z *= 0.65;
        }
      }
      g.mesh.position.copy(g.pos);

      if (g.fuse <= 0) {
        this.scene.remove(g.mesh);
        // Devolve a malha ao pool (o material compartilhado fica no cache por tipo).
        this.grenadeMeshPool.push(g.mesh);
        if (g.type === 'frag') {
          this.particles.spawnExplosion(g.pos, 1.5);
          this.audio.playExplosion(g.pos.distanceTo(params.playerPos), g.pos);
          params.onExplosionShake?.(g.pos);
          if (!g.remoteOwnerName) {
            // Frag forte: perto do centro mata de um golpe; na borda ainda fere.
            params.onExplosionDamage(g.pos, 11, 420, 'Você', 'Granada Frag');
          }
        } else if (g.type === 'smoke') {
          this.particles.spawnSmokeCloud(g.pos, 0xcbd5e1, 20, 9.2);
          this.audio.playSmokeHiss(g.pos.distanceTo(params.playerPos), g.pos);
        } else if (g.type === 'molotov') {
          this.audio.playMolotovBreak(g.pos.distanceTo(params.playerPos), g.pos);
          this.particles.spawnFireFlame(g.pos, 5.4);
          this.fireZones.push({
            pos: g.pos.clone(),
            radius: 5.4,
            timer: 6.5,
            tickAccum: 0.25,
            remoteOwnerName: g.remoteOwnerName,
          });
        } else if (g.type === 'flashbang') {
          this.particles.spawnExplosion(g.pos, 0.5);
          const dist = g.pos.distanceTo(params.playerPos);
          if (dist < 18) {
            this.audio.playFlashbangRing();
            params.onPlayerFlashbang(THREE.MathUtils.clamp(1 - dist / 18, 0.25, 1));
          }
          this.bots.bots.forEach((b) => {
            if (b.state !== 'DEAD' && b.state !== 'DYING' && b.position.distanceTo(g.pos) < 16) {
              b.reactionTimer = 3.2;
            }
          });
        }
        this.grenades.splice(i, 1);
      }
    }

    // Zonas de fogo persistente de Coquetel Molotov
    for (let i = this.fireZones.length - 1; i >= 0; i--) {
      const fz = this.fireZones[i];
      fz.timer -= delta;
      if (fz.timer <= 0) {
        this.fireZones.splice(i, 1);
        continue;
      }
      if (Math.random() < delta * 14) {
        this.particles.spawnFireFlame(fz.pos, fz.radius);
      }
      fz.tickAccum += delta;
      if (fz.tickAccum >= 0.25) {
        fz.tickAccum = 0;
        if (!fz.remoteOwnerName) {
          params.onFireDamage?.(fz.pos, fz.radius, 5.0, 'Você', 'Coquetel Molotov');
        }
      }
    }
  }
}
