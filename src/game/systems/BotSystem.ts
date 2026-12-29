import * as THREE from 'three';
import { isSubtreeParked, setSubtreeVisible } from '../graphics/subtreeVisibility';
import {
  BOT_NAMES,
  KILL_CASH,
  MAP_HALF,
  OPERATOR_SKINS,
  POIS,
  RARITY_DAMAGE_MULT,
  WEAPONS,
} from '../constants';
import { AttachmentType, BotAIState, BotDifficulty, GameMode, LanBotNetState, LootItem } from '../types';
import {
  applyDownedOperatorPose,
  attachWeaponToOperatorRig,
  resetDownedOperatorAnimator,
  updateDownedOperatorGetUp,
  createNameplateSprite,
  createOperatorModel,
  OperatorRig,
} from '../world/PropsAndModels';
import { groundHeightAt, WATER_LEVEL } from '../world/Terrain';
import { MapWorld } from '../world/MapBuilder';
import { LootSystem } from './LootSystem';
import { RagdollSystem } from './RagdollSystem';
import { ParticleSystem } from './ParticleSystem';
import { getDeviceProfile } from '../deviceProfile';
import { ZoneSystem } from './ZoneSystem';
import { AudioSystem } from '../audio/AudioSystem';
import type { CreatureEntity, CreatureSystem } from './CreatureSystem';
import type { VehicleSystem } from './VehicleSystem';

/** Ângulos de desvio lateral usados quando o bot encontra uma parede à frente. */
const BOT_AVOID_WHISKERS = [0.66, -0.66, 1.32, -1.32, 2.0, -2.0];
/** Velocidade de rastejo do operador nocauteado (m/s) até o aliado mais próximo. */
const DOWNED_CRAWL_SPEED = 1.35;
/** Distância em que o nocauteado para de rastejar e fica ao lado do aliado. */
const DOWNED_CRAWL_STOP = 2.0;
/** Pisada Sísmica: velocidade vertical inicial para arremessar ~20 m (gravidade 21 m/s²). */
const QUAKE_LAUNCH_VEL = 29.0;
/** Dano de queda (mesma regra do jogador: acima de 24 m/s). */
const QUAKE_FALL_MIN_VEL = 24.0;
const QUAKE_FALL_SCALE = 4.0;
const QUAKE_FALL_MAX = 80.0;

/** Perfis de dificuldade fixos: criados uma vez, não a cada frame. */
const BOT_DIFFICULTY_PROFILES = {
  easy: {
    accJitter: 0.28,
    reactionDelay: 1.05,
    sightRange: 95,
    sniperSightRange: 235,
    botDmgScale: 0.34,
    cooldownMult: 1.85,
    maxCap: 0.24,
    headshotChance: 0.02,
    moveSpeedMult: 0.9,
    healTime: 2.5,
    chaseHeard: true,
    creatureRange: 75,
    creatureHitChance: 0.78,
  },
  normal: {
    accJitter: 0.12,
    reactionDelay: 0.36,
    sightRange: 165,
    sniperSightRange: 315,
    botDmgScale: 0.64,
    cooldownMult: 1.28,
    maxCap: 0.44,
    headshotChance: 0.075,
    moveSpeedMult: 1.14,
    healTime: 1.95,
    chaseHeard: true,
    creatureRange: 98,
    creatureHitChance: 0.89,
  },
  hard: {
    accJitter: 0.055,
    reactionDelay: 0.14,
    sightRange: 215,
    sniperSightRange: 375,
    botDmgScale: 1.02,
    cooldownMult: 0.92,
    maxCap: 0.72,
    headshotChance: 0.18,
    moveSpeedMult: 1.3,
    healTime: 1.35,
    chaseHeard: true,
    creatureRange: 120,
    creatureHitChance: 0.96,
  },
};

/** Causa do impacto que inicia o ragdoll (define força e direção da queda). */
export type BotImpactKind =
  | 'bullet'
  | 'sniperHead'
  | 'shotgun'
  | 'vehicle'
  | 'explosion'
  | 'melee';

/** Impulso do golpe: direção normalizada no plano XZ, já apontando para onde o corpo voa. */
export interface BotImpact {
  dirX: number;
  dirZ: number;
  /** Multiplicador do empurrão (1 = tiro comum) */
  power?: number;
  kind?: BotImpactKind;
}

/**
 * Estado do ragdoll articulado (euforia): cada articulação tem ângulo E velocidade
 * angular próprios, integrados com gravidade, atrito e quique. Zero alocação por frame.
 */
export interface RagdollState {
  velY: number;
  velX: number;
  velZ: number;
  fallPitch: number;
  fallPitchVel: number;
  fallRoll: number;
  fallRollVel: number;
  spinYaw: number;
  spinYawVel: number;
  headPitch: number;
  headYaw: number;
  headPitchVel: number;
  headYawVel: number;
  lArmX: number;
  lArmZ: number;
  lArmXVel: number;
  lArmZVel: number;
  rArmX: number;
  rArmZ: number;
  rArmXVel: number;
  rArmZVel: number;
  lLegX: number;
  lLegZ: number;
  lLegXVel: number;
  lLegZVel: number;
  rLegX: number;
  rLegZ: number;
  rLegXVel: number;
  rLegZVel: number;
  grounded: boolean;
  bounced: boolean;
  wepDropY: number;
}

export interface BotAgent {
  id: string;
  name: string;
  teamId: number;
  isTeammate: boolean;
  /** Se o bot começou a partida como aliado do jogador (mesmo que tenha virado hostil). */
  wasTeammate?: boolean;
  /** Time original do bot, para restaurar ao reimplantar após fogo amigo. */
  originalTeamId?: number;
  state: BotAIState;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  armor: number;
  bandages: number;
  hasWeapon: boolean;
  weaponId: string;
  damageMult: number;
  ammoInMag: number;
  fireCooldown: number;
  reloadTimer: number;
  stateTimer: number;
  reactionTimer: number;
  bleedoutTimer: number;
  /** Enquanto Date.now() for menor que isto, o sangramento fica pausado (aliado no veículo). */
  bleedoutPausedUntil?: number;
  deathTimer: number;
  deathFallDir: number;
  ragdoll?: RagdollState;
  /** Corpo dirigido pela física real (cannon-es) durante o DYING */
  physRagdoll?: boolean;
  /** Bot controlado pelo servidor (LAN): o Y é resolvido pelo piso do cliente. */
  netSynced?: boolean;
  jumpDelay: number;
  /** Tempo restante de queda livre antes do paraquedas abrir */
  chuteDelay?: number;
  targetPos: THREE.Vector3;
  targetEnemyId: string | null;
  lastHeardThreatPos: THREE.Vector3 | null;
  lastHeardTimer: number;
  kills: number;
  /** Dinheiro acumulado saqueando baús; dropa 100% ao morrer */
  cash?: number;
  lootContainerId?: string | null;
  lootCooldown?: number;
  lootScanTimer?: number;
  walkPhase: number;
  /** Fase da respiração/animação em repouso (avança sempre, mesmo parado). */
  breathPhase?: number;
  currentSpeed: number;
  prevAnimSpeed?: number;
  stopBrakeTimer?: number;
  stopBrakeStrength?: number;
  stopBrakeSide?: number;
  fireAnimTimer: number;
  inVehicleId: string | null;
  vehSeat?: 'driver' | 'passenger';
  vehSeatTimer?: number;
  vehSwitchCooldown?: number;
  vehEscapeMode?: boolean;
  vehEscapeTimer?: number;
  targetEscapeVehId?: string | null;
  footstepTimer?: number;
  vehicleCooldown: number;
  vehStuckTimer: number;
  velY: number;
  isGrounded: boolean;
  /** Pisada Sísmica: quem arremessou o bot para cima (credita a kill se ele morrer na queda). */
  quakeLaunchedBy?: { id: string; name: string; isPlayer: boolean } | null;
  jumpCooldown: number;
  isSliding: boolean;
  slideTimer: number;
  slideCooldown: number;
  slideDirX: number;
  slideDirZ: number;
  isInWater: boolean;
  isSwimming: boolean;
  swimPhase: number;
  stuckTimer: number;
  avoidDir: number;
  avoidTimer: number;
  isGrappling: boolean;
  grappleAnchor: THREE.Vector3;
  grappleTimer: number;
  grappleCooldown: number;
  grappleIsTree: boolean;
  wantsGrappleEscape: boolean;
  reengageThreatPos: THREE.Vector3 | null;
  reengageTimer: number;
  /** Jato de Vapor: até quando (ms) o bot anda mais devagar. */
  steamSlowUntil?: number;
  smokeCharges: number;
  smokeCooldown: number;
  reviveTimer: number;
  reviveTargetId: string | null;
  rig: OperatorRig;
  meshVisible: boolean;
  /** Peças pequenas do rig (LOD): só renderizam de perto */
  detailMeshes: THREE.Mesh[];
  detailVisible: boolean;
  /** Estado atual da sombra do corpo (só bots perto projetam sombra). */
  shadowCastVisible?: boolean;
  /** Throttle da busca de itens no chão (evita varrer 600 itens por bot por frame). */
  lootItemScanAt?: number;
  lootItemX?: number;
  lootItemY?: number;
  lootItemZ?: number;
  /** Acumulador do LOD de animação (pose em ~30 Hz para bots distantes) */
  poseAccum?: number;
  /** Tempo acumulado dos frames em que este bot ficou fora do orçamento de IA (celular) */
  skipAccum?: number;
  /** Cache da altura de suporte do solo (celular): evita queries de grade repetidas */
  supCacheY?: number;
  supCacheX?: number;
  supCacheZ?: number;
  supCacheFrame?: number;
  /** Altura usada no último cache (recalcula ao subir/descer degraus) */
  supCacheFeet?: number;
  /** Cache curto de linha de visão: evita um raycast por frame durante o engajamento */
  losTargetId?: string;
  losResult?: boolean;
  losAt?: number;
  /** Fase do escalonamento da busca de alvo (0..2): 1/3 dos bots revalida por frame */
  aiPhase?: number;
  /** Último alvo encontrado e o frame em que foi encontrado (cache de 3 frames) */
  visEnemy?: { id: string; pos: THREE.Vector3; isPlayer: boolean } | null;
  visEnemyBot?: BotAgent | null;
  visEnemyAt?: number;
  /** Ritmo humano de gatilho: rajadas curtas com pausas (TDM e BR) */
  burstShotsLeft?: number;
  /** Pausa entre rajadas concedida ao atirador (segundos) */
  burstPauseTimer?: number;
  /** Sendo carregado no ombro do jogador: IA pausada, sem dano e sem alvo. */
  carriedByPlayer?: boolean;
  /** Ordem do jogador (ping em loot): item que este aliado deve buscar e pegar. */
  orderedLootId?: string | null;
  /** Cache da rampa/escada em uso (evita oscilação subindo/descendo infinitamente). */
  stairRampKey?: string;
  /** Y de destino do andar atual da rampa em uso. */
  stairTargetY?: number;
  /** Rastejo do nocauteado: tempo preso contra obstáculo e desvio lateral ativo. */
  crawlStuckTimer?: number;
  crawlDetourTimer?: number;
  crawlDetourSign?: number;
  /** Dano de fogo amigo do jogador acumulado para decidir a retaliação. */
  betrayalDamage?: number;
  betrayalAt?: number;
  /** Ex-aliado que virou inimigo após sofrer fogo amigo do jogador. */
  hostileToPlayer?: boolean;
}

const CITY_POI_IDS = new Set([
  'city',
  'north_metro',
  'horizon_district',
  'porto_novo',
  'aurora_outpost',
  'village',
  'factory',
  'military',
  'refinery',
]);

/** Eixo local usado para abrir braços/pernas na pose de corpo largado no chão */
const RAGDOLL_SPLAY_AXIS = new THREE.Vector3(0, 0, 1);

const ASTAR_DIRS: ReadonlyArray<[number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [-1, 1], [1, -1], [-1, -1],
];

/**
 * Marcador do aliado no TDM: seta azul flutuando acima da cabeça.
 * Geometria e material são compartilhados, então cada aliado custa 1 draw call.
 */
let allyMarkerGeo: THREE.ConeGeometry | null = null;
let allyMarkerMat: THREE.MeshBasicMaterial | null = null;
function createAllyMarker(): THREE.Mesh {
  if (!allyMarkerGeo) {
    allyMarkerGeo = new THREE.ConeGeometry(0.2, 0.36, 4);
    allyMarkerGeo.rotateX(Math.PI); // ponta para baixo, mirando a cabeça
    allyMarkerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
    });
  }
  const mesh = new THREE.Mesh(allyMarkerGeo, allyMarkerMat!);
  mesh.position.set(0, 2.62, 0);
  mesh.renderOrder = 14;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Sistema de IA para 99 Bots com animação articulada baseada na velocidade real
 * (pernas/braços/tronco/cabeça sem deslizar parados), queda ragdoll simples e A* zero-GC.
 */
