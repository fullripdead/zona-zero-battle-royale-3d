import * as THREE from 'three';
import {
  AMMO_LABELS,
  BOSS_ABILITY_CONFIG,
  CONSUMABLE_LABELS,
  GAS_PHASES,
  GRENADE_LABELS,
  KILL_CASH,
  MAP_HALF,
  POIS,
  SHOP_PRICES,
  getCareerAppearance,
  isTdmMode,
  resolveCamoStyle,
  resolveSkinPalette,
  tdmTeamSize,
  WEAPONS,
} from './constants';
import { MOVEMENT_CONFIG } from './movementConfig';
import { getDeviceProfile } from './deviceProfile';
import { GPUDetectorInfo, getGPUInfo, logGPUInfo } from './graphics/GPUDetector';
import { createGameRenderer } from './graphics/RendererFactory';
import {
  AdaptiveResolutionController,
  BenchmarkResult,
  runStartupBenchmark,
} from './graphics/AdaptiveQualitySystem';
import { setSubtreeVisible } from './graphics/subtreeVisibility';
import { isTouchDeviceDetected } from './mobileHudConfig';

// POIs de música resolvidos uma vez no boot (antes eram 4 buscas em POIS por frame).
const POI_FOREST = POIS.find((p) => p.id === 'forest');
const POI_MOUNTAIN = POIS.find((p) => p.id === 'mountain');
const POI_FIELDS = POIS.find((p) => p.id === 'fields');
const POI_REFINERY = POIS.find((p) => p.id === 'refinery');

function isInsidePoiRadius(
  p: { x: number; z: number; radius: number } | undefined,
  px: number,
  pz: number
): boolean {
  if (!p) return false;
  const dx = px - p.x;
  const dz = pz - p.z;
  return dx * dx + dz * dz <= p.radius * p.radius;
}
import {
  AmmoType,
  AttachmentType,
  BossBuff,
  BotDifficulty,
  ConsumableType,
  GameMode,
  GameSettings,
  GraphicsQuality,
  GrenadeType,
  HudSnapshot,
  KillFeedEntry,
  LanCreatureNetState,
  LootContainer,
  LootItem,
  MapEntityDot,
  MatchPhase,
  PlanePoiLabel,
  Rarity,
  SoundIndicator,
  TeammateHudInfo,
  TimeOfDay,
  VehicleData,
} from './types';
import { AudioSystem, type SpatialLoopState } from './audio/AudioSystem';
import { PostProcessingManager } from './graphics/PostProcessingManager';
import { DebugOverlay } from './graphics/DebugOverlay';
import { DayNightCycle } from './graphics/DayNightCycle';
import { DynamicLightPool } from './graphics/DynamicLightPool';
import {
  AdaptiveQualityGovernor,
  QUALITY_PRESETS,
  qualityIdFromSettings,
  qualitySettingsPatch,
  type QualityId,
} from './graphics/QualityPresets';
import { LanClient, LanMatchStartPayload } from './net/LanClient';
import { buildMapGeometry, MapChunkController, MapWorld } from './world/MapBuilder';
import {
  attachWeaponToOperatorRig,
  createDropPlaneModel,
  createNameplateSprite,
  createOperatorModel,
  createVehicleModel,
  disposeLootAssetCaches,
  OperatorRig,
  resetDownedOperatorAnimator,
  setOperatorLowDetail,
} from './world/PropsAndModels';
import { buildTdmArenas, getTdmArena, TdmArenaDef } from './world/TdmArenas';
import { buildShopMarkers, getShopById, SHOPS, type ShopPoint } from './world/Shops';
import { buildTerrainMesh,
  clearTerrainTextureCache,
  createSkyDome,
  groundHeightAt,
  TIME_OF_DAY_PRESETS,
  WATER_LEVEL,
  type SkyboxPreset,
} from './world/Terrain';
import {
  createNuclearBombModel,
  createNukeBlastEffect,
  NukeBlastController,
} from './world/NukeEffects';
import { BotSystem, type BotAgent } from './systems/BotSystem';
import { FinishingMoveSystem, type FinishingTargetRef } from './systems/FinishingMoveSystem';
import { CreatureSystem, isBossSpecies } from './systems/CreatureSystem';
import { RagdollSystem } from './systems/RagdollSystem';
import { DPAD_BUTTONS, GamepadSystem } from './systems/GamepadSystem';
import { createWeaponInstance, LootSystem, nextUid } from './systems/LootSystem';
import { ParticleSystem } from './systems/ParticleSystem';
import { PlayerController } from './systems/PlayerController';
import { applyMatchProgression, loadCareer, loadSettings, saveSettings } from './systems/ProgressionSystem';
import { RemotePlayerManager } from './systems/RemotePlayerManager';
import { VehicleSystem } from './systems/VehicleSystem';
import { ProjectileHitContext, WeaponSystem } from './systems/WeaponSystem';
import { ZoneSystem } from './systems/ZoneSystem';
import { gameAssets } from './assets/GameAssetPipeline';
import { disposeObject3D } from './assets/disposeUtils';
import { getAdaptiveAnisotropy } from './assets/TextureQuality';

export interface ModalFlags {
  inventoryOpen: boolean;
  mapOpen: boolean;
  paused: boolean;
  shopOpen: boolean;
}

/**
 * Motor principal do jogo Zona Zero (Three.js + Loop de Jogo + Física + Pós-processamento).
 * Mantém detecção automática de software WebGL (SwiftShader/llvmpipe), RoomEnvironment PBR,
 * Skybox dinâmico por horário do dia, shaders de água/vento e snapshots em taxa controlada.
 */
const CINEMA_ASPECT = 16 / 9;
const ULTRAWIDE_ASPECT = 21 / 9;

/**
 * Adapta o FOV vertical a telas ultrawide (21:9).
 * Mantém o enquadramento vertical confortável (evita o efeito "fisheye" nas bordas)
 * sem perder o ganho horizontal característico do ultrawide.
 */
function adaptFovToAspect(baseFov: number, aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= CINEMA_ASPECT) return baseFov;
  const t = THREE.MathUtils.clamp(
    (aspect - CINEMA_ASPECT) / (ULTRAWIDE_ASPECT - CINEMA_ASPECT),
    0,
    1
  );
  return baseFov * (1 - 0.1 * t);
}

export class GameEngine {
  public renderer: THREE.WebGLRenderer;
  /** Informações de GPU/CPU lidas no boot pelo GPUDetector. */
  public gpuInfo: GPUDetectorInfo;
  /** Backend realmente criado (WebGL2 ou fallback WebGL1; WebGPU já pronto no RendererFactory). */
  public rendererBackend: 'webgpu' | 'webgl2' | 'webgl1' = 'webgl2';
  /** true enquanto o contexto WebGL está perdido: o jogo simula, mas não desenha. */
  private contextLost = false;
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public audio = new AudioSystem();

  private isSoftwareGl: boolean;
  /** Nome do adaptador gráfico realmente em uso (diagnóstico de GPU dedicada x integrada) */
  public gpuRendererName = '';
  /** Tier de hardware detectado no boot (define teto de GPU/CPU) */
  private deviceTier: 'low' | 'mid' | 'high' = 'mid';
  /** Modo sobrevivência: PowerVR GE8322 / 2 GB RAM (Unisoc SC9863A e similares) */
  private deviceVeryLow = false;
  private deviceIsTouch = false;
  /** Chipset Unisoc SC9863A detectado - otimizações extras */
  private deviceIsUnisocSC9863A = false;
  /** Celular fraco/intermediário (Helio P80/G80/P70/P60: Mali-G52/G72...): perfil leve extra */
  private deviceWeakMobile = false;
  /** Malha fina + texturas de baixa resolução nos modelos (celular / tier baixo) */
  private lowDetailAssets = false;
  private clock = new THREE.Clock();
  private frameId = 0;
  private disposed = false;

  // Sistemas de jogo
  private world!: MapWorld;
  private spawnSpots: THREE.Vector3[] = [];
  private particles!: ParticleSystem;
  private zone!: ZoneSystem;
  private loot!: LootSystem;
  private vehicles!: VehicleSystem;
  private bots!: BotSystem;
  private creatures!: CreatureSystem;
  private ragdollFx!: RagdollSystem;
  /** Carne com Osso na mão: animais se aproximam sem atacar e F entrega o item (vira pet). */
  private holdingMeat = false;
  private weapons!: WeaponSystem;
  private player!: PlayerController;
  private remotePlayers!: RemotePlayerManager;
  private postFx!: PostProcessingManager;
  private lanRoadkillCooldowns = new Map<string, number>();
  private roadkillHitCooldowns = new Map<string, number>();
  private playerRoadkillCooldown = 0;
  private recentExitedVehicleId: string | null = null;
  private vehicleExitGraceTimer = 0;

  // Multiplayer LAN
  private isLanMatch = false;
  private lanClient: LanClient | null = null;
  private lanRoomCode = '';
  private lanLocalPlayerId: string | null = null;
  private lanLocalTeamId = 0;
  /** Friendly Fire da sala LAN atual (definido pelo criador da sala). */
  private lanFriendlyFire = false;
  private lanTotalPlayers = 150;
  private lanAliveCount = 100;
  private lanHumanCount = 1;
  private lanNetAccum = 0;
  private lanPrevHp = 100;
  private lanPrevArmor = 0;
  private pendingLootClaims = new Map<string, LootItem>();
  private lastServerBots: import('./types').LanBotNetState[] = [];
  private lastServerBotsFull = true;
  private lastServerPlayers: import('./types').RemotePlayerNetState[] = [];
  private lastLoopRenderMs = 0;
  private currentShadowRes = 1024;

  // Shaders e ambiente dinâmico
  private skyMesh!: THREE.Mesh;
  private skyUniforms!: ReturnType<typeof createSkyDome>['uniforms'];
  private waterUniforms!: ReturnType<typeof buildTerrainMesh>['waterUniforms'];
  private windUniforms!: { uTime: { value: number }; uWindStrength: { value: number } };
  private sunDirOffset = new THREE.Vector3(140, 235, 110);
  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private lightPool!: DynamicLightPool;
  private debugOverlay!: DebugOverlay;
  private qualityGovernor!: AdaptiveQualityGovernor;
  /** Resolução dinâmica em tempo real (DPR com histerese para segurar 60 FPS). */
  private adaptiveResolution = new AdaptiveResolutionController();
  /** Resultado do benchmark de carregamento (null quando o preset veio do jogador). */
  private benchmarkResult: BenchmarkResult | null = null;
  private readonly dayCycle = new DayNightCycle();
  private lastCycleTod: TimeOfDay | null = null;
  private tmpShotOrigin = new THREE.Vector3();

  // Câmera de veículo (órbita relativa ao chassi sem lag de espaço global ao mirar)
  private vehicleCamPos = new THREE.Vector3();
  private vehicleCamActive = false;
  private vehMouseIdleTimer = 0;
  private vehCamSideOffset = 0;
  private vehCamDist = 6.2;
  private vehCamPivotY = 1.6;

  // Avião de salto inicial
  private planeGroup!: THREE.Group;
  private planeProps: THREE.Object3D[] = [];
  private planeStart = new THREE.Vector3(-1150, 165, -480);
  private planeEnd = new THREE.Vector3(1150, 165, 480);
  private planePos = new THREE.Vector3();
  private planeYaw = 0;
  private planeProgress = 0;
  private planeActive = false;
  /** Tempo total do voo atual (40 s no início da partida, ~10 s no redeploy). */
  private planeFlightDuration = 40;
  private activeAirdropFlights: Array<{
    group: THREE.Group;
    propellers: THREE.Object3D[];
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    targetPos: THREE.Vector3;
    progress: number;
    duration: number;
    dropped: boolean;
    executeDrop: () => void;
  }> = [];

  // Cena 3D do Operador no Lobby (estilo Warzone)
  private lobbyShowcaseGroup: THREE.Group | null = null;
  private lobbyOperatorRig: OperatorRig | null = null;
  private lobbyNameplate: THREE.Sprite | null = null;
  private lobbyBaseY = 0;

  private mapGroup!: THREE.Group;
  /**
   * Culling espacial do mapa (chunks de prédios, clusters de árvores/rochas/arbustos).
   * O controlador existia, mas NUNCA era chamado: a vegetação instanciada ficava em
   * detalhe máximo em qualquer distância, em qualquer direção — o maior desperdício de
   * draw calls do jogo no celular. Agora roda todo frame com o frustum real da câmera.
   */
  private mapController?: MapChunkController;
  private mapFrustum = new THREE.Frustum();
  private mapProjScreen = new THREE.Matrix4();
  private mapCullTick = 0;

  // ==================== TDM (1v1 / 2v2 / 4v4) ====================
  /** Arena ativa do TDM; null em partidas Battle Royale/LAN */
  private tdmArena: TdmArenaDef | null = null;
  private tdmArenaRoot: THREE.Group | null = null;
  private tdmScoreAllies = 0;
  private tdmScoreEnemies = 0;
  private tdmTargetScore = 20;
  private tdmPlayerDeaths = 0;
  private tdmRespawnTimers = new Map<string, number>();
  /** Pontos já sorteados no início do TDM: ninguém nasce colado no outro */
  private tdmStartTaken: THREE.Vector3[] = [];
  private tdmScoredBots = new Set<string>();
  private shopsRoot: THREE.Group | null = null;
  /** Última loja ao alcance (para o painel de compra do HUD). */
  private nearbyShopId: string | null = null;

  // Sequência cinematográfica da Bomba Nuclear
  private nukeVictory = false;
  private nukeSeq: {
    active: boolean;
    timer: number;
    stage: 'EXFIL_APPROACH' | 'BOARDED' | 'BOMB_FALLING' | 'DETONATION';
    buyerName: string;
    buyerTeamId: number;
    isBuyer: boolean;
    isAlly: boolean;
    /** IDs dos jogadores que embarcam no helicóptero (definido pelo servidor LAN) */
    evacIds: string[];
    pickupPos: THREE.Vector3;
    escapeDir: THREE.Vector3;
    rightDir: THREE.Vector3;
    bombTarget: THREE.Vector3;
    heliGroup: THREE.Group;
    heliRotors: THREE.Object3D[];
    bombModel: ReturnType<typeof createNuclearBombModel> | null;
    blast: NukeBlastController | null;
    detonated: boolean;
    finished: boolean;
  } | null = null;

  // Estado da partida
  private phase: MatchPhase = 'LOBBY';
  private mode: GameMode = 'solo';
  private difficulty: BotDifficulty = 'normal';
  private finishing = new FinishingMoveSystem();
  private settings: GameSettings = loadSettings();
  private survivalTime = 0;
  private placement = 100;
  private killerName = '';
  private killerWeapon = '';
  private xpEarned: HudSnapshot['xpEarned'] = null;

  // Feedback HUD
  private killfeed: KillFeedEntry[] = [];
  private hitmarker: HudSnapshot['hitmarker'] = 'none';
  private hitmarkerTimer = 0;
  private damageFlash = 0;
  private forestMusicActive = false;
  private mountainMusicActive = false;
  private fieldsMusicActive = false;
  private refineryMusicActive = false;
  private damageDirAngle: number | null = null;
  private flashbangAlpha = 0;
  private interactionPrompt: string | null = null;
  /** Câmera da vítima de uma finalização online: segundos restantes (0 = desligada). */
  private finishVictimCam = 0;
  private finishVictimCamTotal = 1;
  private readonly finishVictimCamAttacker = new THREE.Vector3();
  /** Vítima de finalização online: controle travado até esse timestamp (ms). */
  private finishVictimLockUntil = 0;

  /** Estou sendo finalizado? Nada de andar, virar, mirar, atirar ou trocar de arma. */
  private get isFinishingVictim(): boolean {
    return this.finishVictimLockUntil > Date.now();
  }
  private nearLootItem: LootItem | null = null;
  private nearContainer: LootContainer | null = null;
  // Menu flutuante de saque (scroll do mouse seleciona, F pega/abre)
  private lootMenuEntries: Array<{
    id: string;
    kind: 'container' | 'item';
    label: string;
    sub: string;
    rarity: Rarity;
    distance: number;
  }> = [];
  private lootMenuSelected = 0;
  /**
   * Controle do scan de saque: varrer TODOS os itens/baús do mapa (centenas) e fazer
   * raycast de LOS a cada frame custava CPU sem ganho — o HUD só lê o menu a ~12 Hz.
   * O scan agora roda no máximo a cada 90 ms ou quando o jogador se move >0.6 m.
   */
  private lootScanAtMs = 0;
  private lootScanX = 0;
  private lootScanZ = 0;
  /** Evita que o mesmo toque/tecla de interação abra mais de uma caixa no mesmo instante */
  private lastInteractAt = 0;
  private tmpLootFrom = new THREE.Vector3();
  private tmpLootDir = new THREE.Vector3();
  private tmpFinishFrom = new THREE.Vector3();
  private tmpFinishDir = new THREE.Vector3();
  private nearVehicle: VehicleData | null = null;
  private nearDownedLanAllyId: string | null = null;
  private carriedLanAllyId: string | null = null;
  private carriedByLanCarrierId: string | null = null;
  private lanCarriedTargets = new Map<string, string>();
  private pingPos: {
    x: number;
    y: number;
    z: number;
    label: string;
    kind: 'enemy' | 'location';
    ttl: number;
  } | null = null;
  private pingBeaconGroup: THREE.Group | null = null;
  private recentGunfireDots: { x: number; z: number; ttl: number }[] = [];
  /** Ruídos inimigos recentes (tiro/passo) para os indicadores direcionais do HUD */
  private soundIndicators: Array<{
    id: number;
    kind: 'gunshot' | 'footstep';
    x: number;
    z: number;
    distance: number;
    ttl: number;
    maxTtl: number;
  }> = [];
  private soundIndicatorSeq = 0;

  // Input
  private keys = new Set<string>();
  private mouseDownLeft = false;
  private mobileFiring = false;
  // Controle (joystick Xbox/PlayStation) — lido a cada frame
  private gamepad = new GamepadSystem();
  private gamepadMoving = false;
  private gamepadFireActive = false;
  private gamepadAimActive = false;
  /** Controle em uso recente: habilita a assistência de mira, igual ao mobile. */
  private gamepadAssistActive = false;
  private gamepadLastInputAt = 0;
  private mobileVehControls = {
    throttle: 0,
    brake: false,
    ascend: 0,
  };
  private pointerLocked = false;
  private rawPointerSeen = false;
  // Deltas do mouse acumulados entre frames (aplicados 1x por frame, 1:1, sem suavização)
  private pendingLookX = 0;
  private pendingLookY = 0;
  private modals: ModalFlags = { inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false };
  private recentTurnRate = 0;
  private lanIdleAccum = 0;

  // Contagem de FPS / Telemetria / Snapshots / Governador Adaptativo
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private lastFrameTimeMs = 16.6;
  private hudAccum = 0;
  private interactionAccum = 0;
  private spatialLoopAccum = 1;
  private bossDashCooldown = 0;
  private bossAbilityReadyAt: Record<'speed' | 'jump' | 'aim' | 'dash' | 'quake' | 'steel' | 'pulse' | 'steam', number> = {
    speed: 0,
    jump: 0,
    aim: 0,
    dash: 0,
    quake: 0,
    steel: 0,
    pulse: 0,
    steam: 0,
  };
  private bossFx: Array<{
    group: THREE.Group;
    age: number;
    ttl: number;
    kind: 'ring' | 'steam';
    mats: THREE.MeshBasicMaterial[];
    baseScale: number;
  }> = [];
  private steamClouds: Array<{
    x: number;
    y: number;
    z: number;
    r: number;
    until: number;
    ownerId: string;
  }> = [];
  private dustAccum = 0;
  private adaptivePerfTier = 0;
  /** Acumulador dos sistemas secundários em celular (30 Hz com delta real). */
  private subStepAccum = 0;
  private lowFpsStreak = 0;
  private highFpsStreak = 0;
  /** Momento da última troca de tier: cada troca realoca o canvas/framebuffers. */
  private lastTierChangeMs = 0;
  /** Shaders dos efeitos de combate já pré-compilados nesta sessão. */
  private effectsWarmedUp = false;
  /**
   * "Cair junto com o amigo": quando ligado, os aliados (bots do time no offline)
   * acompanham o salto do jogador e pousam do lado dele. Desligado, cada aliado
   * escolhe a própria hora e o próprio ponto de salto.
   */
  private jumpWithSquad = true;
  /** "Cair junto": aliado que o jogador está seguindo no salto (bot do time ou jogador LAN). */
  private squadJumpLeaderId: string | null = null;
  /** Atraso curto depois do salto do aliado antes do jogador pular junto. */
  private squadJumpDelay = 0;
  private squadJumpFollowActive = false;
  /** Aliado escolhido no HUD para "cair junto" (null = pula com o primeiro que saltar). */
  private squadJumpChosenId: string | null = null;
  private readonly squadJumpFollowTarget = new THREE.Vector3();

  // Argumentos reutilizados a cada frame (evita criar objetos e closures no loop)
  private readonly playerUpdateArgs = {
    delta: 0,
    phase: 'LOBBY' as MatchPhase,
    keys: new Set<string>(),
    baseFov: 75,
    planePos: new THREE.Vector3(),
    airFollowTarget: null as { x: number; y: number; z: number } | null,
    vehicleSpeedRatio: 0,
    onLand: () => {
      this.phase = 'GROUND';
    },
    onBleedout: () => {
      // Online: sangramento leva ao modo espectador, não ao fim da partida.
      this.startKillCam(
        this.isLanMatch ? 'lan' : 'offline',
        'Sangramento',
        'Ferimentos',
        null,
        null
      );
    },
    onFallDamage: (damage: number) => {
      this.handleFallDamage(damage);
    },
  };
  private readonly vehicleInputArgs = {
    throttle: 0,
    steer: 0,
    brake: false,
    ascend: 0,
    coasting: false,
  };
  private readonly postFxArgs = {
    settings: {} as GameSettings,
    isAds: false,
    speedRatio: 0,
    turnRate: 0,
    healthRatio: 1,
    healFlash: 0,
    inGas: false,
  };
  private readonly botsUpdateCallbacks = {
    onRevivePlayer: () => {
      // Reanimado por um aliado: volta em pé no mesmo lugar, sem avião.
      this.botBeingRevivedState = null;
      this.killerName = '';
      this.killerWeapon = '';
      this.revivingTarget = null;
      this.revivingTimer = 0;
      this.player.isDowned = false;
      this.player.beingCarried = false;
      this.player.health = Math.max(this.player.health, 75);
      this.player.armor = Math.max(this.player.armor, 25);
      this.player.bleedoutTimer = 45;
      this.player.stance = 'crouch';
      this.player.velocity.set(0, 0, 0);
      this.player.healFlash = 1.0;
      this.phase = 'GROUND';
      this.audio.playPickup(true);
      this.emitHudSnapshot();
    },
    onBeingRevived: (info: { reviverName: string; progress: number; remainingSec: number } | null) => {
      this.botBeingRevivedState = info;
    },
    onBotThrowSmoke: (origin: THREE.Vector3, target: THREE.Vector3) => {
      this.weapons.throwSmokeToward(origin, target);
    },
    onPlayerHit: (dmg: number, pos: THREE.Vector3, name: string, wpn: string) =>
      this.handlePlayerDamaged(dmg, pos, name, wpn),
    onBotExplosion: (center: THREE.Vector3, radius: number, maxDmg: number, killerName: string, weaponName: string) => {
      this.applyExplosionDamage(center, radius, maxDmg, killerName, weaponName);
    },
    onFireDot: (x: number, z: number) => {
      this.recentGunfireDots.push({ x, z, ttl: 2.2 });
      this.pushSoundIndicator('gunshot', x, z);
    },
  };
  private readonly creaturesOnPlayerAttacked = (
    damage: number,
    fromPos: THREE.Vector3,
    attackerName: string,
    disrupt: boolean,
    heavyShake: boolean
  ): void => {
    if (this.phase !== 'GROUND') return;
    if (!this.isLanMatch) {
      this.handlePlayerDamaged(damage, fromPos, attackerName, attackerName);
    } else {
      this.damageFlash = Math.max(this.damageFlash, 0.72);
    }
    if (disrupt) {
      this.player.applyDisruption(2.1, 0.68, true);
    } else if (heavyShake) {
      this.player.addCameraShake(0.32);
    }
  };
  /** Detecção da taxa real da tela (120 Hz em iPhones ProMotion, etc.) */
  private lastRafMs = 0;
  private rafDtMin = 99;
  private rafDtSamples = 0;
  private displayIsHighRefresh = false;
  private audioListenerParity = 0;
  private shadowFrameCounter = 0;
  private baseFogColor = new THREE.Color(0x8eaac4);
  private baseFogDensity = 0.00048;
  private activeFogMult = 1.0;
  private smokeFogColor = new THREE.Color(0xc4cfd9);
  // ==================== KILL CAM ====================
  private killCamTimer = 0;
  private readonly killCamDuration = 4.4;
  private killCamTargetId: string | null = null;
  private killCamAttackerPos = new THREE.Vector3();
  private killCamHasAttackerPos = false;
  private killCamKillerName = '';
  private killCamWeaponName = '';
  private killCamPending: { mode: 'offline' | 'lan'; killerName: string; killerWeapon: string } | null = null;
  /** Câmera de morte: segue o próprio corpo por alguns instantes antes da kill cam (estilo PUBG). */
  private deathFollowTimer = 0;
  private readonly deathFollowDuration = 1.7;
  private readonly deathFollowDir = new THREE.Vector3(0, 0, -1);
  private readonly deathFollowLook = new THREE.Vector3();
  private deathFollowLookInit = false;

  // ==================== ESPECTADOR (LAN) ====================
  private spectating = false;
  private spectateTargetId: string | null = null;
  private spectateTargetName = '';
  private lastServerCreatures: LanCreatureNetState[] = [];
  private revivingTarget: { kind: 'bot' | 'lan'; id: string; name: string } | null = null;
  private revivingTimer = 0;
  private readonly reviveDuration = 5.0;
  private botBeingRevivedState: {
    reviverName: string;
    progress: number;
    remainingSec: number;
  } | null = null;
  private onHudUpdate: (snap: HudSnapshot) => void;
  private onContextLostCb: (lost: boolean) => void;

  // Vetores temporários (zero alocação no tick)
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();
  private tmpPoiProj = new THREE.Vector3();
  private tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private tmpCamFwd = new THREE.Vector3();
  private tmpCamUp = new THREE.Vector3();

  constructor(
    private container: HTMLDivElement,
    onHudUpdate: (snap: HudSnapshot) => void,
    onContextLost: (lost: boolean) => void
  ) {
    this.onHudUpdate = onHudUpdate;
    this.onContextLostCb = onContextLost;

    // GPUDetector: lê GPU, vendor, extensões, MAX_TEXTURE_SIZE, CPU, RAM e DPR uma única vez
    // (usa um canvas temporário e devolve o contexto para não gastar um slot de WebGL).
    const gpuInfo = getGPUInfo();
    this.gpuInfo = gpuInfo;
    this.gpuRendererName = gpuInfo.renderer;
    this.isSoftwareGl = gpuInfo.isSoftware;
    if (typeof window !== 'undefined') {
      // O PostProcessingManager lê este global para reconhecer GPUs PowerVR/Unisoc.
      (window as unknown as { __GPU_RENDERER_NAME?: string }).__GPU_RENDERER_NAME = gpuInfo.renderer;
    }

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const deviceProfile = getDeviceProfile();
    this.deviceTier = deviceProfile.tier;
    this.deviceVeryLow = deviceProfile.veryLow;
    this.deviceIsTouch = deviceProfile.isTouch;
    this.deviceIsUnisocSC9863A = deviceProfile.isUnisocSC9863A;
    this.deviceWeakMobile = deviceProfile.weakMobile;
    // Benchmark curto no carregamento (com GPUDetector): escolhe BAIXO/MÉDIO/ALTO/ULTRA
    // automaticamente enquanto o jogador não tiver escolhido qualidade manualmente.
    if (!this.settings.qualityUserSet) {
      const bench = runStartupBenchmark(gpuInfo);
      this.benchmarkResult = bench;
      const patch = qualitySettingsPatch(bench.quality);
      // Celular fraco (Helio P80/G80-class): alvo de 30 FPS e visão curta. O alvo
      // menor deixa a resolução dinâmica parar de encolher a imagem à toa e segura
      // o aparelho numa faixa estável (menos calor e menos engasgo).
      if (deviceProfile.weakMobile) {
        patch.fpsLimit = 30;
        patch.viewDistance = 'near';
      }
      this.settings = {
        ...this.settings,
        ...patch,
        qualityUserSet: false,
      };
      saveSettings(this.settings);
      console.info(
        `[Qualidade] Benchmark: ${bench.fps.toFixed(0)} FPS sintéticos em ${bench.ms.toFixed(0)} ms → ${QUALITY_PRESETS[bench.quality].label} (${bench.reason})${deviceProfile.weakMobile ? ' | celular fraco: alvo 30 FPS' : ''}`
      );
    }
    // Malha "fina" (menos segmentos) e texturas de baixa resolução nos modelos:
    // celular, GPU fraca ou tier baixo. Precisa vir ANTES de qualquer operador ser criado.
    this.lowDetailAssets =
      deviceProfile.isTouch || deviceProfile.veryLow || deviceProfile.tier === 'low';
    setOperatorLowDetail(this.lowDetailAssets);

    // Áudio espacial barato em celular/aparelho fraco (HRTF custa CPU por fonte ativa
    // e a diferença some no alto-falante do telefone)
    this.audio.lowCostMode =
      deviceProfile.isTouch || deviceProfile.tier === 'low' || this.deviceIsUnisocSC9863A;
    const lowEndDevice =
      this.isSoftwareGl ||
      deviceProfile.tier === 'low' ||
      this.deviceIsUnisocSC9863A ||
      this.settings.graphicsQuality === 'low' ||
      this.settings.graphicsQuality === 'potato' ||
      (typeof navigator !== 'undefined' && (navigator.hardwareConcurrency || 8) <= 4);

    // Antialias (MSAA) controlado pela qualidade gráfica: MÉDIO/ALTO/ULTRA ligam,
    // BAIXO/POTATO desligam. Em celular e em aparelho fraco fica sempre desligado
    // (MSAA custa memória e bateria; o SMAA do pós-processamento cobre os presets altos no PC).
    const qualityWantsAA =
      this.settings.graphicsQuality === 'ultra' ||
      this.settings.graphicsQuality === 'high' ||
      this.settings.graphicsQuality === 'medium';
    const antialias = qualityWantsAA && !lowEndDevice && !deviceProfile.isTouch;

    // RendererFactory: WebGL2 primeiro, fallback automático para WebGL1 se falhar,
    // com powerPreference "high-performance", alpha false e stencil false.
    const createdRenderer = createGameRenderer({ antialias });
    this.renderer = createdRenderer.renderer;
    this.rendererBackend = createdRenderer.backend;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    // Contadores (draw calls/triângulos) somam a cena + passes do composer e
    // são zerados manualmente uma vez por frame; sem isso o painel F3 mostraria
    // apenas o último passe de tela cheia (1 draw call).
    this.renderer.info.autoReset = false;
    // Em produção não verifica o log de compilação de cada shader (acelera o boot em celular).
    if (!import.meta.env.DEV) {
      this.renderer.debug.checkShaderErrors = false;
    }
    const initDprCap =
      this.settings.graphicsQuality === 'ultra'
        ? 2
        : this.settings.graphicsQuality === 'high'
          ? 1.5
          : this.settings.graphicsQuality === 'medium'
            ? 1.25
            : 1;
    // Celular: teto de resolução real por pixel da tela. 
    // A nitidez manda: nunca abaixo de 1 pixel de render por pixel CSS (o preset
    // gráfico não pode mais encolher a imagem — ele muda o conteúdo, não a resolução).
    // Telas 2x/3x desenham 4x-9x os pixels necessários só se liberarmos DPR 3 inteiro;
    // estes tetos entregam imagem nítida com fill-rate controlado.
    const touchDprCap = this.deviceVeryLow
      ? 1.0
      : this.deviceTier === 'low'
        ? 1.0
        : this.deviceTier === 'mid'
          ? 1.15
          : 1.25;
    this.renderer.setPixelRatio(
      this.isSoftwareGl
        ? 1
        : this.deviceIsTouch
          ? Math.min(window.devicePixelRatio || 1, touchDprCap)
          : Math.min(window.devicePixelRatio || 1, initDprCap)
    );
    // Sombras dinâmicas nunca no celular: é o item mais caro do frame em GPU móvel.
    this.renderer.shadowMap.enabled =
      !this.isSoftwareGl &&
      !this.deviceVeryLow &&
      this.deviceTier !== 'low' &&
      !this.deviceIsTouch &&
      this.settings.graphicsQuality !== 'low' &&
      this.settings.graphicsQuality !== 'potato';
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(width, height);

    container.appendChild(this.renderer.domElement);

    // Ponte de diagnóstico para medir FPS/draw calls de fora (console do navegador).
    if (typeof window !== 'undefined') {
      (window as unknown as { __zzEngine?: GameEngine }).__zzEngine = this;
    }

    // Diagnóstico: confirma no console (F12) qual adaptador e backend estão desenhando o jogo
    logGPUInfo(this.gpuInfo);
    console.info(
      `[GPU] Backend criado: ${this.rendererBackend.toUpperCase()} | WebGPU no navegador: ${this.gpuInfo.webgpuAvailable ? 'sim' : 'não'} | Antialias (MSAA): ${antialias ? 'ligado' : 'desligado'}`
    );
    console.info(`[GPU] Adaptador em uso: ${this.gpuRendererName || 'desconhecido'}`);
    if (/SwiftShader|Basic Render|llvmpipe|softpipe/i.test(this.gpuRendererName)) {
      console.warn('[GPU] Renderização por SOFTWARE — a GPU está sendo ignorada.');
    } else if (/Intel\(R\) (UHD|HD|Iris)|Radeon\(TM\) Graphics|Vega \d+ Graphics/i.test(this.gpuRendererName)) {
      console.warn(
        '[GPU] Adaptador integrado em uso. Em notebook com 2 GPUs, abra o jogo pelo executável (Electron) ou defina o navegador em Configurações do Windows > Vídeo > GPU de alto desempenho.'
      );
    }

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x8eaac4, 0.00082);

    // Frustum culling agressivo para FPS alto (parede da Zona e Skybox têm clamp de profundidade no shader e NUNCA somem!)
    // Unisoc SC9863A: frustum ainda mais curto para reduzir vértices processados
    const baseInitFar = this.getBaseFarDistance();
    const initFar = this.deviceIsTouch
      ? Math.min(
          baseInitFar,
          this.deviceVeryLow ? 300 : this.deviceWeakMobile ? 360 : this.deviceTier === 'low' ? 420 : this.deviceTier === 'mid' ? 520 : 600
        )
      : baseInitFar;
    this.camera = new THREE.PerspectiveCamera(
      adaptFovToAspect(this.settings.fov, width / height),
      width / height,
      0.12,
      initFar
    );
    this.scene.add(this.camera);

    // Reflexões ambientais PBR a partir de um gradiente céu/solo (exterior natural, 1x no boot).
    // Substitui o RoomEnvironment de interiores, que deixava metais e vidros com aparência plástica.
    const envTex = (() => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 32;
      const ctx = c.getContext('2d')!;
      const grad = ctx.createLinearGradient(0, 0, 0, 32);
      grad.addColorStop(0, '#6fa8dc');
      grad.addColorStop(0.42, '#cfe2f2');
      grad.addColorStop(0.58, '#e7ddc4');
      grad.addColorStop(1, '#5c6047');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 32);
      const tex = new THREE.CanvasTexture(c);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    })();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromEquirectangular(envTex).texture;
    this.scene.environmentIntensity = 0.95;
    pmrem.dispose();
    envTex.dispose();

    // Skybox atmosférico + Iluminação 3-pontos exterior
    const sky = createSkyDome(this.scene);
    this.skyMesh = sky.mesh;
    this.skyUniforms = sky.uniforms;

    this.hemiLight = new THREE.HemisphereLight(0xcbe4ff, 0x4a5436, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.0);
    // Direção do sol preservada (mesma luz), mas a fonte fica a 150 m do alvo em vez de
    // 300 m: a câmera de sombra cobre a mesma caixa com um intervalo de profundidade
    // muito menor. Fill-rate da textura de sombra cai e o visual não muda.
    this.sunLight.position.set(70, 117.5, 55);
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.castShadow =
      this.renderer.shadowMap.enabled &&
      !this.isSoftwareGl &&
      this.settings.graphicsQuality !== 'low' &&
      this.settings.graphicsQuality !== 'potato' &&
      !this.deviceIsUnisocSC9863A; // Unisoc SC9863A: sem sombras dinâmicas
    // 4096 custa 16x o fill-rate de 1024 e quase não se nota a diferença em jogo
    // (a caixa de sombra tem só 164 m). Medido na GTX 1650: 4096 = 68 FPS, 2048 = 144.
    const shadowSize =
      this.deviceIsUnisocSC9863A
        ? 256
        : this.settings.graphicsQuality === 'ultra' || this.settings.graphicsQuality === 'high'
          ? 2048
          : this.settings.graphicsQuality === 'medium'
            ? 1024
            : 512;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = this.deviceIsUnisocSC9863A ? 130 : (this.deviceTier === 'low' ? 190 : 260);
    const d = this.deviceIsUnisocSC9863A ? 50 : (this.deviceTier === 'low' ? 60 : 82);
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Pipeline de assets (KTX2/Draco/Meshopt) e texturas seguem o preset efetivo.
    gameAssets.configure(this.renderer, this.settings.graphicsQuality);

    this.buildWorldAndSystems();

    this.postFx = new PostProcessingManager(
      this.renderer,
      this.scene,
      this.camera,
      this.isSoftwareGl,
      width,
      height
    );

    // Pool fixo de luzes dinâmicas: flashes de tiro/explosão sem criar luzes novas.
    // Celular usa 2 (custo por pixel); desktop usa as 6 do preset.
    this.lightPool = new DynamicLightPool(
      this.scene,
      this.deviceVeryLow
        ? 0
        : this.deviceWeakMobile
          ? 1
          : this.deviceIsTouch || this.deviceTier === 'low'
            ? 2
            : this.deviceTier === 'mid'
              ? 4
              : 6,
      18
    );
    this.debugOverlay = new DebugOverlay();
    this.debugOverlay.setVisible(Boolean(this.settings.debugPanel));
    this.qualityGovernor = new AdaptiveQualityGovernor(
      () => qualityIdFromSettings(this.settings.graphicsQuality),
      (id) => this.setQualityPreset(id, true)
    );

    this.applySettings(this.settings);
    this.bindEvents();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Cena inicial do Operador + Blindado no centro da Cidade Central para o Lobby estilo Warzone
    const career = loadCareer();
    this.setLobbyAppearance(career.selectedSkinId, career.selectedCamoId);

    this.startLoop();
  }

  private buildWorldAndSystems(): void {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    // Terreno mais barato em aparelhos fracos (menos vértices = menos GPU e menos memória)
    // Unisoc SC9863A: terreno muito mais simples
    // Qualidade efetiva de construção do mundo: no celular o preset "alto/ultra" é
    // rebaixado para não gerar 2100 tufos + 580 arbustos + 1050 árvores no boot.
    const buildQuality = this.getBuildQuality();
    const terrainSegs = this.deviceIsUnisocSC9863A
      ? 48
      : this.deviceVeryLow
      ? 56
      : this.deviceWeakMobile
        ? 64
        : buildQuality === 'potato'
          ? 80
        : buildQuality === 'low'
          ? 96
          : buildQuality === 'medium'
            ? 120
            : 148;
    // Anisotropia adaptativa: limitada pela GPU e pelo perfil (baixo 2x, médio 4x, alto 8x, ultra 16x).
    const aniso = getAdaptiveAnisotropy(maxAniso, this.settings.graphicsQuality);
    const terrainRes = buildTerrainMesh(this.scene, aniso, terrainSegs, this.lowDetailAssets);
    this.waterUniforms = terrainRes.waterUniforms;

    const mapRes = buildMapGeometry(this.scene, aniso, buildQuality);
    this.world = mapRes.world;
    this.spawnSpots = mapRes.spawnSpots;
    this.windUniforms = mapRes.windUniforms;
    this.mapGroup = mapRes.mapGroup;
    this.mapController = mapRes.mapController;

    // Arenas fechadas do TDM entram antes do BotSystem (nav grid + colisores prontos)
    this.tdmArenaRoot = buildTdmArenas(this.scene, this.world, buildQuality);
    // Arena escondida no Battle Royale: só aparece no modo TDM.
    this.tdmArenaRoot.visible = false;
    // Colisores das arenas também ficam desligados fora do TDM (sem paredes invisíveis).
    this.world.setCollidersEnabledByTag('tdm', false);
    this.shopsRoot = buildShopMarkers(this.scene, this.world);

    this.particles = new ParticleSystem(this.scene);
    this.zone = new ZoneSystem(this.scene);
    this.loot = new LootSystem(this.scene, this.particles, this.audio);
    this.loot.onAirdropFlightNeeded = (x, z, executeDrop) => {
      this.startAirdropDeliveryFlight(x, z, executeDrop);
    };
    this.loot.populateWorld(this.spawnSpots);
    // Lobby: o loot do mapa fica guardado (oculto). Desenhá-lo no menu custava
    // centenas de draw calls de baús/itens que não têm função no lobby.
    this.loot.setWorldVisible(false);

    this.vehicles = new VehicleSystem(this.scene, this.world, this.particles);
    this.vehicles.spawnInitialVehicles();
    this.vehicles.onVehicleDestroyed = (veh) => this.handleVehicleDestroyed(veh);

    this.bots = new BotSystem(this.scene, this.world, this.loot, this.particles, this.audio);
    // Passos de bots próximos também viram marca direcional no HUD (não só som 3D)
    this.bots.onProximityNoise = (kind, x, z, distance) =>
      this.pushSoundIndicator(kind, x, z, distance);
    this.bots.onAllyBetrayed = (name) => {
      this.addKillfeedEntry({
        killerName: name,
        killerIsPlayer: false,
        victimName: 'FOGO AMIGO — revidando!',
        victimIsPlayer: true,
        weaponName: 'Traição',
        headshot: false,
      });
      this.hudAccum = 0;
      this.emitHudSnapshot();
    };
    this.ragdollFx = new RagdollSystem(this.scene, 16);
    this.creatures = new CreatureSystem(
      this.scene,
      this.world,
      this.particles,
      this.bots,
      this.audio,
      this.ragdollFx
    );
    this.creatures.isFriendlyFireOn = () => this.isFriendlyFireOn();
    this.creatures.onMonsterDrop = (pos) => {
      if (this.isLanMatch) return;
      // 30% de chance de dropar a Carne com Osso; some do chão em 15 s se ninguém pegar.
      if (Math.random() >= 0.3) return;
      const ox = pos.x + (Math.random() - 0.5) * 1.6;
      const oz = pos.z + (Math.random() - 0.5) * 1.6;
      const oy = Math.max(WATER_LEVEL + 0.06, groundHeightAt(ox, oz) + 0.05);
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS.meat_bone,
        rarity: 'rare',
        consumableType: 'meat_bone',
        amount: 1,
        position: new THREE.Vector3(ox, oy, oz),
        expiresAtMs: performance.now() + 15000,
      });
    };
    this.creatures.onPetDied = (name) => {
      this.holdingMeat = false;
      this.player.setHoldingMeat(false);
      if (this.isLanMatch) return; // Online: o killfeed do pet vem do servidor.
      this.addKillfeedEntry({
        killerName: `${name} (Pet)`,
        killerIsPlayer: false,
        victimName: 'Pet abatido · a Carne com Osso se perdeu',
        victimIsPlayer: false,
        weaponName: 'Carne com Osso',
        headshot: false,
      });
    };
    this.remotePlayers = new RemotePlayerManager(this.scene, this.world);
    this.remotePlayers.setRagdollSystem(this.ragdollFx);
    this.weapons = new WeaponSystem(
      this.scene,
      this.world,
      this.particles,
      this.bots,
      this.vehicles,
      this.audio
    );
    this.player = new PlayerController(
      this.scene,
      this.camera,
      this.world,
      this.weapons,
      this.audio,
      this.vehicles
    );
    this.player.setRagdollSystem(this.ragdollFx);
    this.player.hasNearbyVehicle = () => {
      for (let i = 0; i < this.vehicles.vehicles.length; i++) {
        const v = this.vehicles.vehicles[i];
        if (!v.destroyed && v.hp < v.maxHp && v.position.distanceTo(this.player.position) <= 5.5) {
          return true;
        }
      }
      return false;
    };
    this.player.onRepairVehicle = () => {
      let target = this.player.inVehicleId
        ? this.vehicles.vehicles.find((v) => v.id === this.player.inVehicleId && !v.destroyed) || null
        : null;
      if (!target) {
        let bestD = 5.5;
        for (let i = 0; i < this.vehicles.vehicles.length; i++) {
          const v = this.vehicles.vehicles[i];
          if (v.destroyed) continue;
          const d = v.position.distanceTo(this.player.position);
          if (d < bestD && v.hp < v.maxHp) {
            bestD = d;
            target = v;
          }
        }
      }
      if (target) {
        target.hp = Math.min(target.maxHp, target.hp + 220);
      }
    };

    // Câmera da finalização: puxa para dentro quando há parede entre o par e a câmera
    this.finishing.cameraClearDistance = (fx, fy, fz, tx, ty, tz) => {
      const dx = tx - fx;
      const dy = ty - fy;
      const dz = tz - fz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.1) return dist;
      const inv = 1 / dist;
      const hit = this.world.raycastWorld(
        this.tmpFinishFrom.set(fx, fy, fz),
        this.tmpFinishDir.set(dx * inv, dy * inv, dz * inv),
        dist
      );
      return hit.hit ? Math.max(0.85, hit.distance - 0.4) : dist;
    };

    const plane = createDropPlaneModel();
    this.planeGroup = plane.group;
    this.planeProps = plane.propellers;
    this.planeGroup.visible = false;
    this.scene.add(this.planeGroup);
  }

  /**
   * Atualiza o nick do jogador em tempo real (lobby 3D, HUD e dados de rede),
   * sem reconstruir o operador inteiro a cada tecla digitada.
   */
  public setLobbyPlayerName(name: string): void {
    const clean = name.trim() || 'Operador';
    this.player?.setPlayerName(clean);
    const parent = this.lobbyNameplate?.parent;
    if (parent) {
      parent.remove(this.lobbyNameplate!);
      const sprite = createNameplateSprite(clean, 'self');
      sprite.position.set(0, 2.24, 0);
      parent.add(sprite);
      this.lobbyNameplate = sprite;
    }
  }

  public setLobbyAppearance(skinId: string, camoId: string): void {
    const career = loadCareer();
    const skin = resolveSkinPalette(skinId, {
      primary: career.customSkinPrimary,
      secondary: career.customSkinSecondary,
      accent: career.customSkinAccent,
    });
    const camo = resolveCamoStyle(camoId, {
      color: career.customCamoColor,
      metalness: career.customCamoMetalness,
      roughness: career.customCamoRoughness,
    });

    if (this.lobbyShowcaseGroup) {
      this.scene.remove(this.lobbyShowcaseGroup);
      this.lobbyShowcaseGroup = null;
      this.lobbyOperatorRig = null;
      this.lobbyNameplate = null;
    }

    const showcase = new THREE.Group();
    this.lobbyBaseY = groundHeightAt(0, 0);
    showcase.position.set(0, this.lobbyBaseY, 0);

    // Plataforma tática discreta no centro da praça
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x1b2028,
      metalness: 0.45,
      roughness: 0.65,
    });
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 5.9, 0.22, 24), padMat);
    pad.position.set(0.4, 0.11, -0.4);
    pad.receiveShadow = true;
    showcase.add(pad);

    const rimMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xb45309,
      emissiveIntensity: 0.45,
      metalness: 0.6,
      roughness: 0.35,
    });
    const rim = new THREE.Mesh(new THREE.RingGeometry(5.35, 5.5, 24), rimMat);
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(0.4, 0.23, -0.4);
    showcase.add(rim);

    // Veículo Blindado 6x6 estacionado atrás do operador
    const suv = createVehicleModel('armored_suv');
    suv.group.position.set(2.3, 0.22, -2.5);
    suv.group.rotation.y = -0.58;
    showcase.add(suv.group);

    // Operador em pose tática segurando fuzil com empunhadura correta nas duas mãos
    const rig = createOperatorModel(skin);
    rig.group.position.set(0.55, 0.22, 0.45);
    rig.group.rotation.y = -0.24;
    rig.leftArm.rotation.set(-0.42, -0.46, -0.16);
    rig.leftForearm.rotation.set(-0.68, 0, 0);
    rig.rightArm.rotation.set(-0.32, 0.14, 0.06);
    rig.rightForearm.rotation.set(-0.68, 0, 0);

    attachWeaponToOperatorRig(
      rig,
      'scar_h',
      ['optic_reddot', 'suppressor', 'laser_tactical', 'tactical_stock'],
      camo
    );

    const lobbyNameplate = createNameplateSprite(career.playerName || 'Operador', 'self');
    lobbyNameplate.position.set(0, 2.24, 0);
    rig.group.add(lobbyNameplate);
    this.lobbyNameplate = lobbyNameplate;
    this.player?.setPlayerName(career.playerName || 'Operador');

    showcase.add(rig.group);

    // Luz de destaque tática âmbar/fria para valorizar o operador no lobby
    const keyLight = new THREE.PointLight(0xffcf87, 5.5, 14, 1.6);
    keyLight.position.set(2.4, 2.9, 3.2);
    showcase.add(keyLight);

    const rimLight = new THREE.PointLight(0x38bdf8, 3.6, 12, 1.8);
    rimLight.position.set(-2.2, 2.5, -2.0);
    showcase.add(rimLight);

    showcase.visible = this.phase === 'LOBBY';
    this.scene.add(showcase);
    this.lobbyShowcaseGroup = showcase;
    this.lobbyOperatorRig = rig;
  }

  private applyTimeOfDay(tod: TimeOfDay): void {
    const p = TIME_OF_DAY_PRESETS[tod] || TIME_OF_DAY_PRESETS.afternoon;
    if (this.dayCycle.enabled) {
      // O céu escolhido define a HORA inicial; depois o ciclo dinâmico assume.
      if (this.lastCycleTod !== tod) {
        this.lastCycleTod = tod;
        this.dayCycle.setHourFromPreset(tod);
      }
      this.applySkyPreset(this.dayCycle.getPreset());
      return;
    }
    this.applySkyPreset(p);
  }

  /** Aplica uma paleta completa (céu, sol, hemisférica, névoa, água, exposição). */
  private applySkyPreset(p: SkyboxPreset): void {
    this.sunDirOffset.set(p.sunPos[0], p.sunPos[1], p.sunPos[2]);
    this.sunLight.color.setHex(p.sunColor);
    // Iluminação mais clara e legível (cenário noturno/tempestade era escuro demais):
    // sol +22%, luz ambiente/hemisférica +50% e exposição +15% sobre o preset.
    this.sunLight.intensity = p.sunIntensity * 1.22;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity * 1.5;

    this.renderer.toneMappingExposure = p.exposure * 1.15;
    this.renderer.setClearColor(p.skyHorizon, 1);

    this.baseFogColor.setHex(p.fogColor);
    this.baseFogDensity = p.fogDensity * 0.46;
    if (this.scene.fog && this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.baseFogColor);
      this.scene.fog.density = this.baseFogDensity;
    }

    this.skyUniforms.uTopColor.value.setHex(p.skyTop);
    this.skyUniforms.uHorizonColor.value.setHex(p.skyHorizon);
    this.skyUniforms.uSunColor.value.setHex(p.sunColor);
    this.skyUniforms.uSunDir.value.copy(this.sunDirOffset).normalize();
    this.skyUniforms.uStarsIntensity.value = p.starsIntensity;
    this.skyUniforms.uCloudCoverage.value = p.cloudCoverage;
    this.skyUniforms.uCloudDarkness.value = p.cloudDarkness;
    this.skyUniforms.uAuroraIntensity.value = p.auroraIntensity;
    this.skyUniforms.uMoonMode.value = p.moonMode;

    this.waterUniforms.uSkyColor.value.setHex(p.skyHorizon);
    this.waterUniforms.uSunDir.value.copy(this.sunDirOffset).normalize();
  }

  /** Presets gráficos BAIXO/MÉDIO/ALTO/ULTRA (teclas 1-4 no lobby). */
  public setQualityPreset(id: QualityId, fromGovernor = false): void {
    this.applySettings({
      ...this.settings,
      ...qualitySettingsPatch(id),
      ...(fromGovernor ? { qualityUserSet: false } : {}),
    });
    if (!fromGovernor) {
      // Escolha manual: desliga o preset automático e marca o benchmark como superado.
      this.benchmarkResult = null;
      this.qualityGovernor?.reset();
      saveSettings(this.settings);
    }
    this.emitHudSnapshot();
  }

  /** Liga/desliga o ciclo dia/noite e ajusta a duração de um dia completo. */
  public setDayCycle(enabled: boolean, secondsPerDay?: number): void {
    this.dayCycle.enabled = enabled;
    if (secondsPerDay !== undefined) {
      this.dayCycle.secondsPerDay = Math.max(60, secondsPerDay);
    }
    this.applySkyPreset(enabled ? this.dayCycle.refresh() : TIME_OF_DAY_PRESETS[this.settings.timeOfDay]);
  }

  public get qualityLabel(): string {
    return QUALITY_PRESETS[qualityIdFromSettings(this.settings.graphicsQuality)].label;
  }

  /** Zera placar/arenas do TDM ao voltar para o lobby ou iniciar outro modo */
  private clearTdmState(): void {
    this.tdmArena = null;
    this.bots.setTdmArena(null);
    this.tdmScoreAllies = 0;
    this.tdmScoreEnemies = 0;
    this.tdmPlayerDeaths = 0;
    this.tdmRespawnTimers.clear();
    this.tdmScoredBots.clear();
    this.tdmStartTaken = [];
  }

  /**
   * Inicia um Team Deathmatch curto: jogador + bots aliados contra bots inimigos
   * em uma arena fechada. Sem avião, sem gás e com respawn: quem chega primeiro
   * ao placar-alvo vence. As 3 arenas são pequenas, então roda leve até em celular.
   */
  public startTdmMatch(mode: GameMode, arenaId: string, difficulty: BotDifficulty): void {
    if (!isTdmMode(mode)) {
      this.startMatch(mode, difficulty);
      return;
    }
    const arena = getTdmArena(arenaId);
    this.audio.init();
    this.audio.stopMenuMusic();
    this.audio.stopHeartbeat();
    this.audio.stopForestMusic();
    this.audio.stopMountainMusic();
    this.audio.stopFieldsMusic();
    this.audio.stopRefineryMusic();
    this.audio.stopHelicopterLoop();
    this.forestMusicActive = false;
    this.mountainMusicActive = false;
    if (this.lobbyShowcaseGroup) this.lobbyShowcaseGroup.visible = false;
    this.resetNukeSequence();
    this.nukeVictory = false;
    this.resetAdaptiveTier();
    this.ragdollFx.clear();
    this.holdingMeat = false;
    this.clearTdmState();
    this.tdmArena = arena;
    if (this.tdmArenaRoot) this.tdmArenaRoot.visible = true;
    this.world.setCollidersEnabledByTag('tdm', true);

    this.isLanMatch = false;
    this.lanRoomCode = '';
    this.remotePlayers.clear();
    this.pendingLootClaims.clear();
    this.lastServerBots = [];
    this.lastServerPlayers = [];

    this.mode = mode;
    this.difficulty = difficulty;
    // TDM próprio: primeiro time a 50 abates vence, com respawn.
    this.tdmTargetScore = 50;
    this.survivalTime = 0;
    this.placement = 2;
    this.lanTotalPlayers = tdmTeamSize(mode) * 2;
    this.lanAliveCount = tdmTeamSize(mode) * 2;
    this.killerName = '';
    this.killerWeapon = '';
    this.xpEarned = null;
    this.killfeed = [];
    this.pingPos = null;
    this.damageFlash = 0;
    this.flashbangAlpha = 0;
    this.resetKillCam();
    this.revivingTarget = null;
    this.revivingTimer = 0;
    this.botBeingRevivedState = null;
    this.vehicleCamActive = false;
    this.vehCamSideOffset = 0;
    this.recentExitedVehicleId = null;
    this.vehicleExitGraceTimer = 0;
    this.roadkillHitCooldowns.clear();
    this.lanRoadkillCooldowns.clear();
    this.clearBossAbilityState();
    this.modals = { inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false };

    const career = loadCareer();
    const look = getCareerAppearance(career);
    const skin = {
      primaryColor: look.customSkin.primary,
      secondaryColor: look.customSkin.secondary,
      accentColor: look.customSkin.accent,
    };
    const camo = look.customCamo;
    this.player.setAppearance(skin, camo, this.settings.thirdPersonDefault, career.playerName);

    // Mapa próprio do TDM: sem animais, gás, avião, veículos e sem loot do mapa grande.
    // Só a arena recebe itens; o resto do mapa não faz parte da partida.
    this.loot.populateArena(arena.x, arena.z, arena.size / 2, 2026);
    this.vehicles.clearAllVehicles();
    this.weapons.resetForMatch();
    this.creatures.clear();
    this.zone.reset();
    this.zone.setVisible(false);
    this.planeActive = false;
    this.planeGroup.visible = false;

    this.tdmStartTaken = [];
    this.bots.spawnTdmBots(mode, difficulty, arena, (teamId) => this.pickTdmStartSpawn(teamId));

    // Jogador entra por último: sorteia um ponto livre longe dos inimigos e dos aliados.
    const start = this.pickTdmStartSpawn(0);
    const spawn = start.pos;
    this.player.resetForMatch(spawn);
    const yaw = start.playerYaw;
    this.player.position.copy(spawn);
    this.player.velocity.set(0, 0, 0);
    this.player.yaw = yaw;
    this.player.targetYaw = yaw;
    this.player.pitch = 0;
    this.player.targetPitch = 0;
    this.player.isGrounded = true;
    this.giveTdmLoadout();

    this.squadJumpLeaderId = null;
    this.squadJumpDelay = 0;
    this.squadJumpFollowActive = false;
    this.squadJumpChosenId = null;
    this.phase = 'GROUND';
    this.warmupCombatShaders();
    this.syncCameraFrustum();
    this.requestPointerLock();
    this.emitHudSnapshot();
  }

  /** Kit padrão do TDM: fuzil + SMG, munição cheia, colete e placas */
  private giveTdmLoadout(): void {
    const inv = this.player.inventory;
    const rifle = createWeaponInstance(
      'm4a1_carbine',
      'rare',
      ['optic_reddot', 'suppressor', 'tactical_stock'],
      `tdm_rifle_${Date.now()}`
    );
    const smg = createWeaponInstance(
      'mp5_spec',
      'rare',
      ['optic_reddot', 'laser_tactical'],
      `tdm_smg_${Date.now()}`
    );
    inv.weapons[0] = rifle;
    inv.weapons[1] = smg;
    inv.activeSlot = 0;
    inv.ammo['556'] = 210;
    inv.ammo['9mm'] = 150;
    inv.consumables.armor_plate = 3;
    inv.consumables.bandage = 2;
    inv.grenades.frag = 2;
    inv.grenades.smoke = 1;
    this.player.health = this.player.maxHealth;
    this.player.armor = this.player.maxArmor;
    this.player.isDowned = false;
    this.player.triggerWeaponEquip();
  }

  /**
   * Inimigos visíveis para o cálculo de respawn: quem está do outro time e vivo.
   * `bot` diz qual convenção de yaw usar (modelo olha +Z, câmera do jogador olha -Z).
   */
  private tdmEnemyViews(teamId: number): { x: number; z: number; yaw: number; bot: boolean }[] {
    const out: { x: number; z: number; yaw: number; bot: boolean }[] = [];
    const bots = this.bots.bots;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      if (b.teamId === teamId) continue;
      if (b.state === 'DEAD' || b.state === 'DYING') continue;
      out.push({ x: b.position.x, z: b.position.z, yaw: b.yaw, bot: true });
    }
    if (teamId !== 0 && this.phase === 'GROUND') {
      out.push({
        x: this.player.position.x,
        z: this.player.position.z,
        yaw: this.player.yaw,
        bot: false,
      });
    }
    if (this.isLanMatch) {
      for (let i = 0; i < this.lastServerPlayers.length; i++) {
        const rp = this.lastServerPlayers[i];
        if (!rp.alive || rp.id === this.lanLocalPlayerId || rp.teamId === teamId) continue;
        out.push({ x: rp.x, z: rp.z, yaw: rp.yaw, bot: false });
      }
    }
    return out;
  }

  /**
   * Nascimento sorteado no começo do TDM: cada time começa na própria metade da
   * arena, mas num ponto livre diferente a cada partida e longe de quem já nasceu.
   */
  private pickTdmStartSpawn(teamId: number): {
    pos: THREE.Vector3;
    playerYaw: number;
    botYaw: number;
  } {
    const arena = this.tdmArena;
    if (!arena) {
      return { pos: new THREE.Vector3(), playerYaw: 0, botYaw: 0 };
    }
    const side = teamId === 0 ? -1 : 1;
    const half = arena.size * 0.5;
    const xBase = arena.x + side * half * 0.62;
    const taken = this.tdmStartTaken;
    let bestX = xBase;
    let bestZ = arena.z;
    let bestScore = -1;
    let placed = false;

    for (let i = 0; i < 48; i++) {
      const x = xBase + (Math.random() * 2 - 1) * half * 0.2;
      const z = arena.z + (Math.random() * 2 - 1) * half * 0.68;
      const floor = groundHeightAt(x, z);
      // Não nasce em cima de contêiner, muro ou caixote
      if (this.world.getSupportHeight(x, z, floor + 1.8).y > floor + 0.55) continue;
      let minDist = Infinity;
      for (let j = 0; j < taken.length; j++) {
        const d = Math.hypot(taken[j].x - x, taken[j].z - z);
        if (d < minDist) minDist = d;
      }
      if (minDist < 4.5) continue;
      if (minDist > bestScore) {
        bestScore = minDist;
        bestX = x;
        bestZ = z;
        placed = true;
      }
      // Já achou um ponto bem espaçado: sorteia e para, para variar entre partidas.
      if (minDist > 8) break;
    }

    if (!placed) {
      const spawns = teamId === 0 ? arena.spawnsA : arena.spawnsB;
      const fallback = spawns[Math.floor(Math.random() * spawns.length)];
      bestX = fallback.x;
      bestZ = fallback.z;
    }

    const pos = new THREE.Vector3(bestX, groundHeightAt(bestX, bestZ) + 0.08, bestZ);
    taken.push(pos.clone());
    const faceX = arena.x - bestX;
    const faceZ = arena.z - bestZ;
    return {
      pos,
      playerYaw: Math.atan2(-faceX, -faceZ),
      botYaw: Math.atan2(faceX, faceZ),
    };
  }

  /**
   * Reaparecimento aleatório dentro da arena, longe da mira dos inimigos.
   * Testa vários pontos livres e fica com o que está mais longe e fora do cone de visão
   * do outro time (quem nasce atrás do inimigo não aparece na tela dele).
   */
  private pickTdmRespawn(teamId: number, awayFrom: THREE.Vector3 | null = null): {
    pos: THREE.Vector3;
    playerYaw: number;
    botYaw: number;
  } {
    const arena = this.tdmArena;
    if (!arena) {
      return { pos: new THREE.Vector3(), playerYaw: 0, botYaw: 0 };
    }
    const limit = arena.size * 0.38;
    const enemies = this.tdmEnemyViews(teamId);
    const bots = this.bots.bots;
    let bestX = arena.x;
    let bestZ = arena.z;
    let bestScore = -Infinity;
    let found = false;
    // Pontos livres de qualquer inimigo: o respawn sorteia um deles, então aparece
    // em qualquer lugar da arena (não só no fundo da base do time).
    const safe: { x: number; z: number }[] = [];

    for (let i = 0; i < 48; i++) {
      let x = arena.x + (Math.random() * 2 - 1) * limit;
      let z = arena.z + (Math.random() * 2 - 1) * limit;
      if (awayFrom) {
        // Espelha o assassino pela diagonal da arena: quem renasce aparece do lado
        // oposto ao dele, então ele não pode acampar o ponto de renascimento.
        x = arena.x * 2 - awayFrom.x + (Math.random() * 2 - 1) * arena.size * 0.16;
        z = arena.z * 2 - awayFrom.z + (Math.random() * 2 - 1) * arena.size * 0.16;
        x = THREE.MathUtils.clamp(x, arena.x - limit, arena.x + limit);
        z = THREE.MathUtils.clamp(z, arena.z - limit, arena.z + limit);
      }
      const floor = groundHeightAt(x, z);
      // Ponto ocupado por parede, contêiner ou caixote: o apoio fica acima do chão
      if (this.world.getSupportHeight(x, z, floor + 1.8).y > floor + 0.55) continue;
      // O assassino precisa ficar longe: sem isso ele espera o corpo aparecer.
      if (awayFrom && Math.hypot(x - awayFrom.x, z - awayFrom.z) < arena.size * 0.5) continue;

      let crowded = false;
      for (let j = 0; j < bots.length; j++) {
        const ob = bots[j];
        if (ob.state === 'DEAD' || ob.state === 'DYING') continue;
        const ddx = ob.position.x - x;
        const ddz = ob.position.z - z;
        if (ddx * ddx + ddz * ddz < 5.76) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;

      let score = 0;
      let inEnemySight = false;
      let tooClose = false;
      if (awayFrom) score += Math.hypot(x - awayFrom.x, z - awayFrom.z) * 1.5;
      for (let j = 0; j < enemies.length; j++) {
        const e = enemies[j];
        const dx = x - e.x;
        const dz = z - e.z;
        const dist = Math.hypot(dx, dz);
        score += Math.min(dist, 36) * 0.5;
        if (dist < 10) tooClose = true;
        if (dist < 0.01) continue;
        const fx = e.bot ? Math.sin(e.yaw) : -Math.sin(e.yaw);
        const fz = e.bot ? Math.cos(e.yaw) : -Math.cos(e.yaw);
        const dot = (dx * fx + dz * fz) / dist;
        // Dentro do campo de visão (~113°) e em distância de combate: nascer aqui
        // deixaria o boneco na tela do inimigo.
        if (dot > 0.55 && dist < 60) inEnemySight = true;
        if (dot > 0.2) score -= (dot - 0.2) * Math.max(0, 60 - dist) * 1.6;
      }
      if (tooClose) continue;
      if (!inEnemySight) safe.push({ x, z });

      if (score > bestScore) {
        bestScore = score;
        bestX = x;
        bestZ = z;
        found = true;
      }
    }

    if (safe.length > 0) {
      // Aleatório entre os pontos seguros
      const pick = safe[Math.floor(Math.random() * safe.length)];
      bestX = pick.x;
      bestZ = pick.z;
      found = true;
    }

    if (!found && awayFrom) {
      // Espelho bloqueado por parede: relaxa e fica com o ponto livre mais distante.
      for (let i = 0; i < 40; i++) {
        const x = awayFrom.x + (Math.random() * 2 - 1) * limit * 2;
        const z = awayFrom.z + (Math.random() * 2 - 1) * limit * 2;
        if (Math.abs(x - arena.x) > limit || Math.abs(z - arena.z) > limit) continue;
        const floor = groundHeightAt(x, z);
        if (this.world.getSupportHeight(x, z, floor + 1.8).y > floor + 0.55) continue;
        const d = Math.hypot(x - awayFrom.x, z - awayFrom.z);
        if (d > bestScore) {
          bestScore = d;
          bestX = x;
          bestZ = z;
          found = true;
        }
      }
    }

    if (!found) {
      const spawns = teamId === 0 ? arena.spawnsA : arena.spawnsB;
      const fallback = spawns[Math.floor(Math.random() * spawns.length)];
      bestX = fallback.x;
      bestZ = fallback.z;
    }

    // Encarar o inimigo mais próximo; sem inimigos, encarar o centro da arena
    let faceX = arena.x - bestX;
    let faceZ = arena.z - bestZ;
    let nearest = Infinity;
    for (let j = 0; j < enemies.length; j++) {
      const e = enemies[j];
      const d = Math.hypot(e.x - bestX, e.z - bestZ);
      if (d < nearest) {
        nearest = d;
        faceX = e.x - bestX;
        faceZ = e.z - bestZ;
      }
    }
    if (Math.abs(faceX) < 0.001 && Math.abs(faceZ) < 0.001) {
      faceX = 1;
      faceZ = 0;
    }

    return {
      pos: new THREE.Vector3(bestX, groundHeightAt(bestX, bestZ) + 0.08, bestZ),
      playerYaw: Math.atan2(-faceX, -faceZ),
      botYaw: Math.atan2(faceX, faceZ),
    };
  }

  /** Volta o jogador para dentro da arena do TDM após a kill cam */
  private respawnPlayerTdm(awayFrom: THREE.Vector3 | null = null): void {
    if (!this.tdmArena) return;
    const respawn = this.pickTdmRespawn(0, awayFrom);
    const spawn = respawn.pos;
    const kills = this.player.kills;
    const dmg = this.player.damageDealt;
    const cash = this.player.cash;
    this.player.hideAllPlayerModels();
    this.player.resetForMatch(spawn);
    this.player.kills = kills;
    this.player.damageDealt = dmg;
    this.player.cash = cash;
    this.player.position.copy(spawn);
    this.player.velocity.set(0, 0, 0);
    const yaw = respawn.playerYaw;
    this.player.yaw = yaw;
    this.player.targetYaw = yaw;
    this.player.pitch = 0;
    this.player.targetPitch = 0;
    this.player.isGrounded = true;
    this.giveTdmLoadout();
    this.resetKillCam();
    this.damageFlash = 0;
    this.phase = 'GROUND';
    this.syncCameraFrustum();
    this.emitHudSnapshot();
  }

  /** Placar, respawn de bots e condições de fim do TDM, rodando junto do loop principal */
  private updateTdm(delta: number): void {
    const arena = this.tdmArena;
    if (!arena) return;

    const bots = this.bots.bots;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      if (b.state === 'DEAD' && !this.tdmScoredBots.has(b.id)) {
        this.tdmScoredBots.add(b.id);
        if (b.teamId === 0) this.tdmScoreEnemies++;
        else this.tdmScoreAllies++;
        const respawnIn = 2.4 + Math.random() * 0.9;
        this.tdmRespawnTimers.set(b.id, respawnIn);

        if (this.tdmScoreAllies >= this.tdmTargetScore) {
          this.endMatch(true, '', '');
          return;
        }
        if (this.tdmScoreEnemies >= this.tdmTargetScore && this.phase === 'GROUND') {
          this.endMatch(false, this.killerName || 'Equipe inimiga', this.killerWeapon || 'Combate');
          return;
        }
      }
      const timer = this.tdmRespawnTimers.get(b.id);
      if (timer !== undefined) {
        const next = timer - delta;
        if (next <= 0) {
          this.tdmRespawnTimers.delete(b.id);
          this.tdmScoredBots.delete(b.id);
          const respawn = this.pickTdmRespawn(b.teamId);
          this.bots.respawnBotAt(b.id, respawn.pos, respawn.botYaw);
        } else {
          this.tdmRespawnTimers.set(b.id, next);
        }
      }
    }
  }

  /** Inicia uma nova partida Battle Royale Offline (1 humano + 99 bots) */
  public startMatch(mode: GameMode, difficulty: BotDifficulty): void {
    this.audio.init();
    this.audio.stopMenuMusic();
    this.audio.stopHeartbeat();
    this.audio.stopForestMusic();
    this.audio.stopMountainMusic();
    this.audio.stopFieldsMusic();
    this.audio.stopRefineryMusic();
    this.audio.stopHelicopterLoop();
    this.forestMusicActive = false;
    this.mountainMusicActive = false;
    if (this.lobbyShowcaseGroup) this.lobbyShowcaseGroup.visible = false;
    this.resetNukeSequence();
    this.nukeVictory = false;
    this.resetAdaptiveTier();
    this.ragdollFx.clear();
    this.holdingMeat = false;

    this.isLanMatch = false;
    this.lanRoomCode = '';
    this.remotePlayers.clear();
    this.pendingLootClaims.clear();
    this.lastServerBots = [];
    this.lastServerPlayers = [];
    this.clearTdmState();
    if (this.tdmArenaRoot) this.tdmArenaRoot.visible = false;
    this.world.setCollidersEnabledByTag('tdm', false);
    this.zone.setVisible(true);

    this.mode = mode;
    this.difficulty = difficulty;
    this.survivalTime = 0;
    this.placement = 150;
    this.lanTotalPlayers = 150;
    this.lanAliveCount = 150;
    this.killerName = '';
    this.killerWeapon = '';
    this.xpEarned = null;
    this.killfeed = [];
    this.pingPos = null;
    this.damageFlash = 0;
    this.flashbangAlpha = 0;
    this.resetKillCam();
    this.revivingTarget = null;
    this.revivingTimer = 0;
    this.botBeingRevivedState = null;
    this.vehicleCamActive = false;
    this.vehCamSideOffset = 0;
    this.recentExitedVehicleId = null;
    this.vehicleExitGraceTimer = 0;
    this.roadkillHitCooldowns.clear();
    this.lanRoadkillCooldowns.clear();
    this.clearBossAbilityState();
    this.modals = { inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false };

    const career = loadCareer();
    const look = getCareerAppearance(career);
    const skin = {
      primaryColor: look.customSkin.primary,
      secondaryColor: look.customSkin.secondary,
      accentColor: look.customSkin.accent,
    };
    const camo = look.customCamo;
    this.player.setAppearance(skin, camo, this.settings.thirdPersonDefault, career.playerName);

    // Repopula mundo para nova partida no mapa 2.4km
    this.loot.populateWorld(this.spawnSpots);
    this.vehicles.spawnInitialVehicles();
    this.weapons.resetForMatch();

    // Rota aleatória do avião cruzando o mapa 2.4km
    const angle = Math.random() * Math.PI * 2;
    const rad = 1150;
    this.planeStart.set(Math.cos(angle) * rad, 165, Math.sin(angle) * rad);
    this.planeEnd.set(-Math.cos(angle) * rad, 165, -Math.sin(angle) * rad);
    this.planePos.copy(this.planeStart);
    this.planeYaw = Math.atan2(this.planeEnd.x - this.planeStart.x, this.planeEnd.z - this.planeStart.z);
    this.planeProgress = 0;
    this.planeActive = true;
    this.planeGroup.visible = true;
    this.planeGroup.position.copy(this.planePos);
    this.planeGroup.rotation.y = this.planeYaw;

    this.zone.reset();

    this.player.resetForMatch(this.planePos);
    const startYaw = this.planeYaw + Math.PI;
    this.player.yaw = startYaw;
    this.player.targetYaw = startYaw;
    this.player.pitch = -0.28;
    this.player.targetPitch = -0.28;
    this.bots.spawnBots(mode, this.planePos, difficulty, this.planeEnd);
    this.creatures.onBossKilled = (pos, species) => {
      // Online: o loot do boss vem uma única vez do servidor (boss:died).
      if (this.isLanMatch) return;
      this.spawnBossLoot(pos, species);
    };
    this.creatures.spawnInitialCreatures();

    this.planeFlightDuration = 40;
    this.squadJumpLeaderId = null;
    this.squadJumpDelay = 0;
    this.squadJumpFollowActive = false;
    this.squadJumpChosenId = null;
    this.phase = 'PLANE';
    this.warmupCombatShaders();
    this.syncCameraFrustum();
    this.requestPointerLock();
    this.emitHudSnapshot();
  }

  /** Inicia uma partida Multiplayer LAN sincronizada pelo servidor WebSocket */
  public startLanMatch(client: LanClient, init: LanMatchStartPayload): void {
    if (init.tdm) {
      this.startLanTdmMatch(client, init);
      return;
    }
    this.audio.init();
    this.audio.stopMenuMusic();
    this.audio.stopHeartbeat();
    this.audio.stopForestMusic();
    this.audio.stopMountainMusic();
    this.audio.stopFieldsMusic();
    this.audio.stopRefineryMusic();
    this.audio.stopHelicopterLoop();
    this.forestMusicActive = false;
    this.mountainMusicActive = false;
    if (this.lobbyShowcaseGroup) this.lobbyShowcaseGroup.visible = false;
    this.resetNukeSequence();
    this.nukeVictory = false;
    this.resetAdaptiveTier();
    this.ragdollFx.clear();
    this.holdingMeat = false;

    this.isLanMatch = true;
    this.clearTdmState();
    if (this.tdmArenaRoot) this.tdmArenaRoot.visible = false;
    this.world.setCollidersEnabledByTag('tdm', false);
    this.zone.setVisible(true);
    this.lanClient = client;
    this.lanRoomCode = init.roomCode;
    this.lanFriendlyFire = init.friendlyFire === true;
    this.lanLocalPlayerId = client.playerId;
    const localInitPlayer = init.players.find((p) => p.id === client.playerId);
    this.lanLocalTeamId = localInitPlayer ? localInitPlayer.teamId : 0;
    this.lanTotalPlayers = init.totalPlayers;
    this.lanAliveCount = init.totalPlayers;
    this.lanHumanCount = init.players.length;
    this.lanPrevHp = 100;
    this.lanPrevArmor = 0;
    this.pendingLootClaims.clear();
    this.lastServerBots = init.bots || [];
    this.lastServerPlayers = init.players || [];
    this.lastServerCreatures = init.creatures || [];
    this.resetKillCam();
    this.spectating = false;
    this.spectateTargetId = null;
    this.spectateTargetName = '';

    this.mode = init.mode;
    this.difficulty = init.difficulty;
    this.survivalTime = 0;
    this.placement = init.totalPlayers;
    this.killerName = '';
    this.killerWeapon = '';
    this.xpEarned = null;
    this.killfeed = [];
    this.pingPos = null;
    this.damageFlash = 0;
    this.flashbangAlpha = 0;
    this.vehicleCamActive = false;
    this.vehCamSideOffset = 0;
    this.recentExitedVehicleId = null;
    this.vehicleExitGraceTimer = 0;
    this.roadkillHitCooldowns.clear();
    this.lanRoadkillCooldowns.clear();
    this.clearBossAbilityState();
    this.modals = { inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false };

    const career = loadCareer();
    const look = getCareerAppearance(career);
    const skin = {
      primaryColor: look.customSkin.primary,
      secondaryColor: look.customSkin.secondary,
      accentColor: look.customSkin.accent,
    };
    const camo = look.customCamo;
    this.player.setAppearance(skin, camo, this.settings.thirdPersonDefault, career.playerName);

    // Geração determinística com a mesma seed em todos os dispositivos da LAN
    this.loot.populateWorld(this.spawnSpots, init.seed);
    this.vehicles.spawnInitialVehicles();
    this.weapons.resetForMatch();
    this.bots.clearBots();
    // Animais são autoritativos no servidor LAN: nada de roster aleatório divergente por cliente
    this.creatures.clear();
    this.remotePlayers.clear();
    // Entrega o mapa de colisores ao simulador local do host (bots e animais não atravessam paredes)
    if (typeof this.world.getColliderSnapshot === 'function') {
      client.provideWorldColliders(this.world.getColliderSnapshot());
    }

    const rad = init.planeRad || 1150;
    this.planeStart.set(Math.cos(init.planeAngle) * rad, 165, Math.sin(init.planeAngle) * rad);
    this.planeEnd.set(-Math.cos(init.planeAngle) * rad, 165, -Math.sin(init.planeAngle) * rad);
    this.planePos.copy(this.planeStart);
    this.planeYaw = Math.atan2(this.planeEnd.x - this.planeStart.x, this.planeEnd.z - this.planeStart.z);
    this.planeProgress = 0;
    this.planeActive = true;
    this.planeGroup.visible = true;
    this.planeGroup.position.copy(this.planePos);
    this.planeGroup.rotation.y = this.planeYaw;

    this.zone.reset();
    this.zone.applyRemoteState(init.zone, 0);

    this.player.resetForMatch(this.planePos);
    const startYaw = this.planeYaw + Math.PI;
    this.player.yaw = startYaw;
    this.player.targetYaw = startYaw;
    this.player.pitch = -0.28;
    this.player.targetPitch = -0.28;

    this.bindLanMatchHandlers(client);
    this.squadJumpLeaderId = null;
    this.squadJumpDelay = 0;
    this.squadJumpFollowActive = false;
    this.squadJumpChosenId = null;
    this.phase = 'PLANE';
    this.warmupCombatShaders();
    this.syncCameraFrustum();
    this.emitHudSnapshot();
  }

  /** TDM online 4v4: spawn no chão, sem avião/gás, respawn e placar de 50. */
  private startLanTdmMatch(client: LanClient, init: LanMatchStartPayload): void {
    this.audio.init();
    this.audio.stopMenuMusic();
    this.audio.stopHeartbeat();
    this.audio.stopForestMusic();
    this.audio.stopMountainMusic();
    this.audio.stopFieldsMusic();
    this.audio.stopRefineryMusic();
    this.audio.stopHelicopterLoop();
    this.forestMusicActive = false;
    this.mountainMusicActive = false;
    if (this.lobbyShowcaseGroup) this.lobbyShowcaseGroup.visible = false;
    this.resetNukeSequence();
    this.nukeVictory = false;
    this.resetAdaptiveTier();
    this.ragdollFx.clear();
    this.holdingMeat = false;
    this.clearTdmState();

    this.isLanMatch = true;
    this.lanClient = client;
    this.lanRoomCode = init.roomCode;
    this.lanFriendlyFire = init.friendlyFire === true;
    this.lanLocalPlayerId = client.playerId;
    const localInit = init.players.find((p) => p.id === client.playerId);
    this.lanLocalTeamId = localInit ? localInit.teamId : 0;
    this.lanTotalPlayers = init.totalPlayers;
    this.lanAliveCount = init.totalPlayers;
    this.lanHumanCount = init.players.length;
    this.lanPrevHp = 100;
    this.lanPrevArmor = 0;
    this.pendingLootClaims.clear();
    this.lastServerBots = init.bots || [];
    this.lastServerPlayers = init.players || [];
    this.lastServerCreatures = [];
    this.resetKillCam();
    this.spectating = false;
    this.spectateTargetId = null;
    this.spectateTargetName = '';

    this.mode = 'squad';
    this.difficulty = init.difficulty;
    this.survivalTime = 0;
    this.placement = 1;
    this.killerName = '';
    this.killerWeapon = '';
    this.xpEarned = null;
    this.killfeed = [];
    this.pingPos = null;
    this.damageFlash = 0;
    this.flashbangAlpha = 0;
    this.vehicleCamActive = false;
    this.vehCamSideOffset = 0;
    this.recentExitedVehicleId = null;
    this.vehicleExitGraceTimer = 0;
    this.roadkillHitCooldowns.clear();
    this.lanRoadkillCooldowns.clear();
    this.clearBossAbilityState();
    this.modals = { inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false };

    const career = loadCareer();
    const look = getCareerAppearance(career);
    const skin = {
      primaryColor: look.customSkin.primary,
      secondaryColor: look.customSkin.secondary,
      accentColor: look.customSkin.accent,
    };
    const camo = look.customCamo;
    this.player.setAppearance(skin, camo, this.settings.thirdPersonDefault, career.playerName);

    const arena = getTdmArena(init.tdmArenaId || 'yard');
    this.tdmArena = arena;
    // TDM online: a IA também precisa da arena para corrigir piso e paredes nos bots
    // que vêm do servidor (senão eles atravessam caixotes e flutuam).
    this.bots.setTdmArena(arena);
    if (this.tdmArenaRoot) this.tdmArenaRoot.visible = true;
    this.world.setCollidersEnabledByTag('tdm', true);
    this.zone.setVisible(false);
    this.loot.populateArena(arena.x, arena.z, arena.size / 2, init.seed);
    this.vehicles.clearAllVehicles();
    this.weapons.resetForMatch();
    this.bots.clearBots();
    this.creatures.clear();
    this.remotePlayers.clear();
    if (typeof this.world.getColliderSnapshot === 'function') {
      client.provideWorldColliders(this.world.getColliderSnapshot());
    }

    this.planeActive = false;
    this.planeGroup.visible = false;

    const spawns = this.lanLocalTeamId === 0 ? arena.spawnsA : arena.spawnsB;
    const spawn = spawns[0];
    this.player.resetForMatch(spawn);
    this.player.position.copy(spawn);
    this.player.velocity.set(0, 0, 0);
    const yaw = Math.atan2(-(arena.x - spawn.x), -(arena.z - spawn.z));
    this.player.yaw = yaw;
    this.player.targetYaw = yaw;
    this.player.pitch = 0;
    this.player.targetPitch = 0;
    this.player.isGrounded = true;
    this.giveTdmLoadout();

    this.tdmTargetScore = init.tdmTarget ?? 50;
    const myTeam = this.lanLocalTeamId === 0 ? 0 : 1;
    this.tdmScoreAllies = init.tdmScore ? init.tdmScore[myTeam] : 0;
    this.tdmScoreEnemies = init.tdmScore ? init.tdmScore[1 - myTeam] : 0;

    this.bindLanMatchHandlers(client);
    this.squadJumpLeaderId = null;
    this.squadJumpDelay = 0;
    this.squadJumpFollowActive = false;
    this.squadJumpChosenId = null;
    this.phase = 'GROUND';
    this.warmupCombatShaders();
    this.syncCameraFrustum();
    this.emitHudSnapshot();
  }

  private bindLanMatchHandlers(client: LanClient): void {
    this.clearBossAbilityState();
    client.setMatchHandlers({
      onMatchTick: (tick) => {
        if (!this.isLanMatch) return;
        this.planeActive = tick.planeActive;
        this.planeProgress = tick.planeProgress;
        this.planeFlightDuration = 40;
        if (tick.planeActive) {
          this.planePos.lerpVectors(this.planeStart, this.planeEnd, Math.min(1, tick.planeProgress));
          this.planeGroup.visible = true;
          this.planeGroup.position.copy(this.planePos);
        } else {
          this.planeGroup.visible = false;
          if (this.phase === 'PLANE') this.jumpFromPlane();
        }

        this.zone.applyRemoteState(tick.zone, this.clock.elapsedTime);
        if (tick.tdm && this.tdmArena) {
          const myTeam = this.lanLocalTeamId === 0 ? 0 : 1;
          this.tdmScoreAllies = tick.tdm.scores[myTeam] ?? 0;
          this.tdmScoreEnemies = tick.tdm.scores[1 - myTeam] ?? 0;
          this.tdmTargetScore = tick.tdm.target || 50;
        }
        this.lastServerPlayers = tick.players;
        if (tick.creatures) this.lastServerCreatures = tick.creatures;
        this.lanHumanCount = tick.players.length;
        this.lanAliveCount = tick.aliveCount;
        if (tick.bots) {
          this.lastServerBots = tick.bots;
          this.lastServerBotsFull = tick.botsFull !== false;
        }
        if (tick.vehicles && tick.vehicles.length > 0) {
          this.vehicles.applyRemoteVehicleStates(
            tick.vehicles,
            this.player.inVehicleId,
            this.lanLocalPlayerId
          );
        }
      },
      onPlayerFired: (ev) => {
        if (!this.isLanMatch) return;
        const o = new THREE.Vector3(ev.origin.x, ev.origin.y, ev.origin.z);
        const e = new THREE.Vector3(ev.end.x, ev.end.y, ev.end.z);
        const dist = o.distanceTo(this.player.position);
        if (dist < 240) {
          this.particles.spawnTracer(o, e);
          this.audio.playGunshot(ev.weaponCategory as import('./types').WeaponCategory, ev.suppressed, dist, o);
          this.pushSoundIndicator('gunshot', o.x, o.z, dist);
        }
        if (dist < 320) {
          this.recentGunfireDots.push({ x: o.x, z: o.z, ttl: 2.2 });
        }
      },
      onPlayerDamaged: (ev) => {
        if (!this.isLanMatch || this.phase !== 'GROUND') return;
        // TDM online: morte vira espera curta pelo respawn do servidor.
        if (this.tdmArena && !ev.alive) {
          this.finishVictimLockUntil = 0;
          this.player.health = 0;
          this.player.isDowned = true;
          this.player.bleedoutTimer = 999;
          // Corpo cai com ragdoll físico também na morte do TDM online.
          this.player.startDeathRagdoll(0, -1, this.ragdollFx);
          this.damageFlash = 1.0;
          this.audio.playDamageTaken(false);
          this.emitHudSnapshot();
          return;
        }
        if (this.finishing.active) this.finishing.cancel(this.player, this.bots);
        this.player.health = ev.hp;
        this.player.armor = ev.armor;
        this.lanPrevHp = ev.hp;
        this.lanPrevArmor = ev.armor;
        this.damageFlash = 1.0;
        this.audio.playDamageTaken(ev.isGas);
        if (!ev.isGas) {
          this.player.addCameraShake(THREE.MathUtils.clamp(ev.damage / 110, 0.08, 0.45));
          const dx = ev.attackerX - this.player.position.x;
          const dz = ev.attackerZ - this.player.position.z;
          this.damageDirAngle = Math.atan2(dx, dz) - this.player.yaw;
        }
        if (ev.isDowned) {
          this.player.isDowned = true;
          this.player.bleedoutTimer = 35;
          this.player.stance = 'crouch';
          if (this.player.inVehicleId) {
            this.player.inVehicleId = null;
            this.player.inVehicleSeat = null;
            this.vehicleCamActive = false;
          }
        } else if (!ev.alive) {
          this.player.isDowned = false;
          this.player.beingCarried = false;
          this.carriedByLanCarrierId = null;
          this.player.setBeingCarriedVisual(false);
          this.finishVictimLockUntil = 0;
          this.placement = ev.placement;
          // Morte real no BR online: larga todo o inventário no chão para os aliados
          // (ou para o próprio jogador, se for reanimado/comprado nesta partida).
          if (this.isBossAttackerName(ev.attackerName)) this.audio.playBossSound('finish');
          this.audio.stopForestMusic();
          this.forestMusicActive = false;
          this.audio.stopMountainMusic();
    this.audio.stopFieldsMusic();
    this.audio.stopRefineryMusic();
          this.audio.stopFieldsMusic();
          this.audio.stopRefineryMusic();
          this.mountainMusicActive = false;
        this.fieldsMusicActive = false;
        this.refineryMusicActive = false;
      this.fieldsMusicActive = false;
      this.refineryMusicActive = false;
          this.audio.stopHeartbeat();
          if (!this.tdmArena) this.dropAllInventoryOnDeath();
          // Kill cam mostra de onde veio o disparo; depois entra em espectador do aliado (se houver)
          this.startKillCam(
            'lan',
            ev.attackerName,
            ev.weaponName,
            new THREE.Vector3(ev.attackerX, groundHeightAt(ev.attackerX, ev.attackerZ), ev.attackerZ),
            ev.attackerId || null
          );
        }
      },
      onPlayerFinishing: (ev) => {
        if (!this.isLanMatch) return;
        // Só a vítima precisa da câmera; os outros veem a animação normalmente.
        if (ev.targetId !== this.lanLocalPlayerId) return;
        this.startFinishingVictimCam(ev.attackerName, ev.attackerX, ev.attackerZ);
      },
      onPlayerFinishingCancelled: (ev) => {
        if (!this.isLanMatch || ev.targetId !== this.lanLocalPlayerId) return;
        // Atacante cancelou: solta a vítima na hora.
        this.endFinishingVictimLock();
      },
      onPlayerFinishRejected: () => {
        // Servidor recusou a finalização: devolve o controle na hora.
        if (!this.finishing.active) return;
        this.finishing.cancel(this.player, this.bots);
        this.remotePlayers.frozenPlayerId = null;
        this.camera.fov = this.getBaseFov();
        this.camera.updateProjectionMatrix();
        this.hudAccum = 0;
        this.emitHudSnapshot();
      },
      onPlayerRespawn: (ev) => {
        if (!this.isLanMatch) return;
        this.finishVictimCam = 0;
        this.finishVictimLockUntil = 0;
        const spawn = new THREE.Vector3(ev.x, ev.y, ev.z);
        this.player.hideAllPlayerModels();
        this.player.resetForMatch(spawn);
        this.player.position.copy(spawn);
        this.player.velocity.set(0, 0, 0);
        this.player.health = ev.hp;
        this.player.armor = ev.armor;
        this.player.isDowned = false;
        this.player.bleedoutTimer = 18;
        const yaw = this.tdmArena
          ? Math.atan2(this.tdmArena.x - spawn.x, this.tdmArena.z - spawn.z)
          : 0;
        this.player.yaw = yaw;
        this.player.targetYaw = yaw;
        this.player.pitch = 0;
        this.player.targetPitch = 0;
        this.player.isGrounded = true;
        this.phase = 'GROUND';
        this.damageFlash = 0;
        this.resetKillCam();
        this.giveTdmLoadout();
        this.emitHudSnapshot();
      },
      onHitConfirmed: (ev) => {
        if (ev.killed) {
          // Abate de animal/monstro confirmado pelo servidor: não conta como kill de operador.
          if (!ev.creature) {
            this.player.kills++;
            this.player.cash += ev.headshot ? KILL_CASH.headshot : KILL_CASH.normal;
          }
          this.hitmarker = 'kill';
          this.hitmarkerTimer = 0.24;
          this.audio.playHitmarker(ev.headshot, true);
        }
      },
      onLootClaimAck: (itemId) => {
        const it = this.pendingLootClaims.get(itemId);
        this.pendingLootClaims.delete(itemId);
        if (it && !it.pickedUp) {
          // Com pet ativo, Carne com Osso não pode ser pega.
          if (it.consumableType === 'meat_bone' && this.creatures.hasPet()) return;
          // Sempre dropa a arma antiga no chão (com ID localdrop_ para poder coletar de volta em LAN sem sumir!)
          const res = this.loot.tryPickupItem(it, this.player.inventory, true, true);
          if (res.ok) {
            if (res.cashAdded) {
              this.player.cash += res.cashAdded;
              this.audio.playCashPickup();
              this.player.playCameraAction('cash');
            }
            if (res.weaponPicked) {
              this.weapons.cancelReload();
              this.player.triggerWeaponEquip();
              this.updateInteractionPrompt();
              this.hudAccum = 0;
              this.emitHudSnapshot();
            }
            if (res.buff) this.applyBossBuff(res.buff as BossBuff);
          if (res.droppedItem) {
              this.broadcastDroppedLoot(res.droppedItem);
            }
            if (it.consumableType === 'extra_armor_vest' && this.player.applyExtraArmorVest()) {
              this.player.inventory.consumables.extra_armor_vest = Math.max(
                0,
                this.player.inventory.consumables.extra_armor_vest - 1
              );
            } else {
              this.audio.playPickup(it.consumableType === 'armor_plate' || Boolean(res.cashAdded));
            }
            if (it.consumableType === 'grapple') {
              this.player.hasGrapple = true;
              this.player.grappleCharges = this.player.grappleMaxCharges;
              this.player.grappleRechargeTimer = 0;
            }
            if (it.consumableType === 'meat_bone') {
              this.holdingMeat = true;
              this.player.setHoldingMeat(true);
            }
          }
        }
      },
      onLootClaimed: (ev) => {
        if (ev.containerId) {
          this.loot.openContainerById(ev.containerId);
        } else if (ev.itemId && ev.playerId !== this.lanLocalPlayerId) {
          this.loot.claimItemById(ev.itemId);
        }
      },
      onLootDropped: (ev) => {
        if (!this.isLanMatch || ev.playerId === this.lanLocalPlayerId || !ev.item) return;
        const spec = ev.item;
        if (this.loot.items.some((x) => x.id === spec.id)) return;
        const dropPos = new THREE.Vector3(Number(spec.x) || 0, Number(spec.y) || 0, Number(spec.z) || 0);
        this.loot.spawnWorldItem(
          {
            kind: spec.kind,
            name: spec.name,
            rarity: spec.rarity as Rarity,
            position: dropPos,
            weapon: spec.weapon
              ? {
                  uid: spec.weapon.uid,
                  defId: spec.weapon.defId,
                  rarity: spec.weapon.rarity as Rarity,
                  ammoInMag: spec.weapon.ammoInMag,
                  attachments: spec.weapon.attachments as AttachmentType[],
                }
              : undefined,
            ammoType: spec.ammoType as AmmoType | undefined,
            amount: spec.amount,
            consumableType: spec.consumableType as ConsumableType | undefined,
            grenadeType: spec.grenadeType as GrenadeType | undefined,
            attachmentType: spec.attachmentType as AttachmentType | undefined,
          },
          spec.id
        );
      },
      onAirdropSpawn: (ev) => {
        this.loot.spawnAirdropFromServer(ev.id, ev.x, ev.z, ev.weaponId);
      },
      onBotDied: (ev) => {
        if (!this.isLanMatch) return;
        // TDM: sem caixa de morte / loot no chão ao morrer.
        if (this.tdmArena) return;
        const containerId = `db_${ev.botId}`;
        if (this.loot.containers.some((c) => c.id === containerId)) return;
        // Piso real onde o bot morreu (andar de prédio), não o terreno
        // e não flutuando quando morre em movimento.
        let y =
          Number.isFinite(ev.y) && (ev.y as number) > WATER_LEVEL + 0.2
            ? (ev.y as number)
            : groundHeightAt(ev.x, ev.z);
        try {
          const sup = this.world.getSupportHeight(ev.x, ev.z, y);
          if (sup.y > WATER_LEVEL + 0.2 && sup.y <= y + 0.8) y = Math.max(groundHeightAt(ev.x, ev.z), sup.y);
        } catch { /* ignore */ }
        const wDef = ev.weaponId ? WEAPONS[ev.weaponId] : null;
        const items: Omit<LootItem, 'id' | 'position' | 'pickedUp' | 'mesh'>[] = [];
        if (wDef) {
          items.push({
            kind: 'weapon',
            name: wDef.name,
            rarity: 'rare',
            weapon: {
              uid: `dbw_${ev.botId}`,
              defId: wDef.id,
              rarity: 'rare',
              ammoInMag: wDef.magSize,
              attachments: [],
            },
          });
          items.push({
            kind: 'ammo',
            name: 'Munição',
            rarity: 'common',
            ammoType: wDef.ammoType,
            amount: 35,
          });
        }
        const cash = Math.max(100, Math.round(Number(ev.cash) || 0));
        items.push({
          kind: 'cash',
          name: `R$ ${cash}`,
          rarity: cash >= 1100 ? 'legendary' : cash >= 650 ? 'epic' : 'rare',
          amount: cash,
        });
        items.push({
          kind: 'consumable',
          name: 'Placa de Colete',
          rarity: 'rare',
          consumableType: 'armor_plate',
          amount: 1,
        });
        this.loot.spawnContainer(
          'deathbox',
          'rare',
          new THREE.Vector3(ev.x, y, ev.z),
          items,
          containerId
        );
      },
      onMeatDrop: (ev) => {
        if (!this.isLanMatch || !ev.id) return;
        if (this.loot.items.some((x) => x.id === ev.id)) return;
        this.loot.spawnWorldItem(
          {
            kind: 'consumable',
            name: CONSUMABLE_LABELS.meat_bone,
            rarity: 'rare',
            consumableType: 'meat_bone',
            amount: 1,
            position: new THREE.Vector3(ev.x, ev.y, ev.z),
            expiresAtMs: performance.now() + 15000,
          },
          ev.id
        );
      },
      onBossDied: (ev) => {
        if (!this.isLanMatch || !ev.bossId) return;
        // Boss morto não renasce: o loot cai uma única vez, igual em todos os
        // clientes (IDs e armas determinísticos pelo ID do boss). Nada é
        // retransmitido, então nunca duplica.
        const prefix = `drop_boss_${ev.bossId}`;
        if (this.loot.items.some((x) => x.id.startsWith(`${prefix}_`))) return;
        const pos = new THREE.Vector3(ev.x, ev.y, ev.z);
        this.spawnBossLoot(pos, ev.species, prefix);
      },
      onAbilityUsed: (ev) => {
        this.handleRemoteAbilityUsed(ev);
      },
      onAbilityDisabled: (ev) => {
        this.player.bossAbilityBlockedTimer = Math.max(
          this.player.bossAbilityBlockedTimer,
          ev.durationMs / 1000
        );
        this.player.addCameraShake(0.25);
      },
      onPlayerKnockUp: (ev) => {
        if (!this.isLanMatch || this.phase !== 'GROUND' || this.player.isDowned) return;
        this.player.velocity.y = Math.max(this.player.velocity.y, ev.vy);
        this.player.isGrounded = false;
        this.player.addCameraShake(0.5);
      },
      onVehicleEntered: (ev) => {
        this.player.inVehicleId = ev.vehicleId;
        this.player.inVehicleSeat = ev.seat;
        const v = this.vehicles.vehicles.find((x) => x.id === ev.vehicleId);
        if (v) {
          const myId = this.lanLocalPlayerId || 'player';
          if (v.driverId === myId) v.driverId = null;
          if (v.passengerId === myId) v.passengerId = null;
          if (v.passenger2Id === myId) v.passenger2Id = null;
          if (v.passenger3Id === myId) v.passenger3Id = null;
          if (ev.seat === 'driver') v.driverId = myId;
          else if (ev.seat === 'passenger') v.passengerId = myId;
          else if (ev.seat === 'passenger2') v.passenger2Id = myId;
          else v.passenger3Id = myId;
        }
      },
      onVehicleDenied: (vehicleId) => {
        if (this.player.inVehicleId === vehicleId) {
          this.player.inVehicleId = null;
          this.player.inVehicleSeat = null;
          this.vehicleCamActive = false;
          this.audio.updateVehicleEngine(false, 0);
        }
      },
      onPlayerRevived: (ev) => {
        if (!this.isLanMatch) return;
        this.lanCarriedTargets.delete(ev.targetId);
        if (ev.targetId === this.lanLocalPlayerId) {
          this.spectating = false;
          this.spectateTargetId = null;
          this.spectateTargetName = '';
          this.killerName = '';
          this.killerWeapon = '';
          this.player.isDowned = false;
          this.player.beingCarried = false;
          this.player.health = 75;
          this.player.armor = Math.max(this.player.armor, 25);
          this.player.stance = 'crouch';
          this.player.healFlash = 1.0;
          if (typeof ev.x === 'number' && typeof ev.z === 'number') {
            const gy = groundHeightAt(ev.x, ev.z);
            this.player.position.set(ev.x, gy, ev.z);
          }
          this.phase = 'GROUND';
          this.audio.playPickup(true);
        }
      },
      onPlayerCarried: (ev) => {
        if (!this.isLanMatch) return;
        this.lanCarriedTargets.set(ev.targetId, ev.carrierId);
        if (ev.targetId !== this.lanLocalPlayerId) return;
        this.player.beingCarried = true;
        this.carriedByLanCarrierId = ev.carrierId;
        this.player.isDowned = true;
        this.player.isThirdPerson = false;
        this.player.setBeingCarriedVisual(true);
      },
      onPlayerDropped: (ev) => {
        if (!this.isLanMatch) return;
        this.lanCarriedTargets.delete(ev.targetId);
        if (ev.targetId !== this.lanLocalPlayerId) return;
        this.player.beingCarried = false;
        this.carriedByLanCarrierId = null;
        this.player.setBeingCarriedVisual(false);
      },
      onCarryVehicle: (ev) => {
        if (!this.isLanMatch) return;
        this.lanCarriedTargets.delete(ev.targetId);
        if (ev.carrierId === this.lanLocalPlayerId) {
          this.carriedLanAllyId = null;
          this.player.setCarriedLanAlly(null);
        }
        if (ev.targetId === this.lanLocalPlayerId) {
          // Colocaram você (nocauteado) no passageiro: segue o veículo e o sangramento pausa 20s.
          this.player.beingCarried = false;
          this.carriedByLanCarrierId = null;
          this.player.setBeingCarriedVisual(false);
          this.player.inVehicleId = ev.vehicleId;
          this.player.inVehicleSeat = ev.seat;
          this.player.bleedoutPausedUntil = Date.now() + (ev.pauseMs || 20000);
          this.vehicleCamActive = false;
          this.player.hideAllPlayerModels();
          const v = this.vehicles.vehicles.find((x) => x.id === ev.vehicleId);
          if (v) {
            const myId = this.lanLocalPlayerId || 'player';
            if (ev.seat === 'passenger') v.passengerId = myId;
            else if (ev.seat === 'passenger2') v.passenger2Id = myId;
            else v.passenger3Id = myId;
          }
        } else {
          const v = this.vehicles.vehicles.find((x) => x.id === ev.vehicleId);
          if (v) {
            if (ev.seat === 'passenger') v.passengerId = ev.targetId;
            else if (ev.seat === 'passenger2') v.passenger2Id = ev.targetId;
            else v.passenger3Id = ev.targetId;
          }
        }
      },
      onMatchPing: (ev) => {
        if (!this.isLanMatch) return;
        if (this.mode !== 'solo' && ev.teamId !== this.lanLocalTeamId) return;
        if (ev.senderId === this.lanLocalPlayerId) return;
        this.setWorldPing(ev.x, ev.y, ev.z, `${ev.senderName}: ${ev.label}`, ev.kind, false);
      },
      onPlayerGrenade: (ev) => {
        const orig = new THREE.Vector3(ev.origin.x, ev.origin.y, ev.origin.z);
        const fwd = new THREE.Vector3(ev.forward.x, ev.forward.y, ev.forward.z);
        this.weapons.throwGrenade(ev.grenadeType, orig, fwd, ev.shooterName);
      },
      onKillfeed: (entry) => {
        const raw = entry as KillFeedEntry & { killerId?: string; victimId?: string };
        this.addKillfeedEntry({
          killerName: raw.killerName,
          killerIsPlayer: raw.killerId === this.lanLocalPlayerId,
          victimName: raw.victimName,
          victimIsPlayer: raw.victimId === this.lanLocalPlayerId,
          weaponName: raw.weaponName,
          headshot: raw.headshot,
        });
      },
      onMatchNuke: (ev) => {
        // Morto/espectador também assiste à cutscene (antes ficava sem ver a Nuke online)
        if (!this.isLanMatch || this.phase === 'LOBBY' || this.phase === 'VICTORY') return;
        const isBuyer = ev.buyerId === this.lanLocalPlayerId;
        const isAlly = isBuyer || (this.mode !== 'solo' && ev.teamId === this.lanLocalTeamId);
        const evacIds = Array.isArray(ev.evacIds) ? ev.evacIds : [];
        const pickup = new THREE.Vector3(ev.pickupX, ev.pickupY, ev.pickupZ);
        const escDir = new THREE.Vector3(Math.sin(ev.escapeAngle), 0, Math.cos(ev.escapeAngle)).normalize();
        this.startNukeCutscene(ev.buyerName, pickup, isBuyer, isAlly, ev.teamId, escDir, evacIds);
      },
      onMatchEnded: (ev) => {
        if (!this.isLanMatch) return;
        // TDM online: fim por placar. Mostra o resultado para os dois times.
        if (this.tdmArena) {
          const myTeam = this.lanLocalTeamId === 0 ? 0 : 1;
          const won = this.lastServerPlayers.some(
            (p) => ev.winnerIds.includes(p.id) && p.teamId === myTeam
          );
          this.endMatch(won, '', '');
          return;
        }
        const teamWon =
          this.mode !== 'solo' &&
          this.lastServerPlayers.some(
            (p) => ev.winnerIds.includes(p.id) && p.teamId === this.lanLocalTeamId
          );
        const iWon =
          this.lanLocalPlayerId !== null &&
          ev.winnerIds.includes(this.lanLocalPlayerId) &&
          this.phase !== 'ELIMINATED';

        // Finaliza a cutscene da Nuke para TODOS (inclusive mortos/espectadores),
        // liberando a tela de resultado; quem venceu mantém o selo de vitória nuclear.
        if (this.nukeSeq) {
          this.nukeSeq.finished = true;
          if (iWon || teamWon) this.nukeVictory = true;
          this.resetNukeSequence();
          this.emitHudSnapshot();
        }

        // Espectador: encerra mostrando o resultado do time (vitória se o aliado venceu)
        if (this.spectating) {
          this.spectating = false;
          this.spectateTargetId = null;
          this.spectateTargetName = '';
          this.endMatch(teamWon, this.killerName, this.killerWeapon);
          return;
        }

        if (iWon && this.phase !== 'VICTORY') {
          this.endMatch(true, '', '');
        }
      },
    });
  }

  public returnToLobby(): void {
    this.exitPointerLock();
    if (this.tdmArenaRoot) this.tdmArenaRoot.visible = false;
    this.world.setCollidersEnabledByTag('tdm', false);
    this.resetNukeSequence();
    this.nukeVictory = false;
    this.player.cancelGrapple(false);
    this.player.isAds = false;
    this.player.adsProgress = 0;
    this.player.inVehicleId = null;
    this.player.inVehicleSeat = null;
    this.clearPingBeacon();
    this.revivingTarget = null;
    this.revivingTimer = 0;
    this.botBeingRevivedState = null;
    this.player.hideAllPlayerModels();
    this.camera.fov = this.getBaseFov();
    this.camera.updateProjectionMatrix();
    this.zone.setVisible(false);
    this.lootMenuEntries.length = 0;
    this.lootMenuSelected = 0;
    this.nearLootItem = null;
    this.nearContainer = null;
    this.interactionPrompt = null;
    this.isLanMatch = false;
    this.resetKillCam();
    this.spectating = false;
    this.spectateTargetId = null;
    this.spectateTargetName = '';
    this.lastServerCreatures = [];
    // Nada de itens largados da partida anterior fica visível no lobby.
    this.loot.removeDroppedItems();
    this.loot.setWorldVisible(false);
    this.pendingLootClaims.clear();
    this.lanClient?.setMatchHandlers({});
    this.remotePlayers.clear();
    this.bots.clearBots();
    this.creatures.clear();
    this.clearTdmState();
    this.zone.setVisible(false);
    this.phase = 'LOBBY';
    // Reaplica o alcance curto do lobby e atualiza a sombra uma vez (cena parada)
    this.syncCameraFrustum();
    this.renderer.shadowMap.needsUpdate = true;
    this.planeActive = false;
    this.planeGroup.visible = false;
    this.vehicleCamActive = false;
    this.audio.updateVehicleEngine(false, 0);
    this.audio.updatePlaneEngine(false);
    this.audio.updateAirdropDescent(false);
    this.audio.stopSpatialLoops();
    this.modals = { inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false };
    const career = loadCareer();
    this.setLobbyAppearance(career.selectedSkinId, career.selectedCamoId);
    this.audio.startMenuMusic();
    this.emitHudSnapshot();
  }

  public setModals(next: Partial<ModalFlags>): void {
    this.modals = { ...this.modals, ...next };
    const anyModal = this.modals.inventoryOpen || this.modals.mapOpen || this.modals.paused || this.modals.shopOpen;
    if (anyModal) {
      this.exitPointerLock();
      this.mouseDownLeft = false;
      this.mobileFiring = false;
      this.player.isAds = false;
    } else if (
      !this.nukeSeq &&
      this.phase !== 'LOBBY' &&
      this.phase !== 'VICTORY' &&
      this.phase !== 'ELIMINATED'
    ) {
      this.requestPointerLock();
    }
    this.emitHudSnapshot();
  }

  public applySettings(next: GameSettings): void {
    this.settings = next;
    // Texturas procedurais/externas passam a respeitar o teto do novo perfil.
    gameAssets.setQuality(next.graphicsQuality);
    this.adaptiveResolution.reset();
    this.adaptiveResolution.setMaxScale(1);
    // Detalhe dos operadores acompanha o preset escolhido (afeta os bots da próxima partida).
    this.lowDetailAssets =
      this.deviceIsTouch ||
      this.deviceVeryLow ||
      this.deviceTier === 'low' ||
      next.graphicsQuality === 'potato' ||
      next.graphicsQuality === 'low';
    setOperatorLowDetail(this.lowDetailAssets);
    this.gamepad.setBindings(next.gamepadBindings);
    this.adaptivePerfTier = 0;
    this.lowFpsStreak = 0;
    this.highFpsStreak = 0;
    this.lastTierChangeMs = 0;
    this.audio.applySettings(next);

    // Qualidade de Sombras granular (off / low / medium / high)
    const defaultShadow: 'off' | 'low' | 'medium' | 'high' =
      next.graphicsQuality === 'potato' || next.graphicsQuality === 'low'
        ? 'off'
        : next.graphicsQuality === 'medium'
          ? 'low'
          : next.graphicsQuality === 'high'
            ? 'medium'
            : 'high';
    const shadowQ = next.shadowQuality ?? defaultShadow;
    // Celular: sem sombras dinâmicas em nenhum tier (fill-rate e draw calls extras).
    const mobileShadowAllowed = !this.deviceIsTouch;
    const effectiveShadowQ = this.deviceIsTouch && shadowQ !== 'off' ? 'low' : shadowQ;
    const shadowsOn = !this.isSoftwareGl && effectiveShadowQ !== 'off' && mobileShadowAllowed;
    const targetShadowRes =
      effectiveShadowQ === 'high'
        ? next.graphicsQuality === 'ultra'
          ? 4096
          : 2048
        : effectiveShadowQ === 'medium'
          ? 2048
          : 1024;
    const targetFrustum = effectiveShadowQ === 'high' ? 84 : effectiveShadowQ === 'medium' ? 68 : 52;

    this.renderer.shadowMap.enabled = shadowsOn;
    this.renderer.shadowMap.autoUpdate = false;
    // PCF suave custa mais por pixel no fragment shader; só o preset ALTO mantém o filtro suave.
    this.renderer.shadowMap.type =
      effectiveShadowQ === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.sunLight.castShadow = shadowsOn;
    if (shadowsOn) {
      if (this.currentShadowRes !== targetShadowRes) {
        this.currentShadowRes = targetShadowRes;
        this.sunLight.shadow.mapSize.set(targetShadowRes, targetShadowRes);
        if (this.sunLight.shadow.map) {
          this.sunLight.shadow.map.dispose();
          this.sunLight.shadow.map = null;
        }
      }
      this.sunLight.shadow.camera.left = -targetFrustum;
      this.sunLight.shadow.camera.right = targetFrustum;
      this.sunLight.shadow.camera.top = targetFrustum;
      this.sunLight.shadow.camera.bottom = -targetFrustum;
      this.sunLight.shadow.camera.updateProjectionMatrix();
      this.sunLight.shadow.bias = -0.00035;
      this.sunLight.shadow.normalBias = 0.03;
      this.renderer.shadowMap.needsUpdate = true;
    }

    // Água e vento na vegetação custam por pixel: desligados no modo sobrevivência
    if (this.waterUniforms) {
      this.waterUniforms.uWaterEffects.value =
        next.waterEffectsEnabled && !this.deviceVeryLow && !this.deviceWeakMobile ? 1.0 : 0.0;
    }
    if (this.windUniforms) {
      this.windUniforms.uWindStrength.value =
        next.windEnabled && !this.deviceVeryLow && !this.deviceWeakMobile ? 1.0 : 0.0;
    }
    // Clima: ciclo dinâmico dia/noite ou clima travado no preset escolhido
    this.dayCycle.enabled = next.dynamicWeather !== false;
    this.applyTimeOfDay(next.timeOfDay);
    this.postFx?.setAdaptiveBypass(false);
    this.postFx?.setDynamicDprScale(1.0);
    // Celular: teto de renderScale por tier, alinhado ao cap de DPR do boot.
    // O piso é 1.0 (pixel CSS = pixel de render): imagem nítida acima de tudo.
    const mobileRenderCap = this.deviceVeryLow
      ? 1.0
      : this.deviceTier === 'low'
        ? 1.25
        : this.deviceTier === 'mid'
          ? 1.5
          : 1.65;
    this.postFx?.applySettings(
      this.deviceIsTouch
        ? { ...next, renderScale: Math.min(next.renderScale ?? 1, mobileRenderCap) }
        : next
    );

    // Qualidade de Partículas granular
    const defaultPart: 'low' | 'medium' | 'high' =
      next.graphicsQuality === 'potato' || next.graphicsQuality === 'low'
        ? 'low'
        : next.graphicsQuality === 'medium'
          ? 'medium'
          : 'high';
    const partQ = next.particleQuality ?? defaultPart;
    this.particles?.setQualityScale(
      this.deviceVeryLow ? 0.2 : partQ === 'low' ? 0.38 : partQ === 'medium' ? 0.72 : 1.0
    );

    if (this.isSoftwareGl) {
      this.renderer.setPixelRatio(1);
    }

    const defaultView: 'near' | 'medium' | 'far' | 'ultra' =
      next.graphicsQuality === 'potato'
        ? 'near'
        : next.graphicsQuality === 'low' || next.graphicsQuality === 'medium'
          ? 'medium'
          : next.graphicsQuality === 'high'
            ? 'far'
            : 'ultra';
    const viewQ = next.viewDistance ?? defaultView;
    this.activeFogMult = viewQ === 'near' ? 1.45 : viewQ === 'medium' ? 1.18 : viewQ === 'far' ? 1.0 : 0.85;
    this.camera.fov = adaptFovToAspect(next.fov, this.camera.aspect);
    this.syncCameraFrustum();
    this.camera.updateProjectionMatrix();

    if (this.scene.fog && this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = this.getTargetFogDensity();
    }

    // Reaplica o tier adaptativo (tier 0) para que resolução dinâmica, sombras e
    // partículas acompanhem o novo preset imediatamente.
    this.adaptivePerfTier = 0;
    this.applyAdaptiveTier();
  }

  /**
   * Governador adaptativo em tempo real: rebaixa qualidade quando o aparelho não
   * sustenta o alvo — sem nunca ficar alternando de tier.
   *
   * Antes ele descia de tier com UMA amostra de 0,5 s (bastava um frame lento de
   * streaming/GC) e subia de volta 6 s depois; cada troca chama setPixelRatio e
   * realoca canvas/framebuffers, congelando 1-2 frames. O resultado era stuttering
   * constante mesmo com 60 FPS de média. Agora: só em gameplay, cooldown de 6 s
   * entre trocas, 2 amostras ruins para descer e degrau só desce (volta ao normal
   * ao trocar de mapa/ajustes), então o tier estabiliza e para de engasgar.
   */
  private updateAdaptivePerformance(): void {
    if (this.isSoftwareGl || this.phase === 'LOBBY') return;
    if (this.settings.adaptivePerformance === false) {
      if (this.adaptivePerfTier !== 0) {
        this.adaptivePerfTier = 0;
        this.applyAdaptiveTier();
      }
      return;
    }

    // Boot, avião, paraquedas e telas de fim têm picos que não dizem nada sobre o
    // desempenho em combate: mexer na qualidade ali só gerava engasgo à toa.
    if (this.phase !== 'GROUND' && this.phase !== 'SKYDIVE' && this.phase !== 'PARACHUTE') {
      this.lowFpsStreak = 0;
      this.highFpsStreak = 0;
      return;
    }

    const limit = this.settings.fpsLimit ?? 0;
    // Limiar mais tolerante no PC: evita rebaixar por picos curtos de combate.
    const targetFloor = limit === 30 ? 26 : this.deviceWeakMobile ? 40 : this.deviceIsTouch ? 46 : 42;
    // Trabalho real de CPU+GPU do frame (sem o tempo de espera do limitador).
    const spikeLimit = limit === 30 ? 40 : this.deviceWeakMobile ? 34 : this.deviceIsTouch ? 30 : 40;
    const gpuStalled = this.lastFrameTimeMs > spikeLimit;
    const nowMs = performance.now();

    // Cooldown entre mudanças: cada troca custa uma realocação de canvas + 1-2 frames.
    if (nowMs - this.lastTierChangeMs < 6000) {
      this.lowFpsStreak = 0;
      this.highFpsStreak = 0;
      return;
    }

    if (this.currentFps < targetFloor || gpuStalled) {
      this.highFpsStreak = 0;
      this.lowFpsStreak++;
      const veryBad = this.currentFps < targetFloor - 12;
      // 2 amostras (1 s) de FPS baixo para descer; 1 se estiver muito ruim.
      if (this.lowFpsStreak >= (veryBad ? 1 : 2) && this.adaptivePerfTier < 2) {
        this.adaptivePerfTier = veryBad ? 2 : this.adaptivePerfTier + 1;
        this.lowFpsStreak = 0;
        this.lastTierChangeMs = nowMs;
        this.applyAdaptiveTier();
      }
      return;
    }

    // Recuperação: se o FPS ficar bom por 4 medições seguidas, volta um degrau.
    this.lowFpsStreak = 0;
    this.highFpsStreak++;
    if (this.highFpsStreak >= 4 && this.adaptivePerfTier > 0 && nowMs - this.lastTierChangeMs >= 6000) {
      this.adaptivePerfTier--;
      this.highFpsStreak = 0;
      this.lastTierChangeMs = nowMs;
      this.applyAdaptiveTier();
    }
  }

  /**
   * Pré-compila os shaders dos efeitos de combate no voo do avião (tempo morto)
   * em vez de deixar para o primeiro tiro/explosão/ragdoll, quando a compilação
   * travava 1-2 frames exatamente no meio da briga.
   */
  private warmupCombatShaders(): void {
    if (this.isSoftwareGl || this.effectsWarmedUp) return;
    this.effectsWarmedUp = true;
    this.particles.setPoolsVisibleForCompile(true);
    try {
      this.renderer.compile(this.scene, this.camera);
    } finally {
      this.particles.resetPoolsVisibility();
    }
  }

  /** Volta a qualidade cheia no começo de cada partida (o tier aprende de novo). */
  private resetAdaptiveTier(): void {
    this.lastTierChangeMs = 0;
    this.lowFpsStreak = 0;
    this.highFpsStreak = 0;
    this.adaptiveResolution.reset();
    if (this.adaptivePerfTier !== 0) {
      this.adaptivePerfTier = 0;
      this.applyAdaptiveTier();
    } else {
      this.postFx?.setDynamicDprScale(1.0);
    }
  }

  /**
   * Resolução dinâmica: ajusta o DPR (renderer.setPixelRatio via PostProcessingManager)
   * para segurar 60 FPS (ou 30 FPS quando o limitador está em 30). A histerese do
   * AdaptiveResolutionController evita subir/descer a cada frame.
   */
  private updateDynamicResolution(stepSeconds: number): void {
    if (this.isSoftwareGl) return;
    if (this.settings.adaptivePerformance === false) {
      if (this.adaptiveResolution.scale !== 1) {
        this.adaptiveResolution.reset();
        this.postFx?.setDynamicDprScale(1.0);
      }
      return;
    }
    if (this.phase !== 'GROUND' && this.phase !== 'SKYDIVE' && this.phase !== 'PARACHUTE') return;
    const limit = this.settings.fpsLimit ?? 0;
    const targetFps = limit === 30 ? 30 : 60;
    const nextScale = this.adaptiveResolution.update(stepSeconds, this.currentFps, targetFps);
    if (nextScale !== null) {
      this.postFx?.setDynamicDprScale(nextScale);
    }
  }

  /**
   * Passo de atualização dos sistemas secundários (gás, loot, animais).
   * No PC roda todo frame; no celular acumula e roda a ~30 Hz com o delta real,
   * então a simulação continua idêntica e o custo de CPU cai pela metade.
   */
  private nextSubStep(delta: number): number | null {
    if (!this.deviceIsTouch) return delta;
    this.subStepAccum += delta;
    if (this.subStepAccum < 0.0275) return null;
    const d = this.subStepAccum;
    this.subStepAccum = 0;
    return d;
  }

  private applyAdaptiveTier(): void {
    const shadowQ =
      this.settings.shadowQuality ??
      (this.settings.graphicsQuality === 'potato' || this.settings.graphicsQuality === 'low'
        ? 'off'
        : this.settings.graphicsQuality === 'medium'
          ? 'low'
          : this.settings.graphicsQuality === 'high'
            ? 'medium'
            : 'high');
    const partQ =
      this.settings.particleQuality ??
      (this.settings.graphicsQuality === 'potato' || this.settings.graphicsQuality === 'low'
        ? 'low'
        : this.settings.graphicsQuality === 'medium'
          ? 'medium'
          : 'high');

    // Unisoc SC9863A: configuração base mais agressiva
    const isUnisoc = this.deviceIsUnisocSC9863A;

    if (this.adaptivePerfTier === 0) {
      this.postFx.setAdaptiveBypass(false);
      this.postFx.setDynamicDprScale(this.adaptiveResolution.setMaxScale(isUnisoc ? 0.9 : 1.0));
      this.sunLight.castShadow =
        !this.isSoftwareGl && shadowQ !== 'off' && !isUnisoc && !this.deviceIsTouch;
      this.renderer.shadowMap.enabled = this.sunLight.castShadow;
      this.particles.setQualityScale(
        isUnisoc
          ? 0.12
          : this.deviceVeryLow || this.deviceWeakMobile
          ? 0.18
          : this.deviceTier === 'low'
            ? 0.22
            : partQ === 'low'
              ? 0.38
              : partQ === 'medium'
                ? 0.72
                : 1.0
      );
      this.syncCameraFrustum();
      return;
    }

    if (this.adaptivePerfTier === 1) {
      // Tier 1: desativa EffectComposer (zera fila GPU / input lag) + reduz resolução e culling em solo
      this.postFx.setAdaptiveBypass(true);
      this.postFx.setDynamicDprScale(
        this.adaptiveResolution.setMaxScale(
          isUnisoc ? 0.9 : this.deviceWeakMobile ? 0.85 : this.deviceIsTouch ? 0.95 : 0.82
        )
      );
      this.particles.setQualityScale(isUnisoc ? 0.15 : 0.5);
      this.syncCameraFrustum();
      return;
    }

    // Tier 2: modo ultra-leve automático para dispositivos fracos ou picos de combate
    this.postFx.setAdaptiveBypass(true);
    this.postFx.setDynamicDprScale(
      this.adaptiveResolution.setMaxScale(
        isUnisoc ? 0.85 : this.deviceWeakMobile ? 0.72 : this.deviceIsTouch ? 0.88 : 0.75
      )
    );
    this.sunLight.castShadow = false;
    this.renderer.shadowMap.enabled = false;
    this.particles.setQualityScale(isUnisoc ? 0.1 : this.deviceWeakMobile ? 0.14 : 0.32);
    this.syncCameraFrustum();
  }

  /** Alcance base da câmera antes do recorte específico de celular */
  private getBaseFarDistance(): number {
    return this.deviceIsUnisocSC9863A
      ? 340
      : this.deviceVeryLow
        ? 360
        : this.settings.graphicsQuality === 'potato'
          ? 560
          : this.settings.graphicsQuality === 'low'
            ? 680
            : this.settings.graphicsQuality === 'medium'
              ? 860
              : this.settings.graphicsQuality === 'high'
                ? 1080
                : 1350;
  }

  /**
   * Qualidade usada para CONSTRUIR o mundo. No celular o preset escolhido é rebaixado
   * (nunca "high/ultra"): evita 1050 árvores, 2100 tufos e 580 arbustos de uma vez.
   */
  private getBuildQuality(): GraphicsQuality {
    const q = this.settings.graphicsQuality;
    if (!this.deviceIsTouch) return q;
    if (this.deviceVeryLow) return 'potato';
    if (this.deviceWeakMobile) return 'potato';
    if (this.deviceTier === 'high') return q === 'low' || q === 'potato' ? q : 'medium';
    return q === 'potato' ? 'potato' : 'low';
  }

  private getGroundBaseFar(): number {
    const defaultView: 'near' | 'medium' | 'far' | 'ultra' =
      this.settings.graphicsQuality === 'potato'
        ? 'near'
        : this.settings.graphicsQuality === 'low' || this.settings.graphicsQuality === 'medium'
          ? 'medium'
          : this.settings.graphicsQuality === 'high'
            ? 'far'
            : 'ultra';
    if (this.deviceIsUnisocSC9863A) return 340;
    if (this.deviceVeryLow) return 360;
    const viewQ = this.settings.viewDistance ?? defaultView;
    const base = viewQ === 'near' ? 720 : viewQ === 'medium' ? 960 : viewQ === 'far' ? 1280 : 1600;
    // TDM: arena fechada de ~96 m — não precisa desenhar a cidade inteira a 1,6 km.
    // O corte de 320 m também limita o culling do mapa (menos draw calls no modo).
    if (this.tdmArena) return Math.min(base, 320);
    if (!this.deviceIsTouch) return base;
    // Celular fraco (Helio P80/G80-class): alcance curto para cortar draw calls.
    if (this.deviceWeakMobile) return Math.min(base, 420);
    // Celular: alcance curto (o fog esconde o corte e a GPU agradece)
    const mobileCap =
      this.deviceTier === 'low' ? 620 : this.deviceTier === 'mid' ? 760 : 900;
    return Math.min(base, mobileCap);
  }

  private getAirborneViewMode(): 'none' | 'plane' | 'helicopter' {
    if (this.phase === 'PLANE' || this.phase === 'SKYDIVE' || this.phase === 'PARACHUTE') {
      return 'plane';
    }
    if (this.player?.inVehicleId) {
      const veh = this.vehicles?.vehicles.find((v) => v.id === this.player.inVehicleId);
      if (veh?.type === 'helicopter') return 'helicopter';
    }
    return 'none';
  }

  /**
   * Culling por frustum + distância do mapa instanciado (prédios, árvores, rochas,
   * arbustos, tufos). O controlador existia no MapBuilder mas nunca era chamado:
   * todo cluster ficava visível em detalhe máximo, atrás do jogador e a 500 m de
   * distância. É o maior desperdício de draw calls do jogo no celular.
   */
  private updateMapVisibility(): void {
    const ctrl = this.mapController;
    if (!ctrl || this.nukeSeq) return;
    // Celular: atualiza em frames alternados. Os chunks se movem devagar na tela e
    // alternar corta metade do custo de CPU sem nenhum popping perceptível.
    this.mapCullTick++;
    if (this.deviceIsTouch && (this.mapCullTick & 1) === 1) return;
    this.camera.updateMatrixWorld();
    this.mapProjScreen.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    this.mapFrustum.setFromProjectionMatrix(this.mapProjScreen);
    const aerial = this.getAirborneViewMode() !== 'none';
    const altitude = Math.max(0, this.camera.position.y);
    // Usa o far real da câmera (sem encolher): nada sumiria antes do plano de corte e,
    // como o que está além dele já é descartado pelo frustum, isso não custa draw calls.
    const maxDist = this.camera.far * (aerial ? 1.05 : 1);
    ctrl.updateVisibility(
      this.camera,
      this.camera.position,
      this.mapFrustum,
      maxDist,
      aerial,
      altitude
    );
  }

  private getTargetFogDensity(): number {
    const airMode = this.getAirborneViewMode();
    if (airMode === 'none') {
      return this.baseFogDensity * this.activeFogMult;
    }
    const aerialScale = airMode === 'plane' ? 0.48 : 0.58;
    return Math.max(0.00044, this.baseFogDensity * this.activeFogMult * aerialScale);
  }

  private syncCameraFrustum(): void {
    if (this.nukeSeq) return;
    const airMode = this.getAirborneViewMode();
    let desiredFar: number;
    let desiredNear: number;
    if (airMode !== 'none') {
      // No avião, salto/paraquedas e helicóptero (viewmodel oculto): amplia frustum para cobrir toda a ilha + oceano e aumenta near para eliminar z-fighting
      desiredFar = 4800;
      desiredNear = airMode === 'plane' ? 1.0 : 0.65;
    } else {
      const baseFar = this.getGroundBaseFar();
      // Lobby: a vitrine fica a poucos metros do centro da cidade. Sem este corte o
      // menu desenhava o mapa inteiro (~4000 draw calls) e ia para menos de 30 FPS,
      // mesmo em placa de vídeo forte. 280 m cobre a cidade ao fundo.
      desiredFar = this.phase === 'LOBBY' ? Math.min(baseFar, 280) : baseFar;
      // Mantém near em 0.08m no solo/montanhas/telhados para que nenhuma arma, coronha ou mira em 1ª pessoa seja cortada
      desiredNear = 0.08;
    }
    if (
      Math.abs(this.camera.far - desiredFar) > 0.5 ||
      Math.abs(this.camera.near - desiredNear) > 0.005
    ) {
      this.camera.near = desiredNear;
      this.camera.far = desiredFar;
      this.camera.updateProjectionMatrix();
    }
  }

  public setMapPing(x: number, z: number): void {
    const y = groundHeightAt(x, z);
    this.setWorldPing(x, y, z, 'POSIÇÃO MARCADA', 'location', true);
  }

  private clearPingBeacon(): void {
    this.pingPos = null;
    if (this.pingBeaconGroup) {
      this.pingBeaconGroup.visible = false;
    }
  }

  private setWorldPing(
    x: number,
    y: number,
    z: number,
    label: string,
    kind: 'enemy' | 'location',
    broadcastLan: boolean
  ): void {
    this.pingPos = { x, y, z, label, kind, ttl: 14 };
    if (!this.pingBeaconGroup) {
      const grp = new THREE.Group();
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 26, 12), beamMat);
      beam.position.y = 13;
      beam.name = 'pingBeam';
      grp.add(beam);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.65, 1.05, 24), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.18;
      ring.name = 'pingRing';
      grp.add(ring);

      this.scene.add(grp);
      this.pingBeaconGroup = grp;
    }

    const colHex = kind === 'enemy' ? 0xef4444 : 0xf59e0b;
    this.pingBeaconGroup.visible = true;
    this.pingBeaconGroup.position.set(x, y, z);
    this.pingBeaconGroup.children.forEach((ch) => {
      const mesh = ch as THREE.Mesh;
      if (mesh.material && 'color' in mesh.material) {
        (mesh.material as THREE.MeshBasicMaterial).color.setHex(colHex);
      }
    });

    this.audio.playPickup(kind === 'enemy');
    if (broadcastLan && this.isLanMatch && this.lanClient) {
      this.lanClient.send({
        type: 'player:ping',
        x,
        y,
        z,
        label,
        kind,
      });
    }
    this.emitHudSnapshot();
  }

  private triggerTacticalPing(): void {
    if (this.phase === 'LOBBY' || this.phase === 'VICTORY' || this.phase === 'ELIMINATED') return;
    this.player.syncCameraQuaternionImmediate();
    const camPos = this.camera.position.clone();
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const minStart = this.player.inVehicleId ? 3.2 : this.player.isThirdPerson ? 2.2 : 0.4;
    const rayStart = camPos.clone().addScaledVector(camFwd, minStart);
    const maxDist = 850;

    const worldHit = this.world.raycastWorld(rayStart, camFwd, maxDist);
    let bestDist = worldHit.hit ? worldHit.distance : 260;
    let hitKind: 'enemy' | 'location' = 'location';
    let hitLabel = 'POSIÇÃO MARCADA';

    const camHorizSq = camFwd.x * camFwd.x + camFwd.z * camFwd.z;
    if (camHorizSq > 1e-6) {
      for (let i = 0; i < this.bots.bots.length; i++) {
        const bot = this.bots.bots[i];
        if (bot.state === 'DEAD' || bot.state === 'DYING' || bot.state === 'PLANE' || bot.isTeammate) continue;
        const ox = rayStart.x - bot.position.x;
        const oz = rayStart.z - bot.position.z;
        const b = ox * camFwd.x + oz * camFwd.z;
        const c = ox * ox + oz * oz - 1.35 * 1.35;
        const disc = b * b - camHorizSq * c;
        if (disc < 0) continue;
        const tHit = (-b - Math.sqrt(disc)) / camHorizSq;
        if (tHit > 0 && tHit < bestDist + 2.0) {
          const hitY = rayStart.y + camFwd.y * tHit;
          if (hitY >= bot.position.y - 0.8 && hitY <= bot.position.y + 2.5) {
            bestDist = tHit;
            hitKind = 'enemy';
            hitLabel = `INIMIGO: ${bot.name}`;
          }
        }
      }

      if (this.isLanMatch) {
        for (let i = 0; i < this.lastServerPlayers.length; i++) {
          const rp = this.lastServerPlayers[i];
          if (!rp.alive || rp.id === this.lanLocalPlayerId || rp.phase === 'PLANE') continue;
          if (this.mode !== 'solo' && rp.teamId === this.lanLocalTeamId) continue;
          const ox = rayStart.x - rp.x;
          const oz = rayStart.z - rp.z;
          const b = ox * camFwd.x + oz * camFwd.z;
          const c = ox * ox + oz * oz - 1.35 * 1.35;
          const disc = b * b - camHorizSq * c;
          if (disc < 0) continue;
          const tHit = (-b - Math.sqrt(disc)) / camHorizSq;
          if (tHit > 0 && tHit < bestDist + 2.0) {
            const hitY = rayStart.y + camFwd.y * tHit;
            if (hitY >= rp.y - 0.8 && hitY <= rp.y + 2.5) {
              bestDist = tHit;
              hitKind = 'enemy';
              hitLabel = `INIMIGO: ${rp.name}`;
            }
          }
        }
      }

      for (let i = 0; i < this.creatures.creatures.length; i++) {
        const cr = this.creatures.creatures[i];
        if (!cr.alive) continue;
        const rad = cr.spec.radius + 0.9;
        const ox = rayStart.x - cr.position.x;
        const oz = rayStart.z - cr.position.z;
        const b = ox * camFwd.x + oz * camFwd.z;
        const c = ox * ox + oz * oz - rad * rad;
        const disc = b * b - camHorizSq * c;
        if (disc < 0) continue;
        const tHit = (-b - Math.sqrt(disc)) / camHorizSq;
        if (tHit > 0 && tHit < bestDist + 2.0) {
          const hitY = rayStart.y + camFwd.y * tHit;
          if (hitY >= cr.position.y - 0.8 && hitY <= cr.position.y + cr.spec.bodyHeight + 1.0) {
            bestDist = tHit;
            hitKind = 'enemy';
            hitLabel = `AMEAÇA: ${cr.spec.name}`;
          }
        }
      }
    }

    const hitPt = rayStart.clone().addScaledVector(camFwd, Math.max(2, bestDist));
    const groundY = groundHeightAt(hitPt.x, hitPt.z);
    if (!worldHit.hit && hitKind === 'location') {
      hitPt.y = groundY;
    } else {
      hitPt.y = Math.max(groundY, hitPt.y);
    }

    // Ping em loot no chão: o aliado bot mais próximo vai buscar e pegar o item marcado.
    if (!this.isLanMatch && this.mode !== 'solo' && this.phase === 'GROUND' && hitKind !== 'enemy') {
      let markedItem: LootItem | null = null;
      let bestMarkSq = 3.2 * 3.2;
      for (let i = 0; i < this.loot.items.length; i++) {
        const it = this.loot.items[i];
        if (it.pickedUp) continue;
        if (Math.abs(it.position.y - hitPt.y) > 2.8) continue;
        const dx = it.position.x - hitPt.x;
        const dz = it.position.z - hitPt.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestMarkSq) {
          bestMarkSq = dSq;
          markedItem = it;
        }
      }
      const marked = markedItem;
      if (marked) {
        const mates = this.bots
          .getTeammates()
          .filter(
            (m) =>
              m.state !== 'DEAD' &&
              m.state !== 'DYING' &&
              m.state !== 'DOWNED' &&
              m.state !== 'PLANE' &&
              !m.carriedByPlayer
          );
        let bestMate: (typeof mates)[number] | null = null;
        let bestDistSq = Infinity;
        for (let i = 0; i < mates.length; i++) {
          const dSq = mates[i].position.distanceToSquared(marked.position);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestMate = mates[i];
          }
        }
        if (bestMate && this.bots.orderLootPickup(bestMate.id, marked.id)) {
          hitLabel = `${marked.name} · ${bestMate.name} vai pegar`;
        }
      }
    }

    this.setWorldPing(hitPt.x, hitPt.y, hitPt.z, hitLabel, hitKind, true);
    // Com pet ativo, o botão do meio marca o destino para onde o pet deve ir.
    if (this.creatures.hasPet()) {
      if (this.isLanMatch && this.lanClient) {
        this.lanClient.send({ type: 'pet:command', x: hitPt.x, z: hitPt.z });
      } else {
        this.creatures.commandPet(hitPt.x, hitPt.z);
      }
    }
  }

  public useConsumableFromUI(kind: ConsumableType): void {
    // Carne com Osso: segurar/guardar na mão (não cura, não consome ao segurar).
    if (kind === 'meat_bone') {
      if (this.player.inventory.consumables.meat_bone > 0) {
        this.holdingMeat = !this.holdingMeat;
        this.player.setHoldingMeat(this.holdingMeat);
        this.audio.playPickup(this.holdingMeat);
        this.updateInteractionPrompt();
        this.hudAccum = 0;
        this.emitHudSnapshot();
      }
      return;
    }
    if (
      kind === 'boss_speed' ||
      kind === 'boss_jump' ||
      kind === 'boss_aim' ||
      kind === 'boss_dash' ||
      kind === 'boss_quake' ||
      kind === 'boss_steel' ||
      kind === 'boss_pulse' ||
      kind === 'boss_steam' ||
      kind === 'grapple'
    )
      return;
    this.player.startHealing(kind);
  }

  public selectWeaponSlot(slot: 0 | 1 | 2): void {
    if (this.player.inventory.weapons[slot]) {
      this.weapons.cancelReload();
      this.weapons.resetSprayState();
      this.player.inventory.activeSlot = slot;
      this.player.triggerWeaponEquip();
      this.emitHudSnapshot();
    }
  }

  public selectGrenadeType(type: GrenadeType): void {
    this.player.inventory.activeGrenade = type;
  }

  public transferAttachment(fromSlot: 0 | 1, att: AttachmentType): void {
    const res = this.loot.transferAttachment(this.player.inventory, fromSlot, att);
    if (res.ok) {
      this.audio.playPickup(false);
      this.emitHudSnapshot();
    }
  }

  private getInventoryDropPosition(): THREE.Vector3 {
    const yaw = this.player.yaw;
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const jitter = (Math.random() - 0.5) * 0.9;
    const dist = 1.45 + Math.random() * 0.65;
    const x = this.player.position.x + fwdX * dist + fwdZ * jitter;
    const z = this.player.position.z + fwdZ * dist - fwdX * jitter;
    const y = Math.max(WATER_LEVEL + 0.05, groundHeightAt(x, z)) + 0.04;
    return new THREE.Vector3(x, y, z);
  }

  private broadcastDroppedLoot(item?: LootItem): void {
    if (!this.isLanMatch || !this.lanClient || !item) return;
    this.lanClient.send({
      type: 'loot:drop',
      item: {
        id: item.id,
        kind: item.kind,
        name: item.name,
        rarity: item.rarity,
        x: item.position.x,
        y: item.position.y,
        z: item.position.z,
        weapon: item.weapon
          ? {
              uid: item.weapon.uid,
              defId: item.weapon.defId,
              rarity: item.weapon.rarity,
              ammoInMag: item.weapon.ammoInMag,
              attachments: [...item.weapon.attachments],
            }
          : undefined,
        ammoType: item.ammoType,
        amount: item.amount,
        consumableType: item.consumableType,
        grenadeType: item.grenadeType,
        attachmentType: item.attachmentType,
      },
    });
  }

  public swapWeaponSlots(): { ok: boolean; msg: string } {
    const res = this.loot.swapWeaponSlots(this.player.inventory);
    if (res.ok) {
      this.weapons.cancelReload();
      this.weapons.resetSprayState();
      this.player.triggerWeaponEquip();
      this.audio.playPickup(false);
      this.emitHudSnapshot();
    }
    return res;
  }

  public dropWeaponFromSlot(slot: 0 | 1): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') {
      return { ok: false, msg: 'Disponível apenas no solo.' };
    }
    const prevActive = this.player.inventory.activeSlot;
    const res = this.loot.dropWeaponSlot(
      this.player.inventory,
      slot,
      this.getInventoryDropPosition()
    );
    if (res.ok) {
      if (res.droppedItem) this.broadcastDroppedLoot(res.droppedItem);
      if (prevActive === slot) {
        this.weapons.cancelReload();
        this.weapons.resetSprayState();
        this.player.triggerWeaponEquip();
      }
      this.audio.playPickup(false);
      this.emitHudSnapshot();
    }
    return res;
  }

  public dropAttachmentFromSlot(slot: 0 | 1, att: AttachmentType): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') {
      return { ok: false, msg: 'Disponível apenas no solo.' };
    }
    const res = this.loot.dropAttachment(
      this.player.inventory,
      slot,
      att,
      this.getInventoryDropPosition()
    );
    if (res.ok) {
      if (res.droppedItem) this.broadcastDroppedLoot(res.droppedItem);
      this.audio.playPickup(false);
      this.emitHudSnapshot();
    }
    return res;
  }

  private applyBossBuff(buff: BossBuff): void {
    const inv = this.player.inventory;
    const keys: ConsumableType[] = [
      'boss_speed',
      'boss_jump',
      'boss_aim',
      'boss_dash',
      'boss_quake',
      'boss_steel',
      'boss_pulse',
      'boss_steam',
    ];
    for (const k of keys) inv.consumables[k] = 0;
    this.player.hasBossSpeed = false;
    this.player.hasBossJump = false;
    this.player.hasBossAim = false;
    this.player.hasBossDash = false;
    this.player.hasBossQuake = false;
    this.player.hasBossSteel = false;
    this.player.hasBossPulse = false;
    this.player.hasBossSteam = false;
    this.player.bossSpeedTimer = 0;
    this.player.bossJumpTimer = 0;
    this.player.bossAimTimer = 0;
    this.player.bossSteelTimer = 0;
    const buffToKey: Record<BossBuff, ConsumableType> = {
      speed: 'boss_speed',
      jump: 'boss_jump',
      aim: 'boss_aim',
      dash: 'boss_dash',
      quake: 'boss_quake',
      steel: 'boss_steel',
      pulse: 'boss_pulse',
      steam: 'boss_steam',
    };
    const key = buffToKey[buff];
    if (!key) return;
    inv.consumables[key] = 1;
    if (buff === 'speed') this.player.hasBossSpeed = true;
    else if (buff === 'jump') this.player.hasBossJump = true;
    else if (buff === 'aim') this.player.hasBossAim = true;
    else if (buff === 'dash') this.player.hasBossDash = true;
    else if (buff === 'quake') this.player.hasBossQuake = true;
    else if (buff === 'steel') this.player.hasBossSteel = true;
    else if (buff === 'pulse') this.player.hasBossPulse = true;
    else if (buff === 'steam') this.player.hasBossSteam = true;
  }

  public dropConsumableFromInventory(kind: ConsumableType, amount = 1): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') {
      return { ok: false, msg: 'Disponível apenas no solo.' };
    }
    const res = this.loot.dropConsumable(
      this.player.inventory,
      kind,
      amount,
      this.getInventoryDropPosition()
    );
    if (res.ok) {
      if (res.droppedItem) this.broadcastDroppedLoot(res.droppedItem);
      this.audio.playPickup(false);
      if (kind.startsWith('boss_') && (this.player.inventory.consumables[kind] || 0) <= 0) {
        if (kind === 'boss_speed') this.player.hasBossSpeed = false;
        else if (kind === 'boss_jump') this.player.hasBossJump = false;
        else if (kind === 'boss_aim') this.player.hasBossAim = false;
        else if (kind === 'boss_dash') this.player.hasBossDash = false;
        else if (kind === 'boss_quake') this.player.hasBossQuake = false;
        else if (kind === 'boss_steel') this.player.hasBossSteel = false;
        else if (kind === 'boss_pulse') this.player.hasBossPulse = false;
        else if (kind === 'boss_steam') this.player.hasBossSteam = false;
      }
      this.emitHudSnapshot();
    }
    return res;
  }

  public dropGrenadeFromInventory(kind: GrenadeType, amount = 1): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') {
      return { ok: false, msg: 'Disponível apenas no solo.' };
    }
    const res = this.loot.dropGrenade(
      this.player.inventory,
      kind,
      amount,
      this.getInventoryDropPosition()
    );
    if (res.ok) {
      if (res.droppedItem) this.broadcastDroppedLoot(res.droppedItem);
      this.audio.playPickup(false);
      this.emitHudSnapshot();
    }
    return res;
  }

  public dropAmmoFromInventory(ammoType: AmmoType, amount?: number): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') {
      return { ok: false, msg: 'Disponível apenas no solo.' };
    }
    const defaultStack =
      ammoType === 'rocket' ? 3 : ammoType === '40mm' ? 6 : ammoType === '50cal' ? 10 : ammoType === '12g' ? 12 : 30;
    const res = this.loot.dropAmmo(
      this.player.inventory,
      ammoType,
      amount ?? defaultStack,
      this.getInventoryDropPosition()
    );
    if (res.ok) {
      if (res.droppedItem) this.broadcastDroppedLoot(res.droppedItem);
      this.audio.playPickup(false);
      this.emitHudSnapshot();
    }
    return res;
  }

  public dropCashFromInventory(amount?: number): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') {
      return { ok: false, msg: 'Disponível apenas no solo.' };
    }
    const cur = Math.max(0, Math.floor(this.player.cash));
    if (cur <= 0) return { ok: false, msg: 'Sem dinheiro para dropar.' };
    const dropAmt = amount === undefined ? cur : Math.max(1, Math.min(cur, Math.floor(amount)));
    const res = this.loot.dropCash(cur, dropAmt, this.getInventoryDropPosition());
    if (res.ok && res.droppedItem) {
      this.player.cash -= res.droppedAmount ?? 0;
      this.broadcastDroppedLoot(res.droppedItem);
      this.audio.playPickup(false);
      this.emitHudSnapshot();
    }
    return { ok: res.ok, msg: res.msg };
  }

  public buyFromShop(item: 'revive' | 'uav' | 'drop' | 'ammo' | 'nuke'): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') {
      return { ok: false, msg: 'Disponível apenas após cair no mapa.' };
    }
    if (this.nukeSeq) {
      return { ok: false, msg: 'Bomba Nuclear já ativada!' };
    }
    const price = SHOP_PRICES[item];
    if (this.player.cash < price) {
      return { ok: false, msg: `Dinheiro insuficiente ($${price.toLocaleString()}).` };
    }

    if (item === 'revive') {
      if (this.mode === 'solo') {
        return { ok: false, msg: 'Disponível apenas para reviver aliado em Duos ou Squad.' };
      }
      if (this.isLanMatch && this.lanClient) {
        const lanMates = this.lastServerPlayers.filter(
          (p) => p.id !== this.lanLocalPlayerId && p.teamId === this.lanLocalTeamId && (!p.alive || p.isDowned)
        );
        if (lanMates.length === 0) {
          return { ok: false, msg: 'Seus aliados já estão ativos em combate!' };
        }
        this.player.cash -= price;
        lanMates.forEach((lm) => {
          this.lanClient!.send({ type: 'player:revive', targetId: lm.id, shop: true });
        });
        this.audio.playPickup(true);
        this.emitHudSnapshot();
        return {
          ok: true,
          msg:
            lanMates.length > 1
              ? `${lanMates.length} aliados reimplantados ao seu lado!`
              : `${lanMates[0].name} reimplantado ao seu lado!`,
        };
      }
      const revived = this.bots.reviveTeammateNear(this.player.position);
      if (!revived) {
        return { ok: false, msg: 'Todos os aliados já estão vivos no combate!' };
      }
      this.player.cash -= price;
      this.audio.playPickup(true);
      this.emitHudSnapshot();
      return { ok: true, msg: 'Aliado(s) reimplantado(s) de paraquedas!' };
    }

    if (item === 'uav') {
      this.player.cash -= price;
      this.player.uavTimer = 35;
      this.audio.playPickup(true);
      this.emitHudSnapshot();
      return { ok: true, msg: 'VANT ativo por 35s!' };
    }

    if (item === 'ammo') {
      const inv = this.player.inventory;
      // Apenas as munições dos calibres das armas que o jogador realmente carrega.
      const carriedAmmoTypes = new Set<AmmoType>();
      for (const slot of [0, 1, 2] as const) {
        const w = inv.weapons[slot];
        if (!w || w.defId === 'combat_knife') continue;
        const def = WEAPONS[w.defId];
        if (!def || def.magSize <= 0) continue;
        carriedAmmoTypes.add(def.ammoType);
      }
      if (carriedAmmoTypes.size === 0) {
        return { ok: false, msg: 'Nenhuma arma equipada para reabastecer.' };
      }

      this.player.cash -= price;
      const ammoCaps: Record<AmmoType, number> = {
        '9mm': 450,
        '556': 450,
        '762': 450,
        '12g': 120,
        '50cal': 90,
        rocket: 18,
        '40mm': 48,
      };
      const ammoAdd: Record<AmmoType, number> = {
        '9mm': 150,
        '556': 150,
        '762': 150,
        '12g': 36,
        '50cal': 30,
        rocket: 4,
        '40mm': 12,
      };
      for (const at of carriedAmmoTypes) {
        inv.ammo[at] = Math.min(ammoCaps[at], (inv.ammo[at] || 0) + ammoAdd[at]);
      }

      for (const slot of [0, 1] as const) {
        const w = inv.weapons[slot];
        if (!w || w.defId === 'combat_knife') continue;
        const def = WEAPONS[w.defId];
        if (!def || def.magSize <= 0) continue;
        const maxMag = w.attachments.includes('extended_mag')
          ? Math.round(def.magSize * 1.35)
          : def.magSize;
        w.ammoInMag = maxMag;
      }

      this.weapons.cancelReload();
      this.audio.playPickup(true);
      this.emitHudSnapshot();
      const names = [...carriedAmmoTypes].join(', ').toUpperCase();
      return { ok: true, msg: `Munição reabastecida: ${names}.` };
    }

    if (item === 'nuke') {
      if (this.player.isDowned) {
        return { ok: false, msg: 'Não é possível ativar a Nuke estando abatido.' };
      }
      this.player.cash -= price;
      this.modals = { inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false };
      this.exitPointerLock();
      this.audio.playPickup(true);

      if (this.isLanMatch && this.lanClient) {
        this.lanClient.send({ type: 'player:nuke' });
        this.emitHudSnapshot();
        return { ok: true, msg: 'NUKE ATIVADA! Helicóptero de extração a caminho!' };
      }

      const pickup = this.player.position.clone();
      const dSq = pickup.x * pickup.x + pickup.z * pickup.z;
      const escDir =
        dSq > 25
          ? new THREE.Vector3(pickup.x, 0, pickup.z).normalize()
          : new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw)).normalize();
      this.startNukeCutscene('Você', pickup, true, true, 0, escDir);
      this.emitHudSnapshot();
      return { ok: true, msg: 'NUKE ATIVADA! Helicóptero de extração a caminho!' };
    }

    // drop
    this.player.cash -= price;
    this.loot.spawnPurchasedAirdrop(this.player.position.x, this.player.position.z);
    this.audio.playPickup(true);
    this.emitHudSnapshot();
    return { ok: true, msg: 'Drop Tático a caminho da sua posição!' };
  }

  public requestPointerLock(): void {
    const canvas = this.renderer.domElement;
    if (!canvas || document.pointerLockElement === canvas) return;
    const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (ua && !ua.isActive) return;
    try {
      const req = canvas.requestPointerLock as unknown as ((opts?: { unadjustedMovement?: boolean }) => Promise<void> | void) | undefined;
      const maybePromise = req?.call(canvas, { unadjustedMovement: true });
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Fallback caso o navegador/sistema rejeite unadjustedMovement
          try {
            const fb = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
            if (fb && typeof fb.catch === 'function') {
              fb.catch(() => {
                this.pointerLocked = false;
              });
            }
          } catch {
            this.pointerLocked = false;
          }
        });
      }
    } catch {
      try {
        canvas.requestPointerLock?.();
      } catch {
        this.pointerLocked = false;
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignora caso o contexto não possua lock ativo
      }
    }
  }

  private bindEvents(): void {
    const canvas = this.renderer.domElement;

    // Perda/restauração do contexto WebGL (driver reiniciou, GPU ocupada, suspensão...).
    // Handlers nomeados para poder removê-los no dispose().
    canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    canvas.addEventListener('mousedown', (e) => {
      if (this.phase === 'LOBBY' || this.phase === 'VICTORY' || this.phase === 'ELIMINATED') return;
      const anyModal = this.modals.inventoryOpen || this.modals.mapOpen || this.modals.paused || this.modals.shopOpen;
      if (anyModal) return;

      this.audio.init();
      // Aplica a mira mais recente antes de qualquer ação do clique (tiro/ping/ADS)
      this.flushPendingLook();
      if (!this.pointerLocked) {
        this.requestPointerLock();
      }

      if (e.button === 0) {
        this.mouseDownLeft = true;
        if (
          this.phase === 'GROUND' &&
          !this.player.isDowned &&
          (!this.player.inVehicleId || this.player.inVehicleSeat !== 'driver')
        ) {
          this.firePlayerWeapon();
        }
      } else if (e.button === 1) {
        e.preventDefault();
        this.triggerTacticalPing();
      } else if (e.button === 2) {
        if (
          this.phase === 'GROUND' &&
          !this.player.isDowned &&
          (!this.player.inVehicleId || this.player.inVehicleSeat !== 'driver') &&
          !this.player.isAds
        ) {
          this.player.isAds = true;
          // HUD atualiza no próximo tick: não bloqueia o handler do mouse com uma re-render do React
          this.requestHudRefresh();
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDownLeft = false;
      if (e.button === 2 && this.player.isAds) {
        this.player.isAds = false;
        this.requestHudRefresh();
      }
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    if ('onpointerrawupdate' in window) {
      window.addEventListener('pointerrawupdate', this.handlePointerRawUpdate as EventListener);
    }
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('wheel', this.handleWheel, { passive: true });
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('pointerlockerror', this.handlePointerLockError);
  }

  /**
   * Contexto WebGL perdido. `preventDefault()` avisa o navegador que queremos o
   * contexto de volta. O loop continua rodando (sem desenhar) e o jogo volta sozinho
   * quando o evento "webglcontextrestored" chegar.
   */
  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    if (this.contextLost) return;
    this.contextLost = true;
    this.onContextLostCb(true);
    console.warn('[GPU] Contexto gráfico perdido. O jogo continua simulado e volta a desenhar ao restaurar.');
  };

  /** Contexto WebGL restaurado: recria o que foi perdido e retoma o desenho. */
  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.recoverGraphicsContext();
    this.onContextLostCb(false);
    console.info('[GPU] Contexto gráfico restaurado.');
  };

  /** Reconstroi o que morre junto com o contexto WebGL: pós-processamento, sombras e shaders. */
  private recoverGraphicsContext(): void {
    try {
      this.postFx?.resetAfterContextRestore();
    } catch (err) {
      console.warn('[GPU] Falha ao recriar o pós-processamento:', err);
    }
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    // Permite que os shaders de combate sejam pré-aquecidos de novo.
    this.effectsWarmedUp = false;
    // Descarta o tempo parado durante a perda do contexto.
    this.clock.getDelta();
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.postFx.setSize(w, h);
    if (!this.isSoftwareGl) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // Se falhar, os shaders recompilam sozinhos no próximo desenho.
      }
    }
  }

  private handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    if (!this.pointerLocked) {
      this.rawPointerSeen = false;
      this.pendingLookX = 0;
      this.pendingLookY = 0;
      this.keys.clear();
      this.mouseDownLeft = false;
      this.player.isAds = false;
      if (!this.player.isSliding && this.player.stance === 'crouch') {
        this.player.stance = 'stand';
      }
    }
  };

  private handlePointerLockError = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.rawPointerSeen = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.mouseDownLeft = false;
    this.player.isAds = false;
  };

  /** Captura deltas brutos do mouse sem buffering do compositor (latência mínima em Chrome/Edge) */
  private handlePointerRawUpdate = (e: PointerEvent): void => {
    if (!this.pointerLocked) return;
    if (this.phase === 'LOBBY' || this.phase === 'VICTORY' || this.phase === 'ELIMINATED') return;
    this.rawPointerSeen = true;
    this.queueLookDelta(e.movementX, e.movementY);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (!this.pointerLocked || this.rawPointerSeen) return;
    if (this.phase === 'LOBBY' || this.phase === 'VICTORY' || this.phase === 'ELIMINATED') return;
    this.queueLookDelta(e.movementX, e.movementY);
  };

  /**
   * Acumula o delta bruto do mouse (custo praticamente zero por evento, mesmo em mouse de 1000 Hz).
   * A rotação é aplicada uma única vez por frame, imediatamente antes de simular e desenhar —
   * 1:1, sem suavização, e sem milhares de atualizações de quaternion no meio do frame.
   */
  private queueLookDelta(dx: number, dy: number): void {
    const mx = THREE.MathUtils.clamp(dx, -220, 220);
    const my = THREE.MathUtils.clamp(dy, -220, 220);
    if (mx === 0 && my === 0) return;
    this.pendingLookX += mx;
    this.pendingLookY += my;
  }

  /** Aplica todos os deltas de mira acumulados desde o último frame */
  private flushPendingLook(): void {
    if (this.pendingLookX === 0 && this.pendingLookY === 0) return;
    let mx = this.pendingLookX;
    let my = this.pendingLookY;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.applyLookDeltaPixels(mx, my, this.settings.sensitivity);
  }

  /** Pede atualização do HUD no próximo tick, fora do handler do mouse */
  private requestHudRefresh(): void {
    const interval =
      this.deviceTier === 'low' ? 0.16 : isTouchDeviceDetected() ? 0.1 : 0.066;
    if (this.hudAccum < interval) this.hudAccum = interval;
  }

  private applyLookDeltaPixels(mx: number, my: number, baseSens: number): void {
    if (this.phase === 'LOBBY' || this.phase === 'VICTORY' || this.phase === 'ELIMINATED') return;
    // Durante a finalização a câmera é da cena: mouse/toque/controle não mexem a mira
    if (this.finishing.active) return;
    // Sendo finalizado: a vítima não vira a mira (o atacante controla a cena).
    if (this.isFinishingVictim) return;
    // Uniform Soldier Aiming 1:1 linear pela distância focal real (precisão exata em qualquer zoom)
    const baseTan = Math.tan((this.getBaseFov() * Math.PI) / 360);
    const curTan = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanScale = THREE.MathUtils.clamp(curTan / Math.max(0.05, baseTan), 0.14, 1.0);
    const optic = this.player.getActiveOpticSpec();
    // Cada mira tem a sua sensibilidade; sem valor próprio, usa o grupo (ADS 1x–3x / luneta 4x–8x)
    const groupAdsMult = optic.fullScopeOverlay
      ? this.settings.scopeSensitivity ?? 0.95
      : this.settings.adsSensitivity ?? 1.0;
    const userAdsMult = this.settings.opticSensitivity?.[optic.kind] ?? groupAdsMult;
    const adsScale =
      this.player.adsProgress > 0.001
        ? tanScale * THREE.MathUtils.lerp(1.0, userAdsMult, this.player.adsProgress)
        : 1.0;
    // Barra geral de sensibilidade: multiplica mouse, toque e giroscópio
    const masterMult = THREE.MathUtils.clamp(this.settings.aimSensitivityMaster ?? 1.0, 0.2, 5);
    const steamAimMult =
      this.player.bossSteamSlowTimer > 0 ? BOSS_ABILITY_CONFIG.steam.sensFactor : 1;
    const sensBase = 0.0022 * baseSens * adsScale * masterMult * steamAimMult;

    const deltaYaw = -mx * sensBase;
    const deltaPitch = -my * sensBase;
    const minPitch =
      this.phase === 'PLANE'
        ? -1.12
        : this.phase === 'SKYDIVE' || this.phase === 'PARACHUTE'
          ? -1.05
          : this.player.inVehicleId
            ? -0.78
            : -1.45;
    const maxPitch =
      this.phase === 'PLANE'
        ? 0.35
        : this.phase === 'SKYDIVE' || this.phase === 'PARACHUTE'
          ? 0.45
          : this.player.inVehicleId
            ? 0.62
            : 1.45;

    this.player.applyMouseLook(deltaYaw, deltaPitch, minPitch, maxPitch);
    if (
      this.phase === 'GROUND' &&
      !this.nukeSeq &&
      !this.player.inVehicleId &&
      !this.modals.paused &&
      !this.modals.inventoryOpen &&
      !this.modals.mapOpen &&
      !this.modals.shopOpen
    ) {
      this.player.syncCameraQuaternionImmediate();
    }
    this.player.addLookDelta(mx, my);
    if (Math.abs(mx) + Math.abs(my) > 0.5) {
      this.vehMouseIdleTimer = 0;
    }
    this.recentTurnRate = Math.min(1.0, (Math.abs(mx) + Math.abs(my)) / 90);
  }

  // === MÉTODOS DE CONTROLE MOBILE TOUCH & ANALÓGICO 360° ===
  public setMobileMove(x: number, y: number, sprinting: boolean): void {
    this.audio.init();
    this.player.analogMoveX = THREE.MathUtils.clamp(x, -1, 1);
    this.player.analogMoveY = THREE.MathUtils.clamp(y, -1, 1);
    this.player.mobileSprint = sprinting;
  }

  /**
   * Encaminha um atalho de teclado para a UI (pausa/mapa/inventário) quando a ação
   * vem do controle. A UI escuta os mesmos atalhos do teclado, então não há caminho
   * duplicado de estado entre motor e React.
   */
  private tapUiKey(code: string): void {
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    } catch {
      // WebView antigo sem KeyboardEvent: ignora silenciosamente.
    }
  }

  /** Solta tudo que o controle estava segurando (pausa, morte, controle desconectado). */
  private releaseGamepadHolds(): void {
    if (this.gamepadMoving) {
      this.player.analogMoveX = 0;
      this.player.analogMoveY = 0;
      this.player.mobileSprint = false;
      this.gamepadMoving = false;
    }
    if (this.gamepadFireActive) {
      this.mobileFiring = false;
      this.gamepadFireActive = false;
    }
    if (this.gamepadAimActive) {
      this.setMobileAds(false);
      this.gamepadAimActive = false;
    }
  }

  /**
   * Essência do Pé Grande (Mira Forte): puxa suavemente a mira para o alvo mais
   * próximo do centro da tela. Funciona com mouse, toque, giroscópio e controle,
   * com ou sem ADS, em bots, jogadores, monstros, animais e bosses, até 160 m.
   */
  private applyBossAimAssist(delta: number): void {
    if (!this.player.hasBossAim || this.player.bossAimTimer <= 0) return;
    if (this.phase !== 'GROUND' || this.player.inVehicleId || this.player.isDowned) return;
    if (this.finishing.active || this.isFinishingVictim) return;
    if (this.modals.paused || this.modals.inventoryOpen || this.modals.mapOpen || this.modals.shopOpen) return;
    const maxDist = 160;
    const minDot = 0.978; // cone de ~12° em volta do centro da mira
    this.player.syncCameraQuaternionImmediate();
    const camPos = this.camera.position;
    const fwd = this.tmpCamFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    let bestDot = minDot;
    let target: THREE.Vector3 | null = null;
    const consider = (x: number, y: number, z: number): void => {
      this.tmpVecA.set(x - camPos.x, y - camPos.y, z - camPos.z);
      const dist = this.tmpVecA.length();
      if (dist > maxDist || dist < 1.5) return;
      const dot = this.tmpVecA.dot(fwd) / dist;
      if (dot > bestDot) {
        bestDot = dot;
        target = this.tmpVecA.clone();
      }
    };
    for (const b of this.bots.bots) {
      if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE' || b.state === 'PARACHUTE' || b.isTeammate) continue;
      consider(b.position.x, b.position.y + 1.25, b.position.z);
    }
    if (this.isLanMatch) {
      for (const av of this.remotePlayers.avatars.values()) {
        if (!av.state.alive || av.state.phase !== 'GROUND' || av.state.vehicleId) continue;
        if (this.mode !== 'solo' && av.state.teamId === this.lanLocalTeamId) continue;
        consider(av.position.x, av.position.y + 1.25, av.position.z);
      }
    }
    // Monstros, animais e bosses também são alvos válidos da Mira Forte.
    for (const c of this.creatures.creatures) {
      if (!c.alive) continue;
      consider(c.position.x, c.position.y + c.spec.bodyHeight * 0.55, c.position.z);
    }
    if (!target) return;

    const dir = target as THREE.Vector3;
    const horiz = Math.hypot(dir.x, dir.z);
    if (horiz < 0.001) return;
    const targetYaw = Math.atan2(-dir.x, -dir.z);
    const targetPitch = Math.atan2(dir.y, horiz);
    let dYaw = targetYaw - (this.player.yaw + this.player.recoilYaw);
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const dPitch = targetPitch - (this.player.pitch + this.player.recoilPitch);
    // Puxão perceptível com a mira fechada; nunca trava 100%.
    const strength = 9;
    const k = 1 - Math.exp(-strength * Math.max(0.001, Math.min(0.05, delta)));
    const maxStep = 0.05;
    const stepYaw = THREE.MathUtils.clamp(dYaw * k, -maxStep, maxStep);
    const stepPitch = THREE.MathUtils.clamp(dPitch * k, -maxStep, maxStep);
    this.player.applyAimAssistLook(stepYaw, stepPitch, -1.45, 1.45);
  }

  /**
   * Sticky aim compartilhado entre mobile e controle: devolve 1 quando não há
   * inimigo no cone e um fator < 1 quando a mira cruza um alvo visível.
   */
  private aimAssistStickyMultiplier(minDot: number, maxDist: number, strength = 1): number {
    if (this.phase !== 'GROUND' || this.player.inVehicleId || this.player.isDowned) return 1;
    this.camera.getWorldDirection(this.tmpCamFwd);
    let bestDot = minDot;
    let found = false;

    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (!b.meshVisible || b.state === 'DEAD' || b.state === 'DYING' || b.isTeammate) continue;
      this.tmpVecA.set(b.position.x, b.position.y + 1.25, b.position.z).sub(this.camera.position);
      const dist = this.tmpVecA.length();
      if (dist > maxDist || dist < 1.5) continue;
      const dot = this.tmpVecA.dot(this.tmpCamFwd) / dist;
      if (dot > bestDot) {
        bestDot = dot;
        found = true;
      }
    }
    if (this.isLanMatch) {
      for (const av of this.remotePlayers.avatars.values()) {
        if (!av.state.alive || av.state.phase !== 'GROUND' || av.state.vehicleId) continue;
        if (this.mode !== 'solo' && av.state.teamId === this.lanLocalTeamId) continue;
        this.tmpVecA.set(av.position.x, av.position.y + 1.25, av.position.z).sub(this.camera.position);
        const dist = this.tmpVecA.length();
        if (dist > maxDist || dist < 1.5) continue;
        const dot = this.tmpVecA.dot(this.tmpCamFwd) / dist;
        if (dot > bestDot) {
          bestDot = dot;
          found = true;
        }
      }
    }
    if (!found) return 1;
    // strength 1 = controle (desaceleração forte de antes). O celular usa bem menos.
    return this.player.isAds ? 1 - 0.44 * strength : 1 - 0.28 * strength;
  }

  /**
   * Controle (joystick/controle de Xbox ou PlayStation): traduz o gamepad nos mesmos
   * canais usados pelo mobile (analógico, mira, atirar, mirar) e dispara as ações de
   * toque único. O teclado e o mouse continuam funcionando em paralelo.
   */
  private updateGamepadInput(delta: number): void {
    const pad = this.gamepad;

    if (this.settings.gamepadEnabled === false) {
      this.gamepadAssistActive = false;
      this.releaseGamepadHolds();
      return;
    }

    pad.setBindings(this.settings.gamepadBindings);
    pad.poll(this.settings.gamepadDeadzone ?? 0.16);

    if (!pad.connected) {
      this.gamepadAssistActive = false;
      this.releaseGamepadHolds();
      return;
    }

    if (pad.activity) this.gamepadLastInputAt = performance.now();
    // Assistência de mira ligada enquanto o controle estiver em uso recente.
    this.gamepadAssistActive = performance.now() - this.gamepadLastInputAt < 8000;

    const inMatch =
      this.phase === 'PLANE' ||
      this.phase === 'SKYDIVE' ||
      this.phase === 'PARACHUTE' ||
      this.phase === 'GROUND';
    if (!inMatch) {
      this.releaseGamepadHolds();
      return;
    }

    // Vítima de finalização online: controle travado, só a câmera da cena.
    if (this.isFinishingVictim) {
      this.releaseGamepadHolds();
      return;
    }

    // Pausa funciona mesmo com modal aberto (abre e fecha)
    if (pad.justPressed('pause')) this.tapUiKey('KeyP');
    if (this.modals.paused) {
      this.releaseGamepadHolds();
      return;
    }
    if (pad.justPressed('map')) this.tapUiKey('KeyM');
    // Com saque ao alcance, o D-Pad navega a aba de saque em vez de abrir inventário/granada
    const lootMenuOpen =
      this.phase === 'GROUND' &&
      !this.player.inVehicleId &&
      !this.player.isDowned &&
      this.lootMenuEntries.length > 0;
    if (!lootMenuOpen && pad.justPressed('inventory')) this.tapUiKey('Tab');
    if (this.modals.inventoryOpen || this.modals.mapOpen || this.modals.shopOpen) {
      this.releaseGamepadHolds();
      return;
    }

    // Movimento + corrida. Só assume o analógico quando o stick é usado, para não
    // brigar com o joystick virtual (touch) do celular.
    const padMoving = Math.abs(pad.moveX) + Math.abs(pad.moveY) > 0.02;
    const sprintHeld = pad.held('sprint');
    if (padMoving || this.gamepadMoving || sprintHeld) {
      this.player.analogMoveX = pad.moveX;
      this.player.analogMoveY = pad.moveY;
      this.player.mobileSprint = sprintHeld;
      this.gamepadMoving = padMoving;
    }

    // Mira pelo stick direito: mesma assinatura do mouse (ADS, luneta, FOV)
    const sens = THREE.MathUtils.clamp(this.settings.gamepadSensitivity ?? 1, 0.15, 4);
    let mx = pad.lookX * 2350 * sens * delta;
    let my = pad.lookY * 2350 * sens * delta;
    if ((mx !== 0 || my !== 0) && this.settings.gamepadAimAssist !== false) {
      const sticky = this.aimAssistStickyMultiplier(0.9965, 110, 0.16);
      if (sticky < 1) {
        mx *= sticky;
        my *= sticky;
      }
    }
    if (mx !== 0 || my !== 0) this.applyLookDeltaPixels(mx, my, 1);

    // Gatilhos contínuos: atirar (RT/R2) e mirar (LT/L2)
    const fireHeld = pad.held('fire');
    if (fireHeld || this.gamepadFireActive) {
      if (fireHeld && !this.gamepadFireActive) this.firePlayerWeapon();
      this.mobileFiring = fireHeld;
      this.gamepadFireActive = fireHeld;
    }
    const aimHeld = pad.held('aim');
    if (aimHeld || this.gamepadAimActive) {
      this.setMobileAds(aimHeld);
      this.gamepadAimActive = aimHeld;
    }

    // Saque com o controle: setas direcionais escolhem o item, o botão de interagir pega
    if (lootMenuOpen) {
      if (pad.justPressedButton(DPAD_BUTTONS.down) || pad.justPressedButton(DPAD_BUTTONS.right)) {
        this.moveLootSelection(1);
      }
      if (pad.justPressedButton(DPAD_BUTTONS.up) || pad.justPressedButton(DPAD_BUTTONS.left)) {
        this.moveLootSelection(-1);
      }
    }

    // Ações de toque único
    if (pad.justPressed('jump')) this.triggerMobileJump();
    if (pad.justPressed('crouch')) this.triggerMobileCrouchSlide();
    if (pad.justPressed('reload')) this.triggerMobileReload();
    if (pad.justPressed('interact')) this.triggerMobileInteract();
    if (!lootMenuOpen && pad.justPressed('grenade')) this.triggerMobileThrowGrenade();
    if (pad.justPressed('melee') && this.phase === 'GROUND' && !this.player.isDowned) {
      this.player.triggerMeleeSlash();
    }
    if (pad.justPressed('swapWeapon')) {
      const inv = this.player.inventory;
      for (let i = 1; i <= 3; i++) {
        const slot = ((inv.activeSlot + i) % 3) as 0 | 1 | 2;
        if (inv.weapons[slot]) {
          this.selectWeaponSlot(slot);
          break;
        }
      }
    }
  }

  public applyTouchLook(dxPx: number, dyPx: number): void {
    this.audio.init();
    let touchSens = (this.settings.touchSensitivity ?? 1.15) * 1.45;

    // Sensibilidade dedicada de ADS no Mobile
    if (this.player.adsProgress > 0.05) {
      const mobileAdsMult = this.settings.mobileAdsSensitivity ?? 0.78;
      touchSens *= THREE.MathUtils.lerp(1.0, mobileAdsMult, this.player.adsProgress);
    }

    // Curva suave de aceleração de câmera touch (giro rápido 180° sem perder precisão em micro-ajustes)
    const accel = THREE.MathUtils.clamp(this.settings.mobileAimAcceleration ?? 0.35, 0, 1);
    const speedMag = Math.hypot(dxPx, dyPx);
    const accelBoost = 1 + Math.min(1.15, (speedMag / 26) * accel * 0.9);
    let mx = THREE.MathUtils.clamp(dxPx * accelBoost, -210, 210);
    let my = THREE.MathUtils.clamp(dyPx * accelBoost, -210, 210);

    // Assistência de Mira (desaceleração magnética suave quando a mira cruza um inimigo visível)
    if (this.settings.mobileAimAssist !== false) {
      // Assistência bem fraca no celular: só um leve freio quando a mira já está
      // praticamente em cima do inimigo. Antes puxava demais e atrapalhava o ajuste fino.
      const sticky = this.aimAssistStickyMultiplier(0.9965, 110, 0.16); // cone ~4,8°
      if (sticky < 1) {
        mx *= sticky;
        my *= sticky;
      }
    }

    this.applyLookDeltaPixels(mx, my, touchSens);
  }

  /** Aplica delta de rotação do giroscópio (em radianos, já com sensibilidade) */
  public addGyroDelta(dx: number, dy: number, invertX: boolean, invertY: boolean): void {
    this.audio.init();
    if (this.phase !== 'GROUND' || this.modals.paused || this.modals.shopOpen || this.finishing.active) return;
    // Giroscópio é rotação absoluta do aparelho: vai direto para a mira, sem passar
    // pela sensibilidade de polegar (era isso que deixava o movimento imprevisível).
    this.player.addGyroDelta(dx, dy, invertX, invertY);
  }

  public setMobileFire(firing: boolean): void {
    this.audio.init();
    this.mobileFiring = firing;
    if (
      firing &&
      this.phase === 'GROUND' &&
      !this.player.isDowned &&
      (!this.player.inVehicleId || this.player.inVehicleSeat !== 'driver') &&
      !this.modals.inventoryOpen &&
      !this.modals.mapOpen &&
      !this.modals.shopOpen &&
      !this.modals.paused
    ) {
      this.firePlayerWeapon();
    }
  }

  public setMobileAds(ads: boolean): void {
    this.audio.init();
    if (
      this.phase === 'GROUND' &&
      !this.player.isDowned &&
      (!this.player.inVehicleId || this.player.inVehicleSeat !== 'driver')
    ) {
      if (this.player.isAds !== ads) {
        this.player.isAds = ads;
        this.hudAccum = 0;
        this.emitHudSnapshot();
      }
    } else if (!ads && this.player.isAds) {
      this.player.isAds = false;
      this.hudAccum = 0;
      this.emitHudSnapshot();
    }
  }

  public toggleMobileAds(): void {
    this.setMobileAds(!this.player.isAds);
  }

  public triggerMobileJump(): void {
    this.audio.init();
    if (this.phase === 'PLANE') {
      this.jumpFromPlane();
      return;
    }
    if (this.phase === 'SKYDIVE') {
      this.phase = 'PARACHUTE';
      this.player.onParachuteOpen();
      this.audio.playParachuteOpen();
      return;
    }
    if (this.phase === 'GROUND' && !this.player.inVehicleId) {
      if (this.tryOpenFallParachute()) return;
      this.player.triggerJump();
    }
  }

  private triggerBossDash(): void {
    if (this.bossDashCooldown > 0) return;
    this.bossDashCooldown = 1;
    setTimeout(() => {
      this.bossDashCooldown = 0;
    }, 4000);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    if (dir.lengthSq() < 0.001) dir.set(0, 0, -1);
    dir.normalize();
    this.player.triggerDash(dir);
  }

  /** Limpa efeitos, nuvens e cooldowns das habilidades dos bosses. */
  private clearBossAbilityState(): void {
    this.bossAbilityReadyAt = { speed: 0, jump: 0, aim: 0, dash: 0, quake: 0, steel: 0, pulse: 0, steam: 0 };
    this.player.bossSpeedTimer = 0;
    this.player.bossJumpTimer = 0;
    this.player.bossAimTimer = 0;
    this.player.bossSteelTimer = 0;
    for (const fx of this.bossFx) {
      this.scene.remove(fx.group);
      fx.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
      for (const m of fx.mats) m.dispose();
    }
    this.bossFx = [];
    this.steamClouds = [];
  }

  /** Anel de choque no chão (Pisada Sísmica e Descarga). */
  private spawnShockwaveFx(x: number, y: number, z: number, radius: number, color: number): void {
    const group = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), ringMat);
    ring.rotation.x = -Math.PI / 2;
    group.add(ring);
    const innerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(new THREE.CircleGeometry(0.82, 40), innerMat);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.01;
    group.add(inner);
    group.position.set(x, y + 0.15, z);
    group.scale.setScalar(0.6);
    this.scene.add(group);
    this.bossFx.push({ group, age: 0, ttl: 0.55, kind: 'ring', mats: [ringMat, innerMat], baseScale: radius });
  }

  /** Nuvem de vapor visível (Jato de Vapor). */
  private spawnSteamCloudFx(x: number, y: number, z: number, radius: number, ttlSec: number): void {
    const group = new THREE.Group();
    const mats: THREE.MeshBasicMaterial[] = [];
    const puffs: Array<[number, number, number, number]> = [
      [0, 1.0, 0, 1.0],
      [1.8, 0.8, 1.2, 0.75],
      [-1.9, 0.9, -0.9, 0.78],
      [0.3, 1.4, -2.0, 0.7],
      [-0.6, 1.2, 2.1, 0.72],
    ];
    for (const [ox, oy, oz, sc] of puffs) {
      const m = new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 9), m);
      mesh.position.set(ox * radius * 0.32, oy, oz * radius * 0.32);
      mesh.scale.setScalar(radius * 0.55 * sc);
      group.add(mesh);
      mats.push(m);
    }
    group.position.set(x, y, z);
    this.scene.add(group);
    this.bossFx.push({ group, age: 0, ttl: ttlSec, kind: 'steam', mats, baseScale: 1 });
  }

  /** Cria a nuvem de vapor jogável (dano zero: só lentidão e mira pesada). */
  private addSteamCloud(x: number, y: number, z: number, yaw: number, ownerId: string): void {
    const cfg = BOSS_ABILITY_CONFIG.steam;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const cx = x + fx * cfg.forwardDist;
    const cz = z + fz * cfg.forwardDist;
    const gy = groundHeightAt(cx, cz);
    this.spawnSteamCloudFx(cx, gy, cz, cfg.cloudRadius, cfg.durationMs / 1000);
    this.steamClouds.push({
      x: cx,
      y: gy,
      z: cz,
      r: cfg.cloudRadius,
      until: performance.now() + cfg.durationMs,
      ownerId,
    });
  }

  /** Atualiza anéis, nuvens de vapor e os efeitos de lentidão/mira pesada. */
  private updateBossAbilityFx(delta: number): void {
    for (let i = this.bossFx.length - 1; i >= 0; i--) {
      const fx = this.bossFx[i];
      fx.age += delta;
      const t = Math.min(1, fx.age / fx.ttl);
      if (fx.kind === 'ring') {
        const s = 0.6 + (fx.baseScale - 0.6) * t;
        fx.group.scale.setScalar(s);
        fx.mats[0].opacity = (1 - t) * 0.85;
        fx.mats[1].opacity = (1 - t) * 0.35;
      } else {
        for (const m of fx.mats) m.opacity = 0.42 * (1 - t * 0.7);
        fx.group.position.y += delta * 0.25;
      }
      if (fx.age >= fx.ttl) {
        this.scene.remove(fx.group);
        fx.group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
        });
        for (const m of fx.mats) m.dispose();
        this.bossFx.splice(i, 1);
      }
    }

    const now = performance.now();
    if (this.steamClouds.length > 0) {
      this.steamClouds = this.steamClouds.filter((c) => c.until > now);
    }

    if (this.phase !== 'GROUND') return;

    // Jogador local dentro de uma nuvem de outro dono: fica lento e com mira pesada.
    if (!this.player.isDowned) {
      for (const c of this.steamClouds) {
        if (c.ownerId === 'local') continue;
        if (Math.hypot(this.player.position.x - c.x, this.player.position.z - c.z) < c.r) {
          this.player.bossSteamSlowTimer = Math.max(this.player.bossSteamSlowTimer, 0.3);
          break;
        }
      }
    }

    // Offline: bots inimigos dentro do vapor ficam lentos (no LAN o servidor cuida).
    if (!this.isLanMatch && this.steamClouds.length > 0) {
      const until = Date.now() + 200;
      for (const c of this.steamClouds) {
        for (const b of this.bots.bots) {
          if (b.state === 'DEAD' || b.state === 'DYING' || b.isTeammate) continue;
          if (Math.hypot(b.position.x - c.x, b.position.z - c.z) < c.r) {
            b.steamSlowUntil = until;
          }
        }
      }
    }
  }

  private buildBossAbilityHudSnapshot(): HudSnapshot['bossAbility'] {
    const p = this.player;
    let kind: keyof typeof BOSS_ABILITY_CONFIG | null = null;
    if (p.hasBossSpeed) kind = 'speed';
    else if (p.hasBossJump) kind = 'jump';
    else if (p.hasBossAim) kind = 'aim';
    else if (p.hasBossDash) kind = 'dash';
    else if (p.hasBossQuake) kind = 'quake';
    else if (p.hasBossSteel) kind = 'steel';
    else if (p.hasBossPulse) kind = 'pulse';
    else if (p.hasBossSteam) kind = 'steam';
    if (!kind) return null;
    const names: Record<keyof typeof BOSS_ABILITY_CONFIG, string> = {
      speed: 'Velocidade do Guardião',
      jump: 'Super Pulo',
      aim: 'Mira Forte',
      dash: 'Dash',
      quake: 'Pisada Sísmica',
      steel: 'Pele de Aço',
      pulse: 'Descarga',
      steam: 'Jato de Vapor',
    };
    const now = performance.now();
    const readyAt = this.bossAbilityReadyAt[kind] ?? 0;
    const cooldownRemaining = Math.max(0, (readyAt - now) / 1000);
    let activeRemaining = 0;
    if (kind === 'speed') activeRemaining = p.bossSpeedTimer || 0;
    else if (kind === 'jump') activeRemaining = p.bossJumpTimer || 0;
    else if (kind === 'aim') activeRemaining = p.bossAimTimer || 0;
    else if (kind === 'steel') activeRemaining = p.bossSteelTimer || 0;
    return {
      kind,
      name: names[kind],
      cooldownRemaining,
      activeRemaining,
      ready: cooldownRemaining <= 0,
    };
  }

  /** Ativa a habilidade ativa do boss que o jogador possui (tecla B). */
  private triggerBossAbility(): void {
    const p = this.player;
    let kind: keyof typeof BOSS_ABILITY_CONFIG | null = null;
    if (p.hasBossSpeed) kind = 'speed';
    else if (p.hasBossJump) kind = 'jump';
    else if (p.hasBossAim) kind = 'aim';
    else if (p.hasBossDash) kind = 'dash';
    else if (p.hasBossQuake) kind = 'quake';
    else if (p.hasBossSteel) kind = 'steel';
    else if (p.hasBossPulse) kind = 'pulse';
    else if (p.hasBossSteam) kind = 'steam';
    if (!kind) return;
    if (p.bossAbilityBlockedTimer > 0) return;
    const now = performance.now();
    if (this.bossAbilityReadyAt[kind] > now) return;
    this.bossAbilityReadyAt[kind] = now + BOSS_ABILITY_CONFIG[kind].cooldownMs;

    const px = p.position.x;
    const py = p.position.y;
    const pz = p.position.z;
    const gy = groundHeightAt(px, pz);

    const networkAbility = kind === 'quake' || kind === 'steel' || kind === 'pulse' || kind === 'steam';
    if (networkAbility && this.isLanMatch && this.lanClient) {
      this.lanClient.send({
        type: 'player:ability',
        ability: kind,
        x: px,
        y: py,
        z: pz,
        yaw: p.yaw,
      });
    }

    if (kind === 'speed') {
      const cfg = BOSS_ABILITY_CONFIG.speed;
      p.bossSpeedTimer = cfg.durationSec;
      p.addCameraShake(0.15);
      this.audio.playPickup(true);
    } else if (kind === 'jump') {
      const cfg = BOSS_ABILITY_CONFIG.jump;
      p.bossJumpTimer = cfg.durationSec;
      p.addCameraShake(0.15);
      this.audio.playPickup(true);
    } else if (kind === 'aim') {
      const cfg = BOSS_ABILITY_CONFIG.aim;
      p.bossAimTimer = cfg.durationSec;
      p.addCameraShake(0.1);
      this.audio.playPickup(true);
    } else if (kind === 'dash') {
      const cfg = BOSS_ABILITY_CONFIG.dash;
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      if (dir.lengthSq() < 0.001) dir.set(0, 0, -1);
      dir.normalize();
      this.player.triggerDash(dir, 20 / 0.28);
      p.addCameraShake(0.25);
      this.audio.playPickup(true);
    } else if (kind === 'quake') {
      const cfg = BOSS_ABILITY_CONFIG.quake;
      this.spawnShockwaveFx(px, gy, pz, cfg.radius, 0xf59e0b);
      p.addCameraShake(0.55);
      this.audio.playExplosion(0, p.position);
      if (!this.isLanMatch) {
        for (let i = 0; i < this.bots.bots.length; i++) {
          const b = this.bots.bots[i];
          if (b.state === 'DEAD' || b.state === 'DYING' || b.isTeammate) continue;
          const d = Math.hypot(b.position.x - px, b.position.z - pz);
          if (d > cfg.radius) continue;
          const dmg = cfg.damage * (1 - (d / cfg.radius) * 0.55);
          const dx = b.position.x - px;
          const dz = b.position.z - pz;
          const len = Math.hypot(dx, dz) || 1;
          const res = this.bots.damageBot(
            b,
            dmg,
            'player',
            'Você',
            true,
            'Pisada Sísmica',
            false,
            this.handleBotKilled,
            { dirX: dx / len, dirZ: dz / len, power: 1.25, kind: 'explosion' }
          );
          this.player.damageDealt += dmg;
          this.audio.playHitmarker(false, res.killed);
          // Pisada Sísmica: arremessa o bot ~20 m para cima (continua mesmo se nocauteado).
          this.bots.launchBotFromQuake(b, 'player', 'Você', true);
        }
        for (let i = 0; i < this.creatures.creatures.length; i++) {
          const c = this.creatures.creatures[i];
          if (!c.alive) continue;
          const d = Math.hypot(c.position.x - px, c.position.z - pz);
          if (d > cfg.radius) continue;
          const dmg = cfg.damage * (1 - (d / cfg.radius) * 0.55);
          this.creatures.damageCreature(
            c,
            dmg,
            'player',
            'Você',
            true,
            'Pisada Sísmica',
            false,
            this.handleCreatureKilled
          );
          this.player.damageDealt += dmg;
        }
      }
    } else if (kind === 'steel') {
      const cfg = BOSS_ABILITY_CONFIG.steel;
      p.bossSteelTimer = cfg.durationSec;
      p.addCameraShake(0.2);
      this.audio.playPickup(true);
    } else if (kind === 'pulse') {
      const cfg = BOSS_ABILITY_CONFIG.pulse;
      this.spawnShockwaveFx(px, gy, pz, cfg.radius, 0x38bdf8);
      p.addCameraShake(0.35);
      this.audio.playExplosion(0, p.position);
      this.vehicles.stunVehiclesNear(px, pz, cfg.radius, cfg.vehicleStopMs);
    } else {
      this.addSteamCloud(px, gy, pz, p.yaw, 'local');
      p.addCameraShake(0.15);
    }
  }

  /** Habilidade usada por outro jogador no LAN (visual + efeitos locais). */
  private handleRemoteAbilityUsed(ev: {
    playerId: string;
    ability: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
  }): void {
    if (!this.isLanMatch) return;
    const gy = groundHeightAt(ev.x, ev.z);
    if (ev.ability === 'quake') {
      this.spawnShockwaveFx(ev.x, gy, ev.z, BOSS_ABILITY_CONFIG.quake.radius, 0xf59e0b);
      this.audio.playExplosion(
        Math.hypot(this.player.position.x - ev.x, this.player.position.z - ev.z),
        new THREE.Vector3(ev.x, gy, ev.z)
      );
    } else if (ev.ability === 'pulse') {
      const cfg = BOSS_ABILITY_CONFIG.pulse;
      this.spawnShockwaveFx(ev.x, gy, ev.z, cfg.radius, 0x38bdf8);
      this.audio.playExplosion(
        Math.hypot(this.player.position.x - ev.x, this.player.position.z - ev.z),
        new THREE.Vector3(ev.x, gy, ev.z)
      );
      this.vehicles.stunVehiclesNear(ev.x, ev.z, cfg.radius, cfg.vehicleStopMs);
    } else if (ev.ability === 'steam') {
      this.addSteamCloud(ev.x, ev.y, ev.z, ev.yaw, ev.playerId);
    }
  }

  /** Em queda livre a pé (telhado, helicóptero, gancho): abrir o paraquedas evita o dano de queda. */
  private tryOpenFallParachute(): boolean {
    if (!this.player.canDeployParachute()) return false;
    this.phase = 'PARACHUTE';
    this.squadJumpLeaderId = null;
    this.squadJumpFollowActive = false;
    this.player.onParachuteOpen();
    this.audio.playParachuteOpen();
    return true;
  }

  /** Dano de queda do jogador a pé (modo offline; no LAN o servidor controla a vida). */
  private handleFallDamage(damage: number): void {
    if (this.phase !== 'GROUND' || this.isLanMatch) return;
    if (this.player.inVehicleId || this.player.isDowned) return;
    this.handlePlayerDamaged(damage, null, 'Queda', 'Queda', false, false, false, 'fall');
  }

  public triggerMobileCrouchSlide(): void {
    this.audio.init();
    if (this.phase === 'GROUND' && !this.player.isDowned && !this.player.inVehicleId) {
      this.player.triggerCrouchOrSlide(this.keys, true);
      this.emitHudSnapshot();
    }
  }

  public triggerMobileProneDive(): void {
    this.audio.init();
    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) return;
    // Mergulho só com corrida travada/Shift. Sem isso, o botão apenas deita (dropshot).
    const isMovingFast = this.player.mobileSprint && !this.player.isCarryingAlly;
    if (isMovingFast) {
      this.player.triggerDive(this.keys);
    } else {
      this.player.isSliding = false;
      this.player.mobileCrouchHeld = false;
      this.player.stance = this.player.stance === 'prone' ? 'stand' : 'prone';
    }
    this.emitHudSnapshot();
  }

  public triggerMobileReload(): void {
    this.audio.init();
    if (this.phase === 'GROUND' && !this.player.isDowned) {
      if (this.weapons.startReload(this.player.inventory)) {
        this.player.playCameraAction('reload');
      }
    }
  }

  public triggerMobileGrapple(): void {
    this.audio.init();
    // TDM não tem gancho.
    if (this.tdmArena) return;
    if (this.phase === 'GROUND' && !this.player.isDowned && !this.player.inVehicleId) {
      this.player.triggerGrapple();
    }
  }

  /** Botão mobile da caveira (toque único): inicia a finalização furtiva pelas costas. */
  public triggerMobileFinishing(): void {
    this.audio.init();
    this.tryStartFinishingMove();
  }

  public triggerMobileBossAbility(): void {
    this.audio.init();
    if (this.phase !== 'GROUND') return;
    if (this.player.isDowned || this.player.inVehicleId) return;
    this.triggerBossAbility();
  }

  /**
   * Vítima de uma finalização online: congela o controle e mostra na tela dela a
   * própria morte (câmera orbitando o par atacante+vítima).
   */
  private startFinishingVictimCam(attackerName: string, attackerX: number, attackerZ: number): void {
    if (this.phase !== 'GROUND') return;
    // Trava o controle já no começo da animação do atacante. Libera no death do
    // servidor, no respawn ou se a finalização for cancelada.
    this.finishVictimLockUntil = Date.now() + 5000;
    this.finishVictimCamTotal = 2.6;
    this.finishVictimCam = this.finishVictimCamTotal;
    this.finishVictimCamAttacker.set(attackerX, this.player.position.y, attackerZ);
    this.player.isAds = false;
    this.player.adsProgress = 0;
    this.player.cancelHealing();
    this.player.velocity.set(0, 0, 0);
    this.player.velocity.y = 0;
    this.weapons.cancelReload();
    this.player.showKillCamBody();
    this.player.addCameraShake(0.5);
    this.audio.playKnifeSlash(true);
    this.damageFlash = Math.max(this.damageFlash, 0.9);
    this.killerName = attackerName;
    this.killerWeapon = 'Finalização Furtiva';
    this.hudAccum = 0;
    this.emitHudSnapshot();
  }

  /** Atacante cancelou a finalização: devolve controle, câmera e corpo à vítima. */
  private endFinishingVictimLock(): void {
    this.finishVictimLockUntil = 0;
    this.finishVictimCam = 0;
    this.player.hideAllPlayerModels();
    this.player.stance = 'stand';
    this.player.velocity.set(0, 0, 0);
    this.camera.fov = this.getBaseFov();
    this.camera.updateProjectionMatrix();
    this.hudAccum = 0;
    this.emitHudSnapshot();
  }

  private updateFinishingVictimCam(delta: number): void {
    this.finishVictimCam = Math.max(0, this.finishVictimCam - delta);
    const n = 1 - this.finishVictimCam / Math.max(0.001, this.finishVictimCamTotal);
    const p = this.player.position;
    const ax = this.finishVictimCamAttacker.x;
    const az = this.finishVictimCamAttacker.z;
    // Começa atrás do atacante e gira até o perfil do par, descendo junto com a queda.
    const baseAng = Math.atan2(ax - p.x, az - p.z);
    const ang = baseAng - 0.9 + n * 1.35;
    const radius = 2.9 - n * 0.75;
    this.camera.position.set(
      p.x + Math.sin(ang) * radius,
      p.y + 1.9 - n * 0.55,
      p.z + Math.cos(ang) * radius
    );
    this.camera.lookAt(p.x, Math.max(p.y + 0.35, p.y + 1.15 - n * 0.55), p.z);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 52, 6, delta);
    this.camera.updateProjectionMatrix();
    this.player.velocity.set(0, 0, 0);
  }

  /**
   * Aba flutuante de saque: toque/clique num item já pega (ou abre o baú) na hora.
   * O id vem do snapshot do HUD; a distância é revalidada dentro de handleInteract.
   */
  public lootFromUi(entryId: string): void {
    this.audio.init();
    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) return;
    const idx = this.lootMenuEntries.findIndex((e) => e.id === entryId);
    if (idx < 0) return;
    this.lootMenuSelected = idx;
    this.lootScanAtMs = 0;
    this.updateInteractionPrompt();
    this.handleInteract(true);
  }

  /** Move a seleção da aba de saque (scroll do mouse ou setas do controle). */
  private moveLootSelection(dir: 1 | -1): void {
    const count = this.lootMenuEntries.length;
    if (count < 1) return;
    this.lootMenuSelected = (this.lootMenuSelected + dir + count) % count;
    this.updateInteractionPrompt();
    this.hudAccum = 0;
    this.emitHudSnapshot();
  }

  public triggerMobileInteract(): void {
    this.audio.init();
    if (this.phase === 'PLANE') {
      this.jumpFromPlane();
      return;
    }
    if (this.phase === 'SKYDIVE') {
      this.phase = 'PARACHUTE';
      this.player.onParachuteOpen();
      this.audio.playParachuteOpen();
      return;
    }
    if (this.phase !== 'GROUND') return;
    const hasDownedBotAlly = this.bots
      .getTeammates()
      .some((m) => m.state === 'DOWNED' && !m.carriedByPlayer && !m.inVehicleId && m.position.distanceTo(this.player.position) < 4.2);
    const nearShop = this.findNearbyShop();
    if (
      this.revivingTarget ||
      this.nearDownedLanAllyId ||
      this.nearContainer ||
      this.nearLootItem ||
      hasDownedBotAlly ||
      nearShop
    ) {
      this.handleInteract();
    } else if (this.nearVehicle || this.player.inVehicleId) {
      this.handleVehicleToggle();
    }
  }

  public triggerMobileVehicleEnterExit(): void {
    this.audio.init();
    if (this.phase === 'GROUND') {
      this.handleVehicleToggle();
    }
  }

  public triggerMobileVehicleSwitchSeat(): void {
    this.audio.init();
    if (this.phase === 'GROUND' && this.player.inVehicleId) {
      this.switchVehicleSeat();
    }
  }

  public triggerMobilePing(): void {
    this.audio.init();
    this.triggerTacticalPing();
  }

  public triggerMobileThrowGrenade(): void {
    this.audio.init();
    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) return;
    const gt = this.player.inventory.activeGrenade;
    if (this.player.inventory.grenades[gt] > 0) {
      this.player.inventory.grenades[gt]--;
      this.player.syncCameraQuaternionImmediate();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      const origin = this.camera.position.clone().addScaledVector(fwd, 0.8);
      this.weapons.throwGrenade(gt, origin, fwd);
      this.audio.playGrenadeThrow();
      this.player.playCameraAction('throw');
      if (this.isLanMatch && this.lanClient) {
        this.lanClient.send({
          type: 'player:grenade',
          grenadeType: gt,
          origin: { x: origin.x, y: origin.y, z: origin.z },
          forward: { x: fwd.x, y: fwd.y, z: fwd.z },
        });
      }
      this.emitHudSnapshot();
    }
  }

  public triggerMobileCycleGrenade(): void {
    this.audio.init();
    const order: GrenadeType[] = ['frag', 'smoke', 'flashbang', 'molotov'];
    const cur = order.indexOf(this.player.inventory.activeGrenade);
    this.player.inventory.activeGrenade = order[(cur + 1) % order.length];
    this.emitHudSnapshot();
  }

  public triggerMobileQuickHeal(kind: 'plate' | 'med' | 'stim'): void {
    this.audio.init();
    if (this.phase !== 'GROUND') return;
    if (this.player.isDowned && this.player.inventory.consumables.self_revive > 0) {
      this.player.startHealing('self_revive');
      return;
    }
    if (kind === 'plate') {
      if (this.player.inventory.consumables.extra_armor_vest > 0) {
        this.player.startHealing('extra_armor_vest');
      } else {
        this.player.startHealing('armor_plate');
      }
    } else if (kind === 'med') {
      if (this.player.inventory.consumables.medkit > 0) {
        this.player.startHealing('medkit');
      } else {
        this.player.startHealing('bandage');
      }
    } else if (kind === 'stim') {
      if (this.player.inventory.consumables.adrenaline > 0) {
        this.player.startHealing('adrenaline');
      } else if (this.player.inventory.consumables.stim > 0) {
        this.player.startHealing('stim');
      } else if (this.player.inventory.consumables.repair_kit > 0) {
        this.player.startHealing('repair_kit');
      }
    }
  }

  public triggerMobileLean(dir: -1 | 0 | 1): void {
    this.audio.init();
    this.player.leanInput = this.player.leanInput === dir ? 0 : dir;
    this.emitHudSnapshot();
  }

  public toggleThirdPerson(): void {
    // 3ª pessoa desativada a pé (mantida apenas nos veículos)
    this.player.isThirdPerson = false;
  }

  public setMobileVehicleControls(patch: Partial<{ throttle: number; brake: boolean; ascend: number }>): void {
    this.mobileVehControls = { ...this.mobileVehControls, ...patch };
  }

  private handleWheel = (e: WheelEvent): void => {
    if (this.phase !== 'GROUND') return;
    if (Math.abs(e.deltaY) > 4) {
      // Com o menu de saque aberto, o scroll percorre os itens próximos em vez de trocar de arma
      if (this.lootMenuEntries.length > 1 && !this.player.inVehicleId) {
        const dir = e.deltaY > 0 ? 1 : -1;
        this.lootMenuSelected =
          (this.lootMenuSelected + dir + this.lootMenuEntries.length) % this.lootMenuEntries.length;
        this.updateInteractionPrompt();
        this.hudAccum = 0;
        this.emitHudSnapshot();
        return;
      }
      const available = ([0, 1, 2] as const).filter((s) => Boolean(this.player.inventory.weapons[s]));
      if (available.length > 1) {
        const idx = available.indexOf(this.player.inventory.activeSlot);
        const dir = e.deltaY > 0 ? 1 : -1;
        const next = available[(idx + dir + available.length) % available.length];
        this.selectWeaponSlot(next);
      }
    }
  };

  /** Q inclina para a esquerda, E para a direita (setas também funcionam). */
  private updateLeanInput(): void {
    const leanLeft = this.keys.has('KeyQ') || this.keys.has('ArrowLeft');
    const leanRight = this.keys.has('KeyE') || this.keys.has('ArrowRight');
    this.player.leanInput = (leanRight ? 1 : 0) - (leanLeft ? 1 : 0);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);

    // F3: painel de telemetria (funciona em qualquer tela)
    if (e.code === 'F3' && !e.repeat) {
      e.preventDefault();
      this.debugOverlay?.toggle();
      return;
    }
    // Teclas 1-4 no lobby trocam o preset gráfico; no jogo continuam sendo armas/cura.
    if (this.phase === 'LOBBY' && !e.repeat && /^Digit[1-4]$/.test(e.code)) {
      const id = (Object.keys(QUALITY_PRESETS) as QualityId[]).find(
        (q) => QUALITY_PRESETS[q].key === e.code
      );
      if (id) this.setQualityPreset(id);
      return;
    }

    if (this.nukeSeq || this.phase === 'LOBBY' || this.phase === 'VICTORY' || this.phase === 'ELIMINATED') return;

    // Sendo finalizado: controle travado (sem pular, agachar, atirar ou usar item).
    if (this.isFinishingVictim) return;

    if (e.code === 'KeyP') {
      this.setModals({ paused: !this.modals.paused, inventoryOpen: false, mapOpen: false, shopOpen: false });
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      this.setModals({ inventoryOpen: !this.modals.inventoryOpen, mapOpen: false, paused: false, shopOpen: false });
      return;
    }
    if (e.code === 'KeyM') {
      this.setModals({ mapOpen: !this.modals.mapOpen, inventoryOpen: false, paused: false, shopOpen: false });
      return;
    }

    if (this.modals.inventoryOpen || this.modals.mapOpen || this.modals.shopOpen || this.modals.paused) return;

    // F também no avião: confirma (liga/desliga) se o time salta junto com você
    if (e.code === 'KeyF' && !e.repeat && this.phase === 'PLANE' && this.mode !== 'solo') {
      this.toggleJumpWithSquad();
      return;
    }

    if (e.code === 'Space') {
      // Segurar Espaço não pode repetir o comando (abria paraquedas de emergência
      // sem querer ao pular de janelas/beiradas).
      if (e.repeat) return;
      if (this.phase === 'PLANE') {
        this.jumpFromPlane();
        return;
      }
      if (this.phase === 'SKYDIVE') {
        this.phase = 'PARACHUTE';
        this.player.onParachuteOpen();
        this.audio.playParachuteOpen();
        return;
      }
      if (this.phase === 'GROUND' && !this.player.inVehicleId) {
        if (this.tryOpenFallParachute()) return;
        this.player.triggerJump();
        return;
      }
    }

    if (this.phase !== 'GROUND') return;

    this.updateLeanInput();

    if (e.code === 'KeyC' && !e.repeat && !this.player.isDowned && !this.player.inVehicleId) {
      this.player.triggerCrouchOrSlide(this.keys);
    } else if (e.code === 'ControlLeft' && !e.repeat && !this.player.isDowned && !this.player.inVehicleId) {
      // Ctrl = só deitar (dropshot). O mergulho exige Shift e é tratado dentro do triggerDive.
      if (this.keys.has('ShiftLeft')) {
        this.player.triggerDive(this.keys);
      } else {
        this.player.isSliding = false;
        this.player.stance = this.player.stance === 'prone' ? 'stand' : 'prone';
        this.player.playCameraAction(this.player.stance === 'prone' ? 'prone' : 'stand');
      }
    } else if (e.code === 'KeyZ' && !e.repeat && !this.player.isDowned && !this.player.inVehicleId) {
      this.player.isSliding = false;
      this.player.stance = this.player.stance === 'prone' ? 'stand' : 'prone';
      this.player.playCameraAction(this.player.stance === 'prone' ? 'prone' : 'stand');
    } else if (e.code === 'KeyN' && !e.repeat) {
      // N = colocar o aliado nocauteado no ombro e, de novo, soltar.
      this.tryCarryOrDropAlly();
    } else if (e.code === 'KeyY' && !e.repeat) {
      // Y = colocar o aliado que está no ombro no carro (banco de passageiro).
      this.tryPutCarriedAllyInVehicle();
    } else if (e.code === 'KeyV' && !e.repeat) {
      if (
        !this.player.isDowned &&
        !this.player.inVehicleId &&
        (this.player.hasBossSpeed ||
          this.player.hasBossJump ||
          this.player.hasBossAim ||
          this.player.hasBossDash ||
          this.player.hasBossQuake ||
          this.player.hasBossSteel ||
          this.player.hasBossPulse ||
          this.player.hasBossSteam)
      ) {
        this.triggerBossAbility();
      }
    } else if (e.code === 'Digit1') {
      this.selectWeaponSlot(0);
    } else if (e.code === 'Digit2') {
      this.selectWeaponSlot(1);
    } else if (e.code === 'Digit3') {
      this.selectWeaponSlot(2);
    } else if (e.code === 'KeyR' && !this.player.isDowned) {
      if (this.weapons.startReload(this.player.inventory)) {
        this.player.playCameraAction('reload');
      }
    } else if (e.code === 'KeyT' && !this.player.isDowned && !this.player.inVehicleId) {
      // TDM não tem gancho.
      if (!this.tdmArena) this.player.triggerGrapple();
    } else if (e.code === 'KeyH' || e.code === 'Digit8') {
      if (this.player.inventory.consumables.stim > 0) this.player.startHealing('stim');
      else this.player.startHealing('adrenaline');
    } else if (e.code === 'Digit4') {
      this.player.startHealing('armor_plate');
    } else if (e.code === 'Digit5') {
      if (this.player.inventory.consumables.medkit > 0) this.player.startHealing('medkit');
      else this.player.startHealing('bandage');
    } else if (e.code === 'Digit6') {
      this.player.startHealing('repair_kit');
    } else if (e.code === 'Digit7') {
      this.player.startHealing('extra_armor_vest');
    } else if (e.code === 'KeyG' && !this.player.isDowned && !this.player.inVehicleId) {
      // Perto de veículo com loot ao alcance: G saqueia o loot (F entra no veículo).
      if (this.nearVehicle && this.lootMenuEntries.length > 0) {
        this.handleInteract(true);
        return;
      }
      const gt = this.player.inventory.activeGrenade;
      if (this.player.inventory.grenades[gt] > 0) {
        this.player.inventory.grenades[gt]--;
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        const origin = this.camera.position.clone().addScaledVector(fwd, 0.8);
        this.weapons.throwGrenade(gt, origin, fwd);
        this.audio.playGrenadeThrow();
        this.player.playCameraAction('throw');
        if (this.isLanMatch && this.lanClient) {
          this.lanClient.send({
            type: 'player:grenade',
            grenadeType: gt,
            origin: { x: origin.x, y: origin.y, z: origin.z },
            forward: { x: fwd.x, y: fwd.y, z: fwd.z },
          });
        }
      }
    } else if (e.code === 'KeyF' && !e.repeat) {
      // F = auto-revive se estiver caído com auto-revive; saquear/reanimar; sair do veículo
      if (this.player.isDowned && this.player.inventory.consumables.self_revive > 0) {
        this.player.startHealing('self_revive');
      } else if (!this.player.isDowned && this.tryGiveMeatToAnimal()) {
        return;
      } else if (this.player.inVehicleId || this.nearVehicle) {
        this.handleVehicleToggle();
      } else {
        this.handleInteract();
      }
    } else if (e.code === 'KeyB' && !e.repeat) {
      if (this.player.inVehicleId) {
        this.switchVehicleSeat();
      } else if (!this.player.isDowned && !this.player.inVehicleId) {
        // B = finalização furtiva (toque único, sem segurar).
        this.tryStartFinishingMove();
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    // X: alterna o tipo de granada.
    if (e.code === 'KeyX') {
      const order: GrenadeType[] = ['frag', 'smoke', 'flashbang', 'molotov'];
      const cur = order.indexOf(this.player.inventory.activeGrenade);
      this.player.inventory.activeGrenade = order[(cur + 1) % order.length];
      this.emitHudSnapshot();
    }
    if (this.player) {
      if (e.code === 'KeyC' && !this.player.isSliding && this.player.stance === 'crouch') {
        this.player.stance = 'stand';
      }
      this.updateLeanInput();
    }
  };

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    // Telas ultrawide (21:9): FOV vertical recalculado para manter o enquadramento
    if (!this.nukeSeq) this.camera.fov = this.getBaseFov();
    this.camera.updateProjectionMatrix();
    // Com o contexto perdido não mexe no WebGL: o tamanho é reaplicado ao restaurar.
    if (this.contextLost) return;
    this.renderer.setSize(w, h);
    this.postFx.setSize(w, h);
  };

  /**
   * Reinserção do jogador reanimado por um aliado: em vez de levantar no local,
   * um avião cruza a zona (como no início) e ele pula onde quiser.
   */
  private beginRedeployPlane(): void {
    const cx = this.zone.currentCenter.x;
    const cz = this.zone.currentCenter.y;
    const angle = Math.random() * Math.PI * 2;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const half = 300;

    this.planeStart.set(cx + dirX * half, 165, cz + dirZ * half);
    this.planeEnd.set(cx - dirX * half, 165, cz - dirZ * half);
    this.planeFlightDuration = Math.max(8, (half * 2) / 58);
    this.planePos.copy(this.planeStart);
    this.planeYaw = Math.atan2(
      this.planeEnd.x - this.planeStart.x,
      this.planeEnd.z - this.planeStart.z
    );
    this.planeProgress = 0;
    this.planeActive = true;
    this.planeGroup.visible = true;
    this.planeGroup.position.copy(this.planePos);
    this.planeGroup.rotation.y = this.planeYaw;

    this.spectating = false;
    this.resetKillCam();
    this.revivingTarget = null;
    this.revivingTimer = 0;
    this.botBeingRevivedState = null;
    this.player.isDowned = false;
    this.player.health = 75;
    this.player.armor = Math.max(this.player.armor, 25);
    this.player.bleedoutTimer = 45;
    this.player.stance = 'stand';
    this.player.cancelHealing();
    this.player.isAds = false;
    this.player.adsProgress = 0;
    this.player.inVehicleId = null;
    this.player.inVehicleSeat = null;
    this.player.velocity.set(0, 0, 0);
    this.player.position.copy(this.planePos);
    this.player.yaw = this.planeYaw + Math.PI;
    this.player.targetYaw = this.player.yaw;
    this.player.pitch = -0.3;
    this.player.targetPitch = -0.3;
    this.player.healFlash = 1.0;
    this.squadJumpLeaderId = null;
    this.squadJumpDelay = 0;
    this.squadJumpFollowActive = false;
    this.squadJumpChosenId = null;
    this.phase = 'PLANE';
    this.audio.playPickup(true);
    this.syncCameraFrustum();
    this.emitHudSnapshot();
  }

  private jumpFromPlane(followLeaderId: string | null = null): void {
    this.phase = 'SKYDIVE';
    // Salto manual com followLeaderId null deixa o velame livre (o time é que vem atrás).
    this.squadJumpLeaderId = followLeaderId;
    this.squadJumpDelay = 0;
    const backOffset = -9.5;
    this.player.position.set(
      this.planePos.x + Math.sin(this.planeYaw) * backOffset,
      this.planePos.y - 2.6,
      this.planePos.z + Math.cos(this.planeYaw) * backOffset
    );
    this.player.velocity.set(
      Math.sin(this.planeYaw) * 18,
      -3.5,
      Math.cos(this.planeYaw) * 18
    );
    this.player.initAirDropHeading(this.player.yaw);
    this.audio.playPlaneJump();
    // LAN: avisa o time onde você saltou (o aliado humano decide se pula junto).
    // No offline quem acompanha são os bots aliados, tratados no BotSystem.
    if (this.jumpWithSquad && this.isLanMatch && this.lanClient && this.mode !== 'solo') {
      const jx = this.player.position.x;
      const jz = this.player.position.z;
      this.setWorldPing(jx, groundHeightAt(jx, jz), jz, 'SALTO DO TIME', 'location', true);
    }
    this.hudAccum = 0;
    this.emitHudSnapshot();
  }

  /** Liga/desliga "cair junto com o amigo" (escolhido no HUD enquanto está no avião). */
  public setJumpWithSquad(enabled: boolean): void {
    if (this.jumpWithSquad === enabled) return;
    this.jumpWithSquad = enabled;
    if (!enabled) {
      // Desligou "cair junto" no meio da queda: solta o velame na hora.
      this.squadJumpLeaderId = null;
      this.squadJumpDelay = 0;
      this.squadJumpFollowActive = false;
    }
    this.audio.init();
    this.audio.playPickup(enabled);
    this.hudAccum = 0;
    this.emitHudSnapshot();
  }

  public toggleJumpWithSquad(): void {
    this.setJumpWithSquad(!this.jumpWithSquad);
  }

  /** Aliados que podem ser escolhidos no "cair junto" (bots do time ou humanos da LAN). */
  public getSquadJumpChoices(): { id: string; name: string; isHuman: boolean }[] {
    if (this.mode === 'solo' || this.phase === 'LOBBY') return [];
    const out: { id: string; name: string; isHuman: boolean }[] = [];
    if (this.isLanMatch) {
      for (const [id, av] of this.remotePlayers.avatars) {
        if (!av.state.alive || av.state.teamId !== this.lanLocalTeamId) continue;
        out.push({ id, name: av.state.name || 'Aliado', isHuman: true });
      }
      return out;
    }
    for (const mate of this.bots.getTeammates()) {
      if (mate.state === 'DEAD' || mate.state === 'DYING') continue;
      out.push({ id: mate.id, name: mate.name, isHuman: false });
    }
    return out;
  }

  /**
   * Escolhe com quem cair: id do aliado ou null para o modo automático
   * (salta atrás do primeiro aliado que pular).
   */
  public setSquadJumpTarget(id: string | null): void {
    this.squadJumpChosenId = id;
    this.audio.init();
    this.audio.playPickup(Boolean(id));
    if (id) this.jumpWithSquad = true;
    if (this.phase === 'PLANE') {
      this.squadJumpDelay = 0;
      this.squadJumpLeaderId = null;
    } else if (this.phase === 'SKYDIVE' || this.phase === 'PARACHUTE') {
      // Troca/solta o aliado no meio da queda: com null o velame volta a ser livre.
      this.squadJumpLeaderId = id;
      this.squadJumpFollowActive = false;
    }
    this.hudAccum = 0;
    this.emitHudSnapshot();
  }

  private isAllyKnown(id: string): boolean {
    if (this.isLanMatch) {
      const av = this.remotePlayers.avatars.get(id);
      return Boolean(av && av.state.alive);
    }
    const mate = this.bots.bots.find((b) => b.id === id);
    return Boolean(mate && mate.state !== 'DEAD' && mate.state !== 'DYING');
  }

  /** Posição do aliado apenas se ele já saiu do avião (queda livre/paraquedas). */
  private getAllyInAirPos(id: string): { id: string; x: number; y: number; z: number } | null {
    if (this.isLanMatch) {
      const av = this.remotePlayers.avatars.get(id);
      if (!av || !av.state.alive) return null;
      if (av.state.phase !== 'SKYDIVE' && av.state.phase !== 'PARACHUTE') return null;
      return { id, x: av.position.x, y: av.position.y, z: av.position.z };
    }
    const mate = this.bots.bots.find((b) => b.id === id);
    if (!mate || mate.state !== 'PARACHUTE') return null;
    return { id, x: mate.position.x, y: mate.position.y, z: mate.position.z };
  }

  /**
   * Aliado que o velame segue: o escolhido no HUD ou, no automático, o mais
   * próximo em queda livre/paraquedas.
   */
  private findSquadJumpLeader(): { id: string; x: number; y: number; z: number } | null {
    if (this.mode === 'solo') return null;
    if (this.squadJumpChosenId) return this.getAllyInAirPos(this.squadJumpChosenId);
    const px = this.player.position.x;
    const pz = this.player.position.z;
    let best: { id: string; x: number; y: number; z: number } | null = null;
    let bestDistSq = Infinity;
    if (this.isLanMatch) {
      for (const [id, av] of this.remotePlayers.avatars) {
        const st = av.state;
        if (!st.alive || st.teamId !== this.lanLocalTeamId) continue;
        if (st.phase !== 'PARACHUTE' && st.phase !== 'SKYDIVE') continue;
        // Só acompanha aliado perto: quem saltou antes e voou para longe não puxa o velame.
        const distSq = (av.position.x - px) ** 2 + (av.position.z - pz) ** 2;
        if (distSq > 250 * 250) continue;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = { id, x: av.position.x, y: av.position.y, z: av.position.z };
        }
      }
      return best;
    }
    for (const mate of this.bots.getTeammates()) {
      if (mate.state !== 'PARACHUTE') continue;
      const distSq = (mate.position.x - px) ** 2 + (mate.position.z - pz) ** 2;
      if (distSq > 250 * 250) continue;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = { id: mate.id, x: mate.position.x, y: mate.position.y, z: mate.position.z };
      }
    }
    return best;
  }

  private getSquadJumpLeaderPosition(id: string): { x: number; y: number; z: number } | null {
    if (this.isLanMatch) {
      const av = this.remotePlayers.avatars.get(id);
      return av ? { x: av.position.x, y: av.position.y, z: av.position.z } : null;
    }
    const mate = this.bots.bots.find((b) => b.id === id);
    return mate ? { x: mate.position.x, y: mate.position.y, z: mate.position.z } : null;
  }

  /**
   * "Cair junto": com a opção ligada o jogador não espera o comando no avião — ele
   * salta sozinho assim que o primeiro aliado pula e desce guiando o velame atrás
   * dele até pousar no chão (no ponto em que o aliado pousou).
   */
  private updateSquadJumpFollow(delta: number): void {
    this.squadJumpFollowActive = false;
    if (!this.jumpWithSquad || this.mode === 'solo') {
      this.squadJumpLeaderId = null;
      this.squadJumpDelay = 0;
      return;
    }
    if (this.phase === 'PLANE') {
      // O aliado escolhido saiu da partida: volta para o modo automático.
      if (this.squadJumpChosenId && !this.isAllyKnown(this.squadJumpChosenId)) {
        this.squadJumpChosenId = null;
      }
      // Com alguém escolhido, só pula quando ESSE aliado saltar.
      const leader = this.findSquadJumpLeader();
      if (!leader) {
        this.squadJumpDelay = 0;
        return;
      }
      // Pula junto depois de um instante curto: dá para ver o aliado sair do avião.
      this.squadJumpDelay += delta;
      if (this.squadJumpDelay < 0.8) return;
      this.squadJumpDelay = 0;
      this.jumpFromPlane(leader.id);
      return;
    }
    if (this.phase !== 'SKYDIVE' && this.phase !== 'PARACHUTE') {
      this.squadJumpLeaderId = null;
      this.squadJumpDelay = 0;
      return;
    }
    // Em queda: mantém o aliado até o pouso; se ele sumir, solta o velame.
    if (this.squadJumpLeaderId && !this.getSquadJumpLeaderPosition(this.squadJumpLeaderId)) {
      this.squadJumpLeaderId = null;
    }
    if (!this.squadJumpLeaderId) {
      // Salto manual e modo automático: o velame fica livre (o time vem atrás de você).
      // Só passa a seguir se você escolheu um aliado no HUD.
      if (!this.squadJumpChosenId) return;
      const chosen = this.getAllyInAirPos(this.squadJumpChosenId);
      if (!chosen) return;
      this.squadJumpLeaderId = chosen.id;
    }
    const pos = this.getSquadJumpLeaderPosition(this.squadJumpLeaderId);
    if (!pos) return;
    this.squadJumpFollowTarget.set(pos.x, pos.y, pos.z);
    this.squadJumpFollowActive = true;
  }

  /** Nome do aliado que o velame está seguindo (mostrado no HUD). */
  private getSquadJumpFollowingName(): string | null {
    const id = this.squadJumpLeaderId;
    if (!id) return null;
    if (this.isLanMatch) return this.remotePlayers.getAvatarName(id);
    return this.bots.bots.find((b) => b.id === id)?.name ?? null;
  }

  private startAirdropDeliveryFlight(targetX: number, targetZ: number, executeDrop: () => void): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = 1200;
    const startPos = new THREE.Vector3(targetX + Math.cos(angle) * dist, 165, targetZ + Math.sin(angle) * dist);
    const endPos = new THREE.Vector3(targetX - Math.cos(angle) * dist, 165, targetZ - Math.sin(angle) * dist);
    const targetPos = new THREE.Vector3(targetX, 165, targetZ);
    const yaw = Math.atan2(endPos.x - startPos.x, endPos.z - startPos.z);

    const planeData = createDropPlaneModel();
    planeData.group.position.copy(startPos);
    planeData.group.rotation.y = yaw;
    this.scene.add(planeData.group);

    this.activeAirdropFlights.push({
      group: planeData.group,
      propellers: planeData.propellers,
      startPos,
      endPos,
      targetPos,
      progress: 0,
      duration: 8.5,
      dropped: false,
      executeDrop,
    });
  }

  private findNearbyShop(): ShopPoint | null {
    if (this.phase !== 'GROUND') return null;
    const p = this.player.position;
    let best: ShopPoint | null = null;
    let bestD = 7.5;
    for (let i = 0; i < SHOPS.length; i++) {
      const s = SHOPS[i];
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  private buildShopSnapshot(): HudSnapshot['nearbyShop'] {
    const shop = this.findNearbyShop();
    this.nearbyShopId = shop?.id ?? null;
    if (!shop) return null;
    return {
      id: shop.id,
      name: shop.name,
      items: shop.stock.map((it) => ({
        id: it.id,
        label: it.label,
        sub: it.sub,
        price: it.price,
      })),
    };
  }

  /** Compra um item do estoque da loja em que o jogador está. */
  public buyShopStockItem(shopId: string, itemId: string): { ok: boolean; msg: string } {
    if (this.phase !== 'GROUND') return { ok: false, msg: 'Disponível apenas no solo.' };
    const shop = this.findNearbyShop();
    if (!shop || shop.id !== shopId) {
      return { ok: false, msg: 'Você precisa estar dentro da loja.' };
    }
    const item = shop.stock.find((s) => s.id === itemId);
    if (!item) return { ok: false, msg: 'Este item não existe nesta loja.' };
    if (this.player.cash < item.price) {
      return { ok: false, msg: `Dinheiro insuficiente ($${item.price.toLocaleString()}).` };
    }
    const inv = this.player.inventory;
    if (item.kind === 'weapon') {
      let slot: 0 | 1 = 0;
      if (inv.weapons[0] && !inv.weapons[1]) slot = 1;
      else if (inv.weapons[0] && inv.weapons[1]) slot = inv.activeSlot === 0 ? 1 : 0;
      inv.weapons[slot] = createWeaponInstance(
        item.payload,
        'rare',
        [],
        `shop_${Date.now()}_${slot}`
      );
      inv.activeSlot = slot;
      this.weapons.cancelReload();
      this.player.triggerWeaponEquip();
    } else if (item.kind === 'attachment') {
      const slot = inv.activeSlot === 1 && inv.weapons[1] ? 1 : inv.weapons[0] ? 0 : 1;
      const wpn = inv.weapons[slot];
      if (!wpn) return { ok: false, msg: 'Equipe uma arma antes de comprar acessório.' };
      if (wpn.attachments.includes(item.payload as AttachmentType)) {
        return { ok: false, msg: 'Esta arma já tem esse acessório.' };
      }
      wpn.attachments.push(item.payload as AttachmentType);
    } else if (item.kind === 'consumable') {
      inv.consumables[item.payload as ConsumableType] += item.amount;
    } else {
      inv.ammo[item.payload as AmmoType] += item.amount;
    }
    this.player.cash -= item.price;
    this.audio.playPickup(true);
    this.emitHudSnapshot();
    return { ok: true, msg: `${item.label} comprado!` };
  }

  /** Aliado nocauteado mais próximo dentro do alcance de carregar (3 m). */
  private findCarryableAlly(): BotAgent | null {
    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) return null;
    let best: BotAgent | null = null;
    let bestDist = 3.0;
    const p = this.player.position;
    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (!b.isTeammate || b.state !== 'DOWNED' || b.carriedByPlayer) continue;
      const d = b.position.distanceTo(p);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  /** Sobe o aliado nocauteado no ombro (ou solta se já estiver carregando). */
  private tryCarryOrDropAlly(): void {
    if (this.phase !== 'GROUND' || this.player.inVehicleId) return;
    if (this.player.isCarryingAlly) {
      this.dropCarriedAlly();
      return;
    }
    if (this.isLanMatch) {
      if (!this.nearDownedLanAllyId) return;
      const rp = this.lastServerPlayers.find((p) => p.id === this.nearDownedLanAllyId);
      if (!rp || !rp.isDowned) return;
      this.carriedLanAllyId = rp.id;
      this.player.setCarriedLanAlly(rp.id);
      if (this.lanClient) this.lanClient.send({ type: 'player:carry', targetId: rp.id });
      this.audio.playPickup(false);
      this.emitHudSnapshot();
      return;
    }
    const best = this.findCarryableAlly();
    if (!best) return;
    best.carriedByPlayer = true;
    best.bleedoutTimer = Math.max(best.bleedoutTimer, 60);
    this.player.setCarriedAlly(best.id);
    this.audio.playPickup(false);
    this.emitHudSnapshot();
  }

  /** Coloca o aliado nocauteado que está no ombro no carro mais próximo (tecla Y). */
  private tryPutCarriedAllyInVehicle(): boolean {
    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) return false;
    if (!this.player.isCarryingAlly) return false;
    const p = this.player.position;
    let best: VehicleData | null = null;
    let bestSq = 4.8 * 4.8;
    for (let i = 0; i < this.vehicles.vehicles.length; i++) {
      const v = this.vehicles.vehicles[i];
      if (v.destroyed) continue;
      if (v.passengerId && v.passenger2Id && v.passenger3Id) continue;
      const dSq = v.position.distanceToSquared(p);
      if (dSq < bestSq) {
        bestSq = dSq;
        best = v;
      }
    }
    if (!best) return false;
    const ok = this.seatCarriedAllyInVehicle(best, 'driver');
    if (ok) {
      this.audio.playPickup(false);
      this.updateInteractionPrompt();
      this.emitHudSnapshot();
    }
    return ok;
  }

  private dropCarriedAlly(): void {
    if (this.carriedLanAllyId) {
      const id = this.carriedLanAllyId;
      this.carriedLanAllyId = null;
      this.player.setCarriedLanAlly(null);
      if (this.lanClient) this.lanClient.send({ type: 'player:carry:drop', targetId: id });
      this.audio.playPickup(false);
      this.emitHudSnapshot();
      return;
    }
    const id = this.player.carriedAllyId;
    this.player.setCarriedAlly(null);
    if (!id) return;
    const b = this.bots.bots.find((x) => x.id === id);
    if (!b) return;
    b.carriedByPlayer = false;
    b.state = 'DOWNED';
    // Desce no lado esquerdo (o mesmo ombro em que estava), no piso real.
    const yaw = this.player.yaw;
    const px = this.player.position.x - Math.cos(yaw) * 0.95;
    const pz = this.player.position.z + Math.sin(yaw) * 0.95;
    const floorY = this.world.getSupportHeight(px, pz, this.player.position.y + 1.2).y;
    b.position.set(px, floorY + 0.05, pz);
    b.rig.group.rotation.set(0, yaw, 0, 'YXZ');
    b.rig.group.visible = true;
    setSubtreeVisible(b.rig.group, true);
    b.meshVisible = true;
    this.audio.playPickup(false);
    this.emitHudSnapshot();
  }

  /** Mantém o aliado carregado preso ao ombro enquanto o jogador anda/corre. */
  private updateCarriedAlly(): void {
    const id = this.player.carriedAllyId;
    if (!id) return;
    const b = this.bots.bots.find((x) => x.id === id);
    if (!b || b.state === 'DEAD' || b.state === 'DYING' || this.phase !== 'GROUND') {
      this.player.setCarriedAlly(null);
      if (b) b.carriedByPlayer = false;
      return;
    }
    // Ombro ESQUERDO e preso à direção da câmera: ao girar a visão, o corpo gira
    // junto e nunca entra na câmera. Frente do jogador = (-sin yaw, -cos yaw).
    const yaw = this.player.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const lx = -Math.cos(yaw);
    const lz = Math.sin(yaw);
    b.position.set(
      this.player.position.x + lx * 0.3 + fx * 0.55,
      this.player.position.y + 1.4,
      this.player.position.z + lz * 0.3 + fz * 0.55
    );
    b.rig.group.position.copy(b.position);
    // De bruços sobre o ombro: o corpo aponta para onde o jogador olha e a cabeça
    // fica atrás, então não aparece na câmera em 1ª pessoa.
    b.rig.group.rotation.set(Math.PI / 2, yaw, 0, 'YXZ');
    // Pose mole sobre o ombro: braços pendurados para trás e pernas dobradas, em vez
    // de corpo duro como uma tábua.
    b.rig.torso.rotation.set(0.16, 0, 0);
    b.rig.head.rotation.set(-0.38, 0, 0);
    b.rig.leftArm.rotation.set(-1.2, 0, -0.26);
    b.rig.rightArm.rotation.set(-1.05, 0, 0.26);
    b.rig.leftForearm.rotation.set(-0.35, 0, 0);
    b.rig.rightForearm.rotation.set(-0.3, 0, 0);
    b.rig.leftLeg.rotation.set(-0.22, 0, 0.1);
    b.rig.rightLeg.rotation.set(-0.42, 0, -0.1);
    b.rig.leftShin.rotation.set(0.6, 0, 0);
    b.rig.rightShin.rotation.set(0.38, 0, 0);
    b.rig.group.visible = true;
    b.meshVisible = true;
    setSubtreeVisible(b.rig.group, true);
    b.velocity.set(0, 0, 0);
    b.state = 'DOWNED';
    b.bleedoutTimer = Math.max(b.bleedoutTimer, 45);
  }

  /** Mantém o aliado humano (LAN) carregado preso ao ombro. */
  private updateCarriedLanAlly(): void {
    const id = this.carriedLanAllyId;
    if (!id) return;
    if (this.phase !== 'GROUND' || this.player.isDowned) {
      this.carriedLanAllyId = null;
      this.player.setCarriedLanAlly(null);
      if (this.lanClient) this.lanClient.send({ type: 'player:carry:drop', targetId: id });
      return;
    }
    const av = this.remotePlayers.avatars.get(id);
    if (!av || !av.state.alive || !av.state.isDowned) {
      this.carriedLanAllyId = null;
      this.player.setCarriedLanAlly(null);
      if (this.lanClient) this.lanClient.send({ type: 'player:carry:drop', targetId: id });
      return;
    }
    const yaw = this.player.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const lx = -Math.cos(yaw);
    const lz = Math.sin(yaw);
    av.position.set(
      this.player.position.x + lx * 0.3 + fx * 0.55,
      this.player.position.y + 1.4,
      this.player.position.z + lz * 0.3 + fz * 0.55
    );
    av.rig.group.position.copy(av.position);
    av.rig.group.rotation.set(Math.PI / 2, yaw, 0, 'YXZ');
    av.rig.group.visible = true;
    setSubtreeVisible(av.rig.group, true);
    av.yaw = yaw;
  }

  /** Mantém o jogador local preso ao ombro do carregador enquanto é carregado (LAN). */
  private updateBeingCarried(): void {
    if (!this.player.beingCarried) return;
    const carrierId = this.carriedByLanCarrierId;
    if (!carrierId) return;
    const av = this.remotePlayers.avatars.get(carrierId);
    let cx = 0, cy = 0, cz = 0, cyaw = 0;
    if (av) {
      cx = av.position.x; cy = av.position.y; cz = av.position.z; cyaw = av.yaw;
    } else {
      const rp = this.lastServerPlayers.find((p) => p.id === carrierId);
      if (!rp) return;
      cx = rp.x; cy = rp.y; cz = rp.z; cyaw = rp.yaw;
    }
    const fx = -Math.sin(cyaw);
    const fz = -Math.cos(cyaw);
    const lx = -Math.cos(cyaw);
    const lz = Math.sin(cyaw);
    this.player.position.set(
      cx + lx * 0.3 + fx * 0.55,
      cy + 1.4,
      cz + lz * 0.3 + fz * 0.55
    );
    this.player.velocity.set(0, 0, 0);
    this.player.yaw = cyaw;
    this.player.targetYaw = cyaw;
    this.player.setBeingCarriedVisual(true);
    this.player.updateCarriedPose(cyaw);
  }

  /** Aplica pose deitada no ombro para aliados remotos que estão sendo carregados. */
  private updateRemoteCarriedVisuals(): void {
    for (const [targetId, carrierId] of this.lanCarriedTargets) {
      if (targetId === this.lanLocalPlayerId) continue;
      const av = this.remotePlayers.avatars.get(targetId);
      if (!av || !av.state.alive) continue;
      const carrierAv = this.remotePlayers.avatars.get(carrierId);
      let cyaw = 0;
      if (carrierAv) cyaw = carrierAv.yaw;
      else {
        const rp = this.lastServerPlayers.find((p) => p.id === carrierId);
        if (rp) cyaw = rp.yaw;
      }
      av.rig.group.rotation.set(Math.PI / 2, cyaw, 0, 'YXZ');
      av.rig.torso.rotation.set(0.16, 0, 0);
      av.rig.head.rotation.set(-0.38, 0, 0);
      av.rig.leftArm.rotation.set(-1.2, 0, -0.26);
      av.rig.rightArm.rotation.set(-1.05, 0, 0.26);
      av.rig.leftForearm.rotation.set(-0.35, 0, 0);
      av.rig.rightForearm.rotation.set(-0.3, 0, 0);
      av.rig.leftLeg.rotation.set(-0.22, 0, 0.1);
      av.rig.rightLeg.rotation.set(-0.42, 0, -0.1);
      av.rig.leftShin.rotation.set(0.6, 0, 0);
      av.rig.rightShin.rotation.set(0.38, 0, 0);
      av.rig.group.visible = true;
      setSubtreeVisible(av.rig.group, true);
    }
  }

  public triggerMobileCarryAlly(): void {
    this.audio.init();
    this.tryCarryOrDropAlly();
  }

  /** F com Carne com Osso na mão perto de um animal: entrega a carne e o animal vira pet. */
  private tryGiveMeatToAnimal(): boolean {
    if (this.phase !== 'GROUND' || !this.holdingMeat) return false;
    if (this.player.inventory.consumables.meat_bone <= 0) {
      this.holdingMeat = false;
      this.player.setHoldingMeat(false);
      return false;
    }
    if (this.creatures.hasPet()) return false;
    const c = this.creatures.findTameCandidate(this.player.position, 4.2);
    if (!c) return false;
    this.player.inventory.consumables.meat_bone = Math.max(
      0,
      this.player.inventory.consumables.meat_bone - 1
    );
    this.holdingMeat = false;
    this.player.setHoldingMeat(false);
    this.creatures.makePet(c);
    if (this.isLanMatch && this.lanClient) {
      // Online: o servidor passa a controlar o pet (segue o dono, ataca e pode ser abatido).
      this.lanClient.send({ type: 'pet:assign', creatureId: c.id });
    }
    this.audio.playPickup(true);
    this.addKillfeedEntry({
      killerName: 'Você',
      killerIsPlayer: true,
      victimName: `${c.spec.name} virou seu pet!`,
      victimIsPlayer: false,
      weaponName: 'Carne com Osso',
      headshot: false,
    });
    this.updateInteractionPrompt();
    this.hudAccum = 0;
    this.emitHudSnapshot();
    return true;
  }

  private handleInteract(fromLootTap = false): void {
    if (this.player.isDowned || this.player.inVehicleId) return;
    if (!fromLootTap && this.tryGiveMeatToAnimal()) return;
    // Uma ação de saque muda o que está no alcance: libera o scan para o próximo frame
    this.lootScanAtMs = 0;
    // Um único F/toque por gesto (teclas repetidas ou eventos duplicados não saqueiam em cascata)
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastInteractAt < 140) return;
    this.lastInteractAt = now;

    // Toque direto num item da aba de saque: saqueia na hora, sem cair nas prioridades de reanimação
    if (this.revivingTarget && !fromLootTap) {
      this.revivingTarget = null;
      this.revivingTimer = 0;
      this.updateInteractionPrompt();
      this.emitHudSnapshot();
      return;
    }

    // Inicia reanimação de 5 segundos em aliado bot nocauteado mais próximo
    // Se estiver carregando aliado e houver carro ao alcance, F entra no carro (não reanima).
    if (this.player.isCarryingAlly && this.nearVehicle && !fromLootTap) {
      this.handleVehicleToggle();
      return;
    }
    let bestMate: ReturnType<BotSystem['getTeammate']> = null;
    let bestMateDist = 4.2;
    const mates = this.bots.getTeammates();
    for (let i = 0; i < mates.length; i++) {
      const m = mates[i];
      if (m.state !== 'DOWNED') continue;
      if (m.carriedByPlayer) continue;
      if (m.inVehicleId) continue;
      const d = m.position.distanceTo(this.player.position);
      if (d < bestMateDist) {
        bestMateDist = d;
        bestMate = m;
      }
    }
    if (bestMate && !fromLootTap) {
      this.revivingTarget = { kind: 'bot', id: bestMate.id, name: bestMate.name };
      this.revivingTimer = 0;
      this.player.cancelHealing();
      this.weapons.cancelReload();
      this.audio.playPickup(false);
      this.updateInteractionPrompt();
      this.emitHudSnapshot();
      return;
    }

    // Se estiver carregando aliado e houver carro ao alcance, F entra no carro (não reanima).
    if (this.player.isCarryingAlly && this.nearVehicle && !fromLootTap) {
      this.handleVehicleToggle();
      return;
    }
    if (!fromLootTap && this.isLanMatch && this.mode !== 'solo' && this.nearDownedLanAllyId && this.lanClient) {
      const rp = this.lastServerPlayers.find((p) => p.id === this.nearDownedLanAllyId);
      if (rp && rp.isDowned && !rp.vehicleId && !this.lanCarriedTargets.has(rp.id) && rp.id !== this.carriedLanAllyId) {
        this.revivingTarget = { kind: 'lan', id: rp.id, name: rp.name };
        this.revivingTimer = 0;
        this.player.cancelHealing();
        this.weapons.cancelReload();
        this.audio.playPickup(false);
        this.updateInteractionPrompt();
        this.emitHudSnapshot();
        return;
      }
    }

    // Loja física: abre a estação de compra deste ponto (estoque próprio), independente do inventário.
    if (!fromLootTap && this.findNearbyShop()) {
      this.setModals({ shopOpen: true, inventoryOpen: false, mapOpen: false, paused: false });
      this.emitHudSnapshot();
      return;
    }

    // Saque com F, apenas ao alcance real. A seleção é feita com o scroll do mouse.
    const selectedEntry =
      this.lootMenuEntries.length > 0
        ? this.lootMenuEntries[Math.min(this.lootMenuSelected, this.lootMenuEntries.length - 1)]
        : null;

    if (selectedEntry?.kind === 'container') {
      const container = this.loot.containers.find((c) => c.id === selectedEntry.id && !c.opened);
      // Revalida a distância no momento do clique (impede saque remoto, inclusive via LAN)
      if (!container || !this.isLootInReach(container.position, GameEngine.LOOT_REACH_CONTAINER)) {
        this.updateInteractionPrompt();
        return;
      }
      if (this.isLanMatch && this.lanClient) {
        this.lanClient.send({ type: 'loot:claim', containerId: container.id });
      }
      this.loot.openContainer(container);
      this.audio.playChestOpen(container.rarity);
      this.player.playCameraAction('pickup');
      // Recalcula o menu na hora: a caixa aberta sai da lista e nenhuma outra é tocada
      this.scanLootMenu();
      this.updateInteractionPrompt();
      this.hudAccum = 0;
      this.emitHudSnapshot();
      return;
    }

    if (selectedEntry?.kind === 'item') {
      const targetLootItem = this.loot.items.find((it) => it.id === selectedEntry.id && !it.pickedUp);
      if (!targetLootItem || !this.isLootInReach(targetLootItem.position, GameEngine.LOOT_REACH_ITEM)) {
        this.updateInteractionPrompt();
        return;
      }
      // Com pet ativo, Carne com Osso não pode ser pega (fica no chão para depois).
      if (targetLootItem.consumableType === 'meat_bone' && this.creatures.hasPet()) {
        this.updateInteractionPrompt();
        return;
      }
      const isLocalDrop = targetLootItem.id.startsWith('localdrop_');
      if (this.isLanMatch && this.lanClient && !isLocalDrop) {
        this.pendingLootClaims.set(targetLootItem.id, targetLootItem);
        this.lanClient.send({ type: 'loot:claim', itemId: targetLootItem.id });
        return;
      }
      const res = this.loot.tryPickupItem(
        targetLootItem,
        this.player.inventory,
        true,
        this.isLanMatch
      );
      if (res.ok) {
        if (res.buff) this.applyBossBuff(res.buff as BossBuff);
        if (res.droppedItem) {
          this.broadcastDroppedLoot(res.droppedItem);
        }
        if (res.cashAdded) {
          this.player.cash += res.cashAdded;
          this.audio.playCashPickup();
          this.player.playCameraAction('cash');
        }
        if (res.weaponPicked) {
          this.weapons.cancelReload();
          this.player.triggerWeaponEquip();
        }
        if (targetLootItem.consumableType === 'extra_armor_vest' && this.player.applyExtraArmorVest()) {
          this.player.inventory.consumables.extra_armor_vest = Math.max(
            0,
            this.player.inventory.consumables.extra_armor_vest - 1
          );
        } else {
          this.audio.playPickup(targetLootItem.consumableType === 'armor_plate' || Boolean(res.cashAdded));
          if (!res.cashAdded) this.player.playCameraAction('pickup');
        }
        if (targetLootItem.consumableType === 'grapple') {
          this.player.hasGrapple = true;
          this.player.grappleCharges = this.player.grappleMaxCharges;
          this.player.grappleRechargeTimer = 0;
        }
        if (targetLootItem.consumableType === 'meat_bone') {
          this.holdingMeat = true;
          this.player.setHoldingMeat(true);
        }
      }
      // Reescaneia o menu: o próximo item já fica selecionado para saquear em sequência
      this.updateInteractionPrompt();
      this.hudAccum = 0;
      this.emitHudSnapshot();
      return;
    }

    // Sem saque por perto: F também entra/sai do veículo mais próximo
    if (!fromLootTap && this.nearVehicle) {
      this.handleVehicleToggle();
    }
  }

  private switchVehicleSeat(): void {
    if (!this.player.inVehicleId) return;
    const v = this.findVehicleById(this.player.inVehicleId);
    if (!v || v.destroyed) return;
    const myId = this.lanLocalPlayerId || 'player';
    const mate = !this.isLanMatch
      ? this.bots.getTeammates().find((m) => m.inVehicleId === v.id) || this.bots.getTeammate()
      : null;
    const mateId = mate && mate.inVehicleId === v.id ? mate.id : null;
    const order = ['driver', 'passenger', 'passenger2', 'passenger3'] as const;
    const occupantOf = (seat: (typeof order)[number]): string | null | undefined =>
      seat === 'driver'
        ? v.driverId
        : seat === 'passenger'
          ? v.passengerId
          : seat === 'passenger2'
            ? v.passenger2Id
            : v.passenger3Id;
    const current = order.indexOf((this.player.inVehicleSeat || 'passenger') as typeof order[number]);
    // Percorre os 4 bancos em ciclo: entra no primeiro banco livre (o seu conta como livre).
    for (let step = 1; step <= order.length; step++) {
      const seat = order[(Math.max(0, current) + step) % order.length];
      const occ = occupantOf(seat);
      if (occ && occ !== myId && occ !== mateId) continue;
      if (v.driverId === myId) v.driverId = null;
      if (v.passengerId === myId) v.passengerId = null;
      if (v.passenger2Id === myId) v.passenger2Id = null;
      if (v.passenger3Id === myId) v.passenger3Id = null;
      if (seat === 'driver') {
        v.driverId = myId;
        this.player.isAds = false;
        this.player.adsProgress = 0;
      } else if (seat === 'passenger') {
        v.passengerId = myId;
      } else if (seat === 'passenger2') {
        v.passenger2Id = myId;
      } else {
        v.passenger3Id = myId;
      }
      this.player.inVehicleSeat = seat;
      if (this.isLanMatch && this.lanClient) {
        this.lanClient.send({ type: 'vehicle:claim', vehicleId: v.id, action: 'switch_seat', seat });
      }
      this.audio.playPickup(false);
      break;
    }
    this.emitHudSnapshot();
  }

  private handleVehicleToggle(): void {
    const myId = this.lanLocalPlayerId || 'player';
    if (this.player.inVehicleId) {
      const v = this.findVehicleById(this.player.inVehicleId);
      let bailedInAir = false;
      if (v) {
        if (v.driverId === myId || this.player.inVehicleSeat === 'driver') v.driverId = null;
        if (v.passengerId === myId || this.player.inVehicleSeat === 'passenger') v.passengerId = null;
        if (v.passenger2Id === myId || this.player.inVehicleSeat === 'passenger2') v.passenger2Id = null;
        if (v.passenger3Id === myId || this.player.inVehicleSeat === 'passenger3') v.passenger3Id = null;
        if (!this.isLanMatch) {
          this.bots.bots.forEach((m) => {
            if (m.inVehicleId !== v.id) return;
            if (v.passengerId === m.id) v.passengerId = null;
            if (v.passenger2Id === m.id) v.passenger2Id = null;
            if (v.passenger3Id === m.id) v.passenger3Id = null;
            m.inVehicleId = null;
            m.bleedoutPausedUntil = 0;
          });
        }
        this.recentExitedVehicleId = v.id;
        this.vehicleExitGraceTimer = 1.85;
        const sideSign =
          this.player.inVehicleSeat === 'passenger'
            ? -1
            : this.player.inVehicleSeat === 'passenger2'
              ? 1
              : this.player.inVehicleSeat === 'passenger3'
                ? -1
                : 1;
        const sideX = Math.cos(v.rotationY) * sideSign;
        const sideZ = -Math.sin(v.rotationY) * sideSign;
        const floorY = this.world.getSupportHeight(v.position.x, v.position.z, v.position.y).y;
        const heightAboveGround = v.position.y - floorY;
        // Ponto de saída livre: se o jogador nasce dentro de um collider (prédio,
        // árvore, caixote), a colisão o trava numa "caixa invisível". Afasta e sobe
        // até o ponto estar livre antes de devolver o controle.
        let exitX = v.position.x + sideX * 2.9;
        let exitZ = v.position.z + sideZ * 2.9;
        let exitY = v.position.y;
        for (let attempt = 0; attempt < 8; attempt++) {
          if (!this.world.isInsideSolid(exitX, exitY, exitZ, 1.2)) break;
          exitX += sideX * 1.4;
          exitZ += sideZ * 1.4;
          exitY += 0.9;
        }
        if (v.type === 'helicopter' && heightAboveGround > 8.5) {
          bailedInAir = true;
          this.player.position.set(exitX, Math.max(exitY, v.position.y + 0.4), exitZ);
          this.player.velocity.set(sideX * 2.0, -1.0, sideZ * 2.0);
          this.player.isGrounded = false;
        } else {
          this.player.position.set(exitX, Math.max(exitY + 0.45, v.position.y + 0.45), exitZ);
          this.player.velocity.set(sideX * 2.4, 3.0, sideZ * 2.4);
          this.player.isGrounded = false;
        }
        if (this.isLanMatch && this.lanClient) {
          this.lanClient.send({
            type: 'vehicle:claim',
            vehicleId: v.id,
            action: 'exit',
            x: v.position.x,
            y: v.position.y,
            z: v.position.z,
            rotationY: v.rotationY,
            hp: v.hp,
            destroyed: v.destroyed,
          });
        }
      }
      this.player.inVehicleId = null;
      this.player.inVehicleSeat = null;
      this.vehicleCamActive = false;
      this.vehCamSideOffset = 0;
      this.audio.updateVehicleEngine(false, 0);
      if (bailedInAir) {
        this.phase = 'PARACHUTE';
        this.player.onParachuteOpen();
        this.audio.playPickup(false);
      }
      return;
    }

    if (this.nearVehicle && !this.nearVehicle.destroyed) {
      const near = this.nearVehicle;
      const allyBotSeat = !this.isLanMatch
        ? this.bots
            .getTeammates()
            .find(
              (m) =>
                m.inVehicleId === near.id &&
                [near.passengerId, near.passenger2Id, near.passenger3Id].includes(m.id)
            )
        : undefined;
      const seats = ['driver', 'passenger', 'passenger2', 'passenger3'] as const;
      const occupantOf = (seat: (typeof seats)[number]): string | null | undefined =>
        seat === 'driver'
          ? near.driverId
          : seat === 'passenger'
            ? near.passengerId
            : seat === 'passenger2'
              ? near.passenger2Id
              : near.passenger3Id;
      let seat: (typeof seats)[number] | null = null;
      for (const s of seats) {
        const occ = occupantOf(s);
        if (!occ || occ === myId || occ === allyBotSeat?.id) {
          seat = s;
          break;
        }
      }
      if (!seat) return;

      this.player.inVehicleId = near.id;
      this.player.inVehicleSeat = seat;
      if (seat === 'driver') near.driverId = myId;
      else if (seat === 'passenger') near.passengerId = myId;
      else if (seat === 'passenger2') near.passenger2Id = myId;
      else near.passenger3Id = myId;
      if (this.isLanMatch && this.lanClient) {
        this.lanClient.send({
          type: 'vehicle:claim',
          vehicleId: near.id,
          action: 'enter',
          seat,
          vehicleType: near.type,
          x: near.position.x,
          y: near.position.y,
          z: near.position.z,
          rotationY: near.rotationY,
          hp: near.hp,
        });
      }
      this.vehicleCamActive = false;
      this.player.hideAllPlayerModels();
      this.player.pitch = THREE.MathUtils.clamp(this.player.pitch, -0.58, 0.45);
      this.player.targetPitch = this.player.pitch;
      this.player.cancelHealing();
      this.weapons.cancelReload();
      this.audio.playPickup(true);
      // Se estiver carregando um aliado nocauteado no ombro, ele vai para o passageiro
      // e o sangramento dele fica pausado por 20s.
      if (this.player.carriedAllyId || this.carriedLanAllyId) {
        this.seatCarriedAllyInVehicle(near, seat);
      }
    }
  }

  /** Senta o aliado nocauteado carregado no ombro em um banco de passageiro livre. */
  private seatCarriedAllyInVehicle(v: VehicleData, playerSeat: string): boolean {
    const seats = ['passenger', 'passenger2', 'passenger3'] as const;
    const occ = (s: (typeof seats)[number]): string | null | undefined =>
      s === 'passenger' ? v.passengerId : s === 'passenger2' ? v.passenger2Id : v.passenger3Id;
    let free: (typeof seats)[number] | null = null;
    for (const s of seats) {
      if (s !== playerSeat && !occ(s)) {
        free = s;
        break;
      }
    }
    if (!free) return false;
    const setSeat = (seat: (typeof seats)[number], id: string): void => {
      if (seat === 'passenger') v.passengerId = id;
      else if (seat === 'passenger2') v.passenger2Id = id;
      else v.passenger3Id = id;
    };
    if (this.player.carriedAllyId) {
      const id = this.player.carriedAllyId;
      const b = this.bots.bots.find((x) => x.id === id);
      this.player.setCarriedAlly(null);
      if (!b || b.state !== 'DOWNED') return false;
      b.carriedByPlayer = false;
      b.inVehicleId = v.id;
      b.bleedoutPausedUntil = Date.now() + 20000;
      setSeat(free, b.id);
      this.audio.playPickup(false);
      this.emitHudSnapshot();
      return true;
    }
    if (this.carriedLanAllyId) {
      const id = this.carriedLanAllyId;
      this.carriedLanAllyId = null;
      this.player.setCarriedLanAlly(null);
      setSeat(free, id);
      if (this.lanClient) {
        this.lanClient.send({
          type: 'player:carry:vehicle',
          targetId: id,
          vehicleId: v.id,
          seat: free,
        });
      }
      this.audio.playPickup(false);
      this.emitHudSnapshot();
      return true;
    }
    return false;
  }

  private isFriendlyFireOn(): boolean {
    return this.isLanMatch ? this.lanFriendlyFire : this.settings.friendlyFire === true;
  }

  private buildWeaponHitContext(): ProjectileHitContext {
    return {
      playerPos: this.player.position,
      ignoreVehicleId: this.player.inVehicleId,
      lanMode: this.isLanMatch,
      localTeamId: this.lanLocalTeamId,
      gameMode: this.mode,
      friendlyFire: this.isFriendlyFireOn(),
      remotePlayers: this.remotePlayers,
      creatures: this.creatures,
      onLanHit: (report) => {
        if (this.isLanMatch && this.lanClient) {
          this.lanClient.send({
            type: 'player:fire',
            origin: { x: report.origin.x, y: report.origin.y, z: report.origin.z },
            end: { x: report.end.x, y: report.end.y, z: report.end.z },
            weaponName: report.weaponName,
            weaponCategory: report.weaponCategory,
            suppressed: report.suppressed,
            hitPlayerId: report.hitPlayerId,
            hitBotId: report.hitBotId,
            hitCreatureId: report.hitCreatureId,
            damage: report.damage,
            headshot: report.headshot,
          });
        }
      },
      onHitFeedback: (kind, dmg) => {
        this.hitmarker = kind;
        this.hitmarkerTimer = 0.18;
        this.player.damageDealt += dmg;
        this.hudAccum = 0.07;
      },
      onExplosionDamage: this.applyExplosionDamage,
      onExplosionShake: (center) => {
        const d = center.distanceTo(this.player.position);
        if (d < 42) {
          this.player.addCameraShake(THREE.MathUtils.clamp((1 - d / 42) * 0.65, 0.05, 0.65));
        }
      },
      onKill: this.handleBotKilled,
      onCreatureKill: this.handleCreatureKilled,
    };
  }

  /** Calcula o ponto exato sob o retículo central (mundo, bots e criaturas) para convergência em 3ª pessoa e veículos */
  private resolveAimConvergenceTarget(
    camPos: THREE.Vector3,
    camFwd: THREE.Vector3,
    minStartDist: number,
    maxRange: number
  ): THREE.Vector3 {
    const rayStart = camPos.clone().addScaledVector(camFwd, minStartDist);
    const traceLen = Math.max(15, maxRange - minStartDist);
    const worldHit = this.world.raycastWorld(rayStart, camFwd, traceLen);
    let bestDist = worldHit.hit ? worldHit.distance : traceLen;

    // Checa bots sob a mira (interseção cilíndrica exata em qualquer ângulo)
    const camHorizSq = camFwd.x * camFwd.x + camFwd.z * camFwd.z;
    for (let i = 0; i < this.bots.bots.length; i++) {
      const bot = this.bots.bots[i];
      if (bot.state === 'DEAD' || bot.state === 'DYING' || bot.state === 'PLANE' || bot.isTeammate) continue;
      if (camHorizSq < 1e-6) continue;
      const ox = rayStart.x - bot.position.x;
      const oz = rayStart.z - bot.position.z;
      const b = ox * camFwd.x + oz * camFwd.z;
      const c = ox * ox + oz * oz - 0.54 * 0.54;
      const disc = b * b - camHorizSq * c;
      if (disc < 0) continue;
      const tHit = (-b - Math.sqrt(disc)) / camHorizSq;
      if (tHit <= 0 || tHit >= bestDist) continue;
      const hitY = rayStart.y + camFwd.y * tHit;
      const botMaxY = bot.isSliding ? 1.28 : 1.92;
      if (hitY >= bot.position.y - 0.05 && hitY <= bot.position.y + botMaxY) {
        bestDist = tHit;
      }
    }

    // Checa criaturas sob a mira
    for (let i = 0; i < this.creatures.creatures.length; i++) {
      const cr = this.creatures.creatures[i];
      if (!cr.alive || camHorizSq < 1e-6) continue;
      const rad = cr.spec.radius + 0.25;
      const ox = rayStart.x - cr.position.x;
      const oz = rayStart.z - cr.position.z;
      const b = ox * camFwd.x + oz * camFwd.z;
      const c = ox * ox + oz * oz - rad * rad;
      const disc = b * b - camHorizSq * c;
      if (disc < 0) continue;
      const tHit = (-b - Math.sqrt(disc)) / camHorizSq;
      if (tHit <= 0 || tHit >= bestDist) continue;
      const hitY = rayStart.y + camFwd.y * tHit;
      if (hitY >= cr.position.y - 0.05 && hitY <= cr.position.y + cr.spec.bodyHeight + 0.15) {
        bestDist = tHit;
      }
    }

    return rayStart.addScaledVector(camFwd, Math.max(4, bestDist));
  }

  /** FOV base já adaptado ao formato da tela atual (16:9 nativo, compensado em 21:9) */
  private getBaseFov(): number {
    return adaptFovToAspect(this.settings.fov, this.camera?.aspect ?? CINEMA_ASPECT);
  }

  /**
   * Assistência de mira magnética no mobile: no instante do disparo a mira é puxada
   * levemente para o inimigo mais próximo dentro de um cone curto (máx. ~2,2°),
   * somente com linha de visão livre. Complementa a desaceleração (sticky aim) já
   * aplicada no giro da câmera.
   */
  private applyMobileAimAssist(): void {
    // Mesma assistência vale para o mobile (toque/giroscópio) e para o controle.
    const viaGamepad = this.gamepadAssistActive;
    const viaTouch = this.deviceIsTouch || isTouchDeviceDetected();
    if (!viaGamepad && !viaTouch) return;
    if (viaGamepad && this.settings.gamepadAimAssist === false) return;
    if (!viaGamepad && this.settings.mobileAimAssist === false) return;
    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) return;
    const wpn = this.player.inventory.weapons[this.player.inventory.activeSlot];
    if (!wpn) return;
    const cat = WEAPONS[wpn.defId].category;
    if (cat === 'melee') return;
    // Lunetas com overlay já têm precisão própria: nada de magnetismo
    if (this.player.getActiveOpticSpec().fullScopeOverlay) return;

    this.camera.getWorldDirection(this.tmpCamFwd);
    const aimY = this.player.stance === 'prone' ? 0.5 : this.player.stance === 'crouch' ? 1.0 : 1.25;
    const maxDist = this.player.isAds ? 130 : 95;
    // Celular: cone e correção bem menores (assistência fraca). Controle mantém o de antes.
    const strength = viaGamepad ? 1 : 0.22;
    let bestDot = this.player.isAds ? 0.9962 : 0.9931; // ~5° ADS / ~6,7° na cintura
    if (!viaGamepad) bestDot = this.player.isAds ? 0.9982 : 0.9966;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    let found = false;

    const consider = (px: number, py: number, pz: number) => {
      this.tmpVecA.set(px, py + aimY, pz).sub(this.camera.position);
      const dist = this.tmpVecA.length();
      if (dist < 2 || dist > maxDist) return;
      const dot = this.tmpVecA.dot(this.tmpCamFwd) / dist;
      if (dot <= bestDot) return;
      bestDot = dot;
      bestX = px;
      bestY = py + aimY;
      bestZ = pz;
      found = true;
    };

    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (!b.meshVisible || b.state === 'DEAD' || b.state === 'DYING' || b.isTeammate) continue;
      consider(b.position.x, b.position.y, b.position.z);
    }
    if (this.isLanMatch) {
      for (const av of this.remotePlayers.avatars.values()) {
        if (!av.state.alive || av.state.phase !== 'GROUND' || av.state.vehicleId) continue;
        if (this.mode !== 'solo' && av.state.teamId === this.lanLocalTeamId) continue;
        consider(av.position.x, av.position.y, av.position.z);
      }
    }
    if (!found) return;

    const dir = this.tmpVecB
      .set(
        bestX - this.camera.position.x,
        bestY - this.camera.position.y,
        bestZ - this.camera.position.z
      );
    const targetDist = dir.length();
    if (targetDist < 2) return;
    dir.divideScalar(targetDist);

    // Nunca "puxa" a mira através de paredes/rochas
    if (this.world.raycastWorld(this.camera.position, dir, targetDist - 0.5).hit) return;

    const desiredYaw = Math.atan2(-dir.x, -dir.z);
    let dYaw = desiredYaw - this.player.yaw;
    dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
    const desiredPitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    const dPitch = desiredPitch - this.player.pitch;

    const maxStep = (this.player.isAds ? 0.024 : 0.038) * strength; // ~1,4° / ~2,2° no controle
    const yawStep = THREE.MathUtils.clamp(dYaw * 0.8 * strength, -maxStep, maxStep);
    const pitchStep = THREE.MathUtils.clamp(dPitch * 0.8 * strength, -maxStep * 0.75, maxStep * 0.75);
    if (Math.abs(yawStep) > 0.0001 || Math.abs(pitchStep) > 0.0001) {
      this.player.applyMouseLook(yawStep, pitchStep, -1.45, 1.45);
      this.player.syncCameraQuaternionImmediate();
    }
  }

  /** Atualiza a timeline da finalização furtiva (iniciada com V ou botão Caveira). */
  private updateFinishingMove(delta: number): void {
    if (this.finishing.active) {
      this.finishing.update(delta, this.player, this.bots, this.camera);
      this.player.velocity.set(0, 0, 0);
      if (!this.finishing.active) {
        this.remotePlayers.frozenPlayerId = null;
        this.camera.fov = this.getBaseFov();
        this.camera.updateProjectionMatrix();
        this.hudAccum = 0;
        this.emitHudSnapshot();
      }
      return;
    }

  }

  /**
   * Inicia a finalização furtiva (tecla V ou botão Caveira no mobile).
   * Retorna false se não houver alvo válido ou o jogador não puder executar agora.
   */
  private tryStartFinishingMove(): boolean {
    if (this.finishing.active) return false;
    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) return false;
    if (
      !this.finishing.tryStart(this.player, this.buildFinishingTargets(), this.bots, {
        onFatal: (target) => this.handleFinishingFatal(target),
        onCancel: (target) => {
          // Vítima humana online: solta a trava dela no servidor.
          if (!this.isLanMatch || target.kind !== 'player') return;
          this.lanClient?.send({ type: 'player:finish:cancel', targetPlayerId: target.id });
        },
        onShot: (_target, category) => {
          // Estampido do disparo da animação (perto do jogador, sem atenuação espacial).
          this.audio.playGunshot(category as import('./types').WeaponCategory, false, 0);
          this.hitmarker = 'normal';
          this.hitmarkerTimer = 0.18;
          this.player.addCameraShake(category === 'shotgun' ? 0.26 : 0.14);
        },
      })
    ) {
      return false;
    }
    if (this.isLanMatch && this.finishing.target?.kind === 'player') {
      // Online: avisa o servidor JÁ no início da animação. Antes o aviso saía só no
      // frame fatal (~1,4 s depois) e a vítima ainda conseguia virar e atirar.
      this.lanClient?.send({ type: 'player:finish', targetPlayerId: this.finishing.target.id });
    }
    // Alvo humano: congela a pose local até o fim da timeline.
    this.remotePlayers.frozenPlayerId =
      this.finishing.target?.kind === 'player' ? this.finishing.target.id : null;
    this.player.isAds = false;
    this.weapons.cancelReload();
    this.hudAccum = 0;
    this.emitHudSnapshot();
    return true;
  }

  /** Alvos válidos agora: bots (offline e online) + jogadores humanos da LAN. */
  private buildFinishingTargets(): FinishingTargetRef[] {
    const out: FinishingTargetRef[] = [];
    const bots = this.bots.bots;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      if (!b || b.isTeammate || b.inVehicleId || b.hp <= 0) continue;
      if (
        b.state === 'DEAD' ||
        b.state === 'DYING' ||
        b.state === 'PLANE' ||
        b.state === 'PARACHUTE'
      ) {
        continue;
      }
      out.push({
        kind: 'bot',
        id: b.id,
        name: b.name,
        position: b.position,
        yaw: b.yaw,
        // Bots usam a convenção do rig: frente = (sin yaw, cos yaw).
        forwardX: Math.sin(b.yaw),
        forwardZ: Math.cos(b.yaw),
        downed: b.state === 'DOWNED',
        rig: b.rig,
        rigYaw: b.yaw,
      });
    }
    if (this.isLanMatch) {
      const humans = this.remotePlayers.getFinishingTargets(this.lanLocalTeamId, this.mode);
      for (let i = 0; i < humans.length; i++) out.push(humans[i]);
    }
    return out;
  }

  /** Frame fatal da finalização: dano letal, bônus de Execução e killfeed. */
  private handleFinishingFatal(target: FinishingTargetRef): void {
    // Online: a morte é autoritativa do servidor. A timeline continua no cliente
    // até o fim; o servidor confirma com hit:confirmed e anuncia o killfeed.
    if (this.isLanMatch) {
      if (target.kind === 'player') {
        // O servidor já foi avisado no início da animação e aplica a morte no
        // frame fatal dele (o cliente não pede de novo).
      } else {
        this.lanClient?.send({ type: 'player:finish', botId: target.id });
      }
      this.player.cash += 750; // bônus de Execução (economia é local no cliente)
      this.hitmarker = 'kill';
      this.hitmarkerTimer = 0.3;
      this.audio.playKnifeSlash(true);
      this.hudAccum = 0;
      this.emitHudSnapshot();
      return;
    }
    if (target.kind !== 'bot') return;
    const bot = this.bots.bots.find((b) => b.id === target.id);
    if (!bot) return;
    const res = this.bots.damageBot(
      bot,
      9999,
      'player',
      'Você',
      true,
      this.finishing.variantLabel ?? 'Finalização Furtiva',
      false,
      this.handleBotKilled
    );
    if (res.killed) {
      this.player.cash += 750;
      this.hitmarker = 'kill';
      this.hitmarkerTimer = 0.3;
      this.audio.playHitmarker(true, true);
      this.audio.playKnifeSlash(true);
      this.hudAccum = 0;
      this.emitHudSnapshot();
    }
  }

  private firePlayerWeapon(): void {
    if (this.finishing.active) return;
    // Travado como vítima de finalização: sem tiro até morrer ou o ataque acabar.
    if (this.isFinishingVictim) return;
    if (this.revivingTarget) {
      this.revivingTarget = null;
      this.revivingTimer = 0;
    }
    if (this.player.inVehicleId && this.player.inVehicleSeat === 'driver') return;
    const wpn = this.player.inventory.weapons[this.player.inventory.activeSlot];
    if (!wpn) return;
    const wpnCat = WEAPONS[wpn.defId].category;
    if (this.player.isInWater && wpnCat !== 'pistol' && wpnCat !== 'melee') return;
    if (this.player.isHealing) this.player.cancelHealing();

    // Garante câmera 100% atualizada com o último movimento do mouse (inclusive deltas ainda não aplicados)
    this.flushPendingLook();
    this.player.syncCameraQuaternionImmediate();
    // Aim assist mobile: magnetismo suave antes de calcular o raio do disparo
    this.applyMobileAimAssist();

    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
    // Bots próximos reagem ao disparo tentando desviar (strafe/slide).
    this.bots.reactToPlayerShot(
      this.player.position,
      this.tmpVecA.copy(this.player.position).addScaledVector(camFwd, 60)
    );
    let origin = this.camera.position.clone();
    let fwd = camFwd;
    let vehicleSpeedRatio = 0;

    if (this.player.inVehicleId) {
      const veh = this.findVehicleById(this.player.inVehicleId);
      const isHeli = veh?.type === 'helicopter';
      if (veh) {
        vehicleSpeedRatio = Math.min(1, Math.hypot(veh.speed, veh.lateralSpeed) / 30);
      }
      origin = new THREE.Vector3(
        this.player.position.x,
        this.player.position.y + (isHeli ? 1.45 : 1.55),
        this.player.position.z
      ).addScaledVector(right, isHeli ? 1.6 : 0.95);
      const aimTarget = this.resolveAimConvergenceTarget(
        this.camera.position,
        camFwd,
        isHeli ? 4.8 : 2.6,
        WEAPONS[wpn.defId].range
      );
      fwd = aimTarget.sub(origin).normalize();
    } else if (this.player.isThirdPerson) {
      const camToPlayer = this.camera.position.distanceTo(this.player.position);
      const minStart = Math.max(1.2, camToPlayer - 0.15);
      const aimTarget = this.resolveAimConvergenceTarget(
        this.camera.position,
        camFwd,
        minStart,
        WEAPONS[wpn.defId].range
      );
      const eyeH = this.player.stance === 'prone' ? 0.52 : this.player.stance === 'crouch' ? 1.06 : 1.56;
      origin = new THREE.Vector3(this.player.position.x, this.player.position.y + eyeH, this.player.position.z);
      fwd = aimTarget.sub(origin).normalize();
    } else {
      // 1ª pessoa: o projétil nasce no CANO da arma (não na cabeça) e converge para o ponto
      // exato da mira — o tracer sai do cano e o tiro continua acertando o retículo.
      this.player.getMuzzleWorldPosition(this.tmpShotOrigin);
      const aimTarget = this.resolveAimConvergenceTarget(
        this.camera.position,
        camFwd,
        0.9,
        WEAPONS[wpn.defId].range
      );
      origin.copy(this.tmpShotOrigin);
      // Alvo muito próximo (parede colada): mantém a direção do retículo para não torcer o tiro
      if (aimTarget.distanceToSquared(origin) > 2.25) {
        fwd = aimTarget.sub(origin).normalize();
      }
    }

    const fired = this.weapons.tryFire({
      inv: this.player.inventory,
      origin,
      forward: fwd,
      isAds: this.player.isAds,
      adsProgress: this.player.adsProgress,
      moving:
        this.keys.has('KeyW') ||
        this.keys.has('KeyA') ||
        this.keys.has('KeyS') ||
        this.keys.has('KeyD') ||
        Math.hypot(this.player.analogMoveX, this.player.analogMoveY) > 0.1,
      stance: this.player.stance,
      grounded: this.player.isGrounded,
      inVehicle: Boolean(this.player.inVehicleId),
      inWater: this.player.isInWater,
      vehicleSpeedRatio,
      hitContext: this.buildWeaponHitContext(),
      onRecoil: (impulse) => this.player.applyRecoil(impulse),
      onMeleeSlash: () => this.player.triggerMeleeSlash(),
      onMuzzleFlash: () => {
        this.player.triggerMuzzleFlash();
        this.tmpShotOrigin.copy(origin).addScaledVector(fwd, 0.85);
        this.lightPool.flash(0xffb84d, this.tmpShotOrigin, 5.5, 0.06);
      },
      onShellEject: () => {
        if (!this.player.isThirdPerson && !this.player.inVehicleId) {
          const ejectPos = origin
            .clone()
            .addScaledVector(fwd, 0.45)
            .addScaledVector(right, 0.22);
          ejectPos.y -= 0.14;
          this.particles.spawnShellCasing(ejectPos, right);
        }
      },
      onLanShotFired: (info) => {
        if (this.isLanMatch && this.lanClient) {
          this.lanClient.send({
            type: 'player:fire',
            origin: { x: info.origin.x, y: info.origin.y, z: info.origin.z },
            end: { x: info.end.x, y: info.end.y, z: info.end.z },
            weaponName: info.weaponName,
            weaponCategory: info.weaponCategory,
            suppressed: info.suppressed,
          });
        }
      },
    });
    if (fired) {
      this.hudAccum = 0.07;
    }
  }

  private addKillfeedEntry(entry: Omit<KillFeedEntry, 'id' | 'timestamp'>): void {
    this.killfeed.unshift({
      ...entry,
      id: `kf_${Date.now()}_${Math.random()}`,
      timestamp: performance.now(),
    });
    if (this.killfeed.length > 5) this.killfeed.length = 5;
  }

  private applyExplosionDamage = (
    center: THREE.Vector3,
    radius: number,
    maxDmg: number,
    killerName = 'Explosão de Veículo',
    weaponName = 'Veículo'
  ): void => {
    const ffExplosion = this.isFriendlyFireOn();
    // Online: bots e animais são autoritativos do servidor. O dano local é
    // enviado ao servidor em player:fire e aplicado uma única vez para todos.
    if (!this.isLanMatch) {
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (b.state === 'DEAD' || b.state === 'DYING') continue;
        if (!ffExplosion && b.isTeammate) continue;
        const d = b.position.distanceTo(center);
        if (d < radius) {
          // Queda mais forte que a linear: colado no centro mata, longe só machuca.
          const dmg = maxDmg * Math.pow(1 - d / radius, 1.35);
          const isPlayer = killerName === 'Você';
          const blastDx = b.position.x - center.x;
          const blastDz = b.position.z - center.z;
          const blastLen = Math.hypot(blastDx, blastDz) || 1;
          const res = this.bots.damageBot(
            b,
            dmg,
            isPlayer ? 'player' : '',
            killerName,
            isPlayer,
            weaponName,
            false,
            this.handleBotKilled,
            {
              dirX: blastDx / blastLen,
              dirZ: blastDz / blastLen,
              power: 1 + (1 - d / radius) * 1.4,
              kind: 'explosion',
            }
          );
          if (isPlayer) {
            this.player.damageDealt += dmg;
            this.audio.playHitmarker(false, res.killed);
          }
        }
      }

      for (let i = 0; i < this.creatures.creatures.length; i++) {
        const c = this.creatures.creatures[i];
        if (!c.alive) continue;
        const d = c.position.distanceTo(center);
        if (d < radius) {
          const dmg = maxDmg * Math.pow(1 - d / radius, 1.35);
          const isPlayer = killerName === 'Você';
          const res = this.creatures.damageCreature(
            c,
            dmg,
            isPlayer ? 'player' : '',
            killerName,
            isPlayer,
            weaponName,
            false,
            this.handleCreatureKilled
          );
          if (isPlayer) {
            this.player.damageDealt += dmg;
            this.audio.playHitmarker(false, res.killed);
          }
        }
      }
    }

    if (this.phase === 'GROUND') {
      const d = this.player.position.distanceTo(center);
      if (d < 42) {
        this.player.addCameraShake(THREE.MathUtils.clamp((1 - d / 42) * 0.72, 0.06, 0.72));
      }
      if (!this.isLanMatch && d < radius) {
        const dmg = maxDmg * Math.pow(1 - d / radius, 1.35);
        this.handlePlayerDamaged(dmg, center, killerName, weaponName, false, false, true);
      }
    }

    // Mantém a física dos corpos em ragdoll: granada/explosão arremessa cadáveres (bots, criaturas, player).
    this.ragdollFx?.applyBlast(center, radius, Math.max(6, maxDmg * 0.05));
    this.bots.applyRagdollBlast(center, radius, Math.max(6, maxDmg * 0.05));

    // LAN: reporta a explosão a bots e animais pelo mesmo caminho do tiro, para o
    // servidor aplicar o dano uma única vez em todos os clientes.
    if (this.isLanMatch && this.lanClient && killerName === 'Você') {
      const lanOrigin = { x: center.x, y: center.y + 0.2, z: center.z };
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (b.state === 'DEAD' || b.state === 'DYING') continue;
        if (!ffExplosion && b.isTeammate) continue;
        const d = b.position.distanceTo(center);
        if (d >= radius) continue;
        const dmg = Math.min(260, Math.max(1, Math.round(maxDmg * Math.pow(1 - d / radius, 1.35))));
        this.lanClient.send({
          type: 'player:fire',
          origin: lanOrigin,
          end: { x: b.position.x, y: b.position.y + 1.0, z: b.position.z },
          weaponName,
          weaponCategory: 'launcher',
          suppressed: false,
          hitBotId: b.id,
          damage: dmg,
          headshot: false,
        });
      }
      for (let i = 0; i < this.creatures.creatures.length; i++) {
        const c = this.creatures.creatures[i];
        if (!c.alive) continue;
        const d = c.position.distanceTo(center);
        if (d >= radius) continue;
        const dmg = Math.min(260, Math.max(1, Math.round(maxDmg * Math.pow(1 - d / radius, 1.35))));
        this.lanClient.send({
          type: 'player:fire',
          origin: lanOrigin,
          end: { x: c.position.x, y: c.position.y + c.spec.bodyHeight * 0.6, z: c.position.z },
          weaponName,
          weaponCategory: 'launcher',
          suppressed: false,
          hitCreatureId: c.id,
          damage: dmg,
          headshot: false,
        });
      }
    }

    // LAN: reporta a explosão aos jogadores remotos pelo mesmo caminho do tiro
    // (player:fire com hitPlayerId), que é o que o servidor usa para aplicar o dano.
    if (this.isLanMatch && this.lanClient && killerName === 'Você') {
      for (let i = 0; i < this.lastServerPlayers.length; i++) {
        const rp = this.lastServerPlayers[i];
        if (!rp.alive || rp.id === this.lanLocalPlayerId) continue;
        if (!this.isFriendlyFireOn() && this.mode !== 'solo' && rp.teamId === this.lanLocalTeamId) continue;
        const dx = rp.x - center.x;
        const dy = rp.y + 1.0 - center.y;
        const dz = rp.z - center.z;
        const d = Math.hypot(dx, dy, dz);
        if (d >= radius) continue;
        // O servidor limita cada acerto a 260 de dano.
        const dmg = Math.min(260, Math.max(1, Math.round(maxDmg * Math.pow(1 - d / radius, 1.35))));
        this.lanClient.send({
          type: 'player:fire',
          origin: { x: center.x, y: center.y + 0.2, z: center.z },
          end: { x: rp.x, y: rp.y + 1, z: rp.z },
          weaponName,
          weaponCategory: 'launcher',
          suppressed: false,
          hitPlayerId: rp.id,
          damage: dmg,
          headshot: false,
        });
      }
    }
  };

  private applyFireDamage = (
    center: THREE.Vector3,
    radius: number,
    dmg: number,
    killerName = 'Fogo',
    weaponName = 'Coquetel Molotov'
  ): void => {
    const isPlayer = killerName === 'Você';
    let anyPlayerHit = false;
    let anyKilled = false;

    const ffFire = this.isFriendlyFireOn();
    if (!this.isLanMatch) {
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (b.state === 'DEAD' || b.state === 'DYING') continue;
        if (!ffFire && b.isTeammate) continue;
        if (b.position.distanceTo(center) < radius) {
          const res = this.bots.damageBot(
            b,
            dmg,
            isPlayer ? 'player' : '',
            killerName,
            isPlayer,
            weaponName,
            false,
            this.handleBotKilled
          );
          if (isPlayer) {
            this.player.damageDealt += dmg;
            anyPlayerHit = true;
            if (res.killed) anyKilled = true;
          }
        }
      }

      for (let i = 0; i < this.creatures.creatures.length; i++) {
        const c = this.creatures.creatures[i];
        if (!c.alive) continue;
        if (c.position.distanceTo(center) < radius) {
          const res = this.creatures.damageCreature(
            c,
            dmg,
            isPlayer ? 'player' : '',
            killerName,
            isPlayer,
            weaponName,
            false,
            this.handleCreatureKilled
          );
          if (isPlayer) {
            this.player.damageDealt += dmg;
            anyPlayerHit = true;
            if (res.killed) anyKilled = true;
          }
        }
      }
    }

    if (anyPlayerHit) {
      this.hitmarker = anyKilled ? 'kill' : 'normal';
      this.hitmarkerTimer = 0.14;
      this.audio.playHitmarker(false, anyKilled);
    }

    if (this.phase === 'GROUND' && !this.isLanMatch && this.player.position.distanceTo(center) < radius) {
      this.handlePlayerDamaged(dmg * 0.75, center, killerName, weaponName);
    }
  };

  private handleBotKilled = (
    _killerId: string,
    killerName: string,
    killerIsPlayer: boolean,
    victimName: string,
    weaponName: string,
    headshot: boolean
  ): void => {
    if (killerIsPlayer) {
      this.player.kills++;
      this.player.cash += headshot ? KILL_CASH.headshot : KILL_CASH.normal;
    }
    this.addKillfeedEntry({
      killerName,
      killerIsPlayer,
      victimName,
      victimIsPlayer: false,
      weaponName,
      headshot,
    });
  };

  private handleCreatureKilled = (
    _killerId: string,
    killerName: string,
    killerIsPlayer: boolean,
    victimName: string,
    weaponName: string,
    headshot: boolean
  ): void => {
    this.addKillfeedEntry({
      killerName,
      killerIsPlayer,
      victimName,
      victimIsPlayer: false,
      weaponName,
      headshot,
    });
  };

  private dropAllInventoryOnDeath = (): void => {
    const pos = this.player.position.clone();
    const inv = this.player.inventory;
    // IDs com prefixo "drop_" para o servidor LAN aceitar e repassar o drop aos outros jogadores.
    const dropPrefix = `drop_${this.lanLocalPlayerId ?? 'solo'}_${Date.now().toString(36)}`;
    let dropSeq = 0;
    const spawnDrop = (
      spec: Omit<LootItem, 'id' | 'position' | 'pickedUp' | 'mesh'>,
      offset: THREE.Vector3
    ): LootItem => {
      const item = this.loot.spawnWorldItem(
        { ...spec, position: new THREE.Vector3(pos.x + offset.x, pos.y, pos.z + offset.z) },
        `${dropPrefix}_${dropSeq++}`
      );
      this.broadcastDroppedLoot(item);
      return item;
    };
    // Armas
    for (let s = 0; s < 2; s++) {
      const w = inv.weapons[s];
      if (w) {
        const def = WEAPONS[w.defId];
        spawnDrop(
          {
            kind: 'weapon',
            name: def ? def.name : w.defId,
            rarity: w.rarity,
            weapon: { ...w, attachments: [...w.attachments] },
          },
          new THREE.Vector3((s - 0.5) * 1.5, 0, 0.5)
        );
        inv.weapons[s] = null;
      }
    }
    // Munição
    (Object.keys(inv.ammo) as AmmoType[]).forEach((at, idx) => {
      const amt = inv.ammo[at];
      if (amt > 0) {
        spawnDrop(
          { kind: 'ammo', name: AMMO_LABELS[at], rarity: 'common', ammoType: at, amount: amt },
          new THREE.Vector3((idx % 3) * 0.8, 0, -0.8)
        );
        inv.ammo[at] = 0;
      }
    });
    // Consumíveis
    (Object.keys(inv.consumables) as ConsumableType[]).forEach((ct, idx) => {
      const amt = inv.consumables[ct];
      if (
        amt > 0 &&
        ct !== 'boss_speed' &&
        ct !== 'boss_jump' &&
        ct !== 'boss_aim' &&
        ct !== 'boss_dash' &&
        ct !== 'boss_quake' &&
        ct !== 'boss_steel' &&
        ct !== 'boss_pulse' &&
        ct !== 'boss_steam'
      ) {
        spawnDrop(
          {
            kind: 'consumable',
            name: CONSUMABLE_LABELS[ct],
            rarity: 'common',
            consumableType: ct,
            amount: amt,
          },
          new THREE.Vector3(-(idx % 3) * 0.8, 0, -0.8)
        );
        inv.consumables[ct] = 0;
      }
    });
    // Boss buffs
    if (this.player.hasBossSpeed) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_speed'],
          rarity: 'legendary',
          consumableType: 'boss_speed',
          amount: 1,
        },
        new THREE.Vector3(1.2, 0, 0)
      );
      this.player.hasBossSpeed = false;
      inv.consumables.boss_speed = 0;
    }
    if (this.player.hasBossJump) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_jump'],
          rarity: 'legendary',
          consumableType: 'boss_jump',
          amount: 1,
        },
        new THREE.Vector3(-1.2, 0, 0)
      );
      this.player.hasBossJump = false;
      inv.consumables.boss_jump = 0;
    }
    if (this.player.hasBossAim) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_aim'],
          rarity: 'legendary',
          consumableType: 'boss_aim',
          amount: 1,
        },
        new THREE.Vector3(0.6, 0, 1.2)
      );
      this.player.hasBossAim = false;
      inv.consumables.boss_aim = 0;
    }
    if (this.player.hasBossDash) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_dash'],
          rarity: 'legendary',
          consumableType: 'boss_dash',
          amount: 1,
        },
        new THREE.Vector3(-0.6, 0, 1.2)
      );
      this.player.hasBossDash = false;
      inv.consumables.boss_dash = 0;
    }
    if (this.player.hasBossQuake) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_quake'],
          rarity: 'legendary',
          consumableType: 'boss_quake',
          amount: 1,
        },
        new THREE.Vector3(0.9, 0, 1.6)
      );
      this.player.hasBossQuake = false;
      inv.consumables.boss_quake = 0;
    }
    if (this.player.hasBossSteel) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_steel'],
          rarity: 'legendary',
          consumableType: 'boss_steel',
          amount: 1,
        },
        new THREE.Vector3(-0.9, 0, 1.6)
      );
      this.player.hasBossSteel = false;
      inv.consumables.boss_steel = 0;
    }
    if (this.player.hasBossPulse) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_pulse'],
          rarity: 'legendary',
          consumableType: 'boss_pulse',
          amount: 1,
        },
        new THREE.Vector3(1.8, 0, 2.0)
      );
      this.player.hasBossPulse = false;
      inv.consumables.boss_pulse = 0;
    }
    if (this.player.hasBossSteam) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['boss_steam'],
          rarity: 'legendary',
          consumableType: 'boss_steam',
          amount: 1,
        },
        new THREE.Vector3(-1.8, 0, 2.0)
      );
      this.player.hasBossSteam = false;
      inv.consumables.boss_steam = 0;
    }
    // Gancho Tático
    if (this.player.hasGrapple) {
      spawnDrop(
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS['grapple'],
          rarity: 'epic',
          consumableType: 'grapple',
          amount: 1,
        },
        new THREE.Vector3(0, 0, 2.4)
      );
      this.player.hasGrapple = false;
      this.player.grappleCharges = 0;
      this.player.grappleRechargeTimer = 0;
      inv.consumables.grapple = 0;
    }
    // Granadas
    (Object.keys(inv.grenades) as GrenadeType[]).forEach((gt, idx) => {
      const amt = inv.grenades[gt];
      if (amt > 0) {
        spawnDrop(
          { kind: 'grenade', name: GRENADE_LABELS[gt], rarity: 'common', grenadeType: gt, amount: amt },
          new THREE.Vector3((idx % 2) * 0.6, 0, 1.0)
        );
        inv.grenades[gt] = 0;
      }
    });
    inv.activeSlot = 0;
  };

  private dropBossBuffsOnDeath = (): void => {
    const pos = this.player.position.clone();
    if (this.player.hasBossSpeed) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_speed'],
        rarity: 'legendary',
        consumableType: 'boss_speed',
        amount: 1,
        position: new THREE.Vector3(pos.x + 1.2, pos.y, pos.z),
      });
      this.player.hasBossSpeed = false;
      this.player.inventory.consumables.boss_speed = 0;
    }
    if (this.player.hasBossJump) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_jump'],
        rarity: 'legendary',
        consumableType: 'boss_jump',
        amount: 1,
        position: new THREE.Vector3(pos.x - 1.2, pos.y, pos.z),
      });
      this.player.hasBossJump = false;
      this.player.inventory.consumables.boss_jump = 0;
    }
    if (this.player.hasBossAim) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_aim'],
        rarity: 'legendary',
        consumableType: 'boss_aim',
        amount: 1,
        position: new THREE.Vector3(pos.x + 0.6, pos.y, pos.z + 1.2),
      });
      this.player.hasBossAim = false;
      this.player.inventory.consumables.boss_aim = 0;
    }
    if (this.player.hasBossDash) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_dash'],
        rarity: 'legendary',
        consumableType: 'boss_dash',
        amount: 1,
        position: new THREE.Vector3(pos.x - 0.6, pos.y, pos.z + 1.2),
      });
      this.player.hasBossDash = false;
      this.player.inventory.consumables.boss_dash = 0;
    }
    if (this.player.hasBossQuake) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_quake'],
        rarity: 'legendary',
        consumableType: 'boss_quake',
        amount: 1,
        position: new THREE.Vector3(pos.x + 0.9, pos.y, pos.z + 1.6),
      });
      this.player.hasBossQuake = false;
      this.player.inventory.consumables.boss_quake = 0;
    }
    if (this.player.hasBossSteel) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_steel'],
        rarity: 'legendary',
        consumableType: 'boss_steel',
        amount: 1,
        position: new THREE.Vector3(pos.x - 0.9, pos.y, pos.z + 1.6),
      });
      this.player.hasBossSteel = false;
      this.player.inventory.consumables.boss_steel = 0;
    }
    if (this.player.hasBossPulse) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_pulse'],
        rarity: 'legendary',
        consumableType: 'boss_pulse',
        amount: 1,
        position: new THREE.Vector3(pos.x + 1.8, pos.y, pos.z + 2.0),
      });
      this.player.hasBossPulse = false;
      this.player.inventory.consumables.boss_pulse = 0;
    }
    if (this.player.hasBossSteam) {
      this.loot.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS['boss_steam'],
        rarity: 'legendary',
        consumableType: 'boss_steam',
        amount: 1,
        position: new THREE.Vector3(pos.x - 1.8, pos.y, pos.z + 2.0),
      });
      this.player.hasBossSteam = false;
      this.player.inventory.consumables.boss_steam = 0;
    }
  };

  private spawnBossLoot = (pos: THREE.Vector3, species?: string, idPrefix?: string): LootItem[] => {
    const spawned: LootItem[] = [];
    let seq = 0;
    // Sorteio determinístico quando há prefixo (online): todos os clientes
    // recebem o mesmo loot e os mesmos IDs, sem precisar retransmitir itens.
    let rngState = 0;
    if (idPrefix) {
      for (let i = 0; i < idPrefix.length; i++) {
        rngState = (Math.imul(rngState, 31) + idPrefix.charCodeAt(i)) >>> 0;
      }
      rngState = (rngState ^ 0x9e3779b9) >>> 0;
    }
    const rand = (): number => {
      if (!idPrefix) return Math.random();
      rngState = (rngState + 0x6d2b79f5) | 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const spawn = (
      spec: Omit<LootItem, 'id' | 'pickedUp' | 'mesh'>
    ): void => {
      const id = idPrefix ? `${idPrefix}_${seq++}` : undefined;
      spawned.push(this.loot.spawnWorldItem(spec, id));
    };
    const bossWeapons = ['hdr_anti_materiel', 'awm_arctic', 'barrett_m82', 'kilo_141', 'scar_h'];
    for (let i = 0; i < 3; i++) {
      const defId = bossWeapons[Math.floor(rand() * bossWeapons.length)];
      const w = createWeaponInstance(
        defId,
        'legendary',
        [],
        idPrefix ? `${idPrefix}_w${i}` : nextUid('wpn')
      );

      spawn({
        kind: 'weapon',
        name: WEAPONS[defId].name,
        rarity: 'legendary',
        position: new THREE.Vector3(pos.x + (i - 1) * 1.6, pos.y, pos.z + (i % 2) * 1.2),
        weapon: w,
      });
    }
    // 2 itens especiais do boss
    const dropAbility = (kind: ConsumableType, x: number): void => {
      spawn({
        kind: 'consumable',
        name: CONSUMABLE_LABELS[kind],
        rarity: 'legendary',
        consumableType: kind,
        amount: 1,
        position: new THREE.Vector3(x, pos.y, pos.z),
      });
    };
    if (species === 'bigfoot') {
      dropAbility('boss_aim', pos.x + 2.5);
      dropAbility('boss_dash', pos.x - 2.5);
    } else if (species === 'minotaur') {
      dropAbility('boss_quake', pos.x + 2.5);
      dropAbility('boss_steel', pos.x - 2.5);
    } else if (species === 'golem') {
      dropAbility('boss_pulse', pos.x + 2.5);
      dropAbility('boss_steam', pos.x - 2.5);
    } else {
      dropAbility('boss_speed', pos.x + 2.5);
      dropAbility('boss_jump', pos.x - 2.5);
    }
    return spawned;
  };

  private handlePlayerDamaged(
    amount: number,
    attackerPos: THREE.Vector3 | null,
    attackerName: string,
    weaponName: string,
    isGas = false,
    forceKill = false,
    explosive = false,
    deathCause?: 'roadkill' | 'fall'
  ): void {
    if (this.phase !== 'GROUND') return;
    // Dano de terceiro antes do frame fatal interrompe a finalização e devolve o controle.
    if (this.finishing.active) this.finishing.cancel(this.player, this.bots);
    const teamMates = !this.isLanMatch && this.mode !== 'solo' ? this.bots.getTeammates() : [];
    const canBeRevivedByAlly = forceKill
      ? false
      : teamMates.some((m) => m.state !== 'DEAD' && m.state !== 'DYING' && m.state !== 'DOWNED');
    const res = this.player.takeDamage(amount, isGas, canBeRevivedByAlly);
    this.damageFlash = 1.0;

    if (this.player.isDowned && this.player.inVehicleId) {
      const v = this.findVehicleById(this.player.inVehicleId);
      if (v) {
        if (this.player.inVehicleSeat === 'driver') v.driverId = null;
        if (this.player.inVehicleSeat === 'passenger') v.passengerId = null;
        if (this.player.inVehicleSeat === 'passenger2') v.passenger2Id = null;
        if (this.player.inVehicleSeat === 'passenger3') v.passenger3Id = null;
      }
      this.player.inVehicleId = null;
      this.player.inVehicleSeat = null;
      this.vehicleCamActive = false;
    }

    if (attackerPos) {
      const dx = attackerPos.x - this.player.position.x;
      const dz = attackerPos.z - this.player.position.z;
      this.damageDirAngle = Math.atan2(dx, dz) - this.player.yaw;
      // Marca de onde veio o disparo que acertou o jogador
      this.pushSoundIndicator('gunshot', attackerPos.x, attackerPos.z);
    }

    if (res.died) {
      if (deathCause === 'roadkill') this.audio.playDeathByRoadkill();
      else if (deathCause === 'fall') this.audio.playDeathByFall();
      if (this.isBossAttackerName(attackerName)) this.audio.playBossSound('finish');
                this.audio.stopForestMusic();
          this.forestMusicActive = false;
          this.audio.stopMountainMusic();
    this.audio.stopFieldsMusic();
    this.audio.stopRefineryMusic();
          this.audio.stopFieldsMusic();
          this.audio.stopRefineryMusic();
          this.mountainMusicActive = false;
        this.fieldsMusicActive = false;
        this.refineryMusicActive = false;
      this.fieldsMusicActive = false;
      this.refineryMusicActive = false;
          this.audio.stopHeartbeat();
          // TDM tem respawn com kit novo: morte não larga loot no chão.
      if (!this.tdmArena) this.dropAllInventoryOnDeath();
      this.startKillCam('offline', attackerName, weaponName, attackerPos, null, explosive);
    }
  }

  /**
   * Kill cam: posiciona a câmera atrás do assassino (ou orbitando o corpo, se o disparo veio de longe/desconhecido)
   * por alguns segundos antes de liberar a tela de eliminação ou o modo espectador.
   */
  private startKillCam(
    mode: 'offline' | 'lan',
    killerName: string,
    killerWeapon: string,
    attackerPos: THREE.Vector3 | null,
    attackerId: string | null,
    explosive = false
  ): void {
    this.killerName = killerName;
    this.killerWeapon = killerWeapon;
    this.killCamKillerName = killerName;
    this.killCamWeaponName = killerWeapon;
    this.killCamPending = { mode, killerName, killerWeapon };
    this.killCamTimer = this.killCamDuration;
    this.killCamTargetId = attackerId;
    this.killCamHasAttackerPos = Boolean(attackerPos);
    if (attackerPos) this.killCamAttackerPos.copy(attackerPos);

    this.revivingTarget = null;
    this.revivingTimer = 0;
    this.player.isAds = false;
    this.player.adsProgress = 0;
    this.player.cancelHealing();
    this.weapons.cancelReload();
    if (this.player.inVehicleId) {
      const v = this.findVehicleById(this.player.inVehicleId);
      if (v) {
        if (this.player.inVehicleSeat === 'driver') v.driverId = null;
        if (this.player.inVehicleSeat === 'passenger') v.passengerId = null;
        if (this.player.inVehicleSeat === 'passenger2') v.passenger2Id = null;
        if (this.player.inVehicleSeat === 'passenger3') v.passenger3Id = null;
      }
    }
    this.player.inVehicleId = null;
    this.player.inVehicleSeat = null;
    this.vehicleCamActive = false;
    this.audio.updateVehicleEngine(false, 0);
    // Corpo do jogador cai com ragdoll físico durante a kill cam.
    let rdx = 0;
    let rdz = -1;
    if (attackerPos) {
      const ddx = this.player.position.x - attackerPos.x;
      const ddz = this.player.position.z - attackerPos.z;
      const dl = Math.hypot(ddx, ddz);
      if (dl > 0.05) {
        rdx = ddx / dl;
        rdz = ddz / dl;
      }
    }
    const explosiveDeath = explosive || this.isExplosiveDeathCause(killerWeapon, killerName);
    if (explosiveDeath) {
      // Explosão: corpo arremessado para longe do centro da explosão, com força proporcional à proximidade.
      const blastDist = attackerPos
        ? Math.hypot(this.player.position.x - attackerPos.x, this.player.position.z - attackerPos.z)
        : 0;
      const near = attackerPos ? THREE.MathUtils.clamp(1 - blastDist / 14, 0.35, 1) : 0.85;
      const hasDir = Boolean(attackerPos) && blastDist > 0.15;
      let ex = rdx;
      let ez = rdz;
      if (!hasDir) {
        const ang = Math.random() * Math.PI * 2;
        ex = Math.sin(ang);
        ez = Math.cos(ang);
      }
      this.player.startDeathRagdoll(ex, ez, this.ragdollFx, {
        speed: 8.5 + 6.5 * near,
        lift: 5.8 + 3.8 * near,
        spin: 1.9,
      });
    } else {
      this.player.startDeathRagdoll(rdx, rdz, this.ragdollFx);
    }
    // Primeiro a câmera segue o próprio corpo caindo; a kill cam entra depois.
    this.deathFollowTimer = this.deathFollowDuration;
    this.deathFollowDir.set(rdx, 0, rdz);
    this.deathFollowLookInit = false;
    this.damageFlash = 0.9;
    this.phase = 'KILLCAM';
    this.emitHudSnapshot();
  }

  /** Mortes por explosão (granada, lançador, veículo, C4, etc.) arremessam o corpo no ragdoll. */
  private isExplosiveDeathCause(weaponName: string, killerName: string): boolean {
    const text = `${weaponName ?? ''} ${killerName ?? ''}`.toLowerCase();
    return /explos|granada|fragmenta|rpg|m[ií]ssil|foguete|lan[çc]a|bomba|c4|mina|nuclear/.test(text);
  }

  /** True quando o nome do assassino é do Boss ("Guardião da Floresta", "Guardião (Pedra)" etc.). */
  private isBossAttackerName(name: string | undefined | null): boolean {
    const n = (name ?? '').toLowerCase();
    return (
      n.includes('guardi') ||
      n.includes('boss') ||
      n.includes('pé grande') ||
      n.includes('bigfoot') ||
      n.includes('montanha') ||
      n.includes('touro colossal') ||
      n.includes('golem')
    );
  }

  private resetKillCam(): void {
    this.killCamTimer = 0;
    this.deathFollowTimer = 0;
    this.deathFollowLookInit = false;
    this.killCamPending = null;
    this.killCamTargetId = null;
    this.killCamHasAttackerPos = false;
    this.killCamKillerName = '';
    this.killCamWeaponName = '';
  }

  private finishKillCam(): void {
    // Guarda de onde veio o tiro: no TDM o jogador renasce no lado oposto ao assassino.
    const killerPos = this.killCamHasAttackerPos ? this.killCamAttackerPos.clone() : null;
    const pending = this.killCamPending;
    this.killCamPending = null;
    this.killCamTimer = 0;
    this.deathFollowTimer = 0;
    this.deathFollowLookInit = false;
    this.killCamTargetId = null;
    this.killCamHasAttackerPos = false;
    this.player.hideAllPlayerModels();
    if (!pending) return;
    // TDM: morte não encerra a partida. Inimigo pontua e o jogador volta na base.
    if (this.tdmArena) {
      this.tdmScoreEnemies++;
      this.tdmPlayerDeaths++;
      if (this.tdmScoreEnemies >= this.tdmTargetScore) {
        this.endMatch(false, pending.killerName || 'Equipe inimiga', pending.killerWeapon || 'Combate');
        return;
      }
      this.respawnPlayerTdm(killerPos);
      return;
    }
    if (pending.mode === 'lan') {
      this.beginSpectating(pending.killerName, pending.killerWeapon);
    } else if (this.hasLivingOfflineTeammate()) {
      // Duos/Squad offline: continua assistindo o aliado até ele comprar o retorno.
      this.beginSpectating(pending.killerName, pending.killerWeapon);
    } else {
      this.endMatch(false, pending.killerName, pending.killerWeapon);
    }
  }

  /** Existe aliado bot vivo em Duos/Squad offline (sem contar TDM, que tem respawn próprio)? */
  private handleVehicleDestroyed(veh: VehicleData): void {
    if (!veh) return;
    // LAN: o servidor mata os ocupantes (e joga dano em respingo) — evita desync.
    if (this.isLanMatch) {
      if (this.lanClient) {
        this.lanClient.send({ type: 'vehicle:destroyed', vehicleId: veh.id });
      }
      // Limpa estado local do veículo do jogador, se estiver nele.
      if (this.player.inVehicleId === veh.id) {
        this.player.inVehicleId = null;
        this.player.inVehicleSeat = null;
        this.vehicleCamActive = false;
      }
      return;
    }
    // Offline: mata todo mundo dentro do veículo (aliados e nocautedos também).
    if (this.player.inVehicleId === veh.id && this.phase === 'GROUND') {
      this.handlePlayerDamaged(99999, veh.position, 'Explosão de Veículo', 'Veículo', false, true, true);
    }
    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (b.inVehicleId !== veh.id) continue;
      if (b.state === 'DEAD' || b.state === 'DYING') continue;
      this.bots.forceKillBot(
        b,
        '',
        'Explosão de Veículo',
        false,
        'Veículo',
        false,
        this.handleBotKilled
      );
    }
  }

  private hasLivingOfflineTeammate(): boolean {
    if (this.mode === 'solo' || this.tdmArena) return false;
    const mates = this.bots.getTeammates();
    for (let i = 0; i < mates.length; i++) {
      const m = mates[i];
      if (m.state !== 'DEAD' && m.state !== 'DYING' && m.state !== 'DOWNED') return true;
    }
    return false;
  }

  /** Câmera atrás do próprio corpo, acompanhando a queda/arremesso antes da kill cam. */
  private updateDeathFollow(delta: number): void {
    this.deathFollowTimer = Math.max(0, this.deathFollowTimer - delta);
    let bx = this.player.position.x;
    let by = this.player.position.y + 0.9;
    let bz = this.player.position.z;
    if (this.ragdollFx.isActive('player') && this.ragdollFx.getPosition('player', this.tmpVecA)) {
      bx = this.tmpVecA.x;
      by = this.tmpVecA.y;
      bz = this.tmpVecA.z;
    }
    // Fica atrás do corpo em relação ao sentido do voo: o cadáver se afasta da câmera.
    const dl = Math.hypot(this.deathFollowDir.x, this.deathFollowDir.z) || 1;
    const ux = this.deathFollowDir.x / dl;
    const uz = this.deathFollowDir.z / dl;
    const camX = bx - ux * 3.4 + uz * 0.85;
    const camZ = bz - uz * 3.4 - ux * 0.85;
    let camY = by + 1.75;
    const floorY = groundHeightAt(camX, camZ);
    if (camY < floorY + 1.0) camY = floorY + 1.0;
    const back = 5.5;
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, camX, back, delta);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, camY, back, delta);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, camZ, back, delta);
    const lookX = bx;
    const lookY = by + 0.35;
    const lookZ = bz;
    if (!this.deathFollowLookInit) {
      this.deathFollowLook.set(lookX, lookY, lookZ);
      this.deathFollowLookInit = true;
    } else {
      this.deathFollowLook.x = THREE.MathUtils.damp(this.deathFollowLook.x, lookX, 10, delta);
      this.deathFollowLook.y = THREE.MathUtils.damp(this.deathFollowLook.y, lookY, 10, delta);
      this.deathFollowLook.z = THREE.MathUtils.damp(this.deathFollowLook.z, lookZ, 10, delta);
    }
    this.camera.lookAt(this.deathFollowLook);
  }

  /** Rede, partículas e HUD comuns às câmeras de morte (seguir o corpo e kill cam). */
  private afterKillCamFrame(delta: number): void {
    // No online mantém o resto do mundo sincronizado durante a câmera de morte
    if (this.isLanMatch) {
      this.remotePlayers.syncPlayers(
        this.lastServerPlayers,
        this.lanLocalPlayerId,
        this.lanLocalTeamId,
        this.mode,
        delta
      );
      this.bots.syncFromServer(
        this.lastServerBots,
        this.player.position,
        delta,
        this.planePos,
        this.lastServerBotsFull,
        this.camera,
        this.lanLocalTeamId
      );
      this.creatures.syncRemote(this.lastServerCreatures, delta, this.player.position, this.lanLocalPlayerId);
    }
    this.particles.update(delta);

    this.hudAccum += delta;
    if (this.hudAccum >= 0.12) {
      this.hudAccum = 0;
      this.emitHudSnapshot();
    }
  }

  private updateKillCam(delta: number): void {
    // Câmera de morte: segue o corpo por um instante antes da kill cam.
    if (this.deathFollowTimer > 0) {
      this.updateDeathFollow(delta);
      this.afterKillCamFrame(delta);
      return;
    }
    let victimX = this.player.position.x;
    let victimY = this.player.position.y;
    let victimZ = this.player.position.z;
    // A câmera acompanha o tronco do ragdoll (inclusive quando o corpo é arremessado).
    if (this.ragdollFx.isActive('player') && this.ragdollFx.getPosition('player', this.tmpVecA)) {
      victimX = this.tmpVecA.x;
      victimY = this.tmpVecA.y - 0.55;
      victimZ = this.tmpVecA.z;
    }
    const progress = 1 - Math.max(0, this.killCamTimer) / this.killCamDuration;

    let ax = this.killCamAttackerPos.x;
    let ay = this.killCamAttackerPos.y;
    let az = this.killCamAttackerPos.z;
    let known = this.killCamHasAttackerPos;

    if (this.killCamTargetId) {
      for (let i = 0; i < this.lastServerPlayers.length; i++) {
        const p = this.lastServerPlayers[i];
        if (p.id === this.killCamTargetId) {
          ax = p.x;
          ay = p.y;
          az = p.z;
          known = true;
          break;
        }
      }
      if (!known) {
        for (let i = 0; i < this.creatures.creatures.length; i++) {
          const c = this.creatures.creatures[i];
          if (c.id === this.killCamTargetId) {
            ax = c.position.x;
            ay = c.position.y;
            az = c.position.z;
            known = true;
            break;
          }
        }
      }
      if (!known) {
        for (let i = 0; i < this.bots.bots.length; i++) {
          const b = this.bots.bots[i];
          if (b.id === this.killCamTargetId) {
            ax = b.position.x;
            ay = b.position.y;
            az = b.position.z;
            known = true;
            break;
          }
        }
      }
    }

    // Zoom de luneta/ADS não deve vazar para a kill cam (nunca entra travada no zoom)
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, this.getBaseFov(), 6, delta);

    const orbit = Math.sin(progress * Math.PI);
    const dx = victimX - ax;
    const dz = victimZ - az;
    const dist = Math.hypot(dx, dz);
    let camX: number;
    let camY: number;
    let camZ: number;
    let lookX: number;
    let lookY: number;
    let lookZ: number;

    if (known && dist > 0.001 && dist < 80) {
      // Direção assassino -> vítima (usada para enquadrar o disparo de onde ele saiu)
      const ux = dx / dist;
      const uz = dz / dist;
      const sideX = uz;
      const sideZ = -ux;
      if (dist > 2.4) {
        // Sobre o ombro do assassino: recuado e deslocado de lado, com folga para
        // nunca entrar no corpo do assassino nem tapar a vítima, que fica ao fundo.
        const back = 2.0 + orbit * 0.45;
        const side = 1.45 + orbit * 0.55;
        camX = ax - ux * back + sideX * side;
        camZ = az - uz * back + sideZ * side;
        camY = ay + 1.68 + orbit * 0.12;
        lookX = victimX;
        lookY = victimY + 0.95;
        lookZ = victimZ;
      } else {
        // Abate corpo a corpo: perfil lateral enquadrando assassino e vítima juntos
        const midX = (ax + victimX) * 0.5;
        const midZ = (az + victimZ) * 0.5;
        const range = 2.5 + orbit * 0.45;
        camX = midX + sideX * range;
        camZ = midZ + sideZ * range;
        camY = Math.max(ay, victimY) + 1.55 + orbit * 0.1;
        lookX = midX;
        lookY = (ay + victimY) * 0.5 + 1.0;
        lookZ = midZ;
      }
    } else if (known) {
      // Tiro muito distante: órbita baixa sobre o corpo mirando a origem do disparo
      const ang = Math.atan2(az - victimZ, ax - victimX) + 0.55 + orbit * 0.8;
      camX = victimX + Math.cos(ang) * 4.4;
      camZ = victimZ + Math.sin(ang) * 4.4;
      camY = victimY + 2.1;
      lookX = ax;
      lookY = ay + 1.2;
      lookZ = az;
    } else {
      // Morte sem autor conhecido (gás, sangramento, explosão): órbita ao redor do corpo
      const ang = orbit * 1.9;
      camX = victimX + Math.cos(ang) * 3.8;
      camZ = victimZ + Math.sin(ang) * 3.8;
      camY = victimY + 2.35;
      lookX = victimX;
      lookY = victimY + 0.9;
      lookZ = victimZ;
    }

    // Viagem cinematográfica: sai do assassino e vai até o corpo do personagem,
    // terminando com o jogador se vendo caído no chão.
    const travel = THREE.MathUtils.smoothstep(progress, 0.18, 0.8);
    if (travel > 0.0001) {
      const fromAng = known ? Math.atan2(ax - victimX, az - victimZ) : progress * 2;
      const bodyAng = fromAng + 0.55 + progress * 0.5;
      const bodyRadius = 3.0 - 0.55 * travel;
      const endX = victimX + Math.sin(bodyAng) * bodyRadius;
      const endZ = victimZ + Math.cos(bodyAng) * bodyRadius;
      const endY = victimY + 1.45 - 0.3 * travel;
      camX += (endX - camX) * travel;
      camZ += (endZ - camZ) * travel;
      camY += (endY - camY) * travel;
      lookX += (victimX - lookX) * travel;
      lookY += (victimY + 0.6 - lookY) * travel;
      lookZ += (victimZ - lookZ) * travel;
    }

    const floorY = groundHeightAt(camX, camZ);
    if (camY < floorY + 0.9) camY = floorY + 0.9;

    const rate = 7;
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, camX, rate, delta);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, camY, rate, delta);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, camZ, rate, delta);
    this.camera.lookAt(lookX, lookY, lookZ);

    this.afterKillCamFrame(delta);

    this.killCamTimer -= delta;
    if (this.killCamTimer <= 0) {
      this.finishKillCam();
    }
  }

  /** Existe algum aliado (dupla/esquadra) vivo na sala? */
  private hasLivingAlly(): boolean {
    if (this.mode === 'solo') return false;
    for (let i = 0; i < this.lastServerPlayers.length; i++) {
      const p = this.lastServerPlayers[i];
      if (p.id === this.lanLocalPlayerId) continue;
      if (p.teamId !== this.lanLocalTeamId) continue;
      if (p.alive) return true;
    }
    return false;
  }

  /**
   * Jogador eliminado no modo online passa a assistir o aliado vivo.
   * A partida só encerra quando não resta nenhum aliado vivo (ou quando ele é reanimado).
   */
  private beginSpectating(killerName: string, killerWeapon: string): void {
    this.killerName = killerName;
    this.killerWeapon = killerWeapon;
    this.revivingTarget = null;
    this.revivingTimer = 0;
    this.player.isAds = false;
    this.player.adsProgress = 0;
    this.player.cancelHealing();
    this.weapons.cancelReload();
    this.player.inVehicleId = null;
    this.player.inVehicleSeat = null;
    this.vehicleCamActive = false;
    this.audio.updateVehicleEngine(false, 0);

    // Sem aliado vivo ele NÃO cai na tela de fim: continua assistindo qualquer
    // jogador vivo (inimigo) ou um bot até o servidor encerrar a partida.
    this.spectating = true;
    this.phase = 'SPECTATING';
    this.player.hideAllPlayerModels();
    this.spectateTargetId = null;
    this.spectateTargetName = '';
    this.pickSpectateTarget();
    this.emitHudSnapshot();
  }

  private pickSpectateTarget(): void {
    let bestId: string | null = null;
    let bestName = '';
    let bestDist = Infinity;
    if (!this.isLanMatch) {
      // Offline: assiste o aliado bot vivo com mais dinheiro (mais perto de comprar o retorno).
      let bestCash = -1;
      const mates = this.bots.getTeammates();
      for (let i = 0; i < mates.length; i++) {
        const m = mates[i];
        if (m.state === 'DEAD' || m.state === 'DYING' || m.state === 'PLANE') continue;
        const cash = m.cash ?? 0;
        const d = m.position.distanceTo(this.player.position);
        if (cash > bestCash || (cash === bestCash && d < bestDist)) {
          bestCash = cash;
          bestDist = d;
          bestId = m.id;
          bestName = m.name;
        }
      }
      this.spectateTargetId = bestId;
      this.spectateTargetName = bestName;
      return;
    }
    const pick = (id: string, name: string, x: number, z: number): void => {
      const d = Math.hypot(x - this.player.position.x, z - this.player.position.z);
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
        bestName = name;
      }
    };
    // 1º aliados vivos; 2º qualquer jogador vivo; 3º bot vivo.
    for (let i = 0; i < this.lastServerPlayers.length; i++) {
      const p = this.lastServerPlayers[i];
      if (p.id === this.lanLocalPlayerId || !p.alive) continue;
      if (this.mode !== 'solo' && p.teamId === this.lanLocalTeamId) pick(p.id, p.name, p.x, p.z);
    }
    if (!bestId) {
      for (let i = 0; i < this.lastServerPlayers.length; i++) {
        const p = this.lastServerPlayers[i];
        if (p.id === this.lanLocalPlayerId || !p.alive) continue;
        pick(p.id, p.name, p.x, p.z);
      }
    }
    if (!bestId) {
      for (let i = 0; i < this.lastServerBots.length; i++) {
        const b = this.lastServerBots[i];
        if (b.state === 'DEAD' || b.state === 'DYING') continue;
        pick(b.id, b.name, b.x, b.z);
      }
    }
    this.spectateTargetId = bestId;
    this.spectateTargetName = bestName;
  }

  /** Atualiza a câmera e o mundo visível enquanto o jogador eliminado assiste o aliado */
  private updateSpectator(delta: number, elapsed: number): void {
    let target: import('./types').RemotePlayerNetState | null = null;
    for (let i = 0; i < this.lastServerPlayers.length; i++) {
      const p = this.lastServerPlayers[i];
      if (p.id === this.lanLocalPlayerId) continue;
      if (this.mode !== 'solo' && p.teamId !== this.lanLocalTeamId) continue;
      if (!p.alive) continue;
      if (!target || p.id === this.spectateTargetId) {
        target = p;
        if (p.id === this.spectateTargetId) break;
      }
    }

    // Sem aliado vivo: assiste qualquer jogador vivo (inimigo também).
    if (!target) {
      for (let i = 0; i < this.lastServerPlayers.length; i++) {
        const p = this.lastServerPlayers[i];
        if (p.id === this.lanLocalPlayerId || !p.alive) continue;
        if (!target || p.id === this.spectateTargetId) {
          target = p;
          if (p.id === this.spectateTargetId) break;
        }
      }
    }
    // Sem humano: assiste um bot vivo até o servidor encerrar a partida.
    let botTarget: import('./types').LanBotNetState | null = null;
    if (!target) {
      for (let i = 0; i < this.lastServerBots.length; i++) {
        const b = this.lastServerBots[i];
        if (b.state === 'DEAD' || b.state === 'DYING') continue;
        if (!botTarget || b.id === this.spectateTargetId) {
          botTarget = b;
          if (b.id === this.spectateTargetId) break;
        }
      }
    }
    if (!target && !botTarget) {
      // Nada para assistir agora: espera o fim da partida vir do servidor.
      this.particles.update(delta);
      return;
    }

    const watchedId = target ? target.id : botTarget!.id;
    const watchedName = target ? target.name : botTarget!.name;
    if (watchedId !== this.spectateTargetId) {
      this.spectateTargetId = watchedId;
      this.spectateTargetName = watchedName;
    }

    // Mantém o resto do mundo vivo na tela do espectador
    this.remotePlayers.syncPlayers(
      this.lastServerPlayers,
      this.lanLocalPlayerId,
      this.lanLocalTeamId,
      this.mode,
      delta
    );
    const avatarPos = target ? this.remotePlayers.getAvatarPosition(target.id) : null;
    const focusX = avatarPos ? avatarPos.x : target ? target.x : botTarget!.x;
    const focusY = avatarPos ? avatarPos.y : target ? target.y : botTarget!.y;
    const focusZ = avatarPos ? avatarPos.z : target ? target.z : botTarget!.z;
    const focusYaw =
      (target ? this.remotePlayers.getAvatarYaw(target.id) : 0) ||
      (target ? target.yaw : botTarget!.yaw);
    this.tmpVecA.set(focusX, focusY, focusZ);
    this.bots.syncFromServer(
      this.lastServerBots,
      this.tmpVecA,
      delta,
      this.planePos,
      this.lastServerBotsFull,
      this.camera,
      this.lanLocalTeamId
    );
    this.creatures.syncRemote(this.lastServerCreatures, delta, this.tmpVecA, this.lanLocalPlayerId);
    this.particles.update(delta);

    // Câmera em 3ª pessoa ATRÁS do alvo, olhando para a frente dele.
    // Jogador remoto: frente = (-sin, -cos) → costas em (+sin, +cos).
    // Bot do servidor: frente = (+sin, +cos) → costas em (-sin, -cos).
    const camDist = 7.5; // distância da câmera
    const camHeight = 3.2; // altura da câmera
    const backSign = target ? 1 : -1;
    const desiredX = focusX + backSign * Math.sin(focusYaw) * camDist;
    const desiredZ = focusZ + backSign * Math.cos(focusYaw) * camDist;
    const desiredY = focusY + camHeight;
    const rate = 6.5;
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, desiredX, rate, delta);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, desiredY, rate, delta);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, desiredZ, rate, delta);
    this.camera.lookAt(focusX, focusY + 1.4, focusZ);

    this.survivalTime += delta;
    this.hudAccum += delta;
    if (this.hudAccum >= 0.12) {
      this.hudAccum = 0;
      this.emitHudSnapshot();
    }
    this.skyUniforms.uTime.value = elapsed;
    this.waterUniforms.uTime.value = elapsed;
  }

  /**
   * Espectador offline (Duos/Squad com bots): a câmera segue o aliado vivo e o
   * aliado compra o retorno do jogador assim que junta SHOP_PRICES.revive.
   */
  private updateOfflineSpectator(delta: number): void {
    const mates = this.bots.getTeammates();
    let target: BotAgent | null = null;
    for (let i = 0; i < mates.length; i++) {
      const m = mates[i];
      if (m.state === 'DEAD' || m.state === 'DYING' || m.state === 'PLANE') continue;
      if (m.id === this.spectateTargetId) {
        target = m;
        break;
      }
      if (!target) target = m;
    }
    if (!target) {
      // Último aliado caiu: acabou a partida.
      this.endMatch(false, this.killerName, this.killerWeapon);
      return;
    }
    if (target.id !== this.spectateTargetId) {
      this.spectateTargetId = target.id;
      this.spectateTargetName = target.name;
    }

    // Aliado com dinheiro suficiente compra o retorno do jogador na hora.
    if ((target.cash ?? 0) >= SHOP_PRICES.revive) {
      this.buyPlayerReviveByAlly(target);
      return;
    }

    // Vitória do time mesmo com o jogador eliminado: o aliado venceu os inimigos.
    let enemiesAlive = 0;
    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (b.state !== 'DEAD' && b.state !== 'DYING' && !b.isTeammate) enemiesAlive++;
    }
    if (enemiesAlive === 0) {
      this.endMatch(true, '', '');
      return;
    }

    // Câmera em 3ª pessoa atrás do aliado olhando para a frente dele.
    // Bot: frente = (+sin(yaw), +cos(yaw)); atrás = (-sin(yaw), -cos(yaw)).
    const camDist = 7.2;
    const camHeight = 3.2;
    const desiredX = target.position.x - Math.sin(target.yaw) * camDist;
    const desiredZ = target.position.z - Math.cos(target.yaw) * camDist;
    const desiredY = target.position.y + camHeight;
    const rate = 6.5;
    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, desiredX, rate, delta);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, desiredY, rate, delta);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, desiredZ, rate, delta);
    this.camera.lookAt(target.position.x, target.position.y + 1.4, target.position.z);
  }

  /** Aliado paga o preço de reviver e o jogador volta de paraquedas (avião de redeploy). */
  private buyPlayerReviveByAlly(bot: BotAgent): void {
    bot.cash = Math.max(0, (bot.cash ?? 0) - SHOP_PRICES.revive);
    this.addKillfeedEntry({
      killerName: bot.name,
      killerIsPlayer: false,
      victimName: 'Você reimplantado!',
      victimIsPlayer: true,
      weaponName: 'Loja Tática',
      headshot: false,
    });
    this.killerName = '';
    this.killerWeapon = '';
    this.audio.playPickup(true);
    this.beginRedeployPlane();
  }

  /** Dinheiro do aliado que está sendo assistido (para mostrar no HUD do espectador). */
  private getSpectatedAllyCash(): number {
    if (!this.spectateTargetId) return 0;
    const mates = this.bots.getTeammates();
    for (let i = 0; i < mates.length; i++) {
      if (mates[i].id === this.spectateTargetId) return mates[i].cash ?? 0;
    }
    return 0;
  }

  private endMatch(won: boolean, killerName: string, killerWeapon: string): void {
    // Itens largados valem só para a partida atual: some tudo ao encerrar.
    this.loot.removeDroppedItems();
    this.pendingLootClaims.clear();
    this.resetKillCam();
    this.exitPointerLock();
    this.resetNukeSequence();
    this.revivingTarget = null;
    this.revivingTimer = 0;
    this.botBeingRevivedState = null;
    this.audio.updateVehicleEngine(false, 0);
    if (this.isLanMatch) {
      this.placement = won ? 1 : Math.max(1, this.placement || this.lanAliveCount);
    } else {
      const aliveBots = this.bots.getAliveCount();
      this.placement = won ? 1 : aliveBots + 1;
    }
    this.killerName = killerName;
    this.killerWeapon = killerWeapon;
    if (this.tdmArena) {
      this.placement = won ? 1 : 2;
    }

    const prog = applyMatchProgression({
      kills: this.player.kills,
      damageDealt: this.player.damageDealt,
      survivalTime: this.survivalTime,
      placement: this.placement,
      won,
    });
    this.xpEarned = prog.xpEarned;
    this.phase = won ? 'VICTORY' : 'ELIMINATED';
    if (won) {
      this.player.hideAllPlayerModels();
    } else {
      this.player.triggerDeathCamera();
    }
    this.emitHudSnapshot();
  }

  private resetNukeSequence(): void {
    if (this.nukeSeq) {
      this.scene.remove(this.nukeSeq.heliGroup);
      if (this.nukeSeq.bombModel) {
        this.scene.remove(this.nukeSeq.bombModel.group);
        this.nukeSeq.bombModel.dispose();
      }
      if (this.nukeSeq.blast) {
        this.scene.remove(this.nukeSeq.blast.group);
        this.nukeSeq.blast.dispose();
      }
      this.nukeSeq = null;
    }
    this.remotePlayers?.setNukeEvacuees([]);
    this.player?.clearCutscenePose();
    if (this.mapGroup) this.mapGroup.visible = true;
    this.zone?.setVisible(this.phase !== 'LOBBY');
    this.loot?.setWorldVisible(true);
    if (this.vehicles) {
      for (let i = 0; i < this.vehicles.vehicles.length; i++) {
        this.vehicles.vehicles[i].group.visible = true;
      }
    }
    this.applyTimeOfDay(this.settings.timeOfDay);
    this.camera.fov = this.getBaseFov();
    this.syncCameraFrustum();
    this.camera.updateProjectionMatrix();
  }

  private startNukeCutscene(
    buyerName: string,
    pickupPos: THREE.Vector3,
    isBuyer: boolean,
    isAlly: boolean,
    buyerTeamId: number,
    escapeDir: THREE.Vector3,
    evacIds: string[] = []
  ): void {
    if (this.nukeSeq) return;
    this.resetKillCam();
    this.remotePlayers.setNukeEvacuees(evacIds);
    this.mouseDownLeft = false;
    this.player.isAds = false;
    this.player.adsProgress = 0;
    this.player.isHoldingBreath = false;
    this.player.hideAllPlayerModels();
    this.player.cancelHealing();
    this.player.cancelGrapple(false);
    this.weapons.cancelReload();
    this.audio.updateVehicleEngine(false, 0);

    if (this.player.inVehicleId) {
      const curV = this.findVehicleById(this.player.inVehicleId);
      if (curV) curV.driverId = null;
      this.player.inVehicleId = null;
      this.vehicleCamActive = false;
    }

    // Reseta FOV e alcance de câmera para enquadramento cinematográfico completo da bomba e explosão
    this.camera.fov = 72;
    this.camera.far = Math.max(this.camera.far, 3600);
    this.camera.updateProjectionMatrix();

    const groundY = Math.max(WATER_LEVEL + 0.35, this.world.getSupportHeight(pickupPos.x, pickupPos.z, pickupPos.y + 1.5).y);
    pickupPos.y = groundY;

    const dir = escapeDir.clone().setY(0);
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    dir.normalize();
    const rightDir = new THREE.Vector3(dir.z, 0, -dir.x).normalize();

    const bx = THREE.MathUtils.clamp(pickupPos.x - dir.x * 105, -MAP_HALF + 140, MAP_HALF - 140);
    const bz = THREE.MathUtils.clamp(pickupPos.z - dir.z * 105, -MAP_HALF + 140, MAP_HALF - 140);
    const by = Math.max(WATER_LEVEL + 0.25, groundHeightAt(bx, bz));
    const bombTarget = new THREE.Vector3(bx, by, bz);

    const heliModel = createVehicleModel('helicopter');
    heliModel.group.scale.setScalar(1.22);
    const heliYaw = Math.atan2(dir.x, dir.z);
    heliModel.group.position.copy(pickupPos).addScaledVector(dir, 78).add(new THREE.Vector3(0, 32, 0));
    heliModel.group.rotation.set(0, heliYaw, 0);
    this.scene.add(heliModel.group);

    this.audio.playNukeSiren();
    this.particles.spawnSmokeCloud(pickupPos, 0x22c55e, 4.2);

    this.nukeSeq = {
      active: true,
      timer: 0,
      stage: 'EXFIL_APPROACH',
      buyerName,
      buyerTeamId,
      isBuyer,
      isAlly,
      evacIds,
      pickupPos,
      escapeDir: dir,
      rightDir,
      bombTarget,
      heliGroup: heliModel.group,
      heliRotors: heliModel.rotors || [],
      bombModel: null,
      blast: null,
      detonated: false,
      finished: false,
    };
  }

  private updateNukeCutscene(delta: number, elapsed: number): void {
    const seq = this.nukeSeq;
    if (!seq) return;

    seq.timer += delta;
    const t = seq.timer;

    // Rotores do helicóptero de extração em velocidade máxima
    if (seq.heliRotors[0]) seq.heliRotors[0].rotation.y += 28 * delta;
    if (seq.heliRotors[1]) seq.heliRotors[1].rotation.x += 42 * delta;

    const heliYaw = Math.atan2(seq.escapeDir.x, seq.escapeDir.z);
    const startHeliPos = seq.pickupPos.clone().addScaledVector(seq.escapeDir, 78).add(new THREE.Vector3(0, 32, 0));
    const hoverPos = seq.pickupPos.clone().add(new THREE.Vector3(0, 1.9, 0));
    const aliveMates = !this.isLanMatch
      ? this.bots.getTeammates().filter((m) => m.state !== 'DEAD')
      : [];

    // Quem embarca: lista autoritativa do servidor (comprador + aliados vivos).
    // Quem está morto apenas assiste à cutscene.
    const localIsEvacuee =
      seq.isBuyer ||
      seq.isAlly ||
      (this.lanLocalPlayerId !== null && seq.evacIds.includes(this.lanLocalPlayerId));
    const localCanBoard =
      localIsEvacuee && this.phase !== 'ELIMINATED' && this.phase !== 'SPECTATING';

    if (t < 2.6) {
      seq.stage = 'EXFIL_APPROACH';
      const p = THREE.MathUtils.clamp(t / 2.6, 0, 1);
      const ease = 1 - Math.pow(1 - p, 2.4);
      seq.heliGroup.position.lerpVectors(startHeliPos, hoverPos, ease);
      seq.heliGroup.rotation.set((1 - ease) * -0.18, heliYaw, 0);

      if (Math.random() < delta * 14) {
        this.particles.spawnSmokeCloud(seq.pickupPos, 0x22c55e, 1.2);
      }

      if (localCanBoard) {
        const standPos = seq.isBuyer
          ? seq.pickupPos
          : seq.pickupPos.clone().addScaledVector(seq.rightDir, -2.0);
        this.player.setCutscenePose(standPos, heliYaw + Math.PI, false);
      }
      aliveMates.forEach((mate, mIdx) => {
        const offsetLat = (mIdx % 2 === 0 ? 1 : -1) * (1.8 + Math.floor(mIdx / 2) * 1.3);
        const mateStand = seq.pickupPos
          .clone()
          .addScaledVector(seq.rightDir, offsetLat)
          .addScaledVector(seq.escapeDir, -mIdx * 0.9);
        setSubtreeVisible(mate.rig.group, true);
        mate.rig.parachute.visible = false;
        mate.rig.group.position.copy(mateStand);
        mate.rig.group.rotation.set(0, heliYaw, 0);
      });
      if (this.isLanMatch) {
        this.remotePlayers.poseForNukeExfil(seq.buyerTeamId, this.mode, false, (idx) => ({
          pos: seq.pickupPos.clone().addScaledVector(seq.rightDir, idx % 2 === 0 ? 2.0 : -2.0),
          yaw: heliYaw + Math.PI,
          seated: false,
        }));
      }

      // Câmera atrás/ao lado do jogador observando o helicóptero pousando
      const camPos = seq.pickupPos
        .clone()
        .addScaledVector(seq.escapeDir, -7.2)
        .addScaledVector(seq.rightDir, -3.4)
        .add(new THREE.Vector3(0, 2.5, 0));
      const lookTarget = new THREE.Vector3().lerpVectors(seq.pickupPos, seq.heliGroup.position, 0.55);
      this.camera.position.copy(camPos);
      this.camera.lookAt(lookTarget);
    } else if (t < 3.2) {
      seq.stage = 'BOARDED';
      const p = THREE.MathUtils.clamp((t - 2.6) / 0.6, 0, 1);
      const boardPos = hoverPos.clone().add(new THREE.Vector3(0, p * 4.5, 0)).addScaledVector(seq.escapeDir, p * 4.0);
      seq.heliGroup.position.copy(boardPos);
      seq.heliGroup.rotation.set(p * 0.12, heliYaw, 0);

      const buyerSeat = boardPos.clone().addScaledVector(seq.rightDir, 1.48).addScaledVector(seq.escapeDir, 0.7).add(new THREE.Vector3(0, 0.16, 0));
      const allySeat = boardPos.clone().addScaledVector(seq.rightDir, -1.48).addScaledVector(seq.escapeDir, 0.7).add(new THREE.Vector3(0, 0.16, 0));

      if (localCanBoard) {
        this.player.setCutscenePose(seq.isBuyer ? buyerSeat : allySeat, heliYaw + Math.PI + (seq.isBuyer ? 0.65 : -0.65), true);
      }
      aliveMates.forEach((mate, mIdx) => {
        const seatBase = mIdx % 2 === 0 ? allySeat : buyerSeat;
        const seatPos = seatBase.clone().addScaledVector(seq.escapeDir, -Math.floor(mIdx / 2) * 0.8);
        setSubtreeVisible(mate.rig.group, true);
        mate.rig.parachute.visible = false;
        mate.rig.group.position.copy(seatPos);
        mate.rig.group.rotation.set(0, heliYaw + (mIdx % 2 === 0 ? -0.65 : 0.65), 0);
        mate.rig.torso.position.y = 0.62;
        mate.rig.torso.rotation.set(0.06, 0, 0);
        mate.rig.leftLeg.position.y = 0.56;
        mate.rig.rightLeg.position.y = 0.56;
        mate.rig.leftLeg.rotation.set(-1.18, 0, -0.08);
        mate.rig.rightLeg.rotation.set(-1.18, 0, 0.08);
        mate.rig.leftArm.rotation.set(-0.55, -0.25, -0.08);
        mate.rig.rightArm.rotation.set(-0.62, 0.15, 0.06);
      });
      if (this.isLanMatch) {
        this.remotePlayers.poseForNukeExfil(seq.buyerTeamId, this.mode, false, (idx) => ({
          pos: idx % 2 === 0 ? allySeat : buyerSeat,
          yaw: heliYaw + Math.PI + (idx % 2 === 0 ? -0.65 : 0.65),
          seated: true,
        }));
      }

      const camPos = boardPos
        .clone()
        .addScaledVector(seq.escapeDir, 10.5)
        .addScaledVector(seq.rightDir, 6.2)
        .add(new THREE.Vector3(0, 2.8, 0));
      this.camera.position.copy(camPos);
      this.camera.lookAt(boardPos);
    } else if (t < 6.0) {
      seq.stage = 'BOMB_FALLING';
      const p = THREE.MathUtils.clamp((t - 3.2) / 2.8, 0, 1);
      const flyDist = 4.0 + p * 82.0;
      const flyAlt = 6.4 + p * 42.0;
      const heliPos = seq.pickupPos
        .clone()
        .addScaledVector(seq.escapeDir, flyDist)
        .add(new THREE.Vector3(0, flyAlt, 0));
      seq.heliGroup.position.copy(heliPos);
      seq.heliGroup.rotation.set(0.18, heliYaw, Math.sin(elapsed * 2.2) * 0.04);

      const buyerSeat = heliPos.clone().addScaledVector(seq.rightDir, 1.48).addScaledVector(seq.escapeDir, 0.7).add(new THREE.Vector3(0, 0.16, 0));
      const allySeat = heliPos.clone().addScaledVector(seq.rightDir, -1.48).addScaledVector(seq.escapeDir, 0.7).add(new THREE.Vector3(0, 0.16, 0));

      if (localCanBoard) {
        this.player.setCutscenePose(seq.isBuyer ? buyerSeat : allySeat, heliYaw + Math.PI + (seq.isBuyer ? 0.65 : -0.65), true);
      }
      aliveMates.forEach((mate, mIdx) => {
        const seatBase = mIdx % 2 === 0 ? allySeat : buyerSeat;
        const seatPos = seatBase.clone().addScaledVector(seq.escapeDir, -Math.floor(mIdx / 2) * 0.8);
        setSubtreeVisible(mate.rig.group, true);
        mate.rig.group.position.copy(seatPos);
        mate.rig.group.rotation.set(0, heliYaw + (mIdx % 2 === 0 ? -0.65 : 0.65), 0);
      });
      if (this.isLanMatch) {
        this.remotePlayers.poseForNukeExfil(seq.buyerTeamId, this.mode, false, (idx) => ({
          pos: idx % 2 === 0 ? allySeat : buyerSeat,
          yaw: heliYaw + Math.PI + (idx % 2 === 0 ? -0.65 : 0.65),
          seated: true,
        }));
      }

      // Instancia e anima a bomba nuclear gigante caindo com rastro de fogo atrás do helicóptero
      if (!seq.bombModel) {
        seq.bombModel = createNuclearBombModel();
        seq.bombModel.group.scale.setScalar(4.2);
        this.scene.add(seq.bombModel.group);
      }
      const bombStartY = seq.bombTarget.y + 210;
      const bombCurY = THREE.MathUtils.lerp(bombStartY, seq.bombTarget.y + 4, Math.pow(p, 1.45));
      seq.bombModel.group.position.set(seq.bombTarget.x, bombCurY, seq.bombTarget.z);
      seq.bombModel.group.rotation.y += delta * 3.0;
      seq.bombModel.thrusterFlame.scale.y = 0.85 + Math.random() * 0.65;
      if (Math.random() < delta * 26) {
        this.particles.spawnSmokeCloud(
          new THREE.Vector3(seq.bombTarget.x, bombCurY + 12, seq.bombTarget.z),
          0xf97316,
          4.2
        );
      }

      // Câmera cinematográfica enquadrando o helicóptero de fuga + a bomba nuclear caindo em chamas ao fundo
      const camPos = heliPos
        .clone()
        .addScaledVector(seq.escapeDir, 15.5)
        .addScaledVector(seq.rightDir, 9.5)
        .add(new THREE.Vector3(0, 4.4, 0));
      const lookPos = new THREE.Vector3().lerpVectors(heliPos, seq.bombModel.group.position, 0.48);
      this.camera.position.copy(camPos);
      this.camera.lookAt(lookPos);
    } else {
      seq.stage = 'DETONATION';
      const postT = t - 6.0;

      if (!seq.detonated) {
        seq.detonated = true;
        if (seq.bombModel) {
          this.scene.remove(seq.bombModel.group);
          seq.bombModel.dispose();
          seq.bombModel = null;
        }

        seq.blast = createNukeBlastEffect(seq.bombTarget);
        this.scene.add(seq.blast.group);
        this.audio.playNukeExplosion();
        this.flashbangAlpha = 0.94;
        this.damageFlash = 0.55;

        // Oblitera TODO o mapa, prédios, casas, árvores, rochas, zona, loot e veículos restantes
        this.mapGroup.visible = false;
        this.zone.setVisible(false);
        this.loot.setWorldVisible(false);
        this.planeGroup.visible = false;
        for (let i = 0; i < this.vehicles.vehicles.length; i++) {
          this.vehicles.vehicles[i].group.visible = false;
        }
        for (let i = 0; i < this.creatures.creatures.length; i++) {
          const c = this.creatures.creatures[i];
          c.alive = false;
          c.rig.group.visible = false;
        }

        // Atmosfera nuclear apocalíptica pós-detonação
        this.sunLight.color.setHex(0xfb923c);
        this.sunLight.intensity = 2.4;
        this.hemiLight.color.setHex(0xfdba74);
        this.hemiLight.groundColor.setHex(0x291509);
        this.skyUniforms.uTopColor.value.setHex(0x451a03);
        this.skyUniforms.uHorizonColor.value.setHex(0xc2410c);
        this.renderer.setClearColor(0x7c2d12, 1);
        if (this.scene.fog && this.scene.fog instanceof THREE.FogExp2) {
          this.scene.fog.color.setHex(0x9a3412);
          this.scene.fog.density = 0.0014;
        }

        // Mata TODOS os bots inimigos no mapa e atribui todas as kills para quem comprou a Nuke
        if (!this.isLanMatch) {
          let nukeKills = 0;
          for (let i = 0; i < this.bots.bots.length; i++) {
            const b = this.bots.bots[i];
            if (b.isTeammate) continue;
            if (b.state !== 'DEAD') {
              b.state = 'DEAD';
              b.hp = 0;
              b.rig.group.visible = false;
              b.meshVisible = false;
              nukeKills++;
            }
          }
          if (nukeKills > 0) {
            this.player.kills += nukeKills;
            this.player.damageDealt += nukeKills * 100;
            this.addKillfeedEntry({
              killerName: 'Você',
              killerIsPlayer: true,
              victimName: `Todos no Mapa (${nukeKills})`,
              victimIsPlayer: false,
              weaponName: 'BOMBA NUCLEAR',
              headshot: false,
            });
          }
        } else {
          // Em LAN oculta os bots locais imediatamente após o clarão (mortes oficiais no servidor)
          for (let i = 0; i < this.bots.bots.length; i++) {
            const b = this.bots.bots[i];
            b.state = 'DEAD';
            b.rig.group.visible = false;
          }
        }
      }

      seq.blast?.update(postT);

      const flyDist = 86.0 + postT * 36.0;
      const flyAlt = 48.4 + postT * 18.0;
      const heliPos = seq.pickupPos
        .clone()
        .addScaledVector(seq.escapeDir, flyDist)
        .add(new THREE.Vector3(0, flyAlt, 0));
      seq.heliGroup.position.copy(heliPos);
      seq.heliGroup.rotation.set(0.14, heliYaw, Math.sin(elapsed * 2.5) * 0.05);

      const buyerSeat = heliPos.clone().addScaledVector(seq.rightDir, 1.48).addScaledVector(seq.escapeDir, 0.7).add(new THREE.Vector3(0, 0.16, 0));
      const allySeat = heliPos.clone().addScaledVector(seq.rightDir, -1.48).addScaledVector(seq.escapeDir, 0.7).add(new THREE.Vector3(0, 0.16, 0));

      if (localCanBoard) {
        this.player.setCutscenePose(seq.isBuyer ? buyerSeat : allySeat, heliYaw + Math.PI + (seq.isBuyer ? 0.65 : -0.65), true);
      }
      aliveMates.forEach((mate, mIdx) => {
        const seatBase = mIdx % 2 === 0 ? allySeat : buyerSeat;
        const seatPos = seatBase.clone().addScaledVector(seq.escapeDir, -Math.floor(mIdx / 2) * 0.8);
        setSubtreeVisible(mate.rig.group, true);
        mate.rig.group.position.copy(seatPos);
        mate.rig.group.rotation.set(0, heliYaw + (mIdx % 2 === 0 ? -0.65 : 0.65), 0);
      });
      if (this.isLanMatch) {
        this.remotePlayers.poseForNukeExfil(seq.buyerTeamId, this.mode, true, (idx) => ({
          pos: idx % 2 === 0 ? allySeat : buyerSeat,
          yaw: heliYaw + Math.PI + (idx % 2 === 0 ? -0.65 : 0.65),
          seated: true,
        }));
      }

      // Câmera acompanha o helicóptero fugindo com o cogumelo nuclear gigantesco explodindo atrás
      const shakeAmt = Math.max(0, 0.55 - postT * 0.16);
      const sx = (Math.random() - 0.5) * shakeAmt;
      const sy = (Math.random() - 0.5) * shakeAmt;
      const camPos = heliPos
        .clone()
        .addScaledVector(seq.escapeDir, 15.5 + postT * 1.4)
        .addScaledVector(seq.rightDir, 9.5)
        .add(new THREE.Vector3(sx, 4.2 + sy, 0));
      const lookTarget = new THREE.Vector3().lerpVectors(heliPos, seq.bombTarget.clone().add(new THREE.Vector3(0, 75, 0)), 0.34);
      this.camera.position.copy(camPos);
      this.camera.lookAt(lookTarget);

      if (!this.isLanMatch && t >= 9.6 && !seq.finished) {
        seq.finished = true;
        this.nukeVictory = true;
        this.endMatch(true, '', '');
        return;
      }
    }

    this.flashbangAlpha = Math.max(0, this.flashbangAlpha - delta * 0.55);
    this.damageFlash = Math.max(0, this.damageFlash - delta * 1.4);
    this.particles.update(delta);
    this.updatePostFxFrame(false, 0, 0, 1, 0, false);
    this.hudAccum += delta;
    // Mobile: 10Hz de HUD em vez de 15Hz — mesma leitura visual, menos trabalho no thread principal
    const hudInterval = this.deviceVeryLow
      ? 0.22
      : this.deviceTier === 'low'
        ? 0.16
        : isTouchDeviceDetected()
          ? 0.1
          : 0.066;
    if (this.hudAccum >= hudInterval) {
      this.hudAccum = 0;
      this.emitHudSnapshot();
    }
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;
      const t0 = performance.now();

      // Aba oculta: não simula nem desenha (economiza bateria e GPU).
      if (document.hidden) {
        this.frameId = requestAnimationFrame(tick);
        return;
      }

      // Telas de 120 Hz (iPhone ProMotion): o jogo desenhava o dobro de frames de uma
      // cena 3D pesada, o que derruba o FPS médio e aquece o aparelho. Detecta a taxa
      // e trava o desenho em ~60 Hz, que é o alvo real de fluidez.
      const rafDt = this.lastRafMs > 0 ? t0 - this.lastRafMs : 16.7;
      this.lastRafMs = t0;
      if (this.deviceIsTouch && this.rafDtSamples < 120) {
        if (rafDt > 2 && rafDt < 60) this.rafDtMin = Math.min(this.rafDtMin, rafDt);
        this.rafDtSamples++;
        if (this.rafDtSamples === 120) this.displayIsHighRefresh = this.rafDtMin < 9.5;
      }
      if (this.deviceIsTouch && this.displayIsHighRefresh && t0 - this.lastLoopRenderMs < 15.0) {
        this.frameId = requestAnimationFrame(tick);
        return;
      }

      // Respeita limite de FPS opcional (30 / 60 / 120 FPS) para reduzir aquecimento e economizar bateria
      const limit = this.settings.fpsLimit ?? 0;
      if (limit > 0 && !this.isSoftwareGl) {
        const minFrameMs = 1000 / limit - 1.2;
        if (t0 - this.lastLoopRenderMs < minFrameMs) {
          this.frameId = requestAnimationFrame(tick);
          return;
        }
      }
      this.lastLoopRenderMs = t0;

      const delta = Math.min(0.05, this.clock.getDelta());
      const elapsed = this.clock.elapsedTime;

      // Keep-alive da sessão LAN: morto/eliminado não envia player:state, e sem isto
      // o servidor expulsava o jogador da sala depois de alguns segundos.
      if (this.isLanMatch && this.lanClient && (this.phase === 'ELIMINATED' || this.phase === 'VICTORY' || this.phase === 'SPECTATING' || this.phase === 'LOBBY')) {
        this.lanIdleAccum += delta;
        if (this.lanIdleAccum >= 1) {
          this.lanIdleAccum = 0;
          this.lanClient.send({ type: 'session:heartbeat' });
        }
      }

      // Controle (joystick): lê o gamepad e converte em movimento, mira e ações do frame
      this.updateGamepadInput(delta);

      // Mira do mouse do frame: aplica TODOS os deltas acumulados agora, antes de simular e desenhar
      this.flushPendingLook();
      // Essência do Pé Grande (Mira Forte): puxa a mira para o alvo, só com a mira fechada
      this.applyBossAimAssist(delta);

      this.update(delta, elapsed);

      // Zero input lag no mouse/mira: sincroniza a rotação mais recente da câmera imediatamente antes de desenhar o frame
      // (NUNCA sobrescrever a câmera cinematográfica durante a cutscene da Nuke!)
      if (
        this.phase === 'GROUND' &&
        !this.nukeSeq &&
        // A câmera da finalização é cinematográfica: não pode ser sobrescrita pela mira do mouse
        !this.finishing.active &&
        !this.isFinishingVictim &&
        !this.player.inVehicleId &&
        !this.modals.paused &&
        !this.modals.inventoryOpen &&
        !this.modals.mapOpen
      ) {
        this.player.syncCameraQuaternionImmediate();
      }

      // Atualiza ouvinte espacial 3D HRTF para identificar direção exata de tiros, passos e explosões.
      // Em celular roda a 30 Hz: a direção percebida é a mesma e economiza CPU por frame.
      this.audioListenerParity ^= 1;
      if (!this.deviceIsTouch || this.audioListenerParity === 0) {
        this.tmpCamFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        this.tmpCamUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
        this.audio.updateListener(this.camera.position, this.tmpCamFwd, this.tmpCamUp);
      }

      // Throttle inteligente do ShadowMap: nunca atualiza todo frame mesmo no Ultra (dobra o FPS!)
      // Lobby: câmera e cenário parados. O shadow map já foi gerado na entrada do menu,
      // então não há motivo para redesenhar todos os objetos na textura de sombra.
      if (this.renderer.shadowMap.enabled && this.sunLight.castShadow && this.phase !== 'LOBBY') {
        this.shadowFrameCounter++;
        const shadowQ =
          this.settings.shadowQuality ??
          (this.settings.graphicsQuality === 'ultra'
            ? 'high'
            : this.settings.graphicsQuality === 'high'
              ? 'medium'
              : 'low');
        // Sombras: cada atualização redesenha a cena inteira na textura de sombra.
        // A cada 6/8 frames o sol não se move o bastante para notar diferença e o
        // custo de GPU cai pela metade.
        const shadowStep =
          this.adaptivePerfTier >= 1
            ? 8
            : shadowQ === 'low'
              ? 6
              : shadowQ === 'medium'
                ? 6
                : 8;
        if (this.shadowFrameCounter >= shadowStep) {
          this.shadowFrameCounter = 0;
          this.renderer.shadowMap.needsUpdate = true;
        }
      }

      // Contexto WebGL perdido: não chama o renderer (evita erros no console), mas mantém
      // o loop vivo para detectar a restauração e voltar a desenhar sem travar o jogo.
      if (this.contextLost) {
        this.frameId = requestAnimationFrame(tick);
        return;
      }

      this.skyMesh.position.copy(this.camera.position);
      this.updateMapVisibility();
      this.renderer.info.reset();
      this.postFx.render(this.settings);
      this.debugOverlay?.update(
        delta,
        this.currentFps,
        this.lastFrameTimeMs,
        this.renderer,
        this.qualityLabel,
        [
          `Resolução  ${this.renderer.getPixelRatio().toFixed(2)}x (${Math.round(this.adaptiveResolution.scale * 100)}%)`,
          `Qualidade  ${
            this.settings.qualityUserSet
              ? 'Manual'
              : this.benchmarkResult
                ? `Auto (bench ${Math.round(this.benchmarkResult.fps)} FPS)`
                : 'Auto'
          }`,
        ]
      );

      this.lastFrameTimeMs = THREE.MathUtils.lerp(
        this.lastFrameTimeMs,
        Math.max(0.5, performance.now() - t0),
        0.15
      );

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private afterDraw(cb: () => void): void {
    // Renderização por software com contexto perdido: só espera a restauração.
    if (this.contextLost) {
      this.frameId = window.setTimeout(cb, 100);
      return;
    }
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  /** Busca veículo por id sem criar closure `.find` no loop de update. */
  private findVehicleById(id: string) {
    const list = this.vehicles.vehicles;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return undefined;
  }

  /** Busca bot por id sem criar closure `.find` no loop de update. */
  private findBotById(id: string) {
    const list = this.bots.bots;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return undefined;
  }

  /** Atualiza efeitos de pós-processamento usando buffer reutilizado (zero objeto por frame). */
  private updatePostFxFrame(
    isAds: boolean,
    speedRatio: number,
    turnRate: number,
    healthRatio: number,
    healFlash: number,
    inGas: boolean
  ): void {
    const p = this.postFxArgs;
    p.settings = this.settings;
    p.isAds = isAds;
    p.speedRatio = speedRatio;
    p.turnRate = turnRate;
    p.healthRatio = healthRatio;
    p.healFlash = healFlash;
    p.inGas = inGas;
    this.postFx.updateFrameEffects(p);
  }

  private update(delta: number, elapsed: number): void {
    if (!this.isLanMatch && this.phase === 'GROUND' && this.player.isDowned && !this.hasLivingOfflineTeammate()) {
      this.endMatch(false, this.killerName || 'Equipe inimiga', this.killerWeapon || 'Combate');
      return;
    }
    // Física dos ragdolls (jogador, remotos) roda em qualquer fase: kill cam, espectador, etc.
    this.ragdollFx.step(delta);
    this.fpsAccum += delta;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.updateAdaptivePerformance();
      this.updateDynamicResolution(0.5);
      // Preset automático (governador) desativado: a troca de preset mudava os gráficos
      // no meio da partida e não se recuperava. A qualidade se mantém no escolhido;
      // a carga é controlada pelo tier adaptativo (resolução/partículas) abaixo.
    }

    // Atualiza uniformes ambientais (nuvens, água e vento na vegetação)
    this.skyUniforms.uTime.value = elapsed;
    this.waterUniforms.uTime.value = elapsed;
    this.windUniforms.uTime.value = elapsed;
    this.recentTurnRate = Math.max(0, this.recentTurnRate - delta * 6);

    this.lightPool.update(delta);
    this.updateBossAbilityFx(delta);

    // Ciclo dia/noite: move o sol e reaplica a paleta só quando a hora muda.
    if (this.dayCycle.enabled && this.dayCycle.advance(delta)) {
      this.applySkyPreset(this.dayCycle.getPreset());
    }

    // Lobby: cena Warzone ao vivo com Operador + Blindado na direita e skyline de fundo
    if (this.phase === 'LOBBY') {
      if (this.player.viewmodelGroup.visible) {
        this.player.hideAllPlayerModels();
      }
      if (this.lobbyShowcaseGroup) {
        this.lobbyShowcaseGroup.visible = true;
      }
      if (this.lobbyOperatorRig) {
        const breathe = Math.sin(elapsed * 1.9);
        this.lobbyOperatorRig.torso.position.y = 0.78 + breathe * 0.008;
        this.lobbyOperatorRig.head.rotation.y = Math.sin(elapsed * 0.55) * 0.08;
        this.lobbyOperatorRig.leftArm.rotation.x = -0.78 + breathe * 0.02;
        this.lobbyOperatorRig.rightArm.rotation.x = -0.85 + breathe * 0.02;
      }
      const swayX = Math.sin(elapsed * 0.28) * 0.35;
      const swayY = Math.cos(elapsed * 0.35) * 0.07;
      this.camera.position.set(-1.35 + swayX, this.lobbyBaseY + 1.62 + swayY, 4.75);
      this.camera.lookAt(-1.25, this.lobbyBaseY + 1.26, -0.35);
      this.particles.update(delta);
      this.updatePostFxFrame(false, 0, 0, 1, 0, false);
      return;
    }

    // Cutscene da Nuke tem prioridade sobre kill cam, espectador e tela de eliminação
    if (this.nukeSeq) {
      this.audio.updatePlaneEngine(false);
      this.audio.updateAirdropDescent(false);
      this.updateNukeCutscene(delta, elapsed);
      return;
    }

    // Vítima de finalização online: mostra a morte na própria tela antes de tudo
    if (this.finishVictimCam > 0) {
      this.audio.updatePlaneEngine(false);
      this.audio.updateAirdropDescent(false);
      this.updateFinishingVictimCam(delta);
      return;
    }

    // Kill cam: câmera mostra de onde veio o disparo antes da tela de eliminação
    if (this.phase === 'KILLCAM') {
      this.audio.updatePlaneEngine(false);
      this.audio.updateAirdropDescent(false);
      this.updateKillCam(delta);
      return;
    }

    if (this.phase === 'VICTORY' || this.phase === 'ELIMINATED') {
      this.audio.updatePlaneEngine(false);
      this.audio.updateAirdropDescent(false);
      if (this.phase === 'ELIMINATED') {
        this.player.updateDeathCamera(delta);
      }
      this.particles.update(delta);
      return;
    }

    // Modo espectador: LAN usa os dados do servidor; offline acompanha o aliado bot
    if (this.phase === 'SPECTATING') {
      this.audio.updatePlaneEngine(false);
      this.audio.updateAirdropDescent(false);
      if (this.isLanMatch) {
        this.updateSpectator(delta, elapsed);
        return;
      }
      // Offline: o resto do loop continua simulando o mundo e a câmera segue o aliado
    }

    if (!this.modals.paused) {
      this.survivalTime += delta;
    }

    // Voo do Avião (40 segundos cruzando o mapa 2.4km; em LAN dirigido pelo servidor)
    if (this.planeActive) {
      if (!this.isLanMatch) {
        this.planeProgress += delta / Math.max(1, this.planeFlightDuration);
        this.planePos.lerpVectors(this.planeStart, this.planeEnd, Math.min(1, this.planeProgress));
        this.planeGroup.position.copy(this.planePos);
        if (this.planeProgress >= 1) {
          this.planeActive = false;
          this.planeGroup.visible = false;
          if (this.phase === 'PLANE') {
            this.jumpFromPlane();
          }
        }
      }
      for (let i = 0; i < this.planeProps.length; i++) {
        this.planeProps[i].rotation.z += delta * 28;
      }
    }

    // Voo dos aviões de Airdrop (C-130 tático de entrega)
    for (let i = this.activeAirdropFlights.length - 1; i >= 0; i--) {
      const flight = this.activeAirdropFlights[i];
      flight.progress += delta / flight.duration;
      this.tmpVecA.lerpVectors(
        flight.startPos,
        flight.endPos,
        Math.min(1, flight.progress)
      );
      flight.group.position.copy(this.tmpVecA);
      for (let i = 0; i < flight.propellers.length; i++) {
        flight.propellers[i].rotation.z += delta * 32;
      }

      if (!flight.dropped && flight.progress >= 0.5) {
        flight.dropped = true;
        flight.executeDrop();
      }

      if (flight.progress >= 1) {
        this.scene.remove(flight.group);
        this.activeAirdropFlights.splice(i, 1);
      }
    }

    // Som contínuo 3D dos motores turboélice do Avião Inicial (C-130)
    this.audio.updatePlaneEngine(
      this.planeActive && !this.modals.paused,
      this.planePos,
      this.camera.position,
      this.phase === 'PLANE'
    );

    // "Cair junto": salta automaticamente quando o aliado salta e segue ele até o pouso
    this.updateSquadJumpFollow(delta);

    // Auto-abertura de paraquedas perto do solo
    if (this.phase === 'SKYDIVE') {
      const sup = this.world.getSupportHeight(
        this.player.position.x,
        this.player.position.z,
        this.player.position.y
      );
      if (this.player.position.y - sup.y < 32) {
        this.phase = 'PARACHUTE';
        this.player.onParachuteOpen();
        this.audio.playParachuteOpen();
      }
    }

    const activePreVeh = this.player.inVehicleId
      ? this.findVehicleById(this.player.inVehicleId)
      : null;
    const preVehSpeedRatio = activePreVeh
      ? THREE.MathUtils.clamp(Math.hypot(activePreVeh.speed, activePreVeh.lateralSpeed) / 34, 0, 1)
      : 0;

    // Finalização furtiva: trava controle/IA e dirige câmera e poses
    this.updateFinishingMove(delta);

    // Atualiza jogador (suprimido durante a timeline da finalização, na câmera de
    // morte dela, enquanto a vítima online está travada e no espectador offline)
    if (
      !this.finishing.active &&
      this.finishVictimCam <= 0 &&
      !this.isFinishingVictim &&
      this.phase !== 'SPECTATING'
    ) {
      const pu = this.playerUpdateArgs;
      pu.delta = delta;
      pu.phase = this.phase;
      pu.keys = this.keys;
      pu.baseFov = this.getBaseFov();
      pu.planePos = this.planePos;
      pu.airFollowTarget = this.squadJumpFollowActive ? this.squadJumpFollowTarget : null;
      pu.vehicleSpeedRatio = preVehSpeedRatio;
      this.player.update(pu);
    }

    this.updateCarriedAlly();

    // Poeira ambiental sutil ao redor do jogador a pé
    if (
      this.phase === 'GROUND' &&
      !this.deviceVeryLow &&
      !this.deviceIsTouch &&
      !this.player.inVehicleId &&
      this.settings.graphicsQuality !== 'low'
    ) {
      this.dustAccum += delta;
      if (this.dustAccum >= 0.34) {
        this.dustAccum = 0;
        this.particles.spawnAmbientDust(this.player.position);
      }
    }

    // Atualiza veículo e câmera estilo GTA (órbita 360° + suporte a Motorista e Passageiro Atirador + Pedais Mobile)
    const isDriverSeat = Boolean(this.player.inVehicleId && this.player.inVehicleSeat === 'driver');
    const keyThrottle = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const rawThrottle =
      Math.abs(this.mobileVehControls.throttle) > 0.05
        ? this.mobileVehControls.throttle
        : Math.abs(keyThrottle) > 0.05
          ? keyThrottle
          : Math.abs(this.player.analogMoveY) > 0.18
            ? this.player.analogMoveY
            : 0;
    const vehThrottle = isDriverSeat && !this.modals.paused ? THREE.MathUtils.clamp(rawThrottle, -1, 1) : 0;

    const keySteer = (this.keys.has('KeyA') ? 1 : 0) - (this.keys.has('KeyD') ? 1 : 0);
    const rawSteer = Math.abs(keySteer) > 0.05 ? keySteer : -this.player.analogMoveX;
    const vehSteer = isDriverSeat && !this.modals.paused ? THREE.MathUtils.clamp(rawSteer, -1, 1) : 0;

    const keyAscend = (this.keys.has('Space') ? 1 : 0) - (this.keys.has('ControlLeft') || this.keys.has('KeyC') ? 1 : 0);
    const rawAscend = Math.abs(this.mobileVehControls.ascend) > 0.05 ? this.mobileVehControls.ascend : keyAscend;
    const vehAscend = isDriverSeat && !this.modals.paused ? THREE.MathUtils.clamp(rawAscend, -1, 1) : 0;

    const vehCoasting = Boolean(isDriverSeat && this.player.isAds && !this.modals.paused);
    const vi = this.vehicleInputArgs;
    vi.throttle = vehThrottle;
    vi.steer = vehSteer;
    vi.brake = isDriverSeat && (this.keys.has('Space') || this.mobileVehControls.brake);
    vi.ascend = vehAscend;
    vi.coasting = vehCoasting;
    this.vehicles.update(
      delta,
      isDriverSeat ? this.player.inVehicleId : null,
      vi,
      this.applyExplosionDamage,
      !this.isLanMatch ? this.bots.botVehicleInputs : undefined
    );
    this.vehicles.updateVisualLod(this.camera.position, this.player.inVehicleId);

    // Sons de motor 3D que seguem cada veículo remoto e cada avião de airdrop.
    // O veículo do jogador continua no loop dedicado (updateVehicleEngine).
    // Atualiza a 20 Hz: o AudioParam suaviza a posição (time constant 50 ms), então
    // o som continua contínuo e a CPU/GC do thread principal cai.
    this.spatialLoopAccum += delta;
    if (this.spatialLoopAccum >= 0.05) {
      this.spatialLoopAccum = 0;
      const spatialLoopStates: SpatialLoopState[] = [];
      const camPos = this.camera.position;
      for (let lvi = 0; lvi < this.vehicles.vehicles.length; lvi++) {
        const lv = this.vehicles.vehicles[lvi];
        if (lv.destroyed || lv.id === this.player.inVehicleId) continue;
        const lvSpd = Math.hypot(lv.speed, lv.lateralSpeed);
        if (!lv.driverId && lvSpd < 0.6) continue;
        const lvDx = lv.position.x - camPos.x;
        const lvDz = lv.position.z - camPos.z;
        if (lvDx * lvDx + lvDz * lvDz > 210 * 210) continue;
        spatialLoopStates.push({
          id: `veh_${lv.id}`,
          key: lv.type === 'helicopter' ? 'vehicle_helicopter' : `vehicle_${lv.type}`,
          x: lv.position.x,
          y: lv.position.y + 0.9,
          z: lv.position.z,
          speedRatio: THREE.MathUtils.clamp(lvSpd / 30, 0, 1),
          refDistance: lv.type === 'helicopter' ? 14 : 8,
          maxDistance: 220,
          rolloff: lv.type === 'helicopter' ? 1.0 : 1.35,
          maxGain: lv.type === 'helicopter' ? 0.9 : 0.95,
          filterFreq: lv.type === 'helicopter' ? 1800 : 2800,
        });
      }
      for (let lfi = 0; lfi < this.activeAirdropFlights.length; lfi++) {
        const fl = this.activeAirdropFlights[lfi];
        spatialLoopStates.push({
          id: `flight_${fl.group.id}`,
          key: 'plane_engine',
          x: fl.group.position.x,
          y: fl.group.position.y,
          z: fl.group.position.z,
          speedRatio: 0.75,
          fixedPitch: true,
          refDistance: 42,
          maxDistance: 1200,
          rolloff: 0.8,
          maxGain: 0.9,
          filterFreq: 1400,
        });
      }
      this.audio.updateSpatialLoops(spatialLoopStates);
    }

    // Veículo que passar por cima do boss explode e mata o ocupante.
    // No LAN quem decide isso é o servidor (todos veem a mesma explosão).
    for (let vi = 0; vi < (this.isLanMatch ? 0 : this.vehicles.vehicles.length); vi++) {
      const v = this.vehicles.vehicles[vi];
      if (v.destroyed) continue;
      for (let ci = 0; ci < this.creatures.creatures.length; ci++) {
        const c = this.creatures.creatures[ci];
        if (!c.alive || !isBossSpecies(c.species)) continue;
        const dx = v.position.x - c.position.x;
        const dz = v.position.z - c.position.z;
        if (dx * dx + dz * dz < 4.5 * 4.5) {
          this.vehicles.damageVehicle(v, 99999, this.applyExplosionDamage);
          // Ocupantes (incluindo o jogador) são mortos em handleVehicleDestroyed.
        }
      }
    }

    if (this.player.inVehicleId) {
      const veh = this.findVehicleById(this.player.inVehicleId);
      if (!veh || veh.destroyed) {
        this.player.inVehicleId = null;
        this.player.inVehicleSeat = null;
        this.vehicleCamActive = false;
        this.audio.updateVehicleEngine(false, 0);
        this.audio.stopHelicopterLoop();
      } else {
        this.player.hideAllPlayerModels();
        const seatSign =
          this.player.inVehicleSeat === 'passenger'
            ? 0.32
            : this.player.inVehicleSeat === 'passenger2'
              ? -0.32
              : this.player.inVehicleSeat === 'passenger3'
                ? 0.6
                : 0;
        const sideX = Math.cos(veh.rotationY) * seatSign;
        const sideZ = -Math.sin(veh.rotationY) * seatSign;
        this.player.position.set(veh.position.x + sideX, veh.position.y + 0.45, veh.position.z + sideZ);
        const engineLoad =
          veh.type === 'helicopter'
            ? Math.max(veh.rotorSpeed ?? 0, Math.abs(veh.speed) / 40)
            : Math.abs(veh.speed) / 30;
        const isHeli = veh.type === 'helicopter';
        this.audio.stopHelicopterLoop();
        this.audio.updateVehicleEngine(true, engineLoad, isHeli, veh.type);

        this.vehMouseIdleTimer += delta;
        if (
          this.player.inVehicleSeat === 'driver' &&
          !this.player.isAds &&
          this.vehMouseIdleTimer > MOVEMENT_CONFIG.vehicleCameraFollowDelay &&
          Math.abs(veh.speed) > 1.5
        ) {
          const followYaw = veh.speed >= -0.5 ? veh.rotationY + Math.PI : veh.rotationY;
          const diff = Math.atan2(
            Math.sin(followYaw - this.player.targetYaw),
            Math.cos(followYaw - this.player.targetYaw)
          );
          const alpha = 1 - Math.exp(-MOVEMENT_CONFIG.vehicleCameraFollowRate * delta);
          this.player.targetYaw += diff * alpha;
          this.player.yaw += diff * alpha;
          this.player.targetPitch = THREE.MathUtils.damp(this.player.targetPitch, -0.22, 2.2, delta);
          this.player.pitch = this.player.targetPitch;
        }

        const isHeli2 = veh.type === 'helicopter';
        const speedRatio = THREE.MathUtils.clamp(Math.hypot(veh.speed, veh.lateralSpeed) / 34, 0, 1);
        const isPassenger = this.player.inVehicleSeat !== 'driver';
        const targetDist = isHeli2
          ? this.player.isAds
            ? 7.2
            : 12.6 + speedRatio * 1.4
          : this.player.isAds
            ? veh.type === 'armored_suv'
              ? 4.6
              : 4.15
            : MOVEMENT_CONFIG.vehicleCameraBaseDist + speedRatio * MOVEMENT_CONFIG.vehicleCameraSpeedDist;
        const targetRightOff = this.player.isAds || isPassenger
          ? isHeli
            ? 3.1
            : veh.type === 'armored_suv'
              ? 1.95
              : veh.type === 'jeep'
                ? 1.72
                : veh.type === 'buggy'
                  ? 1.55
                  : 1.35
          : 0;
        const targetPivotY =
          (isHeli2 ? (this.player.isAds ? 1.6 : 2.2) : this.player.isAds || isPassenger ? 1.85 : 1.55) +
          veh.suspensionOffset * (this.player.isAds ? 0.2 : 0.45);

        if (!this.vehicleCamActive) {
          this.vehCamDist = targetDist;
          this.vehCamSideOffset = targetRightOff;
          this.vehCamPivotY = targetPivotY;
          this.vehicleCamActive = true;
        } else {
          const dampSpeed = this.player.isAds ? 28 : 14;
          this.vehCamDist = THREE.MathUtils.damp(this.vehCamDist, targetDist, dampSpeed, delta);
          this.vehCamSideOffset = THREE.MathUtils.damp(
            this.vehCamSideOffset,
            targetRightOff,
            dampSpeed,
            delta
          );
          this.vehCamPivotY = THREE.MathUtils.damp(
            this.vehCamPivotY,
            targetPivotY,
            dampSpeed,
            delta
          );
        }

        const minVehPitch = isHeli2 && this.player.isAds ? -0.85 : -0.72;
        const orbitPitch = THREE.MathUtils.clamp(
          this.player.pitch + this.player.recoilPitch,
          minVehPitch,
          0.62
        );
        const orbitYaw = this.player.yaw + this.player.recoilYaw;
        const horizR = Math.cos(orbitPitch) * this.vehCamDist;
        const vertY = -Math.sin(orbitPitch) * this.vehCamDist;

        this.tmpVecA
          .set(this.vehCamSideOffset, this.vehCamPivotY + vertY, horizR)
          .applyAxisAngle(this.tmpUp, orbitYaw);
        this.vehicleCamPos.copy(veh.position).add(this.tmpVecA);
        const camFloor = groundHeightAt(this.vehicleCamPos.x, this.vehicleCamPos.z) + 0.95;
        if (this.vehicleCamPos.y < camFloor) this.vehicleCamPos.y = camFloor;

        this.camera.position.copy(this.vehicleCamPos);
        this.player.vehicleCameraRoll = -veh.chassisRoll * (this.player.isAds ? 0.06 : 0.22);
        this.tmpEuler.set(
          orbitPitch,
          orbitYaw,
          this.player.vehicleCameraRoll + this.player.recoilRoll * 0.35,
          'YXZ'
        );
        this.camera.quaternion.setFromEuler(this.tmpEuler);
      }
    } else {
      this.audio.stopHelicopterLoop();
    }

    // Garante alcance completo do mapa e precisão de profundidade ao voar de avião, paraquedas ou helicóptero
    this.syncCameraFrustum();

    // Disparo contínuo após câmera e posição do frame estarem 100% atualizadas (no veículo somente no banco do passageiro)
    if (
      (this.mouseDownLeft || this.mobileFiring) &&
      !this.finishing.active &&
      this.phase === 'GROUND' &&
      !this.player.isDowned &&
      !this.revivingTarget &&
      (!this.player.inVehicleId || this.player.inVehicleSeat !== 'driver') &&
      !this.modals.inventoryOpen &&
      !this.modals.mapOpen &&
      !this.modals.paused
    ) {
      const wpn = this.player.inventory.weapons[this.player.inventory.activeSlot];
      if (
        wpn &&
        // Faca e armas automáticas repetem enquanto o botão estiver pressionado.
        (WEAPONS[wpn.defId].automatic ||
          this.mobileFiring ||
          WEAPONS[wpn.defId].category === 'melee') &&
        (!this.player.isInWater ||
          WEAPONS[wpn.defId].category === 'pistol' ||
          WEAPONS[wpn.defId].category === 'melee')
      ) {
        this.firePlayerWeapon();
      }
    }

    // Atropelamento proporcional à velocidade: mata instantâneo só em alta velocidade (>= 17.5 m/s);
    // em baixa/média velocidade aplica apenas dano leve/médio com empurrão (sem morte instantânea),
    // e nunca causa dano ao jogador ao pular sobre/sair de veículo em movimento.
    if (this.playerRoadkillCooldown > 0) {
      this.playerRoadkillCooldown = Math.max(0, this.playerRoadkillCooldown - delta);
    }
    if (this.vehicleExitGraceTimer > 0) {
      this.vehicleExitGraceTimer = Math.max(0, this.vehicleExitGraceTimer - delta);
      if (this.vehicleExitGraceTimer <= 0) this.recentExitedVehicleId = null;
    }
    const nowMs = performance.now();
    const HIGH_SPEED_KILL = 17.5;
    for (let vIdx = 0; vIdx < this.vehicles.vehicles.length; vIdx++) {
      const v = this.vehicles.vehicles[vIdx];
      if (v.destroyed) continue;
      const speedMag = Math.hypot(v.speed, v.lateralSpeed);
      if (speedMag <= 5.0) continue;

      if (v.type === 'helicopter' && v.isAirborne) {
        const floorY = this.world.getSupportHeight(v.position.x, v.position.z, v.position.y).y;
        if (v.position.y - floorY > 2.8) continue;
      }

      const isHighSpeed = speedMag >= HIGH_SPEED_KILL;
      const impactDamage = isHighSpeed ? 9999 : Math.round(14 + (speedMag - 5.0) * 3.0);

      const hitRad =
        v.type === 'helicopter'
          ? 3.35
          : v.type === 'armored_suv'
            ? 3.2
            : v.type === 'jeep'
              ? 2.85
              : v.type === 'buggy'
                ? 2.45
                : 2.15;
      const driverIsLocal =
        v.id === this.player.inVehicleId || v.driverId === (this.lanLocalPlayerId || 'player');
      const killerId = driverIsLocal ? 'player' : v.id;
      const killerName = driverIsLocal ? 'Você' : v.name;

      // Animais selvagens e monstros no caminho
      for (let cIdx = 0; cIdx < this.creatures.creatures.length; cIdx++) {
        const c = this.creatures.creatures[cIdx];
        if (!c.alive) continue;
        const dx = c.position.x - v.position.x;
        const dz = c.position.z - v.position.z;
        const totalRad = hitRad + c.spec.radius + 0.35;
        if (dx * dx + dz * dz <= totalRad * totalRad && Math.abs(c.position.y - v.position.y) < 3.2) {
          const hitKey = `${v.id}_${c.id}`;
          const lastHit = this.roadkillHitCooldowns.get(hitKey) ?? 0;
          if (!isHighSpeed && nowMs - lastHit < 850) continue;
          this.roadkillHitCooldowns.set(hitKey, nowMs);

          if (!isHighSpeed) {
            const pLen = Math.hypot(dx, dz) || 1;
            c.position.x += (dx / pLen) * 1.35;
            c.position.z += (dz / pLen) * 1.35;
          }

          if (this.isLanMatch) {
            // Online: dano em animal é autoritativo do servidor.
            if (driverIsLocal && this.lanClient) {
              this.lanClient.send({
                type: 'player:fire',
                origin: { x: v.position.x, y: v.position.y + 0.6, z: v.position.z },
                end: { x: c.position.x, y: c.position.y + c.spec.bodyHeight * 0.6, z: c.position.z },
                weaponName: v.name,
                weaponCategory: 'launcher',
                suppressed: false,
                hitCreatureId: c.id,
                damage: Math.min(260, Math.max(1, Math.round(impactDamage))),
                headshot: false,
              });
            }
          } else {
            const res = this.creatures.damageCreature(
              c,
              impactDamage,
              killerId,
              killerName,
              driverIsLocal,
              v.name,
              false,
              this.handleCreatureKilled
            );
            if (driverIsLocal) {
              this.player.damageDealt += res.killed ? c.maxHp : Math.min(c.maxHp, impactDamage);
              this.hitmarker = res.killed ? 'kill' : 'normal';
              this.hitmarkerTimer = 0.22;
              this.audio.playHitmarker(false, res.killed);
            }
          }
        }
      }

      // Bots inimigos no caminho (offline) e atropelamento do jogador caso dirigido por bot
      if (!this.isLanMatch) {
        for (let bIdx = 0; bIdx < this.bots.bots.length; bIdx++) {
          const b = this.bots.bots[bIdx];
          if (
            b.state === 'DEAD' ||
            b.state === 'DYING' ||
            b.state === 'PLANE' ||
            b.state === 'PARACHUTE' ||
            b.inVehicleId === v.id ||
            b.inVehicleId ||
            (driverIsLocal && b.isTeammate)
          ) {
            continue;
          }
          const dx = b.position.x - v.position.x;
          const dz = b.position.z - v.position.z;
          if (dx * dx + dz * dz <= hitRad * hitRad && Math.abs(b.position.y - v.position.y) < 3.0) {
            const hitKey = `${v.id}_${b.id}`;
            const lastHit = this.roadkillHitCooldowns.get(hitKey) ?? 0;
            if (!isHighSpeed && nowMs - lastHit < 850) continue;
            this.roadkillHitCooldowns.set(hitKey, nowMs);

            if (!isHighSpeed) {
              const pLen = Math.hypot(dx, dz) || 1;
              b.position.x += (dx / pLen) * 1.45;
              b.position.z += (dz / pLen) * 1.45;
            }

            const pushLen = Math.hypot(dx, dz) || 1;
            const res = this.bots.damageBot(
              b,
              impactDamage,
              killerId,
              killerName,
              driverIsLocal,
              v.name,
              false,
              this.handleBotKilled,
              {
                // Atropelamento: o corpo voa no sentido em que o veículo o acertou
                dirX: dx / pushLen,
                dirZ: dz / pushLen,
                power: isHighSpeed ? 1.5 : 0.85,
                kind: 'vehicle',
              }
            );
            if (driverIsLocal) {
              this.player.damageDealt += res.killed ? 100 : Math.min(100, impactDamage);
              this.hitmarker = res.killed ? 'kill' : 'normal';
              this.hitmarkerTimer = 0.22;
              this.audio.playHitmarker(false, res.killed);
            }
          }
        }

        const playerJumpingOnVeh = !this.player.isGrounded || this.player.position.y > v.position.y + 0.65;
        const playerExitImmune =
          this.vehicleExitGraceTimer > 0 && (v.id === this.recentExitedVehicleId || !v.driverId);

        if (
          !this.player.inVehicleId &&
          !driverIsLocal &&
          Boolean(v.driverId) &&
          !playerJumpingOnVeh &&
          !playerExitImmune &&
          this.phase === 'GROUND' &&
          this.playerRoadkillCooldown <= 0
        ) {
          const pdx = this.player.position.x - v.position.x;
          const pdz = this.player.position.z - v.position.z;
          const pRad = hitRad + 0.45;
          if (pdx * pdx + pdz * pdz <= pRad * pRad && Math.abs(this.player.position.y - v.position.y) < 2.4) {
            this.playerRoadkillCooldown = 0.9;
            const dmg = isHighSpeed
              ? Math.min(175, 78 + (speedMag - HIGH_SPEED_KILL) * 6.5)
              : Math.round(12 + (speedMag - 5.0) * 2.2);
            const driverBot = v.driverId ? this.findBotById(v.driverId) : undefined;
            const attackerLabel = driverBot ? driverBot.name : v.name;
            const pushDist = Math.hypot(pdx, pdz) || 1;
            this.player.velocity.x += (pdx / pushDist) * Math.min(16, speedMag * 0.72);
            this.player.velocity.z += (pdz / pushDist) * Math.min(16, speedMag * 0.72);
            this.player.velocity.y = Math.max(this.player.velocity.y, 4.0);
            this.player.addCameraShake(isHighSpeed ? 0.55 : 0.25);
            this.handlePlayerDamaged(dmg, v.position, attackerLabel, v.name, false, false, false, 'roadkill');
          }
        }
      } else if (driverIsLocal && this.lanClient) {
        // Em LAN, envia dano proporcional à velocidade (letal somente em alta velocidade)
        for (let rIdx = 0; rIdx < this.lastServerPlayers.length; rIdx++) {
          const rp = this.lastServerPlayers[rIdx];
          if (!rp.alive || rp.id === this.lanLocalPlayerId) continue;
          if (!this.isFriendlyFireOn() && this.mode !== 'solo' && rp.teamId === this.lanLocalTeamId) continue;
          const dx = rp.x - v.position.x;
          const dz = rp.z - v.position.z;
          if (dx * dx + dz * dz <= hitRad * hitRad && Math.abs(rp.y - v.position.y) < 3.0) {
            const lastSent = this.lanRoadkillCooldowns.get(rp.id) ?? 0;
            if (nowMs - lastSent > (isHighSpeed ? 500 : 850)) {
              this.lanRoadkillCooldowns.set(rp.id, nowMs);
              this.lanClient.send({
                type: 'player:fire',
                origin: { x: v.position.x, y: v.position.y + 1, z: v.position.z },
                end: { x: rp.x, y: rp.y + 1, z: rp.z },
                weaponName: v.name,
                weaponCategory: 'shotgun',
                suppressed: false,
                hitPlayerId: rp.id,
                damage: impactDamage,
                headshot: false,
              });
            }
          }
        }
        for (let bIdx = 0; bIdx < this.bots.bots.length; bIdx++) {
          const b = this.bots.bots[bIdx];
          if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE' || b.state === 'PARACHUTE') continue;
          const dx = b.position.x - v.position.x;
          const dz = b.position.z - v.position.z;
          if (dx * dx + dz * dz <= hitRad * hitRad && Math.abs(b.position.y - v.position.y) < 3.0) {
            const lastSent = this.lanRoadkillCooldowns.get(b.id) ?? 0;
            if (nowMs - lastSent > (isHighSpeed ? 500 : 850)) {
              this.lanRoadkillCooldowns.set(b.id, nowMs);
              this.lanClient.send({
                type: 'player:fire',
                origin: { x: v.position.x, y: v.position.y + 1, z: v.position.z },
                end: { x: b.position.x, y: b.position.y + 1, z: b.position.z },
                weaponName: v.name,
                weaponCategory: 'shotgun',
                suppressed: false,
                hitBotId: b.id,
                damage: impactDamage,
                headshot: false,
              });
            }
          }
        }
      }
    }

    // Sol alinhado em grade (evita cintilação do shadow map) e sempre posicionado:
    // sem isso a direção da luz fica congelada quando as sombras estão desligadas.
    {
      const snapStep = this.settings.graphicsQuality === 'medium' ? 3.5 : 2.0;
      const sunSnapX = Math.round(this.player.position.x / snapStep) * snapStep;
      const sunSnapZ = Math.round(this.player.position.z / snapStep) * snapStep;
      // Direção do sol igual, mas a fonte fica a 150 m do alvo em vez de 200-360 m: a
      // câmera de sombra passa a ter um intervalo de profundidade curto, sem cortar
      // nada que apareça na tela. Era isto que dava 45 FPS em partida numa GTX 1650.
      const sunLen = Math.max(1, this.sunDirOffset.length());
      const sunScale = 150 / sunLen;
      this.sunLight.position.set(
        sunSnapX + this.sunDirOffset.x * sunScale,
        this.player.position.y + this.sunDirOffset.y * sunScale,
        sunSnapZ + this.sunDirOffset.z * sunScale
      );
      this.sunLight.target.position.set(sunSnapX, this.player.position.y, sunSnapZ);
    }

    // Celular: gás, loot e animais são atualizados a 30 Hz (delta acumulado).
    // O dano do gás continua sendo avaliado todo frame, então a jogabilidade não muda.
    const subDelta = this.nextSubStep(delta);

    // Zona de Gás (em LAN quem dita o círculo & DPS é o servidor; TDM não tem gás)
    if (!this.isLanMatch && !this.tdmArena && subDelta !== null) {
      this.zone.update(subDelta, elapsed);
    }
    const inGas =
      !this.tdmArena &&
      this.phase === 'GROUND' &&
      this.zone.isOutsideZone(this.player.position.x, this.player.position.z);
    if (!this.isLanMatch && !this.tdmArena && inGas) {
      this.handlePlayerDamaged(this.zone.getCurrentDps() * delta, null, 'Zona de Gás', 'Gás Tóxico', true);
    }

    // Loot, Armas, Partículas (TDM não usa loot do mundo: economiza CPU no modo pequeno)
    if (subDelta !== null && !this.tdmArena) {
      this.loot.update(
        subDelta,
        elapsed,
        this.zone.currentCenter,
        this.zone.currentRadius,
        !this.isLanMatch,
        this.player.position
      );
    }
    this.weapons.update({
      delta,
      inv: this.player.inventory,
      playerPos: this.player.position,
      ignoreVehicleId: this.player.inVehicleId,
      lanMode: this.isLanMatch,
      localTeamId: this.lanLocalTeamId,
      gameMode: this.mode,
      remotePlayers: this.remotePlayers,
      creatures: this.creatures,
      onLanHit: (report) => {
        if (this.isLanMatch && this.lanClient) {
          this.lanClient.send({
            type: 'player:fire',
            origin: { x: report.origin.x, y: report.origin.y, z: report.origin.z },
            end: { x: report.end.x, y: report.end.y, z: report.end.z },
            weaponName: report.weaponName,
            weaponCategory: report.weaponCategory,
            suppressed: report.suppressed,
            hitPlayerId: report.hitPlayerId,
            hitBotId: report.hitBotId,
            hitCreatureId: report.hitCreatureId,
            damage: report.damage,
            headshot: report.headshot,
          });
        }
      },
      onHitFeedback: (kind, dmg) => {
        this.hitmarker = kind;
        this.hitmarkerTimer = 0.18;
        this.player.damageDealt += dmg;
      },
      onPlayerFlashbang: (alpha) => {
        this.flashbangAlpha = Math.max(this.flashbangAlpha, alpha);
      },
      onExplosionDamage: this.applyExplosionDamage,
      onFireDamage: this.applyFireDamage,
      onExplosionShake: (center) => {
        const d = center.distanceTo(this.player.position);
        if (d < 42) {
          this.player.addCameraShake(THREE.MathUtils.clamp((1 - d / 42) * 0.65, 0.05, 0.65));
        }
      },
      onKill: this.handleBotKilled,
      onCreatureKill: this.handleCreatureKilled,
    });

    // Atualiza Bots / Jogadores Remotos LAN
    if (this.isLanMatch) {
      this.remotePlayers.syncPlayers(
        this.lastServerPlayers,
        this.lanLocalPlayerId,
        this.lanLocalTeamId,
        this.mode,
        delta
      );
      this.bots.syncFromServer(
        this.lastServerBots,
        this.player.position,
        delta,
        this.planePos,
        this.lastServerBotsFull,
        this.camera,
        this.lanLocalTeamId
      );
      this.updateCarriedLanAlly();
      this.updateBeingCarried();
      this.updateRemoteCarriedVisuals();

      // Envia estado local com velocidade (dead-reckoning) a 25Hz (40ms) para sincronia perfeita na LAN
      this.lanNetAccum += delta;
      if (this.lanNetAccum >= 0.04 && this.lanClient) {
        this.lanNetAccum = 0;
        const activeWpn = this.player.inventory.weapons[this.player.inventory.activeSlot];
        const drivenVeh = this.player.inVehicleId
          ? this.findVehicleById(this.player.inVehicleId)
          : null;
        this.lanClient.send({
          type: 'player:state',
          phase: this.phase,
          x: this.player.position.x,
          y: this.player.position.y,
          z: this.player.position.z,
          vx: this.player.velocity.x,
          vy: this.player.velocity.y,
          vz: this.player.velocity.z,
          yaw: this.player.yaw,
          pitch: this.player.pitch,
          stance: this.player.stance,
          isSprinting: this.player.isSprinting,
          isSliding: this.player.isSliding,
          isAds: this.player.isAds,
          isDowned: this.player.isDowned,
          lean: this.player.currentLean,
          weaponDefId: activeWpn ? activeWpn.defId : '',
          vehicleId: this.player.inVehicleId,
          vehicleSeat: this.player.inVehicleSeat,
          vehX: drivenVeh?.position.x,
          vehY: drivenVeh?.position.y,
          vehZ: drivenVeh?.position.z,
          vehYaw: drivenVeh?.rotationY,
          vehSpeed: drivenVeh?.speed,
          holdingMeat: this.holdingMeat,
        });

        if (this.player.health > this.lanPrevHp || this.player.armor > this.lanPrevArmor) {
          this.lanClient.send({
            type: 'player:healed',
            hp: this.player.health,
            armor: this.player.armor,
          });
        }
        this.lanPrevHp = this.player.health;
        this.lanPrevArmor = this.player.armor;
      }
    }

    const activePlayerVeh = this.player.inVehicleId
      ? this.findVehicleById(this.player.inVehicleId)
      : null;

    // Atualiza canalização de 5 segundos para reanimar aliado nocauteado
    if (this.revivingTarget) {
      let validTarget =
        this.phase === 'GROUND' &&
        !this.player.isDowned &&
        !this.player.inVehicleId &&
        !this.modals.paused;
      let targetDist = Infinity;

      if (validTarget && this.revivingTarget.kind === 'bot') {
        const botTarget = this.bots.bots.find((x) => x.id === this.revivingTarget!.id);
        if (!botTarget || botTarget.state !== 'DOWNED') {
          validTarget = false;
        } else {
          targetDist = botTarget.position.distanceTo(this.player.position);
          if (targetDist > 4.6) validTarget = false;
        }
      } else if (validTarget && this.revivingTarget.kind === 'lan') {
        const rpTarget = this.lastServerPlayers.find((p) => p.id === this.revivingTarget!.id);
        if (!rpTarget || !rpTarget.alive || !rpTarget.isDowned) {
          validTarget = false;
        } else {
          targetDist = Math.hypot(
            rpTarget.x - this.player.position.x,
            rpTarget.z - this.player.position.z
          );
          if (targetDist > 4.6) validTarget = false;
        }
      }

      if (!validTarget) {
        this.revivingTarget = null;
        this.revivingTimer = 0;
        this.emitHudSnapshot();
      } else {
        this.revivingTimer += delta;
        if (this.revivingTimer >= this.reviveDuration) {
          if (this.revivingTarget.kind === 'bot') {
            const botTarget = this.bots.bots.find((x) => x.id === this.revivingTarget!.id);
            if (botTarget && botTarget.state === 'DOWNED') {
              // Reanimado: levanta no próprio local (sem avião/paraquedas).
              botTarget.state = 'PATROL';
              botTarget.hp = 75;
              botTarget.bleedoutTimer = 45;
              botTarget.reviveTimer = 0;
              botTarget.reviveTargetId = null;
              botTarget.carriedByPlayer = false;
              botTarget.isInWater = false;
              botTarget.isSwimming = false;
              botTarget.isGrounded = true;
              botTarget.velY = 0;
              botTarget.currentSpeed = 0;
              botTarget.walkPhase = 0;
              resetDownedOperatorAnimator(botTarget.rig, true);
            }
          } else if (this.revivingTarget.kind === 'lan' && this.lanClient) {
            this.lanClient.send({ type: 'player:revive', targetId: this.revivingTarget.id });
          }
          this.audio.playPickup(true);
          this.revivingTarget = null;
          this.revivingTimer = 0;
          this.emitHudSnapshot();
        }
      }
    }

    if (this.isLanMatch) {
      this.botBeingRevivedState = null;
    }

    if (!this.isLanMatch) {
      this.bots.update({
        camera: this.camera,
        delta,
        elapsed,
        difficulty: this.difficulty,
        playerPos: this.player.position,
        playerTeamId: 0,
        playerAlive: this.phase === 'GROUND',
        playerDowned: this.player.isDowned,
        playerHealth: this.player.health,
        playerJumped: this.phase !== 'PLANE' && this.jumpWithSquad,
        squadJumpLinked: this.jumpWithSquad,
        planePos: this.planePos,
        planeActive: this.planeActive,
        planeYaw: this.planeYaw,
        zone: this.zone,
        creatures: this.creatures,
        vehicles: this.vehicles,
        playerInVehicle: Boolean(this.player.inVehicleId),
        playerVehicleId: this.player.inVehicleId,
        playerVehicleSpeed: activePlayerVeh
          ? Math.hypot(activePlayerVeh.speed, activePlayerVeh.lateralSpeed)
          : 0,
        playerIsSliding: this.player.isSliding,
        playerIsAirborne: !this.player.isGrounded && !this.player.isSwimming,
        playerHorizSpeed: Math.hypot(this.player.velocity.x, this.player.velocity.z),
        pingPos: this.pingPos ? { x: this.pingPos.x, z: this.pingPos.z } : null,
        onRevivePlayer: this.botsUpdateCallbacks.onRevivePlayer,
        onBeingRevived: this.botsUpdateCallbacks.onBeingRevived,
        onBotThrowSmoke: this.botsUpdateCallbacks.onBotThrowSmoke,
        onPlayerHit: this.botsUpdateCallbacks.onPlayerHit,
        onBotExplosion: this.botsUpdateCallbacks.onBotExplosion,
        onKill: this.handleBotKilled,
        onFireDot: this.botsUpdateCallbacks.onFireDot,
      });
    }

    // Atualiza Animais Selvagens e Monstros Disruptivos (60 FPS otimizado)
    const playerVehicleAirborne = Boolean(
      activePlayerVeh && activePlayerVeh.type === 'helicopter' && activePlayerVeh.isAirborne
    );
    if (this.isLanMatch) {
      // Animais autoritativos do servidor: a mesma criatura aparece para todos os jogadores da sala
      this.creatures.syncRemote(this.lastServerCreatures, delta, this.player.position, this.lanLocalPlayerId);
    } else if (subDelta !== null) {
    this.creatures.update({
      delta: subDelta,
      playerPos: this.player.position,
      playerAlive: this.phase === 'GROUND' && !this.player.isDowned,
      playerVehicleId: this.player.inVehicleId,
      playerVehicleAirborne,
      zone: this.zone,
      vehicles: this.vehicles,
      allowBotAttack: !this.isLanMatch,
      playerHoldingMeat: this.holdingMeat,
      onPlayerAttacked: this.creaturesOnPlayerAttacked,
      onBotKilled: this.handleBotKilled,
    });
    }

    // Partículas a 30 Hz no celular (mesmo delta acumulado): fumaça/fogo idênticos, metade da CPU.
    if (subDelta !== null) this.particles.update(subDelta);

    // Imersão realista na fumaça: quando a câmera está dentro da nuvem de 20s, adensa névoa local
    if (this.scene.fog && this.scene.fog instanceof THREE.FogExp2) {
      const targetFog = this.getTargetFogDensity();
      const smokeImmersion = this.particles.getSmokeImmersion(this.camera.position);
      if (smokeImmersion > 0.01) {
        this.scene.fog.color.copy(this.baseFogColor).lerp(this.smokeFogColor, smokeImmersion * 0.92);
        this.scene.fog.density = THREE.MathUtils.lerp(targetFog, 0.11, smokeImmersion);
      } else {
        this.scene.fog.color.copy(this.baseFogColor);
        this.scene.fog.density = targetFog;
      }
    }

    // Atualiza pós-processamento dinâmico (DOF ADS, Motion Blur, Baixa Vida, Cura, Gás)
    const speedHoriz = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    this.updatePostFxFrame(
      this.player.isAds,
      THREE.MathUtils.clamp(speedHoriz / MOVEMENT_CONFIG.slideInitialSpeed, 0, 1),
      this.recentTurnRate,
      this.player.health / this.player.maxHealth,
      this.player.healFlash,
      inGas
    );

    // Som de coração em loop quando o jogador está morrendo (vida baixa <= 30% ou caído)
    if (this.phase !== 'GROUND') {
      this.audio.stopHeartbeat();
      this.audio.stopHelicopterLoop();
    } else {
      const hpRatio = this.player.maxHealth > 0 ? this.player.health / this.player.maxHealth : 0;
      const needsHeartbeat = this.player.isDowned || (this.player.health > 0 && hpRatio <= 0.30);
      if (needsHeartbeat) this.audio.startHeartbeat();
      else this.audio.stopHeartbeat();
    }

    // Música ambiente da Floresta Sombria ao entrar na área
    if (this.phase !== 'GROUND') {
      if (this.forestMusicActive) {
        this.audio.stopForestMusic();
        this.forestMusicActive = false;
      }
      if (this.mountainMusicActive) {
        this.audio.stopMountainMusic();
        this.mountainMusicActive = false;
      }
      if (this.fieldsMusicActive) {
        this.audio.stopFieldsMusic();
        this.fieldsMusicActive = false;
      }
      if (this.refineryMusicActive) {
        this.audio.stopRefineryMusic();
        this.refineryMusicActive = false;
      }
    } else {
      const ppx = this.player.position.x;
      const ppz = this.player.position.z;
      const inForest = isInsidePoiRadius(POI_FOREST, ppx, ppz);
      if (inForest && !this.forestMusicActive) {
        if (this.mountainMusicActive) { this.audio.stopMountainMusic(); this.mountainMusicActive = false; }
        if (this.fieldsMusicActive) { this.audio.stopFieldsMusic(); this.fieldsMusicActive = false; }
        if (this.refineryMusicActive) { this.audio.stopRefineryMusic(); this.refineryMusicActive = false; }
        this.audio.startForestMusic();
        this.forestMusicActive = true;
      } else if (!inForest && this.forestMusicActive) {
        this.audio.stopForestMusic();
        this.forestMusicActive = false;
      }
      // Música própria do Pico da Montanha (Pé Grande): toca na área do pico
      // e enquanto o Pé Grande estiver vivo e perto do jogador.
      let nearBigfoot = false;
      for (let i = 0; i < this.creatures.creatures.length; i++) {
        const c = this.creatures.creatures[i];
        if (!c.alive || c.species !== 'bigfoot') continue;
        const dx = this.player.position.x - c.position.x;
        const dz = this.player.position.z - c.position.z;
        if (dx * dx + dz * dz <= 160 * 160) {
          nearBigfoot = true;
          break;
        }
      }
      const inMountainArea = isInsidePoiRadius(POI_MOUNTAIN, ppx, ppz) || nearBigfoot;
      if (inMountainArea && !this.mountainMusicActive) {
        if (this.forestMusicActive) { this.audio.stopForestMusic(); this.forestMusicActive = false; }
        if (this.fieldsMusicActive) { this.audio.stopFieldsMusic(); this.fieldsMusicActive = false; }
        if (this.refineryMusicActive) { this.audio.stopRefineryMusic(); this.refineryMusicActive = false; }
        this.audio.startMountainMusic();
        this.mountainMusicActive = true;
      } else if (!inMountainArea && this.mountainMusicActive) {
        this.audio.stopMountainMusic();
        this.mountainMusicActive = false;
      }
      const inFields = isInsidePoiRadius(POI_FIELDS, ppx, ppz);
      if (inFields && !this.fieldsMusicActive) {
        if (this.forestMusicActive) { this.audio.stopForestMusic(); this.forestMusicActive = false; }
        if (this.mountainMusicActive) { this.audio.stopMountainMusic(); this.mountainMusicActive = false; }
        if (this.refineryMusicActive) { this.audio.stopRefineryMusic(); this.refineryMusicActive = false; }
        this.audio.startFieldsMusic();
        this.fieldsMusicActive = true;
      } else if (!inFields && this.fieldsMusicActive) {
        this.audio.stopFieldsMusic();
        this.fieldsMusicActive = false;
      }
      const inRefinery = isInsidePoiRadius(POI_REFINERY, ppx, ppz);
      if (inRefinery && !this.refineryMusicActive) {
        if (this.forestMusicActive) { this.audio.stopForestMusic(); this.forestMusicActive = false; }
        if (this.mountainMusicActive) { this.audio.stopMountainMusic(); this.mountainMusicActive = false; }
        if (this.fieldsMusicActive) { this.audio.stopFieldsMusic(); this.fieldsMusicActive = false; }
        this.audio.startRefineryMusic();
        this.refineryMusicActive = true;
      } else if (!inRefinery && this.refineryMusicActive) {
        this.audio.stopRefineryMusic();
        this.refineryMusicActive = false;
      }
    }

    // Espectador offline: aliado compra o retorno ou a câmera segue ele
    if (!this.isLanMatch && this.phase === 'SPECTATING') {
      this.updateOfflineSpectator(delta);
      if (this.phase !== 'SPECTATING') return;
    }

    // Placar e respawns do TDM (roda antes da checagem de vitória do BR)
    if (!this.isLanMatch && this.tdmArena) {
      this.updateTdm(delta);
      if (this.phase !== 'GROUND') return;
    }

    // Checa condição de vitória (offline)
    if (!this.isLanMatch && !this.tdmArena && this.phase === 'GROUND') {
      let enemiesAlive = 0;
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (b.state !== 'DEAD' && b.state !== 'DYING' && !b.isTeammate) enemiesAlive++;
      }
      if (enemiesAlive === 0) {
        this.endMatch(true, '', '');
        return;
      }
    }

    if (this.holdingMeat && this.player.inventory.consumables.meat_bone <= 0) {
      this.holdingMeat = false;
      this.player.setHoldingMeat(false);
    }
    // Prompt de interação é só HUD: recalcula a ~12 Hz (mesma taxa do snapshot).
    // Os handlers de tecla continuam lendo o estado mais recente.
    this.interactionAccum += delta;
    if (this.interactionAccum >= 0.08) {
      this.interactionAccum = 0;
      this.updateInteractionPrompt();
    }

    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= delta;
      if (this.hitmarkerTimer <= 0) this.hitmarker = 'none';
    }
    this.damageFlash = Math.max(0, this.damageFlash - delta * 2.4);
    this.flashbangAlpha = Math.max(0, this.flashbangAlpha - delta * 0.45);
    for (let i = this.soundIndicators.length - 1; i >= 0; i--) {
      this.soundIndicators[i].ttl -= delta;
      if (this.soundIndicators[i].ttl <= 0) this.soundIndicators.splice(i, 1);
    }
    for (let i = this.recentGunfireDots.length - 1; i >= 0; i--) {
      this.recentGunfireDots[i].ttl -= delta;
      if (this.recentGunfireDots[i].ttl <= 0) this.recentGunfireDots.splice(i, 1);
    }

    if (this.pingPos) {
      this.pingPos.ttl -= delta;
      if (this.pingBeaconGroup) {
        const ring = this.pingBeaconGroup.getObjectByName('pingRing');
        if (ring) {
          const pulse = 1 + Math.sin(elapsed * 6.5) * 0.25;
          ring.scale.set(pulse, pulse, 1);
        }
      }
      if (this.pingPos.ttl <= 0) {
        this.clearPingBeacon();
      }
    }

    // Emite snapshot HUD a ~12 Hz para manter UI React leve sem travamentos no mouse em dispositivos <=60 FPS
    this.hudAccum += delta;
    if (this.hudAccum >= 0.085) {
      this.hudAccum = 0;
      this.emitHudSnapshot();
    }
  }

  private updateInteractionPrompt(): void {
    this.nearLootItem = null;
    this.nearContainer = null;
    this.nearVehicle = null;
    this.nearDownedLanAllyId = null;
    this.interactionPrompt = null;

    if (this.phase === 'PLANE') {
      this.interactionPrompt = '[ESPAÇO] Saltar do Avião';
      return;
    }
    if (this.phase === 'SKYDIVE') {
      this.interactionPrompt = '[ESPAÇO] Abrir Paraquedas';
      return;
    }
    if (this.phase !== 'GROUND') return;
    if (this.player.inVehicleId) {
      const currentVeh = this.findVehicleById(this.player.inVehicleId);
      const seatLabel =
        this.player.inVehicleSeat === 'passenger'
          ? 'Passageiro 1 (Atirador)'
          : this.player.inVehicleSeat === 'passenger2'
            ? 'Passageiro 2 (Atirador)'
            : this.player.inVehicleSeat === 'passenger3'
              ? 'Passageiro 3 (Atirador)'
              : 'Motorista';
      this.interactionPrompt =
        currentVeh?.type === 'helicopter'
          ? `[F] Saltar (${seatLabel}) · [B] Trocar Assento`
          : `[F] Sair (${seatLabel}) · [B] Trocar Assento`;
      return;
    }

    const p = this.player.position;

    if (this.holdingMeat) {
      const candidate = this.creatures.findTameCandidate(p, 4.2);
      if (candidate) {
        this.interactionPrompt = `[F] Dar Carne com Osso ao ${candidate.spec.name}`;
        return;
      }
    }

    if (this.player.isCarryingAlly) {
      const carried = this.bots.bots.find((x) => x.id === this.player.carriedAllyId);
      const lanCarried =
        !carried && this.carriedLanAllyId
          ? this.lastServerPlayers.find((x) => x.id === this.carriedLanAllyId)
          : undefined;
      const carriedName = carried?.name ?? lanCarried?.name ?? 'aliado';
      let canPutInCar = false;
      let nearVeh: VehicleData | null = null;
      for (let i = 0; i < this.vehicles.vehicles.length; i++) {
        const v = this.vehicles.vehicles[i];
        if (v.destroyed) continue;
        if (v.passengerId && v.passenger2Id && v.passenger3Id) continue;
        if (v.position.distanceToSquared(this.player.position) < 4.8 * 4.8) {
          canPutInCar = true;
          nearVeh = v;
          break;
        }
      }
      // Sem isto o F não entrava no carro enquanto carregava o aliado (o prompt retornava antes).
      if (nearVeh) this.nearVehicle = nearVeh;
      this.interactionPrompt =
        `[N] Soltar ${carriedName} do ombro · andando mais devagar` +
        (canPutInCar ? ` · [Y] Colocar no carro · [F] Entrar` : '');
      return;
    }

    if (this.revivingTarget) {
      const rem = Math.max(0, this.reviveDuration - this.revivingTimer).toFixed(1);
      this.interactionPrompt = `Reanimando ${this.revivingTarget.name} (${rem}s) · [F] Cancelar`;
      return;
    }

    // Prioridade máxima: Reanimar aliado nocauteado (5s · Offline ou LAN)
    // Em solo não existe aliado: evita alocar/varre a lista de bots a cada frame.
    if (!this.isLanMatch && this.mode !== 'solo') {
      let bestMate: ReturnType<BotSystem['getTeammate']> = null;
      let bestDist = 4.2;
      const mates = this.bots.getTeammates();
      for (let i = 0; i < mates.length; i++) {
        const m = mates[i];
        if (m.state !== 'DOWNED') continue;
        // Só reanimar quando o aliado está no chão rastejando: não quando carregado
        // no ombro (carriedByPlayer) nem dentro de veículo.
        if (m.carriedByPlayer) continue;
        if (m.inVehicleId) continue;
        const d = m.position.distanceTo(p);
        if (d < bestDist) {
          bestDist = d;
          bestMate = m;
        }
      }
      if (bestMate) {
        const canCarry = bestMate.position.distanceTo(p) <= 3.0;
        this.interactionPrompt =
          `[F] Reanimar ${bestMate.name} (5s)` + (canCarry ? ' · [N] Levar no ombro' : '');
        return;
      }
    }
    if (this.isLanMatch && this.mode !== 'solo') {
      let bestLanDist = 4.2;
      let bestLanAlly: { id: string; name: string } | null = null;
      for (let i = 0; i < this.lastServerPlayers.length; i++) {
        const rp = this.lastServerPlayers[i];
        if (rp.id === this.lanLocalPlayerId) continue;
        if (rp.teamId !== this.lanLocalTeamId) continue;
        if (!rp.alive || !rp.isDowned) continue;
        // Só reanimar quando está no chão rastejando: não no ombro (carregado) nem no veículo.
        if (rp.vehicleId) continue;
        if (this.lanCarriedTargets.has(rp.id)) continue;
        if (rp.id === this.carriedLanAllyId) continue;
        const d = Math.hypot(rp.x - p.x, rp.z - p.z);
        if (d < bestLanDist) {
          bestLanDist = d;
          bestLanAlly = { id: rp.id, name: rp.name };
        }
      }
      if (bestLanAlly) {
        this.nearDownedLanAllyId = bestLanAlly.id;
        const canCarry = bestLanDist <= 3.0;
        this.interactionPrompt =
          `[F] Reanimar ${bestLanAlly.name} (5s)` + (canCarry ? ' · [N] Levar no ombro' : '');
        return;
      } else {
        this.nearDownedLanAllyId = null;
      }
    }

    const nearShop = this.findNearbyShop();
    this.nearbyShopId = nearShop?.id ?? null;
    if (nearShop) {
      this.interactionPrompt = `[F] Loja: ${nearShop.name} · ${nearShop.stock.length} itens`;
      return;
    }

    // ===================== MENU FLUTUANTE DE SAQUE =====================
    // Sem mira obrigatória: basta estar REALMENTE perto (distância horizontal estrita),
    // com linha de visão livre. Isso corrige o saque de baús a distância e através de paredes.
    this.scanLootMenu();

    if (this.lootMenuEntries.length > 0) {
      // Veículo utilizável ao alcance: com loot perto do veículo o saque usa [G]
      // e o [F] fica reservado para entrar/dirigir.
      const myId = this.lanLocalPlayerId || 'player';
      let nearbyUsableVehicle: VehicleData | null = null;
      for (let i = 0; i < this.vehicles.vehicles.length; i++) {
        const v = this.vehicles.vehicles[i];
        if (v.destroyed) continue;
        if (v.position.distanceToSquared(p) >= 4.8 * 4.8) continue;
        const occ = [v.driverId, v.passengerId, v.passenger2Id, v.passenger3Id].filter(
          (id): id is string => Boolean(id && id !== myId && id !== 'bot_0')
        );
        if (4 - occ.length <= 0) continue;
        nearbyUsableVehicle = v;
        break;
      }
      const lootKey = nearbyUsableVehicle ? 'G' : 'F';
      if (nearbyUsableVehicle) this.nearVehicle = nearbyUsableVehicle;
      const sel = this.lootMenuEntries[Math.min(this.lootMenuSelected, this.lootMenuEntries.length - 1)];
      if (sel.kind === 'container') {
        this.nearContainer = this.loot.containers.find((c) => c.id === sel.id) || null;
        const isAirdrop = this.nearContainer?.type === 'airdrop';
        const isDeathbox = this.nearContainer?.type === 'deathbox';
        this.interactionPrompt = isAirdrop
          ? `[${lootKey}] Abrir Caixa de Suprimentos`
          : isDeathbox
            ? `[${lootKey}] Saquear Caixa de Eliminação`
            : `[${lootKey}] Abrir Baú Tático`;
      } else {
        this.nearLootItem = this.loot.items.find((it) => it.id === sel.id) || null;
        const bothWeaponSlotsFull =
          sel.sub === 'Equipar' &&
          Boolean(this.player.inventory.weapons[0]) &&
          Boolean(this.player.inventory.weapons[1]);
        this.interactionPrompt = bothWeaponSlotsFull
          ? `[${lootKey}] Trocar por ${sel.label}`
          : `[${lootKey}] ${sel.sub} ${sel.label}`;
      }
      if (this.lootMenuEntries.length > 1) {
        this.interactionPrompt += ' · [SCROLL] Escolher';
      }
      if (nearbyUsableVehicle) {
        const driverFree = !nearbyUsableVehicle.driverId || nearbyUsableVehicle.driverId === myId;
        this.interactionPrompt +=
          (driverFree
            ? nearbyUsableVehicle.type === 'helicopter'
              ? ` · [F] Pilotar ${nearbyUsableVehicle.name}`
              : ` · [F] Dirigir ${nearbyUsableVehicle.name}`
            : ` · [F] Entrar no ${nearbyUsableVehicle.name}`);
      }
      return;
    }

    for (let i = 0; i < this.vehicles.vehicles.length; i++) {
      const v = this.vehicles.vehicles[i];
      if (!v.destroyed && v.position.distanceToSquared(p) < 4.8 * 4.8) {
        const myId = this.lanLocalPlayerId || 'player';
        const occupants = [v.driverId, v.passengerId, v.passenger2Id, v.passenger3Id].filter(
          (id): id is string => Boolean(id && id !== myId && id !== 'bot_0')
        );
        const freeSeats = 4 - occupants.length;
        if (freeSeats <= 0) continue;
        this.nearVehicle = v;
        const driverFree = !v.driverId || v.driverId === myId;
        if (driverFree) {
          this.interactionPrompt =
            (v.type === 'helicopter'
              ? `[F] Pilotar ${v.name}`
              : `[F] Dirigir ${v.name}`) + ` · ${freeSeats} lugares`;
        } else {
          this.interactionPrompt = `[F] Entrar como Passageiro / Atirador (${v.name}) · ${freeSeats} livres`;
        }
        return;
      }
    }
  }

  /** Alcance real de saque (metros, distância horizontal) */
  private static readonly LOOT_REACH_CONTAINER = 3.0;
  private static readonly LOOT_REACH_ITEM = 2.8;

  private hasLootLineOfSight(x: number, y: number, z: number): boolean {
    const p = this.player.position;
    const from = this.tmpLootFrom.set(p.x, p.y + 1.15, p.z);
    const dir = this.tmpLootDir.set(x - from.x, y - from.y, z - from.z);
    const d = dir.length();
    if (d < 0.08) return true;
    dir.divideScalar(d);
    const hit = this.world.raycastWorld(from, dir, Math.max(0.12, d - 0.42));
    return !hit.hit;
  }

  /**
   * Monta o menu de saque apenas com o que está ao alcance real do jogador.
   * Seleção preservada por id durante o scroll; itens ordenados do mais próximo ao mais distante.
   */
  private scanLootMenu(): void {
    const nowMs = performance.now();
    const pNow = this.player.position;
    const movedX = pNow.x - this.lootScanX;
    const movedZ = pNow.z - this.lootScanZ;
    if (nowMs - this.lootScanAtMs < 90 && movedX * movedX + movedZ * movedZ < 0.36) {
      return;
    }
    this.lootScanAtMs = nowMs;
    this.lootScanX = pNow.x;
    this.lootScanZ = pNow.z;
    const prevSelectedId = this.lootMenuEntries[this.lootMenuSelected]?.id;
    this.lootMenuEntries.length = 0;

    if (this.phase !== 'GROUND' || this.player.isDowned || this.player.inVehicleId) {
      this.lootMenuSelected = 0;
      return;
    }

    const p = this.player.position;

    const reachContainerSq = GameEngine.LOOT_REACH_CONTAINER * GameEngine.LOOT_REACH_CONTAINER;
    const reachItemSq = GameEngine.LOOT_REACH_ITEM * GameEngine.LOOT_REACH_ITEM;

    for (let i = 0; i < this.loot.containers.length; i++) {
      const c = this.loot.containers[i];
      if (c.opened) continue;
      const dx = c.position.x - p.x;
      const dz = c.position.z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > reachContainerSq) continue;
      const dist = Math.sqrt(dSq);
      const dy = c.position.y - p.y;
      if (dy > 2.2 || dy < -2.4) continue;
      if (!this.hasLootLineOfSight(c.position.x, c.position.y + 0.45, c.position.z)) continue;
      this.lootMenuEntries.push({
        id: c.id,
        kind: 'container',
        label:
          c.type === 'airdrop'
            ? 'Caixa de Suprimentos'
            : c.type === 'deathbox'
              ? 'Caixa de Eliminação'
              : 'Baú Tático',
        sub: 'Abrir',
        rarity: c.rarity,
        distance: dist,
      });
    }

    const hasActivePet = this.creatures.hasPet();
    for (let i = 0; i < this.loot.items.length; i++) {
      const it = this.loot.items[i];
      if (it.pickedUp) continue;
      // Com um pet ativo, Carne com Osso no chão não aparece para pegar.
      if (hasActivePet && it.consumableType === 'meat_bone') continue;
      const dx = it.position.x - p.x;
      const dz = it.position.z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > reachItemSq) continue;
      const dist = Math.sqrt(dSq);
      const dy = it.position.y - p.y;
      if (dy > 2.0 || dy < -2.4) continue;
      if (!this.hasLootLineOfSight(it.position.x, it.position.y + 0.2, it.position.z)) continue;
      this.lootMenuEntries.push({
        id: it.id,
        kind: 'item',
        label: it.name,
        sub: it.kind === 'weapon' ? 'Equipar' : 'Pegar',
        rarity: it.rarity,
        distance: dist,
      });
    }

    this.lootMenuEntries.sort((a, b) => a.distance - b.distance);
    if (this.lootMenuEntries.length > 9) {
      this.lootMenuEntries.length = 9;
    }

    if (prevSelectedId) {
      const idx = this.lootMenuEntries.findIndex((e) => e.id === prevSelectedId);
      this.lootMenuSelected = idx >= 0 ? idx : 0;
    }
    if (this.lootMenuSelected >= this.lootMenuEntries.length) {
      this.lootMenuSelected = 0;
    }
    // Mantém as referências usadas pelo HUD móvel e pelo prompt
    const sel = this.lootMenuEntries[this.lootMenuSelected];
    this.nearContainer = sel?.kind === 'container' ? this.loot.containers.find((c) => c.id === sel.id) || null : null;
    this.nearLootItem = sel?.kind === 'item' ? this.loot.items.find((it) => it.id === sel.id) || null : null;
  }

  private isLootInReach(pos: THREE.Vector3, maxDist: number): boolean {
    const p = this.player.position;
    const dh = Math.hypot(pos.x - p.x, pos.z - p.z);
    return dh <= maxDist && pos.y - p.y <= 2.2 && pos.y - p.y >= -2.4;
  }

  private projectWorldToScreen(
    wx: number,
    wy: number,
    wz: number
  ): { screenX: number; screenY: number; onScreen: boolean } {
    this.tmpVecA.set(wx, wy, wz);
    this.tmpVecA.project(this.camera);
    const inFront = this.tmpVecA.z <= 1.0;
    let sx = (this.tmpVecA.x * 0.5 + 0.5);
    let sy = (-this.tmpVecA.y * 0.5 + 0.5);
    if (!inFront) {
      sx = 1 - sx;
      sy = 1 - sy;
    }
    const onScreen = inFront && sx >= 0.04 && sx <= 0.96 && sy >= 0.05 && sy <= 0.94;
    return {
      screenX: THREE.MathUtils.clamp(sx, 0.05, 0.95),
      screenY: THREE.MathUtils.clamp(sy, 0.07, 0.91),
      onScreen,
    };
  }

  /**
   * Marca direcional de ruído inimigo (tiro/passo). Agrupa rajadas do mesmo
   * atirador para não poluir a tela e limita a quantidade de marcas visíveis.
   */
  private pushSoundIndicator(
    kind: 'gunshot' | 'footstep',
    x: number,
    z: number,
    distance = Number.NaN
  ): void {
    if (this.phase !== 'GROUND' || this.player.isDowned) return;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const range = kind === 'gunshot' ? 165 : 32;
    if (!Number.isFinite(distance)) {
      distance = Math.hypot(x - this.player.position.x, z - this.player.position.z);
    }
    if (distance > range) return;
    const ttl = kind === 'gunshot' ? (distance > 80 ? 1.2 : 0.95) : 0.85;
    for (const s of this.soundIndicators) {
      if (s.kind !== kind) continue;
      if (Math.hypot(s.x - x, s.z - z) > 8) continue;
      s.x = x;
      s.z = z;
      s.distance = distance;
      s.ttl = Math.max(s.ttl, ttl);
      s.maxTtl = Math.max(s.maxTtl, ttl);
      return;
    }
    const limit = kind === 'gunshot' ? 7 : 4;
    if (this.soundIndicators.filter((s) => s.kind === kind).length >= limit) {
      let oldest = -1;
      for (let i = 0; i < this.soundIndicators.length; i++) {
        if (this.soundIndicators[i].kind !== kind) continue;
        if (oldest < 0 || this.soundIndicators[i].ttl < this.soundIndicators[oldest].ttl) oldest = i;
      }
      if (oldest >= 0) this.soundIndicators.splice(oldest, 1);
    }
    this.soundIndicators.push({
      id: ++this.soundIndicatorSeq,
      kind,
      x,
      z,
      distance,
      ttl,
      maxTtl: ttl,
    });
  }

  /** Converte as fontes de ruído em ângulo relativo à mira para o HUD */
  private buildSoundIndicators(): SoundIndicator[] {
    if (this.soundIndicators.length === 0) return [];
    const fx = -Math.sin(this.player.yaw);
    const fz = -Math.cos(this.player.yaw);
    const rx = Math.cos(this.player.yaw);
    const rz = -Math.sin(this.player.yaw);
    return this.soundIndicators.map((s) => {
      const dx = s.x - this.player.position.x;
      const dz = s.z - this.player.position.z;
      const dist = Math.max(0.001, Math.hypot(dx, dz));
      return {
        id: s.id,
        kind: s.kind,
        angle: Math.atan2((dx * rx + dz * rz) / dist, (dx * fx + dz * fz) / dist),
        distance: Math.round(dist),
        strength: Math.min(1, s.ttl / 0.3) * (s.kind === 'footstep' ? 0.9 : 1),
      };
    });
  }

  private emitHudSnapshot(): void {
    const activeWpn = this.player.inventory.weapons[this.player.inventory.activeSlot];
    const wDef = activeWpn ? WEAPONS[activeWpn.defId] : null;
    const veh = this.player.inVehicleId
      ? this.findVehicleById(this.player.inVehicleId)
      : null;

    const mapDots: MapEntityDot[] = [];
    this.recentGunfireDots.forEach((d) => mapDots.push({ x: d.x, z: d.z, kind: 'bot_fire' }));
    this.vehicles.vehicles.forEach((v) => {
      if (!v.destroyed) mapDots.push({ x: v.position.x, z: v.position.z, kind: 'vehicle' });
    });
    this.loot.containers.forEach((c) => {
      if (!c.opened && c.type === 'airdrop') {
        mapDots.push({ x: c.position.x, z: c.position.z, kind: 'airdrop' });
      }
    });
    if (this.isLanMatch) {
      for (let i = 0; i < this.lastServerPlayers.length; i++) {
        const rp = this.lastServerPlayers[i];
        if (rp.id === this.lanLocalPlayerId || !rp.alive || rp.phase === 'PLANE') continue;
        if (this.mode !== 'solo' && rp.teamId === this.lanLocalTeamId) {
          mapDots.push({ x: rp.x, z: rp.z, kind: 'remote_teammate' });
        }
      }
    }
    if (this.player.uavTimer > 0) {
      if (this.isLanMatch) {
        for (let i = 0; i < this.lastServerPlayers.length; i++) {
          const rp = this.lastServerPlayers[i];
          if (rp.id === this.lanLocalPlayerId || !rp.alive || rp.phase === 'PLANE') continue;
          if (this.mode !== 'solo' && rp.teamId === this.lanLocalTeamId) continue;
          mapDots.push({ x: rp.x, z: rp.z, kind: 'uav_enemy' });
        }
      }
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (b.isTeammate || b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE') continue;
        mapDots.push({ x: b.position.x, z: b.position.z, kind: 'uav_enemy' });
      }
    }

    const maxCreatureRadarSq = 85 * 85;
    for (let i = 0; i < this.creatures.creatures.length; i++) {
      const c = this.creatures.creatures[i];
      if (!c.alive) {
        // Marca no mapa onde cada boss morreu.
        if (isBossSpecies(c.species)) {
          mapDots.push({ x: c.position.x, z: c.position.z, kind: 'boss_dead' });
        }
        continue;
      }
      if (c.species === 'boss') {
        mapDots.push({ x: c.position.x, z: c.position.z, kind: 'boss' });
        continue;
      }
      if (c.species === 'bigfoot') {
        mapDots.push({ x: c.position.x, z: c.position.z, kind: 'bigfoot' });
        continue;
      }
      if (c.species === 'minotaur') {
        mapDots.push({ x: c.position.x, z: c.position.z, kind: 'minotaur' });
        continue;
      }
      if (c.species === 'golem') {
        mapDots.push({ x: c.position.x, z: c.position.z, kind: 'golem' });
        continue;
      }
      const dx = c.position.x - this.player.position.x;
      const dz = c.position.z - this.player.position.z;
      if (dx * dx + dz * dz <= maxCreatureRadarSq) {
        mapDots.push({ x: c.position.x, z: c.position.z, kind: 'creature' });
      }
    }

    const aliveBots = this.bots.getAliveCount();
    const playersAlive = this.isLanMatch
      ? this.lanAliveCount
      : this.phase === 'GROUND' || this.phase === 'PLANE' || this.phase === 'SKYDIVE' || this.phase === 'PARACHUTE'
        ? aliveBots + 1
        : aliveBots;

    const teammatesList: TeammateHudInfo[] = (() => {
      if (this.mode === 'solo') return [];
      if (this.isLanMatch) {
        return this.lastServerPlayers
          .filter((p) => p.id !== this.lanLocalPlayerId && p.teamId === this.lanLocalTeamId)
          .map((lanMate) => {
            const proj = this.projectWorldToScreen(lanMate.x, lanMate.y + 2.35, lanMate.z);
            const dist = Math.round(
              Math.hypot(lanMate.x - this.player.position.x, lanMate.z - this.player.position.z)
            );
            return {
              id: lanMate.id,
              alive: lanMate.alive,
              downed: Boolean(lanMate.isDowned),
              hp: Math.ceil(lanMate.hp),
              x: lanMate.x,
              y: lanMate.y,
              z: lanMate.z,
              name: lanMate.name,
              distance: dist,
              screenX: proj.screenX,
              screenY: proj.screenY,
              onScreen: proj.onScreen,
              inVehicle: Boolean(lanMate.vehicleId),
            };
          });
      }
      const allMates = [...this.bots.getTeammates(), ...this.bots.getFallenAllies()];
      return allMates.map((m) => {
        const proj = this.projectWorldToScreen(m.position.x, m.position.y + 2.35, m.position.z);
        const dist = Math.round(m.position.distanceTo(this.player.position));
        return {
          id: m.id,
          alive: m.state !== 'DEAD' && m.state !== 'DYING',
          downed: m.state === 'DOWNED',
          hp: Math.ceil(m.hp),
          bleedoutTimer: m.state === 'DOWNED' ? Math.ceil(m.bleedoutTimer) : undefined,
          x: m.position.x,
          y: m.position.y,
          z: m.position.z,
          name: m.name,
          distance: dist,
          screenX: proj.screenX,
          screenY: proj.screenY,
          onScreen: proj.onScreen,
          inVehicle: Boolean(m.inVehicleId),
        };
      });
    })();
    const primaryTeammate =
      teammatesList.find((t) => t.downed) ||
      teammatesList.find((t) => t.alive) ||
      teammatesList[0] ||
      null;

    const inGas = this.phase === 'GROUND' && this.zone.isOutsideZone(this.player.position.x, this.player.position.z);
    const speedMs = Math.hypot(this.player.velocity.x, this.player.velocity.z);

    // Rótulos flutuantes estilo Warzone sobre cada cidade durante voo de avião e salto
    let planePoiLabels: PlanePoiLabel[] | undefined;
    if (this.phase === 'PLANE' || this.phase === 'SKYDIVE' || this.phase === 'PARACHUTE') {
      const refX = this.phase === 'PLANE' ? this.planePos.x : this.player.position.x;
      const refZ = this.phase === 'PLANE' ? this.planePos.z : this.player.position.z;
      const altFade =
        this.phase === 'PLANE'
          ? 1.0
          : THREE.MathUtils.clamp((this.player.position.y - 24) / 78, 0, 0.88);
      if (altFade > 0.05) {
        const labels: PlanePoiLabel[] = [];
        for (let i = 0; i < POIS.length; i++) {
          const poi = POIS[i];
          const baseGround = Math.max(WATER_LEVEL + 5, groundHeightAt(poi.x, poi.z));
          const anchorY = baseGround + (poi.lootTier === 'extreme' ? 32 : 24);
          this.tmpPoiProj.set(poi.x, anchorY, poi.z);
          this.tmpPoiProj.project(this.camera);
          // Apenas POIs à frente da câmera e dentro da tela visível
          if (this.tmpPoiProj.z < -1 || this.tmpPoiProj.z > 1) continue;
          const sx = this.tmpPoiProj.x * 0.5 + 0.5;
          const sy = -this.tmpPoiProj.y * 0.5 + 0.5;
          if (sx < 0.04 || sx > 0.96 || sy < 0.06 || sy > 0.90) continue;

          const distance = Math.round(Math.hypot(poi.x - refX, poi.z - refZ));
          if (distance > 2250) continue;

          const distOpacity = THREE.MathUtils.clamp(1.18 - distance / 2150, 0.36, 1.0);
          const scale = THREE.MathUtils.clamp(1.12 - distance / 2450, 0.72, 1.08);
          labels.push({
            id: poi.id,
            name: poi.name,
            subtitle: poi.subtitle,
            xPct: sx * 100,
            yPct: sy * 100,
            distance,
            lootTier: poi.lootTier,
            color: poi.color,
            scale,
            opacity: distOpacity * altFade,
          });
        }
        // Ordena do mais distante ao mais próximo para camadas limpas
        labels.sort((a, b) => b.distance - a.distance);
        planePoiLabels = labels;
      }
    }

    this.onHudUpdate({
      phase: this.phase,
      mode: this.mode,
      difficulty: this.difficulty,
      playersAlive: this.tdmArena
        ? this.bots.getAliveCount() + (this.phase === 'GROUND' ? 1 : 0)
        : playersAlive,
      totalPlayers: this.tdmArena
        ? tdmTeamSize(this.mode) * 2
        : this.isLanMatch
          ? this.lanTotalPlayers
          : 150,
      kills: this.player.kills,
      damageDealt: Math.round(this.player.damageDealt),
      survivalTime: this.survivalTime,
      health: Math.ceil(this.player.health),
      maxHealth: this.player.maxHealth,
      armor: Math.ceil(this.player.armor),
      maxArmor: this.player.maxArmor,
      armorPlatesCount: this.player.inventory.consumables.armor_plate,
      isDowned: this.player.isDowned,
      bleedoutTimer: this.player.bleedoutTimer,
      stance: this.player.stance,
      isSprinting: this.player.isSprinting,
      isSliding: this.player.isSliding,
      isDiving: this.player.isDiving,
      isSupine: this.player.isSupine,
      isVaulting: this.player.isVaulting,
      leanDir: Math.round(this.player.currentLean * 10) / 10,
      isAds: this.player.isAds,
      isThirdPerson: this.player.isThirdPerson,
      playerName: this.player.playerName,
      inVehicle: Boolean(veh),
      inVehicleSeat: this.player.inVehicleSeat,
      vehicleType: veh ? veh.type : null,
      vehicleName: veh ? veh.name : '',
      vehicleHp: veh ? Math.ceil(veh.hp) : 0,
      vehicleMaxHp: veh ? veh.maxHp : 100,
      vehicleSpeedKmh: veh ? Math.round(Math.hypot(veh.speed, veh.verticalVel ?? 0) * 3.6) : 0,
      isReloading: this.weapons.isReloading,
      reloadProgress: this.weapons.isReloading
        ? 1 - this.weapons.reloadTimer / Math.max(0.1, this.weapons.reloadDuration)
        : 0,
      isHealing: this.player.isHealing,
      healingLabel: this.player.healingType ? CONSUMABLE_LABELS[this.player.healingType] : '',
      healingProgress: this.player.isHealing
        ? 1 - this.player.healingTimer / Math.max(0.1, this.player.healingDuration)
        : 0,
      healFlash: this.player.healFlash,
      speedBoostTimer: this.player.speedBoostTimer,
      bossAbility: this.buildBossAbilityHudSnapshot(),
      cash: this.player.cash,
      uavTimer: Math.ceil(this.player.uavTimer),
      isInWater: this.player.isInWater,
      isSwimming: this.player.isSwimming,
      grapple: {
        active: this.player.isGrappling,
        cooldown: Math.round(this.player.grappleCooldownTimer * 10) / 10,
        maxCooldown: MOVEMENT_CONFIG.grappleCooldown,
        inRange: this.player.grappleInRange,
        targetDistance: this.player.grappleTargetDistance,
        targetIsTree: this.player.grappleTargetIsTree,
        hasGrapple: this.player.hasGrapple,
        charges: this.player.grappleCharges,
        maxCharges: this.player.grappleMaxCharges,
        rechargeTimer: Math.round(this.player.grappleRechargeTimer * 10) / 10,
      },
      activeWeapon:
        activeWpn && wDef
          ? (() => {
              const optic = this.player.getActiveOpticSpec();
              const isScope =
                !this.player.inVehicleId &&
                wDef.category !== 'melee' &&
                optic.fullScopeOverlay &&
                this.player.adsProgress > 0.36;
              return {
                name: wDef.name,
                category: wDef.category,
                rarity: activeWpn.rarity,
                ammoInMag: activeWpn.ammoInMag,
                magSize: this.weapons.getEffectiveMagSize(activeWpn),
                reserveAmmo: this.player.inventory.ammo[wDef.ammoType],
                attachments: activeWpn.attachments,
                isSniperScope: isScope,
                opticKind: optic.kind,
                opticZoom: optic.zoom,
                opticLabel: wDef.category === 'melee' ? 'FIXA' : optic.shortLabel,
                adsProgress: this.player.adsProgress,
                isHoldingBreath: this.player.isHoldingBreath,
                crosshairBloom: this.weapons.getNormalizedBloom(activeWpn.defId),
              };
            })()
          : null,
      inventory: {
        ...this.player.inventory,
        weapons: [...this.player.inventory.weapons] as [
          typeof this.player.inventory.weapons[0],
          typeof this.player.inventory.weapons[1],
          typeof this.player.inventory.weapons[2],
        ],
        ammo: { ...this.player.inventory.ammo },
        consumables: { ...this.player.inventory.consumables },
        grenades: { ...this.player.inventory.grenades },
      },
      playerPos: {
        x: this.player.position.x,
        y: this.player.position.y,
        z: this.player.position.z,
        yaw: this.player.yaw,
      },
      altitude: Math.max(0, Math.round(this.player.position.y)),
      jumpWithSquad: this.jumpWithSquad,
      squadJumpChoices: this.getSquadJumpChoices(),
      squadJumpTargetId: this.squadJumpChosenId,
      squadJumpFollowingName: this.squadJumpFollowActive ? this.getSquadJumpFollowingName() : null,
      zone: {
        phase: this.zone.phaseIndex + 1,
        totalPhases: GAS_PHASES.length,
        state: this.zone.state,
        timer: Math.max(0, Math.ceil(this.zone.timer)),
        currentCenterX: this.zone.currentCenter.x,
        currentCenterZ: this.zone.currentCenter.y,
        currentRadius: this.zone.currentRadius,
        nextCenterX: this.zone.nextCenter.x,
        nextCenterZ: this.zone.nextCenter.y,
        nextRadius: this.zone.nextRadius,
        inGas,
        gasDps: this.zone.getCurrentDps(),
      },
      interactionPrompt: this.interactionPrompt,
      carryingAlly: this.player.isCarryingAlly,
      canCarryAlly: this.mode !== 'solo',
      nearbyShop: this.buildShopSnapshot(),
      modalOpen: this.modals.inventoryOpen
        ? 'inventory'
        : this.modals.mapOpen
          ? 'map'
          : this.modals.shopOpen
            ? 'shop'
            : this.modals.paused
              ? 'pause'
              : 'none',
      // Veículo por perto (ou ocupado): o HUD esconde a aba flutuante de saque e
      // deixa os comandos normais (entrar/dirigir/sair).
      nearVehicle: this.player.inVehicleId
        ? true
        : this.vehicles.vehicles.some(
            (v) =>
              !v.destroyed &&
              v.position.distanceToSquared(this.player.position) < 4.8 * 4.8
          ),
      lootMenu:
        this.lootMenuEntries.length > 0
          ? { entries: this.lootMenuEntries.map((e) => ({ ...e })), selected: this.lootMenuSelected }
          : null,
      gamepadActive: this.gamepad.connected,
      hitmarker: this.hitmarker,
      damageFlash: this.damageFlash,
      damageDirectionAngle: this.damageDirAngle,
      soundIndicators: this.buildSoundIndicators(),
      flashbangAlpha: this.flashbangAlpha,
      killfeed: [...this.killfeed],
      teammate: primaryTeammate,
      teammates: teammatesList,
      reviveProgress: this.revivingTarget
        ? {
            targetName: this.revivingTarget.name,
            progress: THREE.MathUtils.clamp(this.revivingTimer / this.reviveDuration, 0, 1),
            remainingSec: Math.max(0, this.reviveDuration - this.revivingTimer),
          }
        : null,
      beingRevivedProgress: this.botBeingRevivedState,
      // O aviso de eliminação só entra depois da câmera que segue o corpo.
      killCam:
        this.phase === 'KILLCAM' && this.deathFollowTimer <= 0
          ? { killerName: this.killCamKillerName, weaponName: this.killCamWeaponName }
          : null,
      spectating: this.spectating
        ? {
            targetName: this.spectateTargetName,
            targetsAlive: this.isLanMatch
              ? this.lastServerPlayers.filter(
                  (p) => p.alive && p.id !== this.lanLocalPlayerId && (this.mode === 'solo' || p.teamId === this.lanLocalTeamId)
                ).length
              : this.bots
                  .getTeammates()
                  .filter((m) => m.state !== 'DEAD' && m.state !== 'DYING').length,
            remainingSec: 0,
            allyCash: this.isLanMatch ? undefined : this.getSpectatedAllyCash(),
            reviveCost: SHOP_PRICES.revive,
          }
        : null,
      pingPos: this.pingPos
        ? (() => {
            const proj = this.projectWorldToScreen(this.pingPos.x, this.pingPos.y + 1.2, this.pingPos.z);
            const dist = Math.round(
              Math.hypot(
                this.pingPos.x - this.player.position.x,
                this.pingPos.y - this.player.position.y,
                this.pingPos.z - this.player.position.z
              )
            );
            return {
              x: this.pingPos.x,
              y: this.pingPos.y,
              z: this.pingPos.z,
              label: this.pingPos.label,
              kind: this.pingPos.kind,
              distance: dist,
              screenX: proj.screenX,
              screenY: proj.screenY,
              onScreen: proj.onScreen,
            };
          })()
        : null,
      mapDots,
      planePos: this.planeActive
        ? { x: this.planePos.x, z: this.planePos.z, yaw: this.planeYaw }
        : null,
      planePoiLabels,
      fps: this.currentFps,
      gpuName: this.gpuRendererName,
      debug: {
        frameTimeMs: Math.round(this.lastFrameTimeMs * 10) / 10,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        activeParticles: this.particles.getActiveCount(),
        visibleBots: this.bots.getVisibleBotCount(),
        speedMs: Math.round(speedMs * 10) / 10,
        grounded: this.player.isGrounded,
        coyoteActive: !this.player.isGrounded && this.player.coyoteTimer > 0,
        quality: this.settings.graphicsQuality,
        timeOfDay: this.settings.timeOfDay,
      },
      pointerLocked: this.pointerLocked,
      placement: this.placement,
      killerName: this.killerName,
      killerWeapon: this.killerWeapon,
      xpEarned: this.xpEarned,
      lanConnected: this.isLanMatch ? Boolean(this.lanClient?.connected) : undefined,
      lanPingMs: this.isLanMatch ? this.lanClient?.pingMs : undefined,
      lanPlayersCount: this.isLanMatch ? this.lanHumanCount : undefined,
      lanRoomCode: this.isLanMatch ? this.lanRoomCode : undefined,
      nukeState: this.nukeSeq
        ? {
            active: true,
            stage: this.nukeSeq.stage,
            buyerName: this.nukeSeq.buyerName,
            timer: Math.max(0, 6.0 - this.nukeSeq.timer),
            isAlly: this.nukeSeq.isAlly,
          }
        : null,
      nukeVictory: this.nukeVictory,
      tdm: this.tdmArena
        ? {
            arenaId: this.tdmArena.id,
            arenaName: this.tdmArena.name,
            teamSize: tdmTeamSize(this.mode),
            allies: this.tdmScoreAllies,
            enemies: this.tdmScoreEnemies,
            targetScore: this.tdmTargetScore,
            respawnInSec:
              this.tdmRespawnTimers.size > 0
                ? Math.max(0, Math.min(...this.tdmRespawnTimers.values()))
                : 0,
          }
        : null,
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.resetNukeSequence();
    this.remotePlayers?.clear();
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    if ('onpointerrawupdate' in window) {
      window.removeEventListener('pointerrawupdate', this.handlePointerRawUpdate as EventListener);
    }
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('pointerlockerror', this.handlePointerLockError);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    // Memória de vídeo: libera textura de ambiente, toda a cena (geometrias, materiais,
    // texturas) e os caches compartilhados de texturas procedurais.
    this.scene.environment?.dispose();
    this.scene.environment = null;
    disposeObject3D(this.scene);
    clearTerrainTextureCache();
    disposeLootAssetCaches();
    gameAssets.disposeAll();
    this.postFx.dispose();
    this.lightPool?.dispose();
    this.debugOverlay?.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    void MAP_HALF;
  }
}
