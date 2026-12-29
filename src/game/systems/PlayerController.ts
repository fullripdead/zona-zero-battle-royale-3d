import * as THREE from 'three';
import { OPTICS_CONFIG, OpticSpec, resolveOpticKind, WEAPONS, BOSS_ABILITY_CONFIG } from '../constants';
import { MOVEMENT_CONFIG } from '../movementConfig';
import { MatchPhase, PlayerInventory, Stance, SurfaceType, WeaponCategory } from '../types';
import {
  attachWeaponToOperatorRig,
  createFirstPersonArms,
  createNameplateSprite,
  createOperatorModel,
  createWeaponMesh,
  OperatorRig,
} from '../world/PropsAndModels';
import { groundHeightAt, WATER_LEVEL } from '../world/Terrain';
import { MapWorld } from '../world/MapBuilder';
import { AudioSystem } from '../audio/AudioSystem';
import type { FinisherVariant } from './finisherMoves';
import { createDefaultInventory } from './LootSystem';
import { RecoilImpulse, WeaponSystem } from './WeaponSystem';
import { VehicleSystem } from './VehicleSystem';
import { RagdollSystem } from './RagdollSystem';

/** Ações que geram micro-animação dedicada de câmera */
export type CameraActionKind =
  | 'jump'
  | 'land'
  | 'vault'
  | 'slide'
  | 'reload'
  | 'equip'
  | 'melee'
  | 'prone'
  | 'stand'
  | 'heal'
  | 'pickup'
  | 'cash'
  | 'throw'
  | 'sprint'
  | 'dash'
  | 'damage';

/**
 * Controlador avançado do Jogador Humano (Game Feel, Ótica & Animação):
 * - Aceleração/desaceleração suaves no solo e controle aéreo limitado
 * - Gravidade assimétrica, coyote time (140ms) e jump buffer (140ms)
 * - Step-up automático em degraus, Mantle/Vault animado, Slide com fricção, Lean lateral com checagem de parede
 * - Sistema completo de ADS (Iron, Red Dot, 2x, 3x, 4x, 6x, 8x) com estabilização por respiração [Shift]
 * - Viewmodel 1ª pessoa com alinhamento central de mira 3D, recarga multifásica (carregador + ferrolho) e recuo
 */
export class PlayerController {
  public position = new THREE.Vector3(0, 120, 0);
  public velocity = new THREE.Vector3();
  public yaw = 0;
  public pitch = 0;
  public targetYaw = 0;
  public targetPitch = 0;

  public health = 100;
  public maxHealth = 100;
  public armor = 100;
  public maxArmor = 150;

  public stance: Stance = 'stand';
  public isSprinting = false;
  public isSliding = false;
  public isDiving = false;
  public isDashing = false;
  public dashTimer = 0;
  public dashVelocity = new THREE.Vector3();
  public isSupine = false;
  public isVaulting = false;
  public isAds = false;
  public adsProgress = 0;
  public isHoldingBreath = false;
  public isThirdPerson = false;
  public isGrounded = false;
  public airPeakY = 0;
  public hasBossSpeed = false;
  public hasBossJump = false;
  public hasBossAim = false;
  /** Duração restante do buff ativo de velocidade (s). */
  public bossSpeedTimer = 0;
  /** Duração restante do buff ativo de super pulo (s). */
  public bossJumpTimer = 0;
  /** Duração restante do buff ativo de mira forte (s). */
  public bossAimTimer = 0;
  public hasBossDash = false;
  public hasBossQuake = false;
  public hasBossSteel = false;
  public hasBossPulse = false;
  public hasBossSteam = false;
  /** Pele de Aço: segundos restantes de dano reduzido. */
  public bossSteelTimer = 0;
  /** Jato de Vapor: segundos restantes de lentidão e mira pesada. */
  public bossSteamSlowTimer = 0;
  /** Descarga: segundos restantes com as habilidades desligadas. */
  public bossAbilityBlockedTimer = 0;
  public isDowned = false;
  public bleedoutTimer = 18;
  /** Enquanto Date.now() for menor que isto, o sangramento fica pausado (aliado no veículo). */
  public bleedoutPausedUntil = 0;
  public inVehicleId: string | null = null;
  public inVehicleSeat: 'driver' | 'passenger' | 'passenger2' | 'passenger3' | null = null;
  public playerName = 'Operador';
  private nameplateSprite: THREE.Sprite | null = null;

  private breathStamina = 100;
  private breathPhase = 0;

  public leanInput = 0; // -1 esquerda, 0 neutro, +1 direita
  public currentLean = 0;

  // Input analógico 360° Mobile Touch
  public analogMoveX = 0;
  public analogMoveY = 0;
  public mobileSprint = false;
  public mobileCrouchHeld = false;

  /** Aliado nocauteado carregado no ombro (id do bot). Bloqueia slide, agachar,
   * deitar, mergulho e mira; libera andar, correr mais devagar e atirar sem ADS. */
  public carriedAllyId: string | null = null;
  /** Aliado humano (LAN) carregado no ombro. */
  public carriedLanAllyId: string | null = null;
  /** Este jogador está sendo carregado por outro (LAN): sem movimento próprio. */
  public beingCarried = false;

  public get isCarryingAlly(): boolean {
    return this.carriedAllyId !== null || this.carriedLanAllyId !== null;
  }

  public setCarriedLanAlly(id: string | null): void {
    this.carriedLanAllyId = id;
    if (id) {
      this.isDiving = false;
      this.isSliding = false;
      this.isAds = false;
      this.stance = 'stand';
    }
  }

  // Coyote time & Jump buffer
  public coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private prevYVel = 0;

  // Slide state (360° Omnimovement)
  private slideTimer = 0;
  private slideCooldownTimer = 0;
  private slideDir = new THREE.Vector3();
  private slideSpeed = 0;

  // Dolphin Dive state (360° Omnimovement)
  private diveTimer = 0;
  private diveCooldownTimer = 0;
  private diveDir = new THREE.Vector3();
  private diveSpeed = 0;
  private diveRoll = 0;
  private lastWishDir = new THREE.Vector3(0, 0, -1);

  // Penalidade de lentidão/atordoamento causada por monstros
  private disruptSlowTimer = 0;
  private disruptSlowFactor = 0.72;

  // Vault state
  private vaultTimer = 0;
  private vaultStartPos = new THREE.Vector3();
  private vaultEndPos = new THREE.Vector3();

  public inventory: PlayerInventory = createDefaultInventory();
  public kills = 0;
  public damageDealt = 0;
  public cash = 0;
  public uavTimer = 0;
  public isInWater = false;
  public isSwimming = false;
  private swimPhase = 0;

  // Cura / Aplicação de placa / Kit de Reparo / Estimulante / Colete Extra
  public isHealing = false;
  public healingType:
    | 'bandage'
    | 'medkit'
    | 'armor_plate'
    | 'self_revive'
    | 'stim'
    | 'adrenaline'
    | 'repair_kit'
    | 'extra_armor_vest'
    | null = null;
  public healingTimer = 0;
  public healingDuration = 0;
  public healFlash = 0;
  public speedBoostTimer = 0;

  // Gancho Tático (Grappling Hook)
  public isGrappling = false;
  public grappleAnchor = new THREE.Vector3();
  public grappleCooldownTimer = 0;
  public grappleTimer = 0;
  public grappleInRange = false;
  public grappleTargetDistance = 0;
  public grappleTargetIsTree = false;
  /** Gancho Tático obtido em baú. */
  public hasGrapple = false;
  /** Usos restantes do gancho no ciclo atual (máx. 3 a cada 30s). */
  public grappleCharges = 0;
  public grappleMaxCharges = 3;
  /** Tempo restante para recuperar os 3 usos. */
  public grappleRechargeTimer = 0;
  private grappleActiveIsTree = false;
  private grappleCableMesh: THREE.Mesh;
  private grappleCableMat: THREE.MeshStandardMaterial;
  private grappleClawGroup: THREE.Group;
  private grappleBeaconRing: THREE.Mesh;
  private grappleBeaconMat: THREE.MeshBasicMaterial;
  private thirdPersonWeaponKey = '';
  private meleeSwingTimer = 0;
  private meleeSwingSide = 1;
  /** Finalização furtiva em andamento: câmera/pose cinematográficas controladas externamente. */
  public isFinishingMove = false;
  private meleeSwingDuration = 0.36;
  private proneBlend = 0;
  // Blends de pose (transições suaves entre andar, correr, deslizar, pular, agachar e curar)
  private bobBlend = 0;
  private vmSprintBlend = 0;
  private vmSlideBlend = 0;
  private vmDiveBlend = 0;
  private vmAirBlend = 0;
  private vmCrouchBlend = 0;
  private vmHealBlend = 0;

  // Estado de inércia de corrida/parada estilo The Last of Us Part II
  private prevHorizSpeed = 0;
  private prevRigYaw = 0;
  private turnBank = 0;
  private stopBrakeTimer = 0;
  private stopBrakeStrength = 0;
  private stopBrakeSide = 1;

  // Callbacks externos de reparo de veículo
  public hasNearbyVehicle?: () => boolean;
  public onRepairVehicle?: () => void;

  // Efeitos de câmera & viewmodel
  private headBobPhase = 0;
  private currentEyeHeight: number = MOVEMENT_CONFIG.eyeHeightStand;
  private currentColliderHeight = 1.75;
  private landingDip = 0;
  private cameraShake = 0;
  private cameraRoll = 0;
  // Impulsos de câmera por ação (pulo, pouso, vault, recarga, faca, equipar, curar, saque...)
  private camAnimPitch = 0;
  private camAnimYaw = 0;
  private camAnimRoll = 0;
  private camAnimY = 0;
  private camAnimFwd = 0;
  private prevProneCamTarget = 0;
  private camActionCooldown = 0;
  private prevReloading = false;
  private prevSprinting = false;
  public recoilPitch = 0;
  public recoilYaw = 0;
  public recoilRoll = 0;
  private pendingRecovPitch = 0;
  private pendingRecovYaw = 0;
  private recoilRecoverDelayTimer = 0;
  private activeRecoilRecoverRate = 0.24;
  private viewmodelRecoilZ = 0;
  private viewmodelRecoilPitch = 0;
  private viewmodelRecoilYaw = 0;
  private boltKickTimer = 0;
  private weaponEquipTimer = 0;
  private lookDeltaX = 0;
  private lookDeltaY = 0;
  /**
   * Tempo restante (s) em que o mouse/giroscópio deu direção no velame.
   * O "cair junto" só corrige o rumo quando o jogador soltou o controle.
   */
  private airManualAimTimer = 0;
  private swayOffsetX = 0;
  private swayOffsetY = 0;
  private footstepTimer = 0;
  private muzzleFlashTimer = 0;
  private airAnimTime = 0;
  private airExitTimer = 0;
  private chuteHeadingYaw = 0;
  private chuteInitialized = false;
  private chuteMouseIdleTimer = 0;
  private chuteBank = 0;
  private chutePitch = 0;
  private landingRollTimer = 0;
  private landingCamBlend = 0;
  private landingFromCamPos = new THREE.Vector3();
  private deathCamTimer = 0;
  private magLockImpulseDone = false;

  // Carne com Osso segurada na mão (modo pet)
  public holdingMeat = false;
  private meatViewGroup: THREE.Group;
  private meatViewMesh: THREE.Mesh;
  private ragdollSystem: RagdollSystem | null = null;

  // Viewmodel 1ª pessoa (arma + braços) + Modelo 3ª pessoa
  public viewmodelGroup = new THREE.Group();
  private viewmodelWeaponHolder = new THREE.Group();
  private activeWeaponMesh: THREE.Group | null = null;
  /** Chave da arma que está abaixando na troca (malha só muda no ponto mais baixo). */
  private pendingWeaponKey: string | null = null;
  /** Item de cura/consumível na mão esquerda em 1ª pessoa. */
  private healItemMesh: THREE.Mesh;
  private fpArms: ReturnType<typeof createFirstPersonArms>;
  /** true quando os antebraços estão na pose alongada dos lançadores. */
  private fpArmsLauncherPose = false;
  private muzzleFlashMesh: THREE.Mesh;
  private thirdPersonRig: OperatorRig;
  private activeRenderedWeaponKey = '';
  private selectedSkin = { primaryColor: 0x3b4436, secondaryColor: 0x222620, accentColor: 0xf59e0b };
  private selectedCamo = { color: 0x23262b, metalness: 0.6, roughness: 0.45 };

  // Vetores temporários reutilizáveis (zero GC no loop)
  private tmpFwd = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpWish = new THREE.Vector3();
  private tmpMove = new THREE.Vector3();
  private tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private tmpTargetPos = new THREE.Vector3();
  private tmpUp = new THREE.Vector3(0, 1, 0);

  public vehicleCameraRoll = 0;