export class BotSystem {
  public bots: BotAgent[] = [];
  /** Bot travado por uma finalização: IA/pose congeladas até o handoff para o ragdoll. */
  public finishingBotId: string | null = null;
  /** Avisa a engine sobre passo de bot próximo (indicação direcional no HUD) */
  public onProximityNoise?: (
    kind: 'footstep' | 'gunshot',
    x: number,
    z: number,
    distance: number
  ) => void;
  /** Avisa a engine quando um aliado resolve revidar fogo amigo do jogador. */
  public onAllyBetrayed?: (name: string) => void;
  /**
   * Piso real (terreno, laje, andar ou rampa) sob mãos/joelhos do nocauteado.
   * O raycast de balas amostra o terreno a cada 3 m e devolvia uma altura até
   * 0,2 m abaixo do chão real, fazendo o corpo rastejante afundar. Agora usa
   * direto a altura de suporte do mapa.
   */
  private readonly sampleDownedGround = (x: number, z: number, fromY: number): number => {
    return this.world.getSupportHeight(x, z, fromY).y;
  };
  public botVehicleInputs = new Map<
    string,
    { throttle: number; steer: number; brake: boolean; ascend?: number; coasting?: boolean }
  >();
  private lastVehicles?: VehicleSystem;
  // Buffers reutilizados a cada frame (evita criar Map/Set/closure no loop dos 150 bots)
  private readonly rescuerForBot = new Map<string, string>();
  private readonly claimedTargets = new Set<string>();
  private currentMode: GameMode = 'solo';
  /** Arena do modo TDM: restringe patrulha e spawns ao mapa pequeno */
  private tdmArena: { x: number; z: number; radius: number } | null = null;
  private playerAliveFlag = true;
  private playerDownedFlag = false;
  private lastPlayerPosX = 0;
  private lastPlayerPosZ = 0;
  /** Callback de kill do update atual, usado em mortes por queda (Pisada Sísmica). */
  private curOnKill:
    | ((killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void)
    | null = null;
  private navGridSize = 80;
  private navCellSize = 30;
  private navBlocked: Uint8Array;
  private navWater: Uint8Array;
  private lodTick = 0;
  /** Contador de frames de simulação (usado pelos caches de LOD) */
  private simFrame = 0;
  /** Distribui a fase do escalonamento de busca de alvo entre os bots */
  private botPhaseSeq = 0;
  /** Bots com IA completa processados neste frame (orçamento por frame no celular) */
  private aiBudgetSpent = 0;
  /**
   * Orçamento de IA no celular: simular 150 operadores por frame custa ~20 ms de JS em
   * celular (medido), o que sozinho já derruba para 20-30 fps. Acima do orçamento, o bot
   * longe do jogador fica para os frames seguintes e o tempo é acumulado — decisões,
   * timers, quedas e patrulha continuam idênticos, só a cadência é espaçada.
   */
  private static readonly AI_BUDGET_MOBILE = 46;
  private static readonly AI_BUDGET_WEAK_MOBILE = 8;
  private static readonly AI_BUDGET_VERY_LOW = 26;
  /** Modo sobrevivência (PowerVR GE8322 / 2 GB RAM): menos bots e IA em ticks mais espaçados */
  private veryLow = false;
  /** Celular: LOD de bots mais curto e IA amostrada com menos frequência */
  private mobileLod = false;
  /** Celular fraco (Helio P80/G80/P70/P60): IA e LOD mais baratos que o celular comum */
  private weakMobile = false;
  /** Limite de som de tiro de bot por frame em celular fraco (evita criar dezenas de nós WebAudio) */
  private lastBotShotSfxMs = 0;
  // Frustum do jogador: bot fora da tela não recalcula pose (grande ganho em mobile, zero perda visual)
  private viewFrustum = new THREE.Frustum();
  private frustumMatrix = new THREE.Matrix4();
  // Buffers do ragdoll (evita alocar Quaternion por membro/frame)
  private ragdollParentQ = new THREE.Quaternion();
  private ragdollHangQ = new THREE.Quaternion();
  private ragdollSplayQ = new THREE.Quaternion();
  private viewSphere = new THREE.Sphere();
  private hasViewFrustum = false;
  /** Ragdoll físico (cannon-es) dos abates perto do jogador */
  private ragdollPhys: RagdollSystem;

  // Buffers A* pré-alocados (evita criar Float32Array/Int32Array/Uint8Array por bot/tick)
  private astarGScore: Float32Array;
  private astarCameFrom: Int32Array;
  private astarClosed: Uint8Array;
  private astarOpen: number[] = [];
  private astarOut = new THREE.Vector3();

  // Vetores temporários (zero GC)
  private tmpVec = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private tmpGoal = new THREE.Vector3();
  private tmpStrafe = new THREE.Vector3();
  private tmpMoveTarget = new THREE.Vector3();
  private tmpLootTarget = new THREE.Vector3();
  private tmpLosStart = new THREE.Vector3();
  private tmpLosEnd = new THREE.Vector3();
  private tmpMuzzle = new THREE.Vector3();
  private tmpAim = new THREE.Vector3();
  private tmpTracerEnd = new THREE.Vector3();
  private tmpGrappleRay = new THREE.Vector3();
  private tmpGrappleHand = new THREE.Vector3();

  // Pool pré-alocado de cabos e garras de gancho dos bots (zero GC)
  private botGrapplePool: Array<{
    cable: THREE.Mesh;
    cableMat: THREE.MeshStandardMaterial;
    claw: THREE.Mesh;
  }> = [];
  private botGrapplePoolUsed = 0;

  constructor(
    private scene: THREE.Scene,
    private world: MapWorld,
    private loot: LootSystem,
    private particles: ParticleSystem,
    private audio: AudioSystem
  ) {
    this.veryLow = getDeviceProfile().veryLow;
    this.mobileLod = getDeviceProfile().isTouch;
    this.weakMobile = getDeviceProfile().weakMobile;
    // Poucos corpos físicos ao mesmo tempo: 3 no modo sobrevivência, 4 no celular fraco,
    // 6 no celular comum, 10 no PC.
    this.ragdollPhys = new RagdollSystem(
      scene,
      this.veryLow ? 6 : this.weakMobile ? 8 : this.mobileLod ? 10 : 16
    );

    const total = this.navGridSize * this.navGridSize;
    this.navBlocked = new Uint8Array(total);
    this.navWater = new Uint8Array(total);
    this.astarGScore = new Float32Array(total);
    this.astarCameFrom = new Int32Array(total);
    this.astarClosed = new Uint8Array(total);
    this.bakeNavGrid();

    const cableGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 6);
    cableGeo.rotateX(Math.PI / 2);
    const clawGeo = new THREE.ConeGeometry(0.16, 0.36, 5);
    clawGeo.rotateX(Math.PI / 2);
    const clawMat = new THREE.MeshStandardMaterial({
      color: 0xe4e4e7,
      metalness: 0.88,
      roughness: 0.22,
    });
    for (let i = 0; i < 14; i++) {
      const cableMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0x78350f,
        emissiveIntensity: 0.55,
        metalness: 0.78,
        roughness: 0.3,
      });
      const cable = new THREE.Mesh(cableGeo, cableMat);
      cable.visible = false;
      cable.frustumCulled = false;
      const claw = new THREE.Mesh(clawGeo, clawMat);
      claw.visible = false;
      this.scene.add(cable);
      this.scene.add(claw);
      this.botGrapplePool.push({ cable, cableMat, claw });
    }
  }

  private bakeNavGrid(): void {
    for (let gz = 0; gz < this.navGridSize; gz++) {
      for (let gx = 0; gx < this.navGridSize; gx++) {
        const wx = -MAP_HALF + (gx + 0.5) * this.navCellSize;
        const wz = -MAP_HALF + (gz + 0.5) * this.navCellSize;
        const gh = groundHeightAt(wx, wz);
        let blocked = 0;
        const inWater = gh < WATER_LEVEL - 0.5 ? 1 : 0;
        const near = this.world.queryNear(wx, wz, 2);
        for (let i = 0; i < near.length; i++) {
          const b = near[i];
          // Fundamentos altos de casas/prédios ficam no nível do terreno: não bloqueiam a
          // navegação (bots precisam entrar e subir escadas). Só bloqueia o que é bem mais
          // alto que o solo local (paredões, contêineres, caixas).
          if (b.maxY - b.minY > 2.2 && !b.isRamp && b.maxY > gh + 2.0) {
            if (wx > b.minX + 1 && wx < b.maxX - 1 && wz > b.minZ + 1 && wz < b.maxZ - 1) {
              blocked = 1;
              break;
            }
          }
        }
        const cellIdx = gz * this.navGridSize + gx;
        this.navBlocked[cellIdx] = blocked;
        this.navWater[cellIdx] = inWater;
      }
    }
  }

  private findNextWaypointAStar(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
    const toCell = (v: number) =>
      THREE.MathUtils.clamp(Math.floor((v + MAP_HALF) / this.navCellSize), 0, this.navGridSize - 1);

    const sx = toCell(from.x);
    const sz = toCell(from.z);
    const tx = toCell(to.x);
    const tz = toCell(to.z);

    if (Math.abs(sx - tx) <= 1 && Math.abs(sz - tz) <= 1) {
      return this.astarOut.copy(to);
    }

    const gScore = this.astarGScore;
    const cameFrom = this.astarCameFrom;
    const closed = this.astarClosed;
    const open = this.astarOpen;

    gScore.fill(Infinity);
    cameFrom.fill(-1);
    closed.fill(0);
    open.length = 0;

    const startIdx = sz * this.navGridSize + sx;
    const goalIdx = tz * this.navGridSize + tx;
    gScore[startIdx] = 0;
    open.push(startIdx);

    let iterations = 0;
    let reached = startIdx;
    let bestH = Infinity;

    while (open.length > 0 && iterations < 120) {
      iterations++;
      let bestOpenIdx = 0;
      let bestF = Infinity;
      for (let i = 0; i < open.length; i++) {
        const idx = open[i];
        const cx = idx % this.navGridSize;
        const cz = (idx / this.navGridSize) | 0;
        const h = Math.hypot(cx - tx, cz - tz);
        const f = gScore[idx] + h;
        if (f < bestF) {
          bestF = f;
          bestOpenIdx = i;
        }
      }

      const cur = open[bestOpenIdx];
      open[bestOpenIdx] = open[open.length - 1];
      open.pop();

      if (cur === goalIdx) {
        reached = cur;
        break;
      }
      closed[cur] = 1;

      const cx = cur % this.navGridSize;
      const cz = (cur / this.navGridSize) | 0;
      const curH = Math.hypot(cx - tx, cz - tz);
      if (curH < bestH) {
        bestH = curH;
        reached = cur;
      }

      for (let d = 0; d < ASTAR_DIRS.length; d++) {
        const nx = cx + ASTAR_DIRS[d][0];
        const nz = cz + ASTAR_DIRS[d][1];
        if (nx < 0 || nx >= this.navGridSize || nz < 0 || nz >= this.navGridSize) continue;
        const nIdx = nz * this.navGridSize + nx;
        if (closed[nIdx] || this.navBlocked[nIdx]) continue;
        const baseCost = d >= 4 ? 1.414 : 1;
        const stepCost = this.navWater[nIdx] ? baseCost * 2.4 : baseCost;
        const ng = gScore[cur] + stepCost;
        if (ng < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = ng;
          if (!open.includes(nIdx)) open.push(nIdx);
        }
      }
    }

    let step = reached;
    while (cameFrom[step] !== -1 && cameFrom[step] !== startIdx) {
      step = cameFrom[step];
    }
    const wx = -MAP_HALF + ((step % this.navGridSize) + 0.5) * this.navCellSize;
    const wz = -MAP_HALF + (((step / this.navGridSize) | 0) + 0.5) * this.navCellSize;
    this.astarOut.set(wx, groundHeightAt(wx, wz), wz);
    return this.astarOut;
  }

  // Pool de rigs de operador: reaproveita os ~149 modelos entre partidas em vez de
  // recriá-los do zero (menos CPU/GC no início de cada partida).
  private rigPool = new Map<string, OperatorRig[]>();
  private rigPoolCount = 0;

  private acquireBotRig(palette: {
    primaryColor: number;
    secondaryColor: number;
    accentColor: number;
  }): OperatorRig {
    const key = `${palette.primaryColor}_${palette.secondaryColor}_${palette.accentColor}`;
    const pool = this.rigPool.get(key);
    const rig = pool && pool.length > 0 ? pool.pop()! : null;
    if (rig) {
      this.rigPoolCount--;
      resetDownedOperatorAnimator(rig);
      while (rig.weaponMount.children.length > 0) rig.weaponMount.remove(rig.weaponMount.children[0]);
      rig.weaponMount.visible = false;
      for (let i = rig.group.children.length - 1; i >= 0; i--) {
        const child = rig.group.children[i];
        if (child.userData && child.userData.botDecoration) rig.group.remove(child);
      }
      rig.parachute.visible = false;
      rig.head.rotation.set(0, 0, 0);
      rig.leftArm.rotation.set(0, 0, 0);
      rig.rightArm.rotation.set(0, 0, 0);
      rig.leftLeg.rotation.set(0, 0, 0);
      rig.rightLeg.rotation.set(0, 0, 0);
      rig.group.position.set(0, 0, 0);
      rig.group.rotation.set(0, 0, 0);
      rig.group.scale.set(1, 1, 1);
      rig.group.visible = false;
      setSubtreeVisible(rig.group, true);
      rig.group.userData.botPaletteKey = key;
      return rig;
    }
    const model = createOperatorModel(palette);
    model.weaponMount.visible = false;
    model.group.userData.botPaletteKey = key;
    return model;
  }

  private addBotDecoration(rig: OperatorRig, decoration: THREE.Object3D): void {
    decoration.userData.botDecoration = true;
    rig.group.add(decoration);
  }

  private releaseBotRig(rig: OperatorRig): void {
    resetDownedOperatorAnimator(rig);
    this.scene.remove(rig.group);
    while (rig.weaponMount.children.length > 0) rig.weaponMount.remove(rig.weaponMount.children[0]);
    for (let i = rig.group.children.length - 1; i >= 0; i--) {
      const child = rig.group.children[i];
      if (child.userData && child.userData.botDecoration) rig.group.remove(child);
    }
    rig.group.visible = false;
    if (this.rigPoolCount >= 180) return;
    const key = (rig.group.userData.botPaletteKey as string | undefined) ?? 'default';
    let pool = this.rigPool.get(key);
    if (!pool) {
      pool = [];
      this.rigPool.set(key, pool);
    }
    pool.push(rig);
    this.rigPoolCount++;
  }

  public clearBots(): void {
    this.ragdollPhys.clear();
    for (let i = 0; i < this.bots.length; i++) {
      this.releaseBotRig(this.bots[i].rig);
    }
    this.bots = [];
    for (let i = 0; i < this.botGrapplePool.length; i++) {
      this.botGrapplePool[i].cable.visible = false;
      this.botGrapplePool[i].claw.visible = false;
    }
    this.botGrapplePoolUsed = 0;
  }

  /** Posição atual do tronco de um bot em ragdoll físico (para hitbox de tiro). */
  public getRagdollPosition(botId: string, out: THREE.Vector3): boolean {
    return this.ragdollPhys.getPosition(botId, out);
  }

  /** Aplica impulso de tiro a um bot em ragdoll (físico ou numérico). */
  public applyRagdollImpulse(botId: string, dir: THREE.Vector3, force: number): void {
    if (this.ragdollPhys.isActive(botId)) {
      this.ragdollPhys.applyImpulse(botId, dir, force);
      return;
    }
    const b = this.bots.find((x) => x.id === botId);
    if (!b || b.state !== 'DYING' || !b.ragdoll) return;
    b.ragdoll.velX += dir.x * force;
    b.ragdoll.velY += dir.y * force;
    b.ragdoll.velZ += dir.z * force;
  }

  /**
   * Aplica impulso de explosão/dano a todos os corpos em ragdoll (físico e numérico),
   * mantendo a física ativa para serem arremessados mesmo após a morte.
   */
  public applyRagdollBlast(center: THREE.Vector3, radius: number, force: number): void {
    this.ragdollPhys.applyBlast(center, radius, force);
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.state !== 'DYING' || !b.ragdoll || b.physRagdoll) continue;
      const d = b.position.distanceTo(center);
      if (d < 0.01 || d > radius) continue;
      const k = 1 - d / radius;
      const dx = (b.position.x - center.x) / d;
      const dz = (b.position.z - center.z) / d;
      const dy = (b.position.y - center.y) / d;
      const f = force * k;
      b.ragdoll.velX += dx * f;
      b.ragdoll.velZ += dz * f;
      b.ragdoll.velY += dy * f + k * 3.2;
      b.ragdoll.fallPitchVel += (Math.random() - 0.5) * f * 0.6;
      b.ragdoll.spinYawVel += (Math.random() - 0.5) * f * 0.6;
      b.ragdoll.headPitchVel += (Math.random() - 0.5) * f * 0.6;
    }
  }

  /**
   * TDM: eliminação com respawn em arena pequena e fechada.
   * Cria aliados (time 0, junto do jogador) e inimigos (time 1) já armados
   * e posicionados nas bases opostas — sem avião, gás ou saque obrigatório.
   */
  /**
   * Informa ao sistema de IA qual é a arena do TDM.
   * O TDM online também precisa disto: os bots vêm do servidor, mas as paredes e o
   * piso da arena só existem no cliente — sem esta chamada eles atravessavam caixotes
   * e ficavam flutuando/afundados.
   */
  public setTdmArena(arena: { x: number; z: number; size: number } | null): void {
    this.tdmArena = arena ? { x: arena.x, z: arena.z, radius: arena.size * 0.42 } : null;
  }

  public spawnTdmBots(
    mode: GameMode,
    difficulty: BotDifficulty,
    arena: {
      x: number;
      z: number;
      size: number;
      spawnsA: THREE.Vector3[];
      spawnsB: THREE.Vector3[];
    },
    pickStart?: (teamId: number) => { pos: THREE.Vector3; playerYaw: number; botYaw: number } | null
  ): void {
    this.clearBots();
    this.currentMode = mode;
    this.setTdmArena(arena);

    const teamSize = mode === 'tdm1' ? 1 : mode === 'tdm2' ? 2 : 4;
    const allyCount = Math.max(0, teamSize - 1);
    const enemyCount = teamSize;
    const startArmor = difficulty === 'easy' ? 45 : difficulty === 'normal' ? 90 : 130;
    const allyNames = ['Parceiro_Delta', 'Parceiro_Echo', 'Parceiro_Bravo'];
    const enemyPool =
      difficulty === 'easy'
        ? ['x16_tactical', 'mp5_spec', 'm4a1_carbine', 'r9_0_breacher', 'grenade_launcher']
        : difficulty === 'normal'
          ? ['m4a1_carbine', 'ak47_iron', 'mp5_spec', 'scar_h', 'kar98k_marksman', 'grenade_launcher', 'rocket_launcher']
          : ['m4a1_carbine', 'ak47_iron', 'scar_h', 'ax50_heavy', 'mp7_swift', 'grenade_launcher', 'rocket_launcher'];

    const make = (index: number, isAlly: boolean): void => {
      const teamId = isAlly ? 0 : 1;
      const spawns = isAlly ? arena.spawnsA : arena.spawnsB;
      // Nascimento sorteado no próprio lado da arena: o GameEngine escolhe um ponto
      // livre e longe dos outros. Sem sorteio, cai no ponto fixo da base do time.
      const picked = pickStart ? pickStart(teamId) : null;
      const spawnIndex = isAlly ? index + 1 : index - allyCount;
      const spawn = picked ? picked.pos.clone() : spawns[spawnIndex % spawns.length].clone();
      const skin = OPERATOR_SKINS[Math.floor(Math.random() * OPERATOR_SKINS.length)];
      const model = this.acquireBotRig({
        primaryColor: isAlly ? 0x0ea5e9 : skin.primaryColor,
        secondaryColor: skin.secondaryColor,
        accentColor: isAlly ? 0x38bdf8 : 0xef4444,
      });
      model.weaponMount.visible = false;
      model.group.position.copy(spawn);
      model.group.visible = true;
      this.scene.add(model.group);
      if (isAlly) {
        this.addBotDecoration(model, createNameplateSprite(allyNames[index] || `Parceiro_${index + 1}`, 'ally'));
        this.addBotDecoration(model, createAllyMarker());
      }

      const bot: BotAgent = {
        id: isAlly ? `tdm_ally_${index}` : `tdm_enemy_${index}`,
        name: isAlly
          ? allyNames[index] || `Parceiro_${index + 1}`
          : BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)],
        teamId,
        isTeammate: isAlly,
        wasTeammate: isAlly,
        originalTeamId: teamId,
        state: 'PATROL',
        position: spawn.clone(),
        velocity: new THREE.Vector3(),
        yaw: picked ? picked.botYaw : Math.atan2(arena.x - spawn.x, arena.z - spawn.z),
        hp: 100,
        maxHp: 100,
        armor: isAlly ? 85 : startArmor,
        bandages: isAlly ? 3 : difficulty === 'easy' ? 2 : 3,
        hasWeapon: false,
        weaponId: '',
        damageMult: RARITY_DAMAGE_MULT.common,
        ammoInMag: 0,
        fireCooldown: 0.6 + Math.random() * 0.8,
        reloadTimer: 0,
        stateTimer: 2 + Math.random() * 3,
        reactionTimer: 0,
        bleedoutTimer: 18,
        deathTimer: 0,
        deathFallDir: 1,
        jumpDelay: 0,
        targetPos: new THREE.Vector3(arena.x, 0, arena.z),
        targetEnemyId: null,
        lastHeardThreatPos: null,
        lastHeardTimer: 0,
        kills: 0,
        cash: 0,
        lootContainerId: null,
        lootCooldown: 4,
        lootScanTimer: 2,
        walkPhase: Math.random() * 6.28,
        currentSpeed: 0,
        fireAnimTimer: 0,
        inVehicleId: null,
        vehicleCooldown: 999,
        vehStuckTimer: 0,
        velY: 0,
        isGrounded: true,
        jumpCooldown: 0.5 + Math.random(),
        isSliding: false,
        slideTimer: 0,
        slideCooldown: 1 + Math.random() * 2,
        slideDirX: 0,
        slideDirZ: 1,
        isInWater: false,
        isSwimming: false,
        swimPhase: 0,
        stuckTimer: 0,
        avoidDir: 0,
        avoidTimer: 0,
        isGrappling: false,
        grappleAnchor: new THREE.Vector3(),
        grappleTimer: 0,
        grappleCooldown: 3,
        grappleIsTree: false,
        wantsGrappleEscape: false,
        reengageThreatPos: null,
        reengageTimer: 0,
        smokeCharges: 0,
        smokeCooldown: 0,
        reviveTimer: 0,
        reviveTargetId: null,
        rig: model,
        meshVisible: true,
        detailMeshes: (model.group.userData.nearOnlyMeshes as THREE.Mesh[] | undefined) ?? [],
        detailVisible: true,
        burstShotsLeft: 3 + Math.floor(Math.random() * 4),
        burstPauseTimer: 0,
      };
      this.bots.push(bot);
      this.equipBotWeapon(
        bot,
        isAlly ? 'm4a1_carbine' : enemyPool[Math.floor(Math.random() * enemyPool.length)],
        isAlly ? RARITY_DAMAGE_MULT.rare : RARITY_DAMAGE_MULT[difficulty === 'hard' ? 'epic' : 'rare']
      );
    };

    for (let i = 0; i < allyCount; i++) make(i, true);
    for (let i = 0; i < enemyCount; i++) make(allyCount + i, false);
  }

  /** Reaparece um bot do TDM na base do time, com vida, munição e arma prontas */
  public respawnBotAt(botId: string, pos: THREE.Vector3, yaw?: number): void {
    const b = this.bots.find((x) => x.id === botId);
    if (!b) return;
    b.state = 'PATROL';
    b.position.copy(pos);
    if (typeof yaw === 'number') b.yaw = yaw;
    b.velocity.set(0, 0, 0);
    b.velY = 0;
    b.hp = b.maxHp;
    b.armor = 90;
    b.bandages = 3;
    b.isGrounded = true;
    b.quakeLaunchedBy = null;
    b.isSliding = false;
    b.isGrappling = false;
    b.wantsGrappleEscape = false;
    b.inVehicleId = null;
    b.ragdoll = undefined;
    b.deathTimer = 0;
    b.reloadTimer = 0;
    b.fireCooldown = 0.4;
    b.reactionTimer = 0;
    b.targetEnemyId = null;
    b.targetPos.set(pos.x, pos.y, pos.z);
    b.stateTimer = 2;
    b.burstShotsLeft = 3 + Math.floor(Math.random() * 4);
    b.burstPauseTimer = 0;
    b.rig.group.position.copy(pos);
    b.rig.group.rotation.set(0, b.yaw, 0);
    b.rig.head.rotation.set(0, 0, 0);
    b.rig.leftArm.rotation.set(0, 0, 0);
    b.rig.rightArm.rotation.set(0, 0, 0);
    b.rig.leftLeg.rotation.set(0, 0, 0);
    b.rig.rightLeg.rotation.set(0, 0, 0);
    b.rig.group.visible = true;
    setSubtreeVisible(b.rig.group, true);
    b.meshVisible = true;
    b.detailVisible = true;
    if (b.hasWeapon && WEAPONS[b.weaponId]) b.ammoInMag = WEAPONS[b.weaponId].magSize;
  }

  public spawnBots(
    mode: GameMode,
    planeStart: THREE.Vector3,
    difficulty: BotDifficulty = 'normal',
    planeEnd?: THREE.Vector3
  ): void {
    this.clearBots();
    this.currentMode = mode;
    this.tdmArena = null;

    const startArmor = difficulty === 'easy' ? 40 : difficulty === 'normal' ? 85 : 135;
    const startBandages = difficulty === 'easy' ? 4 : difficulty === 'normal' ? 6 : 8;

    // Cidades urbanas prioritárias (84% dos bots) + demais POIs secos (16%), com embaralhamento por partida
    const cityPois = POIS.filter((p) => CITY_POI_IDS.has(p.id));
    const outerPois = POIS.filter((p) => p.id !== 'lake' && !CITY_POI_IDS.has(p.id));
    const shuffledCities = [...cityPois].sort(() => Math.random() - 0.5);
    const chosenDrops: Array<{ x: number; z: number }> = [];

    const flightEnd = planeEnd
      ? planeEnd
      : new THREE.Vector3(-planeStart.x, planeStart.y, -planeStart.z);
    const flightDx = flightEnd.x - planeStart.x;
    const flightDz = flightEnd.z - planeStart.z;
    const flightLenSq = Math.max(1, flightDx * flightDx + flightDz * flightDz);

    const alliedCount = mode === 'squad' ? 3 : mode === 'duos' ? 1 : 0;
    const allyNames = ['Parceiro_Delta', 'Parceiro_Echo', 'Parceiro_Bravo'];
    const allyColors = [0x0ea5e9, 0x06b6d4, 0x3b82f6];

    // 149 bots + o jogador local = 150 operadores por partida em todos os aparelhos.
    // As otimizações mobile agora ficam no LOD, no DPR e na IA amostrada — roster cheio.
    const totalBots = 149;
    let cityIndex = 0;
    for (let i = 0; i < totalBots; i++) {
      const isTeammate = i < alliedCount;
      const teamId =
        mode === 'squad'
          ? isTeammate
            ? 0
            : Math.floor((i - alliedCount) / 4) + 1
          : mode === 'duos'
            ? isTeammate
              ? 0
              : Math.floor((i + 1) / 2)
            : i + 1;

      const skin = isTeammate
        ? OPERATOR_SKINS[1]
        : OPERATOR_SKINS[Math.floor(Math.random() * OPERATOR_SKINS.length)];
      const allyTint = allyColors[i % allyColors.length];

      const model = this.acquireBotRig({
        primaryColor: isTeammate ? allyTint : skin.primaryColor,
        secondaryColor: skin.secondaryColor,
        accentColor: isTeammate ? 0x38bdf8 : skin.accentColor,
      });

      const botName = isTeammate
        ? allyNames[i] || `Parceiro_${i + 1}`
        : BOT_NAMES[i % BOT_NAMES.length];

      model.weaponMount.visible = false;
      model.group.position.copy(planeStart);
      model.group.visible = false;
      if (isTeammate) {
        const allyTag = createNameplateSprite(botName, 'ally');
        this.addBotDecoration(model, allyTag);
      }
      this.scene.add(model.group);
      // Enquanto está no avião/paraquedas longe, fica fora do grafo da cena (economiza traversal).
      setSubtreeVisible(model.group, false);

      // Distribuição espaçada com preferência forte por Cidades (84%) e separação mínima real entre quedas
      let targetPos: THREE.Vector3;
      if (isTeammate) {
        targetPos = this.pickDryLandingPos((i - 1) * 12, (i % 2) * 10);
      } else if (i % 50 < 42 && shuffledCities.length > 0) {
        const poi = shuffledCities[cityIndex % shuffledCities.length];
        cityIndex++;
        targetPos = this.pickSpacedPoiLandingPos(poi.x, poi.z, poi.radius * 1.18, chosenDrops, 84);
        chosenDrops.push({ x: targetPos.x, z: targetPos.z });
      } else if (outerPois.length > 0) {
        const poi = outerPois[i % outerPois.length];
        targetPos = this.pickSpacedPoiLandingPos(poi.x, poi.z, poi.radius * 1.15, chosenDrops, 96);
        chosenDrops.push({ x: targetPos.x, z: targetPos.z });
      } else {
        const ang = (i / Math.max(1, totalBots)) * Math.PI * 2;
        const rad = 540 + Math.random() * 440;
        targetPos = this.pickSpacedPoiLandingPos(
          Math.cos(ang) * rad,
          Math.sin(ang) * rad,
          140,
          chosenDrops,
          95
        );
        chosenDrops.push({ x: targetPos.x, z: targetPos.z });
      }

      // Calcula o momento ideal de salto no trajeto de 40s do avião para alcançar a cidade designada
      const projT = THREE.MathUtils.clamp(
        ((targetPos.x - planeStart.x) * flightDx + (targetPos.z - planeStart.z) * flightDz) /
          flightLenSq,
        0.04,
        0.92
      );
      const syncedJumpDelay = isTeammate
        ? 999
        : THREE.MathUtils.clamp(projT * 40 + (Math.random() - 0.5) * 1.4, 1.6, 37.5);

      this.bots.push({
        id: `bot_${i}`,
        name: botName,
        teamId,
        isTeammate,
        wasTeammate: isTeammate,
        originalTeamId: teamId,
        state: 'PLANE',
        position: planeStart.clone(),
        velocity: new THREE.Vector3(),
        yaw: 0,
        hp: 100,
        maxHp: 100,
        armor: isTeammate ? 80 : startArmor,
        bandages: isTeammate ? 4 : startBandages,
        hasWeapon: false,
        weaponId: '',
        damageMult: RARITY_DAMAGE_MULT.common,
        ammoInMag: 0,
        fireCooldown: 0,
        reloadTimer: 0,
        stateTimer: 1 + Math.random() * 3,
        reactionTimer: 0,
        bleedoutTimer: 45,
        deathTimer: 0,
        deathFallDir: Math.random() < 0.5 ? 1 : -1,
        jumpDelay: syncedJumpDelay,
        targetPos,
        targetEnemyId: null,
        lastHeardThreatPos: null,
        lastHeardTimer: 0,
        kills: 0,
        cash: isTeammate
          ? 500 + Math.floor(Math.random() * 5) * 100
          : 300 + Math.floor(Math.random() * 9) * 100,
        lootContainerId: null,
        lootCooldown: 1.5 + Math.random() * 3,
        lootScanTimer: Math.random() * 1.5,
        walkPhase: Math.random() * 6.28,
        currentSpeed: 0,
        fireAnimTimer: 0,
        inVehicleId: null,
        vehicleCooldown: 0,
        vehStuckTimer: 0,
        velY: 0,
        isGrounded: true,
        jumpCooldown: 0.4 + Math.random() * 1.2,
        isSliding: false,
        slideTimer: 0,
        slideCooldown: 0.8 + Math.random() * 2.0,
        slideDirX: 0,
        slideDirZ: 1,
        isInWater: false,
        isSwimming: false,
        swimPhase: Math.random() * 6.28,
        stuckTimer: 0,
        avoidDir: 0,
        avoidTimer: 0,
        isGrappling: false,
        grappleAnchor: new THREE.Vector3(),
        grappleTimer: 0,
        grappleCooldown: Math.random() * 2.5,
        grappleIsTree: false,
        wantsGrappleEscape: false,
        reengageThreatPos: null,
        reengageTimer: 0,
        smokeCharges: 2,
        smokeCooldown: 0,
        reviveTimer: 0,
        reviveTargetId: null,
        rig: model,
        meshVisible: false,
        detailMeshes: (model.group.userData.nearOnlyMeshes as THREE.Mesh[] | undefined) ?? [],
        detailVisible: true,
      });
    }

    // Aliados do esquadrão entram armados e prontos para o combate: atiram nos inimigos
    // desde o pouso e usam fumaça para cobrir reanimações.
    for (let i = 0; i < this.bots.length; i++) {
      const ally = this.bots[i];
      if (ally.isTeammate) {
        this.equipBotWeapon(ally, 'm4a1_carbine', RARITY_DAMAGE_MULT.rare);
        ally.smokeCharges = 3;
      }
    }
  }

  /** Escolhe ponto seco dentro de uma cidade garantindo distância mínima dos demais bots */
  private pickSpacedPoiLandingPos(
    centerX: number,
    centerZ: number,
    maxRadius: number,
    existing: Array<{ x: number; z: number }>,
    preferredMinSep: number
  ): THREE.Vector3 {
    const sepSteps = [preferredMinSep, preferredMinSep * 0.78, preferredMinSep * 0.6, 38];
    let bestFallback: THREE.Vector3 | null = null;
    let bestFallbackMinSq = -1;

    for (let s = 0; s < sepSteps.length; s++) {
      const minSepSq = sepSteps[s] * sepSteps[s];
      for (let attempt = 0; attempt < 24; attempt++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * maxRadius;
        const cx = THREE.MathUtils.clamp(centerX + Math.cos(a) * r, -MAP_HALF + 65, MAP_HALF - 65);
        const cz = THREE.MathUtils.clamp(centerZ + Math.sin(a) * r, -MAP_HALF + 65, MAP_HALF - 65);
        if (!this.isDryLandingSpot(cx, cz)) continue;

        let nearestSq = Infinity;
        for (let k = 0; k < existing.length; k++) {
          const dx = cx - existing[k].x;
          const dz = cz - existing[k].z;
          const dSq = dx * dx + dz * dz;
          if (dSq < nearestSq) nearestSq = dSq;
        }
        if (nearestSq >= minSepSq) {
          return new THREE.Vector3(cx, 0, cz);
        }
        if (nearestSq > bestFallbackMinSq) {
          bestFallbackMinSq = nearestSq;
          bestFallback = new THREE.Vector3(cx, 0, cz);
        }
      }
    }
    return bestFallback ?? this.pickDryLandingPos(centerX, centerZ);
  }

  private isDryLandingSpot(x: number, z: number): boolean {
    if (Math.abs(x) >= MAP_HALF - 45 || Math.abs(z) >= MAP_HALF - 45) return false;
    return groundHeightAt(x, z) >= WATER_LEVEL + 0.85;
  }

  private pickDryLandingPos(hintX?: number, hintZ?: number): THREE.Vector3 {
    if (hintX !== undefined && hintZ !== undefined) {
      if (this.isDryLandingSpot(hintX, hintZ)) {
        return new THREE.Vector3(hintX, 0, hintZ);
      }
      const radii = [28, 56, 90, 130, 175, 225, 280];
      for (let rIdx = 0; rIdx < radii.length; rIdx++) {
        const r = radii[rIdx];
        for (let aIdx = 0; aIdx < 12; aIdx++) {
          const ang = (aIdx / 12) * Math.PI * 2;
          const cx = hintX + Math.cos(ang) * r;
          const cz = hintZ + Math.sin(ang) * r;
          if (this.isDryLandingSpot(cx, cz)) {
            return new THREE.Vector3(cx, 0, cz);
          }
        }
      }
    }

    const dryPois = POIS.filter((p) => p.id !== 'lake');
    for (let k = 0; k < 20; k++) {
      const poi = dryPois[Math.floor(Math.random() * dryPois.length)];
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * poi.radius * 0.85;
      const px = poi.x + Math.cos(a) * r;
      const pz = poi.z + Math.sin(a) * r;
      if (this.isDryLandingSpot(px, pz)) {
        return new THREE.Vector3(px, 0, pz);
      }
    }
    return new THREE.Vector3(0, 0, 0);
  }

  /** Sincroniza bots controlados pelo servidor durante uma partida LAN */
  /** Inicia o ragdoll físico de um bot do servidor (online) onde ele caiu. */
  private startServerBotRagdoll(b: BotAgent, dvx: number, dvz: number, headshot: boolean): boolean {
    if (this.veryLow) return false;
    b.rig.parachute.visible = false;
    b.rig.group.position.copy(b.position);
    b.rig.group.rotation.set(0, b.yaw, 0);
    b.rig.group.visible = true;
    setSubtreeVisible(b.rig.group, true);
    for (let dm = 0; dm < b.detailMeshes.length; dm++) b.detailMeshes[dm].visible = true;
    b.rig.group.updateMatrixWorld(true);
    const len = Math.hypot(dvx, dvz);
    const kick = len > 0.01 ? 4.6 : 0;
    const started = this.ragdollPhys.start(b.id, b.rig, {
      vx: dvx * kick + (Math.random() - 0.5) * 1.4,
      vy: headshot ? 2.8 : 1.7,
      vz: dvz * kick + (Math.random() - 0.5) * 1.4,
      groundY: groundHeightAt(b.position.x, b.position.z),
    });
    if (!started) return false;
    b.physRagdoll = true;
    b.ragdoll = undefined;
    b.deathTimer = 6.0;
    b.state = 'DYING';
    b.meshVisible = true;
    b.rig.group.visible = true;
    return true;
  }

  public syncFromServer(
    serverBots: LanBotNetState[],
    playerPos: THREE.Vector3,
    dt: number,
    planePos: THREE.Vector3,
    isFullSnapshot = true,
    camera?: THREE.PerspectiveCamera,
    localTeamId = -1
  ): void {
    this.updateViewFrustum(camera);
    // Timer dos ragdolls dos bots online (roda mesmo depois que o servidor para de enviar o morto).
    for (let i = 0; i < this.bots.length; i++) {
      const rb = this.bots[i];
      if (rb.state === 'DYING' && rb.physRagdoll) {
        rb.deathTimer -= dt;
        if (rb.deathTimer <= 0) {
          this.ragdollPhys.release(rb.id);
          rb.physRagdoll = false;
          rb.ragdoll = undefined;
          rb.state = 'DEAD';
          setSubtreeVisible(rb.rig.group, false);
          rb.meshVisible = false;
        }
      }
    }
    const seen = new Set<string>();
    const botById = new Map<string, BotAgent>();
    for (let i = 0; i < this.bots.length; i++) {
      botById.set(this.bots[i].id, this.bots[i]);
    }

    for (let i = 0; i < serverBots.length; i++) {
      const sb = serverBots[i];
      seen.add(sb.id);
      let b = botById.get(sb.id);

      if (!b) {
        const skin = OPERATOR_SKINS[sb.skinIdx % OPERATOR_SKINS.length];
        const isAlly = localTeamId >= 0 && sb.teamId === localTeamId;
        const allyColors = [0x0ea5e9, 0x06b6d4, 0x3b82f6];
        const model = this.acquireBotRig({
          primaryColor: isAlly ? allyColors[i % allyColors.length] : skin.primaryColor,
          secondaryColor: skin.secondaryColor,
          accentColor: isAlly ? 0x38bdf8 : skin.accentColor,
        });
        model.weaponMount.visible = false;
        model.group.position.set(sb.x, sb.y, sb.z);
        model.group.visible = false;
        if (isAlly) {
          const allyTag = createNameplateSprite(sb.name, 'ally');
          this.addBotDecoration(model, allyTag);
        }
        this.scene.add(model.group);
        setSubtreeVisible(model.group, false);

        b = {
          id: sb.id,
          name: sb.name,
          teamId: typeof sb.teamId === 'number' ? sb.teamId : 1000 + i,
          isTeammate: localTeamId >= 0 && sb.teamId === localTeamId,
          state: sb.state === 'PLANE' ? 'PLANE' : sb.state === 'PARACHUTE' ? 'PARACHUTE' : 'PATROL',
          position: new THREE.Vector3(sb.x, sb.y, sb.z),
          velocity: new THREE.Vector3(sb.vx || 0, 0, sb.vz || 0),
          yaw: sb.yaw,
          hp: sb.hp,
          maxHp: 100,
          armor: 40,
          bandages: 1,
          hasWeapon: Boolean(sb.weaponId),
          weaponId: sb.weaponId,
          damageMult: 1,
          ammoInMag: 30,
          fireCooldown: 0,
          reloadTimer: 0,
          stateTimer: 1,
          reactionTimer: 0,
          bleedoutTimer: 18,
          deathTimer: 0,
          deathFallDir: 1,
          jumpDelay: 0,
          targetPos: new THREE.Vector3(sb.x, sb.y, sb.z),
          targetEnemyId: null,
          lastHeardThreatPos: null,
          lastHeardTimer: 0,
          kills: 0,
          walkPhase: (i * 0.7) % 6.28,
          currentSpeed: 0,
          fireAnimTimer: 0,
          inVehicleId: null,
          vehicleCooldown: 0,
          vehStuckTimer: 0,
          velY: 0,
          isGrounded: true,
          jumpCooldown: 0,
          isSliding: false,
          slideTimer: 0,
          slideCooldown: 0,
          slideDirX: 0,
          slideDirZ: 1,
          isInWater: false,
          isSwimming: false,
          swimPhase: (i * 0.7) % 6.28,
          stuckTimer: 0,
          avoidDir: 0,
          avoidTimer: 0,
          isGrappling: false,
          grappleAnchor: new THREE.Vector3(),
          grappleTimer: 0,
          grappleCooldown: 0,
          grappleIsTree: false,
          wantsGrappleEscape: false,
          reengageThreatPos: null,
          reengageTimer: 0,
          smokeCharges: 0,
          smokeCooldown: 0,
          reviveTimer: 0,
          reviveTargetId: null,
          rig: model,
          meshVisible: false,
          detailMeshes: (model.group.userData.nearOnlyMeshes as THREE.Mesh[] | undefined) ?? [],
          detailVisible: true,
        };
        if (sb.weaponId) {
          this.equipBotWeapon(b, sb.weaponId, 1);
        }
        this.bots.push(b);
        botById.set(b.id, b);
      }

      // Finalização furtiva em andamento no cliente: não sobrescreve pose/estado do alvo.
      if (b.id === this.finishingBotId) continue;

      if (sb.state === 'DEAD') {
        b.isSliding = false;
        b.slideTimer = 0;
        if (b.state !== 'DEAD' && b.state !== 'DYING') {
          b.hp = 0;
          // Corpo cai com ragdoll físico na direção do disparo quando o abate acontece perto do jogador.
          const ragDistSq = b.position.distanceToSquared(playerPos);
          if (ragDistSq > 55 * 55 || !this.startServerBotRagdoll(b, sb.dvx ?? 0, sb.dvz ?? 0, Boolean(sb.dh))) {
            b.state = 'DEAD';
            setSubtreeVisible(b.rig.group, false);
            b.meshVisible = false;
          }
        }
        continue;
      }
      if (b.physRagdoll) {
        // Renasceu (TDM): devolve as peças ao rig antes de voltar a andar.
        this.ragdollPhys.release(b.id);
        b.physRagdoll = false;
        b.ragdoll = undefined;
      }

      if (sb.state === 'PLANE') {
        b.state = 'PLANE';
        b.position.copy(planePos);
        setSubtreeVisible(b.rig.group, false);
        b.meshVisible = false;
        continue;
      }

      b.hp = sb.hp;
      b.state = sb.state === 'PARACHUTE' ? 'PARACHUTE' : 'PATROL';
      b.rig.parachute.visible = sb.state === 'PARACHUTE';
      if (sb.weaponId && b.weaponId !== sb.weaponId) {
        this.equipBotWeapon(b, sb.weaponId, 1);
      }

      const prevX = b.position.x;
      const prevZ = b.position.z;
      const vx = sb.vx || 0;
      const vz = sb.vz || 0;
      const targetX = sb.x + vx * 0.04;
      const targetZ = sb.z + vz * 0.04;
      const errSq = (targetX - b.position.x) ** 2 + (targetZ - b.position.z) ** 2;

      if (errSq > 160) {
        b.position.set(sb.x, sb.y, sb.z);
        b.yaw = sb.yaw;
      } else {
        b.position.x = THREE.MathUtils.damp(b.position.x, targetX, 14, dt);
        b.position.z = THREE.MathUtils.damp(b.position.z, targetZ, 14, dt);
        const yawDiff = Math.atan2(Math.sin(sb.yaw - b.yaw), Math.cos(sb.yaw - b.yaw));
        b.yaw += yawDiff * (1 - Math.exp(-14 * Math.max(0.008, dt)));
      }

      // TDM online: o servidor não conhece as paredes e caixotes da arena. Sem isso
      // o bot era desenhado dentro dos contêineres ou em cima deles (parecia voar).
      if (this.tdmArena && b.state !== 'PARACHUTE') {
        this.world.resolveCircleCollisions(b.position, 0.45, 1.7, 0.45);
      }

      const distToPlayer = b.position.distanceTo(playerPos);

      // Altura online: o servidor só conhece o terreno puro; o cliente desenha
      // caixotes, prédios e pontes. Antes o Y vinha do servidor e era "encaixado"
      // no piso do cliente no mesmo frame: as duas fontes brigavam e o bot ficava
      // tremendo para cima e para baixo. Agora existe UM alvo vertical só.
      b.netSynced = true;
      if (b.state === 'PARACHUTE' || distToPlayer > 150) {
        b.position.y = THREE.MathUtils.damp(b.position.y, sb.y, 14, dt);
      } else {
        const support = this.world.getSupportHeight(
          b.position.x,
          b.position.z,
          b.position.y + 2.5
        );
        // Diferença grande = ponte/andaime sobre a cabeça: mantém a altura do
        // servidor para não teletransportar o bot para cima do que está acima dele.
        const targetY = Math.abs(sb.y - support.y) < 3.5 ? support.y : sb.y;
        b.position.y = THREE.MathUtils.damp(b.position.y, targetY, 18, dt);
      }

      if (typeof sb.teamId === 'number') {
        b.teamId = sb.teamId;
        b.isTeammate = localTeamId >= 0 && sb.teamId === localTeamId;
      }
      const movedDist = Math.hypot(b.position.x - prevX, b.position.z - prevZ);
      const speed = dt > 0.001 ? movedDist / dt : 0;
      b.currentSpeed = THREE.MathUtils.damp(b.currentSpeed, speed, 10, dt);
      b.walkPhase += movedDist * 2.1;

      if (b.state !== 'PARACHUTE') {
        const sup = this.world.getSupportHeight(b.position.x, b.position.z, b.position.y);
        this.updateBotWaterState(b, sup.y);
        if (b.isSwimming) {
          b.swimPhase += dt * (speed > 0.3 ? 8.5 : 2.6);
        }
      } else {
        b.isInWater = false;
        b.isSwimming = false;
      }

      // Slide online: o timer nunca era decrementado (bots.update não roda em LAN),
      // então a pose de slide ficava presa para sempre. Decrementa aqui.
      if (b.isSliding) {
        if (!Number.isFinite(b.slideTimer)) b.slideTimer = 0;
        b.slideTimer = Math.max(0, b.slideTimer - dt);
        if (b.slideTimer <= 0) {
          b.isSliding = false;
          b.slideTimer = 0;
        }
      }
      this.syncBotVisual(b, distToPlayer, dt);
    }

    // Só oculta bots ausentes quando receber um snapshot COMPLETO (evita sumir bots distantes em ticks parciais!)
    if (isFullSnapshot) {
      for (let i = 0; i < this.bots.length; i++) {
        const b = this.bots[i];
        if (!seen.has(b.id) && b.state !== 'DEAD') {
          // Ragdoll em andamento continua até o timer (não some quando o servidor para de enviar o bot).
          if (b.physRagdoll) continue;
          // Sem snapshot de morte: cai com ragdoll se estiver perto do jogador.
          if (
            b.state !== 'PLANE' &&
            b.position.distanceToSquared(playerPos) <= 55 * 55 &&
            this.startServerBotRagdoll(b, 0, 0, false)
          ) {
            continue;
          }
          b.state = 'DEAD';
          setSubtreeVisible(b.rig.group, false);
          b.meshVisible = false;
        }
      }
    }
    // Física dos ragdolls dos bots online (bots.update não roda no LAN).
    this.ragdollPhys.step(dt);
  }

  /**
   * O jogador disparou: inimigos com linha de visão tentam se desviar com strafe
   * rápido ou slide lateral, como um oponente humano faria ao ver o clarão.
   */
  public reactToPlayerShot(origin: THREE.Vector3, target: THREE.Vector3): void {
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.isTeammate || b.carriedByPlayer) continue;
      // Bots online são autoritativos no servidor (lá eles já reagem ao tiro).
      if (b.netSynced) continue;
      if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE') continue;
      if (b.position.distanceToSquared(origin) > 55 * 55) continue;
      if (Math.random() > 0.45) continue;
      const side = Math.random() < 0.5 ? 1 : -1;
      const aimAng = Math.atan2(target.x - b.position.x, target.z - b.position.z);
      const strafeAng = aimAng + side * (Math.PI * 0.5);
      b.lastHeardThreatPos = origin.clone();
      b.lastHeardTimer = Math.max(b.lastHeardTimer, 3.5);
      if (
        b.isGrounded &&
        !b.isSliding &&
        b.slideCooldown <= 0 &&
        !b.inVehicleId &&
        Math.random() < 0.3
      ) {
        b.isSliding = true;
        b.slideTimer = 0.5;
        b.slideCooldown = 2.6 + Math.random() * 2.0;
        b.slideDirX = Math.sin(strafeAng);
        b.slideDirZ = Math.cos(strafeAng);
      } else {
        b.targetPos.set(
          b.position.x + Math.sin(strafeAng) * 5.5,
          b.position.y,
          b.position.z + Math.cos(strafeAng) * 5.5
        );
      }
    }
  }

  public notifyGunshot(origin: THREE.Vector3, shooterId: string, suppressed: boolean): void {
    const hearingRadius = suppressed ? 38 : 135;
    const rSq = hearingRadius * hearingRadius;
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE' || b.id === shooterId) continue;
      if (b.position.distanceToSquared(origin) <= rSq) {
        b.lastHeardThreatPos = origin.clone();
        b.lastHeardTimer = 7.0;
      }
    }
  }

  public getAliveCount(): number {
    let c = 0;
    for (let i = 0; i < this.bots.length; i++) {
      if (this.bots[i].state !== 'DEAD' && this.bots[i].state !== 'DYING') c++;
    }
    return c;
  }

  public getVisibleBotCount(): number {
    let c = 0;
    for (let i = 0; i < this.bots.length; i++) {
      if (this.bots[i].meshVisible) c++;
    }
    return c;
  }

  // Cache curto das listas de aliados: eram filtradas sobre os 150 bots a cada chamada
  // (várias vezes por frame). Os objetos são os mesmos (estado lido ao vivo); só a
  // composição da lista pode atrasar até 120 ms, imperceptível.
  private teammatesCache: BotAgent[] = [];
  private fallenAlliesCache: BotAgent[] = [];
  private rosterCacheAt = -1e9;

  private refreshRosterCache(): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.rosterCacheAt < 120) return;
    this.rosterCacheAt = now;
    const mates = this.teammatesCache;
    const fallen = this.fallenAlliesCache;
    mates.length = 0;
    fallen.length = 0;
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.isTeammate) mates.push(b);
      if (b.wasTeammate && !b.isTeammate && (b.state === 'DEAD' || b.state === 'DYING')) {
        fallen.push(b);
      }
    }
  }

  public getTeammates(): BotAgent[] {
    this.refreshRosterCache();
    return this.teammatesCache;
  }

  /** Aliados que viraram hostis (fogo amigo) e morreram: podem ser reimplantados pela loja. */
  public getFallenAllies(): BotAgent[] {
    this.refreshRosterCache();
    return this.fallenAlliesCache;
  }

  public getTeammate(): BotAgent | null {
    let first: BotAgent | null = null;
    let firstAlive: BotAgent | null = null;
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (!b.isTeammate) continue;
      if (b.state === 'DOWNED') return b;
      if (!first) first = b;
      if (!firstAlive && b.state !== 'DEAD' && b.state !== 'DYING') firstAlive = b;
    }
    return firstAlive || first;
  }

  private hasActiveSquadmate(
    teamId: number,
    excludeBotId: string,
    playerAlive: boolean,
    playerDowned: boolean
  ): boolean {
    if (teamId === 0 && playerAlive && !playerDowned) {
      return true;
    }
    for (let i = 0; i < this.bots.length; i++) {
      const other = this.bots[i];
      if (
        other.id !== excludeBotId &&
        other.teamId === teamId &&
        other.state !== 'DEAD' &&
        other.state !== 'DYING' &&
        other.state !== 'DOWNED'
      ) {
        return true;
      }
    }
    return false;
  }

  /** Pisada Sísmica: arremessa o bot ~20 m para cima. A queda credita a kill a quem usou. */
  public launchBotFromQuake(
    bot: BotAgent,
    attackerId: string,
    attackerName: string,
    attackerIsPlayer: boolean
  ): void {
    if (bot.state === 'DEAD' || bot.state === 'DYING' || bot.inVehicleId) return;
    bot.isSliding = false;
    bot.isGrappling = false;
    bot.wantsGrappleEscape = false;
    bot.isGrounded = false;
    bot.velY = QUAKE_LAUNCH_VEL;
    bot.quakeLaunchedBy = { id: attackerId, name: attackerName, isPlayer: attackerIsPlayer };
  }

  /** Dano de queda após o arremesso da Pisada Sísmica; a kill vai para quem arremessou. */
  private resolveQuakeFall(b: BotAgent, impactSpeed: number): void {
    const attacker = b.quakeLaunchedBy;
    if (!attacker) return;
    b.quakeLaunchedBy = null;
    if (impactSpeed <= QUAKE_FALL_MIN_VEL) return;
    const dmg = Math.min(QUAKE_FALL_MAX, (impactSpeed - QUAKE_FALL_MIN_VEL) * QUAKE_FALL_SCALE);
    if (dmg <= 0) return;
    const onKill = this.curOnKill;
    if (!onKill) return;
    this.damageBot(b, dmg, attacker.id, attacker.name, attacker.isPlayer, 'Queda', false, onKill);
  }

  public damageBot(
    bot: BotAgent,
    rawDamage: number,
    attackerId: string,
    attackerName: string,
    attackerIsPlayer: boolean,
    weaponName: string,
    headshot: boolean,
    onKill: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void,
    impact?: BotImpact
  ): { killed: boolean } {
    if (bot.state === 'DEAD' || bot.state === 'DYING') return { killed: false };

    const friendlyFire = attackerIsPlayer && rawDamage > 0 && bot.isTeammate;

    if (bot.state === 'DOWNED') {
      // Aliado nocauteado não pode ser morto por fogo amigo do jogador.
      if (friendlyFire) return { killed: false };
      bot.hp -= rawDamage * 0.55;
      if (bot.hp <= 0) {
        this.killBot(bot, attackerId, attackerName, attackerIsPlayer, weaponName, headshot, onKill, impact);
        return { killed: true };
      }
      return { killed: false };
    }

    let rem = rawDamage;
    if (bot.armor > 0) {
      const absorbed = Math.min(bot.armor, rem * 0.65);
      bot.armor -= absorbed;
      rem -= absorbed;
    }

    // Aliado do jogador nunca morre direto por tiro do jogador: cai nocauteado e
    // rasteja até o esquadrão para ser reanimado.
    if (friendlyFire && bot.hp - rem <= 0) {
      this.knockDownBot(bot);
      return { killed: false };
    }

    // Fogo amigo: só derruba o aliado nocauteado (não vira inimigo nem morre).
    bot.hp -= rem;

    if (bot.hp > 0 && attackerId) {
      bot.targetEnemyId = attackerId;
      bot.reengageTimer = Math.max(bot.reengageTimer, 28);
      // Perto de morrer (< 46 HP): ativa fuga imediata com o Gancho Tático para se afastar, curar e voltar!
      if (bot.hp < 46 && bot.bandages > 0 && !bot.isGrappling && !bot.inVehicleId && !this.tdmArena) {
        if (bot.grappleCooldown <= 0) {
          bot.wantsGrappleEscape = true;
        } else {
          bot.state = 'SEEK_COVER';
          bot.stateTimer = 2.4;
        }
      } else {
        // Ao tomar tiro, bot executa slide tático evasivo lateral quando disponível
        if (bot.isGrounded && !bot.isSliding && !bot.isGrappling && bot.slideCooldown <= 0 && !bot.inVehicleId) {
          const side = Math.random() < 0.5 ? 1 : -1;
          const slideAng = bot.yaw + side * (Math.PI * 0.42);
          bot.isSliding = true;
          bot.slideTimer = 0.56;
          bot.slideCooldown = 3.2 + Math.random() * 2.2;
          bot.slideDirX = Math.sin(slideAng);
          bot.slideDirZ = Math.cos(slideAng);
          if (bot.meshVisible) {
            this.particles.spawnDustBurst(bot.position, 4);
          }
        }
        if (bot.state !== 'ENGAGE' && bot.state !== 'GRAPPLE_ESCAPE') {
          bot.state = 'ENGAGE';
        }
      }
    }

    if (bot.hp <= 0) {
      // Em Duos/Squad, qualquer combatente com aliado ativo de pé fica NOCAUTEADO (DOWNED) para poder ser reanimado em 5s
      if (
        this.currentMode !== 'solo' &&
        this.hasActiveSquadmate(bot.teamId, bot.id, this.playerAliveFlag, this.playerDownedFlag)
      ) {
        if (bot.inVehicleId && this.lastVehicles) {
          const veh = this.findVehicleById(bot.inVehicleId);
          if (veh) {
            if (veh.driverId === bot.id) veh.driverId = null;
            if (veh.passengerId === bot.id) veh.passengerId = null;
          }
          bot.inVehicleId = null;
        }
        this.knockDownBot(bot);
        return { killed: false };
      }
      this.killBot(bot, attackerId, attackerName, attackerIsPlayer, weaponName, headshot, onKill, impact);
      return { killed: true };
    }
    return { killed: false };
  }

  /**
   * Coloca o bot no estado NOCAUTEADO (vida 85, sangramento de 45 s), fora de qualquer
   * veículo. Usado no Duos/Squad e quando o jogador acerta um aliado.
   */
  private knockDownBot(bot: BotAgent): void {
    if (bot.inVehicleId && this.lastVehicles) {
      const veh = this.findVehicleById(bot.inVehicleId);
      if (veh) {
        if (veh.driverId === bot.id) veh.driverId = null;
        if (veh.passengerId === bot.id) veh.passengerId = null;
        if (veh.passenger2Id === bot.id) veh.passenger2Id = null;
        if (veh.passenger3Id === bot.id) veh.passenger3Id = null;
      }
      bot.inVehicleId = null;
    }
    bot.state = 'DOWNED';
    bot.hp = 85;
    bot.bleedoutTimer = 45;
    bot.isSliding = false;
    bot.slideTimer = 0;
    bot.currentSpeed = 0;
    bot.velocity.set(0, 0, 0);
    bot.reviveTimer = 0;
    bot.reviveTargetId = null;
    bot.targetEnemyId = null;
    bot.crawlStuckTimer = 0;
    bot.crawlDetourTimer = 0;
    bot.crawlDetourSign = 1;
  }

  /**
   * Rastejo do nocauteado: segue o aliado de pé mais próximo do mesmo time.
   * O aliado do jogador prefere o próprio jogador. Retorna true se andou no frame.
   */
  private crawlTowardAlly(
    bot: BotAgent,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    playerDowned: boolean,
    dt: number
  ): boolean {
    let tx = 0;
    let tz = 0;
    let bestD2 = Infinity;
    if (bot.isTeammate && playerAlive && !playerDowned) {
      tx = playerPos.x;
      tz = playerPos.z;
      bestD2 = (tx - bot.position.x) ** 2 + (tz - bot.position.z) ** 2;
    }
    for (let k = 0; k < this.bots.length; k++) {
      const o = this.bots[k];
      if (o === bot || o.teamId !== bot.teamId) continue;
      if (o.state === 'DEAD' || o.state === 'DYING' || o.state === 'DOWNED') continue;
      if (o.state === 'PLANE' || o.state === 'PARACHUTE') continue;
      if (o.carriedByPlayer) continue;
      const dx = o.position.x - bot.position.x;
      const dz = o.position.z - bot.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        tx = o.position.x;
        tz = o.position.z;
      }
    }
    // Sem aliado de pé no chão: fica parado (só sangra). Fora isso rasteja sempre,
    // mesmo que o aliado esteja longe.
    if (!Number.isFinite(bestD2) || bestD2 > 900 * 900) return false;
    const dx = tx - bot.position.x;
    const dz = tz - bot.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.001) return false;
    // Sempre olha para o aliado; só anda se ainda estiver longe dele.
    if (d <= DOWNED_CRAWL_STOP) {
      bot.yaw = Math.atan2(dx, dz);
      bot.crawlStuckTimer = 0;
      bot.crawlDetourTimer = 0;
      return false;
    }
    let ang = Math.atan2(dx, dz);
    // Preso em parede/canto: desvia de lado por um instante para contornar.
    if (bot.crawlDetourTimer && bot.crawlDetourTimer > 0) {
      bot.crawlDetourTimer -= dt;
      ang += (bot.crawlDetourSign ?? 1) * 1.15;
      if (bot.crawlDetourTimer <= 0) bot.crawlDetourTimer = 0;
    }
    const step = Math.min(DOWNED_CRAWL_SPEED * dt, d - DOWNED_CRAWL_STOP);
    if (step <= 0) return false;
    const prevX = bot.position.x;
    const prevZ = bot.position.z;
    bot.position.x += Math.sin(ang) * step;
    bot.position.z += Math.cos(ang) * step;
    bot.yaw = ang;
    bot.walkPhase += step * 3.2;
    this.world.resolveCircleCollisions(bot.position, 0.42, 1.1, 0.5);
    const moved = Math.hypot(bot.position.x - prevX, bot.position.z - prevZ);
    if (moved < step * 0.4) {
      bot.crawlStuckTimer = (bot.crawlStuckTimer ?? 0) + dt;
      if (bot.crawlStuckTimer > 0.35) {
        bot.crawlStuckTimer = 0;
        bot.crawlDetourSign = -(bot.crawlDetourSign ?? 1);
        bot.crawlDetourTimer = 1.0;
      }
    } else {
      bot.crawlStuckTimer = Math.max(0, (bot.crawlStuckTimer ?? 0) - dt * 2);
    }
    bot.currentSpeed = moved > 0.0005 ? DOWNED_CRAWL_SPEED : 0;
    return moved > 0.0005;
  }

  /** Manda um aliado buscar e pegar um item específico do chão (loot marcado pelo jogador). */
  public orderLootPickup(botId: string, itemId: string): boolean {
    const b = this.bots.find((x) => x.id === botId);
    if (!b || !b.isTeammate) return false;
    if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'DOWNED' || b.state === 'PLANE') return false;
    if (b.carriedByPlayer) return false;
    b.orderedLootId = itemId;
    b.lootContainerId = null;
    if (b.state !== 'ENGAGE') {
      b.state = 'PATROL';
      b.stateTimer = 8;
    }
    return true;
  }

  /** Acumula o dano de fogo amigo recebido do jogador e ativa a retaliação conforme a intensidade. */
  private trackPlayerFriendlyFire(bot: BotAgent, damage: number): void {
    if (bot.state === 'DEAD' || bot.state === 'DYING' || bot.state === 'PLANE') return;
    const now = performance.now();
    if (bot.betrayalAt === undefined || now - bot.betrayalAt > 6000) {
      bot.betrayalDamage = 0;
    }
    bot.betrayalDamage = (bot.betrayalDamage ?? 0) + damage;
    bot.betrayalAt = now;
    // Um tiro forte já basta; tiros fracos somam até o limite e também disparam a retaliação.
    if (damage >= 14 || (bot.betrayalDamage ?? 0) >= 25) {
      this.turnTeammateHostile(bot);
    }
  }

  /** Transforma o aliado traído em inimigo do jogador: para de seguir e passa a atirar de volta. */
  private turnTeammateHostile(bot: BotAgent): void {
    if (!bot.isTeammate || bot.state === 'DEAD' || bot.state === 'DYING') return;
    if (bot.originalTeamId === undefined) bot.originalTeamId = bot.teamId;
    bot.wasTeammate = true;
    bot.isTeammate = false;
    bot.hostileToPlayer = true;
    bot.teamId = 20000 + (this.bots.indexOf(bot) + 1);
    bot.betrayalDamage = 0;
    bot.orderedLootId = null;
    bot.reviveTargetId = null;
    bot.reviveTimer = 0;
    bot.targetEnemyId = 'player';
    bot.reengageTimer = 60;
    bot.visEnemyAt = undefined;
    bot.visEnemy = null;
    bot.visEnemyBot = null;
    if (bot.state !== 'DOWNED') {
      bot.state = 'ENGAGE';
      bot.reactionTimer = 0.25;
    }
    if (bot.inVehicleId && this.lastVehicles) {
      const veh = this.findVehicleById(bot.inVehicleId);
      if (veh) {
        if (veh.driverId === bot.id) veh.driverId = null;
        if (veh.passengerId === bot.id) veh.passengerId = null;
        if (veh.passenger2Id === bot.id) veh.passenger2Id = null;
        if (veh.passenger3Id === bot.id) veh.passenger3Id = null;
      }
      bot.inVehicleId = null;
    }
    this.onAllyBetrayed?.(bot.name);
  }

  /** Pega e aplica o item que foi marcado pelo jogador para o aliado. */
  private botPickupOrderedLoot(b: BotAgent, it: LootItem): void {
    if (it.pickedUp) return;
    if (it.kind === 'cash') {
      b.cash = (b.cash ?? 0) + (it.amount || 0);
      if (b.meshVisible) {
        const dist = Math.hypot(it.position.x - this.lastPlayerPosX, it.position.z - this.lastPlayerPosZ);
        this.audio.playCashPickup(it.position, dist);
      }
      this.loot.consumeItem(it);
      return;
    }
    if (it.kind === 'weapon' && it.weapon) {
      this.equipBotWeapon(b, it.weapon.defId, RARITY_DAMAGE_MULT[it.rarity] ?? 1);
      this.loot.consumeItem(it);
      return;
    }
    if (it.kind === 'consumable') {
      const amt = Math.max(1, it.amount || 1);
      if (it.consumableType === 'armor_plate') b.armor = Math.min(150, b.armor + 50 * amt);
      else if (it.consumableType === 'extra_armor_vest') b.armor = Math.min(150, b.armor + 100 * amt);
      else if (it.consumableType === 'bandage' || it.consumableType === 'medkit') b.bandages += amt;
      this.loot.consumeItem(it);
      return;
    }
    if (it.kind === 'ammo') {
      if (b.hasWeapon && WEAPONS[b.weaponId]) b.ammoInMag = WEAPONS[b.weaponId].magSize;
      this.loot.consumeItem(it);
      return;
    }
    if (it.kind === 'grenade') {
      b.smokeCharges = Math.min(4, b.smokeCharges + Math.max(1, it.amount || 1));
      this.loot.consumeItem(it);
      return;
    }
    this.loot.consumeItem(it);
  }

  public forceKillBot(
    bot: BotAgent,
    killerId: string,
    killerName: string,
    killerIsPlayer: boolean,
    weaponName: string,
    headshot: boolean,
    onKill: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void,
    impact?: BotImpact
  ): void {
    if (bot.state === 'DEAD' || bot.state === 'DYING') return;
    if (bot.inVehicleId && this.lastVehicles) {
      const veh = this.findVehicleById(bot.inVehicleId);
      if (veh) {
        if (veh.driverId === bot.id) veh.driverId = null;
        if (veh.passengerId === bot.id) veh.passengerId = null;
        if (veh.passenger2Id === bot.id) veh.passenger2Id = null;
        if (veh.passenger3Id === bot.id) veh.passenger3Id = null;
      }
      bot.inVehicleId = null;
    }
    this.killBot(bot, killerId, killerName, killerIsPlayer, weaponName, headshot, onKill, impact);
  }

  private killBot(
    bot: BotAgent,
    killerId: string,
    killerName: string,
    killerIsPlayer: boolean,
    weaponName: string,
    headshot: boolean,
    onKill: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void,
    impact?: BotImpact
  ): void {
    bot.hp = 0;
    bot.currentSpeed = 0;
    bot.isGrappling = false;
    bot.wantsGrappleEscape = false;
    if (bot.inVehicleId && this.lastVehicles) {
      const veh = this.findVehicleById(bot.inVehicleId);
      if (veh) {
        if (veh.driverId === bot.id) veh.driverId = null;
        if (veh.passengerId === bot.id) veh.passengerId = null;
      }
      bot.inVehicleId = null;
    }
    // Ragdoll articulado: impulso real do golpe (tiro, 12, sniper, atropelamento).
    // Antes só iniciava com o LOD ligado: um inimigo sob a mira mas além do alcance de
    // visibilidade morria "em pé", sem corpo caindo. Agora todo abate dentro do alcance
    // de leitura do combate gera corpo físico, e o corpo é forçado a aparecer.
    const ragdollDistSq =
      (bot.position.x - this.lastPlayerPosX) ** 2 + (bot.position.z - this.lastPlayerPosZ) ** 2;
    const ragdollRange = this.veryLow ? 95 : this.weakMobile ? 110 : this.mobileLod ? 130 : 210;
    if (bot.meshVisible || ragdollDistSq <= ragdollRange * ragdollRange) {
      bot.state = 'DYING';
      bot.deathTimer = 10.0;
      bot.rig.parachute.visible = false;
      // Corpo visível de verdade: o LOD pode tê-lo podado (setSubtreeVisible no limbo)
      bot.meshVisible = true;
      bot.detailVisible = true;
      bot.rig.group.visible = true;
      setSubtreeVisible(bot.rig.group, true);
      for (let dm = 0; dm < bot.detailMeshes.length; dm++) bot.detailMeshes[dm].visible = true;

      const kind: BotImpactKind = impact?.kind ?? 'bullet';
      const power = THREE.MathUtils.clamp(impact?.power ?? 1, 0.25, 3);
      // Direção para onde o corpo voa: a do tiro/veículo; sem impacto conhecido,
      // cai para trás em relação a quem estava olhando (comportamento antigo).
      let dirX = impact?.dirX ?? 0;
      let dirZ = impact?.dirZ ?? 0;
      if (Math.hypot(dirX, dirZ) < 0.05) {
        const fallSign = Math.random() < 0.65 ? -1 : 1;
        dirX = -Math.sin(bot.yaw) * fallSign;
        dirZ = -Math.cos(bot.yaw) * fallSign;
      }
      const dirLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dirLen;
      dirZ /= dirLen;

      const isShotgun = kind === 'shotgun';
      const isSniperHead = kind === 'sniperHead';
      const isVehicle = kind === 'vehicle';
      const isExplosion = kind === 'explosion';

      // 12 gauge arremessa o corpo inteiro para trás; sniper na cabeça projeta a
      // cabeça no sentido contrário ao atirador (corpo segue o projétil).
      const pushSpeed = (isVehicle ? 7.4 : isExplosion ? 11.5 : isShotgun ? 5.4 : isSniperHead ? 4.6 : headshot ? 2.8 : 2.0) * power;
      const liftSpeed = isVehicle ? 4.8 : isExplosion ? 7.8 : isShotgun ? 2.9 : isSniperHead ? 2.3 : headshot ? 1.8 : 1.25;
      const pitchSpin = isExplosion ? 8.0 : isVehicle ? 6.4 : isSniperHead ? 6.6 : isShotgun ? 5.0 : headshot ? 4.3 : 3.5;

      bot.deathFallDir = dirX * Math.sin(bot.yaw) + dirZ * Math.cos(bot.yaw) >= 0 ? 1 : -1;

      // Abate perto do jogador: o corpo cai com física real (cannon-es).
      // Longe, ou sem vaga no orçamento de corpos, segue a animação numérica antiga.
      bot.rig.group.position.copy(bot.position);
      bot.rig.group.updateMatrixWorld(true);
      const physicsRagdoll =
        !this.veryLow &&
        ragdollDistSq <= 40 * 40 &&
        this.ragdollPhys.start(bot.id, bot.rig, {
          vx: dirX * pushSpeed,
          vy: liftSpeed,
          vz: dirZ * pushSpeed,
          groundY: groundHeightAt(bot.position.x, bot.position.z),
        });

      if (physicsRagdoll) {
        bot.physRagdoll = true;
      } else {
      bot.ragdoll = {
        velY: liftSpeed,
        velX: dirX * pushSpeed,
        velZ: dirZ * pushSpeed,
        fallPitch: 0,
        fallPitchVel: pitchSpin * (0.85 + Math.random() * 0.3),
        fallRoll: 0,
        fallRollVel: (Math.random() - 0.5) * (isExplosion ? 8.5 : isVehicle ? 7.5 : 4.6),
        spinYaw: 0,
        spinYawVel: (Math.random() - 0.5) * (isExplosion ? 9.0 : isVehicle ? 8.5 : 5.2),
        headPitch: isSniperHead ? -1.15 : headshot ? -0.9 : 0.5,
        headYaw: (Math.random() - 0.5) * 0.9,
        headPitchVel: (isSniperHead ? -7.5 : isShotgun ? -5.2 : -3.6) * (0.7 + Math.random() * 0.6),
        headYawVel: (Math.random() - 0.5) * 6.5,
        lArmX: -0.9 - Math.random() * 1.1,
        lArmZ: 0.45 + Math.random() * 0.65,
        lArmXVel: -5.5 - Math.random() * 5.5,
        lArmZVel: 2.5 + Math.random() * 4.5,
        rArmX: -0.7 - Math.random() * 1.2,
        rArmZ: -0.45 - Math.random() * 0.65,
        rArmXVel: -4.5 - Math.random() * 6.5,
        rArmZVel: -2.5 - Math.random() * 4.5,
        lLegX: 0.25 + Math.random() * 0.45,
        lLegZ: 0.12 + Math.random() * 0.22,
        lLegXVel: 4.5 + Math.random() * 5,
        lLegZVel: (Math.random() - 0.5) * 5,
        rLegX: -0.25 - Math.random() * 0.45,
        rLegZ: -0.12 - Math.random() * 0.22,
        rLegXVel: -4.5 - Math.random() * 5,
        rLegZVel: (Math.random() - 0.5) * 5,
        grounded: false,
        bounced: false,
        wepDropY: 0,
      };
      }
    } else {
      bot.state = 'DEAD';
      setSubtreeVisible(bot.rig.group, false);
      bot.meshVisible = false;
    }

    if (!killerIsPlayer) {
      const killerBot = this.bots.find((b) => b.id === killerId);
      if (killerBot) {
        killerBot.kills++;
        // Aliado também recebe dinheiro por abate: é o que ele usa para comprar
        // o retorno do jogador eliminado (mesma recompensa do jogador).
        if (killerBot.isTeammate && !this.tdmArena) {
          killerBot.cash = (killerBot.cash ?? 0) + (headshot ? KILL_CASH.headshot : KILL_CASH.normal);
        }
      }
    }

    // Caixa de morte no piso real (andar do prédio), não no terreno lá embaixo
    // e não flutuando no ar quando o bot morre em movimento.
    const floorY = this.supportYFor(bot, bot.position.y + 0.4);
    const dropPos = new THREE.Vector3(
      bot.position.x,
      Math.max(groundHeightAt(bot.position.x, bot.position.z), floorY),
      bot.position.z
    );
    const bodyDist = Math.hypot(
      bot.position.x - this.lastPlayerPosX,
      bot.position.z - this.lastPlayerPosZ
    );
    if (bodyDist < 48) {
      this.audio.playBodyFall(bot.position, bodyDist, (bot.cash ?? 0) > 1200);
    }
    // TDM: ninguém gera caixa de morte / loot ao morrer (respawn é imediato).
    if (!this.tdmArena && bot.hasWeapon && bot.weaponId && WEAPONS[bot.weaponId]) {
      const wDef = WEAPONS[bot.weaponId];
      const botAtts: AttachmentType[] = [];
      if (wDef.category === 'sniper') {
        botAtts.push(Math.random() < 0.5 ? 'optic_8x' : 'optic_6x');
      } else if (wDef.category === 'assault' || wDef.category === 'lmg') {
        if (Math.random() < 0.65) {
          const pool: AttachmentType[] = ['optic_reddot', 'optic_2x', 'optic_3x', 'optic_4x'];
          botAtts.push(pool[Math.floor(Math.random() * pool.length)]);
        }
      } else if (Math.random() < 0.45) {
        botAtts.push(Math.random() < 0.65 ? 'optic_reddot' : 'optic_2x');
      }
      // Dinheiro dropado COMPLETO (tudo que o bot saqueou em baús durante a partida)
      const dropCash = Math.max(100, Math.round((bot.cash ?? 0) / 50) * 50);
      const cashRarity = dropCash >= 1100 ? 'legendary' : dropCash >= 650 ? 'epic' : 'rare';

      this.loot.spawnContainer('deathbox', 'rare', dropPos, [
        {
          kind: 'weapon',
          name: wDef.name,
          rarity: 'rare',
          weapon: {
            uid: `drop_${bot.id}`,
            defId: wDef.id,
            rarity: 'rare',
            ammoInMag: wDef.magSize,
            attachments: botAtts,
          },
        },
        { kind: 'cash', name: `R$ ${dropCash}`, rarity: cashRarity, amount: dropCash },
        { kind: 'ammo', name: 'Munição', rarity: 'common', ammoType: wDef.ammoType, amount: 35 },
        { kind: 'consumable', name: 'Placa de Colete', rarity: 'rare', consumableType: 'armor_plate', amount: 1 },
      ]);
    } else if (!this.tdmArena) {
      const dropCash = Math.round((250 + Math.random() * 1250) / 50) * 50;
      const cashRarity = dropCash >= 1100 ? 'legendary' : dropCash >= 650 ? 'epic' : 'rare';
      this.loot.spawnContainer('deathbox', 'common', dropPos, [
        { kind: 'cash', name: `R$ ${dropCash}`, rarity: cashRarity, amount: dropCash },
        { kind: 'consumable', name: 'Bandagem', rarity: 'common', consumableType: 'bandage', amount: 2 },
      ]);
    }

    onKill(killerId, killerName, killerIsPlayer, bot.name, weaponName, headshot);
  }

  private playerIsSlidingFlag = false;
  private playerIsAirborneFlag = false;
  private playerHorizSpeedFlag = 0;
  private playerDodgeInertia = 0;

  /** Escolhe 1 socorrista para um aliado nocauteado, sem alocar closures por frame. */
  private assignRescuer(teamId: number, targetId: string, targetPos: THREE.Vector3): void {
    if (this.claimedTargets.has(targetId)) return;
    let bestId: string | null = null;
    let bestScore = Infinity;
    for (let k = 0; k < this.bots.length; k++) {
      const cand = this.bots[k];
      if (
        cand.teamId !== teamId ||
        cand.state === 'DEAD' ||
        cand.state === 'DYING' ||
        cand.state === 'DOWNED' ||
        cand.state === 'PLANE' ||
        cand.state === 'PARACHUTE' ||
        this.rescuerForBot.has(cand.id)
      ) {
        continue;
      }
      let dSq = cand.position.distanceToSquared(targetPos);
      if (cand.reviveTargetId === targetId) dSq *= 0.25;
      if (dSq < bestScore && dSq < 220 * 220) {
        bestScore = dSq;
        bestId = cand.id;
      }
    }
    if (bestId) {
      this.claimedTargets.add(targetId);
      this.rescuerForBot.set(bestId, targetId);
    }
  }

  /** Busca veículo por id sem criar closure `.find` no loop de bots. */
  private findVehicleById(id: string, requireOperational = false) {
    const list = this.lastVehicles?.vehicles;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.id === id && (!requireOperational || !v.destroyed)) return v;
    }
    return null;
  }

  /** Veículo de fuga disponível (mesmas condições do antigo `.find`). */
  private findEscapeVehicleById(id: string) {
    const list = this.lastVehicles?.vehicles;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (
        v.id === id &&
        !v.destroyed &&
        !v.driverId &&
        !v.passengerId &&
        v.hp >= v.maxHp * 0.28
      ) {
        return v;
      }
    }
    return null;
  }

  private findDownedBotById(id: string): BotAgent | null {
    for (let i = 0; i < this.bots.length; i++) {
      const x = this.bots[i];
      if (x.id === id && x.state === 'DOWNED') return x;
    }
    return null;
  }

  /** Item no chão que o bot pode pegar agora (mesmas condições do antigo `.find`). */
  private findGrabbableItem(b: BotAgent, nowMs: number) {
    const items = this.loot.items;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (
        !it.pickedUp &&
        !(it.dropProtectedUntilMs && nowMs < it.dropProtectedUntilMs) &&
        (!b.hasWeapon ? it.kind === 'weapon' : it.kind !== 'weapon') &&
        it.position.distanceToSquared(b.position) < 2.9 * 2.9
      ) {
        return it;
      }
    }
    return null;
  }

  private updateViewFrustum(camera?: THREE.PerspectiveCamera): void {
    if (!camera) {
      this.hasViewFrustum = false;
      return;
    }
    this.frustumMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.viewFrustum.setFromProjectionMatrix(this.frustumMatrix);
    this.hasViewFrustum = true;
  }

  public update(params: {
    camera?: THREE.PerspectiveCamera;
    delta: number;
    elapsed: number;
    difficulty: BotDifficulty;
    playerPos: THREE.Vector3;
    playerTeamId: number;
    playerAlive: boolean;
    playerJumped: boolean;
    /** "Cair junto com o amigo": aliados saltam no mesmo instante e pousam do lado */
    squadJumpLinked?: boolean;
    planePos: THREE.Vector3;
    planeActive: boolean;
    /** Direção do voo: usada para posicionar o time na porta traseira do C-130 */
    planeYaw?: number;
    zone: ZoneSystem;
    creatures?: CreatureSystem;
    vehicles?: VehicleSystem;
    playerInVehicle?: boolean;
    playerVehicleId?: string | null;
    playerVehicleSpeed?: number;
    playerIsSliding?: boolean;
    playerIsAirborne?: boolean;
    playerHorizSpeed?: number;
    playerDowned?: boolean;
    playerHealth?: number;
    pingPos?: { x: number; z: number } | null;
    onRevivePlayer?: () => void;
    onBeingRevived?: (info: { reviverName: string; progress: number; remainingSec: number } | null) => void;
    onBotThrowSmoke?: (origin: THREE.Vector3, target: THREE.Vector3) => void;
    onPlayerHit: (damage: number, attackerPos: THREE.Vector3, attackerName: string, weaponName: string) => void;
    onKill: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void;
    onFireDot?: (x: number, z: number) => void;
    /** Explosão de lançador usado por um bot (dano em área). */
    onBotExplosion?: (center: THREE.Vector3, radius: number, maxDmg: number, killerName: string, weaponName: string) => void;
  }): void {
    this.updateViewFrustum(params.camera);
    const {
      delta,
      difficulty,
      playerPos,
      playerTeamId,
      playerAlive,
      playerJumped,
      squadJumpLinked = true,
      planePos,
      planeActive,
      planeYaw = 0,
      zone,
      playerInVehicle = false,
      playerVehicleId = null,
      playerVehicleSpeed = 0,
      playerIsSliding = false,
      playerIsAirborne = false,
      playerHorizSpeed = 0,
      playerDowned = false,
      playerHealth = 100,
      pingPos = null,
    } = params;
    this.lodTick = (this.lodTick + 1) % 10;
    this.simFrame++;
    this.curOnKill = params.onKill;
    this.aiBudgetSpent = 0;
    this.ragdollPhys.step(delta);
    // Mantém o hitbox do corpo morto (ragdoll físico) sincronizado com a física:
    // sem isto a colisão de tiro fica na posição da morte enquanto o corpo é arremessado.
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.physRagdoll) {
        this.ragdollPhys.getPosition(b.id, b.position);
      }
    }
    this.lastVehicles = params.vehicles;
    this.playerAliveFlag = playerAlive;
    this.playerDownedFlag = playerDowned;
    this.playerIsSlidingFlag = playerIsSliding;
    this.playerIsAirborneFlag = playerIsAirborne;
    this.playerHorizSpeedFlag = playerHorizSpeed;
    // Inércia de mira dos bots: quando o jogador desliza ou pula, a mira do bot perde o tracking
    // instantaneamente e leva ~0.55s após a aterrissagem/fim do slide para recuperar o foco
    if (playerIsSliding || playerIsAirborne) {
      this.playerDodgeInertia = 1.0;
    } else {
      this.playerDodgeInertia = Math.max(0, this.playerDodgeInertia - delta * 1.85);
    }
    this.botVehicleInputs.clear();
    // Reseta pool visual de ganchos dos bots no início do frame
    for (let g = 0; g < this.botGrapplePool.length; g++) {
      this.botGrapplePool[g].cable.visible = false;
      this.botGrapplePool[g].claw.visible = false;
    }
    this.botGrapplePoolUsed = 0;

    // Coordena 1 socorrista por aliado nocauteado na equipe para reanimação de 5s sem empilhar todo o squad.
    // Buffers reutilizados: nenhum Map/Set/closure novo a cada frame.
    this.rescuerForBot.clear();
    this.claimedTargets.clear();

    if (this.currentMode !== 'solo') {
      if (playerAlive && playerDowned) {
        this.assignRescuer(playerTeamId, 'player', playerPos);
      }
      for (let k = 0; k < this.bots.length; k++) {
        const downBot = this.bots[k];
        if (downBot.state === 'DOWNED') {
          this.assignRescuer(downBot.teamId, downBot.id, downBot.position);
        }
      }
    }

    let beingRevivedInfo: { reviverName: string; progress: number; remainingSec: number } | null = null;

    let activeBotDrivers = 0;
    for (let k = 0; k < this.bots.length; k++) {
      if (this.bots[k].inVehicleId && this.bots[k].state !== 'DEAD' && this.bots[k].state !== 'DYING') {
        activeBotDrivers++;
      }
    }

    const diffProfile =
      difficulty === 'easy'
        ? BOT_DIFFICULTY_PROFILES.easy
        : difficulty === 'normal'
          ? BOT_DIFFICULTY_PROFILES.normal
          : BOT_DIFFICULTY_PROFILES.hard;

    const { accJitter, reactionDelay, sightRange, sniperSightRange, botDmgScale, moveSpeedMult, healTime, chaseHeard } = diffProfile;
    this.lastPlayerPosX = playerPos.x;
    this.lastPlayerPosZ = playerPos.z;

    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.state === 'DEAD') {
        b.isSliding = false;
        b.slideTimer = 0;
        // Morto não deve sobrar no grafo da cena (o traversal cobra por cada rig invisível).
        if (!isSubtreeParked(b.rig.group)) setSubtreeVisible(b.rig.group, false);
        continue;
      }
      // Slide é sempre curto (~0,6 s). O timer roda para TODOS os bots, mesmo os
      // adiados pelo orçamento de IA: sem isso a pose de slide podia ficar presa
      // e o bot deslizava para sempre. Guardas contra estados inválidos e NaN.
      if (
        b.state === 'DYING' ||
        b.state === 'DOWNED' ||
        b.state === 'PLANE' ||
        b.state === 'PARACHUTE' ||
        b.isSwimming ||
        b.inVehicleId ||
        b.carriedByPlayer
      ) {
        b.isSliding = false;
        b.slideTimer = 0;
      }
      if (b.isSliding) {
        if (!Number.isFinite(b.slideTimer)) b.slideTimer = 0;
        b.slideTimer = Math.max(0, b.slideTimer - delta);
        if (b.slideTimer <= 0) {
          b.isSliding = false;
          b.slideTimer = 0;
        }
      }
      // Finalização em andamento: o alvo fica congelado e é posado pelo FinishingMoveSystem.
      if (b.id === this.finishingBotId) continue;
      if (b.carriedByPlayer) {
        // No ombro do jogador: IA desligada, sem física nem alvo. A pose/posição no
        // ombro é escrita pelo GameEngine (updateCarriedAlly) — se syncBotVisual
        // rodasse aqui, ele sobrescreveria a rotação e o corpo voltaria a bugar.
        b.state = 'DOWNED';
        b.currentSpeed = 0;
        b.velocity.set(0, 0, 0);
        continue;
      }

      const distToPlayer = b.position.distanceTo(playerPos);

      // === ORÇAMENTO DE IA POR FRAME (celular) ===
      // Simular 150 operadores completos por frame custa ~20 ms de JS em celular. Acima do
      // orçamento, o bot longe do jogador (fora do alcance de render) é adiado para os
      // próximos frames e o tempo é acumulado em b.skipAccum, então timers, quedas,
      // patrulha e combate continuam na mesma velocidade — só a cadência é espaçada.
      const aiBudget = this.veryLow
        ? BotSystem.AI_BUDGET_VERY_LOW
        : this.weakMobile
          ? BotSystem.AI_BUDGET_WEAK_MOBILE
          : BotSystem.AI_BUDGET_MOBILE;
      // Cadência por distância no celular: só quem está REALMENTE perto (<= 26 m, onde o
      // jogador vê cada detalhe) roda a 60 Hz. Bots de 26-90 m rodam em frames alternados e
      // acima de 90 m entram no orçamento. Com bDelta acumulado o movimento e os timers
      // continuam idênticos — só a cadência de decisão cai, e ninguém percebe a 40 m.
      // Bot deslizando NUNCA é adiado: processar em rajadas fazia o slide virar
      // "teleporte" e o bot parecia deslizar para sempre / piscar.
      // Celular fraco: cadência mais espaçada (cada 3 frames) e orçamento menor de IA.
      const midCadenceDist = this.weakMobile ? 12 : 26;
      const midCadence = distToPlayer > midCadenceDist && (i + this.simFrame) % (this.weakMobile ? 4 : 2) === 0 && !b.isSliding;
      const overBudget =
        distToPlayer > (this.weakMobile ? 22 : 90) &&
        this.aiBudgetSpent >= aiBudget &&
        (b.skipAccum ?? 0) < (this.weakMobile ? 1.6 : 0.34) &&
        !b.isSliding;
      if (
        this.mobileLod &&
        !b.isTeammate &&
        // Corpo caindo NUNCA pode ser adiado: o ragdoll congelaria no ar ("cai duro")
        b.state !== 'DYING' &&
        // Nocauteado também nunca é adiado: ele rasteja e o aliado precisa disso.
        b.state !== 'DOWNED' &&
        (midCadence || overBudget)
      ) {
        // Mesmo sem IA neste frame, um bot longe precisa sair da cena (não só ficar invisível).
        this.parkFarBotIfHidden(b, distToPlayer);
        b.skipAccum = Math.min(this.weakMobile ? 1.5 : 0.4, (b.skipAccum ?? 0) + delta);
        continue;
      }
      // PC: bots de 85–195 m (fora do alcance visual próximo, mas ainda ativos) também
      // atualizam em frames alternados (1/3 acima de 170 m). O tempo acumulado em
      // skipAccum é aplicado no próximo tick (bDelta), então timers e movimento seguem
      // na mesma velocidade — só a cadência cai e a CPU do frame alivia.
      const desktopFarStride =
        !this.mobileLod && !b.isTeammate && b.state !== 'DYING' && b.state !== 'DOWNED' && !b.isSliding
          ? distToPlayer > 170
            ? 3
            : distToPlayer > 85
              ? 2
              : 1
          : 1;
      if (
        desktopFarStride > 1 &&
        (i + this.simFrame) % desktopFarStride !== 0 &&
        (b.skipAccum ?? 0) < 0.13
      ) {
        this.parkFarBotIfHidden(b, distToPlayer);
        b.skipAccum = Math.min(0.4, (b.skipAccum ?? 0) + delta);
        continue;
      }
      this.aiBudgetSpent++;

      // Tempo real desde a última simulação deste bot (igual a delta no PC)
      const bDelta = Math.min(0.4, delta + (b.skipAccum ?? 0));
      b.skipAccum = 0;

      // Ragdoll articulado multi-membro com gravidade, quique no chão e soltura da arma
      if (b.state === 'DYING') {
        b.deathTimer -= delta;
        const rd = b.ragdoll;
        if (b.physRagdoll) {
          // O corpo é dirigido pelo cannon-es (RagdollSystem.step). Nada a animar aqui.
        } else if (rd) {
          // O corpo cai no piso do andar onde morreu (laje/escada), não no terreno.
          const gy = Math.max(
            groundHeightAt(b.position.x, b.position.z),
            this.supportYFor(b, b.position.y + 0.4)
          );
          rd.velY -= 21.5 * delta;
          b.position.x += rd.velX * delta;
          b.position.z += rd.velZ * delta;
          b.position.y += rd.velY * delta;

          const airDrag = Math.exp(-0.9 * delta);
          rd.velX *= airDrag;
          rd.velZ *= airDrag;

          const groundY = gy + 0.18;
          if (b.position.y <= groundY) {
            b.position.y = groundY;
            if (!rd.grounded) {
              // Primeiro contato: quique curto, perda de energia e leve deslize
              rd.grounded = true;
              rd.velY = Math.max(0, Math.abs(rd.velY) * 0.26);
              rd.velX *= 0.74;
              rd.velZ *= 0.74;
              rd.spinYawVel *= 0.72;
            } else if (!rd.bounced && rd.velY < -2.4) {
              rd.velY = Math.abs(rd.velY) * 0.22;
              rd.bounced = true;
            } else {
              rd.velY = 0;
              const friction = Math.exp(-7.5 * delta);
              rd.velX *= friction;
              rd.velZ *= friction;
            }
          } else if (b.position.y > groundY + 0.05) {
            rd.grounded = false;
          }

          // === EUFORIA: cada articulação gira por inércia e quica nos limites ===
          // (sem física externa: números puros, custo de microssegundos por corpo)
          rd.fallPitch += rd.fallPitchVel * delta;
          if (rd.fallPitch < -1.5) {
            rd.fallPitch = -1.5;
            rd.fallPitchVel = -Math.abs(rd.fallPitchVel) * 0.34;
          } else if (rd.fallPitch > 1.62) {
            rd.fallPitch = 1.62;
            rd.fallPitchVel = -Math.abs(rd.fallPitchVel) * 0.34;
          }
          rd.fallPitchVel *= Math.exp((rd.grounded ? -5.2 : -0.9) * delta);

          rd.fallRoll += rd.fallRollVel * delta;
          if (rd.fallRoll < -1.35) {
            rd.fallRoll = -1.35;
            rd.fallRollVel = -Math.abs(rd.fallRollVel) * 0.3;
          } else if (rd.fallRoll > 1.35) {
            rd.fallRoll = 1.35;
            rd.fallRollVel = -Math.abs(rd.fallRollVel) * 0.3;
          }
          rd.fallRollVel *= Math.exp((rd.grounded ? -6 : -1.2) * delta);

          rd.spinYaw += rd.spinYawVel * delta;
          if (rd.spinYaw < -0.9) {
            rd.spinYaw = -0.9;
            rd.spinYawVel *= -0.22;
          } else if (rd.spinYaw > 0.9) {
            rd.spinYaw = 0.9;
            rd.spinYawVel *= -0.22;
          }
          rd.spinYawVel *= Math.exp((rd.grounded ? -7 : -1.4) * delta);

          const limbDamp = Math.exp((rd.grounded ? -5.5 : -1.8) * delta);

          rd.headPitch += rd.headPitchVel * delta;
          if (rd.headPitch < -1.25) {
            rd.headPitch = -1.25;
            rd.headPitchVel = -Math.abs(rd.headPitchVel) * 0.4;
          } else if (rd.headPitch > 0.75) {
            rd.headPitch = 0.75;
            rd.headPitchVel = -Math.abs(rd.headPitchVel) * 0.4;
          }
          rd.headPitchVel *= limbDamp;

          rd.headYaw += rd.headYawVel * delta;
          if (rd.headYaw < -1.3) {
            rd.headYaw = -1.3;
            rd.headYawVel = -Math.abs(rd.headYawVel) * 0.35;
          } else if (rd.headYaw > 1.3) {
            rd.headYaw = 1.3;
            rd.headYawVel = -Math.abs(rd.headYawVel) * 0.35;
          }
          rd.headYawVel *= limbDamp;

          rd.lArmX += rd.lArmXVel * delta;
          if (rd.lArmX < -2.5) {
            rd.lArmX = -2.5;
            rd.lArmXVel = -Math.abs(rd.lArmXVel) * 0.38;
          } else if (rd.lArmX > 1.15) {
            rd.lArmX = 1.15;
            rd.lArmXVel = -Math.abs(rd.lArmXVel) * 0.38;
          }
          rd.lArmXVel *= limbDamp;

          rd.lArmZ += rd.lArmZVel * delta;
          if (rd.lArmZ < -1.05) {
            rd.lArmZ = -1.05;
            rd.lArmZVel = -Math.abs(rd.lArmZVel) * 0.34;
          } else if (rd.lArmZ > 1.35) {
            rd.lArmZ = 1.35;
            rd.lArmZVel = -Math.abs(rd.lArmZVel) * 0.34;
          }
          rd.lArmZVel *= limbDamp;

          rd.rArmX += rd.rArmXVel * delta;
          if (rd.rArmX < -2.5) {
            rd.rArmX = -2.5;
            rd.rArmXVel = -Math.abs(rd.rArmXVel) * 0.38;
          } else if (rd.rArmX > 1.15) {
            rd.rArmX = 1.15;
            rd.rArmXVel = -Math.abs(rd.rArmXVel) * 0.38;
          }
          rd.rArmXVel *= limbDamp;

          rd.rArmZ += rd.rArmZVel * delta;
          if (rd.rArmZ < -1.35) {
            rd.rArmZ = -1.35;
            rd.rArmZVel = -Math.abs(rd.rArmZVel) * 0.34;
          } else if (rd.rArmZ > 1.05) {
            rd.rArmZ = 1.05;
            rd.rArmZVel = -Math.abs(rd.rArmZVel) * 0.34;
          }
          rd.rArmZVel *= limbDamp;

          rd.lLegX += rd.lLegXVel * delta;
          if (rd.lLegX < -1.2) {
            rd.lLegX = -1.2;
            rd.lLegXVel = -Math.abs(rd.lLegXVel) * 0.34;
          } else if (rd.lLegX > 1.5) {
            rd.lLegX = 1.5;
            rd.lLegXVel = -Math.abs(rd.lLegXVel) * 0.34;
          }
          rd.lLegXVel *= limbDamp;

          rd.lLegZ += rd.lLegZVel * delta;
          if (rd.lLegZ < -0.95) {
            rd.lLegZ = -0.95;
            rd.lLegZVel = -Math.abs(rd.lLegZVel) * 0.3;
          } else if (rd.lLegZ > 0.95) {
            rd.lLegZ = 0.95;
            rd.lLegZVel = -Math.abs(rd.lLegZVel) * 0.3;
          }
          rd.lLegZVel *= limbDamp;

          rd.rLegX += rd.rLegXVel * delta;
          if (rd.rLegX < -1.5) {
            rd.rLegX = -1.5;
            rd.rLegXVel = -Math.abs(rd.rLegXVel) * 0.34;
          } else if (rd.rLegX > 1.2) {
            rd.rLegX = 1.2;
            rd.rLegXVel = -Math.abs(rd.rLegXVel) * 0.34;
          }
          rd.rLegXVel *= limbDamp;

          rd.rLegZ += rd.rLegZVel * delta;
          if (rd.rLegZ < -0.95) {
            rd.rLegZ = -0.95;
            rd.rLegZVel = -Math.abs(rd.rLegZVel) * 0.3;
          } else if (rd.rLegZ > 0.95) {
            rd.rLegZ = 0.95;
            rd.rLegZVel = -Math.abs(rd.rLegZVel) * 0.3;
          }
          rd.rLegZVel *= limbDamp;

          // Corpo deitado: escolhe o eixo de queda dominante e deita nele. Sem isto o
          // corpo podia assentar em diagonal (pitch + roll ao mesmo tempo), parecendo
          // um manequim apoiado em vez de um corpo largado.
          if (rd.grounded) {
            const settle = 1 - Math.exp(-5.5 * delta);
            if (Math.abs(rd.fallPitch) >= Math.abs(rd.fallRoll)) {
              const targetPitch = rd.fallPitch >= 0 ? 1.52 : -1.52;
              rd.fallPitch += (targetPitch - rd.fallPitch) * settle;
              rd.fallRoll += (0 - rd.fallRoll) * settle;
            } else {
              const targetRoll = rd.fallRoll >= 0 ? 1.3 : -1.3;
              rd.fallRoll += (targetRoll - rd.fallRoll) * settle;
              rd.fallPitch += (0 - rd.fallPitch) * settle;
            }
          }

          b.rig.group.position.copy(b.position);
          b.rig.group.rotation.set(rd.fallPitch, b.yaw + rd.spinYaw, rd.fallRoll);
          b.rig.head.rotation.x = rd.headPitch;
          b.rig.head.rotation.y = rd.headYaw;
          b.rig.leftArm.rotation.x = rd.lArmX;
          b.rig.leftArm.rotation.z = rd.lArmZ;
          b.rig.rightArm.rotation.x = rd.rArmX;
          b.rig.rightArm.rotation.z = rd.rArmZ;
          b.rig.leftLeg.rotation.x = rd.lLegX;
          b.rig.leftLeg.rotation.z = rd.lLegZ;
          b.rig.rightLeg.rotation.x = rd.rLegX;
          b.rig.rightLeg.rotation.z = rd.rLegZ;

          // === SOLO: membros caem para a vertical REAL (espaço de mundo) ===
          // Os ângulos acima são locais ao corpo; com o corpo deitado, um braço "para
          // baixo" no local aponta para o lado. Aqui cada membro é puxado para a
          // vertical real com abertura lateral: é o que faz o corpo parecer largado no
          // chão em vez de rígido.
          if (rd.grounded) {
            const settle = 1 - Math.exp(-6.5 * delta);
            b.rig.group.updateMatrixWorld(true);
            this.settleLimbToGravity(b.rig.leftArm, 0.62, settle);
            this.settleLimbToGravity(b.rig.rightArm, -0.62, settle);
            this.settleLimbToGravity(b.rig.leftLeg, 0.17, settle);
            this.settleLimbToGravity(b.rig.rightLeg, -0.17, settle);
            this.settleLimbToGravity(b.rig.leftForearm, 0.22, settle * 0.85);
            this.settleLimbToGravity(b.rig.rightForearm, -0.22, settle * 0.85);
            this.settleLimbToGravity(b.rig.leftShin, 0.1, settle * 0.7);
            this.settleLimbToGravity(b.rig.rightShin, -0.1, settle * 0.7);
          }

          rd.wepDropY = Math.max(-0.55, rd.wepDropY - delta * 2.4);
          b.rig.weaponMount.position.y = 0.02 + rd.wepDropY;
        }

        if (b.deathTimer <= 0) {
          if (b.physRagdoll) {
            // Devolve as peças ao rig antes de esconder (o bot pode renascer no TDM).
            this.ragdollPhys.release(b.id);
            b.physRagdoll = false;
            b.ragdoll = undefined;
          }
          b.state = 'DEAD';
          setSubtreeVisible(b.rig.group, false);
          b.meshVisible = false;
          b.rig.group.rotation.set(0, b.yaw, 0);
          b.rig.head.rotation.set(0, 0, 0);
          b.rig.leftArm.rotation.set(0, 0, 0);
          b.rig.rightArm.rotation.set(0, 0, 0);
          b.rig.leftLeg.rotation.set(0, 0, 0);
          b.rig.rightLeg.rotation.set(0, 0, 0);
          b.rig.weaponMount.position.y = 0.02;
        }
        continue;
      }

      if (b.state === 'PLANE') {
        if (b.isTeammate) {
          // Time visível na rampa traseira do C-130 (antes ninguém era desenhado no
          // avião: o rig ficava parado no ponto de spawn e você não via ninguém saltar).
          const allyIdx = b.id === 'bot_0' ? 0 : b.id === 'bot_1' ? 1 : 2;
          const back = -7.5 - allyIdx * 2.1;
          const side = (allyIdx - 1) * 1.35;
          b.position.set(
            planePos.x + Math.sin(planeYaw) * back + Math.cos(planeYaw) * side,
            planePos.y - 2.6,
            planePos.z + Math.cos(planeYaw) * back - Math.sin(planeYaw) * side
          );
          b.yaw = planeYaw;
          this.syncBotVisual(b, distToPlayer, bDelta);
        } else {
          b.position.copy(planePos);
          // Os ~145 inimigos ficam na cabine (fora da cena): 149 operadores desenhados
          // juntos travariam o celular por nada.
          if (b.meshVisible !== false) {
            b.meshVisible = false;
            setSubtreeVisible(b.rig.group, false);
          }
        }
        if (b.isTeammate && squadJumpLinked && playerJumped) {
          // O jogador já saltou (no comando ou automático): o time pula junto.
          b.jumpDelay = 0;
        } else if (b.isTeammate && b.jumpDelay > 100) {
          // Sem "cair junto": cada aliado espera o próprio momento (10–24 s).
          // Com "cair junto" ligado ele fica no avião até o jogador saltar — antes
          // um timer de 7–12 s fazia o time pular sozinho e nunca seguir você.
          if (!squadJumpLinked) b.jumpDelay = 10 + Math.random() * 14;
        }
        b.jumpDelay -= bDelta;
        if (b.jumpDelay <= 0 || !planeActive) {
          b.state = 'PARACHUTE';
          // Queda livre curta antes do paraquedas abrir: dá para ver o salto.
          b.chuteDelay = b.isTeammate ? 1.7 : 1.2 + Math.random() * 1.4;
          b.position.x += (Math.random() - 0.5) * 24;
          b.position.z += (Math.random() - 0.5) * 24;
          b.position.y -= 0.5;
          if (b.isTeammate && !squadJumpLinked) {
            // "Cair sozinho": o aliado escolhe a própria zona de pouso a partir do
            // ponto em que o avião estava quando ele saltou (não segue o jogador).
            b.targetPos.copy(
              this.pickDryLandingPos(
                planePos.x + (Math.random() - 0.5) * 300,
                planePos.z + (Math.random() - 0.5) * 300
              )
            );
          } else if (b.isTeammate) {
            const allyIdx = b.id === 'bot_0' ? 0 : b.id === 'bot_1' ? 1 : 2;
            const spreadAng = allyIdx * ((Math.PI * 2) / 3);
            b.targetPos.copy(
              this.pickDryLandingPos(
                playerPos.x + Math.cos(spreadAng) * 14,
                playerPos.z + Math.sin(spreadAng) * 14
              )
            );
          } else if (!this.isDryLandingSpot(b.targetPos.x, b.targetPos.z)) {
            b.targetPos.copy(this.pickDryLandingPos(b.targetPos.x, b.targetPos.z));
          }
          b.rig.parachute.visible = false;
        }
        continue;
      }

      if (b.state === 'PARACHUTE') {
        // Aliados de "cair junto" perseguem o ponto ATUAL do jogador durante toda a
        // queda: antes miravam só onde você saltou e pousavam longe do seu pouso.
        if (b.isTeammate && squadJumpLinked) {
          const allyIdx = b.id === 'bot_0' ? 0 : b.id === 'bot_1' ? 1 : 2;
          const spreadAng = allyIdx * ((Math.PI * 2) / 3);
          b.targetPos.set(
            playerPos.x + Math.cos(spreadAng) * 12,
            0,
            playerPos.z + Math.sin(spreadAng) * 12
          );
        }
        // Queda livre: corpo em "X", caindo rápido, paraquedas ainda fechado.
        if ((b.chuteDelay ?? 0) > 0) {
          b.chuteDelay = (b.chuteDelay ?? 0) - bDelta;
          b.rig.parachute.visible = false;
          const fdx = b.targetPos.x - b.position.x;
          const fdz = b.targetPos.z - b.position.z;
          const fd = Math.hypot(fdx, fdz);
          if (fd > 1.2) {
            b.position.x += (fdx / fd) * 30 * bDelta;
            b.position.z += (fdz / fd) * 30 * bDelta;
            b.yaw = Math.atan2(fdx, fdz);
          }
          b.position.y -= 30 * bDelta;
          b.rig.leftArm.rotation.set(-0.55, 0, -1.25);
          b.rig.rightArm.rotation.set(-0.55, 0, 1.25);
          b.rig.leftLeg.rotation.set(0.2, 0, -0.34);
          b.rig.rightLeg.rotation.set(0.2, 0, 0.34);
          b.rig.torso.rotation.set(-0.22, 0, 0);
          b.rig.head.rotation.set(-0.35, 0, 0);
          b.currentSpeed = 0;
          this.syncBotVisual(b, distToPlayer, bDelta);
          if ((b.chuteDelay ?? 0) <= 0) b.rig.parachute.visible = true;
          continue;
        }
        if (!b.rig.parachute.visible) b.rig.parachute.visible = true;
        const terrainY = groundHeightAt(b.position.x, b.position.z);
        const supY = this.supportYFor(b, b.position.y);
        const landingY = Math.max(terrainY, supY);
        const overWater =
          landingY < WATER_LEVEL + 0.45 ||
          Math.abs(b.position.x) >= MAP_HALF - 22 ||
          Math.abs(b.position.z) >= MAP_HALF - 22;

        if (!this.isDryLandingSpot(b.targetPos.x, b.targetPos.z)) {
          b.targetPos.copy(this.pickDryLandingPos(b.position.x, b.position.z));
        }

        const dx = b.targetPos.x - b.position.x;
        const dz = b.targetPos.z - b.position.z;
        const d = Math.hypot(dx, dz);
        // Planar com alcance real até a cidade espaçada designada (sem aglomerar embaixo do avião)
        const glideSpeed =
          d > 26
            ? THREE.MathUtils.clamp(d * 0.25, 30, 58)
            : overWater && b.position.y < WATER_LEVEL + 28
              ? 36
              : 24;
        if (d > 1.8) {
          b.position.x += (dx / d) * glideSpeed * bDelta;
          b.position.z += (dz / d) * glideSpeed * bDelta;
          b.yaw = Math.atan2(dx, dz);
        }

        const altAboveLand = Math.max(0, b.position.y - landingY);
        const etaHoriz = d / Math.max(12, glideSpeed);
        const fallRate =
          overWater && b.position.y < WATER_LEVEL + 24
            ? 5.2
            : d > 28 && altAboveLand > 14
              ? THREE.MathUtils.clamp((altAboveLand / Math.max(1.2, etaHoriz)) * 0.92, 4.8, 16.0)
              : 18.5;
        b.position.y -= fallRate * bDelta;

        // Nunca permite pousar na água: mantém sustentação no paraquedas até atingir terra firme
        const postTerrainY = groundHeightAt(b.position.x, b.position.z);
        const postSupY = this.supportYFor(b, b.position.y);
        const postLandY = Math.max(postTerrainY, postSupY);
        const stillOverWater =
          postLandY < WATER_LEVEL + 0.45 ||
          Math.abs(b.position.x) >= MAP_HALF - 22 ||
          Math.abs(b.position.z) >= MAP_HALF - 22;

        if (stillOverWater) {
          if (b.position.y < WATER_LEVEL + 4.2) {
            b.position.y = WATER_LEVEL + 4.2;
          }
        } else if (b.position.y <= postLandY + 0.1) {
          b.position.y = postLandY;
          b.rig.parachute.visible = false;
          b.rig.parachute.rotation.set(0, 0, 0);
          b.rig.leftArm.rotation.set(0, 0, 0);
          b.rig.rightArm.rotation.set(0, 0, 0);
          b.rig.leftLeg.rotation.set(0, 0, 0);
          b.rig.rightLeg.rotation.set(0, 0, 0);
          b.state = 'LOOT';
          b.stateTimer = 4 + Math.random() * 5;
          b.isInWater = false;
          b.isSwimming = false;
        }

        if (b.state === 'PARACHUTE' && distToPlayer < 245) {
          const swingT = params.elapsed * 3.0 + i * 0.8;
          b.rig.leftArm.rotation.set(-2.38, 0, -0.25);
          b.rig.rightArm.rotation.set(-2.38, 0, 0.25);
          b.rig.leftLeg.rotation.x = 0.28 + Math.sin(swingT) * 0.14;
          b.rig.rightLeg.rotation.x = 0.22 - Math.sin(swingT) * 0.14;
          b.rig.parachute.rotation.z = Math.sin(swingT * 0.6) * 0.08;
        }
        b.currentSpeed = 0;
        this.syncBotVisual(b, distToPlayer, bDelta);
        continue;
      }

      // Estado NOCAUTEADO (DOWNED) para Duos / Squad
      if (b.state === 'DOWNED') {
        // Nocauteado do inimigo sem aliado de pé: eliminado. Aliado do jogador continua
        // caído (sangramento de 45 s) para o jogador reanimar.
        if (!b.isTeammate && !this.hasActiveSquadmate(b.teamId, b.id, playerAlive, playerDowned)) {
          this.killBot(b, '', 'Esquadrão Eliminado', false, 'Eliminação', false, params.onKill);
          continue;
        }
        // Aliado nocauteado colocado no passageiro: fica sentado, segue o carro e o
        // sangramento pausa por 20s a partir do momento em que foi colocado.
        const rideVeh =
          b.inVehicleId && params.vehicles ? this.findVehicleById(b.inVehicleId, true) : null;
        if (
          rideVeh &&
          !rideVeh.destroyed &&
          (rideVeh.passengerId === b.id ||
            rideVeh.passenger2Id === b.id ||
            rideVeh.passenger3Id === b.id)
        ) {
          const rightX = Math.cos(rideVeh.rotationY);
          const rightZ = -Math.sin(rideVeh.rotationY);
          const fwdX = Math.sin(rideVeh.rotationY);
          const fwdZ = Math.cos(rideVeh.rotationY);
          const seatSide = rideVeh.passengerId === b.id ? 0.62 : -0.62;
          const seatFwd = rideVeh.passenger3Id === b.id ? -0.55 : 0.12;
          b.position.set(
            rideVeh.position.x + rightX * seatSide + fwdX * seatFwd,
            rideVeh.position.y + 0.55,
            rideVeh.position.z + rightZ * seatSide + fwdZ * seatFwd
          );
          b.yaw = rideVeh.rotationY;
          b.currentSpeed = 0;
          b.velocity.set(0, 0, 0);
          if (Date.now() >= (b.bleedoutPausedUntil ?? 0)) b.bleedoutTimer -= delta;
          if (b.bleedoutTimer <= 0 || b.hp <= 0) {
            this.killBot(b, '', 'Sangramento', false, 'Ferimentos', false, params.onKill);
            continue;
          }
          this.syncBotVisual(b, distToPlayer, delta);
          continue;
        }
        if (b.inVehicleId) {
          // Veículo sumiu/explodiu: cai ao lado da carcaça e volta ao sangramento normal.
          if (rideVeh) {
            if (rideVeh.passengerId === b.id) rideVeh.passengerId = null;
            if (rideVeh.passenger2Id === b.id) rideVeh.passenger2Id = null;
            if (rideVeh.passenger3Id === b.id) rideVeh.passenger3Id = null;
            const outX = Math.cos(rideVeh.rotationY) * 2.2;
            const outZ = -Math.sin(rideVeh.rotationY) * 2.2;
            b.position.set(
              rideVeh.position.x + outX,
              rideVeh.position.y + 0.3,
              rideVeh.position.z + outZ
            );
          }
          b.inVehicleId = null;
        }
        if (Date.now() >= (b.bleedoutPausedUntil ?? 0)) b.bleedoutTimer -= delta;
        b.currentSpeed = 0;
        // Rasteja em direção ao aliado de pé mais próximo (do time dele).
        this.crawlTowardAlly(b, playerPos, playerAlive, playerDowned, delta);
        const supY = this.supportYFor(b, b.position.y);
        // Pisada Sísmica: nocauteado ainda pode estar no ar; cai e a queda pode matar.
        if (b.velY > 0 || b.position.y > supY + 0.06) {
          b.velY -= 21 * delta;
          b.position.y += b.velY * delta;
          if (b.position.y <= supY + 0.04 && b.velY <= 0) {
            b.position.y = supY;
            this.resolveQuakeFall(b, -b.velY);
            b.velY = 0;
          }
        } else {
          b.position.y = supY;
        }
        if (zone.isOutsideZone(b.position.x, b.position.z)) {
          b.hp -= zone.getCurrentDps() * 0.5 * delta;
        }
        if (b.bleedoutTimer <= 0 || b.hp <= 0) {
          this.killBot(b, '', 'Sangramento', false, 'Ferimentos', false, params.onKill);
          continue;
        }
        this.syncBotVisual(b, distToPlayer, delta);
        continue;
      }

      // Parceiro IA embarcando / atirando do banco do passageiro quando o jogador dirige (2 Lugares no Carro!)
      if (b.isTeammate && params.vehicles) {
        if (playerInVehicle && playerVehicleId && !playerDowned) {
          const pVeh = this.findVehicleById(playerVehicleId, true);
          if (pVeh) {
            const distToVeh = b.position.distanceTo(pVeh.position);
            if (b.inVehicleId !== pVeh.id && !pVeh.passengerId && distToVeh <= 18) {
              b.inVehicleId = pVeh.id;
              pVeh.passengerId = b.id;
              if (!b.hasWeapon) {
                this.equipBotWeapon(b, 'm4a1_carbine', RARITY_DAMAGE_MULT.rare);
              }
            }
            if (b.inVehicleId === pVeh.id) {
              const rightX = Math.cos(pVeh.rotationY);
              const rightZ = -Math.sin(pVeh.rotationY);
              const fwdX = Math.sin(pVeh.rotationY);
              const fwdZ = Math.cos(pVeh.rotationY);
              const seatSide = pVeh.driverId === b.id ? -0.58 : 0.62;
              b.position.set(
                pVeh.position.x + rightX * seatSide + fwdX * 0.12,
                pVeh.position.y + 0.55,
                pVeh.position.z + rightZ * seatSide + fwdZ * 0.12
              );
              b.currentSpeed = 0;
              if (b.fireCooldown > 0) b.fireCooldown -= delta;
              if (b.fireAnimTimer > 0) b.fireAnimTimer = Math.max(0, b.fireAnimTimer - delta);
              if (b.reloadTimer > 0) {
                b.reloadTimer -= delta;
                if (b.reloadTimer <= 0 && b.hasWeapon && WEAPONS[b.weaponId]) {
                  b.ammoInMag = WEAPONS[b.weaponId].magSize;
                }
              }
              const enemy = b.hasWeapon
                ? this.findVisibleEnemy(b, sightRange * 1.15, sniperSightRange, playerPos, playerTeamId, playerAlive)
                : null;
              if (enemy) {
                const toE = this.tmpVec.subVectors(enemy.pos, b.position);
                b.yaw = Math.atan2(toE.x, toE.z);
                if (b.fireCooldown <= 0 && b.reloadTimer <= 0) {
                  this.botFire(
                    b,
                    enemy,
                    accJitter * 0.85,
                    botDmgScale,
                    diffProfile.cooldownMult * 0.9,
                    diffProfile.maxCap,
                    diffProfile.headshotChance,
                    distToPlayer,
                    false,
                    0,
                    params.onPlayerHit,
                    params.onKill,
                    params.onFireDot,
                    params.onBotExplosion
                  );
                }
              } else {
                b.yaw = pVeh.rotationY;
              }
              this.syncBotVisual(b, distToPlayer, delta);
              continue;
            }
          }
        } else if (b.inVehicleId) {
          const curV = this.findVehicleById(b.inVehicleId);
          if (curV) {
            if (curV.passengerId === b.id) curV.passengerId = null;
            if (curV.driverId === b.id) curV.driverId = null;
            const sideX = Math.cos(curV.rotationY);
            const sideZ = -Math.sin(curV.rotationY);
            b.position.set(
              curV.position.x - sideX * 2.4,
              this.world.getSupportHeight(curV.position.x - sideX * 2.4, curV.position.z - sideZ * 2.4, curV.position.y + 1).y,
              curV.position.z - sideZ * 2.4
            );
          }
          b.inVehicleId = null;
        }
      }

      // IA de veículo (Carros + Helicópteros):
      // - Atropela inimigos com foco agressivo
      // - Troca pro banco do passageiro enquanto o carro rola "na banguela" para atirar e depois volta pra direção
      // - Pilota helicóptero para fugir quando quase morrendo ou rotacionando para a zona segura
      if (b.inVehicleId && params.vehicles) {
        const veh = this.findVehicleById(b.inVehicleId);
        const stillInside = Boolean(veh && !veh.destroyed && (veh.driverId === b.id || veh.passengerId === b.id));
        if (!veh || veh.destroyed || !stillInside) {
          if (veh?.destroyed) {
            b.hp -= 65;
            b.position.set(veh.position.x + 2.4, veh.position.y + 0.4, veh.position.z);
          }
          if (veh) {
            if (veh.driverId === b.id) veh.driverId = null;
            if (veh.passengerId === b.id) veh.passengerId = null;
          }
          b.inVehicleId = null;
          b.vehSeat = undefined;
          b.vehEscapeMode = false;
          b.vehicleCooldown = 10;
          activeBotDrivers = Math.max(0, activeBotDrivers - 1);
          if (b.hp <= 0) {
            this.killBot(b, '', 'Explosão de Veículo', false, 'Veículo', false, params.onKill);
            continue;
          }
        } else {
          if (b.fireCooldown > 0) b.fireCooldown -= delta;
          if (b.fireAnimTimer > 0) b.fireAnimTimer = Math.max(0, b.fireAnimTimer - delta);
          if (b.lastHeardTimer > 0) b.lastHeardTimer -= delta;
          if ((b.vehSwitchCooldown ?? 0) > 0) b.vehSwitchCooldown = Math.max(0, (b.vehSwitchCooldown ?? 0) - delta);
          if (b.reloadTimer > 0) {
            b.reloadTimer -= delta;
            if (b.reloadTimer <= 0 && b.hasWeapon && WEAPONS[b.weaponId]) {
              b.ammoInMag = WEAPONS[b.weaponId].magSize;
            }
          }

          const inGasVeh = zone.isOutsideZone(veh.position.x, veh.position.z);
          if (inGasVeh) {
            b.hp -= zone.getCurrentDps() * delta;
            if (b.hp <= 0) {
              if (veh.driverId === b.id) veh.driverId = null;
              if (veh.passengerId === b.id) veh.passengerId = null;
              b.inVehicleId = null;
              b.vehSeat = undefined;
              b.vehEscapeMode = false;
              activeBotDrivers = Math.max(0, activeBotDrivers - 1);
              this.killBot(b, '', 'Zona de Gás', false, 'Gás Tóxico', false, params.onKill);
              continue;
            }
          }

          // === MODO HELICÓPTERO (fuga aérea e rotação tática) ===
          if (veh.type === 'helicopter') {
            b.position.copy(veh.position);
            b.yaw = veh.rotationY;
            b.currentSpeed = 0;
            if (b.meshVisible) {
              b.meshVisible = false;
              setSubtreeVisible(b.rig.group, false);
            }

            if (b.vehEscapeMode) {
              b.vehEscapeTimer = (b.vehEscapeTimer ?? 9.0) - delta;
            }

            const floorY = Math.max(WATER_LEVEL + 0.1, this.world.getSupportHeight(veh.position.x, veh.position.z, veh.position.y + 0.5).y);
            const agl = veh.position.y - floorY;

            // Abandona helicóptero se estiver quase explodindo (abre paraquedas se estiver alto!)
            if (veh.hp < veh.maxHp * 0.22) {
              if (veh.driverId === b.id) veh.driverId = null;
              if (veh.passengerId === b.id) veh.passengerId = null;
              b.inVehicleId = null;
              b.vehSeat = undefined;
              b.vehEscapeMode = false;
              b.vehicleCooldown = 14;
              activeBotDrivers = Math.max(0, activeBotDrivers - 1);
              b.position.set(veh.position.x + 2.8, veh.position.y - 0.8, veh.position.z);
              if (agl > 11) {
                b.state = 'PARACHUTE';
                b.rig.parachute.visible = true;
                b.targetPos.copy(this.pickDryLandingPos(zone.nextCenter.x, zone.nextCenter.y));
              } else {
                b.state = b.hp < 65 && b.bandages > 0 ? 'HEAL' : 'PATROL';
                b.stateTimer = healTime;
              }
              this.syncBotVisual(b, distToPlayer, delta);
              continue;
            }

            // Define destino aéreo seguro (longe da ameaça e dentro da zona segura)
            const threatPos = this.resolveBotThreatPos(b, playerPos, playerAlive, params.creatures);
            const distFromThreat = Math.hypot(veh.position.x - threatPos.x, veh.position.z - threatPos.z);
            const finishedEscape =
              b.vehEscapeMode &&
              !inGasVeh &&
              ((b.vehEscapeTimer ?? 0) <= 0 || distFromThreat > 135);

            let desiredAlt = 28;
            let throttle = 0.95;
            let ascend = agl < desiredAlt - 2 ? 1 : agl > desiredAlt + 5 ? -0.5 : 0;

            if (finishedEscape) {
              // Pousa suavemente para sair e se curar
              desiredAlt = 0;
              throttle = 0.12;
              ascend = -1;
              if (agl <= 2.3 && Math.abs(veh.speed) < 8) {
                if (veh.driverId === b.id) veh.driverId = null;
                if (veh.passengerId === b.id) veh.passengerId = null;
                b.inVehicleId = null;
                b.vehSeat = undefined;
                b.vehEscapeMode = false;
                b.vehicleCooldown = 16;
                activeBotDrivers = Math.max(0, activeBotDrivers - 1);
                b.position.set(veh.position.x + 3.0, floorY + 0.1, veh.position.z);
                b.state = b.bandages > 0 && b.hp < 82 ? 'HEAL' : 'PATROL';
                b.stateTimer = b.state === 'HEAL' ? healTime : 5;
                this.syncBotVisual(b, distToPlayer, delta);
                continue;
              }
            }

            let goalX = zone.nextCenter.x;
            let goalZ = zone.nextCenter.y;
            if (!inGasVeh && b.vehEscapeMode && !finishedEscape) {
              const awayX = veh.position.x - threatPos.x;
              const awayZ = veh.position.z - threatPos.z;
              const aLen = Math.hypot(awayX, awayZ) || 1;
              goalX = THREE.MathUtils.clamp(
                veh.position.x + (awayX / aLen) * 160 + (zone.nextCenter.x - veh.position.x) * 0.35,
                -MAP_HALF + 85,
                MAP_HALF - 85
              );
              goalZ = THREE.MathUtils.clamp(
                veh.position.z + (awayZ / aLen) * 160 + (zone.nextCenter.y - veh.position.z) * 0.35,
                -MAP_HALF + 85,
                MAP_HALF - 85
              );
            }

            const hDx = goalX - veh.position.x;
            const hDz = goalZ - veh.position.z;
            const desiredYaw = Math.atan2(hDx, hDz);
            const hAngleDiff = Math.atan2(
              Math.sin(desiredYaw - veh.rotationY),
              Math.cos(desiredYaw - veh.rotationY)
            );
            const steer = THREE.MathUtils.clamp(hAngleDiff * 1.6, -1, 1);
            // Só acelera para frente após ganhar altitude inicial
            if (agl < 6 && !finishedEscape) {
              throttle = 0.25;
              ascend = 1;
            }
            this.botVehicleInputs.set(veh.id, { throttle, steer, brake: false, ascend });
            continue;
          }

          // === MODO PASSAGEIRO ATIRANDO NA BANGUELA ===
          if (b.vehSeat === 'passenger' && veh.passengerId === b.id) {
            b.vehSeatTimer = (b.vehSeatTimer ?? 0) - delta;
            const rightX = Math.cos(veh.rotationY);
            const rightZ = -Math.sin(veh.rotationY);
            const fwdX = Math.sin(veh.rotationY);
            const fwdZ = Math.cos(veh.rotationY);
            b.position.set(
              veh.position.x + rightX * 0.72 + fwdX * 0.1,
              veh.position.y + 0.58,
              veh.position.z + rightZ * 0.72 + fwdZ * 0.1
            );
            b.currentSpeed = 0;

            const enemy = b.hasWeapon
              ? this.findVisibleEnemy(b, sightRange * 1.1, sniperSightRange, playerPos, playerTeamId, playerAlive)
              : null;

            // Checa obstáculo próximo à frente enquanto o carro desliza na banguela
            const coastProbe = this.world.queryNear(veh.position.x + fwdX * 8.5, veh.position.z + fwdZ * 8.5, 3.6);
            let coastBlocked = false;
            for (let pIdx = 0; pIdx < coastProbe.length; pIdx++) {
              const box = coastProbe[pIdx];
              if (!box.isRamp && box.maxY > veh.position.y + 0.5) {
                coastBlocked = true;
                break;
              }
            }

            if (enemy) {
              const toE = this.tmpVec.subVectors(enemy.pos, b.position);
              b.yaw = Math.atan2(toE.x, toE.z);
              if (b.fireCooldown <= 0 && b.reloadTimer <= 0) {
                this.botFire(
                  b,
                  enemy,
                  accJitter * 1.18,
                  botDmgScale,
                  diffProfile.cooldownMult * 1.05,
                  diffProfile.maxCap * 0.85,
                  diffProfile.headshotChance * 0.65,
                  distToPlayer,
                  playerInVehicle,
                  playerVehicleSpeed,
                  params.onPlayerHit,
                  params.onKill,
                  params.onFireDot,
                  params.onBotExplosion
                );
              }
            } else {
              b.yaw = veh.rotationY;
            }

            // Volta pro banco do motorista quando acaba a janela de tiro na banguela, carro desacelera ou há obstáculo
            const shouldReturnToDriver =
              (b.vehSeatTimer ?? 0) <= 0 ||
              Math.abs(veh.speed) < 4.5 ||
              coastBlocked ||
              !enemy ||
              veh.hp < veh.maxHp * 0.2 ||
              inGasVeh;

            if (shouldReturnToDriver) {
              veh.passengerId = null;
              veh.driverId = b.id;
              b.vehSeat = 'driver';
              b.vehSwitchCooldown = 4.2 + Math.random() * 2.8;
              if (b.meshVisible) {
                b.meshVisible = false;
                setSubtreeVisible(b.rig.group, false);
              }
            } else {
              // Exibe o bot inclinado atirando do banco do passageiro!
              this.syncBotVisual(b, distToPlayer, delta, true);
            }
            continue;
          }

          // === MODO MOTORISTA DE VEÍCULO TERRESTRE (atropelar, fugir ou preparar tiro na banguela) ===
          b.position.copy(veh.position);
          b.yaw = veh.rotationY;
          b.currentSpeed = 0;
          if (b.meshVisible) {
            b.meshVisible = false;
            setSubtreeVisible(b.rig.group, false);
          }

          if (b.vehEscapeMode) {
            b.vehEscapeTimer = (b.vehEscapeTimer ?? 7.5) - delta;
          }

          const shouldBailGround =
            veh.hp < veh.maxHp * 0.18 ||
            b.vehStuckTimer > 2.6 ||
            (b.vehEscapeMode &&
              !inGasVeh &&
              ((b.vehEscapeTimer ?? 0) <= 0 ||
                (b.hp < 52 && distToPlayer > 88)));

          if (shouldBailGround) {
            if (veh.driverId === b.id) veh.driverId = null;
            if (veh.passengerId === b.id) veh.passengerId = null;
            const wasEscaping = Boolean(b.vehEscapeMode);
            b.inVehicleId = null;
            b.vehSeat = undefined;
            b.vehEscapeMode = false;
            b.vehicleCooldown = 12;
            b.vehStuckTimer = 0;
            activeBotDrivers = Math.max(0, activeBotDrivers - 1);
            b.position.set(veh.position.x + 2.4, veh.position.y + 0.4, veh.position.z);
            b.state = inGasVeh
              ? 'FLEE_GAS'
              : wasEscaping && b.bandages > 0 && b.hp < 82
                ? 'HEAL'
                : 'PATROL';
            if (b.state === 'HEAL') b.stateTimer = healTime;
            this.syncBotVisual(b, distToPlayer, delta);
            continue;
          }

          let driveTargetX = zone.currentCenter.x;
          let driveTargetZ = zone.currentCenter.y;
          let chasingTarget = false;
          let chaseTargetPos: THREE.Vector3 | null = null;
          let chaseTargetIsPlayer = false;

          if (b.vehEscapeMode && !inGasVeh) {
            // Fuga em alta velocidade para longe de quem quase o matou
            const threatPos = this.resolveBotThreatPos(b, playerPos, playerAlive, params.creatures);
            const awayX = veh.position.x - threatPos.x;
            const awayZ = veh.position.z - threatPos.z;
            const aLen = Math.hypot(awayX, awayZ) || 1;
            driveTargetX = THREE.MathUtils.clamp(
              veh.position.x + (awayX / aLen) * 110 + (zone.nextCenter.x - veh.position.x) * 0.25,
              -MAP_HALF + 65,
              MAP_HALF - 65
            );
            driveTargetZ = THREE.MathUtils.clamp(
              veh.position.z + (awayZ / aLen) * 110 + (zone.nextCenter.y - veh.position.z) * 0.25,
              -MAP_HALF + 65,
              MAP_HALF - 65
            );
          } else if (!inGasVeh) {
            // Foco prioritário em atropelar o jogador ou inimigos próximos!
            let bestTargetSq = 105 * 105;
            if (
              playerAlive &&
              b.teamId !== playerTeamId &&
              !this.particles.isPointInSmoke(playerPos) &&
              !this.particles.isSegmentBlockedBySmoke(veh.position, playerPos)
            ) {
              const pdx = playerPos.x - veh.position.x;
              const pdz = playerPos.z - veh.position.z;
              const pSq = pdx * pdx + pdz * pdz;
              if (pSq < bestTargetSq && Math.abs(playerPos.y - veh.position.y) < 4.2) {
                bestTargetSq = pSq * 0.55; // Forte prioridade em focar o jogador!
                driveTargetX = playerPos.x;
                driveTargetZ = playerPos.z;
                chasingTarget = true;
                chaseTargetPos = playerPos;
                chaseTargetIsPlayer = true;
              }
            }
            for (let k = 0; k < this.bots.length; k++) {
              const other = this.bots[k];
              if (
                other === b ||
                other.state === 'DEAD' ||
                other.state === 'DYING' ||
                other.state === 'PLANE' ||
                other.state === 'PARACHUTE' ||
                other.inVehicleId ||
                other.teamId === b.teamId
              ) {
                continue;
              }
              const odx = other.position.x - veh.position.x;
              const odz = other.position.z - veh.position.z;
              const oSq = odx * odx + odz * odz;
              if (oSq < bestTargetSq && Math.abs(other.position.y - veh.position.y) < 3.6) {
                bestTargetSq = oSq;
                driveTargetX = other.position.x;
                driveTargetZ = other.position.z;
                chasingTarget = true;
                chaseTargetPos = other.position;
                chaseTargetIsPlayer = false;
              }
            }

            if (!chasingTarget) {
              const tdx = b.targetPos.x - veh.position.x;
              const tdz = b.targetPos.z - veh.position.z;
              if (tdx * tdx + tdz * tdz < 18 * 18) {
                const ang = Math.random() * Math.PI * 2;
                const rad = Math.random() * zone.currentRadius * 0.84;
                b.targetPos.set(
                  zone.currentCenter.x + Math.cos(ang) * rad,
                  0,
                  zone.currentCenter.y + Math.sin(ang) * rad
                );
              }
              driveTargetX = b.targetPos.x;
              driveTargetZ = b.targetPos.z;
            }
          }

          const toDx = driveTargetX - veh.position.x;
          const toDz = driveTargetZ - veh.position.z;
          const distToTarget = Math.hypot(toDx, toDz);
          const desiredYaw = Math.atan2(toDx, toDz);
          const angleDiff = Math.atan2(
            Math.sin(desiredYaw - veh.rotationY),
            Math.cos(desiredYaw - veh.rotationY)
          );

          const fwdX = Math.sin(veh.rotationY);
          const fwdZ = Math.cos(veh.rotationY);
          const probe = this.world.queryNear(veh.position.x + fwdX * 7.5, veh.position.z + fwdZ * 7.5, 3.8);
          let blockedAhead = false;
          for (let pIdx = 0; pIdx < probe.length; pIdx++) {
            const box = probe[pIdx];
            if (!box.isRamp && box.maxY > veh.position.y + 0.5) {
              blockedAhead = true;
              break;
            }
          }

          // Decisão tática: trocar pro banco do passageiro enquanto o carro está embalado na banguela para atirar!
          if (
            chasingTarget &&
            chaseTargetPos &&
            !b.vehEscapeMode &&
            !blockedAhead &&
            b.hasWeapon &&
            !veh.passengerId &&
            veh.speed > 10.5 &&
            distToTarget > 13 &&
            distToTarget < 46 &&
            (b.vehSwitchCooldown ?? 0) <= 0 &&
            Math.abs(angleDiff) < 1.15 &&
            (chaseTargetIsPlayer ? Math.random() < delta * 1.45 : Math.random() < delta * 0.65)
          ) {
            veh.driverId = null;
            veh.passengerId = b.id;
            b.vehSeat = 'passenger';
            b.vehSeatTimer = 1.9 + Math.random() * 1.35;
            this.syncBotVisual(b, distToPlayer, delta, true);
            continue;
          }

          let throttle = chasingTarget || b.vehEscapeMode ? 1.0 : 0.84;
          let steer = THREE.MathUtils.clamp(angleDiff * 2.05, -1, 1);
          if (blockedAhead) {
            steer = angleDiff >= 0 ? 1 : -1;
            throttle = 0.45;
          }

          if (Math.abs(veh.speed) < 1.2) {
            b.vehStuckTimer += delta;
            if (b.vehStuckTimer > 0.75) {
              throttle = -0.85;
              steer = i % 2 === 0 ? 1 : -1;
            }
          } else {
            b.vehStuckTimer = Math.max(0, b.vehStuckTimer - delta * 2);
          }

          this.botVehicleInputs.set(veh.id, { throttle, steer, brake: false });
          continue;
        }
      }

      const isSniperBot = b.hasWeapon && WEAPONS[b.weaponId]?.category === 'sniper';
      const isClose =
        distToPlayer < 195 ||
        b.isGrappling ||
        b.wantsGrappleEscape ||
        (isSniperBot && distToPlayer < sniperSightRange + 15);
      const isMid = distToPlayer < 410;
      // IA mais barata no modo sobrevivência: médios a cada 4 ticks, distantes a cada 12
      const midStride = this.veryLow || this.weakMobile ? 4 : this.mobileLod ? 5 : 3;
      const farStride = this.veryLow || this.weakMobile ? 12 : this.mobileLod ? 12 : 6;
      if (!isClose) {
        const stride = isMid ? midStride : farStride;
        const bucket = i % stride;
        if (this.lodTick % stride !== bucket) continue;
      }
      const dt = isClose ? bDelta : Math.max(delta * (isMid ? midStride : farStride), bDelta);

      if (b.fireCooldown > 0) b.fireCooldown -= dt;
      if (b.fireAnimTimer > 0) b.fireAnimTimer = Math.max(0, b.fireAnimTimer - dt);
      if (b.lastHeardTimer > 0) b.lastHeardTimer -= dt;
      if (b.vehicleCooldown > 0) b.vehicleCooldown = Math.max(0, b.vehicleCooldown - dt);
      if (b.jumpCooldown > 0) b.jumpCooldown = Math.max(0, b.jumpCooldown - dt);
      if (b.slideCooldown > 0) b.slideCooldown = Math.max(0, b.slideCooldown - dt);
      if (b.grappleCooldown > 0) b.grappleCooldown = Math.max(0, b.grappleCooldown - dt);
      if (b.lootCooldown !== undefined && b.lootCooldown > 0) {
        b.lootCooldown = Math.max(0, b.lootCooldown - dt);
      }
      if (b.lootScanTimer !== undefined && b.lootScanTimer > 0) {
        b.lootScanTimer = Math.max(0, b.lootScanTimer - dt);
      }
      if (b.reengageTimer > 0) {
        b.reengageTimer = Math.max(0, b.reengageTimer - dt);
        if (b.reengageTimer <= 0) b.reengageThreatPos = null;
      }
      if (b.reloadTimer > 0) {
        b.reloadTimer -= dt;
        if (b.reloadTimer <= 0 && b.hasWeapon && WEAPONS[b.weaponId]) {
          b.ammoInMag = WEAPONS[b.weaponId].magSize;
        }
      }

      const inGas = zone.isOutsideZone(b.position.x, b.position.z);
      const distToNextCenter = Math.hypot(
        b.position.x - zone.nextCenter.x,
        b.position.z - zone.nextCenter.y
      );
      const distToCurCenter = Math.hypot(
        b.position.x - zone.currentCenter.x,
        b.position.z - zone.currentCenter.y
      );
      // Rotação antecipada inteligente para bots sobreviverem muito mais tempo ao gás
      const zoneClosingSoon =
        (zone.state === 'SHRINKING' || zone.timer <= 28) &&
        (distToNextCenter > zone.nextRadius * 0.86 || distToCurCenter > zone.currentRadius * 0.86);

      if (inGas) {
        b.hp -= zone.getCurrentDps() * dt;
        if (b.hp <= 0) {
          this.killBot(b, '', 'Zona de Gás', false, 'Gás Tóxico', false, params.onKill);
          continue;
        }
        if (!b.isGrappling) b.state = 'FLEE_GAS';
      } else if (
        zoneClosingSoon &&
        !b.isTeammate &&
        b.state !== 'ENGAGE' &&
        b.state !== 'HEAL' &&
        b.state !== 'GRAPPLE_ESCAPE'
      ) {
        b.state = 'FLEE_GAS';
      }

      if (b.smokeCooldown > 0) {
        b.smokeCooldown = Math.max(0, b.smokeCooldown - dt);
      }

      // Bots jogam granada de fumaça (Smoke) para proteger aliados nocauteados ou gravemente feridos!
      if (
        this.currentMode !== 'solo' &&
        b.smokeCharges > 0 &&
        b.smokeCooldown <= 0 &&
        !b.inVehicleId &&
        !b.isGrappling &&
        params.onBotThrowSmoke
      ) {
        let smokeTargetPos: THREE.Vector3 | null = null;
        if (
          b.teamId === playerTeamId &&
          playerAlive &&
          !this.particles.isPointInSmoke(playerPos)
        ) {
          // Cobre o jogador nocauteado (reanimação) ou gravemente ferido sob fogo
          if (playerDowned && distToPlayer >= 2 && distToPlayer <= 50) {
            smokeTargetPos = playerPos;
          } else if (playerHealth < 45 && distToPlayer >= 3 && distToPlayer <= 34) {
            smokeTargetPos = playerPos;
          }
        }
        if (!smokeTargetPos) {
          for (let k = 0; k < this.bots.length; k++) {
            const ally = this.bots[k];
            if (
              ally === b ||
              ally.teamId !== b.teamId ||
              ally.state === 'DEAD' ||
              ally.state === 'DYING' ||
              ally.state === 'PLANE' ||
              ally.state === 'PARACHUTE'
            ) {
              continue;
            }
            const allyDist = b.position.distanceTo(ally.position);
            if (allyDist < 4 || allyDist > 48) continue;
            if (ally.state === 'DOWNED' && !this.particles.isPointInSmoke(ally.position)) {
              smokeTargetPos = ally.position;
              break;
            }
            if (ally.hp < 45 && !this.particles.isPointInSmoke(ally.position)) {
              smokeTargetPos = ally.position;
              break;
            }
          }
        }
        if (smokeTargetPos) {
          this.tmpVec.copy(b.position);
          this.tmpVec.y += 1.5;
          params.onBotThrowSmoke(this.tmpVec, smokeTargetPos);
          b.smokeCharges--;
          b.smokeCooldown = 14 + Math.random() * 6;
        }
      }

      // Socorrista da equipe corre e reanima aliado nocauteado (jogador ou bot aliado) levando 5 segundos!
      const assignedTargetId = this.rescuerForBot.get(b.id) || null;
      if (assignedTargetId) {
        let targetPos: THREE.Vector3 | null = null;
        let targetBot: BotAgent | null = null;
        if (assignedTargetId === 'player' && playerAlive && playerDowned) {
          targetPos = playerPos;
        } else {
          targetBot = this.findDownedBotById(assignedTargetId);
          if (targetBot) targetPos = targetBot.position;
        }
        if (targetPos) {
          b.isGrappling = false;
          b.wantsGrappleEscape = false;
          b.isSliding = false;
          const distTarget = b.position.distanceTo(targetPos);
          if (
            b.smokeCharges > 0 &&
            b.smokeCooldown <= 0 &&
            distTarget >= 3.5 &&
            distTarget <= 46 &&
            !this.particles.isPointInSmoke(targetPos) &&
            params.onBotThrowSmoke
          ) {
            this.tmpVec.copy(b.position);
          this.tmpVec.y += 1.5;
            params.onBotThrowSmoke(this.tmpVec, targetPos);
            b.smokeCharges--;
            b.smokeCooldown = 15;
          }
          if (distTarget <= 3.4) {
            if (b.reviveTargetId !== assignedTargetId) {
              b.reviveTargetId = assignedTargetId;
              b.reviveTimer = 0;
            }
            b.reviveTimer += dt;
            b.currentSpeed = 0;
            b.yaw = Math.atan2(targetPos.x - b.position.x, targetPos.z - b.position.z);
            if (assignedTargetId === 'player') {
              beingRevivedInfo = {
                reviverName: b.name,
                progress: Math.min(1, b.reviveTimer / 5.0),
                remainingSec: Math.max(0, 5.0 - b.reviveTimer),
              };
            }
            if (b.reviveTimer >= 5.0) {
              if (assignedTargetId === 'player') {
                params.onRevivePlayer?.();
                beingRevivedInfo = null;
              } else if (targetBot) {
                targetBot.state = 'PATROL';
                targetBot.hp = 75;
                targetBot.bleedoutTimer = 45;
                targetBot.reviveTimer = 0;
                targetBot.reviveTargetId = null;
                targetBot.isGrounded = true;
                targetBot.velY = 0;
                targetBot.currentSpeed = 0;
                targetBot.walkPhase = 0;
                resetDownedOperatorAnimator(targetBot.rig, true);
              }
              b.reviveTimer = 0;
              b.reviveTargetId = null;
            }
          } else {
            b.reviveTimer = 0;
            b.reviveTargetId = null;
            this.moveBotToward(b, targetPos, 8.0, dt);
          }
          this.syncBotVisual(b, distToPlayer, dt);
          continue;
        }
      }
      b.reviveTimer = 0;
      b.reviveTargetId = null;

      // Fuga com Veículo próximo (Carro OU Helicóptero) quando quase morrendo (< 46 HP)
      if (
        !b.isTeammate &&
        !b.inVehicleId &&
        !b.isGrappling &&
        !b.isSwimming &&
        b.hp < 46 &&
        b.vehicleCooldown <= 0 &&
        params.vehicles
      ) {
        let escapeVeh: VehicleSystem['vehicles'][number] | null = null;
        if (b.targetEscapeVehId) {
          const existing = this.findEscapeVehicleById(b.targetEscapeVehId);
          if (existing && b.position.distanceToSquared(existing.position) < 68 * 68) {
            escapeVeh = existing;
          } else {
            b.targetEscapeVehId = null;
          }
        }
        if (!escapeVeh) {
          let bestEscapeSq = 58 * 58;
          for (let vIdx = 0; vIdx < params.vehicles.vehicles.length; vIdx++) {
            const v = params.vehicles.vehicles[vIdx];
            if (v.destroyed || v.driverId || v.passengerId || v.hp < v.maxHp * 0.28) continue;
            const dSq = b.position.distanceToSquared(v.position);
            // Pequena preferência por helicópteros para fuga rápida
            const scoreSq = v.type === 'helicopter' ? dSq * 0.75 : dSq;
            if (scoreSq < bestEscapeSq) {
              bestEscapeSq = scoreSq;
              escapeVeh = v;
            }
          }
          if (escapeVeh) b.targetEscapeVehId = escapeVeh.id;
        }

        if (escapeVeh) {
          const distVehSq = b.position.distanceToSquared(escapeVeh.position);
          if (distVehSq < 4.5 * 4.5) {
            escapeVeh.driverId = b.id;
            b.inVehicleId = escapeVeh.id;
            b.vehSeat = 'driver';
            b.vehEscapeMode = true;
            b.vehEscapeTimer = escapeVeh.type === 'helicopter' ? 8.5 + Math.random() * 3.5 : 6.5 + Math.random() * 3.0;
            b.vehStuckTimer = 0;
            b.targetEscapeVehId = null;
            b.wantsGrappleEscape = false;
            setSubtreeVisible(b.rig.group, false);
            b.meshVisible = false;
            activeBotDrivers++;
            continue;
          } else {
            // Corre desesperadamente até o carro/helicóptero para fugir!
            this.moveBotToward(b, escapeVeh.position, 8.2 * moveSpeedMult, dt, distToPlayer);
            this.syncBotVisual(b, distToPlayer, dt);
            continue;
          }
        }
      } else {
        b.targetEscapeVehId = null;
      }

      // Fuga com Gancho Tático quando está perto de morrer (< 46 HP) e sem veículo perto -> afasta-se, cura e volta pra atirar!
      const shouldEscapeNow =
        (b.wantsGrappleEscape || (b.hp < 46 && b.bandages > 0 && b.state === 'ENGAGE')) &&
        !b.isGrappling &&
        b.grappleCooldown <= 0 &&
        !b.inVehicleId &&
        b.state !== 'FLEE_GAS' &&
        b.state !== 'HEAL';

      if (shouldEscapeNow) {
        b.wantsGrappleEscape = false;
        const threatPos = this.resolveBotThreatPos(b, playerPos, playerAlive, params.creatures);
        const launched = this.tryBotGrappleEscape(b, threatPos, distToPlayer);
        if (!launched) {
          const awayX = b.position.x - threatPos.x;
          const awayZ = b.position.z - threatPos.z;
          const awayLen = Math.hypot(awayX, awayZ) || 1;
          b.targetPos.set(
            b.position.x + (awayX / awayLen) * 20,
            b.position.y,
            b.position.z + (awayZ / awayLen) * 20
          );
          b.reengageThreatPos = threatPos.clone();
          b.reengageTimer = 26;
          b.state = 'SEEK_COVER';
          b.stateTimer = 2.0;
        }
      } else if (
        b.hp < 62 &&
        b.bandages > 0 &&
        b.state !== 'FLEE_GAS' &&
        b.state !== 'HEAL' &&
        b.state !== 'SEEK_COVER' &&
        b.state !== 'GRAPPLE_ESCAPE'
      ) {
        if (b.state !== 'ENGAGE') {
          b.state = 'HEAL';
          b.stateTimer = healTime;
        } else if (b.hp < 44) {
          const threatPos = this.resolveBotThreatPos(b, playerPos, playerAlive, params.creatures);
          const awayX = b.position.x - threatPos.x;
          const awayZ = b.position.z - threatPos.z;
          const awayLen = Math.hypot(awayX, awayZ) || 1;
          const perpSign = i % 2 === 0 ? 1 : -1;
          b.targetPos.set(
            b.position.x + (awayX / awayLen) * 18 - (awayZ / awayLen) * 9 * perpSign,
            b.position.y,
            b.position.z + (awayZ / awayLen) * 18 + (awayX / awayLen) * 9 * perpSign
          );
          b.reengageThreatPos = threatPos.clone();
          b.reengageTimer = 26;
          if (b.isGrounded && !b.isSliding && b.slideCooldown <= 0) {
            this.triggerBotSlide(b, b.targetPos.x - b.position.x, b.targetPos.z - b.position.z, distToPlayer);
          }
          b.state = 'SEEK_COVER';
          b.stateTimer = 2.1;
        }
      }

      // === ESTADO DE FUGA COM GANCHO TÁTICO (GRAPPLE_ESCAPE) ===
      if (b.state === 'GRAPPLE_ESCAPE' && b.isGrappling) {
        b.grappleTimer += dt;
        const toAnchor = this.tmpVec.subVectors(b.grappleAnchor, b.position);
        const distAnchor = toAnchor.length();
        if (distAnchor <= 2.6 || b.grappleTimer >= 2.25) {
          b.isGrappling = false;
          b.velY = 2.0;
          const supY = this.world.getSupportY(b.position.x, b.position.z, b.position.y);
          if (b.position.y < supY) b.position.y = supY;
          if (distToPlayer < 160 && b.meshVisible) {
            this.particles.spawnDustBurst(b.position, 5);
          }
          // Chegou em segurança após usar o gancho -> agacha e cura imediatamente!
          b.state = b.bandages > 0 && b.hp < 82 ? 'HEAL' : 'PATROL';
          b.stateTimer = b.state === 'HEAL' ? healTime : 3.0;
        } else {
          toAnchor.divideScalar(distAnchor);
          const pullSpeed = 29.5;
          const arcLift = Math.min(4.2, distAnchor * 0.14) + 1.3;
          b.velocity.x = THREE.MathUtils.damp(b.velocity.x, toAnchor.x * pullSpeed, 14, dt);
          b.velocity.y = THREE.MathUtils.damp(b.velocity.y, toAnchor.y * pullSpeed + arcLift, 14, dt);
          b.velocity.z = THREE.MathUtils.damp(b.velocity.z, toAnchor.z * pullSpeed, 14, dt);
          b.position.addScaledVector(b.velocity, dt);
          this.world.resolveCircleCollisions(b.position, 0.48, 1.75, 0.52);
          const supY = this.world.getSupportY(b.position.x, b.position.z, b.position.y);
          if (b.position.y < supY) b.position.y = supY;
          b.yaw = Math.atan2(toAnchor.x, toAnchor.z);
          b.isGrounded = false;
          b.currentSpeed = pullSpeed;

          // Exibe cabo e garra 3D do gancho do bot para o jogador acompanhar a fuga!
          if (distToPlayer < 245 && this.botGrapplePoolUsed < this.botGrapplePool.length) {
            const slot = this.botGrapplePool[this.botGrapplePoolUsed++];
            const fwdX = Math.sin(b.yaw);
            const fwdZ = Math.cos(b.yaw);
            this.tmpGrappleHand.set(
              b.position.x + fwdX * 0.35,
              b.position.y + 1.32,
              b.position.z + fwdZ * 0.35
            );
            const len = Math.max(0.25, this.tmpGrappleHand.distanceTo(b.grappleAnchor));
            slot.cableMat.color.setHex(b.grappleIsTree ? 0x10b981 : 0xf59e0b);
            slot.cableMat.emissive.setHex(b.grappleIsTree ? 0x064e3b : 0x78350f);
            slot.cable.position.copy(this.tmpGrappleHand).lerp(b.grappleAnchor, 0.5);
            slot.cable.lookAt(b.grappleAnchor);
            slot.cable.scale.set(1, 1, len);
            slot.cable.visible = true;
            slot.claw.position.copy(b.grappleAnchor);
            slot.claw.lookAt(this.tmpGrappleHand);
            slot.claw.visible = true;
          }
        }
        this.syncBotVisual(b, distToPlayer, dt);
        continue;
      }

      let movedThisTick = false;

      // Coesao de esquadrao: bots do mesmo time nao se afastam alem de 30 m.
      let _mateX = 0, _mateZ = 0, _bestD2 = Infinity, _hasMate = false;
      if (b.state === 'PATROL') {
        for (let _k = 0; _k < this.bots.length; _k++) {
          const _o = this.bots[_k];
          if (_o === b || _o.teamId !== b.teamId) continue;
          if (_o.state === 'DEAD' || _o.state === 'DYING' || _o.state === 'DOWNED') continue;
          const _d2 = (_o.position.x - b.position.x) ** 2 + (_o.position.z - b.position.z) ** 2;
          if (_d2 < _bestD2) { _bestD2 = _d2; _mateX = _o.position.x; _mateZ = _o.position.z; _hasMate = true; }
        }
      }
      if (b.state === 'PATROL' && _hasMate && Math.sqrt(_bestD2) > 30) {
        this.tmpMoveTarget.set(_mateX, b.position.y, _mateZ);
        movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 6.2 * moveSpeedMult, dt);
      } else if (b.state === 'HEAL') {
        b.stateTimer -= dt;
        b.currentSpeed = 0;
        const supY = this.world.getSupportY(b.position.x, b.position.z, b.position.y);
        this.updateBotWaterState(b, supY);
        if (b.isSwimming) {
          b.position.y = THREE.MathUtils.damp(b.position.y, WATER_LEVEL - 1.12, 6.5, dt);
          if (b.position.y < supY) b.position.y = supY;
          b.velY = 0;
          b.isGrounded = false;
          b.swimPhase += dt * 2.6;
        } else if (!b.isGrounded || b.position.y > supY + 0.1) {
          b.velY -= 21 * dt;
          b.position.y += b.velY * dt;
          if (b.position.y <= supY + 0.04) {
            b.position.y = supY;
            b.velY = 0;
            b.isGrounded = true;
          }
        }
        if (b.stateTimer <= 0) {
          b.bandages = Math.max(0, b.bandages - 1);
          b.hp = Math.min(b.maxHp, b.hp + 58);
          b.armor = Math.min(150, b.armor + 45);
          if (b.hasWeapon && WEAPONS[b.weaponId]) {
            b.ammoInMag = WEAPONS[b.weaponId].magSize;
            b.reloadTimer = 0;
          }
          // Se ainda estiver abaixo de 78 HP e tiver mais cura, aplica mais uma cura rápida
          if (b.hp < 78 && b.bandages > 0) {
            b.stateTimer = healTime * 0.68;
          } else {
            // Curado! Volta imediatamente para confrontar e atirar no inimigo que quase o matou
            if (b.reengageThreatPos && b.reengageTimer > 0) {
              if (
                b.targetEnemyId === 'player' &&
                playerAlive &&
                b.teamId !== playerTeamId &&
                distToPlayer < 210
              ) {
                const flankAng = (i % 2 === 0 ? 1 : -1) * 0.65;
                b.reengageThreatPos.set(
                  playerPos.x + Math.cos(flankAng) * 14,
                  playerPos.y,
                  playerPos.z + Math.sin(flankAng) * 14
                );
              }
              b.lastHeardThreatPos = b.reengageThreatPos.clone();
              b.lastHeardTimer = 22;
              b.targetPos.copy(b.reengageThreatPos);
            }
            b.state = 'PATROL';
            b.stateTimer = 8;
          }
        }
        this.syncBotVisual(b, distToPlayer, dt);
        continue;
      }

      if (b.state === 'FLEE_GAS') {
        const safeGoalX = zone.nextCenter.x + ((i % 7) - 3) * 8;
        const safeGoalZ = zone.nextCenter.y + (((i * 3) % 7) - 3) * 8;
        const dSafe = Math.hypot(safeGoalX - b.position.x, safeGoalZ - b.position.z);
        if (!inGas && dSafe < zone.nextRadius * 0.68) {
          b.state = 'PATROL';
        } else {
          this.tmpGoal.set(safeGoalX, 0, safeGoalZ);
          const wp = isClose ? this.findNextWaypointAStar(b.position, this.tmpGoal) : this.tmpGoal;
          movedThisTick = this.moveBotToward(b, wp, 7.8 * moveSpeedMult, dt);
        }
      } else {
        const enemy = b.hasWeapon
          ? this.findVisibleEnemy(b, sightRange, sniperSightRange, playerPos, playerTeamId, playerAlive)
          : null;

        const nearCreature =
          b.hasWeapon && params.creatures && (isClose || (i + this.lodTick) % 2 === 0)
            ? this.findPriorityCreature(b, params.creatures, diffProfile.creatureRange, isClose)
            : null;

        const creatureDistSq = nearCreature
          ? b.position.distanceToSquared(nearCreature.position)
          : Infinity;
        const creatureIsImmediateThreat =
          nearCreature !== null &&
          (creatureDistSq < 18 * 18 ||
            (nearCreature.spec.isMonster && creatureDistSq < 36 * 36) ||
            (b.targetEnemyId?.startsWith('crt_') && creatureDistSq < 34 * 34));

        if (enemy && !creatureIsImmediateThreat) {
          if (b.state !== 'ENGAGE') {
            b.state = 'ENGAGE';
            b.reactionTimer = enemy.isPlayer ? reactionDelay * 0.72 : reactionDelay;
          }
          b.targetEnemyId = enemy.id;
          b.reactionTimer = Math.max(0, b.reactionTimer - dt);

          const toEnemy = this.tmpVec.subVectors(enemy.pos, b.position);
          const dist = toEnemy.length();
          b.yaw = Math.atan2(toEnemy.x, toEnemy.z);

          const wDef = WEAPONS[b.weaponId] || WEAPONS.m4a1_carbine;
          // Snipers mantêm posição longa (115-175m) e atiram de longe sem avançar cegamente!
          const idealRange =
            wDef.category === 'shotgun'
              ? 14
              : wDef.category === 'sniper'
                ? 135
                : wDef.category === 'smg'
                  ? 22
                  : 38;
          if (dist > idealRange + 14 && wDef.category !== 'sniper') {
            // Slide tático Warzone ao avançar agressivamente para confrontar o alvo
            if (b.isGrounded && !b.isSliding && b.slideCooldown <= 0 && b.currentSpeed > 4.0 && Math.random() < (difficulty === 'hard' ? 0.65 : 0.38) * dt) {
              this.triggerBotSlide(b, toEnemy.x, toEnemy.z, distToPlayer);
            }
            movedThisTick = this.moveBotToward(b, enemy.pos, 6.8 * moveSpeedMult, dt);
          } else if (wDef.category === 'sniper' && dist > 70) {
            // Sniper faz micro-strafe lateral para mirar com precisão de longa distância
            this.tmpStrafe.set(-toEnemy.z, 0, toEnemy.x).normalize();
            const dirSign = Math.floor(params.elapsed * 0.55 + i) % 2 === 0 ? 1 : -1;
            this.tmpMoveTarget.copy(b.position).addScaledVector(this.tmpStrafe, dirSign * 2.2);
            movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 2.2 * moveSpeedMult, dt);
          } else if (dist < idealRange * 0.42) {
            this.tmpMoveTarget.copy(b.position).addScaledVector(toEnemy.normalize(), -10);
            movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 4.9 * moveSpeedMult, dt);
          } else {
            this.tmpStrafe.set(-toEnemy.z, 0, toEnemy.x).normalize();
            const dirSign = Math.floor(params.elapsed * (difficulty === 'hard' ? 1.45 : 0.8) + i) % 2 === 0 ? 1 : -1;
            this.tmpMoveTarget.copy(b.position).addScaledVector(this.tmpStrafe, dirSign * 3);
            // Pulo evasivo (jump-shot) ou slide lateral em troca de tiros
            if (b.isGrounded && !b.isSliding) {
              const agilityChance = difficulty === 'hard' ? 0.65 : difficulty === 'normal' ? 0.38 : 0.16;
              const r = Math.random();
              if (b.slideCooldown <= 0 && r < agilityChance * 0.55 * dt) {
                this.triggerBotSlide(b, this.tmpStrafe.x * dirSign, this.tmpStrafe.z * dirSign, distToPlayer);
              } else if (b.jumpCooldown <= 0 && r < agilityChance * dt) {
                b.velY = 6.9;
                b.isGrounded = false;
                b.jumpCooldown = 2.4 + Math.random() * 2.2;
              }
            }
            movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 4.1 * moveSpeedMult, dt);
          }

          if (b.reactionTimer <= 0 && b.fireCooldown <= 0 && b.reloadTimer <= 0) {
            this.botFire(
              b,
              enemy,
              accJitter,
              botDmgScale,
              diffProfile.cooldownMult,
              diffProfile.maxCap,
              diffProfile.headshotChance,
              distToPlayer,
              playerInVehicle,
              playerVehicleSpeed,
              params.onPlayerHit,
              params.onKill,
              params.onFireDot,
              params.onBotExplosion
            );
          }
        } else if (nearCreature && params.creatures) {
          if (b.state !== 'ENGAGE') {
            b.state = 'ENGAGE';
            b.reactionTimer = reactionDelay * 0.45;
          }
          b.targetEnemyId = nearCreature.id;
          b.reactionTimer = Math.max(0, b.reactionTimer - dt);

          const toC = this.tmpVec.subVectors(nearCreature.position, b.position);
          const distC = toC.length();
          b.yaw = Math.atan2(toC.x, toC.z);

          // Kiting ao ser investido, avanço tático para caçar monstros/animais à distância
          if (distC < 12.5 && distC > 0.1) {
            const dirSign = (i + Math.floor(params.elapsed * 0.9)) % 2 === 0 ? 1 : -1;
            this.tmpStrafe.set(-toC.z, 0, toC.x).normalize();
            this.tmpMoveTarget
              .copy(b.position)
              .addScaledVector(toC.normalize(), -7.5)
              .addScaledVector(this.tmpStrafe, dirSign * 3.2);
            movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 6.5 * moveSpeedMult, dt);
          } else if (distC > 26) {
            movedThisTick = this.moveBotToward(b, nearCreature.position, 5.6 * moveSpeedMult, dt);
          } else if (distC > 0.1) {
            const dirSign = (i + Math.floor(params.elapsed * 0.7)) % 2 === 0 ? 1 : -1;
            this.tmpStrafe.set(-toC.z, 0, toC.x).normalize();
            this.tmpMoveTarget.copy(b.position).addScaledVector(this.tmpStrafe, dirSign * 4);
            movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 4.2 * moveSpeedMult, dt);
          }

          if (b.reactionTimer <= 0 && b.fireCooldown <= 0 && b.reloadTimer <= 0) {
            this.botFireCreature(
              b,
              nearCreature,
              params.creatures,
              accJitter,
              botDmgScale,
              diffProfile.cooldownMult,
              diffProfile.creatureHitChance,
              diffProfile.headshotChance,
              distToPlayer,
              params.onKill,
              params.onFireDot
            );
          }
        } else {
          if (b.state === 'ENGAGE') {
            b.state = b.hasWeapon ? 'PATROL' : 'LOOT';
            b.stateTimer = 4;
          }

          if (b.isTeammate && b.orderedLootId) {
            const ordered = this.loot.items.find((it) => it.id === b.orderedLootId && !it.pickedUp);
            if (!ordered) {
              b.orderedLootId = null;
            } else {
              const dSq = b.position.distanceToSquared(ordered.position);
              if (dSq > 2.2 * 2.2) {
                movedThisTick = this.moveBotToward(b, ordered.position, 6.9, dt);
              } else {
                this.botPickupOrderedLoot(b, ordered);
                b.orderedLootId = null;
                b.state = 'PATROL';
                b.stateTimer = 4;
                movedThisTick = true;
              }
            }
          } else if (b.isTeammate && playerAlive && b.hasWeapon) {
            const allyIdx = b.id === 'bot_0' ? 0 : b.id === 'bot_1' ? 1 : 2;
            const formAng = (-2.1 + allyIdx * 2.1);
            const offX = Math.cos(formAng) * 4.5;
            const offZ = Math.sin(formAng) * 4.5;
            if (pingPos && Math.hypot(pingPos.x - playerPos.x, pingPos.z - playerPos.z) < 85 && distToPlayer < 45) {
              const dPing = Math.hypot(pingPos.x + offX * 0.5 - b.position.x, pingPos.z + offZ * 0.5 - b.position.z);
              if (dPing > 4.5) {
                this.tmpMoveTarget.set(pingPos.x + offX * 0.5, playerPos.y, pingPos.z + offZ * 0.5);
                movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 7.4, dt);
              }
            } else if (distToPlayer > 11.5) {
              this.tmpMoveTarget.set(playerPos.x + offX, playerPos.y, playerPos.z + offZ);
              movedThisTick = this.moveBotToward(b, this.tmpMoveTarget, 7.4, dt);
            }
          } else if (b.state === 'LOOT' || !b.hasWeapon) {
            if (this.updateBotContainerLoot(b, dt, isClose)) {
              movedThisTick = true;
            } else {
            let nearestLoot: THREE.Vector3 | null = null;
            let bestDSq = 55 * 55;
            const nowMs = performance.now();
            if (isClose) {
              // Varre os itens no máximo a cada 0,22 s e guarda o alvo. Antes cada bot em
              // LOOT percorria os ~600 itens do mapa em TODO frame.
              if (!b.lootItemScanAt || nowMs - b.lootItemScanAt >= 220) {
                b.lootItemScanAt = nowMs;
                b.lootItemX = undefined;
                b.lootItemY = undefined;
                b.lootItemZ = undefined;
                for (let l = 0; l < this.loot.items.length; l++) {
                  const it = this.loot.items[l];
                  if (it.pickedUp) continue;
                  if (it.dropProtectedUntilMs && nowMs < it.dropProtectedUntilMs) continue;
                  if (!b.hasWeapon && it.kind !== 'weapon') continue;
                  if (b.hasWeapon && it.kind === 'weapon') continue;
                  const ldSq = b.position.distanceToSquared(it.position);
                  if (ldSq < bestDSq) {
                    bestDSq = ldSq;
                    b.lootItemX = it.position.x;
                    b.lootItemY = it.position.y;
                    b.lootItemZ = it.position.z;
                  }
                }
              }
              if (nearestLoot === null && b.lootItemX !== undefined) {
                nearestLoot = this.tmpLootTarget.set(b.lootItemX, b.lootItemY ?? 0, b.lootItemZ ?? 0);
                bestDSq = b.position.distanceToSquared(nearestLoot);
              }
            }
            if (nearestLoot) {
              if (bestDSq < 2.6 * 2.6) {
                const grabbed = this.findGrabbableItem(b, nowMs);
                if (grabbed) {
                  if (grabbed.kind === 'weapon' && grabbed.weapon) {
                    this.equipBotWeapon(b, grabbed.weapon.defId, RARITY_DAMAGE_MULT[grabbed.rarity]);
                    b.state = 'PATROL';
                  } else if (grabbed.kind === 'consumable') {
                    if (grabbed.consumableType === 'armor_plate') b.armor = Math.min(150, b.armor + 50);
                    else b.bandages++;
                  }
                  this.loot.consumeItem(grabbed);
                }
              } else {
                movedThisTick = this.moveBotToward(b, nearestLoot, 6.8, dt);
              }
            } else {
              b.stateTimer -= dt;
              if (b.stateTimer <= 0 && !b.hasWeapon) {
                if (isClose) {
                  const ang = Math.random() * Math.PI * 2;
                  b.targetPos.set(b.position.x + Math.cos(ang) * 40, 0, b.position.z + Math.sin(ang) * 40);
                  b.stateTimer = 4;
                } else {
                  const fallbackPool =
                    difficulty === 'hard'
                      ? [
                          'm4a1_carbine', 'ak47_iron', 'scar_h', 'aug_bullpup', 'm13_stealth',
                          'fal_tactical', 'mp5_spec', 'kar98k_marksman', 'ax50_heavy', 'dragunov_svd',
                        ]
                      : difficulty === 'normal'
                        ? [
                            'mp5_spec', 'm4a1_carbine', 'ak47_iron', 'r9_0_breacher', 'bizon_pp19',
                            'famas_fr', 'kar98k_marksman', 'm24_scout', 'dragunov_svd',
                          ]
                        : [
                            'x16_tactical', 'mp5_spec', 'm4a1_carbine', 'r9_0_breacher',
                            'uzi_pro', 'kar98k_marksman', 'm24_scout',
                          ];
                  const fallback = fallbackPool[Math.floor(Math.random() * fallbackPool.length)];
                  this.equipBotWeapon(
                    b,
                    fallback,
                    difficulty === 'hard' ? RARITY_DAMAGE_MULT.rare : RARITY_DAMAGE_MULT.common
                  );
                  b.state = 'PATROL';
                }
              } else {
                movedThisTick = this.moveBotToward(b, b.targetPos, 6.2 * moveSpeedMult, dt);
              }
            }
            }
          } else if (b.state === 'SEEK_COVER') {
            b.stateTimer -= dt;
            movedThisTick = this.moveBotToward(b, b.targetPos, 7.2 * moveSpeedMult, dt);
            if (b.stateTimer <= 0) b.state = 'HEAL';
          } else {
            // Patrulhando: se houver baú/caixa por perto, o bot desvia para saquear
            this.beginBotContainerLoot(b, isClose);
            // Busca e embarca em veículos livres próximos (carros ou helicóptero!) para patrulhar, atropelar ou escapar
            let boardedVehicle = false;
            if (
              params.vehicles &&
              b.vehicleCooldown <= 0 &&
              b.hasWeapon &&
              !b.isTeammate &&
              !b.isSwimming &&
              b.hp > 38 &&
              activeBotDrivers < 8 &&
              (i + this.lodTick) % 3 === 0
            ) {
              const maxSearchSq = 44 * 44;
              let bestVeh: VehicleSystem['vehicles'][number] | null = null;
              let bestVehSq = maxSearchSq;
              for (let vIdx = 0; vIdx < params.vehicles.vehicles.length; vIdx++) {
                const v = params.vehicles.vehicles[vIdx];
                if (v.destroyed || v.driverId || v.passengerId || v.hp < v.maxHp * 0.35) continue;
                const dSq = b.position.distanceToSquared(v.position);
                if (dSq < bestVehSq) {
                  bestVehSq = dSq;
                  bestVeh = v;
                }
              }
              if (bestVeh) {
                if (bestVehSq < 4.2 * 4.2) {
                  bestVeh.driverId = b.id;
                  b.inVehicleId = bestVeh.id;
                  b.vehSeat = 'driver';
                  b.vehEscapeMode = bestVeh.type === 'helicopter';
                  b.vehEscapeTimer = bestVeh.type === 'helicopter' ? 10.5 + Math.random() * 4 : 0;
                  b.vehStuckTimer = 0;
                  setSubtreeVisible(b.rig.group, false);
                  b.meshVisible = false;
                  activeBotDrivers++;
                  boardedVehicle = true;
                } else {
                  movedThisTick = this.moveBotToward(b, bestVeh.position, 7.4 * moveSpeedMult, dt, distToPlayer);
                  boardedVehicle = true;
                }
              }
            }

            if (!boardedVehicle) {
              b.stateTimer -= dt;
              if (b.reengageThreatPos && b.reengageTimer > 0) {
                const wp = isClose
                  ? this.findNextWaypointAStar(b.position, b.reengageThreatPos)
                  : b.reengageThreatPos;
                movedThisTick = this.moveBotToward(b, wp, 7.2 * moveSpeedMult, dt);
                if (b.position.distanceToSquared(b.reengageThreatPos) < 14 * 14) {
                  b.reengageThreatPos = null;
                  b.reengageTimer = 0;
                }
              } else if (chaseHeard && b.lastHeardThreatPos && b.lastHeardTimer > 0) {
                movedThisTick = this.moveBotToward(b, b.lastHeardThreatPos, 6.6 * moveSpeedMult, dt);
              } else {
                if (b.stateTimer <= 0 || b.position.distanceToSquared(b.targetPos) < 12 * 12) {
                  b.stateTimer = 7 + Math.random() * 7;
                  if (this.tdmArena) {
                    // TDM: patrulha só dentro da arena pequena, gravitando pelo centro
                    const ang = Math.random() * Math.PI * 2;
                    const rad = Math.random() * this.tdmArena.radius;
                    b.targetPos.set(
                      this.tdmArena.x + Math.cos(ang) * rad,
                      0,
                      this.tdmArena.z + Math.sin(ang) * rad
                    );
                  } else {
                    const ang = Math.random() * Math.PI * 2;
                    const rad = Math.random() * zone.currentRadius * 0.86;
                    b.targetPos.set(
                      zone.currentCenter.x + Math.cos(ang) * rad,
                      0,
                      zone.currentCenter.y + Math.sin(ang) * rad
                    );
                  }
                }
                const wp = isClose ? this.findNextWaypointAStar(b.position, b.targetPos) : b.targetPos;
                movedThisTick = this.moveBotToward(b, wp, 5.4 * moveSpeedMult, dt);
              }
            }
          }
        }
      }

      if (!movedThisTick) {
        if (b.isSliding) {
          movedThisTick = this.moveBotToward(b, b.position, 0, dt);
        } else {
          const supY = this.world.getSupportY(b.position.x, b.position.z, b.position.y);
          this.updateBotWaterState(b, supY);
          if (b.isSwimming) {
            b.position.y = THREE.MathUtils.damp(b.position.y, WATER_LEVEL - 1.12, 6.5, dt);
            if (b.position.y < supY) b.position.y = supY;
            b.velY = 0;
            b.isGrounded = false;
            b.swimPhase += dt * 2.6;
          } else if (!b.isGrounded) {
            b.velY -= 21 * dt;
            b.position.y += b.velY * dt;
            if (b.position.y <= supY + 0.04 && b.velY <= 0) {
              b.position.y = supY;
              this.resolveQuakeFall(b, -b.velY);
              b.velY = 0;
              b.isGrounded = true;
            }
          }
          b.currentSpeed = THREE.MathUtils.damp(b.currentSpeed, 0, 12, dt);
        }
      }
      this.syncBotVisual(b, distToPlayer, dt);
    }
    params.onBeingRevived?.(beingRevivedInfo);
  }

  /**
   * Bots saqueiam baús/caixas de morte próximos: dinheiro vai para o bolso acumulado,
   * arma/armadura/bandagens são aplicadas na hora. A caixa é consumida sem espalhar itens.
   */
  private beginBotContainerLoot(b: BotAgent, isClose: boolean): boolean {
    // TDM: sem saque — os bots nascem armados e a partida é só combate
    if (this.tdmArena) return false;
    if (!isClose) return false;
    if ((b.lootCooldown ?? 0) > 0) return false;
    if (b.lootScanTimer !== undefined && b.lootScanTimer > 0) return false;
    b.lootScanTimer = 1.2 + Math.random() * 1.4;
    if (b.state === 'ENGAGE' || b.state === 'DOWNED') return false;

    let best: (typeof this.loot.containers)[number] | null = null;
    let bestSq = 34 * 34;
    // Consulta espacial (só as caixas das células próximas) em vez de varrer todas.
    const nearContainers = this.loot.queryContainersNear(b.position.x, b.position.z, 34);
    for (let i = 0; i < nearContainers.length; i++) {
      const c = nearContainers[i];
      // Ignora airdrops ainda voando/descendo (só o airdrop pode estar alto no ar)
      if (c.type === 'airdrop' && c.position.y > groundHeightAt(c.position.x, c.position.z) + 3.2) continue;
      const dSq = b.position.distanceToSquared(c.position);
      if (dSq < bestSq) {
        bestSq = dSq;
        best = c;
      }
    }
    if (!best) return false;
    b.lootContainerId = best.id;
    b.state = 'LOOT';
    b.stateTimer = 7;
    return true;
  }

  /** Executa o deslocamento até a caixa e o saque; retorna true se tratou o movimento do tick */
  private updateBotContainerLoot(b: BotAgent, dt: number, isClose: boolean): boolean {
    if (b.lootContainerId) {
      const c = this.loot.getContainerById(b.lootContainerId);
      if (!c || c.opened) {
        b.lootContainerId = null;
        b.lootCooldown = 2 + Math.random() * 3;
        return false;
      }
      const dSq = b.position.distanceToSquared(c.position);
      if (dSq > 3.1 * 3.1) {
        this.moveBotToward(b, c.position, 6.6, dt);
        return true;
      }
      const looted = this.loot.botLootContainer(c);
      b.cash = (b.cash ?? 0) + looted.cash;
      if (looted.weaponDefId) {
        const rank = { common: 0, rare: 1, epic: 2, legendary: 3 } as const;
        const newRank = rank[looted.weaponRarity ?? 'common'];
        const curDef = b.hasWeapon ? WEAPONS[b.weaponId] : null;
        const curRank = curDef
          ? curDef.category === 'sniper' || curDef.category === 'lmg'
            ? 2
            : curDef.category === 'assault'
              ? 1
              : 0
          : -1;
        if (!b.hasWeapon || newRank > curRank) {
          this.equipBotWeapon(
            b,
            looted.weaponDefId,
            RARITY_DAMAGE_MULT[looted.weaponRarity ?? 'common']
          );
        }
      }
      if (looted.armorPlates > 0) b.armor = Math.min(150, b.armor + looted.armorPlates * 50);
      if (looted.bandages > 0) b.bandages += looted.bandages;
      if (b.meshVisible) {
        const chestDist = Math.hypot(
          c.position.x - this.lastPlayerPosX,
          c.position.z - this.lastPlayerPosZ
        );
        this.audio.playChestOpen(c.rarity, c.position, chestDist);
        if (looted.cash > 0) this.audio.playCashPickup(c.position, chestDist);
        this.particles.spawnDustBurst(c.position, 3);
      }
      b.lootContainerId = null;
      b.lootCooldown = 3.5 + Math.random() * 4;
      b.state = 'PATROL';
      b.stateTimer = 4;
      return true;
    }
    this.beginBotContainerLoot(b, isClose);
    return false;
  }

  private updateBotWaterState(b: BotAgent, supportY: number): void {
    const waterDepth = WATER_LEVEL - supportY;
    const inWaterNow = supportY < WATER_LEVEL - 0.15 && b.position.y <= WATER_LEVEL + 0.15;
    const swimmingNow = inWaterNow && waterDepth > 0.65 && b.position.y <= WATER_LEVEL - 0.35;
    b.isInWater = inWaterNow;
    b.isSwimming = swimmingNow;
    if (inWaterNow && b.isSliding) {
      b.isSliding = false;
    }
  }

  private resolveBotThreatPos(
    b: BotAgent,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    creatures?: CreatureSystem
  ): THREE.Vector3 {
    if (b.targetEnemyId === 'player' && playerAlive) {
      return playerPos;
    }
    if (b.targetEnemyId?.startsWith('crt_') && creatures) {
      for (let i = 0; i < creatures.creatures.length; i++) {
        const c = creatures.creatures[i];
        if (c.id === b.targetEnemyId && c.alive) return c.position;
      }
    }
    if (b.targetEnemyId) {
      for (let i = 0; i < this.bots.length; i++) {
        const other = this.bots[i];
        if (other.id === b.targetEnemyId && other.state !== 'DEAD' && other.state !== 'DYING') {
          return other.position;
        }
      }
    }
    if (b.lastHeardThreatPos) return b.lastHeardThreatPos;
    return playerPos;
  }

  /** Dispara o Gancho Tático do bot para fugir de uma ameaça quando está perto de morrer */
  private tryBotGrappleEscape(b: BotAgent, threatPos: THREE.Vector3, distToPlayer: number): boolean {
    if (b.isInWater || b.isSwimming || b.inVehicleId) return false;
    let awayX = b.position.x - threatPos.x;
    let awayZ = b.position.z - threatPos.z;
    const awayLen = Math.hypot(awayX, awayZ);
    if (awayLen > 0.1) {
      awayX /= awayLen;
      awayZ /= awayLen;
    } else {
      awayX = -Math.sin(b.yaw);
      awayZ = -Math.cos(b.yaw);
    }

    const baseAwayYaw = Math.atan2(awayX, awayZ);
    const eyeOrigin = this.tmpLosStart.set(b.position.x, b.position.y + 1.45, b.position.z);
    const yawOffsets = [0, 0.42, -0.42, 0.85, -0.85, 1.25, -1.25];
    const pitches = [0.28, 0.12, 0.48];

    let bestAnchor: THREE.Vector3 | null = null;
    let bestScore = -Infinity;
    let bestIsTree = false;
    const botDistToThreat = Math.hypot(b.position.x - threatPos.x, b.position.z - threatPos.z);

    for (let yIdx = 0; yIdx < yawOffsets.length; yIdx++) {
      const ang = baseAwayYaw + yawOffsets[yIdx];
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);
      for (let pIdx = 0; pIdx < pitches.length; pIdx++) {
        const pitch = pitches[pIdx];
        const cosP = Math.cos(pitch);
        this.tmpGrappleRay.set(sinA * cosP, Math.sin(pitch), cosA * cosP).normalize();
        const hit = this.world.raycastGrapple(eyeOrigin, this.tmpGrappleRay, 64);
        if (!hit.hit || hit.distance < 15 || hit.distance > 64) continue;
        if (hit.point.y < WATER_LEVEL + 0.5) continue;

        const newDistToThreat = Math.hypot(hit.point.x - threatPos.x, hit.point.z - threatPos.z);
        const gain = newDistToThreat - botDistToThreat;
        if (gain < 6) continue;

        const heightBonus = Math.max(0, hit.point.y - b.position.y) * 1.6;
        const treeBonus = hit.isTree ? 6 : 0;
        const score = gain * 1.4 + hit.distance * 0.45 + heightBonus + treeBonus;
        if (score > bestScore) {
          bestScore = score;
          bestAnchor = hit.point.clone();
          bestIsTree = hit.isTree;
        }
      }
    }

    // Fallback em terreno aberto sem prédios/árvores atrás: ancora gancho no terreno elevado na direção de fuga
    if (!bestAnchor) {
      const escapeDist = 36 + Math.random() * 14;
      const fx = THREE.MathUtils.clamp(b.position.x + awayX * escapeDist, -MAP_HALF + 45, MAP_HALF - 45);
      const fz = THREE.MathUtils.clamp(b.position.z + awayZ * escapeDist, -MAP_HALF + 45, MAP_HALF - 45);
      const fy = groundHeightAt(fx, fz);
      if (fy >= WATER_LEVEL + 0.4) {
        bestAnchor = new THREE.Vector3(fx, fy + 1.8, fz);
        bestIsTree = false;
      } else {
        return false;
      }
    }

    b.state = 'GRAPPLE_ESCAPE';
    b.isGrappling = true;
    b.isSliding = false;
    b.isGrounded = false;
    b.grappleAnchor.copy(bestAnchor);
    b.grappleTimer = 0;
    b.grappleCooldown = 14 + Math.random() * 5;
    b.grappleIsTree = bestIsTree;
    b.reengageThreatPos = threatPos.clone();
    b.reengageTimer = 28;
    b.velocity.set(awayX * 14, 6.2, awayZ * 14);
    b.yaw = Math.atan2(bestAnchor.x - b.position.x, bestAnchor.z - b.position.z);

    if (distToPlayer < 105) {
      this.audio.playGrapple(bestIsTree, distToPlayer, b.position);
      if (b.meshVisible) {
        this.particles.spawnDustBurst(b.position, 6);
      }
    }
    return true;
  }

  private triggerBotSlide(b: BotAgent, dirX: number, dirZ: number, distToPlayer: number): void {
    if (b.isInWater || b.isSwimming) return;
    const len = Math.hypot(dirX, dirZ);
    if (len < 0.01) return;
    b.isSliding = true;
    b.slideTimer = 0.58;
    b.slideCooldown = 3.4 + Math.random() * 2.4;
    b.slideDirX = dirX / len;
    b.slideDirZ = dirZ / len;
    if (distToPlayer < 160 && b.meshVisible) {
      this.particles.spawnDustBurst(b.position, 4);
    }
  }

  private isWallBlockingAt(x: number, z: number, refY: number): boolean {
    const near = this.world.queryNear(x, z, 0.72);
    for (let i = 0; i < near.length; i++) {
      const box = near[i];
      if (box.isRamp) continue;
      if (refY + 1.55 > box.minY && refY + 0.42 < box.maxY) {
        if (x >= box.minX - 0.52 && x <= box.maxX + 0.52 && z >= box.minZ - 0.52 && z <= box.maxZ + 0.52) {
          return true;
        }
      }
    }
    return false;
  }

  private unstuckBotFromBuilding(b: BotAgent): void {
    const radii = [2.2, 3.8, 5.8, 8.5, 12.0, 16.5];
    for (let rIdx = 0; rIdx < radii.length; rIdx++) {
      const r = radii[rIdx];
      for (let aIdx = 0; aIdx < 12; aIdx++) {
        const ang = b.yaw + (aIdx / 12) * Math.PI * 2;
        const cx = THREE.MathUtils.clamp(b.position.x + Math.cos(ang) * r, -MAP_HALF + 25, MAP_HALF - 25);
        const cz = THREE.MathUtils.clamp(b.position.z + Math.sin(ang) * r, -MAP_HALF + 25, MAP_HALF - 25);
        const gy = groundHeightAt(cx, cz);
        if (gy < WATER_LEVEL - 0.5) continue;
        // Respeita pisos de prédios e nunca teletransporta para dentro de parede/sólido.
        const sup = this.world.getSupportHeight(cx, cz, gy + 2.0).y;
        if (this.world.isInsideSolid(cx, sup, cz, 1.75)) continue;
        if (!this.isWallBlockingAt(cx, cz, sup)) {
          b.position.set(cx, sup, cz);
          b.stuckTimer = 0;
          b.avoidDir = (aIdx % 2 === 0 ? 1 : -1) * 1.15;
          b.avoidTimer = 1.1;
          b.yaw += b.avoidDir;
          return;
        }
      }
    }
  }

  /**
   * Altura de suporte do solo com cache por bot.
   * getSupportHeight varre a grade de colisores + ruído do terreno e era chamado 4-6x por
   * bot por frame (medido: até 640 consultas/frame em combate). Reaproveita o valor
   * enquanto o bot anda pouco e a altura dos pés quase não muda. No celular o cache dura
   * até 2 frames; no PC vale só dentro do mesmo frame.
   */
  private supportYFor(b: BotAgent, feetY: number): number {
    const x = b.position.x;
    const z = b.position.z;
    // Desktop: reaproveita a altura dentro do MESMO frame quando o bot andou < 0,2 m e os
    // pés variaram < 0,4 m. Cada bot consulta 2x por frame; a diferença é invisível.
    if (!this.mobileLod) {
      if (
        b.supCacheFrame === this.simFrame &&
        Math.abs(x - (b.supCacheX ?? 1e9)) < 0.2 &&
        Math.abs(z - (b.supCacheZ ?? 1e9)) < 0.2 &&
        Math.abs(feetY - (b.supCacheFeet ?? 1e9)) < 0.4
      ) {
        return b.supCacheY as number;
      }
      const yNow = this.world.getSupportY(x, z, feetY);
      b.supCacheX = x;
      b.supCacheZ = z;
      b.supCacheY = yNow;
      b.supCacheFeet = feetY;
      b.supCacheFrame = this.simFrame;
      return yNow;
    }
    if (
      b.supCacheFrame !== undefined &&
      this.simFrame - b.supCacheFrame <= 2 &&
      Math.abs(x - (b.supCacheX ?? 1e9)) < 0.45 &&
      Math.abs(z - (b.supCacheZ ?? 1e9)) < 0.45 &&
      Math.abs(feetY - (b.supCacheFeet ?? 1e9)) < 3.0
    ) {
      return b.supCacheY as number;
    }
    const y = this.world.getSupportY(x, z, feetY);
    b.supCacheX = x;
    b.supCacheZ = z;
    b.supCacheY = y;
    b.supCacheFeet = feetY;
    b.supCacheFrame = this.simFrame;
    return y;
  }

  /**
   * Puxa um membro do ragdoll para a vertical real (gravidade em espaço de mundo).
   * `splay` abre o membro lateralmente (braço largado) e `blend` é a fração aplicada
   * neste frame. Sem alocação: usa quaternions reaproveitados da própria instância.
   */
  private settleLimbToGravity(limb: THREE.Group, splay: number, blend: number): void {
    const parent = limb.parent;
    if (!parent || blend <= 0) return;
    parent.getWorldQuaternion(this.ragdollParentQ);
    this.ragdollHangQ.copy(this.ragdollParentQ).invert();
    this.ragdollSplayQ.setFromAxisAngle(RAGDOLL_SPLAY_AXIS, splay);
    this.ragdollHangQ.multiply(this.ragdollSplayQ);
    limb.quaternion.slerp(this.ragdollHangQ, Math.min(1, blend));
  }

  /**
   * Move o bot em sub-passos curtos, resolvendo colisão a cada passo.
   * Sem isso, um frame longo (FPS baixo) ou um sprint de 7 m/s deslocava mais que a
   * espessura da parede e o bot passava para o outro lado sem encostar.
   */
  private stepBotHorizontal(
    b: BotAgent,
    dx: number,
    dz: number,
    colliderHeight: number
  ): { vaultCandidateY: number | null; steppedUp: boolean; blocked: boolean } {
    const result = { vaultCandidateY: null as number | null, steppedUp: false, blocked: false };
    const dist = Math.hypot(dx, dz);
    if (dist < 0.0001) return result;
    const steps = Math.min(8, Math.max(1, Math.ceil(dist / 0.18)));
    const sx = dx / steps;
    const sz = dz / steps;
    for (let s = 0; s < steps; s++) {
      b.position.x += sx;
      b.position.z += sz;
      const r = this.world.resolveCircleCollisions(b.position, 0.48, colliderHeight, 0.48);
      if (r.vaultCandidateY !== null) result.vaultCandidateY = r.vaultCandidateY;
      if (r.steppedUp) result.steppedUp = true;
      if (r.blocked) result.blocked = true;
    }
    return result;
  }

  private moveBotToward(
    b: BotAgent,
    target: THREE.Vector3,
    speed: number,
    dt: number,
    distToPlayerHint?: number
  ): boolean {
    const prevX = b.position.x;
    const prevZ = b.position.z;
    if (b.steamSlowUntil && Date.now() < b.steamSlowUntil) {
      speed *= 0.58;
    }

    const preSupportY = this.supportYFor(b, b.position.y);
    this.updateBotWaterState(b, preSupportY);

    if (b.avoidTimer > 0) {
      b.avoidTimer = Math.max(0, b.avoidTimer - dt);
    }

    let col: { vaultCandidateY: number | null; steppedUp: boolean; blocked: boolean } = {
      vaultCandidateY: null,
      steppedUp: false,
      blocked: false,
    };

    if (b.isSliding && b.slideTimer > 0) {
      // O timer já é descontado uma vez por frame no laço principal (update).
      const slideProgress = 1 - Math.max(0, b.slideTimer) / 0.58;
      const slideSpd = THREE.MathUtils.lerp(12.8, 6.4, slideProgress);
      col = this.stepBotHorizontal(b, b.slideDirX * slideSpd * dt, b.slideDirZ * slideSpd * dt, 1.15);
      if (b.slideTimer <= 0) {
        b.isSliding = false;
        b.slideTimer = 0;
      }
    } else {
      if (b.isSliding) {
        b.isSliding = false;
        b.slideTimer = 0;
      }
      // Alvo em outro andar (prédio/casa): segue pela escada/rampa mais próxima.
      let tx = target.x;
      let tz = target.z;
      let needsStair =
        Math.abs(target.y - b.position.y) > 1.4 &&
        !b.isSwimming &&
        !b.isInWater &&
        !b.isGrappling;
      // Histerese: depois de entrar na rampa, continua nela até alcançar o patamar
      // (topo ou base). Sem isso o bot larga a rampa no meio e volta, subindo e
      // descendo para sempre.
      if (!needsStair && b.stairRampKey && b.stairTargetY !== undefined) {
        needsStair = Math.abs(b.stairTargetY - b.position.y) > 0.45;
      }
      if (needsStair) {
        let wp = this.world.findStairWaypoint(
          b.position.x,
          b.position.z,
          b.position.y,
          target.y,
          30,
          b.stairRampKey
        );
        if (!wp && b.stairRampKey) {
          b.stairRampKey = undefined;
          b.stairTargetY = undefined;
          wp = this.world.findStairWaypoint(
            b.position.x,
            b.position.z,
            b.position.y,
            target.y,
            30
          );
        }
        if (wp) {
          tx = wp.x;
          tz = wp.z;
          if (this.world.lastStairRampKey) b.stairRampKey = this.world.lastStairRampKey;
          b.stairTargetY = wp.y;
        }
      } else {
        // Chegou no andar: limpa cache de escada.
        b.stairRampKey = undefined;
        b.stairTargetY = undefined;
      }
      // Desvio de obstáculos em longa distância: usa A* para contornar prédios/caixas
      // em vez de empurrar de frente e ficar preso (anda como jogador).
      const usedStair = tx !== target.x || tz !== target.z;
      if (!usedStair && !b.isSwimming && !b.isInWater && !b.isGrappling) {
        const distToTarget = Math.hypot(target.x - b.position.x, target.z - b.position.z);
        if (distToTarget > 18) {
          const wp2 = this.findNextWaypointAStar(b.position, target);
          const wdist = Math.hypot(wp2.x - b.position.x, wp2.z - b.position.z);
          if (wdist > 0.5 && wdist < distToTarget + 5) {
            tx = wp2.x;
            tz = wp2.z;
          }
        }
      }
      let dx = tx - b.position.x;
      let dz = tz - b.position.z;
      let len = Math.hypot(dx, dz);
      if (len < 0.25 && (tx !== target.x || tz !== target.z)) {
        dx = target.x - b.position.x;
        dz = target.z - b.position.z;
        len = Math.hypot(dx, dz);
      }
      if (len < 0.25) return false;

      let nx = dx / len;
      let nz = dz / len;

      // Contorno de parede com histerese: escolhe um lado e desliza por ele até o
      // caminho direto abrir (porta/corredor). Antes o desvio era curto e o bot
      // voltava de frente para a parede, ficando preso e piscando no mesmo lugar.
      const baseYaw = Math.atan2(nx, nz);
      const wallAhead =
        this.isWallBlockingAt(b.position.x + nx * 1.5, b.position.z + nz * 1.5, b.position.y) ||
        this.isWallBlockingAt(b.position.x + nx * 2.5, b.position.z + nz * 2.5, b.position.y);
      if (b.avoidTimer > 0) {
        if (!wallAhead) {
          b.avoidTimer = 0;
          b.avoidDir = 0;
        } else {
          const sign = b.avoidDir >= 0 ? 1 : -1;
          const offsets = [0.5, 0.8, 1.1, 1.4, 1.75, 2.1, 2.5];
          let steered = false;
          for (let pass = 0; pass < 2 && !steered; pass++) {
            const s = pass === 0 ? sign : -sign;
            for (let w = 0; w < offsets.length; w++) {
              const off = s * offsets[w];
              const ta = baseYaw + off;
              const ox = Math.sin(ta);
              const oz = Math.cos(ta);
              if (
                !this.isWallBlockingAt(b.position.x + ox * 1.5, b.position.z + oz * 1.5, b.position.y) &&
                !this.isWallBlockingAt(b.position.x + ox * 2.5, b.position.z + oz * 2.5, b.position.y)
              ) {
                nx = ox;
                nz = oz;
                b.avoidDir = off;
                b.avoidTimer = Math.max(b.avoidTimer, 0.35);
                steered = true;
                break;
              }
            }
          }
          if (!steered) {
            nx = -nx;
            nz = -nz;
            b.avoidTimer = 0.25;
          }
        }
      } else if (wallAhead) {
        const offsets = [0.5, -0.5, 0.85, -0.85, 1.25, -1.25, 1.7, -1.7, 2.15, -2.15, 2.6, -2.6];
        let steered = false;
        for (let w = 0; w < offsets.length; w++) {
          const off = offsets[w];
          const ta = baseYaw + off;
          const ox = Math.sin(ta);
          const oz = Math.cos(ta);
          if (
            !this.isWallBlockingAt(b.position.x + ox * 1.5, b.position.z + oz * 1.5, b.position.y) &&
            !this.isWallBlockingAt(b.position.x + ox * 2.5, b.position.z + oz * 2.5, b.position.y)
          ) {
            nx = ox;
            nz = oz;
            b.avoidDir = off;
            b.avoidTimer = 0.95;
            steered = true;
            break;
          }
        }
        if (!steered) {
          nx = -nx;
          nz = -nz;
          b.avoidDir = Math.PI;
          b.avoidTimer = 0.3;
        }
      }

      b.yaw = Math.atan2(nx, nz);

      const effSpeed = b.isSwimming
        ? Math.min(4.7, Math.max(3.6, speed * 0.72))
        : b.isInWater
          ? speed * 0.78
          : speed;

      col = this.stepBotHorizontal(b, nx * effSpeed * dt, nz * effSpeed * dt, 1.75);

      // Slide ocasional em corrida longa apenas em terra firme e longe de paredes
      if (
        !b.isInWater &&
        !b.isSwimming &&
        b.isGrounded &&
        b.avoidTimer <= 0 &&
        b.slideCooldown <= 0 &&
        speed >= 6.4 &&
        Math.random() < 0.14 * dt
      ) {
        this.triggerBotSlide(b, nx, nz, 999);
      }
    }

    // Anti-tunnelling: bot nunca termina o frame dentro de uma parede
    // (a colisão já foi resolvida em cada sub-passo de stepBotHorizontal; repetir
    // aqui era uma varredura de grade inteira desperdiçada por bot/frame).
    if (
      this.world.isInsideSolid(b.position.x, b.position.y, b.position.z, 1.75) &&
      !this.world.isInsideSolid(prevX, b.position.y, prevZ, 1.75)
    ) {
      b.position.x = prevX;
      b.position.z = prevZ;
    }

    const realDist = Math.hypot(b.position.x - prevX, b.position.z - prevZ);
    const expectedDist = Math.max(0.01, speed * dt);

    // Detecção e correção anti-enganchamento: só conta como preso quando o bot realmente
    // quase não andou no frame (encostar de lado numa parede e deslizar não é estar preso).
    if (speed > 1.5 && realDist < expectedDist * 0.4) {
      b.stuckTimer += dt;
      b.isSliding = false;
      const baseYaw = b.yaw;
      const escapeAngles = [0.75, -0.75, 1.45, -1.45, 2.25, -2.25, Math.PI];
      for (let eIdx = 0; eIdx < escapeAngles.length; eIdx++) {
        const ang = baseYaw + escapeAngles[eIdx];
        const ex = Math.sin(ang);
        const ez = Math.cos(ang);
        if (!this.isWallBlockingAt(b.position.x + ex * 2.2, b.position.z + ez * 2.2, b.position.y)) {
          b.avoidDir = escapeAngles[eIdx];
          b.avoidTimer = 1.1;
          b.position.x += ex * Math.min(0.65, speed * dt * 0.85);
          b.position.z += ez * Math.min(0.65, speed * dt * 0.85);
          this.world.resolveCircleCollisions(b.position, 0.48, 1.75, 0.48);
          break;
        }
      }
      if (b.stuckTimer > 1.6) {
        this.unstuckBotFromBuilding(b);
        if (b.state === 'PATROL' || b.state === 'LOOT') {
          const ang = Math.random() * Math.PI * 2;
          b.targetPos.set(b.position.x + Math.cos(ang) * 45, 0, b.position.z + Math.sin(ang) * 45);
        }
      }
    } else if (realDist >= expectedDist * 0.5) {
      b.stuckTimer = Math.max(0, b.stuckTimer - dt * 2.4);
    }

    // Pula automaticamente por cima de obstáculos baixos / janelas (no seco)
    if (!b.isSwimming && b.isGrounded && b.jumpCooldown <= 0 && col.vaultCandidateY !== null) {
      b.velY = 7.6;
      b.isGrounded = false;
      b.isSliding = false;
      b.jumpCooldown = 1.15;
    }

    const supportY = this.supportYFor(b, b.position.y);
    this.updateBotWaterState(b, supportY);

    const finalDist = Math.hypot(b.position.x - prevX, b.position.z - prevZ);
    const realSpeed = dt > 0.0001 ? finalDist / dt : 0;
    b.currentSpeed = THREE.MathUtils.damp(b.currentSpeed, realSpeed, 14, dt);

    if (b.isSwimming) {
      const desiredSwimY = WATER_LEVEL - 1.12;
      b.position.y = THREE.MathUtils.damp(b.position.y, desiredSwimY, 6.5, dt);
      if (b.position.y < supportY) b.position.y = supportY;
      b.velY = 0;
      b.isGrounded = false;
      b.swimPhase += dt * (finalDist > 0.01 ? 8.5 : 2.6);
    } else if (!b.isGrounded || b.velY > 0 || b.position.y > supportY + 0.35) {
      b.velY -= 21 * dt;
      b.position.y += b.velY * dt;
      if (b.position.y <= supportY + 0.04 && b.velY <= 0) {
        b.position.y = supportY;
        this.resolveQuakeFall(b, -b.velY);
        b.velY = 0;
        b.isGrounded = true;
      } else {
        b.isGrounded = false;
      }
    } else {
      b.position.y = supportY;
      b.velY = 0;
      b.isGrounded = true;
    }

    if (!b.isSliding && !b.isSwimming && b.isGrounded) {
      b.walkPhase += finalDist * 2.1;
      // Passos 3D direcionais para identificar bots inimigos próximos pelo som e direção
      if (b.currentSpeed > 1.35 && finalDist > 0.004) {
        const dPlayer = distToPlayerHint ?? Math.hypot(b.position.x - this.lastPlayerPosX, b.position.z - this.lastPlayerPosZ);
        if (dPlayer < 36) {
          const running = b.currentSpeed > 5.3;
          const stepInterval = running ? 0.34 : 0.5;
          b.footstepTimer = (b.footstepTimer ?? 0) + dt;
          if (b.footstepTimer >= stepInterval) {
            b.footstepTimer = 0;
            // HUD: marca direcional de passos próximos (além do som 3D)
            this.onProximityNoise?.('footstep', b.position.x, b.position.z, dPlayer);
            this.audio.playEnemyFootstep(
              b.position,
              this.world.getSupportHeight(b.position.x, b.position.z, b.position.y).surface,
              running,
              dPlayer
            );
          }
        }
      }
    }
    return finalDist > 0.002;
  }

  private findVisibleEnemy(
    b: BotAgent,
    sightRange: number,
    sniperSightRange: number,
    playerPos: THREE.Vector3,
    playerTeamId: number,
    playerAlive: boolean
  ): { id: string; pos: THREE.Vector3; isPlayer: boolean } | null {
    // ------------------------------------------------------------------
    // Escalonamento da busca de alvo (medido: 1,35 ms/frame com 150 bots, ~metade do
    // custo de update do jogo). Cada par bot->alvo custava um raycast de LOS + varredura
    // dos 150 bots TODOS os frames. Agora 1/3 dos operadores revalida por frame (50 por
    // frame), reaproveitando o último alvo nos outros dois. O LOS já era aceito com até
    // 8 frames de atraso, então 2 frames de atraso na troca de alvo é imperceptível.
    // ------------------------------------------------------------------
    if (b.visEnemyAt === this.simFrame) {
      const v = b.visEnemy ?? null;
      // Jogador nocauteado: bots raramente miram nele (20% de chance de atirar).
      if (v && v.isPlayer && this.playerDownedFlag && Math.random() > 0.2) return null;
      return v;
    }
    // Celular: revalida 1/6 dos bots por frame (1/3 no PC) — metade dos raycasts de alvo,
    // mantendo o alvo em cache por 6 frames, que a 60 FPS é 0,1 s (imperceptível).
    const phaseCount = this.weakMobile ? 8 : this.mobileLod ? 6 : 3;
    if (b.aiPhase === undefined) b.aiPhase = this.botPhaseSeq++ % phaseCount;
    if ((this.simFrame + b.aiPhase) % phaseCount !== 0 && b.visEnemyAt !== undefined) {
      const cached = b.visEnemy ?? null;
      if (cached === null) return null;
      if (cached.isPlayer) {
        if (this.playerDownedFlag && Math.random() > 0.2) {
          // não retorna jogador nocauteado (80% das vezes)
        } else if (playerAlive && b.teamId !== playerTeamId) {
          return cached;
        }
      } else {
        const t = b.visEnemyBot;
        if (t && t !== b && t.state !== 'DEAD' && t.state !== 'DYING' && t.state !== 'PLANE') {
          return cached;
        }
      }
    }

    const isSniper = b.hasWeapon && WEAPONS[b.weaponId]?.category === 'sniper';
    const playerMaxRange = isSniper ? sniperSightRange : sightRange;
    let best: { id: string; pos: THREE.Vector3; isPlayer: boolean } | null = null;
    let bestBot: BotAgent | null = null;
    let bestDistSq = playerMaxRange * playerMaxRange;

    // Se o próprio bot estiver dentro de uma nuvem de fumaça densa, perde a visão de alvos distantes!
    const botInSmoke = this.particles.isPointInSmoke(b.position);

    // Detecção prioritária do jogador (bloqueada se o jogador ou a linha de visão estiverem na fumaça!)
    // Jogador nocauteado: bots raramente miram nele (20% de chance de atirar).
    if (playerAlive && b.teamId !== playerTeamId && !(this.playerDownedFlag && Math.random() > 0.2)) {
      const dSq = b.position.distanceToSquared(playerPos);
      const smokeBlocked =
        botInSmoke ||
        this.particles.isPointInSmoke(playerPos) ||
        this.particles.isSegmentBlockedBySmoke(b.position, playerPos);
      if (dSq < bestDistSq && !smokeBlocked) {
        if (this.losCached(b, 'player', playerPos)) {
          bestDistSq = dSq * 0.65;
          best = { id: 'player', pos: playerPos, isPlayer: true };
        }
      }
    }

    // Bots muito distantes do jogador realizam raycast de LOS apenas em ticks alternados
    const farFromPlayer = b.position.distanceToSquared(playerPos) > 170 * 170;
    const skipFarLos = farFromPlayer && (this.lodTick & 1) === 1;
    const maxLosDistSq = b.isTeammate ? 130 * 130 : 95 * 95;

    // Bot vs Bot tem alcance moderado (66m) para partidas longas; aliados do esquadrão
    // enxergam e engajam inimigos muito mais longe para dar suporte real ao jogador.
    const engageRange = b.isTeammate ? Math.max(sightRange, 110) : Math.min(sightRange, 66);
    const maxBotEngageDistSq = engageRange * engageRange;
    for (let j = 0; j < this.bots.length; j++) {
      const other = this.bots[j];
      if (other === b || other.state === 'DEAD' || other.state === 'DYING' || other.state === 'PLANE' || other.teamId === b.teamId) {
        continue;
      }
      const dSq = b.position.distanceToSquared(other.position);
      if (dSq < bestDistSq && dSq < maxBotEngageDistSq) {
        if (
          botInSmoke ||
          this.particles.isPointInSmoke(other.position) ||
          this.particles.isSegmentBlockedBySmoke(b.position, other.position)
        ) {
          continue;
        }
        if (dSq < maxLosDistSq && !skipFarLos && !this.losCached(b, other.id, other.position)) {
          continue;
        }
        bestDistSq = dSq;
        best = { id: other.id, pos: other.position, isPlayer: false };
        bestBot = other;
      }
    }

    b.visEnemyAt = this.simFrame;
    b.visEnemy = best;
    b.visEnemyBot = bestBot;
    return best;
  }

  private findPriorityCreature(
    b: BotAgent,
    creatureSys: CreatureSystem,
    range: number,
    checkLos: boolean
  ): CreatureEntity | null {
    const cList = creatureSys.creatures;
    // Prioridade máxima: retaliação contra animal/monstro que atacou o bot (até 115m)
    if (b.targetEnemyId && b.targetEnemyId.startsWith('crt_')) {
      for (let i = 0; i < cList.length; i++) {
        const c = cList[i];
        if (c.id === b.targetEnemyId && c.alive) {
          const targetIsPet = creatureSys.petId === c.id || c.isPet === true;
          if (targetIsPet && b.isTeammate) {
            // Aliado nunca retalia contra o pet do jogador: limpa o alvo antigo.
            b.targetEnemyId = null;
            b.visEnemy = null;
            b.visEnemyBot = null;
            break;
          }
          if (b.position.distanceToSquared(c.position) <= 115 * 115) {
            return c;
          }
          break;
        }
      }
    }

    let best: CreatureEntity | null = null;
    let bestScore = range * range;
    let bestDistSq = Infinity;
    for (let i = 0; i < cList.length; i++) {
      const c = cList[i];
      if (!c.alive) continue;
      const isPet = creatureSys.petId === c.id || c.isPet === true;
      // Aliados do jogador não atacam o pet; inimigos podem abater o pet.
      if (isPet && b.isTeammate) continue;
      const dSq = b.position.distanceToSquared(c.position);
      // Bots agora caçam monstros em todo o alcance e também eliminam animais selvagens até 58m rapidamente
      if (!c.spec.isMonster && !isPet && !c.provokedByBotIds.has(b.id) && dSq > 58 * 58) {
        continue;
      }
      if (dSq >= range * range) continue;
      const score = isPet && dSq < 34 * 34 ? dSq * 0.4 : dSq < 18 * 18 ? dSq * 0.28 : c.spec.isMonster ? dSq * 0.65 : dSq * 0.9;
      if (score < bestScore) {
        bestScore = score;
        best = c;
        bestDistSq = dSq;
      }
    }
    // Linha de visão só para o melhor candidato. Antes cada criatura dentro do alcance
    // (até dezenas por bot) fazia um raycast por frame; agora é no máximo 1.
    if (best && checkLos && bestDistSq > 20 * 20 && !this.hasLineOfSight(b.position, best.position)) {
      return null;
    }
    return best;
  }

  /**
   * Linha de visão com cache curto (8 frames ≈ 0,13 s) por bot: durante um engajamento o
   * mesmo par bot→alvo era testado com um raycast completo a cada frame, e cada raycast
   * varre dezenas de colisores + o terreno. A reação dos bots já leva 0,14–1 s, então o
   * atraso máximo de 0,13 s no LOS não muda nada perceptível no combate.
   */
  private losCached(b: BotAgent, targetId: string, targetPos: THREE.Vector3): boolean {
    if (b.losTargetId === targetId && b.losAt !== undefined && this.simFrame - b.losAt <= 5) {
      return b.losResult === true;
    }
    const ok = this.hasLineOfSight(b.position, targetPos);
    b.losTargetId = targetId;
    b.losResult = ok;
    b.losAt = this.simFrame;
    return ok;
  }

  private hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    this.tmpLosStart.set(from.x, from.y + 1.42, from.z);
    this.tmpLosEnd.set(to.x, to.y + 1.15, to.z);
    const dir = this.tmpDir.subVectors(this.tmpLosEnd, this.tmpLosStart);
    const dist = dir.length();
    if (dist < 1) return true;
    dir.divideScalar(dist);
    // Sem folga: o raio para antes do corpo do alvo, então parede/laje/rampa
    // colada nele ainda bloqueia a visão.
    const trace = dist - 0.28;
    if (trace <= 0) return true;
    const hit = this.world.raycastWorld(this.tmpLosStart, dir, trace);
    return !hit.hit;
  }

  private equipBotWeapon(b: BotAgent, weaponId: string, damageMult: number): void {
    b.hasWeapon = true;
    b.weaponId = weaponId;
    b.damageMult = damageMult;
    b.ammoInMag = WEAPONS[weaponId]?.magSize || 30;
    attachWeaponToOperatorRig(b.rig, weaponId, [], null, true);
  }

  private botFire(
    b: BotAgent,
    enemy: { id: string; pos: THREE.Vector3; isPlayer: boolean },
    accJitter: number,
    dmgScale: number,
    cooldownMult: number,
    maxCap: number,
    headshotChance: number,
    distToPlayer: number,
    playerInVehicle: boolean,
    playerVehicleSpeed: number,
    onPlayerHit: (damage: number, attackerPos: THREE.Vector3, attackerName: string, weaponName: string) => void,
    onKill: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void,
    onFireDot?: (x: number, z: number) => void,
    onExplosion?: (center: THREE.Vector3, radius: number, maxDmg: number, killerName: string, weaponName: string) => void
  ): void {
    const def = WEAPONS[b.weaponId] || WEAPONS.m4a1_carbine;
    const isLauncher = def.category === 'launcher';
    const speedNorm = enemy.isPlayer && playerInVehicle
      ? THREE.MathUtils.clamp(playerVehicleSpeed / 28, 0, 1)
      : 0;
    const vehSpreadExtra = enemy.isPlayer && playerInVehicle ? 0.08 + speedNorm * 0.14 : 0;

    // Evasão balanceada: deslizar (slide), pular e o intervalo logo após o movimento quebram o tracking dos bots!
    const playerDodgingSlide = enemy.isPlayer && !playerInVehicle && this.playerIsSlidingFlag;
    const playerDodgingJump = enemy.isPlayer && !playerInVehicle && this.playerIsAirborneFlag;
    const dodgeInertia = enemy.isPlayer && !playerInVehicle ? this.playerDodgeInertia : 0;
    const dodgeSpreadExtra =
      playerDodgingSlide && playerDodgingJump
        ? 0.38
        : playerDodgingSlide
          ? 0.30
          : playerDodgingJump
            ? 0.32
            : dodgeInertia > 0.1
              ? dodgeInertia * 0.20
              : enemy.isPlayer && !playerInVehicle && this.playerHorizSpeedFlag > 6.4
                ? 0.08
                : 0;

    const muzzle = this.tmpMuzzle.set(b.position.x, b.position.y + 1.4, b.position.z);
    // Quando o jogador dá slide, bots tendem a errar por cima da silhueta baixa
    const aimHeightOffset = playerDodgingSlide ? 1.52 : playerDodgingJump ? 0.72 : 1.15;
    const aim = this.tmpAim.set(enemy.pos.x, enemy.pos.y + aimHeightOffset, enemy.pos.z);

    // Linha de tiro EXATA (cano -> ponto de mira) no instante do disparo, sem folga:
    // parede, laje ou rampa entre os dois bloqueia mesmo com o alvo colado nela.
    const dir = this.tmpDir.subVectors(aim, muzzle);
    const dist = dir.length();
    if (dist < 0.2) return;
    dir.divideScalar(dist);
    if (this.world.raycastWorld(muzzle, dir, Math.max(0.1, dist - 0.22)).hit) {
      // Alvo escondido: não gasta bala nem faz som/rastro; descarta o alvo em cache.
      b.fireCooldown = 0.18 + Math.random() * 0.14;
      b.visEnemy = null;
      b.visEnemyBot = null;
      b.visEnemyAt = undefined;
      b.losAt = undefined;
      return;
    }

    b.fireCooldown = (60 / def.rpm) * cooldownMult + Math.random() * (cooldownMult > 1.8 ? 0.28 : 0.1);
    if (isLauncher) b.fireCooldown *= 2.0;
    b.fireAnimTimer = 0.14;
    b.ammoInMag--;
    if (b.ammoInMag <= 0) {
      b.reloadTimer = def.reloadTime;
    }
    // Gatilho humano: rajadas curtas com pausa antes da próxima, em vez de laser contínuo.
    if (def.automatic && def.category !== 'melee') {
      b.burstShotsLeft = (b.burstShotsLeft ?? 4) - 1;
      if (b.burstShotsLeft <= 0) {
        b.burstShotsLeft = 2 + Math.floor(Math.random() * 4);
        b.fireCooldown += 0.24 + Math.random() * 0.42;
        // Pausa maior ocasional (reposicionar/checar alvo), como um jogador faria.
        if (Math.random() < 0.22) b.fireCooldown += 0.35 + Math.random() * 0.45;
      }
    }
    // Pequeno atraso extra de reaquisição de mira quando o alvo dá slide ou salta
    if (playerDodgingSlide || playerDodgingJump) {
      b.fireCooldown += 0.08 + Math.random() * 0.07;
    }

    // Fumaça densa: se o alvo ou a linha de tiro atravessar granada de fumaça, bots não enxergam e erram quase tudo!
    const obscuredBySmoke =
      this.particles.isPointInSmoke(enemy.pos) ||
      this.particles.isPointInSmoke(b.position) ||
      this.particles.isSegmentBlockedBySmoke(muzzle, aim);

    const smokeSpreadExtra = obscuredBySmoke ? 0.78 : 0;
    const totalSpread = accJitter + vehSpreadExtra + dodgeSpreadExtra + smokeSpreadExtra;
    dir.x += (Math.random() - 0.5) * totalSpread;
    dir.y += (Math.random() - 0.5) * totalSpread * 0.78;
    dir.z += (Math.random() - 0.5) * totalSpread;
    dir.normalize();

    const isSniper = def.category === 'sniper';
    const audibleRange = isSniper ? 360 : 210;
    if (distToPlayer < audibleRange) {
      this.playBotShotSfx(def.category, b.weaponId, distToPlayer, b.position);
      onFireDot?.(b.position.x, b.position.z);
    }

    // O disparo é o raio real (com o spread aplicado): se houver parede/casa no caminho,
    // a bala para nela e NÃO causa dano. A folga é mínima (0,12 m), então nem parede
    // fina colada no alvo deixa passar bala.
    const wallTrace = this.world.raycastWorld(muzzle, dir, dist + 3);
    const blockedByWall = wallTrace.hit && wallTrace.distance < dist - 0.12;

    if (distToPlayer < (isSniper ? 380 : 240)) {
      const tracerLen = blockedByWall
        ? Math.max(0.5, wallTrace.distance)
        : Math.min(dist, isSniper ? 260 : 110);
      this.tmpTracerEnd.copy(muzzle).addScaledVector(dir, tracerLen);
      this.particles.spawnTracer(muzzle, this.tmpTracerEnd);
    }

    const effectiveRange = isSniper ? Math.max(def.range * 1.45, 380) : def.range * 1.2;
    const sniperBonus = isSniper && dist > 55 ? 1.28 : 1.0;
    let hitChance = THREE.MathUtils.clamp(
      (1 - dist / effectiveRange) * (1 - accJitter * (isSniper ? 0.95 : 1.45)) * sniperBonus,
      isSniper ? 0.14 : 0.05,
      isSniper ? Math.min(0.84, maxCap + 0.18) : maxCap
    );
    let effectiveHeadshot = isSniper ? headshotChance * 1.65 : headshotChance;

    // Se alvo estiver dentro/atrás de fumaça, bots perdem quase toda a precisão (~95% de erro!)
    if (obscuredBySmoke) {
      hitChance *= 0.04;
      effectiveHeadshot = 0;
    }

    // Penalidade balanceada contra veículos em movimento e manobras evasivas (slide/pulo/corrida)
    if (enemy.isPlayer && playerInVehicle) {
      const vehHitMult = Math.max(0.14, 0.45 - speedNorm * 0.30);
      hitChance *= vehHitMult;
      effectiveHeadshot *= 0.15;
    } else if (playerDodgingSlide && playerDodgingJump) {
      hitChance = Math.min(hitChance * 0.09, isSniper ? 0.09 : 0.06);
      effectiveHeadshot = 0;
    } else if (playerDodgingSlide) {
      hitChance = Math.min(hitChance * 0.13, isSniper ? 0.14 : 0.09);
      effectiveHeadshot *= 0.04;
    } else if (playerDodgingJump) {
      hitChance = Math.min(hitChance * 0.15, isSniper ? 0.15 : 0.10);
      effectiveHeadshot *= 0.05;
    } else if (dodgeInertia > 0.1) {
      // Ainda desestabilizado por ~0.5s logo após o slide/salto terminar
      hitChance *= THREE.MathUtils.lerp(1.0, 0.28, dodgeInertia);
      effectiveHeadshot *= THREE.MathUtils.lerp(1.0, 0.15, dodgeInertia);
    } else if (enemy.isPlayer && this.playerHorizSpeedFlag > 6.4) {
      hitChance *= 0.68;
      effectiveHeadshot *= 0.55;
    }

    // Lançadores são armas de área: bots miram bem pior com elas (nerf de precisão).
    if (isLauncher) {
      hitChance *= 0.28;
      effectiveHeadshot = 0;
    }

    if (!blockedByWall && Math.random() < hitChance) {
      if (isLauncher) {
        const expCenter = new THREE.Vector3(enemy.pos.x, enemy.pos.y + 0.8, enemy.pos.z);
        const expRadius = def.explosionRadius ?? 7;
        const expDmg = (def.explosionDamage ?? def.damage) * b.damageMult * dmgScale * 0.55;
        onExplosion?.(expCenter, expRadius, expDmg, b.name, def.name);
        return;
      }
      const isHead = Math.random() < effectiveHeadshot;
      // Combate entre bots mais cadenciado (0.22x) para partidas longas (~22-26 min) com muitos bots vivos no fim.
      // Aliados do jogador causam dano real: o esquadrão realmente elimina inimigos.
      const botVsBotMult = enemy.isPlayer ? 1.0 : b.isTeammate ? 0.82 : 0.22;
      const dmg = def.damage * b.damageMult * dmgScale * botVsBotMult * (isHead ? def.headshotMult * 0.72 : 0.78);

      if (enemy.isPlayer) {
        onPlayerHit(dmg, b.position, b.name, def.name);
      } else {
        const targetBot = this.bots.find((o) => o.id === enemy.id);
        if (targetBot) {
          this.damageBot(targetBot, dmg, b.id, b.name, false, def.name, isHead, onKill);
        }
      }
    }
  }

  /** Ponto seco de pouso para uma reinserção (usado pelo avião de redeploy). */
  public pickRedeploySpot(hintX: number, hintZ: number): THREE.Vector3 {
    return this.pickDryLandingPos(hintX, hintZ);
  }

  /**
   * Reinserção de um aliado reanimado: ele não levanta no lugar, desce de
   * paraquedas do avião em um ponto escolhido (42 m acima do solo).
   */
  public redeployTeammateAt(botId: string, x: number, z: number): boolean {
    const mate = this.bots.find((b) => b.id === botId);
    if (!mate || !mate.isTeammate) return false;
    if (mate.state === 'DEAD' || mate.state === 'DYING') return false;

    const dry = this.pickDryLandingPos(x, z);
    const dropY = Math.max(WATER_LEVEL + 42, groundHeightAt(dry.x, dry.z) + 42);
    mate.state = 'PARACHUTE';
    mate.hp = 75;
    mate.maxHp = 100;
    mate.armor = 50;
    mate.bandages = Math.max(mate.bandages, 3);
    mate.bleedoutTimer = 60;
    mate.deathTimer = 0;
    mate.reviveTimer = 0;
    mate.reviveTargetId = null;
    mate.inVehicleId = null;
    mate.isInWater = false;
    mate.isSwimming = false;
    mate.ragdoll = undefined;
    if (!mate.hasWeapon) {
      this.equipBotWeapon(mate, 'm4a1_carbine', RARITY_DAMAGE_MULT.rare);
    } else {
      mate.rig.weaponMount.visible = true;
    }
    resetDownedOperatorAnimator(mate.rig, true);
    mate.position.set(dry.x, dropY, dry.z);
    mate.velocity.set(0, -6, 0);
    mate.targetPos.copy(dry);
    mate.rig.group.rotation.set(0, 0, 0);
    setSubtreeVisible(mate.rig.group, true);
    mate.meshVisible = true;
    mate.rig.parachute.visible = true;
    return true;
  }

  /** Revive aliados caídos/mortos de Duos/Squad via Loja Tática com retorno de paraquedas perto do jogador */
  public reviveTeammateNear(playerPos: THREE.Vector3): boolean {
    const fallen: BotAgent[] = [];
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if ((b.isTeammate || b.wasTeammate === true) && (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'DOWNED')) {
        fallen.push(b);
      }
    }
    if (fallen.length === 0) return false;

    fallen.forEach((mate, idx) => {
      // Aliado traído por fogo amigo volta a ser aliado ao ser reimplantado.
      if (mate.wasTeammate && !mate.isTeammate) {
        mate.isTeammate = true;
        mate.hostileToPlayer = false;
        mate.teamId = mate.originalTeamId ?? 0;
        mate.targetEnemyId = null;
        mate.visEnemy = null;
        mate.visEnemyBot = null;
        mate.reengageTimer = 0;
        mate.betrayalDamage = 0;
        mate.orderedLootId = null;
      }
      const ang = (idx / Math.max(1, fallen.length)) * Math.PI * 2;
      const dryTarget = this.pickDryLandingPos(
        playerPos.x + Math.cos(ang) * 8,
        playerPos.z + Math.sin(ang) * 8
      );
      const dropY = Math.max(WATER_LEVEL + 42, groundHeightAt(dryTarget.x, dryTarget.z) + 42);
      mate.state = 'PARACHUTE';
      mate.hp = 100;
      mate.maxHp = 100;
      mate.armor = 80;
      mate.bandages = 4;
      mate.smokeCharges = Math.max(mate.smokeCharges, 2);
      mate.bleedoutTimer = 45;
      mate.deathTimer = 0;
      mate.reviveTimer = 0;
      mate.reviveTargetId = null;
      mate.inVehicleId = null;
      mate.isInWater = false;
      mate.isSwimming = false;
      mate.ragdoll = undefined;
      if (!mate.hasWeapon) {
        this.equipBotWeapon(mate, 'm4a1_carbine', RARITY_DAMAGE_MULT.rare);
      } else {
        mate.rig.weaponMount.visible = true;
      }
      resetDownedOperatorAnimator(mate.rig, true);
      mate.position.set(dryTarget.x + Math.cos(ang) * 4, dropY, dryTarget.z + Math.sin(ang) * 4);
      mate.velocity.set(0, -6, 0);
      mate.targetPos.copy(dryTarget);
      mate.rig.group.rotation.set(0, 0, 0);
      mate.rig.group.scale.set(1, 1, 1);
      setSubtreeVisible(mate.rig.group, true);
      mate.meshVisible = true;
      mate.rig.parachute.visible = true;
    });
    return true;
  }

  private botFireCreature(
    b: BotAgent,
    c: CreatureEntity,
    creatureSys: CreatureSystem,
    accJitter: number,
    dmgScale: number,
    cooldownMult: number,
    hitChance: number,
    headshotChance: number,
    distToPlayer: number,
    onKill: (killerId: string, killerName: string, killerIsPlayer: boolean, victimName: string, weaponName: string, headshot: boolean) => void,
    onFireDot?: (x: number, z: number) => void
  ): void {
    const def = WEAPONS[b.weaponId] || WEAPONS.m4a1_carbine;
    const isHead = Math.random() < Math.min(0.62, headshotChance * 1.85 + 0.18);
    const aimHeight = isHead ? c.spec.headHeight : c.spec.bodyHeight * 0.58;
    const muzzle = this.tmpMuzzle.set(b.position.x, b.position.y + 1.4, b.position.z);
    const aim = this.tmpAim.set(c.position.x, c.position.y + aimHeight, c.position.z);
    // Linha de tiro exata antes do spread: parede/rampa no caminho bloqueia o disparo
    const dir = this.tmpDir.subVectors(aim, muzzle);
    const dist = dir.length();
    if (dist < 0.2) return;
    dir.divideScalar(dist);
    if (this.world.raycastWorld(muzzle, dir, Math.max(0.1, dist - 0.25)).hit) {
      b.fireCooldown = 0.22 + Math.random() * 0.12;
      return;
    }

    // Cadência rápida e foco letal contra monstros e animais para eliminá-los rapidamente
    b.fireCooldown =
      (60 / def.rpm) * cooldownMult * 0.58 + Math.random() * (cooldownMult > 1.8 ? 0.08 : 0.03);
    b.fireAnimTimer = 0.14;
    b.ammoInMag--;
    if (b.ammoInMag <= 0) {
      b.reloadTimer = def.reloadTime * 0.85;
    }

    dir.x += (Math.random() - 0.5) * accJitter * 0.65;
    dir.y += (Math.random() - 0.5) * accJitter * 0.32;
    dir.z += (Math.random() - 0.5) * accJitter * 0.65;
    dir.normalize();

    if (distToPlayer < 210) {
      this.playBotShotSfx(def.category, b.weaponId, distToPlayer, b.position);
      onFireDot?.(b.position.x, b.position.z);
    }
    if (distToPlayer < 240) {
      this.tmpTracerEnd.copy(muzzle).addScaledVector(dir, Math.min(dist, 120));
      this.particles.spawnTracer(muzzle, this.tmpTracerEnd);
    }

    const effHitChance = THREE.MathUtils.clamp((1 - dist / 145) * hitChance * 1.48, 0.45, 0.96);
    // Mesma regra de parede: sem linha de tiro livre, o golpe/disparo não acerta a criatura
    const creatureWallTrace = this.world.raycastWorld(muzzle, dir, dist + 3);
    const creatureBlocked = creatureWallTrace.hit && creatureWallTrace.distance < dist - 0.12;
    if (!creatureBlocked && Math.random() < effHitChance) {
      const dmg = def.damage * b.damageMult * Math.max(0.95, dmgScale * 1.45) * (isHead ? 1.85 : 1.35);
      const res = creatureSys.damageCreature(
        c,
        dmg,
        b.id,
        b.name,
        false,
        def.name,
        isHead,
        onKill
      );
      if (res.killed) {
        b.kills++;
        if (b.targetEnemyId === c.id) {
          b.targetEnemyId = null;
        }
      }
    }
  }

  /**
   * Som do tiro de bot. Em celular fraco limita a ~10 sons/s: em tiroteio com
   * 100+ operadores criar um nó WebAudio por disparo custava vários ms por frame.
   */
  private playBotShotSfx(
    category: Parameters<AudioSystem['playGunshot']>[0],
    weaponId: string,
    dist: number,
    pos: THREE.Vector3
  ): void {
    if (this.weakMobile) {
      const now = performance.now();
      if (now - this.lastBotShotSfxMs < 180) return;
      this.lastBotShotSfxMs = now;
    }
    this.audio.playGunshot(category, false, dist, pos, weaponId);
  }

  /**
   * Prende o bot no piso real da arena do TDM: a plataforma plana ou o caixote/
   * contêiner em que ele subiu. Antes ele era forçado na altura do terreno, então
   * quem estava em cima de um contêiner de 2,9 m era puxado para dentro dele.
   * Só corrige diferenças grandes, para não cortar salto nem subida.
   */
  private snapBotToTdmFloor(b: BotAgent, tolerance = 0.45): void {
    if (b.isSwimming || b.isGrappling || b.state === 'PARACHUTE' || b.state === 'PLANE') return;
    const support = this.world.getSupportY(b.position.x, b.position.z, b.position.y + 1.4);
    const diff = b.position.y - support;
    // Afundado: puxa para cima na hora. Flutuando: só corrige se já está parado no ar.
    if (diff < -0.4 || (diff > tolerance && b.isGrounded && b.velY <= 0.01)) {
      b.position.y = support;
      b.velY = 0;
      b.isGrounded = true;
    }
  }

  /** Tira da cena o bot que está além da distância de desenho, mesmo quando a IA foi adiada. */
  private parkFarBotIfHidden(b: BotAgent, distToPlayer: number): void {
    if (b.inVehicleId || b.isTeammate) return;
    const showDist = this.weakMobile ? 75 : 260;
    if (distToPlayer >= showDist && (b.meshVisible || !isSubtreeParked(b.rig.group))) {
      b.meshVisible = false;
      setSubtreeVisible(b.rig.group, false);
    }
  }

  /** Sincroniza animações procedurais do bot sem deslizar parado e oculta quando dentro de veículos */
  private syncBotVisual(b: BotAgent, distToPlayer: number, dt: number, forceShowPassenger = false): void {
    // TDM: prende os pés dos bots no piso REAL da arena (plataforma plana ou o
    // caixote/contêiner em que ele subiu). Antes a altura era forçada no terreno,
    // então quem estava sobre um contêiner de 2,9 m era puxado para dentro dele.
    // Bot de rede já recebe o Y do piso no syncFromServer: um segundo encaixe
    // aqui puxava o corpo de volta e recriava o tremor vertical.
    if (this.tdmArena && !b.netSynced && b.state !== 'DEAD' && b.state !== 'DYING') {
      this.snapBotToTdmFloor(b);
    }

    // Distância de desenho dos operadores. PC: 260m cobre qualquer mira de sniper
    // (antes 170m e o inimigo sumia no meio do tiro). Celular: 95m/72m ainda é LOD
    // agressivo — cada operador tem ~30 malhas — mas sem desaparecer a 68m.
    // Mesma distância de visão no PC e no celular: o que se vê em um se vê no outro.
    // Celular fraco: só desenha operadores até 100 m (acima disso são poucos pixels e
    // o custo de desenho + matrizes derruba o FPS).
    const showDist = this.weakMobile ? 75 : 260;
    const shouldShow = distToPlayer < showDist && (!b.inVehicleId || forceShowPassenger);
    if (shouldShow !== b.meshVisible) {
      b.meshVisible = shouldShow;
      // Boneco distante sai da cena de verdade: sem desenho e sem traversal de matrizes
      // (os ~47 nós de cada um dos 149 operadores custavam ~2,4 ms/frame só de CPU).
      setSubtreeVisible(b.rig.group, shouldShow);
    } else if (!shouldShow && b.rig.group.parent) {
      // Garante a poda já no primeiro frame, quando o estado inicial ainda não passou
      // pelo caminho de transição acima.
      setSubtreeVisible(b.rig.group, false);
    }
    if (!shouldShow) return;

    // LOD: bolsos, antenas, coldres e placas só de perto (corta ~60% dos draw calls distantes)
    const showDetail =
      distToPlayer < (this.veryLow ? 30 : this.weakMobile ? 40 : this.mobileLod ? 52 : 78);
    if (showDetail !== b.detailVisible) {
      b.detailVisible = showDetail;
      for (let i = 0; i < b.detailMeshes.length; i++) b.detailMeshes[i].visible = showDetail;
    }

    // Sombra de corpo só perto: a passada de sombra redesenha o mapa inteiro e, com 149
    // bots, cada corpo distante custava draw calls sem diferença visível.
    const castBodyShadow = distToPlayer < (this.weakMobile ? 26 : 48);
    if (b.shadowCastVisible !== castBodyShadow) {
      b.shadowCastVisible = castBodyShadow;
      b.rig.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.name === 'rig_merged' && !o.userData.noShadow) {
          mesh.castShadow = castBodyShadow;
        }
      });
    }

    b.rig.group.position.copy(b.position);
    b.rig.group.rotation.set(0, b.yaw, 0);

    if (b.state === 'PARACHUTE') return;

    // Fora do campo de visão ninguém vê a animação: pula o cálculo de pose (não há perda visual).
    if (this.hasViewFrustum) {
      this.viewSphere.center.set(b.position.x, b.position.y + 1.15, b.position.z);
      this.viewSphere.radius = 1.35;
      if (!this.viewFrustum.intersectsSphere(this.viewSphere)) return;
    }

    // Reanimado: animação de levantar roda em todo frame (sem LOD), para não travar
    // na pose caída (perna torta) quando o bot estiver distante.
    if (b.state !== 'DOWNED' && b.state !== 'DEAD' && b.state !== 'DYING') {
      if (updateDownedOperatorGetUp(b.rig, dt, this.sampleDownedGround)) {
        // Animação de levantar (1 s) controla a pose antes de devolver ao estado normal.
        return;
      }
    }
    if (b.state === 'DEAD' || b.state === 'DYING') {
      resetDownedOperatorAnimator(b.rig);
    }

    // LOD de animação imperceptível: acima de 95 m a pose é recalculada a ~30 Hz
    // usando o dt acumulado, então a velocidade da animação continua idêntica.
    // Perto do jogador a pose roda em todo frame (nenhuma perda visual).
    const poseLodDist = this.veryLow ? 34 : this.weakMobile ? 14 : this.mobileLod ? 52 : 120;
    // Bot deslizando atualiza a pose em todo frame (curto, ~0,6 s): acumular dt
    // fazia a pose de slide "saltar" e piscar.
    if (b.isSliding) {
      b.poseAccum = 0;
    } else if (distToPlayer > poseLodDist) {
      const acc = (b.poseAccum ?? 0) + dt;
      if (acc < (this.weakMobile ? 0.06 : 0.0215)) {
        b.poseAccum = acc;
        return;
      }
      b.poseAccum = 0;
      dt = acc;
    } else if (b.poseAccum) {
      b.poseAccum = 0;
    }

    if (b.state === 'DOWNED') {
      // Nocauteado: de quatro (joelhos + mãos), com queda/parado/rastejar animados por AnimationMixer.
      applyDownedOperatorPose(b.rig, dt, 14, {
        moving: b.currentSpeed > 0.15,
        groundSampler: this.sampleDownedGround,
      });
      return;
    }

    if (b.isSwimming) {
      const swimKick = Math.sin(b.swimPhase) * 0.62;
      const kick = b.fireAnimTimer > 0 ? (b.fireAnimTimer / 0.14) * 0.24 : 0;
      b.rig.leftLeg.position.y = THREE.MathUtils.damp(b.rig.leftLeg.position.y, 0.78, 16, dt);
      b.rig.rightLeg.position.y = THREE.MathUtils.damp(b.rig.rightLeg.position.y, 0.78, 16, dt);
      b.rig.leftLeg.rotation.x = THREE.MathUtils.damp(b.rig.leftLeg.rotation.x, 0.22 + swimKick, 14, dt);
      b.rig.rightLeg.rotation.x = THREE.MathUtils.damp(b.rig.rightLeg.rotation.x, 0.22 - swimKick, 14, dt);
      b.rig.leftShin.rotation.x = THREE.MathUtils.damp(
        b.rig.leftShin.rotation.x,
        Math.max(0, -swimKick) * 0.55,
        14,
        dt
      );
      b.rig.rightShin.rotation.x = THREE.MathUtils.damp(
        b.rig.rightShin.rotation.x,
        Math.max(0, swimKick) * 0.55,
        14,
        dt
      );
      b.rig.leftLeg.rotation.z = THREE.MathUtils.damp(b.rig.leftLeg.rotation.z, 0, 12, dt);
      b.rig.rightLeg.rotation.z = THREE.MathUtils.damp(b.rig.rightLeg.rotation.z, 0, 12, dt);

      b.rig.torso.rotation.x = THREE.MathUtils.damp(
        b.rig.torso.rotation.x,
        b.state === 'ENGAGE' ? 0.62 : 1.08,
        12,
        dt
      );
      b.rig.torso.rotation.y = THREE.MathUtils.damp(b.rig.torso.rotation.y, Math.sin(b.swimPhase) * 0.14, 12, dt);
      b.rig.torso.rotation.z = THREE.MathUtils.damp(b.rig.torso.rotation.z, 0, 12, dt);
      b.rig.torso.position.y = THREE.MathUtils.damp(
        b.rig.torso.position.y,
        0.74 + Math.sin(b.swimPhase) * 0.04,
        12,
        dt
      );
      b.rig.head.rotation.x = THREE.MathUtils.damp(b.rig.head.rotation.x, -0.68, 12, dt);
      b.rig.head.rotation.y = THREE.MathUtils.damp(b.rig.head.rotation.y, 0, 10, dt);

      const rSwimArm = b.state === 'ENGAGE' ? -0.95 - kick : -1.45 + Math.sin(b.swimPhase) * 1.05;
      const lSwimArm = -1.45 - Math.sin(b.swimPhase) * 1.05;
      b.rig.rightArm.rotation.x = THREE.MathUtils.damp(b.rig.rightArm.rotation.x, rSwimArm, 14, dt);
      b.rig.leftArm.rotation.x = THREE.MathUtils.damp(b.rig.leftArm.rotation.x, lSwimArm, 14, dt);
      b.rig.leftArm.rotation.z = THREE.MathUtils.damp(b.rig.leftArm.rotation.z, -0.38, 12, dt);
      b.rig.rightArm.rotation.z = THREE.MathUtils.damp(b.rig.rightArm.rotation.z, 0.38, 12, dt);
      b.rig.leftForearm.rotation.x = THREE.MathUtils.damp(b.rig.leftForearm.rotation.x, -0.35, 12, dt);
      b.rig.rightForearm.rotation.x = THREE.MathUtils.damp(b.rig.rightForearm.rotation.x, -0.45, 12, dt);
      return;
    }

    if (b.isSliding && b.slideTimer > 0) {
      // Pose autêntica BO6/Warzone com trigonometria anti-clipping (botas e joelhos sempre acima do piso)
      // Gira para a direção do deslize com transição suave (sem estalo ao entrar no slide)
      const slideYaw = Math.atan2(b.slideDirX, b.slideDirZ);
      const curYaw = b.rig.group.rotation.y;
      const dSlideYaw = Math.atan2(Math.sin(slideYaw - curYaw), Math.cos(slideYaw - curYaw));
      b.rig.group.rotation.set(0, curYaw + dSlideYaw * (1 - Math.exp(-14 * dt)), 0);
      b.rig.rightLeg.position.y = THREE.MathUtils.damp(b.rig.rightLeg.position.y, 0.41, 20, dt);
      b.rig.leftLeg.position.y = THREE.MathUtils.damp(b.rig.leftLeg.position.y, 0.38, 20, dt);
      b.rig.rightLeg.rotation.x = THREE.MathUtils.damp(b.rig.rightLeg.rotation.x, -1.52, 20, dt);
      b.rig.leftLeg.rotation.x = THREE.MathUtils.damp(b.rig.leftLeg.rotation.x, -0.22, 20, dt);
      b.rig.rightLeg.rotation.z = THREE.MathUtils.damp(b.rig.rightLeg.rotation.z, -0.08, 18, dt);
      b.rig.leftLeg.rotation.z = THREE.MathUtils.damp(b.rig.leftLeg.rotation.z, 1.16, 18, dt);
      b.rig.rightShin.rotation.x = THREE.MathUtils.damp(b.rig.rightShin.rotation.x, 0.86, 20, dt);
      b.rig.leftShin.rotation.x = THREE.MathUtils.damp(b.rig.leftShin.rotation.x, 1.58, 20, dt);
      b.rig.torso.position.y = THREE.MathUtils.damp(b.rig.torso.position.y, 0.40, 20, dt);
      b.rig.torso.rotation.x = THREE.MathUtils.damp(b.rig.torso.rotation.x, -0.78, 20, dt);
      b.rig.torso.rotation.y = THREE.MathUtils.damp(b.rig.torso.rotation.y, 0.26, 18, dt);
      b.rig.torso.rotation.z = THREE.MathUtils.damp(b.rig.torso.rotation.z, -0.14, 18, dt);
      b.rig.head.rotation.x = THREE.MathUtils.damp(b.rig.head.rotation.x, 0.72, 18, dt);
      b.rig.head.rotation.y = THREE.MathUtils.damp(b.rig.head.rotation.y, -0.24, 18, dt);
      b.rig.leftArm.rotation.x = THREE.MathUtils.damp(b.rig.leftArm.rotation.x, 1.62, 20, dt);
      b.rig.leftArm.rotation.y = THREE.MathUtils.damp(b.rig.leftArm.rotation.y, 0, 18, dt);
      b.rig.leftArm.rotation.z = THREE.MathUtils.damp(b.rig.leftArm.rotation.z, 0.32, 18, dt);
      b.rig.leftForearm.rotation.x = THREE.MathUtils.damp(b.rig.leftForearm.rotation.x, 0.24, 18, dt);
      b.rig.rightArm.rotation.x = THREE.MathUtils.damp(b.rig.rightArm.rotation.x, 0.42, 18, dt);
      b.rig.rightArm.rotation.y = THREE.MathUtils.damp(b.rig.rightArm.rotation.y, -0.22, 18, dt);
      b.rig.rightArm.rotation.z = THREE.MathUtils.damp(b.rig.rightArm.rotation.z, 0.10, 16, dt);
      b.rig.rightForearm.rotation.x = THREE.MathUtils.damp(b.rig.rightForearm.rotation.x, -0.64, 16, dt);
      return;
    }

    if (b.isGrappling) {
      // Pose dinâmica no ar sendo puxado pelo Gancho Tático (braço esquerdo esticado no cabo)
      b.rig.leftLeg.position.y = THREE.MathUtils.damp(b.rig.leftLeg.position.y, 0.72, 16, dt);
      b.rig.rightLeg.position.y = THREE.MathUtils.damp(b.rig.rightLeg.position.y, 0.72, 16, dt);
      b.rig.leftLeg.rotation.x = THREE.MathUtils.damp(b.rig.leftLeg.rotation.x, 0.42, 16, dt);
      b.rig.rightLeg.rotation.x = THREE.MathUtils.damp(b.rig.rightLeg.rotation.x, -0.35, 16, dt);
      b.rig.leftShin.rotation.x = THREE.MathUtils.damp(b.rig.leftShin.rotation.x, 0.85, 16, dt);
      b.rig.rightShin.rotation.x = THREE.MathUtils.damp(b.rig.rightShin.rotation.x, 0.65, 16, dt);
      b.rig.leftLeg.rotation.z = THREE.MathUtils.damp(b.rig.leftLeg.rotation.z, 0.12, 12, dt);
      b.rig.rightLeg.rotation.z = THREE.MathUtils.damp(b.rig.rightLeg.rotation.z, -0.12, 12, dt);
      b.rig.torso.position.y = THREE.MathUtils.damp(b.rig.torso.position.y, 0.76, 16, dt);
      b.rig.torso.rotation.x = THREE.MathUtils.damp(b.rig.torso.rotation.x, 0.42, 16, dt);
      b.rig.torso.rotation.y = THREE.MathUtils.damp(b.rig.torso.rotation.y, 0.14, 14, dt);
      b.rig.torso.rotation.z = THREE.MathUtils.damp(b.rig.torso.rotation.z, 0, 14, dt);
      b.rig.head.rotation.x = THREE.MathUtils.damp(b.rig.head.rotation.x, -0.32, 14, dt);
      b.rig.head.rotation.y = THREE.MathUtils.damp(b.rig.head.rotation.y, 0, 14, dt);
      b.rig.leftArm.rotation.x = THREE.MathUtils.damp(b.rig.leftArm.rotation.x, -1.65, 18, dt);
      b.rig.leftArm.rotation.y = THREE.MathUtils.damp(b.rig.leftArm.rotation.y, 0, 14, dt);
      b.rig.leftArm.rotation.z = THREE.MathUtils.damp(b.rig.leftArm.rotation.z, 0.1, 14, dt);
      b.rig.leftForearm.rotation.x = THREE.MathUtils.damp(b.rig.leftForearm.rotation.x, -0.15, 16, dt);
      b.rig.rightArm.rotation.x = THREE.MathUtils.damp(b.rig.rightArm.rotation.x, -0.35, 14, dt);
      b.rig.rightArm.rotation.y = THREE.MathUtils.damp(b.rig.rightArm.rotation.y, 0.1, 14, dt);
      b.rig.rightArm.rotation.z = THREE.MathUtils.damp(b.rig.rightArm.rotation.z, 0.12, 14, dt);
      b.rig.rightForearm.rotation.x = THREE.MathUtils.damp(b.rig.rightForearm.rotation.x, -0.72, 14, dt);
      return;
    }

    // Saqueando baú: ajoelha e remexe a caixa com as duas mãos
    if (b.state === 'LOOT' && b.lootContainerId) {
      const rummage = Math.sin(b.walkPhase * 1.7) * 0.13;
      b.rig.leftLeg.position.y = THREE.MathUtils.damp(b.rig.leftLeg.position.y, 0.50, 16, dt);
      b.rig.rightLeg.position.y = THREE.MathUtils.damp(b.rig.rightLeg.position.y, 0.50, 16, dt);
      b.rig.leftLeg.rotation.x = THREE.MathUtils.damp(b.rig.leftLeg.rotation.x, -1.28, 16, dt);
      b.rig.rightLeg.rotation.x = THREE.MathUtils.damp(b.rig.rightLeg.rotation.x, -1.02, 16, dt);
      b.rig.leftLeg.rotation.z = THREE.MathUtils.damp(b.rig.leftLeg.rotation.z, 0.06, 14, dt);
      b.rig.rightLeg.rotation.z = THREE.MathUtils.damp(b.rig.rightLeg.rotation.z, -0.06, 14, dt);
      b.rig.leftShin.rotation.x = THREE.MathUtils.damp(b.rig.leftShin.rotation.x, 1.52, 16, dt);
      b.rig.rightShin.rotation.x = THREE.MathUtils.damp(b.rig.rightShin.rotation.x, 1.34, 16, dt);
      b.rig.torso.position.y = THREE.MathUtils.damp(b.rig.torso.position.y, 0.60, 16, dt);
      b.rig.torso.rotation.x = THREE.MathUtils.damp(b.rig.torso.rotation.x, 0.44, 16, dt);
      b.rig.torso.rotation.y = THREE.MathUtils.damp(b.rig.torso.rotation.y, rummage * 0.4, 14, dt);
      b.rig.torso.rotation.z = THREE.MathUtils.damp(b.rig.torso.rotation.z, 0, 14, dt);
      b.rig.head.rotation.x = THREE.MathUtils.damp(b.rig.head.rotation.x, 0.34, 14, dt);
      b.rig.head.rotation.y = THREE.MathUtils.damp(b.rig.head.rotation.y, 0, 12, dt);
      b.rig.leftArm.rotation.x = THREE.MathUtils.damp(b.rig.leftArm.rotation.x, -1.12 + rummage, 18, dt);
      b.rig.leftArm.rotation.y = THREE.MathUtils.damp(b.rig.leftArm.rotation.y, 0.12, 14, dt);
      b.rig.leftArm.rotation.z = THREE.MathUtils.damp(b.rig.leftArm.rotation.z, 0.22, 14, dt);
      b.rig.leftForearm.rotation.x = THREE.MathUtils.damp(b.rig.leftForearm.rotation.x, -0.55, 16, dt);
      b.rig.rightArm.rotation.x = THREE.MathUtils.damp(b.rig.rightArm.rotation.x, -0.88 - rummage, 18, dt);
      b.rig.rightArm.rotation.y = THREE.MathUtils.damp(b.rig.rightArm.rotation.y, -0.12, 14, dt);
      b.rig.rightArm.rotation.z = THREE.MathUtils.damp(b.rig.rightArm.rotation.z, -0.20, 14, dt);
      b.rig.rightForearm.rotation.x = THREE.MathUtils.damp(b.rig.rightForearm.rotation.x, -0.62, 16, dt);
      return;
    }

    const isHealing = b.state === 'HEAL' || b.reviveTargetId !== null;

    // Inércia de frenagem estilo The Last of Us Part II nos bots
    const prevSpd = b.prevAnimSpeed ?? 0;
    let brakeT = b.stopBrakeTimer ?? 0;
    let brakeStr = b.stopBrakeStrength ?? 0;
    let brakeSide = b.stopBrakeSide ?? 1;
    if (b.isGrounded && !isHealing && prevSpd > 3.8 && b.currentSpeed < prevSpd - 0.9 && b.currentSpeed < 2.2 && brakeT <= 0.04) {
      brakeT = 0.42;
      brakeStr = THREE.MathUtils.clamp((prevSpd - 3.0) / 5.0, 0.35, 1.0);
      brakeSide = Math.sin(b.walkPhase) >= 0 ? 1 : -1;
    }
    if (b.currentSpeed > 3.2 || !b.isGrounded) {
      brakeT = Math.max(0, brakeT - dt * 4.0);
    } else if (brakeT > 0) {
      brakeT = Math.max(0, brakeT - dt);
    }
    b.prevAnimSpeed = THREE.MathUtils.damp(prevSpd, b.currentSpeed, 8, dt);
    b.stopBrakeTimer = brakeT;
    b.stopBrakeStrength = brakeStr;
    b.stopBrakeSide = brakeSide;

    const brakeP = brakeT > 0 ? 1 - brakeT / 0.42 : 0;
    const brakeCurve = brakeT > 0 ? Math.sin(brakeP * Math.PI) * Math.pow(1 - brakeP, 0.4) * brakeStr : 0;
    const brakeFollow = brakeT > 0 ? Math.sin(brakeP * Math.PI * 1.35) * (1 - brakeP) * brakeStr : 0;

    b.rig.leftLeg.position.y = THREE.MathUtils.damp(
      b.rig.leftLeg.position.y,
      isHealing ? 0.56 : 0.78 - brakeCurve * 0.075,
      16,
      dt
    );
    b.rig.rightLeg.position.y = THREE.MathUtils.damp(
      b.rig.rightLeg.position.y,
      isHealing ? 0.56 : 0.78 - brakeCurve * 0.075,
      16,
      dt
    );

    if (!b.isGrounded) {
      // Pose no ar ao pular obstáculos ou fazer jump-shot com joelhos flexionados
      b.rig.leftLeg.rotation.x = THREE.MathUtils.damp(b.rig.leftLeg.rotation.x, -0.62, 16, dt);
      b.rig.rightLeg.rotation.x = THREE.MathUtils.damp(b.rig.rightLeg.rotation.x, 0.36, 16, dt);
      b.rig.leftShin.rotation.x = THREE.MathUtils.damp(b.rig.leftShin.rotation.x, 0.75, 16, dt);
      b.rig.rightShin.rotation.x = THREE.MathUtils.damp(b.rig.rightShin.rotation.x, 0.55, 16, dt);
      b.rig.leftLeg.rotation.z = THREE.MathUtils.damp(b.rig.leftLeg.rotation.z, 0.08, 12, dt);
      b.rig.rightLeg.rotation.z = THREE.MathUtils.damp(b.rig.rightLeg.rotation.z, -0.08, 12, dt);
      b.rig.torso.rotation.x = THREE.MathUtils.damp(b.rig.torso.rotation.x, 0.16, 14, dt);
      b.rig.torso.rotation.y = THREE.MathUtils.damp(b.rig.torso.rotation.y, 0, 12, dt);
      b.rig.torso.rotation.z = THREE.MathUtils.damp(b.rig.torso.rotation.z, 0, 12, dt);
      b.rig.torso.position.y = THREE.MathUtils.damp(b.rig.torso.position.y, 0.80, 14, dt);
      b.rig.leftArm.rotation.x = THREE.MathUtils.damp(b.rig.leftArm.rotation.x, -0.45, 14, dt);
      b.rig.leftArm.rotation.y = THREE.MathUtils.damp(b.rig.leftArm.rotation.y, -0.42, 14, dt);
      b.rig.rightArm.rotation.x = THREE.MathUtils.damp(b.rig.rightArm.rotation.x, -0.38, 14, dt);
      b.rig.rightArm.rotation.y = THREE.MathUtils.damp(b.rig.rightArm.rotation.y, 0.1, 14, dt);
      b.rig.leftForearm.rotation.x = THREE.MathUtils.damp(b.rig.leftForearm.rotation.x, -0.68, 14, dt);
      b.rig.rightForearm.rotation.x = THREE.MathUtils.damp(b.rig.rightForearm.rotation.x, -0.72, 14, dt);
      return;
    }

    const moveFactor = THREE.MathUtils.clamp(b.currentSpeed / 6.2, 0, 1);
    const isFastSprint = b.currentSpeed > 6.2;
    const legAmp = isFastSprint ? 0.82 : 0.56;
    const swing = Math.sin(b.walkPhase) * legAmp * moveFactor;
    const lLegBrake = brakeSide > 0 ? -0.42 * brakeCurve : 0.32 * brakeCurve;
    const rLegBrake = brakeSide > 0 ? 0.32 * brakeCurve : -0.42 * brakeCurve;

    b.rig.leftLeg.rotation.x = THREE.MathUtils.damp(
      b.rig.leftLeg.rotation.x,
      isHealing ? -0.58 : swing + lLegBrake,
      16,
      dt
    );
    b.rig.rightLeg.rotation.x = THREE.MathUtils.damp(
      b.rig.rightLeg.rotation.x,
      isHealing ? -0.58 : -swing + rLegBrake,
      16,
      dt
    );
    b.rig.leftLeg.rotation.z = THREE.MathUtils.damp(b.rig.leftLeg.rotation.z, 0.03 * (1 - moveFactor), 12, dt);
    b.rig.rightLeg.rotation.z = THREE.MathUtils.damp(b.rig.rightLeg.rotation.z, -0.03 * (1 - moveFactor), 12, dt);

    const kneeAmp = isFastSprint ? 1.02 : 0.78;
    const lKnee = isHealing ? 0.95 : Math.max(0, -Math.cos(b.walkPhase)) * kneeAmp * moveFactor + brakeCurve * 0.48;
    const rKnee = isHealing ? 0.95 : Math.max(0, Math.cos(b.walkPhase)) * kneeAmp * moveFactor + brakeCurve * 0.48;
    b.rig.leftShin.rotation.x = THREE.MathUtils.damp(b.rig.leftShin.rotation.x, lKnee, 18, dt);
    b.rig.rightShin.rotation.x = THREE.MathUtils.damp(b.rig.rightShin.rotation.x, rKnee, 18, dt);

    // Tronco estilo TLOU2 com peso na pisada e desaceleração
    const strideBounceY = -Math.abs(Math.sin(b.walkPhase)) * (isFastSprint ? 0.048 : 0.024) * moveFactor;
    const targetTorsoPitch = isHealing
      ? 0.38
      : isFastSprint
        ? 0.24
        : moveFactor > 0.15
          ? 0.11 * moveFactor
          : 0.03 + brakeFollow * 0.22;
    const targetTorsoYaw =
      moveFactor > 0.1
        ? moveFactor * Math.sin(b.walkPhase) * (isFastSprint ? 0.13 : 0.06)
        : brakeCurve * 0.12 * brakeSide;
    // Respiração e balanço lateral: dá vida ao bot parado e naturalidade ao andar
    b.breathPhase = (b.breathPhase ?? Math.random() * 6.28) + dt;
    const idleK = 1 - moveFactor;
    const breath = Math.sin(b.breathPhase * 1.55) * idleK;
    const walkSwayX = Math.sin(b.walkPhase) * 0.016 * moveFactor;
    const walkRoll = Math.sin(b.walkPhase) * 0.036 * moveFactor + brakeCurve * 0.05 * brakeSide;
    const targetTorsoY = isHealing ? 0.54 : 0.78 + strideBounceY - brakeCurve * 0.08 + breath * 0.006;
    b.rig.torso.rotation.x = THREE.MathUtils.damp(b.rig.torso.rotation.x, targetTorsoPitch, 14, dt);
    b.rig.torso.rotation.y = THREE.MathUtils.damp(b.rig.torso.rotation.y, targetTorsoYaw, 14, dt);
    b.rig.torso.rotation.z = THREE.MathUtils.damp(b.rig.torso.rotation.z, walkRoll, 12, dt);
    b.rig.torso.position.y = THREE.MathUtils.damp(b.rig.torso.position.y, targetTorsoY, 14, dt);
    b.rig.torso.position.x = THREE.MathUtils.damp(b.rig.torso.position.x, walkSwayX, 12, dt);

    const headYawTarget =
      b.state === 'ENGAGE'
        ? -targetTorsoYaw * 0.5
        : Math.sin(b.walkPhase * 0.25) * 0.14 * moveFactor + Math.sin(b.breathPhase * 0.6) * 0.06 * idleK;
    b.rig.head.rotation.y = THREE.MathUtils.damp(b.rig.head.rotation.y, headYawTarget, 10, dt);
    b.rig.head.rotation.x = THREE.MathUtils.damp(b.rig.head.rotation.x, -targetTorsoPitch * 0.5, 10, dt);

    // Empunhadura realista com duas mãos na arma (fuzil nivelado à frente na mão direita)
    const kick = b.fireAnimTimer > 0 ? (b.fireAnimTimer / 0.14) * 0.22 : 0;
    const isOneHand = WEAPONS[b.weaponId]?.category === 'pistol' || WEAPONS[b.weaponId]?.category === 'melee';
    const isLowReady = isFastSprint && b.state !== 'ENGAGE';
    const sprintPump = Math.sin(b.walkPhase) * 0.15 * moveFactor;

    const rArmTarget =
      b.reloadTimer > 0
        ? -0.15
        : b.state === 'ENGAGE'
          ? -0.34 - targetTorsoPitch * 0.65 - kick
          : isLowReady
            ? -0.22 + sprintPump
            : -0.28 - targetTorsoPitch * 0.5 + brakeCurve * 0.14 + breath * 0.025;
    const lArmTarget =
      b.reloadTimer > 0
        ? (b.reloadTimer > 1.0 ? 0.28 : -0.58)
        : isOneHand
          ? 0.08 - Math.sin(b.walkPhase) * 0.24 * moveFactor
          : b.state === 'ENGAGE'
            ? -0.44 - targetTorsoPitch * 0.65 - kick
            : isLowReady
              ? -0.38 - sprintPump * 0.7
              : -0.38 - targetTorsoPitch * 0.5 + brakeCurve * 0.14 + breath * 0.025;

    b.rig.rightArm.rotation.x = THREE.MathUtils.damp(b.rig.rightArm.rotation.x, rArmTarget, 16, dt);
    b.rig.rightArm.rotation.y = THREE.MathUtils.damp(
      b.rig.rightArm.rotation.y,
      isLowReady && !isOneHand ? 0.32 : 0.1,
      14,
      dt
    );
    b.rig.leftArm.rotation.x = THREE.MathUtils.damp(b.rig.leftArm.rotation.x, lArmTarget, 16, dt);
    b.rig.leftArm.rotation.y = THREE.MathUtils.damp(
      b.rig.leftArm.rotation.y,
      isOneHand ? -0.05 : isLowReady ? -0.5 : -0.44,
      14,
      dt
    );
    b.rig.leftArm.rotation.z = THREE.MathUtils.damp(b.rig.leftArm.rotation.z, isOneHand ? -0.08 : -0.16, 12, dt);
    b.rig.rightArm.rotation.z = THREE.MathUtils.damp(
      b.rig.rightArm.rotation.z,
      isLowReady && !isOneHand ? 0.14 : 0.06,
      12,
      dt
    );
    b.rig.leftForearm.rotation.x = THREE.MathUtils.damp(
      b.rig.leftForearm.rotation.x,
      isOneHand ? -0.32 : b.state === 'ENGAGE' ? -0.72 : -0.66,
      16,
      dt
    );
    b.rig.rightForearm.rotation.x = THREE.MathUtils.damp(
      b.rig.rightForearm.rotation.x,
      b.state === 'ENGAGE' ? -0.66 : isLowReady && !isOneHand ? -0.48 : -0.70,
      16,
      dt
    );
  }
}