  constructor(
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private world: MapWorld,
    private weapons: WeaponSystem,
    private audio: AudioSystem,
    private vehicles: VehicleSystem | null = null
  ) {
    this.camera.rotation.order = 'YXZ';
    this.viewmodelGroup.visible = false;
    this.camera.add(this.viewmodelGroup);
    this.viewmodelGroup.add(this.viewmodelWeaponHolder);

    const flashGeo = new THREE.SphereGeometry(0.06, 6, 6);
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.92 });
    this.muzzleFlashMesh = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleFlashMesh.visible = false;
    this.viewmodelWeaponHolder.add(this.muzzleFlashMesh);

    this.fpArms = createFirstPersonArms(this.selectedSkin);
    this.viewmodelWeaponHolder.add(this.fpArms.group);
    this.healItemMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.085, 8),
      new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.5, metalness: 0.1, emissive: 0x052e16 })
    );
    this.healItemMesh.position.set(0, -0.055, 0.045);
    this.healItemMesh.rotation.set(1.15, 0, 0);
    this.healItemMesh.visible = false;
    this.fpArms.leftHand.add(this.healItemMesh);

    // Item na mão: pedaço de carne com osso
    this.meatViewGroup = new THREE.Group();
    this.meatViewMesh = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.07, 0),
      new THREE.MeshStandardMaterial({ color: 0xa61b1b, roughness: 0.75, metalness: 0.05 })
    );
    this.meatViewMesh.scale.set(1.25, 0.9, 0.95);
    this.meatViewGroup.add(this.meatViewMesh);
    const meatBone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 0.17, 6),
      new THREE.MeshStandardMaterial({ color: 0xf1e7d0, roughness: 0.7 })
    );
    meatBone.rotation.z = Math.PI / 2;
    meatBone.position.set(0.06, -0.01, 0);
    this.meatViewGroup.add(meatBone);
    this.meatViewGroup.position.set(0.3, -0.24, -0.52);
    this.meatViewGroup.rotation.set(0.2, 0.5, 0.3);
    this.meatViewGroup.visible = false;
    this.viewmodelWeaponHolder.add(this.meatViewGroup);

    this.thirdPersonRig = createOperatorModel(this.selectedSkin);
    this.thirdPersonRig.group.rotation.order = 'YXZ';
    this.thirdPersonRig.group.visible = false;
    this.nameplateSprite = createNameplateSprite(this.playerName, 'self');
    this.thirdPersonRig.group.add(this.nameplateSprite);
    this.scene.add(this.thirdPersonRig.group);

    // Cabo e garra mecânica 3 pontas do Gancho Tático (pré-alocados para zero GC)
    const cableGeo = new THREE.CylinderGeometry(0.026, 0.026, 1, 8);
    cableGeo.rotateX(Math.PI / 2);
    this.grappleCableMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0x451a03,
      emissiveIntensity: 0.45,
      metalness: 0.82,
      roughness: 0.26,
    });
    this.grappleCableMesh = new THREE.Mesh(cableGeo, this.grappleCableMat);
    this.grappleCableMesh.visible = false;
    this.grappleCableMesh.frustumCulled = false;
    this.scene.add(this.grappleCableMesh);

    this.grappleClawGroup = new THREE.Group();
    const clawSteelMat = new THREE.MeshStandardMaterial({
      color: 0xd4d4d8,
      metalness: 0.9,
      roughness: 0.22,
    });
    const clawHub = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.28, 8), clawSteelMat);
    clawHub.rotation.x = Math.PI / 2;
    this.grappleClawGroup.add(clawHub);
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3;
      const prong = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.34, 5), clawSteelMat);
      prong.position.set(Math.cos(ang) * 0.13, Math.sin(ang) * 0.13, -0.05);
      prong.rotation.z = ang - Math.PI / 2;
      prong.rotation.x = -0.62;
      this.grappleClawGroup.add(prong);
    }
    this.grappleBeaconMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    });
    this.grappleBeaconRing = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.27, 20),
      this.grappleBeaconMat
    );
    this.grappleBeaconRing.position.z = 0.08;
    this.grappleClawGroup.add(this.grappleBeaconRing);
    this.grappleClawGroup.visible = false;
    this.scene.add(this.grappleClawGroup);
  }

  public setRagdollSystem(system: RagdollSystem): void {
    this.ragdollSystem = system;
  }

  public setHoldingMeat(holding: boolean): void {
    this.holdingMeat = holding;
    this.meatViewGroup.visible = holding;
  }

  /**
   * Ragdoll do jogador ao morrer: o próprio corpo (3ª pessoa) cai com física real.
   * A kill cam mostra o corpo caindo até o chão.
   */
  public startDeathRagdoll(
    dirX: number,
    dirZ: number,
    system: RagdollSystem,
    opts?: { speed?: number; lift?: number; spin?: number }
  ): void {
    this.ragdollSystem = system;
    this.viewmodelGroup.visible = false;
    this.muzzleFlashMesh.visible = false;
    this.grappleCableMesh.visible = false;
    this.grappleClawGroup.visible = false;
    this.isFinishingMove = false;
    const rig = this.thirdPersonRig;
    rig.group.visible = true;
    rig.parachute.visible = false;
    rig.group.position.copy(this.position);
    rig.group.rotation.set(0, this.yaw + Math.PI, 0, 'YXZ');
    rig.torso.position.set(0, 0.78, 0);
    rig.leftArm.position.set(0.32, 0.56, 0);
    rig.rightArm.position.set(-0.32, 0.56, 0);
    // Pose inicial relaxada (não de boneco duro): braços abertos, cotovelos e joelhos dobrados.
    rig.torso.rotation.set(0.06, 0, 0);
    rig.head.rotation.set(0.2, 0.12, 0.08);
    rig.leftArm.rotation.set(-0.28, 0, 0.42);
    rig.rightArm.rotation.set(-0.22, 0, -0.4);
    rig.leftForearm.rotation.set(-0.62, 0, 0);
    rig.rightForearm.rotation.set(-0.55, 0, 0);
    rig.leftLeg.rotation.set(-0.12, 0, 0.1);
    rig.rightLeg.rotation.set(-0.08, 0, -0.09);
    rig.leftShin.rotation.set(0.38, 0, 0);
    rig.rightShin.rotation.set(0.3, 0, 0);
    rig.leftLeg.position.y = 0.78;
    rig.rightLeg.position.y = 0.78;
    rig.group.updateMatrixWorld(true);
    system.release('player');
    const speed = opts?.speed ?? 4.6;
    const lift = opts?.lift ?? 1.9;
    system.start('player', rig, {
      vx: dirX * speed,
      vy: lift,
      vz: dirZ * speed,
      groundY: groundHeightAt(this.position.x, this.position.z),
      spin: opts?.spin ?? 1,
    });
  }

  public getActiveOpticSpec(): OpticSpec {
    const activeWpn = this.inventory.weapons[this.inventory.activeSlot];
    if (!activeWpn) return OPTICS_CONFIG.iron;
    const def = WEAPONS[activeWpn.defId];
    const kind = resolveOpticKind(activeWpn.attachments, def?.category, def?.id);
    return OPTICS_CONFIG[kind];
  }

  public getTargetAdsFov(baseFov: number): number {
    const activeWpn = this.inventory.weapons[this.inventory.activeSlot];
    if (!activeWpn) return baseFov;
    const def = WEAPONS[activeWpn.defId];
    const optic = this.getActiveOpticSpec();
    if (optic.kind === 'iron' || optic.kind === 'reddot') {
      return Math.min(def.adsZoomFov, optic.adsFov);
    }
    return optic.adsFov;
  }

  public setPlayerName(name: string): void {
    const clean = (name || 'Operador').trim() || 'Operador';
    this.playerName = clean;
    if (this.nameplateSprite) {
      this.thirdPersonRig.group.remove(this.nameplateSprite);
      (this.nameplateSprite.material as THREE.SpriteMaterial).map?.dispose();
      this.nameplateSprite.material.dispose();
    }
    this.nameplateSprite = createNameplateSprite(this.playerName, 'self');
    this.thirdPersonRig.group.add(this.nameplateSprite);
  }

  public setAppearance(
    skin: { primaryColor: number; secondaryColor: number; accentColor: number },
    camo: { color: number; metalness: number; roughness: number },
    thirdPersonDefault: boolean,
    playerName?: string
  ): void {
    if (playerName) {
      this.playerName = playerName.trim() || this.playerName;
    }
    this.selectedSkin = skin;
    this.scene.remove(this.thirdPersonRig.group);
    this.thirdPersonRig = createOperatorModel(skin);
    this.thirdPersonRig.group.rotation.order = 'YXZ';
    this.thirdPersonRig.group.visible = false;
    this.nameplateSprite = createNameplateSprite(this.playerName, 'self');
    this.thirdPersonRig.group.add(this.nameplateSprite);
    this.scene.add(this.thirdPersonRig.group);

    this.viewmodelWeaponHolder.remove(this.fpArms.group);
    this.fpArms = createFirstPersonArms(skin);
    this.fpArmsLauncherPose = false;
    this.viewmodelWeaponHolder.add(this.fpArms.group);
    this.fpArms.leftHand.add(this.healItemMesh);

    this.selectedCamo = camo;
    // 3ª pessoa desativada a pé (mantida apenas dentro de veículos)
    this.isThirdPerson = false;
    void thirdPersonDefault;
    this.activeRenderedWeaponKey = '';
    this.thirdPersonWeaponKey = '';
    this.activeWeaponMesh = null;
  }

  public resetForMatch(planeStart: THREE.Vector3): void {
    this.ragdollSystem?.release('player');
    this.setHoldingMeat(false);
    this.position.copy(planeStart);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = -0.25;
    this.targetYaw = 0;
    this.targetPitch = -0.25;
    this.health = 100;
    this.armor = 100;
    this.maxArmor = 150;
    this.stance = 'stand';
    this.isSprinting = false;
    this.isSliding = false;
    this.isDiving = false;
    this.isSupine = false;
    this.proneBlend = 0;
    this.isVaulting = false;
    this.isAds = false;
    this.adsProgress = 0;
    this.isHoldingBreath = false;
    this.breathStamina = 100;
    this.isDowned = false;
    this.isGrounded = false;
    this.isInWater = false;
    this.isSwimming = false;
    this.swimPhase = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.slideTimer = 0;
    this.slideCooldownTimer = 0;
    this.diveTimer = 0;
    this.diveCooldownTimer = 0;
    this.diveRoll = 0;
    this.disruptSlowTimer = 0;
    this.vaultTimer = 0;
    this.leanInput = 0;
    this.currentLean = 0;
    this.analogMoveX = 0;
    this.analogMoveY = 0;
    this.mobileSprint = false;
    this.mobileCrouchHeld = false;
    this.currentEyeHeight = MOVEMENT_CONFIG.eyeHeightStand;
    this.currentColliderHeight = 1.75;
    this.landingDip = 0;
    this.cameraShake = 0;
    this.cameraRoll = 0;
    this.camAnimPitch = 0;
    this.camAnimYaw = 0;
    this.camAnimRoll = 0;
    this.camAnimY = 0;
    this.camAnimFwd = 0;
    this.prevProneCamTarget = 0;
    this.camActionCooldown = 0;
    this.prevReloading = false;
    this.prevSprinting = false;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilRoll = 0;
    this.pendingRecovPitch = 0;
    this.pendingRecovYaw = 0;
    this.recoilRecoverDelayTimer = 0;
    this.viewmodelRecoilZ = 0;
    this.viewmodelRecoilPitch = 0;
    this.viewmodelRecoilYaw = 0;
    this.boltKickTimer = 0;
    this.weaponEquipTimer = 0;
    this.pendingWeaponKey = null;
    this.healItemMesh.visible = false;
    this.bleedoutTimer = 18;
    this.bleedoutPausedUntil = 0;
    this.inVehicleId = null;
    this.kills = 0;
    this.damageDealt = 0;
    this.cash = 0;
    this.uavTimer = 0;
    this.isHealing = false;
    this.healingType = null;
    this.healFlash = 0;
    this.speedBoostTimer = 0;
    this.hasBossSpeed = false;
    this.hasBossJump = false;
    this.hasBossAim = false;
    this.hasBossDash = false;
    this.hasBossQuake = false;
    this.hasBossSteel = false;
    this.hasBossPulse = false;
    this.hasBossSteam = false;
    this.bossSpeedTimer = 0;
    this.bossJumpTimer = 0;
    this.bossAimTimer = 0;
    this.bossSteelTimer = 0;
    this.bossSteamSlowTimer = 0;
    this.bossAbilityBlockedTimer = 0;
    this.isGrappling = false;
    this.grappleCooldownTimer = 0;
    this.grappleTimer = 0;
    this.grappleInRange = false;
    this.grappleTargetDistance = 0;
    this.grappleTargetIsTree = false;
    this.grappleActiveIsTree = false;
    this.hasGrapple = false;
    this.grappleCharges = 0;
    this.grappleRechargeTimer = 0;
    this.grappleCableMesh.visible = false;
    this.grappleClawGroup.visible = false;
    this.inventory = createDefaultInventory();
    this.activeRenderedWeaponKey = '';
    this.thirdPersonWeaponKey = '';
    this.activeWeaponMesh = null;
    this.meleeSwingTimer = 0;
    this.meleeSwingSide = 1;
    this.airAnimTime = 0;
    this.airExitTimer = 0;
    this.chuteHeadingYaw = 0;
    this.chuteInitialized = false;
    this.chuteMouseIdleTimer = 0;
    this.chuteBank = 0;
    this.chutePitch = 0;
    this.landingRollTimer = 0;
    this.landingCamBlend = 0;
    this.deathCamTimer = 0;
    this.magLockImpulseDone = false;
  }

  public initAirDropHeading(yaw: number): void {
    this.chuteHeadingYaw = yaw;
    this.chuteInitialized = true;
    this.airManualAimTimer = 0;
    this.airAnimTime = 0;
    this.airExitTimer = 0.68;
    this.chuteMouseIdleTimer = 0;
    this.chuteBank = 0;
    this.chutePitch = 0.12;
  }

  /** Pode abrir o paraquedas de emergência a pé (telhado, helicóptero, gancho)? */
  public canDeployParachute(): boolean {
    if (this.inVehicleId || this.isDowned || this.isGrounded || this.isGrappling || this.isVaulting) {
      return false;
    }
    if (this.velocity.y > -7.5) return false;
    const sup = this.world.getSupportHeight(this.position.x, this.position.z, this.position.y);
    return this.position.y - sup.y > MOVEMENT_CONFIG.fallParachuteMinHeight;
  }

  public onParachuteOpen(): void {
    this.velocity.y = Math.max(this.velocity.y, -7.5);
    this.airExitTimer = 0;
    if (!this.chuteInitialized) {
      this.chuteHeadingYaw = this.yaw;
      this.chuteInitialized = true;
    }
    this.addCameraShake(0.14);
  }

  public triggerDeathCamera(): void {
    this.deathCamTimer = 1.25;
    this.viewmodelGroup.visible = false;
  }

  public updateDeathCamera(delta: number): void {
    if (this.deathCamTimer <= 0) return;
    this.deathCamTimer = Math.max(0, this.deathCamTimer - delta);
    const t = 1 - this.deathCamTimer / 1.25;
    const eased = 1 - Math.pow(1 - t, 2); // Easing mais suave
    const floorY = this.world.getSupportHeight(this.position.x, this.position.z, this.position.y).y;

    // Altura final mais estável e levemente acima do solo para evitar clipping
    const targetY = floorY + 0.42;

    // Interpola posição Y suavemente
    this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetY, Math.min(1, delta * 5.0));

    // Garante que a câmera permaneça na posição do jogador enquanto cai
    this.camera.position.x = this.position.x;
    this.camera.position.z = this.position.z;

    this.tmpEuler.set(
      THREE.MathUtils.lerp(this.pitch, -0.45, eased), // Olha um pouco mais para baixo
      this.yaw + eased * 0.45, // Rotação de queda mais dramática porém suave
      eased * 0.85,
      'YXZ'
    );
    this.camera.quaternion.setFromEuler(this.tmpEuler);
  }

  public addLookDelta(dx: number, dy: number): void {
    this.lookDeltaX += dx;
    this.lookDeltaY += dy;
  }

  /** Aplica delta de rotação do giroscópio (em radianos) */
  public addGyroDelta(dx: number, dy: number, invertX: boolean, invertY: boolean): void {
    this.airManualAimTimer = 2.5;
    this.yaw += invertX ? -dx : dx;
    this.targetYaw = this.yaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + (invertY ? -dy : dy), -1.45, 1.45);
    this.targetPitch = this.pitch;
    this.onManualAimDelta(invertY ? -dy : dy, invertX ? -dx : dx);
  }

  /** Aplica rotação do mouse 1:1 sem delay/inércia de suavização */
  public applyMouseLook(
    deltaYaw: number,
    deltaPitch: number,
    minPitch: number,
    maxPitch: number
  ): void {
    this.yaw += deltaYaw;
    this.targetYaw = this.yaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, minPitch, maxPitch);
    this.targetPitch = this.pitch;
    this.airManualAimTimer = 2.5;
    this.onManualAimDelta(deltaPitch, deltaYaw);
  }

  /** Ajuste de mira vindo da assistência (Mira Forte): não conta como movimento manual. */
  public applyAimAssistLook(deltaYaw: number, deltaPitch: number, minPitch: number, maxPitch: number): void {
    this.yaw += deltaYaw;
    this.targetYaw = this.yaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, minPitch, maxPitch);
    this.targetPitch = this.pitch;
  }

  /** Sincroniza imediatamente o quaternion da câmera antes de disparar (a pé ou em veículo, zero atraso no clique) */
  public syncCameraQuaternionImmediate(): void {
    if (this.inVehicleId) {
      this.tmpEuler.set(
        THREE.MathUtils.clamp(this.pitch + this.recoilPitch, -0.85, 0.65),
        this.yaw + this.recoilYaw,
        this.vehicleCameraRoll + this.recoilRoll * 0.35,
        'YXZ'
      );
      this.camera.quaternion.setFromEuler(this.tmpEuler);
      return;
    }
    this.tmpEuler.set(
      THREE.MathUtils.clamp(this.pitch + this.recoilPitch, -1.45, 1.45),
      this.yaw + this.recoilYaw,
      this.cameraRoll + this.recoilRoll,
      'YXZ'
    );
    this.camera.quaternion.setFromEuler(this.tmpEuler);
  }

  /**
   * Move na horizontal em sub-passos curtos (≤ 0,16 m) resolvendo colisão a cada passo.
   * Sem isso, em frame longo / FPS baixo o deslocamento de um único frame era maior que
   * a espessura das paredes das casas e o jogador atravessava a parede (tunnelling).
   */
  private moveHorizontalWithCollisions(dx: number, dz: number): void {
    const distance = Math.hypot(dx, dz);
    if (distance < 0.0001) return;
    // Sub-passos curtos (≤ 0,12 m): em FPS baixo o corpo continua sem atravessar paredes finas.
    const steps = Math.min(48, Math.max(1, Math.ceil(distance / 0.08)));
    const sx = dx / steps;
    const sz = dz / steps;
    for (let s = 0; s < steps; s++) {
      this.position.x += sx;
      this.position.z += sz;
      this.world.resolveCircleCollisions(
        this.position,
        MOVEMENT_CONFIG.playerRadius,
        this.currentColliderHeight,
        MOVEMENT_CONFIG.stepUpHeight
      );
      this.vehicles?.resolvePlayerCollision(
        this.position,
        MOVEMENT_CONFIG.playerRadius,
        this.currentColliderHeight
      );
    }
  }

  /**
   * Kill cam: além de esconder o viewmodel, mostra o próprio corpo caído no chão
   * para o jogador conseguir se ver na cena de morte.
   */
  public showKillCamBody(): void {
    this.viewmodelGroup.visible = false;
    this.muzzleFlashMesh.visible = false;
    this.grappleCableMesh.visible = false;
    this.grappleClawGroup.visible = false;
    this.isFinishingMove = false;

    const rig = this.thirdPersonRig;
    rig.group.visible = true;
    rig.parachute.visible = false;
    rig.group.position.set(this.position.x, this.position.y + 0.06, this.position.z);
    // Corpo de bruços, caído na direção em que estava olhando.
    rig.group.rotation.set(1.45, this.yaw + Math.PI, 0.12, 'YXZ');

    rig.torso.rotation.set(0.1, 0.18, 0);
    rig.head.rotation.set(-0.4, 0.55, 0);
    rig.leftArm.rotation.set(-0.45, 0, 0.85);
    rig.rightArm.rotation.set(-0.3, 0, -0.9);
    rig.leftForearm.rotation.set(-0.55, 0, 0);
    rig.rightForearm.rotation.set(-0.4, 0, 0);
    rig.leftLeg.rotation.set(0.1, 0, 0.16);
    rig.rightLeg.rotation.set(-0.08, 0, -0.14);
    rig.leftShin.rotation.set(0.25, 0, 0);
    rig.rightShin.rotation.set(0.18, 0, 0);
    rig.leftLeg.position.y = 0.78;
    rig.rightLeg.position.y = 0.78;
  }

  public hideAllPlayerModels(): void {
    this.ragdollSystem?.release('player');
    this.viewmodelGroup.visible = false;
    this.muzzleFlashMesh.visible = false;
    this.thirdPersonRig.group.visible = false;
    this.thirdPersonRig.parachute.visible = false;
    this.grappleCableMesh.visible = false;
    this.grappleClawGroup.visible = false;
  }

  /**
   * Prepara o corpo para a finalização em 3ª pessoa (viewmodel escondido, rig visível)
   * e deixa na mão a arma usada na animação.
   */
  public enterFinishingMove(weaponId?: string | null): void {
    this.isFinishingMove = true;
    this.stance = 'stand';
    this.isAds = false;
    this.adsProgress = 0;
    this.isSprinting = false;
    this.isSliding = false;
    this.isHealing = false;
    this.velocity.set(0, 0, 0);
    this.viewmodelGroup.visible = false;
    this.thirdPersonRig.group.visible = true;
    this.thirdPersonRig.group.position.copy(this.position);
    this.thirdPersonRig.group.rotation.set(0, this.yaw + Math.PI, 0, 'YXZ');
    attachWeaponToOperatorRig(this.thirdPersonRig, weaponId ?? this.getActiveWeaponId());
  }

  /** Suporte da arma do corpo em 3ª pessoa (usado pelo clarão da finalização). */
  public getThirdPersonWeaponMount(): THREE.Group {
    return this.thirdPersonRig.weaponMount;
  }

  /** Arma equipada no slot ativo (id do catálogo) ou null se o slot estiver vazio. */
  public getActiveWeaponId(): string | null {
    return this.inventory.weapons[this.inventory.activeSlot]?.defId ?? null;
  }

  /** Categoria da arma equipada (para escolher a variação armada compatível). */
  public getActiveWeaponCategory(): WeaponCategory | null {
    const id = this.getActiveWeaponId();
    if (!id) return null;
    return WEAPONS[id]?.category ?? null;
  }

  /** Pose do atacante na timeline da finalização — definida pela variação escolhida. */
  public applyFinishingAttackerPose(
    variant: FinisherVariant,
    t: number,
    victimYaw: number
  ): void {
    const rig = this.thirdPersonRig;

    rig.group.position.copy(this.position);
    rig.group.rotation.set(0, victimYaw, 0, 'YXZ');

    variant.attacker(rig, t, variant.duration);
  }

  /** Devolve câmera e controle ao estado normal após a finalização. */
  public exitFinishingMove(): void {
    this.isFinishingMove = false;
    this.thirdPersonRig.group.visible = false;
    // Devolve a arma real do loadout ao corpo em 3ª pessoa.
    attachWeaponToOperatorRig(this.thirdPersonRig, this.getActiveWeaponId());
    this.viewmodelGroup.visible = !this.inVehicleId;
    this.thirdPersonRig.group.rotation.set(0, 0, 0, 'YXZ');
    this.thirdPersonRig.group.position.copy(this.position);
    this.thirdPersonRig.torso.rotation.set(0, 0, 0);
    this.thirdPersonRig.head.rotation.set(0, 0, 0);
    this.thirdPersonRig.leftArm.rotation.set(0, 0, 0);
    this.thirdPersonRig.rightArm.rotation.set(0, 0, 0);
    this.thirdPersonRig.leftForearm.rotation.set(0, 0, 0);
    this.thirdPersonRig.rightForearm.rotation.set(0, 0, 0);
    this.thirdPersonRig.leftLeg.rotation.set(0, 0, 0);
    this.thirdPersonRig.rightLeg.rotation.set(0, 0, 0);
    this.thirdPersonRig.leftShin.rotation.set(0, 0, 0);
    this.thirdPersonRig.rightShin.rotation.set(0, 0, 0);
    this.thirdPersonRig.leftLeg.position.y = 0.78;
    this.thirdPersonRig.rightLeg.position.y = 0.78;
  }

  public triggerMeleeSlash(): void {
    this.meleeSwingTimer = this.meleeSwingDuration;
    this.meleeSwingSide *= -1;
    this.addCameraShake(0.016);
    this.playCameraAction('melee');
  }

  public addCameraShake(amount: number): void {
    this.cameraShake = Math.min(1.0, this.cameraShake + amount);
  }

  /**
   * Micro-animação de câmera específica para cada ação do operador.
   * A câmera responde com um impulso amortecido (pitch/yaw/roll/altura/avanço),
   * então pular, pousar, transpor, recarregar, sacar, curar e golpear têm
   * "assinaturas" diferentes sem nunca tirar o controle do mouse do jogador.
   */
  public playCameraAction(kind: CameraActionKind): void {
    const jitter = (scale: number) => (Math.random() - 0.5) * scale;
    // Mirando (ADS): a micro-animação de câmera cai para ~20% para a mira não sair do alvo
    const adsDamp = this.isAds || this.adsProgress > 0.25 ? 0.2 : 1;
    const scale = (this.camActionCooldown > 0 ? 0.55 : 1) * adsDamp;
    this.camActionCooldown = 0.035;
    switch (kind) {
      case 'jump':
        this.camAnimPitch -= 0.028 * scale;
        this.camAnimY += 0.045 * scale;
        this.camAnimFwd += 0.035 * scale;
        this.camAnimRoll += jitter(0.02);
        break;
      case 'land':
        this.camAnimPitch += 0.030 * scale;
        this.camAnimY -= 0.030 * scale;
        this.camAnimRoll += jitter(0.035);
        break;
      case 'vault':
        this.camAnimPitch -= 0.055 * scale;
        this.camAnimRoll += 0.055 * scale + jitter(0.02);
        this.camAnimFwd += 0.11 * scale;
        this.camAnimY += 0.025 * scale;
        break;
      case 'dash':
        this.camAnimPitch -= 0.07 * scale;
        this.camAnimFwd += 0.28 * scale;
        this.camAnimY += 0.03 * scale;
        this.camAnimRoll += jitter(0.03);
        break;
      case 'slide':
        this.camAnimPitch += 0.030 * scale;
        this.camAnimRoll += 0.075 * scale;
        this.camAnimY -= 0.026 * scale;
        break;
      case 'reload':
        this.camAnimRoll += 0.024 * scale;
        this.camAnimPitch += 0.014 * scale;
        this.camAnimY -= 0.010 * scale;
        break;
      case 'equip':
        this.camAnimY -= 0.036 * scale;
        this.camAnimRoll += 0.026 * scale;
        this.camAnimPitch += 0.012 * scale;
        break;
      case 'melee':
        this.camAnimRoll += 0.045 * scale;
        this.camAnimYaw += 0.032 * scale;
        this.camAnimFwd += 0.06 * scale;
        break;
      case 'prone':
        // Queda do corpo: a câmera desce com peso e assenta com um leve jogo lateral
        this.camAnimPitch += 0.042 * scale;
        this.camAnimY -= 0.034 * scale;
        this.camAnimRoll += jitter(0.024);
        break;
      case 'stand':
        this.camAnimPitch -= 0.032 * scale;
        this.camAnimY += 0.024 * scale;
        this.camAnimRoll += jitter(0.014);
        break;
      case 'heal':
        this.camAnimRoll -= 0.020 * scale;
        this.camAnimPitch += 0.016 * scale;
        this.camAnimY -= 0.012 * scale;
        break;
      case 'pickup':
        this.camAnimPitch += 0.020 * scale;
        this.camAnimY -= 0.018 * scale;
        break;
      case 'cash':
        this.camAnimRoll -= 0.016 * scale;
        this.camAnimY -= 0.010 * scale;
        break;
      case 'throw':
        this.camAnimPitch -= 0.032 * scale;
        this.camAnimFwd += 0.05 * scale;
        break;
      case 'sprint':
        this.camAnimPitch += 0.012 * scale;
        this.camAnimFwd += 0.035 * scale;
        break;
      case 'damage':
        this.camAnimRoll += jitter(0.07);
        this.camAnimPitch += jitter(0.05);
        break;
    }
  }

  public applyDisruption(duration: number, slowFactor = 0.72, interruptActions = true): void {
    this.disruptSlowTimer = Math.max(this.disruptSlowTimer, duration);
    this.disruptSlowFactor = Math.min(this.disruptSlowFactor, slowFactor);
    this.addCameraShake(0.24);
    if (interruptActions) {
      this.weapons.cancelReload();
      this.cancelHealing();
    }
  }

  public triggerGrapple(): boolean {
    if (this.isGrappling) {
      this.cancelGrapple(true);
      return true;
    }
    if (
      this.isDowned ||
      this.inVehicleId ||
      !this.hasGrapple ||
      this.grappleCharges <= 0 ||
      this.grappleCooldownTimer > 0
    ) {
      return false;
    }

    this.tmpTargetPos.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const hit = this.world.raycastGrapple(
      this.camera.position,
      this.tmpTargetPos,
      MOVEMENT_CONFIG.grappleMaxRange
    );
    if (!hit.hit || hit.distance < 3.2 || hit.distance > MOVEMENT_CONFIG.grappleMaxRange) {
      return false;
    }

    this.isGrappling = true;
    this.isSliding = false;
    this.isDiving = false;
    this.isVaulting = false;
    this.isAds = false;
    this.stance = 'stand';
    this.isGrounded = false;
    this.grappleAnchor.copy(hit.point);
    this.grappleActiveIsTree = hit.isTree;
    this.grappleTimer = 0;
    this.grappleCooldownTimer = MOVEMENT_CONFIG.grappleCooldown;
    this.grappleCharges = Math.max(0, this.grappleCharges - 1);
    if (this.grappleCharges <= 0) {
      this.grappleRechargeTimer = 30;
    }
    this.velocity.y = Math.max(this.velocity.y, 4.8);

    const accentHex = hit.isTree ? 0x34d399 : 0xf59e0b;
    this.grappleBeaconMat.color.setHex(accentHex);
    this.grappleCableMat.color.setHex(hit.isTree ? 0x10b981 : 0xf59e0b);
    this.grappleCableMat.emissive.setHex(hit.isTree ? 0x064e3b : 0x451a03);

    this.grappleCableMesh.visible = true;
    this.grappleClawGroup.visible = true;
    this.grappleClawGroup.position.copy(hit.point);
    this.grappleClawGroup.lookAt(this.camera.position);
    this.addCameraShake(0.08);
    this.audio.playGrapple(hit.isTree);
    return true;
  }

  public cancelGrapple(slingshot = false): void {
    if (!this.isGrappling) return;
    this.isGrappling = false;
    this.grappleActiveIsTree = false;
    this.grappleCableMesh.visible = false;
    this.grappleClawGroup.visible = false;
    if (slingshot) {
      this.velocity.x *= 1.14;
      this.velocity.z *= 1.14;
      this.velocity.y = Math.max(this.velocity.y, MOVEMENT_CONFIG.grappleSlingshotUpVel);
      this.isGrounded = false;
      this.coyoteTimer = 0;
    }
  }

  public triggerJump(): void {
    if (this.isGrappling) {
      this.cancelGrapple(true);
      this.jumpBufferTimer = 0;
      return;
    }
    // Slide Cancel (Omnimovement): cancelar slide com Espaço devolve postura + impulso rápido
    if (this.isSliding && !this.isDowned) {
      this.isSliding = false;
      this.stance = 'stand';
      this.mobileCrouchHeld = false;
      this.slideTimer = 0;
      this.slideCooldownTimer = Math.min(this.slideCooldownTimer, 0.14);
      this.velocity.x *= MOVEMENT_CONFIG.slideCancelJumpBoost;
      this.velocity.z *= MOVEMENT_CONFIG.slideCancelJumpBoost;
      this.velocity.y = MOVEMENT_CONFIG.jumpVelocity;
      this.isGrounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      // Mira forte: o slide solta a arma na hora para o ADS assentar sem atraso.
      if (this.isAds) this.adsProgress = Math.max(this.adsProgress, 0.45);
      this.playCameraAction('jump');
      this.audio.playLandingImpact(this.surfaceUnderFeet(), 0.26);
      return;
    }
    this.jumpBufferTimer = MOVEMENT_CONFIG.jumpBufferTime;
  }

  public triggerDash(direction: THREE.Vector3, speed = 52): void {
    if (this.isDowned || this.inVehicleId) return;
    const dir = direction.clone();
    if (dir.lengthSq() < 0.0001) dir.set(0, 0, -1);
    dir.normalize();
    this.isDashing = true;
    this.dashTimer = 0.28;
    this.dashVelocity.copy(dir).multiplyScalar(speed);
    this.isGrounded = false;
    this.coyoteTimer = 0;
    this.playCameraAction('dash');
  }

  public triggerWeaponEquip(): void {
    this.weaponEquipTimer = MOVEMENT_CONFIG.weaponEquipDuration;
    this.playCameraAction('equip');
    this.audio.playWeaponSwitch();
  }

  public setCarriedAlly(id: string | null): void {
    this.carriedAllyId = id;
    if (id) {
      this.isDiving = false;
      this.isSliding = false;
      this.isAds = false;
      this.stance = 'stand';
    }
  }

  public setBeingCarriedVisual(active: boolean): void {
    if (active) {
      this.viewmodelGroup.visible = false;
      this.thirdPersonRig.group.visible = true;
    } else {
      this.thirdPersonRig.group.visible = false;
      this.viewmodelGroup.visible = !this.inVehicleId;
    }
  }

  public updateCarriedPose(yaw: number): void {
    const rig = this.thirdPersonRig;
    rig.group.position.copy(this.position);
    rig.group.rotation.set(Math.PI / 2, yaw, 0, 'YXZ');
    rig.torso.rotation.set(0.16, 0, 0);
    rig.head.rotation.set(-0.38, 0, 0);
    rig.leftArm.rotation.set(-1.2, 0, -0.26);
    rig.rightArm.rotation.set(-1.05, 0, 0.26);
    rig.leftForearm.rotation.set(-0.35, 0, 0);
    rig.rightForearm.rotation.set(-0.3, 0, 0);
    rig.leftLeg.rotation.set(-0.22, 0, 0.1);
    rig.rightLeg.rotation.set(-0.42, 0, -0.1);
    rig.leftShin.rotation.set(0.6, 0, 0);
    rig.rightShin.rotation.set(0.38, 0, 0);
  }

  public triggerDive(keys: Set<string>): void {
    if (
      this.isDowned ||
      this.carriedAllyId ||
      this.carriedLanAllyId ||
      this.beingCarried ||
      !(keys.has('ShiftLeft') || this.mobileSprint) ||
      this.isVaulting ||
      this.isDiving ||
      this.inVehicleId ||
      this.diveCooldownTimer > 0 ||
      (!this.isGrounded && this.coyoteTimer <= 0)
    ) {
      return;
    }

    this.tmpFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.diveDir.set(0, 0, 0);
    if (keys.has('KeyW')) this.diveDir.add(this.tmpFwd);
    if (keys.has('KeyS')) this.diveDir.sub(this.tmpFwd);
    if (keys.has('KeyD')) this.diveDir.add(this.tmpRight);
    if (keys.has('KeyA')) this.diveDir.sub(this.tmpRight);
    if (Math.abs(this.analogMoveX) > 0.05 || Math.abs(this.analogMoveY) > 0.05) {
      this.diveDir.addScaledVector(this.tmpFwd, this.analogMoveY);
      this.diveDir.addScaledVector(this.tmpRight, this.analogMoveX);
    }

    if (this.diveDir.lengthSq() > 0.01) {
      this.diveDir.normalize();
    } else {
      const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      if (hSpeed > 0.5) {
        this.diveDir.set(this.velocity.x / hSpeed, 0, this.velocity.z / hSpeed);
      } else {
        this.diveDir.copy(this.tmpFwd);
      }
    }

    this.isDiving = true;
    this.isSliding = false;
    this.isSprinting = false;
    this.stance = 'prone';
    this.diveTimer = MOVEMENT_CONFIG.diveDuration;
    this.diveCooldownTimer = MOVEMENT_CONFIG.diveCooldown;
    this.isGrounded = false;
    this.coyoteTimer = 0;

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.diveSpeed = Math.max(MOVEMENT_CONFIG.diveHorizontalSpeed, horizSpeed * 1.15);
    this.velocity.x = this.diveDir.x * this.diveSpeed;
    this.velocity.z = this.diveDir.z * this.diveSpeed;
    this.velocity.y = MOVEMENT_CONFIG.diveUpVelocity;
    this.diveRoll = this.diveDir.dot(this.tmpRight) * MOVEMENT_CONFIG.diveRollAmount;
    this.playCameraAction('slide');
    this.audio.playFootstep(this.surfaceUnderFeet(), true);
    this.audio.playSlide(this.surfaceUnderFeet());
  }

  public triggerCrouchOrSlide(keys?: Set<string>, isMobileToggle = false): void {
    if (this.isDowned || this.carriedAllyId || this.carriedLanAllyId || this.beingCarried || this.isVaulting || this.isDiving) return;

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    // Calcula direção instantânea pelas teclas pressionadas ou analógico mobile (garante 360° perfeito na hora)
    this.tmpFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.tmpWish.set(0, 0, 0);
    if (keys) {
      if (keys.has('KeyW')) this.tmpWish.add(this.tmpFwd);
      if (keys.has('KeyS')) this.tmpWish.sub(this.tmpFwd);
      if (keys.has('KeyD')) this.tmpWish.add(this.tmpRight);
      if (keys.has('KeyA')) this.tmpWish.sub(this.tmpRight);
    }
    if (Math.abs(this.analogMoveX) > 0.05 || Math.abs(this.analogMoveY) > 0.05) {
      this.tmpWish.addScaledVector(this.tmpFwd, this.analogMoveY);
      this.tmpWish.addScaledVector(this.tmpRight, this.analogMoveX);
    }
    const hasLiveWish = this.tmpWish.lengthSq() > 0.01;
    // Slide só com corrida ativa: Shift (PC), sprint do mobile ou botão de correr do
    // controle. Andando normalmente o botão/tecla apenas agacha.
    const isTryingSprint = Boolean((keys?.has('ShiftLeft') || this.mobileSprint) && hasLiveWish);
    const wantsFluidSlide = this.isSprinting || isTryingSprint;

    if (
      !this.isSliding &&
      (this.isGrounded || this.coyoteTimer > 0) &&
      !this.isInWater &&
      !this.isAds &&
      this.slideCooldownTimer <= 0 &&
      wantsFluidSlide
    ) {
      this.isSliding = true;
      this.isSprinting = false;
      this.mobileCrouchHeld = false;
      this.slideTimer = MOVEMENT_CONFIG.slideDuration;
      this.slideCooldownTimer = MOVEMENT_CONFIG.slideCooldown;
      this.stance = 'crouch';

      // Omni-Slide 360° ultra-fluido: usa exatamente a diagonal W+A / W+D / analógico ou direção atual do movimento
      if (hasLiveWish) {
        this.slideDir.copy(this.tmpWish).normalize();
      } else if (this.lastWishDir.lengthSq() > 0.01) {
        this.slideDir.copy(this.lastWishDir).normalize();
      } else if (horizSpeed > 0.5) {
        this.slideDir.set(this.velocity.x / horizSpeed, 0, this.velocity.z / horizSpeed);
      } else {
        this.slideDir.copy(this.tmpFwd);
      }
      this.slideSpeed = Math.max(MOVEMENT_CONFIG.slideInitialSpeed, horizSpeed * 1.32);
      this.velocity.x = this.slideDir.x * this.slideSpeed;
      this.velocity.z = this.slideDir.z * this.slideSpeed;
      this.playCameraAction('slide');
      this.audio.playFootstep(this.surfaceUnderFeet(), true);
      this.audio.playSlide(this.surfaceUnderFeet());
      return;
    }

    if (this.isSliding) {
      this.isSliding = false;
      this.mobileCrouchHeld = false;
      this.stance = keys?.has('KeyC') ? 'crouch' : 'stand';
      this.slideCooldownTimer = Math.min(this.slideCooldownTimer, 0.10);
      return;
    }

    if (isMobileToggle) {
      this.mobileCrouchHeld = this.stance !== 'crouch';
      this.stance = this.mobileCrouchHeld ? 'crouch' : 'stand';
      return;
    }

    // Agachar por segurar (Hold): pressionar C agacha; ao soltar C, volta a ficar de pé
    this.stance = 'crouch';
  }

  public onManualAimDelta(pitchDelta: number, yawDelta: number): void {
    if (Math.abs(pitchDelta) + Math.abs(yawDelta) > 0.0005) {
      this.chuteMouseIdleTimer = 0;
    }
    // Regra PUBG: se o jogador puxar o mouse para baixo para segurar o spray,
    // consome a recuperação pendente para a mira não afundar ao soltar o gatilho.
    if (pitchDelta < 0 && this.pendingRecovPitch > 0) {
      this.pendingRecovPitch = Math.max(0, this.pendingRecovPitch + pitchDelta);
    }
    if (
      yawDelta !== 0 &&
      this.pendingRecovYaw !== 0 &&
      Math.sign(yawDelta) !== Math.sign(this.pendingRecovYaw)
    ) {
      const next = this.pendingRecovYaw + yawDelta;
      this.pendingRecovYaw = Math.sign(next) === Math.sign(this.pendingRecovYaw) ? next : 0;
    }
  }

  public applyRecoil(impulse: RecoilImpulse): void {
    // 1. Subida persistente da mira (exige controle ativo do jogador no mouse)
    this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + impulse.climbPitch, -1.45, 1.45);
    this.pitch = THREE.MathUtils.clamp(this.pitch + impulse.climbPitch, -1.45, 1.45);
    this.targetYaw += impulse.climbYaw;
    this.yaw += impulse.climbYaw;

    // 2. Parcela de retorno parcial após o disparo (maior em pistolas/snipers)
    this.pendingRecovPitch = Math.min(
      0.45,
      this.pendingRecovPitch + impulse.climbPitch * impulse.recoveryRatio
    );
    this.pendingRecovYaw = THREE.MathUtils.clamp(
      this.pendingRecovYaw + impulse.climbYaw * impulse.recoveryRatio,
      -0.25,
      0.25
    );
    this.recoilRecoverDelayTimer = impulse.recoveryDelay;
    this.activeRecoilRecoverRate = impulse.recoveryRate;

    // 3. Coice visual imediato (punch de câmera + roll + viewmodel)
    this.recoilPitch = Math.min(0.24, this.recoilPitch + impulse.kickPitch);
    this.recoilYaw = THREE.MathUtils.clamp(this.recoilYaw + impulse.kickYaw, -0.14, 0.14);
    this.recoilRoll = THREE.MathUtils.clamp(this.recoilRoll + impulse.rollKick, -0.09, 0.09);

    this.viewmodelRecoilZ = Math.min(0.14, this.viewmodelRecoilZ + impulse.viewmodelKickZ);
    this.viewmodelRecoilPitch = Math.min(0.22, this.viewmodelRecoilPitch + impulse.viewmodelKickPitch);
    this.viewmodelRecoilYaw = THREE.MathUtils.clamp(
      this.viewmodelRecoilYaw + impulse.viewmodelKickYaw,
      -0.08,
      0.08
    );
    this.boltKickTimer = 0.09;
  }

  public triggerMuzzleFlash(): void {
    this.muzzleFlashTimer = 0.048;
    this.muzzleFlashMesh.visible = true;
  }

  /**
   * Posição mundial do cano da arma em 1ª pessoa.
   * Usada como origem real do projétil/tracer para o tiro sair do cano (e não da cabeça),
   * mantendo o ponto de mira como alvo da convergência.
   */
  public getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.muzzleFlashMesh.updateWorldMatrix(true, false);
    return this.muzzleFlashMesh.getWorldPosition(out);
  }

  public applyExtraArmorVest(): boolean {
    if (this.maxArmor >= 300 && this.armor >= this.maxArmor) return false;
    this.maxArmor = Math.min(300, this.maxArmor + 50);
    this.armor = Math.min(this.maxArmor, this.armor + 65);
    this.healFlash = 0.75;
    this.audio.playPickup(true);
    return true;
  }

  public startHealing(
    kind:
      | 'bandage'
      | 'medkit'
      | 'armor_plate'
      | 'self_revive'
      | 'stim'
      | 'adrenaline'
      | 'repair_kit'
      | 'extra_armor_vest'
  ): boolean {
    if (this.isHealing) return false;
    // Curar/placa agora funciona dentro do veículo (inclusive dirigindo e em movimento).
    if (this.inventory.consumables[kind] <= 0) return false;
    if (kind === 'armor_plate' && this.armor >= this.maxArmor) return false;
    if (kind === 'extra_armor_vest' && this.maxArmor >= 300 && this.armor >= this.maxArmor) return false;
    if ((kind === 'bandage' || kind === 'medkit') && this.health >= this.maxHealth) return false;
    if (kind === 'self_revive' && !this.isDowned) return false;
    // Nocauteado só se arrasta: não pode curar nem usar itens (exceto o Kit Auto-Reanimação).
    if (this.isDowned && kind !== 'self_revive') return false;
    if (kind === 'repair_kit' && !this.inVehicleId && !this.hasNearbyVehicle?.()) return false;

    this.weapons.cancelReload();
    this.isHealing = true;
    this.healingType = kind;
    this.healingDuration =
      kind === 'stim'
        ? 1.2
        : kind === 'armor_plate' || kind === 'extra_armor_vest'
          ? 1.45
          : kind === 'bandage'
            ? 1.8
            : kind === 'repair_kit'
              ? 2.2
              : kind === 'adrenaline'
                ? 2.5
                : kind === 'self_revive'
                  ? 3.2
                  : 3.4;
    this.healingTimer = this.healingDuration;
    this.playCameraAction('heal');
    if (kind === 'repair_kit') {
      this.audio.playRepair();
    } else {
      this.audio.playPickup(kind === 'armor_plate' || kind === 'adrenaline' || kind === 'extra_armor_vest');
    }
    return true;
  }

  public cancelHealing(): void {
    this.isHealing = false;
    this.healingType = null;
    this.healingTimer = 0;
  }

  public takeDamage(
    amount: number,
    isGas = false,
    canBeRevivedByAlly = false
  ): { died: boolean; downedNow: boolean } {
    if (this.bossSteelTimer > 0 && amount > 0) amount *= (1 - BOSS_ABILITY_CONFIG.steel.reduction);
    this.audio.playDamageTaken(isGas);
    this.addCameraShake(isGas ? 0.05 : Math.min(0.45, amount * 0.0085));
    if (!isGas) this.playCameraAction('damage');
    if (this.isDowned) {
      this.health -= amount;
      if (this.health <= 0) return { died: true, downedNow: false };
      return { died: false, downedNow: false };
    }

    let rem = amount;
    if (!isGas && this.armor > 0) {
      const absorbed = Math.min(this.armor, rem * 0.65);
      this.armor -= absorbed;
      rem -= absorbed;
    }
    this.health -= rem;

    if (this.health <= 0) {
      if (this.inventory.consumables.self_revive > 0 || canBeRevivedByAlly) {
        this.isDowned = true;
        this.health = canBeRevivedByAlly ? 70 : 45;
        this.bleedoutTimer = canBeRevivedByAlly ? 35 : 18;
        // Nocauteado fica de joelhos/apoio no chão (igual ao bot nocauteado), não deitado.
        this.stance = 'crouch';
        this.isSliding = false;
        this.cancelHealing();
        return { died: false, downedNow: true };
      }
      this.health = 0;
      return { died: true, downedNow: false };
    }
    return { died: false, downedNow: false };
  }

  /** Atualiza física de movimento, câmera, animações e viewmodel da arma */
  public update(params: {
    delta: number;
    phase: MatchPhase;
    keys: Set<string>;
    baseFov: number;
    planePos: THREE.Vector3;
    /** "Cair junto": ponto do aliado que o velame deve perseguir durante a queda. */
    airFollowTarget?: { x: number; y: number; z: number } | null;
    vehicleSpeedRatio?: number;
    onLand: () => void;
    onBleedout: () => void;
    onFallDamage?: (damage: number, surface: import('../types').SurfaceType) => void;
  }): void {
    const { delta, phase, keys, baseFov, vehicleSpeedRatio = 0 } = params;

    if (this.uavTimer > 0) this.uavTimer = Math.max(0, this.uavTimer - delta);

    // Mira direta 1:1 (zero lag de suavização artificial)
    this.yaw = this.targetYaw;
    this.pitch = this.targetPitch;

    // Recuperação do recuo visual, retorno parcial pós-rajada, ferrolho & shake
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 18, delta);
    this.recoilYaw = THREE.MathUtils.damp(this.recoilYaw, 0, 18, delta);
    this.recoilRoll = THREE.MathUtils.damp(this.recoilRoll, 0, 16, delta);
    this.cameraShake = THREE.MathUtils.damp(this.cameraShake, 0, 12, delta);
    // Impulsos de câmera por ação com molas de retorno distintas (pitch mais lento dá peso)
    this.camAnimPitch = THREE.MathUtils.damp(this.camAnimPitch, 0, 8.5, delta);
    this.camAnimYaw = THREE.MathUtils.damp(this.camAnimYaw, 0, 11, delta);
    this.camAnimRoll = THREE.MathUtils.damp(this.camAnimRoll, 0, 10, delta);
    this.camAnimY = THREE.MathUtils.damp(this.camAnimY, 0, 12, delta);
    this.camAnimFwd = THREE.MathUtils.damp(this.camAnimFwd, 0, 9.5, delta);
    if (this.camActionCooldown > 0) this.camActionCooldown = Math.max(0, this.camActionCooldown - delta);
    // Recarga iniciada (manual ou automática) também anima a câmera
    if (this.weapons.isReloading && !this.prevReloading) {
      this.playCameraAction('reload');
    }
    this.prevReloading = this.weapons.isReloading;
    // Disparada de corrida: tranco curto de câmera só na entrada da corrida
    if (this.isSprinting !== this.prevSprinting) {
      this.prevSprinting = this.isSprinting;
      if (this.isSprinting) this.playCameraAction('sprint');
    }

    if (this.recoilRecoverDelayTimer > 0) {
      this.recoilRecoverDelayTimer -= delta;
    } else if (this.pendingRecovPitch > 0.0001 || Math.abs(this.pendingRecovYaw) > 0.0001) {
      const stepP = Math.min(this.pendingRecovPitch, this.activeRecoilRecoverRate * delta);
      this.pendingRecovPitch -= stepP;
      this.targetPitch = THREE.MathUtils.clamp(this.targetPitch - stepP, -1.45, 1.45);
      this.pitch = THREE.MathUtils.clamp(this.pitch - stepP, -1.45, 1.45);

      if (Math.abs(this.pendingRecovYaw) > 0.0001) {
        const maxStepY = this.activeRecoilRecoverRate * 0.65 * delta;
        const stepY = THREE.MathUtils.clamp(this.pendingRecovYaw, -maxStepY, maxStepY);
        this.pendingRecovYaw -= stepY;
        this.targetYaw -= stepY;
        this.yaw -= stepY;
      }
    }

    this.boltKickTimer = Math.max(0, this.boltKickTimer - delta);
    if (this.meleeSwingTimer > 0) this.meleeSwingTimer = Math.max(0, this.meleeSwingTimer - delta);
    this.landingDip = THREE.MathUtils.damp(
      this.landingDip,
      0,
      MOVEMENT_CONFIG.landingRecoverySpeed,
      delta
    );
    this.healFlash = Math.max(0, this.healFlash - delta * 1.9);
    this.breathPhase += delta * 2.4;
    if (this.speedBoostTimer > 0) this.speedBoostTimer = Math.max(0, this.speedBoostTimer - delta);
    if (this.bossSpeedTimer > 0) this.bossSpeedTimer = Math.max(0, this.bossSpeedTimer - delta);
    if (this.bossJumpTimer > 0) this.bossJumpTimer = Math.max(0, this.bossJumpTimer - delta);
    if (this.bossAimTimer > 0) this.bossAimTimer = Math.max(0, this.bossAimTimer - delta);
    if (this.bossSteelTimer > 0) this.bossSteelTimer = Math.max(0, this.bossSteelTimer - delta);
    if (this.bossSteamSlowTimer > 0) this.bossSteamSlowTimer = Math.max(0, this.bossSteamSlowTimer - delta);
    if (this.bossAbilityBlockedTimer > 0) this.bossAbilityBlockedTimer = Math.max(0, this.bossAbilityBlockedTimer - delta);
    if (this.grappleCooldownTimer > 0) {
      this.grappleCooldownTimer = Math.max(0, this.grappleCooldownTimer - delta);
    }
    if (this.grappleRechargeTimer > 0) {
      this.grappleRechargeTimer = Math.max(0, this.grappleRechargeTimer - delta);
      if (this.grappleRechargeTimer <= 0 && this.hasGrapple) {
        this.grappleCharges = this.grappleMaxCharges;
      }
    }

    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= delta;
      if (this.muzzleFlashTimer <= 0) this.muzzleFlashMesh.visible = false;
    }

    // Progresso de cura / estimulante / kit de reparo / colete extra
    if (this.isHealing && this.healingType) {
      this.healingTimer -= delta;
      if (this.healingTimer <= 0) {
        this.inventory.consumables[this.healingType] = Math.max(
          0,
          this.inventory.consumables[this.healingType] - 1
        );
        if (this.healingType === 'bandage') {
          this.health = Math.min(this.maxHealth, this.health + 30);
          this.healFlash = 0.85;
        } else if (this.healingType === 'medkit') {
          this.health = this.maxHealth;
          this.healFlash = 1.0;
        } else if (this.healingType === 'stim') {
          this.health = Math.min(this.maxHealth, this.health + 35);
          this.speedBoostTimer = Math.max(this.speedBoostTimer, 4.5);
          this.healFlash = 0.85;
        } else if (this.healingType === 'adrenaline') {
          this.health = Math.min(this.maxHealth, this.health + 70);
          this.armor = Math.min(this.maxArmor, this.armor + 30);
          this.speedBoostTimer = Math.max(this.speedBoostTimer, 6.0);
          this.healFlash = 1.0;
        } else if (this.healingType === 'armor_plate') {
          this.armor = Math.min(this.maxArmor, this.armor + 50);
        } else if (this.healingType === 'extra_armor_vest') {
          this.maxArmor = Math.min(300, this.maxArmor + 50);
          this.armor = Math.min(this.maxArmor, this.armor + 65);
          this.healFlash = 0.85;
        } else if (this.healingType === 'repair_kit') {
          this.onRepairVehicle?.();
          this.audio.playRepair();
        } else if (this.healingType === 'self_revive') {
          this.isDowned = false;
          this.health = 50;
          this.stance = 'crouch';
          this.healFlash = 1.0;
        }
        this.isHealing = false;
        this.healingType = null;
      }
    }

    // Sangramento se derrubado (pausado enquanto está sendo carregado no ombro ou no veículo)
    if (this.isDowned && !this.beingCarried && phase === 'GROUND') {
      if (Date.now() >= this.bleedoutPausedUntil) {
        this.bleedoutTimer -= delta;
      }
      if (this.bleedoutTimer <= 0) {
        params.onBleedout();
        return;
      }
    }

    // === FASE 1: NO AVIÃO (CÂMERA CENTRALIZADA E AFASTADA) ===
    if (phase === 'PLANE') {
      this.position.copy(params.planePos);
      this.viewmodelGroup.visible = false;
      this.thirdPersonRig.group.visible = false;

      const planeFovTarget = baseFov + 4.5;
      if (Math.abs(this.camera.fov - planeFovTarget) > 0.05) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, planeFovTarget, 7, delta);
        this.camera.updateProjectionMatrix();
      }

      const planeDist = 54.0;
      const clampedPitch = THREE.MathUtils.clamp(this.pitch, -1.12, 0.35);
      const horizR = Math.cos(clampedPitch) * planeDist;
      const vertY = -Math.sin(clampedPitch) * planeDist + 3.2;
      this.camera.position.set(
        this.position.x + Math.sin(this.yaw) * horizR,
        this.position.y + vertY,
        this.position.z + Math.cos(this.yaw) * horizR
      );
      this.camera.lookAt(this.position.x, this.position.y + 1.2, this.position.z);
      this.lookDeltaX = 0;
      this.lookDeltaY = 0;
      return;
    }

    // === FASE 2: SKYDIVE / PARAQUEDAS (CONTROLE ESTILO GTA + ANIMAÇÃO NATURAL DE SALTO) ===
    if (phase === 'SKYDIVE' || phase === 'PARACHUTE') {
      this.airAnimTime += delta;
      if (this.airExitTimer > 0) this.airExitTimer = Math.max(0, this.airExitTimer - delta);
      this.chuteMouseIdleTimer += delta;
      if (!this.chuteInitialized) {
        this.chuteHeadingYaw = this.yaw;
        this.chuteInitialized = true;
      }

      // "Cair junto": o alvo do aliado apenas ASSISTE o velame. O leme manual
      // (A/D, analógico, mouse ou giroscópio) sempre manda — antes o alvo zerava o
      // leme e travava a direção durante toda a queda.
      const followTarget = params.airFollowTarget ?? null;
      if (this.airManualAimTimer > 0) {
        this.airManualAimTimer = Math.max(0, this.airManualAimTimer - delta);
      }
      const keySteer = (keys.has('KeyA') ? 1 : 0) - (keys.has('KeyD') ? 1 : 0);
      const steerInput = THREE.MathUtils.clamp(keySteer - this.analogMoveX, -1, 1);
      const manualSteer = Math.abs(steerInput) > 0.05 || this.airManualAimTimer > 0;
      const followAssist = Boolean(followTarget) && !manualSteer;
      const pressDive = keys.has('KeyW') || this.analogMoveY > 0.32;
      const pressFlare = keys.has('KeyS') || this.analogMoveY < -0.32;

      if (phase === 'PARACHUTE') {
        // Direção GTA: A/D viram e inclinam o velame; W mergulha rápido; S freia/plana para pouso preciso
        this.chuteHeadingYaw += steerInput * MOVEMENT_CONFIG.parachuteTurnRate * delta;
        if (this.chuteMouseIdleTimer > 0.7 && Math.abs(steerInput) > 0) {
          const diff = Math.atan2(
            Math.sin(this.chuteHeadingYaw - this.yaw),
            Math.cos(this.chuteHeadingYaw - this.yaw)
          );
          this.yaw += diff * Math.min(1, delta * 3.2);
          this.targetYaw = this.yaw;
        }
      } else {
        // Queda livre GTA: direção segue mouse + curva lateral com A/D
        if (Math.abs(steerInput) > 0) {
          this.chuteHeadingYaw += steerInput * 1.55 * delta;
        } else {
          const diff = Math.atan2(
            Math.sin(this.yaw - this.chuteHeadingYaw),
            Math.cos(this.yaw - this.chuteHeadingYaw)
          );
          this.chuteHeadingYaw += diff * Math.min(1, delta * 5.0);
        }
      }

      let followFlat = 0;
      if (followAssist) {
        const fdx = followTarget!.x - this.position.x;
        const fdz = followTarget!.z - this.position.z;
        followFlat = Math.hypot(fdx, fdz);
        if (followFlat > 0.35) {
          const desiredYaw = Math.atan2(-fdx, -fdz);
          const turn = Math.atan2(
            Math.sin(desiredYaw - this.chuteHeadingYaw),
            Math.cos(desiredYaw - this.chuteHeadingYaw)
          );
          this.chuteHeadingYaw += turn * Math.min(1, delta * (phase === 'PARACHUTE' ? 2.4 : 3.2));
          // A câmera acompanha o velame: a visão vai junto com o aliado
          const lookDiff = Math.atan2(
            Math.sin(this.chuteHeadingYaw - this.yaw),
            Math.cos(this.chuteHeadingYaw - this.yaw)
          );
          this.yaw += lookDiff * Math.min(1, delta * 2.4);
          this.targetYaw = this.yaw;
        }
      }

      const fwdX = -Math.sin(this.chuteHeadingYaw);
      const fwdZ = -Math.cos(this.chuteHeadingYaw);
      const rightX = Math.cos(this.chuteHeadingYaw);
      const rightZ = -Math.sin(this.chuteHeadingYaw);

      const isDiving = phase === 'SKYDIVE' && pressDive;
      let targetHoriz: number;
      let targetFall: number;

      if (phase === 'PARACHUTE') {
        targetHoriz = pressDive
          ? MOVEMENT_CONFIG.parachuteDiveSpeed
          : pressFlare
            ? MOVEMENT_CONFIG.parachuteBrakeSpeed
            : MOVEMENT_CONFIG.parachuteCruiseSpeed;
        targetFall = pressDive
          ? MOVEMENT_CONFIG.parachuteDiveFall
          : pressFlare
            ? MOVEMENT_CONFIG.parachuteBrakeFall
            : MOVEMENT_CONFIG.parachuteBaseFall;
      } else {
        targetHoriz = pressDive
          ? MOVEMENT_CONFIG.skydiveHorizSpeed
          : pressFlare
            ? 16.0
            : 26.0;
        targetFall = pressDive
          ? MOVEMENT_CONFIG.skydiveDiveSpeed
          : pressFlare
            ? MOVEMENT_CONFIG.skydiveFlareFall
            : MOVEMENT_CONFIG.skydiveBaseFall;
      }

      if (followAssist) {
        // Acelera só o necessário para alcançar o aliado e freia ao chegar em cima dele
        const maxFollowSpeed = Math.min(
          phase === 'PARACHUTE' ? MOVEMENT_CONFIG.parachuteDiveSpeed : MOVEMENT_CONFIG.skydiveHorizSpeed,
          followFlat * 1.15
        );
        targetHoriz = maxFollowSpeed;
      }

      const steerLat = phase === 'PARACHUTE' ? -steerInput * 3.2 : -steerInput * 8.5;
      const wishVelX = fwdX * targetHoriz + rightX * steerLat;
      const wishVelZ = fwdZ * targetHoriz + rightZ * steerLat;

      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, wishVelX, 4.8, delta);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, wishVelZ, 4.8, delta);
      this.velocity.y = THREE.MathUtils.damp(this.velocity.y, -targetFall, 4.5, delta);

      this.position.x += this.velocity.x * delta;
      this.position.z += this.velocity.z * delta;
      this.position.y += this.velocity.y * delta;

      // FOV dinâmico na queda livre / paraquedas
      const airFovTarget =
        baseFov +
        (phase === 'SKYDIVE' ? (isDiving ? 9.5 : pressFlare ? 2.5 : 5.0) : pressDive ? 4.5 : 1.5);
      if (Math.abs(this.camera.fov - airFovTarget) > 0.05) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, airFovTarget, 7, delta);
        this.camera.updateProjectionMatrix();
      }

      const sup = this.world.getSupportHeight(this.position.x, this.position.z, this.position.y);
      const heightAboveGround = this.position.y - sup.y;

      if (heightAboveGround <= 0.22) {
        // Sequência de pouso tático amortecido (mantém embalo suave e inicia rolamento)
        this.position.y = sup.y;
        this.velocity.x *= 0.55;
        this.velocity.z *= 0.55;
        this.velocity.y = 0;
        this.isGrounded = true;
        this.chuteInitialized = false;
        this.airExitTimer = 0;
        this.thirdPersonRig.parachute.visible = false;
        this.thirdPersonRig.parachute.rotation.set(0, 0, 0);
        this.thirdPersonRig.weaponMount.visible = true;
        this.thirdPersonRig.group.rotation.set(0, this.chuteHeadingYaw + Math.PI, 0, 'YXZ');
        this.landingRollTimer = MOVEMENT_CONFIG.landingRollDuration;
        this.landingCamBlend = 1.0;
        this.landingFromCamPos.copy(this.camera.position);
        this.landingDip = 0.34;
        this.addCameraShake(0.26);
        this.audio.playFootstep(sup.surface, true);
        this.pitch = THREE.MathUtils.clamp(this.pitch, -0.35, 0.25);
        this.targetPitch = 0;
        this.recoilPitch = 0;
        this.recoilYaw = 0;
        this.recoilRoll = 0;
        this.pendingRecovPitch = 0;
        this.pendingRecovYaw = 0;
        // Ao cair do paraquedas, equipa a Faca Tática (Slot 3) na mão caso ainda não possua armas de fogo
        if (!this.inventory.weapons[0] && !this.inventory.weapons[1]) {
          this.inventory.activeSlot = 2;
        }
        this.triggerWeaponEquip();
        params.onLand();
      } else {
        this.viewmodelGroup.visible = false;
        this.thirdPersonRig.group.visible = true;
        this.thirdPersonRig.weaponMount.visible = false;
        this.thirdPersonRig.parachute.visible = phase === 'PARACHUTE';
        this.thirdPersonRig.group.position.copy(this.position);

        const t = this.airAnimTime;
        const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
        const speedRatio = THREE.MathUtils.clamp(horizSpeed / Math.max(1, targetHoriz), 0, 1);

        if (phase === 'PARACHUTE') {
          const flareNearGround = THREE.MathUtils.clamp(1 - heightAboveGround / 6.5, 0, 1);
          const legSwing = Math.sin(t * 3.1) * (0.10 + speedRatio * 0.12) * (1 - flareNearGround);
          // Compensa ângulo pré-inclinado do antebraço direito (-1.1 vs -0.65) para segurar os tirantes simetricamente
          const armPullLeft = pressFlare || flareNearGround > 0.35 ? -1.68 : pressDive ? -2.42 : -2.25;
          const armPullRight = armPullLeft + 0.42;
          const legFlareX = pressFlare ? -0.45 : flareNearGround > 0.2 ? -0.58 * flareNearGround : 0.26;
          this.thirdPersonRig.leftArm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftArm.rotation.x, armPullLeft, 10, delta);
          this.thirdPersonRig.rightArm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightArm.rotation.x, armPullRight, 10, delta);
          this.thirdPersonRig.leftArm.rotation.z = THREE.MathUtils.damp(this.thirdPersonRig.leftArm.rotation.z, 0.24, 10, delta);
          this.thirdPersonRig.rightArm.rotation.z = THREE.MathUtils.damp(this.thirdPersonRig.rightArm.rotation.z, -0.24, 10, delta);
          this.thirdPersonRig.leftForearm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftForearm.rotation.x, -0.45, 10, delta);
          this.thirdPersonRig.rightForearm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightForearm.rotation.x, -0.85, 10, delta);
          this.thirdPersonRig.leftLeg.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftLeg.rotation.x, legFlareX + legSwing, 10, delta);
          this.thirdPersonRig.rightLeg.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightLeg.rotation.x, legFlareX * 0.72 - legSwing, 10, delta);
          this.thirdPersonRig.leftShin.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftShin.rotation.x, 0.35, 10, delta);
          this.thirdPersonRig.rightShin.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightShin.rotation.x, 0.42, 10, delta);
          this.thirdPersonRig.torso.rotation.x = THREE.MathUtils.damp(
            this.thirdPersonRig.torso.rotation.x,
            pressDive ? 0.18 : pressFlare ? -0.16 : 0.05,
            8,
            delta
          );
          this.thirdPersonRig.head.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.head.rotation.x, 0.16, 8, delta);
        } else {
          // Salto inicial da rampa do C-130 -> transição natural para voo em X (barriga para baixo)
          const exitT = this.airExitTimer > 0 ? this.airExitTimer / 0.68 : 0;
          const windArm = Math.sin(t * 14.0) * 0.11;
          const legKick = Math.sin(t * 11.5) * (isDiving ? 0.12 : 0.22);
          // Sinal correto no eixo Z: esquerda positiva (+X) e direita negativa (-X) abre os braços para fora
          const armSpread = exitT > 0.15 ? 0.55 : isDiving ? 0.26 : pressFlare ? 1.18 : 0.96;
          const baseArmX = exitT > 0.15 ? -0.65 : isDiving ? 0.72 : 0.18;
          this.thirdPersonRig.leftArm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftArm.rotation.x, baseArmX + windArm, 11, delta);
          this.thirdPersonRig.rightArm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightArm.rotation.x, baseArmX + 0.42 - windArm, 11, delta);
          this.thirdPersonRig.leftArm.rotation.z = THREE.MathUtils.damp(this.thirdPersonRig.leftArm.rotation.z, armSpread, 10, delta);
          this.thirdPersonRig.rightArm.rotation.z = THREE.MathUtils.damp(this.thirdPersonRig.rightArm.rotation.z, -armSpread, 10, delta);
          this.thirdPersonRig.leftForearm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftForearm.rotation.x, -0.5, 10, delta);
          this.thirdPersonRig.rightForearm.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightForearm.rotation.x, -0.5, 10, delta);
          const legArchX = exitT > 0.2 ? -0.45 : isDiving ? 0.15 : 0.34;
          this.thirdPersonRig.leftLeg.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftLeg.rotation.x, legArchX + legKick, 11, delta);
          this.thirdPersonRig.rightLeg.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightLeg.rotation.x, legArchX - legKick, 11, delta);
          this.thirdPersonRig.leftShin.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.leftShin.rotation.x, isDiving ? 0.22 : 0.52, 11, delta);
          this.thirdPersonRig.rightShin.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.rightShin.rotation.x, isDiving ? 0.22 : 0.52, 11, delta);
          this.thirdPersonRig.torso.rotation.x = THREE.MathUtils.damp(
            this.thirdPersonRig.torso.rotation.x,
            exitT > 0.15 ? 0.28 : isDiving ? 0.18 : 0.12,
            10,
            delta
          );
          this.thirdPersonRig.head.rotation.x = THREE.MathUtils.damp(this.thirdPersonRig.head.rotation.x, -0.42, 10, delta);
        }

        // Em ordem 'YXZ': Y gira o operador para a frente do voo; X inclina para frente (barriga para baixo); Z faz curva lateral
        const targetBank = -steerInput * MOVEMENT_CONFIG.parachuteTiltAmount;
        const exitBlend = phase === 'SKYDIVE' && this.airExitTimer > 0 ? 1 - this.airExitTimer / 0.68 : 1;
        const targetBodyPitch =
          phase === 'SKYDIVE'
            ? THREE.MathUtils.lerp(0.24, isDiving ? 1.28 : pressFlare ? 0.68 : 1.02, exitBlend)
            : (pressDive ? 0.24 : pressFlare ? -0.22 : 0.05);

        this.chuteBank = THREE.MathUtils.damp(this.chuteBank, targetBank, 7.5, delta);
        this.chutePitch = THREE.MathUtils.damp(this.chutePitch, targetBodyPitch, 6.5, delta);

        this.thirdPersonRig.group.rotation.set(
          this.chutePitch,
          this.chuteHeadingYaw + Math.PI,
          this.chuteBank,
          'YXZ'
        );

        if (phase === 'PARACHUTE') {
          this.thirdPersonRig.parachute.rotation.z = -this.chuteBank * 0.35 + Math.sin(t * 2.2) * 0.035;
          this.thirdPersonRig.parachute.rotation.x = Math.sin(t * 1.7) * 0.035;
        }

        const camDist = phase === 'PARACHUTE' ? 9.2 : 6.4;
        const clampedPitch = THREE.MathUtils.clamp(this.pitch, -1.05, 0.45);
        const horizR = Math.cos(clampedPitch) * camDist;
        const vertY = -Math.sin(clampedPitch) * camDist + (phase === 'PARACHUTE' ? 2.4 : 1.6);
        const windJitter = phase === 'SKYDIVE' ? Math.sin(t * 26) * (isDiving ? 0.04 : 0.015) : 0;
        this.camera.position.set(
          this.position.x + Math.sin(this.yaw) * horizR + windJitter,
          this.position.y + vertY + windJitter * 0.6,
          this.position.z + Math.cos(this.yaw) * horizR
        );
        this.camera.lookAt(this.position.x, this.position.y + (phase === 'PARACHUTE' ? 1.5 : 0.9), this.position.z);
      }
      this.lookDeltaX = 0;
      this.lookDeltaY = 0;
      return;
    }

    // === FASE 3: DENTRO DO VEÍCULO (TIRO E MIRA EXCLUSIVOS NO ASSENTO DO PASSAGEIRO) ===
    if (this.inVehicleId) {
      this.cancelGrapple(false);
      this.grappleInRange = false;
      this.viewmodelGroup.visible = false;
      this.thirdPersonRig.group.visible = false;
      this.isSliding = false;
      this.isDiving = false;
      this.isSupine = false;
      this.isVaulting = false;
      this.isInWater = false;
      this.isSwimming = false;
      if (this.inVehicleSeat === 'driver') {
        this.isAds = false;
      }
      const vehActiveWpn = this.inventory.weapons[this.inventory.activeSlot];
      const vehOptic = this.getActiveOpticSpec();
      const vehIsMelee = Boolean(vehActiveWpn && WEAPONS[vehActiveWpn.defId].category === 'melee');
      const vehWantsAds =
        this.inVehicleSeat !== 'driver' &&
        this.isAds &&
        Boolean(vehActiveWpn) &&
        !vehIsMelee &&
        !this.weapons.isReloading &&
        !this.isHealing;
      this.adsProgress = THREE.MathUtils.damp(
        this.adsProgress,
        vehWantsAds ? 1 : 0,
        MOVEMENT_CONFIG.adsTransitionSpeed * vehOptic.adsSpeedMult,
        delta
      );
      const driveBaseFov = baseFov + vehicleSpeedRatio * MOVEMENT_CONFIG.vehicleCameraFovAdd;
      const vehTargetFov =
        this.adsProgress > 0.02 && vehActiveWpn
          ? THREE.MathUtils.lerp(driveBaseFov, Math.max(42, this.getTargetAdsFov(baseFov)), this.adsProgress)
          : driveBaseFov;
      if (Math.abs(this.camera.fov - vehTargetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, vehTargetFov, MOVEMENT_CONFIG.fovDampSpeed, delta);
        this.camera.updateProjectionMatrix();
      }
      this.isHoldingBreath = false;
      this.lookDeltaX = 0;
      this.lookDeltaY = 0;
      return;
    }

    // === FASE 4: MOVIMENTO NO SOLO (WARZONE OMNIMOVEMENT 360°) ===
    if (this.landingRollTimer > 0) {
      this.landingRollTimer = Math.max(0, this.landingRollTimer - delta);
      const rollP = 1 - this.landingRollTimer / MOVEMENT_CONFIG.landingRollDuration;
      this.landingDip = Math.max(this.landingDip, Math.sin(rollP * Math.PI) * 0.36);
    }
    if (this.landingCamBlend > 0) {
      this.landingCamBlend = Math.max(0, this.landingCamBlend - delta / 0.36);
    }
    if (this.slideCooldownTimer > 0) this.slideCooldownTimer -= delta;
    if (this.diveCooldownTimer > 0) this.diveCooldownTimer -= delta;
    if (this.disruptSlowTimer > 0) {
      this.disruptSlowTimer -= delta;
      if (this.disruptSlowTimer <= 0) this.disruptSlowFactor = 0.72;
    }
    if (this.jumpBufferTimer > 0) this.jumpBufferTimer -= delta;
    if (this.isGrounded) this.coyoteTimer = MOVEMENT_CONFIG.coyoteTime;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - delta);

    const activeWpn = this.inventory.weapons[this.inventory.activeSlot];
    const optic = this.getActiveOpticSpec();

    // Checagem de alcance do Gancho Tático sob a mira (inclui prédios, terreno e ÁRVORES)
    if (!this.isGrappling && !this.isDowned) {
      this.tmpTargetPos.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      const gHit = this.world.raycastGrapple(
        this.camera.position,
        this.tmpTargetPos,
        MOVEMENT_CONFIG.grappleMaxRange
      );
      if (gHit.hit && gHit.distance >= 3.2 && gHit.distance <= MOVEMENT_CONFIG.grappleMaxRange) {
        this.grappleInRange = true;
        this.grappleTargetDistance = Math.round(gHit.distance);
        this.grappleTargetIsTree = gHit.isTree;
      } else {
        this.grappleInRange = false;
        this.grappleTargetDistance = 0;
        this.grappleTargetIsTree = false;
      }
    } else {
      this.grappleInRange = false;
      this.grappleTargetIsTree = false;
    }

    // Movimento de Gancho Tático (Grappling Hook) em andamento
    if (this.isGrappling) {
      this.grappleTimer += delta;
      this.tmpMove.subVectors(this.grappleAnchor, this.position);
      const dist = this.tmpMove.length();
      if (dist <= 2.45 || this.grappleTimer >= MOVEMENT_CONFIG.grappleMaxDuration || this.isDowned) {
        this.cancelGrapple(dist <= 3.0 || this.grappleActiveIsTree);
      } else {
        this.tmpMove.divideScalar(dist);
        const pull = MOVEMENT_CONFIG.grapplePullSpeed;
        const arcLift = Math.min(4.2, dist * 0.14) + (this.grappleActiveIsTree ? 1.2 : 0.8);
        this.velocity.x = THREE.MathUtils.damp(this.velocity.x, this.tmpMove.x * pull, 15, delta);
        this.velocity.y = THREE.MathUtils.damp(this.velocity.y, this.tmpMove.y * pull + arcLift, 15, delta);
        this.velocity.z = THREE.MathUtils.damp(this.velocity.z, this.tmpMove.z * pull, 15, delta);

        // Movimento em sub-passos: sem isto o puxão do gancho (até 33 m/s) atravessava paredes
        this.moveHorizontalWithCollisions(this.velocity.x * delta, this.velocity.z * delta);
        this.position.y += this.velocity.y * delta;

        // Se a linha até o gancho ficar bloqueada por parede/chão, solta o cabo (nada de atravessar)
        this.tmpWish.set(
          this.position.x,
          this.position.y + this.currentEyeHeight * 0.85,
          this.position.z
        );
        this.tmpMove.subVectors(this.grappleAnchor, this.tmpWish);
        const anchorDist = this.tmpMove.length();
        if (anchorDist > 2.2) {
          this.tmpMove.divideScalar(anchorDist);
          const maxCheck = Math.min(anchorDist - 0.9, 6);
          const block = this.world.raycastWorld(this.tmpWish, this.tmpMove, maxCheck);
          if (block.hit && block.distance < maxCheck) {
            this.cancelGrapple(false);
          }
        }
        const sup = this.world.getSupportHeight(this.position.x, this.position.z, this.position.y);
        if (this.position.y < sup.y) this.position.y = sup.y;

        // Atualiza cabo e pulso luminoso da garra presa na estrutura ou árvore
        this.tmpFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
        this.tmpWish
          .copy(this.position)
          .addScaledVector(this.tmpUp, this.currentEyeHeight - 0.14)
          .addScaledVector(this.tmpRight, -0.22)
          .addScaledVector(this.tmpFwd, 0.48);
        const cableLen = Math.max(0.2, this.tmpWish.distanceTo(this.grappleAnchor));
        this.grappleCableMesh.position.copy(this.tmpWish).lerp(this.grappleAnchor, 0.5);
        this.grappleCableMesh.lookAt(this.grappleAnchor);
        this.grappleCableMesh.scale.set(1, 1, cableLen);
        const ringPulse = 1 + Math.sin(this.grappleTimer * 18) * 0.16;
        this.grappleBeaconRing.scale.set(ringPulse, ringPulse, 1);
        this.grappleClawGroup.lookAt(this.camera.position);

        this.updateCameraAndRig(delta, true, baseFov, activeWpn, sup.surface);
        this.lookDeltaX = 0;
        this.lookDeltaY = 0;
        return;
      }
    }

    // Progresso suave do ADS e estabilização de luneta com Shift (desativado para Faca Tática)
    const activeIsMelee = Boolean(activeWpn && WEAPONS[activeWpn.defId].category === 'melee');
    const wantsAds =
      this.isAds &&
      Boolean(activeWpn) &&
      !activeIsMelee &&
      !this.weapons.isReloading &&
      !this.isHealing &&
      !this.carriedAllyId &&
      !this.isDowned &&
      !this.isDiving;
    this.adsProgress = THREE.MathUtils.damp(
      this.adsProgress,
      wantsAds ? 1 : 0,
      MOVEMENT_CONFIG.adsTransitionSpeed * optic.adsSpeedMult,
      delta
    );
    if (wantsAds && optic.canHoldBreath && keys.has('ShiftLeft') && this.breathStamina > 0) {
      this.isHoldingBreath = true;
      this.breathStamina = Math.max(0, this.breathStamina - 26 * delta);
    } else {
      this.isHoldingBreath = false;
      this.breathStamina = Math.min(100, this.breathStamina + 18 * delta);
    }

    // Animação de Vault / Mantle em andamento
    if (this.isVaulting) {
      this.vaultTimer += delta;
      const t = Math.min(1, this.vaultTimer / MOVEMENT_CONFIG.vaultDuration);
      const smoothT = t * t * (3 - 2 * t);
      // Sobe primeiro e só depois avança: o corpo passa por cima do obstáculo, não através dele.
      const riseT = Math.min(1, smoothT * 2.4);
      this.position.x = THREE.MathUtils.lerp(this.vaultStartPos.x, this.vaultEndPos.x, smoothT);
      this.position.z = THREE.MathUtils.lerp(this.vaultStartPos.z, this.vaultEndPos.z, smoothT);
      this.position.y =
        THREE.MathUtils.lerp(this.vaultStartPos.y, this.vaultEndPos.y, riseT) +
        Math.sin(t * Math.PI) * 0.14;
      if (t >= 1) {
        this.isVaulting = false;
        // O apoio real só é confirmado no próximo frame. Marcar o chão como
        // verdadeiro aqui prendia o corpo no ar ao transpor uma janela alta.
        this.isGrounded = false;
        this.velocity.y = -0.2;
        this.airPeakY = Math.max(this.airPeakY, this.position.y);
      }
      this.updateCameraAndRig(delta, true, baseFov, activeWpn, 'concrete');
      this.lookDeltaX = 0;
      this.lookDeltaY = 0;
      return;
    }

    const prevSafeX = this.position.x;
    const prevSafeZ = this.position.z;
    this.tmpFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.tmpWish.set(0, 0, 0);
    if (keys.has('KeyW')) this.tmpWish.add(this.tmpFwd);
    if (keys.has('KeyS')) this.tmpWish.sub(this.tmpFwd);
    if (keys.has('KeyD')) this.tmpWish.add(this.tmpRight);
    if (keys.has('KeyA')) this.tmpWish.sub(this.tmpRight);
    const hasAnalog = Math.abs(this.analogMoveX) > 0.04 || Math.abs(this.analogMoveY) > 0.04;
    const analogMag = hasAnalog ? Math.min(1, Math.hypot(this.analogMoveX, this.analogMoveY)) : 0;
    if (hasAnalog) {
      this.tmpWish.addScaledVector(this.tmpFwd, this.analogMoveY);
      this.tmpWish.addScaledVector(this.tmpRight, this.analogMoveX);
    }
    const isMoving = this.tmpWish.lengthSq() > 0.01;
    if (isMoving) {
      this.tmpWish.normalize();
      this.lastWishDir.copy(this.tmpWish);
    } else {
      this.lastWishDir.set(0, 0, 0);
    }

    const wpnSpeedMult = activeWpn ? WEAPONS[activeWpn.defId].moveSpeedMult : 1.0;

    // Detecção de água (pontes/docas acima da água não ativam natação)
    const preSupport = this.world.getSupportHeight(this.position.x, this.position.z, this.position.y);
    const waterDepthAtPos = WATER_LEVEL - preSupport.y;
    const inWaterNow = preSupport.y < WATER_LEVEL - 0.15 && this.position.y <= WATER_LEVEL + 0.15;
    const swimmingNow = inWaterNow && waterDepthAtPos > 0.65 && this.position.y <= WATER_LEVEL - 0.35;
    this.isInWater = inWaterNow;
    this.isSwimming = swimmingNow;

    // Na água só é permitido usar pistola ou Faca Tática: troca automaticamente para pistola ou faca
    if (this.isInWater) {
      const curSlotWpn = this.inventory.weapons[this.inventory.activeSlot];
      const curCat = curSlotWpn ? WEAPONS[curSlotWpn.defId].category : null;
      if (curCat !== 'pistol' && curCat !== 'melee') {
        let targetSlot: 0 | 1 | 2 = 2;
        if (this.inventory.weapons[0] && WEAPONS[this.inventory.weapons[0].defId].category === 'pistol') {
          targetSlot = 0;
        } else if (
          this.inventory.weapons[1] &&
          WEAPONS[this.inventory.weapons[1].defId].category === 'pistol'
        ) {
          targetSlot = 1;
        }
        this.inventory.activeSlot = targetSlot;
        this.weapons.cancelReload();
        this.triggerWeaponEquip();
      }
    }

    const effActiveWpn = this.inventory.weapons[this.inventory.activeSlot];

    // Carregando um aliado no ombro: postura em pé obrigatória, sem mira e sem
    // agachar/slide/deitar. O deslocamento fica liberado (mais lento) e pode atirar.
    if (this.carriedAllyId) {
      this.isAds = false;
      this.stance = 'stand';
      this.mobileCrouchHeld = false;
      if (this.isSliding) this.isSliding = false;
      if (this.isDiving) this.isDiving = false;
    }

    const wantsSprintInput = keys.has('ShiftLeft') || this.mobileSprint;
    if (wantsSprintInput && isMoving && this.mobileCrouchHeld) {
      this.mobileCrouchHeld = false;
      this.stance = 'stand';
    }

    // Omni-Sprint 360° (Warzone): permite sprint em qualquer direção (desabilita sprint terrestre enquanto nada)
    this.isSprinting =
      !this.isDowned &&
      !this.isAds &&
      !this.isHealing &&
      !this.isSliding &&
      !this.isDiving &&
      !this.isSwimming &&
      this.stance === 'stand' &&
      wantsSprintInput &&
      isMoving;

    // Postura supina ao rastejar de costas no chão
    this.isSupine =
      !this.isSwimming &&
      this.stance === 'prone' &&
      !this.isDiving &&
      isMoving &&
      this.tmpWish.dot(this.tmpFwd) < -0.25;

    // Natação / Dolphin Dive 360° / Omni-Slide / Movimento normal
    if (this.isSwimming) {
      this.isSliding = false;
      this.isDiving = false;
      if (this.stance === 'prone') this.stance = 'stand';
      const fastSwim = wantsSprintInput && isMoving && !this.isAds;
      let swimTarget = fastSwim ? MOVEMENT_CONFIG.swimSprintSpeed : MOVEMENT_CONFIG.swimSpeed;
      if (this.isAds) swimTarget *= 0.72;
      if (this.isHealing) swimTarget *= 0.65;
      if (this.speedBoostTimer > 0) swimTarget *= 1.18;
      if (this.bossSteamSlowTimer > 0) swimTarget *= 0.58;
      const wAccel = isMoving ? MOVEMENT_CONFIG.waterAccel : MOVEMENT_CONFIG.waterDrag;
      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, this.tmpWish.x * swimTarget, wAccel, delta);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, this.tmpWish.z * swimTarget, wAccel, delta);
      this.swimPhase += delta * (isMoving ? (fastSwim ? 10.5 : 7.0) : 2.6);
    } else if (this.isDiving) {
      this.diveTimer -= delta;
      this.diveSpeed = Math.max(5.5, this.diveSpeed * Math.exp(-1.1 * delta));
      this.velocity.x = this.diveDir.x * this.diveSpeed;
      this.velocity.z = this.diveDir.z * this.diveSpeed;
      if (this.diveTimer <= 0) {
        this.isDiving = false;
      }
    } else if (this.isSliding) {
      this.slideTimer -= delta;
      // Curva ultra-fluida durante o slide com A/D ou analógico e acompanhamento suave da direção da câmera
      const slideSteer = THREE.MathUtils.clamp(
        (keys.has('KeyA') ? 1 : 0) - (keys.has('KeyD') ? 1 : 0) - this.analogMoveX,
        -1,
        1
      );
      if (Math.abs(slideSteer) > 0.05) {
        const ang = slideSteer * 1.05 * delta;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const sx = this.slideDir.x * cosA + this.slideDir.z * sinA;
        const sz = -this.slideDir.x * sinA + this.slideDir.z * cosA;
        this.slideDir.set(sx, 0, sz).normalize();
      } else if ((keys.has('KeyW') || this.analogMoveY > 0.35) && this.slideDir.dot(this.tmpFwd) > 0.25) {
        this.slideDir.lerp(this.tmpFwd, Math.min(1, delta * 1.85)).normalize();
      }
      // Adaptação ao relevo (morros): ganha embalo descendo ladeiras e mantém aderência subindo sem travar
      const hNow = groundHeightAt(this.position.x, this.position.z);
      const hAhead = groundHeightAt(
        this.position.x + this.slideDir.x * 1.2,
        this.position.z + this.slideDir.z * 1.2
      );
      const slopeGrade = THREE.MathUtils.clamp((hAhead - hNow) / 1.2, -0.65, 0.65);
      const effFriction =
        slopeGrade < -0.02
          ? Math.max(0.28, MOVEMENT_CONFIG.slideFriction * (1 + slopeGrade * 1.22))
          : MOVEMENT_CONFIG.slideFriction * (1 + Math.max(0, slopeGrade) * 0.48);
      const downhillAccel = slopeGrade < -0.02 ? -slopeGrade * 13.8 * delta : 0;
      if (slopeGrade < -0.06 && this.slideTimer < 0.42) {
        this.slideTimer = Math.min(MOVEMENT_CONFIG.slideDuration, this.slideTimer + delta * 0.62);
      }
      const minSlideEndSpeed = MOVEMENT_CONFIG.walkSpeed * 1.08;
      this.slideSpeed = THREE.MathUtils.clamp(
        this.slideSpeed * Math.exp(-effFriction * delta) + downhillAccel,
        minSlideEndSpeed,
        MOVEMENT_CONFIG.slideInitialSpeed * 1.38
      );
      this.velocity.x = this.slideDir.x * this.slideSpeed;
      this.velocity.z = this.slideDir.z * this.slideSpeed;

      // Slide Cancel ao mirar (Warzone) ou transição contínua para corrida ao finalizar o slide
      if (
        this.slideTimer <= 0 ||
        this.isAds ||
        (!this.isGrounded && this.coyoteTimer <= 0) ||
        this.isInWater
      ) {
        this.isSliding = false;
        const keepCrouch = keys.has('KeyC') && !isMoving && !wantsSprintInput;
        this.stance = keepCrouch ? 'crouch' : 'stand';
        if (this.isAds) {
          this.slideCooldownTimer = Math.min(this.slideCooldownTimer, 0.10);
          this.adsProgress = Math.max(this.adsProgress, 0.28);
        } else if (isMoving && !keepCrouch) {
          const exitSpd = wantsSprintInput
            ? Math.max(MOVEMENT_CONFIG.sprintSpeed * 0.92, Math.min(MOVEMENT_CONFIG.sprintSpeed, this.slideSpeed))
            : Math.max(MOVEMENT_CONFIG.walkSpeed, Math.min(MOVEMENT_CONFIG.sprintSpeed * 0.85, this.slideSpeed));
          this.velocity.x = this.slideDir.x * exitSpd;
          this.velocity.z = this.slideDir.z * exitSpd;
        }
      }
    } else if (this.isDashing) {
      this.dashTimer -= delta;
      this.velocity.copy(this.dashVelocity);
      if (this.dashTimer <= 0) {
        this.isDashing = false;
        this.velocity.multiplyScalar(0.35);
      }
    } else {
      // Agachar exige segurar o botão C no PC ou toggle agachar no Mobile
      const holdingCrouch = keys.has('KeyC') || this.mobileCrouchHeld;
      if (!this.isDowned && !this.isDiving && this.stance !== 'prone') {
        if (holdingCrouch && this.isGrounded) {
          this.stance = 'crouch';
        } else if (this.stance === 'crouch' && !holdingCrouch) {
          this.stance = 'stand';
        }
      }
      if (hasAnalog && !wantsSprintInput && analogMag < 0.65) {
        // Permite caminhar suavemente quando o analógico está levemente inclinado
      }

      let targetSpeed: number = MOVEMENT_CONFIG.walkSpeed;
      if (this.isDowned) targetSpeed = MOVEMENT_CONFIG.downedSpeed;
      else if (this.stance === 'prone') targetSpeed = MOVEMENT_CONFIG.proneSpeed;
      else if (this.stance === 'crouch') targetSpeed = MOVEMENT_CONFIG.crouchSpeed;
      else if (this.isSprinting) {
        const fwdDot = this.tmpWish.dot(this.tmpFwd);
        const dirMult =
          fwdDot >= 0
            ? THREE.MathUtils.lerp(MOVEMENT_CONFIG.omniSprintSideMult, 1.0, fwdDot)
            : THREE.MathUtils.lerp(
                MOVEMENT_CONFIG.omniSprintSideMult,
                MOVEMENT_CONFIG.omniSprintBackMult,
                -fwdDot
              );
        targetSpeed = MOVEMENT_CONFIG.sprintSpeed * dirMult;
      }

      if (this.isInWater) targetSpeed *= MOVEMENT_CONFIG.wadeSpeedMult;
      if (this.hasBossSpeed && this.bossSpeedTimer > 0) targetSpeed *= BOSS_ABILITY_CONFIG.speed.multiplier;
      // Penalidades de velocidade (ADS, recarga, cura, pouca vida, arma pesada, monstro)
      if (this.isAds) targetSpeed *= MOVEMENT_CONFIG.adsSpeedMult;
      if (this.weapons.isReloading) targetSpeed *= MOVEMENT_CONFIG.reloadSpeedMult;
      if (this.isHealing) targetSpeed *= MOVEMENT_CONFIG.healingSpeedMult;
      // Aliado no ombro: corre e anda, mas um pouco mais devagar.
      if (this.beingCarried) targetSpeed = 0;
      else if (this.carriedAllyId || this.carriedLanAllyId) targetSpeed *= 0.62;
      if (this.health < MOVEMENT_CONFIG.lowHealthThreshold) {
        targetSpeed *= MOVEMENT_CONFIG.lowHealthSpeedMult;
      }
      if (this.disruptSlowTimer > 0) {
        targetSpeed *= this.disruptSlowFactor;
      }
      if (this.bossSteamSlowTimer > 0) {
        targetSpeed *= 0.58;
      }
      if (this.speedBoostTimer > 0) {
        targetSpeed *= 1.24;
      }
      targetSpeed *=
        wpnSpeedMult < 0.92
          ? wpnSpeedMult * MOVEMENT_CONFIG.heavyWeaponMoveMult
          : wpnSpeedMult;

      const accel = this.isGrounded
        ? isMoving
          ? MOVEMENT_CONFIG.groundAccel
          : MOVEMENT_CONFIG.groundDecel
        : isMoving
          ? MOVEMENT_CONFIG.airAccel
          : MOVEMENT_CONFIG.airDecel;

      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, this.tmpWish.x * targetSpeed, accel, delta);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, this.tmpWish.z * targetSpeed, accel, delta);
    }

    // Gravidade assimétrica no seco vs Flutuação/Natação na água
    if (this.isDashing) {
      this.moveHorizontalWithCollisions(this.velocity.x * delta, this.velocity.z * delta);
      this.position.y += this.velocity.y * delta;
      if (this.velocity.y > 0 && this.world.clampCeiling(this.position, this.currentColliderHeight)) {
        this.velocity.y = Math.min(this.velocity.y, 0);
      }
    } else if (this.isSwimming) {
      const floatAdjust = keys.has('Space') ? 0.18 : keys.has('KeyC') ? -0.35 : 0;
      const desiredSwimY = WATER_LEVEL - 1.12 + floatAdjust;
      this.moveHorizontalWithCollisions(this.velocity.x * delta, this.velocity.z * delta);
      this.position.y = THREE.MathUtils.damp(this.position.y, desiredSwimY, 6.5, delta);
      this.velocity.y = 0;
      this.airPeakY = this.position.y;
    } else {
      const grav = this.velocity.y > 0 ? MOVEMENT_CONFIG.gravityUp : MOVEMENT_CONFIG.gravityFall;
      // Limita o delta para evitar acúmulo de velocidade em lag (dano de queda falso).
      const safeDelta = Math.min(delta, 0.1);
      this.velocity.y -= grav * safeDelta;
      // Velocidade terminal: evita velocidades absurdas em quedas longas/lag.
      this.velocity.y = Math.max(this.velocity.y, -MOVEMENT_CONFIG.terminalFallSpeed);
      this.prevYVel = this.velocity.y;
      if (!this.isGrounded) this.airPeakY = Math.max(this.airPeakY, this.position.y);
      else this.airPeakY = this.position.y;

      this.moveHorizontalWithCollisions(this.velocity.x * safeDelta, this.velocity.z * safeDelta);
      this.position.y += this.velocity.y * safeDelta;
      // Pulo por baixo de telhado/laje/marquise: a cabeça não atravessa o teto.
      if (this.velocity.y > 0 && this.world.clampCeiling(this.position, this.currentColliderHeight)) {
        this.velocity.y = Math.min(this.velocity.y, 0);
      }
    }

    // Interpola altura do colisor conforme postura
    const targetColH = this.isDowned
      ? 1.0
      : this.isDiving || this.stance === 'prone'
        ? 0.55
        : this.isSliding || this.stance === 'crouch'
          ? 1.15
          : 1.75;
    this.currentColliderHeight = THREE.MathUtils.damp(
      this.currentColliderHeight,
      targetColH,
      MOVEMENT_CONFIG.stanceLerpSpeed,
      delta
    );

    const col = this.world.resolveCircleCollisions(
      this.position,
      MOVEMENT_CONFIG.playerRadius,
      this.currentColliderHeight,
      MOVEMENT_CONFIG.stepUpHeight
    );
    this.vehicles?.resolvePlayerCollision(
      this.position,
      MOVEMENT_CONFIG.playerRadius,
      this.currentColliderHeight
    );

    // Rede de segurança anti-tunnelling: nunca terminar o frame dentro de uma parede.
    if (
      this.world.isInsideSolid(
        this.position.x,
        this.position.y,
        this.position.z,
        this.currentColliderHeight
      ) &&
      !this.world.isInsideSolid(
        prevSafeX,
        this.position.y,
        prevSafeZ,
        this.currentColliderHeight
      )
    ) {
      this.position.x = prevSafeX;
      this.position.z = prevSafeZ;
      this.velocity.x = 0;
      this.velocity.z = 0;
    }

    // Mantle / Vault animado sobre obstáculo baixo quando Espaço pressionado/bufferizado.
    // Exige estar no chão e andando para frente: pular parado encostado numa parede não
    // pode disparar o vault e atravessar o obstáculo.
    if (
      (this.isGrounded || this.coyoteTimer > 0) &&
      (keys.has('Space') || this.jumpBufferTimer > 0) &&
      col.vaultCandidateY !== null &&
      !this.isDowned &&
      !this.isDiving &&
      isMoving &&
      this.tmpWish.dot(this.tmpFwd) > 0.25
    ) {
      // Não permite transpor uma parede sólida: testa o caminho na altura do peito.
      const vaultChestY = Math.max(this.position.y + 0.9, col.vaultCandidateY + 0.25);
      this.tmpTargetPos.set(this.position.x, vaultChestY, this.position.z);
      this.tmpMove.set(this.tmpFwd.x, 0, this.tmpFwd.z);
      const vaultBlock = this.world.raycastWorld(this.tmpTargetPos, this.tmpMove, 1.15);
      const vaultBlocked = vaultBlock.hit && vaultBlock.distance < 1.1;
      const destX = this.position.x + this.tmpFwd.x * 1.1;
      const destZ = this.position.z + this.tmpFwd.z * 1.1;
      // O vault só pode terminar sobre um piso real na mesma altura. Sem isto,
      // pular de uma janela do 2º andar iniciada o vault e o personagem ficava
      // "flutuando" parado na altura do parapeito, sem apoio do outro lado.
      const vaultDestSupport = this.world.getSupportHeight(
        destX,
        destZ,
        col.vaultCandidateY + 2.0
      );
      // O corpo precisa caber em cima do obstáculo e no destino (janelas com verga e
      // paredes acima do parapeito bloqueiam o vault).
      const crossX = this.position.x + (destX - this.position.x) * 0.55;
      const crossZ = this.position.z + (destZ - this.position.z) * 0.55;
      const topY = col.vaultCandidateY + 0.06;
      const clearanceBlocked =
        !this.world.isCylinderFree(crossX, topY, crossZ, MOVEMENT_CONFIG.playerRadius * 0.85, 1.7) ||
        !this.world.isCylinderFree(destX, topY, destZ, MOVEMENT_CONFIG.playerRadius, 1.7);
      if (
        !vaultBlocked &&
        !clearanceBlocked &&
        vaultDestSupport.y >= col.vaultCandidateY - 0.55 &&
        !this.world.isInsideSolid(destX, col.vaultCandidateY + 0.06, destZ, 1.7, -0.1)
      ) {
      this.jumpBufferTimer = 0;
      this.isSliding = false;
      this.isVaulting = true;
      this.vaultTimer = 0;
      this.stance = 'stand';
      this.vaultStartPos.copy(this.position);
      this.vaultEndPos.set(
        destX,
        col.vaultCandidateY + 0.04,
        destZ
      );
      this.velocity.set(
        this.tmpFwd.x * MOVEMENT_CONFIG.vaultForwardBoost,
        0,
        this.tmpFwd.z * MOVEMENT_CONFIG.vaultForwardBoost
      );
      this.playCameraAction('vault');
      this.audio.playFootstep(this.surfaceUnderFeet(), true);
      this.audio.playVault();
      this.updateCameraAndRig(delta, true, baseFov, effActiveWpn, this.surfaceUnderFeet());
      this.lookDeltaX = 0;
      this.lookDeltaY = 0;
      return;
      }
    }

    // Chão / suporte + aderência em morros (step-down) + pouso do Dolphin Dive + impacto de pouso
    const wasGrounded = this.isGrounded;
    const support = this.world.getSupportHeight(this.position.x, this.position.z, this.position.y);
    const horizSpdNow = Math.hypot(this.velocity.x, this.velocity.z);
    const slopeStepDown =
      (wasGrounded || this.isSliding) &&
      this.velocity.y <= 0 &&
      !this.isVaulting &&
      !this.isDiving &&
      !this.isGrappling
        ? (this.isSliding ? 0.78 : 0.52) + horizSpdNow * delta * 1.35
        : 0;

    if (this.isSwimming) {
      if (this.position.y < support.y) this.position.y = support.y;
      this.velocity.y = 0;
      this.isGrounded = false;
      this.coyoteTimer = 0.08;
    } else if (this.position.y <= support.y + slopeStepDown) {
      this.position.y = support.y;
      if (this.isDiving && this.diveTimer < MOVEMENT_CONFIG.diveDuration - 0.12) {
        this.isDiving = false;
        this.stance = 'prone';
        this.velocity.x *= 0.62;
        this.velocity.z *= 0.62;
        this.landingDip = 0.20;
        this.addCameraShake(0.055);
        this.playCameraAction('land');
        this.audio.playFootstep(support.surface, true);
        this.audio.playLandingImpact(support.surface, 0.55);
      } else if (!wasGrounded && this.prevYVel < -MOVEMENT_CONFIG.landingMinVel) {
        const impact = Math.min(
          MOVEMENT_CONFIG.landingMaxDip,
          (-this.prevYVel - MOVEMENT_CONFIG.landingMinVel) * MOVEMENT_CONFIG.landingDipScale
        );
        this.landingDip = Math.max(this.landingDip, impact);
        this.playCameraAction('land');
        this.audio.playFootstep(this.isInWater ? 'water' : support.surface, impact > 0.14);
        this.audio.playLandingImpact(
          this.isInWater ? 'water' : support.surface,
          THREE.MathUtils.clamp(impact / MOVEMENT_CONFIG.landingMaxDip + 0.2, 0.2, 1)
        );
        // Dano de queda: só acima da velocidade de um pulo normal; água, paraquedas,
        // mergulho, gancho e veículo isentam.
        const impactSpeed = -this.prevYVel;
        if (
          !this.isInWater &&
          !this.isDiving &&
          !this.isGrappling &&
          !this.isVaulting &&
          !this.inVehicleId &&
          !(this.hasBossJump && this.bossJumpTimer > 0) &&
          impactSpeed > MOVEMENT_CONFIG.fallDamageMinVel &&
          this.airPeakY - support.y > 7.0
        ) {
          const fallDmg = Math.min(
            MOVEMENT_CONFIG.fallDamageMax,
            (impactSpeed - MOVEMENT_CONFIG.fallDamageMinVel) * MOVEMENT_CONFIG.fallDamageScale
          );
          params.onFallDamage?.(fallDmg, support.surface);
        }
      }
      this.velocity.y = 0;
      this.isGrounded = true;
      this.airPeakY = support.y;
      this.coyoteTimer = MOVEMENT_CONFIG.coyoteTime;
    } else {
      this.isGrounded = false;
    }

    // Executa pulo via Coyote Time + Jump Buffer (também levanta rapidamente de prone se pular!)
    if (
      this.jumpBufferTimer > 0 &&
      (this.isGrounded || this.coyoteTimer > 0) &&
      !this.isDowned &&
      !this.isDiving
    ) {
      if (this.stance === 'prone') {
        this.stance = 'stand';
        this.jumpBufferTimer = 0;
      } else {
        this.velocity.y = (this.hasBossJump && this.bossJumpTimer > 0) ? MOVEMENT_CONFIG.jumpVelocity * BOSS_ABILITY_CONFIG.jump.multiplier : MOVEMENT_CONFIG.jumpVelocity;
        this.isGrounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        this.isSliding = false;
        this.stance = 'stand';
        this.playCameraAction('jump');
        this.audio.playLandingImpact(this.surfaceUnderFeet(), 0.24);
      }
    }

    // Atualiza Lean com verificação de colisão de parede
    let effectiveLeanTarget =
      this.isSprinting || this.isSliding || this.isDiving || this.isDowned ? 0 : this.leanInput;
    if (effectiveLeanTarget !== 0) {
      const testX =
        this.position.x + this.tmpRight.x * effectiveLeanTarget * MOVEMENT_CONFIG.leanOffset;
      const testZ =
        this.position.z + this.tmpRight.z * effectiveLeanTarget * MOVEMENT_CONFIG.leanOffset;
      if (!this.world.isHeadClear(testX, this.position.y + this.currentEyeHeight, testZ, 0.24)) {
        effectiveLeanTarget = 0;
      }
    }
    this.currentLean = THREE.MathUtils.damp(
      this.currentLean,
      effectiveLeanTarget,
      MOVEMENT_CONFIG.leanSpeed,
      delta
    );

    // Atualiza câmera, head-bob, FOV e braços/rig
    this.updateCameraAndRig(
      delta,
      isMoving,
      baseFov,
      effActiveWpn,
      this.isInWater ? 'water' : support.surface
    );
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
  }

  /**
   * Superfície real sob os pés para os sons de movimento (grama, areia, madeira,
   * metal, água...). Sem isso, deslizar/pular/escalar tocava raspar de concreto
   * em qualquer terreno.
   */
  private surfaceUnderFeet(): SurfaceType {
    if (this.isInWater) return 'water';
    const sup = this.world.getSupportHeight(this.position.x, this.position.z, this.position.y);
    return sup.surface ?? 'concrete';
  }

  private updateCameraAndRig(
    delta: number,
    isMoving: boolean,
    baseFov: number,
    activeWpn: PlayerInventory['weapons'][0],
    surface: import('../types').SurfaceType
  ): void {
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const speedRatio = THREE.MathUtils.clamp(horizSpeed / MOVEMENT_CONFIG.sprintSpeed, 0, 1);

    // Transição suave de deitar/levantar: câmera, braços e arma acompanham o corpo no chão
    const targetProneBlend = this.stance === 'prone' ? 1 : 0;
    if (targetProneBlend !== this.prevProneCamTarget) {
      this.prevProneCamTarget = targetProneBlend;
      this.playCameraAction(targetProneBlend === 1 ? 'prone' : 'stand');
    }
    // Deitar é rápido e pesado; levantar é mais lento (o operador recolhe o corpo do chão)
    const proneRate = targetProneBlend > this.proneBlend ? 14.5 : 8.0;
    this.proneBlend = THREE.MathUtils.damp(this.proneBlend, targetProneBlend, proneRate, delta);

    // Head-bob e passos/braçadas proporcionais à velocidade real
    if (horizSpeed > 0.45 && (this.isGrounded || this.isSwimming) && !this.isSliding && !this.isDiving) {
      const freq = this.isSwimming
        ? 6.4
        : this.isSprinting
          ? MOVEMENT_CONFIG.headBobFreqSprint
          : MOVEMENT_CONFIG.headBobFreqWalk;
      this.headBobPhase += delta * freq * (0.45 + speedRatio * 0.65);
      this.footstepTimer -= delta;
      if (this.footstepTimer <= 0) {
        this.footstepTimer = this.isSwimming ? 0.56 : this.isSprinting ? 0.30 : this.stance === 'crouch' ? 0.52 : 0.43;
        this.audio.playFootstep(this.isInWater ? 'water' : surface, this.isSprinting);
      }
    }

    // Progresso do slide (0 → 1) e curvas de entrada/saída estilo Warzone
    const slideT = this.isSliding
      ? THREE.MathUtils.clamp(1 - this.slideTimer / MOVEMENT_CONFIG.slideDuration, 0, 1)
      : 0;
    // Queda explosiva da câmera nos primeiros ~18% do deslize (o corpo "cai" junto com os pés)
    const slideDrop = this.isSliding
      ? 1 - Math.pow(1 - THREE.MathUtils.clamp(slideT / 0.18, 0, 1), 2.4)
      : 0;
    // Micro-assentamento ao tocar o chão, evitando a câmera flutuando no fim da queda
    const slideSettleK = THREE.MathUtils.clamp((slideT - 0.18) / 0.24, 0, 1);
    const slideSettle = this.isSliding
      ? Math.sin(slideSettleK * Math.PI) * (1 - slideSettleK) * 0.03
      : 0;
    const slideEye = THREE.MathUtils.lerp(
      MOVEMENT_CONFIG.eyeHeightCrouch,
      MOVEMENT_CONFIG.slideEyeHeight,
      slideDrop
    );

    // Altura suave da câmera por postura / slide / dive / natação
    const targetEye = this.isSwimming
      ? MOVEMENT_CONFIG.eyeHeightStand - MOVEMENT_CONFIG.swimEyeOffset + Math.sin(this.swimPhase) * 0.035
      : this.isDiving
        ? 0.84
        : this.isDowned
          ? MOVEMENT_CONFIG.eyeHeightDowned
          : this.stance === 'prone'
            ? MOVEMENT_CONFIG.eyeHeightProne
            : this.isSliding
            ? slideEye
            : this.stance === 'crouch'
              ? MOVEMENT_CONFIG.eyeHeightCrouch
              : MOVEMENT_CONFIG.eyeHeightStand;
    this.currentEyeHeight = THREE.MathUtils.damp(
      this.currentEyeHeight,
      targetEye,
      MOVEMENT_CONFIG.stanceLerpSpeed,
      delta
    );

    const bobAmp = this.isAds
      ? 0
      : this.isSprinting
        ? MOVEMENT_CONFIG.headBobAmpSprint
        : this.stance === 'crouch'
          ? MOVEMENT_CONFIG.headBobAmpCrouch
          : MOVEMENT_CONFIG.headBobAmpWalk;
    // Entrada e saída suaves do head-bob: parar de andar não dá salto na câmera
    const bobActive = bobAmp > 0 && horizSpeed > 0.45 && this.isGrounded && !this.isSliding;
    this.bobBlend = THREE.MathUtils.damp(this.bobBlend, bobActive ? 1 : 0, bobActive ? 12 : 9, delta);
    const bobK = this.bobBlend * speedRatio;
    const bobY = Math.sin(this.headBobPhase) * bobAmp * bobK;
    const bobX = Math.cos(this.headBobPhase * 0.5) * bobAmp * 0.55 * bobK;
    // Balanço lateral do tronco acompanha a passada (câmera mais viva)
    const bobSwayRoll = Math.sin(this.headBobPhase * 0.5) * 0.011 * bobK;

    // FOV dinâmico interpolado suavemente pelo adsProgress (1x .. 8x) + Gancho / Omni-Dive / Omni-Slide
    let targetFov = baseFov;
    if (this.adsProgress > 0.02 && activeWpn) {
      targetFov = THREE.MathUtils.lerp(baseFov, this.getTargetAdsFov(baseFov), this.adsProgress);
    } else if (this.isGrappling) {
      targetFov = baseFov + 11.5;
    } else if (this.isDiving) {
      targetFov = baseFov + MOVEMENT_CONFIG.diveFovAdd;
    } else if (this.isSliding) {
      targetFov = baseFov + MOVEMENT_CONFIG.fovSlideAdd;
    } else if (this.isSprinting) {
      targetFov = baseFov + MOVEMENT_CONFIG.fovSprintAdd;
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(
        this.camera.fov,
        targetFov,
        MOVEMENT_CONFIG.fovDampSpeed,
        delta
      );
      this.camera.updateProjectionMatrix();
    }

    // Oscilação sutil de respiração apenas em lunetas longas 6x/8x (zera ao segurar Shift)
    const optic = this.getActiveOpticSpec();
    let breathP = 0;
    let breathY = 0;
    if (this.adsProgress > 0.35 && optic.canHoldBreath && optic.zoom >= 6 && !this.isHoldingBreath) {
      const swayScale =
        MOVEMENT_CONFIG.scopeBreathSwayAmp *
        (optic.zoom / 6) *
        this.adsProgress;
      breathP = Math.sin(this.breathPhase) * swayScale;
      breathY = Math.cos(this.breathPhase * 0.72) * swayScale * 0.85;
    }

    // Roll da câmera: strafe + lean + slide estilo Warzone + dolphin dive + tremor
    const strafeVel = this.velocity.x * this.tmpRight.x + this.velocity.z * this.tmpRight.z;
    // Inclinação lateral no sentido do deslize, com peso de banco de moto e nivelamento no fim
    const slideBank = this.isSliding
      ? Math.sin(Math.min(1, slideT * 1.25) * Math.PI * 0.85) * 0.1
      : 0;
    const slideSideTilt = this.isSliding
      ? -this.slideDir.dot(this.tmpRight) * MOVEMENT_CONFIG.slideRollAmount - slideBank
      : 0;
    const rollImpactTilt =
      this.landingRollTimer > 0
        ? Math.sin((1 - this.landingRollTimer / MOVEMENT_CONFIG.landingRollDuration) * Math.PI) * 0.14
        : 0;
    const sprintSwayRoll =
      this.isSprinting && !this.isAds && !this.isSliding
        ? Math.sin(this.headBobPhase * 0.5) * 0.009
        : 0;
    const targetRoll =
      -strafeVel * 0.0042 -
      this.currentLean * MOVEMENT_CONFIG.leanAngle +
      sprintSwayRoll +
      bobSwayRoll +
      slideSideTilt +
      rollImpactTilt +
      this.proneBlend * (this.isSupine ? -0.05 : 0.055) +
      (this.isDiving ? -this.diveRoll : 0);
    this.cameraRoll = THREE.MathUtils.damp(
      this.cameraRoll,
      targetRoll,
      this.isSliding || this.isDiving ? 19 : 14,
      delta
    );

    const shakeP = this.cameraShake > 0.002 ? (Math.random() - 0.5) * this.cameraShake * 0.085 : 0;
    const shakeY = this.cameraShake > 0.002 ? (Math.random() - 0.5) * this.cameraShake * 0.085 : 0;

    // Em ADS a micro-animação de câmera (pulo, pouso, slide) não pode mover a mira.
    const camAnimAdsK = Math.max(0, 1 - this.adsProgress * 1.6);
    const camAnimPitch = this.camAnimPitch * camAnimAdsK;
    const camAnimYaw = this.camAnimYaw * camAnimAdsK;
    const camAnimRoll = this.camAnimRoll * camAnimAdsK;
    const camAnimY = this.camAnimY * camAnimAdsK;
    const camAnimFwd = this.camAnimFwd * camAnimAdsK;
    this.tmpEuler.set(
      THREE.MathUtils.clamp(
        this.pitch + this.recoilPitch + shakeP + breathP + camAnimPitch,
        -1.45,
        1.45
      ),
      this.yaw + this.recoilYaw + shakeY + breathY + camAnimYaw,
      this.cameraRoll + this.recoilRoll + camAnimRoll,
      'YXZ'
    );
    this.camera.quaternion.setFromEuler(this.tmpEuler);

    const leanOffsetX = this.tmpRight.x * this.currentLean * MOVEMENT_CONFIG.leanOffset;
    const leanOffsetZ = this.tmpRight.z * this.currentLean * MOVEMENT_CONFIG.leanOffset;

    const activeCat = activeWpn ? WEAPONS[activeWpn.defId].category : null;
    const activeAllowedInWater = activeCat === 'pistol' || activeCat === 'melee';
    const canShowWeaponInHand = Boolean(activeWpn) && (!this.isInWater || activeAllowedInWater);

    // A pé o jogo opera sempre em 1ª pessoa (3ª pessoa exclusiva para veículos)
    this.isThirdPerson = false;
    this.thirdPersonRig.group.visible = false;
    // Slide: mergulho de entrada, avanço da cabeça e entrada lateral; deitado: tronco projetado à frente
    const slideCamDip = this.isSliding
      ? Math.sin(Math.min(1, slideT * 2.4) * Math.PI) * 0.055 - slideSettle
      : 0;
    const slideCamForward = this.isSliding
      ? Math.sin(Math.min(1, slideT * 1.5) * Math.PI * 0.5) * 0.17
      : 0;
    const slideCamSide = this.isSliding
      ? this.slideDir.dot(this.tmpRight) * Math.sin(Math.min(1, slideT * 2.6) * Math.PI) * 0.055
      : 0;
    const proneCamForward = this.proneBlend * 0.24;
    const camForwardOffset = slideCamForward + proneCamForward;
    const camFwdTotal = camForwardOffset + camAnimFwd;
    this.camera.position.set(
      this.position.x +
        leanOffsetX +
        this.tmpRight.x * (bobX + slideCamSide) +
        this.tmpFwd.x * camFwdTotal,
      this.position.y +
        this.currentEyeHeight +
        bobY -
        this.landingDip * Math.max(0, 1 - this.adsProgress) -
        slideCamDip -
        this.proneBlend * 0.02 +
        camAnimY,
      this.position.z +
        leanOffsetZ +
        this.tmpRight.z * (bobX + slideCamSide) +
        this.tmpFwd.z * camFwdTotal
    );
    const landingCamK = this.landingCamBlend * Math.max(0, 1 - this.adsProgress);
    if (landingCamK > 0.001) {
      this.camera.position.lerp(this.landingFromCamPos, landingCamK * landingCamK);
    }
    this.updateViewmodel(delta, canShowWeaponInHand ? activeWpn : null, isMoving, speedRatio, optic);
  }

  public setCutscenePose(pos: THREE.Vector3, yaw: number, seated: boolean): void {
    this.position.copy(pos);
    this.yaw = yaw;
    this.targetYaw = yaw;
    this.viewmodelGroup.visible = false;
    this.muzzleFlashMesh.visible = false;
    this.grappleCableMesh.visible = false;
    this.grappleClawGroup.visible = false;
    this.thirdPersonRig.parachute.visible = false;
    this.thirdPersonRig.group.visible = true;
    this.thirdPersonRig.group.position.copy(pos);
    this.thirdPersonRig.group.rotation.set(0, yaw + Math.PI, 0, 'YXZ');

    const activeWpn = this.inventory.weapons[this.inventory.activeSlot];
    this.thirdPersonRig.weaponMount.visible = !seated && Boolean(activeWpn);
    if (!seated && activeWpn) {
      this.syncThirdPersonWeapon(activeWpn);
    }
    if (seated) {
      this.thirdPersonRig.torso.position.y = 0.62;
      this.thirdPersonRig.torso.rotation.set(0.06, 0, 0);
      this.thirdPersonRig.leftLeg.position.y = 0.56;
      this.thirdPersonRig.rightLeg.position.y = 0.56;
      this.thirdPersonRig.leftLeg.rotation.set(-1.35, 0, -0.08);
      this.thirdPersonRig.rightLeg.rotation.set(-1.35, 0, 0.08);
      this.thirdPersonRig.leftShin.rotation.set(1.35, 0, 0);
      this.thirdPersonRig.rightShin.rotation.set(1.35, 0, 0);
      this.thirdPersonRig.leftArm.rotation.set(-0.55, -0.25, -0.08);
      this.thirdPersonRig.rightArm.rotation.set(-0.62, 0.15, 0.06);
      this.thirdPersonRig.leftForearm.rotation.set(-0.65, 0, 0);
      this.thirdPersonRig.rightForearm.rotation.set(-0.85, 0, 0);
      this.thirdPersonRig.head.rotation.set(0, 0, 0);
    } else {
      this.thirdPersonRig.torso.position.y = 0.78;
      this.thirdPersonRig.torso.rotation.set(0, 0, 0);
      this.thirdPersonRig.leftLeg.position.y = 0.78;
      this.thirdPersonRig.rightLeg.position.y = 0.78;
      this.thirdPersonRig.leftLeg.rotation.set(0, 0, 0);
      this.thirdPersonRig.rightLeg.rotation.set(0, 0, 0);
      this.thirdPersonRig.leftShin.rotation.set(0, 0, 0);
      this.thirdPersonRig.rightShin.rotation.set(0, 0, 0);
      this.thirdPersonRig.leftArm.rotation.set(-0.42, -0.22, -0.06);
      this.thirdPersonRig.rightArm.rotation.set(-0.48, 0.14, 0.05);
      this.thirdPersonRig.leftForearm.rotation.set(-0.65, 0, 0);
      this.thirdPersonRig.rightForearm.rotation.set(-1.1, 0, 0);
      this.thirdPersonRig.head.rotation.set(0.04, 0, 0);
    }
  }

  public clearCutscenePose(): void {
    this.thirdPersonRig.group.visible = false;
    this.viewmodelGroup.visible = false;
    this.muzzleFlashMesh.visible = false;
  }

  private syncThirdPersonWeapon(activeWpn: NonNullable<PlayerInventory['weapons'][0]>): void {
    const key = `${activeWpn.defId}_${activeWpn.attachments.join(',')}_${this.selectedCamo.color}`;
    if (key === this.thirdPersonWeaponKey) return;
    this.thirdPersonWeaponKey = key;
    attachWeaponToOperatorRig(this.thirdPersonRig, activeWpn.defId, activeWpn.attachments, this.selectedCamo);
  }

  private animateThirdPersonRig(delta: number, horizSpeed: number, hasPistolOrGunVisible = true): void {
    const activeWpn = this.inventory.weapons[this.inventory.activeSlot];
    const wpnCat = activeWpn ? WEAPONS[activeWpn.defId]?.category : undefined;
    const isOneHanded = wpnCat === 'melee' || wpnCat === 'pistol';
    const isMelee = wpnCat === 'melee';
    const isLauncherWpn = wpnCat === 'launcher';

    // === Inércia & Frenagem de Corrida estilo The Last of Us Part II ===
    const yawDiff = Math.atan2(
      Math.sin(this.yaw - this.prevRigYaw),
      Math.cos(this.yaw - this.prevRigYaw)
    );
    const yawRate = delta > 0.001 ? yawDiff / delta : 0;
    this.prevRigYaw = this.yaw;

    const isCrouched = this.stance === 'crouch';
    const isProne = this.stance === 'prone';

    // Detecta parada brusca após corrida/sprint para animar plantio do pé, compressão de joelhos e peso do tronco
    if (
      this.isGrounded &&
      !this.isSliding &&
      !this.isSwimming &&
      !isProne &&
      this.prevHorizSpeed > 3.8 &&
      horizSpeed < this.prevHorizSpeed - 0.85 &&
      horizSpeed < 2.6 &&
      this.stopBrakeTimer <= 0.04
    ) {
      this.stopBrakeTimer = 0.44;
      this.stopBrakeStrength = THREE.MathUtils.clamp((this.prevHorizSpeed - 3.0) / 5.2, 0.35, 1.0);
      this.stopBrakeSide = Math.sin(this.headBobPhase) >= 0 ? 1 : -1;
    }
    if (horizSpeed > 3.2 || !this.isGrounded || this.isSliding) {
      this.stopBrakeTimer = Math.max(0, this.stopBrakeTimer - delta * 4.0);
    } else if (this.stopBrakeTimer > 0) {
      this.stopBrakeTimer = Math.max(0, this.stopBrakeTimer - delta);
    }
    this.prevHorizSpeed = THREE.MathUtils.damp(this.prevHorizSpeed, horizSpeed, 8, delta);

    const brakeP = this.stopBrakeTimer > 0 ? 1 - this.stopBrakeTimer / 0.44 : 0;
    const brakeCurve =
      this.stopBrakeTimer > 0
        ? Math.sin(brakeP * Math.PI) * Math.pow(1 - brakeP, 0.4) * this.stopBrakeStrength
        : 0;
    const brakeFollow =
      this.stopBrakeTimer > 0
        ? Math.sin(brakeP * Math.PI * 1.35) * (1 - brakeP) * this.stopBrakeStrength
        : 0;

    // Inclinação lateral natural ao fazer curvas correndo
    const moveFactor = THREE.MathUtils.clamp(horizSpeed / 6.2, 0, 1);
    const targetBank =
      this.isGrounded && !this.isSliding && horizSpeed > 2.2
        ? THREE.MathUtils.clamp(-yawRate * 0.065 * moveFactor, -0.14, 0.14)
        : 0;
    this.turnBank = THREE.MathUtils.damp(this.turnBank, targetBank, 10, delta);

    const idleBreath = Math.sin(this.breathPhase * 0.85);
    const legAmp = this.isSprinting ? 0.82 : 0.56;
    const swing =
      horizSpeed > 0.35 && this.isGrounded && !this.isSliding
        ? Math.sin(this.headBobPhase) * legAmp * moveFactor
        : 0;
    const landingArc =
      this.landingRollTimer > 0
        ? Math.sin((1 - this.landingRollTimer / MOVEMENT_CONFIG.landingRollDuration) * Math.PI)
        : 0;
    this.thirdPersonRig.group.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.group.rotation.x,
      landingArc > 0 ? landingArc * 0.55 : 0,
      14,
      delta
    );
    this.thirdPersonRig.group.rotation.z = THREE.MathUtils.damp(
      this.thirdPersonRig.group.rotation.z,
      0,
      14,
      delta
    );

    const swimKick = Math.sin(this.swimPhase * 2.0) * (horizSpeed > 0.5 ? 0.52 : 0.24);

    // === Pose de Slide BO6/Warzone com trigonometria anti-clipping (botas e joelhos SEMPRE acima de y=0) ===
    const standHipY = 0.78 - brakeCurve * 0.075;
    const leftLegY = this.isSliding ? 0.38 : isProne ? 0.24 : isCrouched ? 0.56 : standHipY;
    const rightLegY = this.isSliding ? 0.41 : isProne ? 0.24 : isCrouched ? 0.56 : standHipY;
    this.thirdPersonRig.leftLeg.position.y = THREE.MathUtils.damp(
      this.thirdPersonRig.leftLeg.position.y,
      leftLegY,
      20,
      delta
    );
    this.thirdPersonRig.rightLeg.position.y = THREE.MathUtils.damp(
      this.thirdPersonRig.rightLeg.position.y,
      rightLegY,
      20,
      delta
    );

    // Frenagem TLOU2: perna da frente planta à frente travando o corpo e perna traseira estabiliza
    const lLegBrake = this.stopBrakeSide > 0 ? -0.44 * brakeCurve : 0.34 * brakeCurve;
    const rLegBrake = this.stopBrakeSide > 0 ? 0.34 * brakeCurve : -0.44 * brakeCurve;

    this.thirdPersonRig.leftLeg.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.leftLeg.rotation.x,
      this.isSwimming
        ? 0.22 + swimKick
        : landingArc > 0.1
          ? 0.92 * landingArc
          : this.isSliding
            ? -0.22
            : isProne
              ? this.isSupine
                ? -1.45
                : 1.5
              : isCrouched
                ? -0.58 + swing * 0.65
                : swing + lLegBrake,
      20,
      delta
    );
    this.thirdPersonRig.rightLeg.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.rightLeg.rotation.x,
      this.isSwimming
        ? 0.22 - swimKick
        : landingArc > 0.1
          ? -0.68 * landingArc
          : this.isSliding
            ? -1.52
            : isProne
              ? this.isSupine
                ? -1.4
                : 1.42
              : isCrouched
                ? -0.58 - swing * 0.65
                : -swing + rLegBrake,
      20,
      delta
    );
    // Pernas acompanham a báscula do quadril no lean Q/E: mantém cintura e coxas
    // conectadas (o tronco gira em torno do próprio quadril, sem transladar).
    const hipLeanZ = this.currentLean * 0.16 * (this.isSliding ? 0 : 1);
    this.thirdPersonRig.leftLeg.rotation.z = THREE.MathUtils.damp(
      this.thirdPersonRig.leftLeg.rotation.z,
      (this.isSliding ? -1.16 : 0.03 * (1 - moveFactor)) + hipLeanZ,
      18,
      delta
    );
    this.thirdPersonRig.rightLeg.rotation.z = THREE.MathUtils.damp(
      this.thirdPersonRig.rightLeg.rotation.z,
      (this.isSliding ? 0.08 : -0.03 * (1 - moveFactor)) + hipLeanZ,
      18,
      delta
    );

    const kneeAmp = this.isSprinting ? 1.04 : 0.78;
    const lKneeWalk =
      horizSpeed > 0.35 && this.isGrounded && !this.isSliding
        ? Math.max(0, -Math.cos(this.headBobPhase)) * kneeAmp * moveFactor
        : 0;
    const rKneeWalk =
      horizSpeed > 0.35 && this.isGrounded && !this.isSliding
        ? Math.max(0, Math.cos(this.headBobPhase)) * kneeAmp * moveFactor
        : 0;
    const lKneeBrake = brakeCurve * (this.stopBrakeSide > 0 ? 0.56 : 0.42);
    const rKneeBrake = brakeCurve * (this.stopBrakeSide > 0 ? 0.42 : 0.56);

    this.thirdPersonRig.leftShin.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.leftShin.rotation.x,
      this.isSwimming
        ? Math.max(0, -swimKick) * 0.55
        : landingArc > 0.1
          ? 1.15 * landingArc
          : this.isSliding
            ? 1.58
            : isProne
              ? this.isSupine
                ? 0.16
                : 0.22
              : isCrouched
                ? 0.96 + lKneeWalk * 0.35
              : !this.isGrounded
                ? 0.72
                : lKneeWalk + lKneeBrake,
      20,
      delta
    );
    this.thirdPersonRig.rightShin.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.rightShin.rotation.x,
      this.isSwimming
        ? Math.max(0, swimKick) * 0.55
        : landingArc > 0.1
          ? 1.05 * landingArc
          : this.isSliding
            ? 0.86
            : isProne
              ? this.isSupine
                ? 0.18
                : 0.3
              : isCrouched
                ? 0.96 + rKneeWalk * 0.35
              : !this.isGrounded
                ? 0.55
                : rKneeWalk + rKneeBrake,
      20,
      delta
    );

    const slashP =
      this.meleeSwingTimer > 0 ? 1 - this.meleeSwingTimer / this.meleeSwingDuration : 0;
    const slashArc = this.meleeSwingTimer > 0 ? Math.sin(slashP * Math.PI) : 0;

    // Tronco pesado estilo TLOU2: avança na corrida, afunda na pisada, absorve inércia na parada e respira parado
    const strideBounceY =
      horizSpeed > 0.35 && this.isGrounded && !this.isSliding && !isCrouched
        ? -Math.abs(Math.sin(this.headBobPhase)) * (this.isSprinting ? 0.052 : 0.028) * moveFactor
        : 0;
    const targetTorsoPitch =
      this.isSwimming
        ? hasPistolOrGunVisible && this.isAds
          ? 0.62
          : 1.08
        : landingArc > 0.05
          ? 0.92 * landingArc
          : this.isDiving
            ? 1.38
            : this.isSliding
              ? -0.78
              : this.isSupine
                ? -1.12
                : isProne
                  ? 1.25
                  : isCrouched
                    ? 0.34
                    : this.isSprinting
                      ? 0.25 + Math.abs(Math.sin(this.headBobPhase)) * 0.04
                      : horizSpeed > 1.8
                        ? 0.12 * moveFactor
                        : 0.035 + idleBreath * 0.012 + brakeFollow * 0.24;
    const targetTorsoY =
      this.isSwimming
        ? 0.74 + Math.sin(this.swimPhase) * 0.04
        : landingArc > 0.05
          ? 0.78 - 0.34 * landingArc
          : this.isDiving
            ? 0.42
            : isProne
              ? 0.22
              : this.isSliding
                ? 0.40
                : isCrouched
                  ? 0.52
                  : 0.78 + strideBounceY - brakeCurve * 0.085 + idleBreath * 0.006 * (1 - moveFactor);
    const targetTorsoYaw =
      this.isSwimming
        ? Math.sin(this.swimPhase) * 0.14
        :       this.isSliding
          ? -0.26
          : horizSpeed > 0.45 && this.isGrounded
              ? Math.sin(this.headBobPhase) * (this.isSprinting ? 0.14 : 0.065) * moveFactor
              : brakeCurve * 0.12 * this.stopBrakeSide;
    this.thirdPersonRig.torso.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.torso.rotation.x,
      targetTorsoPitch,
      18,
      delta
    );
    this.thirdPersonRig.torso.rotation.y = THREE.MathUtils.damp(
      this.thirdPersonRig.torso.rotation.y,
      targetTorsoYaw,
      16,
      delta
    );
    // Inclinação de corpo Q/E: o tronco desloca e gira lateralmente como numa esquina real
    this.thirdPersonRig.torso.rotation.z = THREE.MathUtils.damp(
      this.thirdPersonRig.torso.rotation.z,
            (this.isSliding ? 0.14 : this.turnBank) + this.currentLean * 0.18,
      14,
      delta
    );
    this.thirdPersonRig.torso.position.y = THREE.MathUtils.damp(
      this.thirdPersonRig.torso.position.y,
      targetTorsoY,
      18,
      delta
    );
    this.thirdPersonRig.torso.position.x = THREE.MathUtils.damp(
      this.thirdPersonRig.torso.position.x,
      this.currentLean * 0.035,
      16,
      delta
    );

    // Cabeça compensa tronco inclinado e estabiliza o olhar à frente
    this.thirdPersonRig.head.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.head.rotation.x,
      this.isSwimming
        ? THREE.MathUtils.clamp(-this.pitch - 0.68, -1.0, 0.35)
        : THREE.MathUtils.clamp(
            -this.pitch + (this.isSliding ? 0.72 : -targetTorsoPitch * 0.55),
            -0.6,
            1.05
          ),
      18,
      delta
    );
    this.thirdPersonRig.head.rotation.y = THREE.MathUtils.damp(
      this.thirdPersonRig.head.rotation.y,
      this.isSliding ? 0.24 : -targetTorsoYaw * 0.6 - this.currentLean * 0.08,
      18,
      delta
    );
    this.thirdPersonRig.head.rotation.z = THREE.MathUtils.damp(
      this.thirdPersonRig.head.rotation.z,
      this.currentLean * 0.1,
      16,
      delta
    );

    // === Braços e Empunhadura Realista (arma sempre firme na mão direita + mão esquerda no guarda-mão) ===
    const kick = this.viewmodelRecoilPitch * 1.35;
    let reloadLeftX = 0;
    let reloadRightX = 0;
    if (this.weapons.isReloading) {
      const rp = THREE.MathUtils.clamp(
        1 - this.weapons.reloadTimer / Math.max(0.1, this.weapons.reloadDuration),
        0,
        1
      );
      reloadRightX = -0.1 - Math.sin(rp * Math.PI) * 0.1;
      reloadLeftX = rp < 0.52 ? 0.3 + Math.sin(rp * Math.PI * 2) * 0.06 : -0.62 + (rp - 0.52) * 1.1;
    }

    // Pose de braço direito:
    // - Arma nivelada para frente quando rightArm.rx + rightForearm.rx + torso.rx ≈ -1.00
    // - Corrida TLOU2 (low-ready): fuzil cruzado junto ao peito com balanço natural
    // - Parada TLOU2: leve inércia da arma descendo e voltando à guarda pronta
    const isLowReadySprint = this.isSprinting && !this.isAds && !this.isSliding && !this.isSwimming;
    const sprintPump = Math.sin(this.headBobPhase) * 0.16 * moveFactor;

    const rArmTarget = this.weapons.isReloading
      ? reloadRightX
      : this.isSwimming
        ? hasPistolOrGunVisible
          ? -0.82 - kick
          : -1.45 + Math.sin(this.swimPhase) * 1.05
        : this.isSliding
          ? 0.42 - kick
          : isProne
            ? -1.22 - kick
            : isMelee
              ? -0.85
            : this.isAds
              ? -0.34 - targetTorsoPitch * 0.7 - kick
              : isLowReadySprint
                ? isOneHanded
                  ? -0.12 + sprintPump * 1.8
                  : -0.22 + sprintPump
                : -0.28 - targetTorsoPitch * 0.55 + brakeCurve * 0.14 - kick + idleBreath * 0.018;

    const lArmTarget = this.weapons.isReloading
      ? reloadLeftX
      : this.isSwimming
        ? -1.45 - Math.sin(this.swimPhase) * 1.05
        : this.isSliding
          ? 1.62
          : isProne
            ? -1.16 - kick
            : isOneHanded
            ? isLowReadySprint
              ? -0.16 - sprintPump * 1.8
              : 0.08 - Math.sin(this.headBobPhase) * 0.28 * moveFactor + brakeCurve * 0.18
            : isLauncherWpn
              ? -0.96 - kick
              : this.isAds
                ? -0.44 - targetTorsoPitch * 0.7 - kick
                : isLowReadySprint
                  ? -0.38 - sprintPump * 0.7
                  : -0.38 - targetTorsoPitch * 0.55 + brakeCurve * 0.14 - kick + idleBreath * 0.015;

    const rArmY = this.isSliding
      ? 0.22
      : isLowReadySprint && !isOneHanded
        ? -0.34
        : this.isAds && !isOneHanded
          ? -0.12
          : -0.08;
    const lArmY = this.isSliding
      ? 0
              : isOneHanded
          ? 0.06
          : isLauncherWpn
            ? 0.15
            : isLowReadySprint
              ? 0.52
              : 0.44;
    const lArmZ = this.isSwimming
      ? 0.38
      : this.isSliding
        ? -0.32
        : isOneHanded
          ? 0.08
          : isLauncherWpn
            ? 0.17
            : 0.16;
    const rArmZ = this.isSwimming
      ? -0.38
      : this.isSliding
        ? -0.10
        : isLowReadySprint && !isOneHanded
          ? -0.14
          : -0.06;

    this.thirdPersonRig.rightArm.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.rightArm.rotation.x,
      rArmTarget,
      18,
      delta
    );
    this.thirdPersonRig.rightArm.rotation.y = THREE.MathUtils.damp(
      this.thirdPersonRig.rightArm.rotation.y,
      rArmY,
      18,
      delta
    );
    this.thirdPersonRig.leftArm.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.leftArm.rotation.x,
      lArmTarget,
      18,
      delta
    );
    this.thirdPersonRig.leftArm.rotation.y = THREE.MathUtils.damp(
      this.thirdPersonRig.leftArm.rotation.y,
      lArmY,
      18,
      delta
    );
    this.thirdPersonRig.leftArm.rotation.z = THREE.MathUtils.damp(
      this.thirdPersonRig.leftArm.rotation.z,
      lArmZ,
      16,
      delta
    );
    this.thirdPersonRig.rightArm.rotation.z = THREE.MathUtils.damp(
      this.thirdPersonRig.rightArm.rotation.z,
      rArmZ,
      16,
      delta
    );

    const lForearmTarget = this.isSwimming
      ? -0.35
      : this.isSliding
        ? 0.24
        : isProne
          ? -0.22
          : isOneHanded
          ? isLowReadySprint
            ? -0.78
            : -0.32
          : isLauncherWpn
            ? -0.30
          : this.isAds
            ? -0.72
            : isLowReadySprint
              ? -0.68
              : -0.66;
    const rForearmTarget = this.isSwimming
      ? -0.45
      : this.isSliding
        ? -0.64
        : isProne
          ? -0.18
          : slashArc > 0
          ? -0.30
          : this.isAds
            ? -0.66
            : isLowReadySprint && !isOneHanded
              ? -0.48
              : -0.70;

    this.thirdPersonRig.leftForearm.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.leftForearm.rotation.x,
      lForearmTarget,
      18,
      delta
    );
    this.thirdPersonRig.rightForearm.rotation.x = THREE.MathUtils.damp(
      this.thirdPersonRig.rightForearm.rotation.x,
      rForearmTarget,
      18,
      delta
    );

    // Facada em 3ª pessoa: braços permanecem presos ao ombro (sem deslocamento
    // de posição). Apenas a rotação do ombro (pitch) anima o corte, evitando
    // que os braços flutuem ou se separem do corpo.
    this.thirdPersonRig.rightArm.position.x = THREE.MathUtils.damp(
      this.thirdPersonRig.rightArm.position.x,
      0,
      20,
      delta
    );
    this.thirdPersonRig.rightArm.position.y = THREE.MathUtils.damp(
      this.thirdPersonRig.rightArm.position.y,
      0,
      20,
      delta
    );
    this.thirdPersonRig.rightArm.position.z = THREE.MathUtils.damp(
      this.thirdPersonRig.rightArm.position.z,
      0,
      20,
      delta
    );
    this.thirdPersonRig.leftArm.position.x = THREE.MathUtils.damp(
      this.thirdPersonRig.leftArm.position.x,
      0,
      20,
      delta
    );
    this.thirdPersonRig.leftArm.position.y = THREE.MathUtils.damp(
      this.thirdPersonRig.leftArm.position.y,
      0,
      20,
      delta
    );
    this.thirdPersonRig.leftArm.position.z = THREE.MathUtils.damp(
      this.thirdPersonRig.leftArm.position.z,
      0,
      20,
      delta
    );
  }

  private updateViewmodel(
    delta: number,
    activeWpn: PlayerInventory['weapons'][0],
    isMoving: boolean,
    speedRatio: number,
    optic: OpticSpec
  ): void {
    // Esconde viewmodel durante zoom em lunetas 3x/4x/6x/8x ou quando na água sem pistola
    if (!activeWpn || (optic.fullScopeOverlay && this.adsProgress > 0.36)) {
      this.viewmodelGroup.visible = false;
      return;
    }
    this.viewmodelGroup.visible = true;

    const key = `${activeWpn.defId}_${activeWpn.attachments.join(',')}_${this.selectedCamo.color}`;
    const mountActiveWeapon = () => {
      for (let i = this.viewmodelWeaponHolder.children.length - 1; i >= 0; i--) {
        const ch = this.viewmodelWeaponHolder.children[i];
        if (ch !== this.muzzleFlashMesh && ch !== this.fpArms.group) {
          this.viewmodelWeaponHolder.remove(ch);
        }
      }
      const mesh = createWeaponMesh(activeWpn.defId, activeWpn.attachments, this.selectedCamo);
      this.activeWeaponMesh = mesh;
      this.viewmodelWeaponHolder.add(mesh);

      const def = WEAPONS[activeWpn.defId];
      if (def) {
        this.muzzleFlashMesh.position.set(0, 0.02, -def.bodyLength * 0.28 - def.barrelLength - 0.06);
      }
    };
    if (key === this.activeRenderedWeaponKey) {
      // Voltou para a arma que ainda está na mão durante uma troca: cancela a troca.
      if (this.pendingWeaponKey) {
        this.pendingWeaponKey = null;
        this.weaponEquipTimer = Math.min(
          this.weaponEquipTimer,
          MOVEMENT_CONFIG.weaponEquipDuration * 0.5
        );
      }
    } else if (key !== this.pendingWeaponKey) {
      if (!this.activeRenderedWeaponKey || !this.activeWeaponMesh) {
        // Primeira arma da partida: só sobe da posição abaixada.
        this.activeRenderedWeaponKey = key;
        this.pendingWeaponKey = null;
        this.triggerWeaponEquip();
        mountActiveWeapon();
      } else {
        // Troca em 2 fases: abaixa a arma antiga, troca a malha no ponto mais
        // baixo e sobe a arma nova (antes a malha trocava instantaneamente no topo).
        this.pendingWeaponKey = key;
        this.triggerWeaponEquip();
      }
    }

    // Weapon Sway mínimo no hipfire e zerado instantaneamente ao clicar ADS
    const swayMult = this.isAds ? 0 : Math.max(0, 1 - this.adsProgress * 1.5);
    const targetSwayX = THREE.MathUtils.clamp(
      -this.lookDeltaX * MOVEMENT_CONFIG.swayAmount * 0.03 * swayMult,
      -MOVEMENT_CONFIG.swayMax,
      MOVEMENT_CONFIG.swayMax
    );
    const targetSwayY = THREE.MathUtils.clamp(
      this.lookDeltaY * MOVEMENT_CONFIG.swayAmount * 0.035 * swayMult,
      -MOVEMENT_CONFIG.swayMax,
      MOVEMENT_CONFIG.swayMax
    );
    this.swayOffsetX = THREE.MathUtils.damp(
      this.swayOffsetX,
      targetSwayX,
      MOVEMENT_CONFIG.swaySmoothing,
      delta
    );
    this.swayOffsetY = THREE.MathUtils.damp(
      this.swayOffsetY,
      targetSwayY,
      MOVEMENT_CONFIG.swaySmoothing,
      delta
    );

    // Recuo visual da arma com retorno rápido
    this.viewmodelRecoilZ = THREE.MathUtils.damp(this.viewmodelRecoilZ, 0, 20, delta);
    this.viewmodelRecoilPitch = THREE.MathUtils.damp(this.viewmodelRecoilPitch, 0, 20, delta);
    this.viewmodelRecoilYaw = THREE.MathUtils.damp(this.viewmodelRecoilYaw, 0, 20, delta);

    // Equipar/trocar arma: desce (fase 1), troca a malha no ponto mais baixo e
    // sobe com varredura lateral e leve overshoot (fase 2).
    let equipDrop = 0;
    let equipRoll = 0;
    let equipSide = 0;
    if (this.weaponEquipTimer > 0) {
      this.weaponEquipTimer = Math.max(0, this.weaponEquipTimer - delta);
      const eqDur = Math.max(0.05, MOVEMENT_CONFIG.weaponEquipDuration);
      const eqT = this.weaponEquipTimer / eqDur;
      let lowering = this.pendingWeaponKey !== null;
      if (lowering && eqT <= 0.5) {
        this.activeRenderedWeaponKey = key;
        this.pendingWeaponKey = null;
        mountActiveWeapon();
        lowering = false;
      }
      let k: number;
      if (lowering) {
        const p = THREE.MathUtils.clamp((1 - eqT) / 0.5, 0, 1);
        k = p * p;
      } else {
        const r = THREE.MathUtils.clamp(eqT / 0.5, 0, 1);
        k = r * r * (3 - 2 * r);
      }
      const settle = Math.sin((1 - eqT) * Math.PI);
      equipDrop = k * 0.3 - settle * 0.008;
      equipRoll = k * 0.5 - settle * 0.03;
      equipSide = k * 0.1;
    }

    // Interpola perfeitamente entre Hipfire e Centro Ótico exato da arma 3D (y = 0 na tela)
    const activeDef = WEAPONS[activeWpn.defId];
    const isMelee = activeDef?.category === 'melee';
    const isLauncher = activeDef?.category === 'launcher';
    const isLmg = activeDef?.category === 'lmg' || isLauncher;
    const bodyHalfH = isLmg ? 0.065 : 0.0475;
    const launcherSightY = this.activeWeaponMesh?.userData.ironSightY;
    const exactSightY =
      optic.kind === 'iron' && typeof launcherSightY === 'number'
        ? launcherSightY
        : optic.kind === 'iron'
          ? bodyHalfH + 0.024
          : optic.kind === 'reddot'
          ? bodyHalfH + 0.039
          : optic.kind === '2x'
            ? bodyHalfH + 0.040
            : optic.kind === '3x' || optic.kind === '4x'
              ? bodyHalfH + 0.044
              : bodyHalfH + 0.046;
    const hipX = isMelee ? 0.20 : isLauncher ? 0.22 : 0.24;
    const hipY = isMelee ? -0.19 : isLauncher ? -0.26 : -0.22;
    // Lançador é comprido (culatra atrás do ombro): recua mais para o tubo não
    // entrar na câmera nem invadir a tela em ADS.
    const hipZ = isMelee ? -0.38 : isLauncher ? -0.66 : -0.44;
    const adsX = 0.0;
    const adsY = -exactSightY;
    const adsZ = isLauncher ? -0.6 : -0.32;

    // Blends de pose: a arma entra e sai de cada postura sem cortes
    const vmNotAds = 1 - this.adsProgress;
    this.vmSprintBlend = THREE.MathUtils.damp(
      this.vmSprintBlend,
      this.isSprinting && !this.isSliding && !this.isAds ? 1 : 0,
      this.isSprinting ? 9 : 11,
      delta
    );
    this.vmSlideBlend = THREE.MathUtils.damp(this.vmSlideBlend, this.isSliding && !this.isDiving ? 1 : 0, 16, delta);
    this.vmDiveBlend = THREE.MathUtils.damp(this.vmDiveBlend, this.isDiving ? 1 : 0, 16, delta);
    this.vmAirBlend = THREE.MathUtils.damp(
      this.vmAirBlend,
      !this.isGrounded && !this.isDiving && !this.isSliding && !this.isGrappling ? 1 : 0,
      10,
      delta
    );
    this.vmCrouchBlend = THREE.MathUtils.damp(
      this.vmCrouchBlend,
      this.stance === 'crouch' && !this.isSliding ? 1 : 0,
      12,
      delta
    );
    this.vmHealBlend = THREE.MathUtils.damp(this.vmHealBlend, this.isHealing ? 1 : 0, 12, delta);

    this.tmpTargetPos.set(
      THREE.MathUtils.lerp(hipX, adsX, isMelee ? 0 : this.adsProgress),
      THREE.MathUtils.lerp(hipY, adsY, isMelee ? 0 : this.adsProgress),
      THREE.MathUtils.lerp(hipZ, adsZ, isMelee ? 0 : this.adsProgress)
    );

    // Micro respiração idle (praticamente zero em ADS para não desalinhar o retículo)
    const idleScale = THREE.MathUtils.lerp(0.0028, 0.00015, this.adsProgress);
    this.tmpTargetPos.x += this.swayOffsetX + equipSide + Math.cos(this.breathPhase * 0.5) * idleScale * 0.6;
    // Pouso vindo de um pulo: em ADS o viewmodel não afunda para não desalinhar a mira.
    const landingDipScale = Math.max(0, 1 - this.adsProgress);
    this.tmpTargetPos.y +=
      this.swayOffsetY +
      Math.sin(this.breathPhase) * idleScale -
      equipDrop * (this.adsProgress > 0.25 ? 0.35 : 1) -
      this.landingDip * 0.16 * landingDipScale;
    this.tmpTargetPos.z += this.viewmodelRecoilZ;

    let targetRotX = this.viewmodelRecoilPitch - equipDrop * 0.7;
    let targetRotY = -this.swayOffsetX * 1.4 + this.viewmodelRecoilYaw + equipRoll * 0.35;
    let targetRotZ = -this.currentLean * 0.14 + equipRoll;

    // === FACADA TÁTICA EM 3 FASES: puxada (windup), corte diagonal explosivo e recolhimento ===
    // Alterna o lado a cada golpe e gera rastro luminoso no arco do corte.
    let meleeOffX = 0;
    let meleeOffY = 0;
    let meleeOffZ = 0;
    let meleeRotX = 0;
    let meleeRotY = 0;
    let meleeRotZ = 0;
    if (isMelee && this.meleeSwingTimer > 0) {
      const sp = THREE.MathUtils.clamp(1 - this.meleeSwingTimer / this.meleeSwingDuration, 0, 1);
      const side = this.meleeSwingSide;
      const windup =
        THREE.MathUtils.smoothstep(sp, 0.02, 0.26) * (1 - THREE.MathUtils.smoothstep(sp, 0.26, 0.46));
      const strike =
        THREE.MathUtils.smoothstep(sp, 0.22, 0.48) * (1 - THREE.MathUtils.smoothstep(sp, 0.62, 0.96));
      const follow =
        THREE.MathUtils.smoothstep(sp, 0.52, 0.78) * (1 - THREE.MathUtils.smoothstep(sp, 0.86, 1));
      meleeOffX = 0;
      meleeOffY = windup * 0.02 - strike * 0.02;
      meleeOffZ = windup * 0.04 - strike * 0.08;
      meleeRotX = windup * 0.10 - strike * 0.25 + follow * 0.04;
      meleeRotY = 0;
      meleeRotZ = 0;
    }

    // Animação multifásica de Recarga (4 estágios: destrava, solta carregador, encaixe com tranco, puxa ferrolho)
    let reloadArmX = 0;
    let reloadArmY = 0;
    let reloadArmZ = 0;
    let reloadArmPitch = 0;
    let reloadArmRoll = 0;
    let reloadArmYaw = 0;
    let rHandPitch = this.viewmodelRecoilPitch * 0.75;
    let rHandRoll = 0;
    let magDropY = 0;
    let magTiltX = -0.14;
    let boltRackZ = this.boltKickTimer > 0 ? (this.boltKickTimer / 0.09) * 0.052 : 0;

    if (this.weapons.isReloading) {
      const p = THREE.MathUtils.clamp(
        1 - this.weapons.reloadTimer / Math.max(0.1, this.weapons.reloadDuration),
        0,
        1
      );
      if (p < 0.16) {
        // 1) DESTRAVA: arma gira para dentro, punho cede e a mão esquerda larga o guarda-mão
        const k = p / 0.16;
        const e = k * k * (3 - 2 * k);
        this.magLockImpulseDone = false;
        magDropY = -e * 0.02;
        reloadArmX = 0.015 * e;
        reloadArmY = -0.1 * e;
        reloadArmZ = 0.045 * e;
        reloadArmPitch = -0.42 * e;
        reloadArmRoll = 0.16 * e;
        reloadArmYaw = -0.1 * e;
        targetRotX += 0.2 * e;
        targetRotY -= 0.26 * e;
        targetRotZ += 0.46 * e;
        rHandRoll = 0.3 * e;
        rHandPitch += 0.05 * e;
      } else if (p < 0.4) {
        // 2) CARREGADOR SOLTO: cai do poço com inércia enquanto a mão puxa para fora/baixo
        const k = (p - 0.16) / 0.24;
        const e = 1 - Math.pow(1 - k, 2);
        magDropY = -0.02 - e * 0.34;
        magTiltX = -0.14 - e * 0.5;
        reloadArmX = 0.015 + e * 0.055;
        reloadArmY = -0.1 - e * 0.2;
        reloadArmZ = 0.045 + e * 0.075;
        reloadArmPitch = -0.42 - e * 0.3;
        reloadArmRoll = 0.16 + e * 0.12;
        reloadArmYaw = -0.1 - e * 0.08;
        targetRotX += 0.2 + e * 0.06;
        targetRotY -= 0.26 + e * 0.05;
        targetRotZ += 0.46 + e * 0.05;
        rHandRoll = 0.3;
        rHandPitch = 0.05;
        this.tmpTargetPos.y -= e * 0.012;
      } else if (p < 0.64) {
        // 3) ENCAIXE: carregador sobe rápido, dá tranco no poço e a arma absorve o impacto
        const k = (p - 0.4) / 0.24;
        const lift = 1 - Math.pow(1 - k, 3);
        magDropY = -0.36 * (1 - lift);
        magTiltX = -0.64 + 0.5 * lift;
        reloadArmX = 0.07 * (1 - k * 0.8);
        reloadArmY = -0.3 + 0.24 * lift;
        reloadArmZ = 0.12 * (1 - k * 0.65);
        reloadArmPitch = -0.72 + 0.55 * lift;
        reloadArmRoll = 0.28 * (1 - k);
        reloadArmYaw = -0.18 + 0.12 * lift;
        const magSnap = k > 0.86 ? Math.sin(((k - 0.86) / 0.14) * Math.PI) : 0;
        this.tmpTargetPos.y += magSnap * 0.03;
        targetRotX += 0.26 + magSnap * 0.1;
        targetRotY -= 0.31 * (1 - k * 0.5);
        targetRotZ += 0.51 - k * 0.12 + magSnap * 0.08;
        rHandRoll = 0.3 * (1 - k * 0.6);
        if (k > 0.9 && !this.magLockImpulseDone) {
          this.magLockImpulseDone = true;
          this.addCameraShake(0.045);
        }
      } else if (p < 0.84) {
        // 4) FERROLHO: mão esquerda puxa a alavanca para trás e solta com estalo
        const k = (p - 0.64) / 0.2;
        const rack = Math.sin(k * Math.PI);
        boltRackZ = Math.max(boltRackZ, rack * 0.095);
        reloadArmX = -0.02 + rack * 0.05;
        reloadArmY = -0.06 + rack * 0.09;
        reloadArmZ = 0.05 + rack * 0.11;
        reloadArmPitch = -0.17 + rack * 0.38;
        reloadArmRoll = 0.1 * (1 - rack);
        reloadArmYaw = -0.06 - rack * 0.16;
        this.tmpTargetPos.z += rack * 0.03;
        this.tmpTargetPos.y += rack * 0.012;
        targetRotX += -0.1 * rack;
        targetRotY -= 0.12 * rack;
        targetRotZ += 0.1 + rack * 0.06;
        rHandPitch = rack * 0.1;
        rHandRoll = 0.06 * rack;
      } else {
        // 5) REASSENTA: volta à guarda pronta com leve overshoot e respiração curta
        const k = (p - 0.84) / 0.16;
        const back = Math.sin(k * Math.PI * 0.5);
        reloadArmX = 0.03 * (1 - back);
        reloadArmY = 0.03 * (1 - back);
        reloadArmZ = 0.16 * (1 - back);
        reloadArmPitch = 0.21 * (1 - back);
        targetRotX += 0.06 * Math.sin(k * Math.PI);
        targetRotZ += 0.1 * Math.sin(k * Math.PI);
        rHandPitch = 0;
        rHandRoll = 0;
      }
      this.tmpTargetPos.y -= 0.05;
      this.tmpTargetPos.z -= 0.015;
    } else {
      this.magLockImpulseDone = false;
      if (this.vmDiveBlend > 0.002) {
        const db = this.vmDiveBlend * vmNotAds;
        targetRotX = THREE.MathUtils.lerp(targetRotX, -0.14, db);
        targetRotY = THREE.MathUtils.lerp(targetRotY, 0.22, db);
        targetRotZ = THREE.MathUtils.lerp(targetRotZ, -this.diveRoll * 2.2, db);
        this.tmpTargetPos.y -= 0.035 * db;
        this.tmpTargetPos.z += 0.04 * db;
      }
      if (this.vmSlideBlend > 0.002) {
        // Slide estilo Warzone: corpo baixo quase deitado, arma em Tac-Stance na direita e mão esquerda apoiando no chão!
        const slideP = THREE.MathUtils.clamp(
          1 - this.slideTimer / MOVEMENT_CONFIG.slideDuration,
          0,
          1
        );
        const slideCurve = Math.sin(Math.min(1, slideP * 1.18) * Math.PI * 0.92);
        const hipSlideBlend = slideCurve * this.vmSlideBlend * vmNotAds;
        const entryPunch = Math.sin(Math.min(1, slideP * 3.1) * Math.PI) * 0.042;
        // Contato com o solo: tremor cresce no fim do embalo e a arma recolhe no levantar
        const groundChatter = Math.sin(slideP * 52) * (0.0022 + slideP * 0.0034) * (1 - slideP * 0.25);
        const riseBack = THREE.MathUtils.smoothstep(slideP, 0.82, 1) * 0.09;
        this.tmpTargetPos.x += (-0.068 - entryPunch * 0.3) * hipSlideBlend;
        this.tmpTargetPos.y += (-0.056 - entryPunch * 0.5 + groundChatter + riseBack) * hipSlideBlend;
        this.tmpTargetPos.z += (0.052 - entryPunch * 1.15 + riseBack * 0.5) * hipSlideBlend;
        targetRotX = THREE.MathUtils.lerp(targetRotX, -0.14 - entryPunch * 1.7 + groundChatter * 2.6, hipSlideBlend);
        targetRotY = THREE.MathUtils.lerp(targetRotY, 0.30, hipSlideBlend);
        targetRotZ = THREE.MathUtils.lerp(targetRotZ, 0.74 + entryPunch * 1.25, hipSlideBlend);
        // Mão esquerda desce para apoiar no solo enquanto a arma permanece inclinada na mão direita
        reloadArmX = -0.16 * hipSlideBlend;
        reloadArmY = -0.22 * hipSlideBlend;
        reloadArmZ = 0.08 * hipSlideBlend;
        reloadArmPitch = -0.82 * hipSlideBlend + riseBack * 4.6 * this.vmSlideBlend;
        rHandRoll = 0.25 * hipSlideBlend + riseBack * 2.4 * this.vmSlideBlend;
        rHandPitch = -0.07 * hipSlideBlend;
      }
      if (this.vmSprintBlend > 0.002) {
        // Corrida tática com arma cruzada no peito e balanço em Figura-8
        const sB = this.vmSprintBlend * vmNotAds;
        const sSin = Math.sin(this.headBobPhase * 0.5);
        const sCos = Math.cos(this.headBobPhase * 0.5);
        this.tmpTargetPos.x += (-0.055 + sSin * 0.042) * sB;
        this.tmpTargetPos.y += (-0.042 - Math.abs(sCos) * 0.028) * sB;
        this.tmpTargetPos.z += Math.sin(this.headBobPhase) * 0.015 * sB;
        targetRotX = THREE.MathUtils.lerp(targetRotX, -0.31 + Math.sin(this.headBobPhase) * 0.045, sB);
        targetRotY = THREE.MathUtils.lerp(targetRotY, 0.60 + sSin * 0.06, sB);
        targetRotZ = THREE.MathUtils.lerp(targetRotZ, -0.22 + sSin * 0.075, sB);
      }
    }

    // Em ADS a arma precisa ficar exatamente alinhada à mira: posturas (pular, agachar,
    // deitar, curar, inclinar) não podem deslocar o viewmodel enquanto a mira está ativa.
    const notAds = 1 - this.adsProgress;

    // Deitado: arma apoiada nos cotovelos, inclinada sobre o ombro (blend suave de postura)
    const proneB = this.proneBlend * notAds;
    if (proneB > 0.001) {
      this.tmpTargetPos.x += 0.035 * proneB;
      this.tmpTargetPos.y += 0.045 * proneB;
      this.tmpTargetPos.z += 0.05 * proneB;
      targetRotX += -0.05 * proneB;
      targetRotY += 0.12 * proneB;
      targetRotZ += 0.62 * proneB;
      reloadArmX -= 0.12 * proneB;
      reloadArmY -= 0.18 * proneB;
      reloadArmZ += 0.06 * proneB;
      reloadArmPitch -= 0.72 * proneB;
      reloadArmRoll += 0.22 * proneB;
      rHandRoll += 0.22 * proneB;
      rHandPitch -= 0.05 * proneB;
    }

    // No ar (pulo/queda): a arma sobe um pouco e o cano acompanha a vertical (bloqueado em ADS)
    if (this.vmAirBlend > 0.002) {
      const airT = THREE.MathUtils.clamp(this.velocity.y / 7, -1, 1);
      const airK = this.vmAirBlend * notAds;
      this.tmpTargetPos.y += (0.018 + airT * 0.014) * airK;
      this.tmpTargetPos.z += 0.012 * airK;
      targetRotX += (-0.05 + airT * 0.1) * airK;
      targetRotZ += airT * 0.032 * airK;
      reloadArmPitch -= 0.2 * airK;
      reloadArmY -= 0.03 * airK;
    }

    // Agachado: arma baixa e compacta junto ao corpo (bloqueado em ADS)
    if (this.vmCrouchBlend > 0.002) {
      const cb = this.vmCrouchBlend * notAds;
      this.tmpTargetPos.y -= 0.010 * cb;
      this.tmpTargetPos.z += 0.008 * cb;
      targetRotX += -0.018 * cb;
      targetRotZ += 0.03 * cb;
    }

    // Curando/aplicando placa: arma abre para o lado e a mão esquerda traz o item
    // para a frente com movimento de aplicação/aperto (bloqueado em ADS).
    if (this.vmHealBlend > 0.002) {
      const healT = this.isHealing
        ? THREE.MathUtils.clamp(1 - this.healingTimer / Math.max(0.1, this.healingDuration), 0, 1)
        : 0;
      // Entra rápido e sai suave no fim da cura.
      const wrap =
        Math.sin(Math.min(1, healT / 0.14) * Math.PI * 0.5) *
        (1 - THREE.MathUtils.smoothstep(healT, 0.86, 1));
      const pulse = Math.sin(healT * Math.PI * 9) * 0.012;
      const hb = this.vmHealBlend * notAds * Math.max(0.3, wrap);
      this.tmpTargetPos.x += 0.1 * hb;
      this.tmpTargetPos.y += (-0.11 + pulse) * hb;
      this.tmpTargetPos.z += 0.05 * hb;
      targetRotZ += 0.42 * hb;
      targetRotY += 0.24 * hb;
      reloadArmX += 0.06 * hb;
      reloadArmY += 0.05 * hb;
      reloadArmZ += 0.13 * hb;
      reloadArmPitch += -0.95 * hb + Math.sin(healT * Math.PI * 12) * 0.08 * hb;
      reloadArmRoll += 0.32 * hb;
    }
    if (this.healItemMesh) {
      this.healItemMesh.visible = this.isHealing && this.vmHealBlend > 0.1 && !this.inVehicleId;
    }

    if (isMoving && !this.isSliding && !this.isSprinting && !this.isAds) {
      const bobScale = Math.max(0, 1 - this.adsProgress * 1.5);
      this.tmpTargetPos.x += Math.cos(this.headBobPhase * 0.5) * MOVEMENT_CONFIG.walkWeaponBobAmp * speedRatio * bobScale;
      this.tmpTargetPos.y += Math.sin(this.headBobPhase) * MOVEMENT_CONFIG.walkWeaponBobAmp * 0.85 * speedRatio * bobScale;
    }

    // Inclinação Q/E: a arma acompanha o corpo e a mira (o cano inclina junto; bloqueado em ADS)
    this.tmpTargetPos.x += this.currentLean * 0.075 * notAds;
    this.tmpTargetPos.y -= Math.abs(this.currentLean) * 0.02 * notAds;
    targetRotZ += this.currentLean * 0.06 * notAds;
    targetRotY += this.currentLean * 0.03 * notAds;

    // Aplica a facada por cima da postura (assim ela nunca é sobrescrita por slide/corrida)
    this.tmpTargetPos.x += meleeOffX;
    this.tmpTargetPos.y += meleeOffY;
    this.tmpTargetPos.z += meleeOffZ;
    targetRotX += meleeRotX;
    targetRotY += meleeRotY;
    targetRotZ += meleeRotZ;

    const holderPosRate = this.isAds || this.adsProgress > 0.08 ? 78 : 34;
    const holderRotRate = this.isAds || this.adsProgress > 0.08 ? 65 : 28;
    this.viewmodelWeaponHolder.position.x = THREE.MathUtils.damp(
      this.viewmodelWeaponHolder.position.x,
      this.tmpTargetPos.x,
      holderPosRate,
      delta
    );
    this.viewmodelWeaponHolder.position.y = THREE.MathUtils.damp(
      this.viewmodelWeaponHolder.position.y,
      this.tmpTargetPos.y,
      holderPosRate,
      delta
    );
    this.viewmodelWeaponHolder.position.z = THREE.MathUtils.damp(
      this.viewmodelWeaponHolder.position.z,
      this.tmpTargetPos.z,
      holderPosRate,
      delta
    );
    this.viewmodelWeaponHolder.rotation.x = THREE.MathUtils.damp(
      this.viewmodelWeaponHolder.rotation.x,
      targetRotX,
      holderRotRate,
      delta
    );
    this.viewmodelWeaponHolder.rotation.y = THREE.MathUtils.damp(
      this.viewmodelWeaponHolder.rotation.y,
      targetRotY,
      holderRotRate,
      delta
    );
    this.viewmodelWeaponHolder.rotation.z = THREE.MathUtils.damp(
      this.viewmodelWeaponHolder.rotation.z,
      targetRotZ,
      holderRotRate,
      delta
    );

    // Facada anima apenas a faca, nunca os braços (evita braços saírem da tela).
    if (this.activeWeaponMesh) {
      const knifeRate = 26;
      this.activeWeaponMesh.position.x = THREE.MathUtils.damp(
        this.activeWeaponMesh.position.x,
        meleeOffX,
        knifeRate,
        delta
      );
      this.activeWeaponMesh.position.y = THREE.MathUtils.damp(
        this.activeWeaponMesh.position.y,
        meleeOffY,
        knifeRate,
        delta
      );
      this.activeWeaponMesh.position.z = THREE.MathUtils.damp(
        this.activeWeaponMesh.position.z,
        meleeOffZ,
        knifeRate,
        delta
      );
      this.activeWeaponMesh.rotation.x = THREE.MathUtils.damp(
        this.activeWeaponMesh.rotation.x,
        meleeRotX,
        knifeRate,
        delta
      );
      this.activeWeaponMesh.rotation.y = THREE.MathUtils.damp(
        this.activeWeaponMesh.rotation.y,
        meleeRotY,
        knifeRate,
        delta
      );
      this.activeWeaponMesh.rotation.z = THREE.MathUtils.damp(
        this.activeWeaponMesh.rotation.z,
        meleeRotZ,
        knifeRate,
        delta
      );
    }

    // Anima carregador e ferrolho diretamente na malha da arma
    if (this.activeWeaponMesh) {
      const magMesh = this.activeWeaponMesh.userData.magMesh as THREE.Object3D | undefined;
      const magBaseY = (this.activeWeaponMesh.userData.magBaseY as number | undefined) ?? -0.09;
      const magBaseRotX = (this.activeWeaponMesh.userData.magBaseRotX as number | undefined) ?? -0.14;
      if (magMesh) {
        magMesh.position.y = magBaseY + magDropY;
        magMesh.rotation.x = magBaseRotX + (magTiltX + 0.14);
      }
      const boltMesh = this.activeWeaponMesh.userData.boltMesh as THREE.Object3D | undefined;
      const boltBaseZ = (this.activeWeaponMesh.userData.boltBaseZ as number | undefined) ?? -0.018;
      if (boltMesh) {
        boltMesh.position.z = boltBaseZ + boltRackZ;
      }
    }

    // Empunhadura: mãos presas aos punhos reais de cada arma.
    // Lançadores: a luva fica no apoio dianteiro/traseiro do modelo e o antebraço
    // desce inclinado para fora da tela (sem cotovelo "flutuando" no ar).
    // Lança-míssil: apoio dianteiro em z=-0.32 e punho traseiro em z=0.28.
    // Lança-granada: apoio sob o tambor em z=-0.20 e punho em z=0.06.
    const isRocketLauncher = activeDef?.id === 'rocket_launcher';
    const isGrenadeLauncher = activeDef?.id === 'grenade_launcher';
    const leftHandBaseX = isMelee ? -0.015 : isLauncher ? -0.01 : -0.07;
    const leftHandBaseY = isMelee
      ? -0.03
      : isGrenadeLauncher
        ? -0.15
        : isRocketLauncher
          ? -0.12
          : -0.09;
    const leftHandBaseZ = isMelee
      ? 0.025
      : isRocketLauncher
        ? -0.31
        : isGrenadeLauncher
          ? -0.2
          : -0.16;
    const rightHandBaseX = isMelee ? 0.008 : isLauncher ? 0.035 : 0.03;
    const rightHandBaseY = isMelee ? -0.02 : isLauncher ? -0.115 : -0.095;
    const rightHandBaseZ = isMelee
      ? 0.02
      : isRocketLauncher
        ? 0.305
        : isGrenadeLauncher
          ? 0.085
          : 0.09;

    // Antebraços dos lançadores: mais longos e apontando para baixo. O cilindro
    // termina bem abaixo da borda inferior da tela, então nunca aparece a tampa
    // do cotovelo solta no ar.
    if (isLauncher) {
      const lf = this.fpArms.leftForearm;
      lf.position.set(-0.035, -0.265, 0.175);
      lf.rotation.set(1.05, -0.3, 0);
      lf.scale.set(1, 1, 1.9);
      const rf = this.fpArms.rightForearm;
      rf.position.set(0.045, -0.265, 0.17);
      rf.rotation.set(1.05, 0.3, 0);
      rf.scale.set(1, 1, 1.9);
      this.fpArmsLauncherPose = true;
    } else if (this.fpArmsLauncherPose) {
      // Volta às proporções normais ao trocar para qualquer outra arma.
      this.fpArmsLauncherPose = false;
      this.fpArms.leftForearm.position.set(-0.07, -0.07, 0.16);
      this.fpArms.leftForearm.rotation.set(0.32, -0.35, 0.15);
      this.fpArms.leftForearm.scale.set(1, 1, 1);
      this.fpArms.rightForearm.position.set(0.08, -0.06, 0.16);
      this.fpArms.rightForearm.rotation.set(0.24, 0.38, -0.1);
      this.fpArms.rightForearm.scale.set(1, 1, 1);
    }
    // Lançadores: mão fica fixa no punho (sem deslocamento de recarga/recuo).
    const leftAnimX = isLauncher ? 0 : reloadArmX;
    const leftAnimY = isLauncher ? 0 : reloadArmY;
    const leftAnimZ = isLauncher ? 0 : reloadArmZ;
    const rightRecoilZ = isLauncher ? 0 : this.viewmodelRecoilZ * 0.72;

    // Mão esquerda e mão direita animadas com fluidez (recarga, corrida e recuo)
    const handRate = isLauncher ? 100 : 18;
    this.fpArms.leftHand.position.x = THREE.MathUtils.damp(
      this.fpArms.leftHand.position.x,
      leftHandBaseX + leftAnimX,
      handRate,
      delta
    );
    this.fpArms.leftHand.position.y = THREE.MathUtils.damp(
      this.fpArms.leftHand.position.y,
      leftHandBaseY + leftAnimY,
      handRate,
      delta
    );
    this.fpArms.leftHand.position.z = THREE.MathUtils.damp(
      this.fpArms.leftHand.position.z,
      leftHandBaseZ + leftAnimZ,
      handRate,
      delta
    );
    this.fpArms.leftHand.rotation.x = THREE.MathUtils.damp(
      this.fpArms.leftHand.rotation.x,
      isLauncher ? 0 : reloadArmPitch,
      handRate,
      delta
    );
    this.fpArms.leftHand.rotation.y = THREE.MathUtils.damp(
      this.fpArms.leftHand.rotation.y,
      isLauncher ? 0 : reloadArmYaw,
      handRate,
      delta
    );
    this.fpArms.leftHand.rotation.z = THREE.MathUtils.damp(
      this.fpArms.leftHand.rotation.z,
      isLauncher ? 0 : reloadArmRoll,
      handRate,
      delta
    );

    this.fpArms.rightHand.position.x = THREE.MathUtils.damp(
      this.fpArms.rightHand.position.x,
      rightHandBaseX,
      handRate,
      delta
    );
    this.fpArms.rightHand.position.y = THREE.MathUtils.damp(
      this.fpArms.rightHand.position.y,
      rightHandBaseY,
      handRate,
      delta
    );
    this.fpArms.rightHand.position.z = THREE.MathUtils.damp(
      this.fpArms.rightHand.position.z,
      rightHandBaseZ + rightRecoilZ,
      handRate,
      delta
    );
    this.fpArms.rightHand.rotation.x = THREE.MathUtils.damp(
      this.fpArms.rightHand.rotation.x,
      isLauncher ? 0 : rHandPitch,
      handRate,
      delta
    );
    this.fpArms.rightHand.rotation.z = THREE.MathUtils.damp(
      this.fpArms.rightHand.rotation.z,
      isLauncher ? 0 : rHandRoll,
      handRate,
      delta
    );
  }
}

