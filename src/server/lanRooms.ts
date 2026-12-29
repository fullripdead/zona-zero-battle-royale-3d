import { RARITY_DAMAGE_MULT, WEAPONS } from '../game/constants';

export interface LiveSocketLike {
  readyState: number;
  bufferedAmount?: number;
  send(data: string): void;
  sendUnreliable?(data: string): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  close?: () => void;
}

export interface LanOutboxTarget {
  id: string;
  outbox: Array<Record<string, unknown>>;
  liveWs?: LiveSocketLike | null;
}

function enqueuePacket(
  target: LanOutboxTarget,
  payload: Record<string, unknown>,
  preSerialized?: string
): void {
  const type = String(payload.type || '');
  // Se o cliente está em WebSocket / WebRTC direto (readyState === 1 OPEN), entrega instantaneamente sem esperar polling!
  if (target.liveWs && target.liveWs.readyState === 1) {
    // Evita bufferbloat / pico de ping: descarta match:tick se o buffer já estiver congestionado (> 12KB)
    if (type === 'match:tick' && (target.liveWs.bufferedAmount ?? 0) > 12288) {
      return;
    }
    try {
      const serialized = preSerialized ?? JSON.stringify(payload);
      if ((type === 'match:tick' || type === 'ping:server') && target.liveWs.sendUnreliable) {
        target.liveWs.sendUnreliable(serialized);
      } else {
        target.liveWs.send(serialized);
      }
      return;
    } catch {
      // Caso o socket falhe no envio, cai para a fila outbox de fallback
    }
  }
  // Coalesce match:tick and rooms:list so the outbox always holds the freshest snapshot
  if (type === 'match:tick' || type === 'rooms:list' || type === 'room:state') {
    for (let i = target.outbox.length - 1; i >= 0; i--) {
      if (target.outbox[i].type === type) {
        target.outbox.splice(i, 1);
      }
    }
  }
  target.outbox.push(payload);
  if (target.outbox.length > 160) {
    target.outbox.splice(0, target.outbox.length - 160);
  }
}

export interface ServerGasPhase {
  phase: number;
  waitSeconds: number;
  shrinkSeconds: number;
  targetRadius: number;
  dps: number;
}

export const SERVER_INITIAL_ZONE_RADIUS = 1280;

export const SERVER_GAS_PHASES: ServerGasPhase[] = [
  { phase: 1, waitSeconds: 65, shrinkSeconds: 70, targetRadius: 860, dps: 2 },
  { phase: 2, waitSeconds: 55, shrinkSeconds: 60, targetRadius: 580, dps: 3.5 },
  { phase: 3, waitSeconds: 45, shrinkSeconds: 50, targetRadius: 380, dps: 5.5 },
  { phase: 4, waitSeconds: 40, shrinkSeconds: 45, targetRadius: 240, dps: 8 },
  { phase: 5, waitSeconds: 35, shrinkSeconds: 40, targetRadius: 140, dps: 12 },
  { phase: 6, waitSeconds: 30, shrinkSeconds: 35, targetRadius: 72, dps: 16 },
  { phase: 7, waitSeconds: 25, shrinkSeconds: 30, targetRadius: 30, dps: 22 },
  { phase: 8, waitSeconds: 20, shrinkSeconds: 25, targetRadius: 4, dps: 28 },
];

export const SERVER_WATER_LEVEL = -1.6;
const SERVER_MAP_HALF = 1200;

function srvSmoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function srvLerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function serverGroundHeightAt(x: number, z: number): number {
  const n1 = Math.sin(x * 0.0062) * Math.cos(z * 0.0062) * 5.2;
  const n2 = Math.sin(x * 0.016 + 1.2) * Math.sin(z * 0.015 - 0.7) * 1.8;
  const n3 = Math.cos((x + z) * 0.0032) * 3.4;
  let h = n1 + n2 + n3;

  h = srvLerp(h, 0.5, 1 - srvSmoothstep(145, 230, Math.hypot(x, z)));
  h = srvLerp(h, 2.2, 1 - srvSmoothstep(130, 220, Math.hypot(x + 580, z + 480)));
  h = srvLerp(h, 1.0, 1 - srvSmoothstep(125, 205, Math.hypot(x - 560, z + 420)));
  h = srvLerp(h, 1.4, 1 - srvSmoothstep(110, 190, Math.hypot(x - 820, z - 40)));
  h = srvLerp(h, 1.1, 1 - srvSmoothstep(110, 190, Math.hypot(x + 820, z + 30)));

  // Mesmos platôs urbanos do cliente (sem isso os bots flutuam/afundam nessas cidades na LAN)
  h = srvLerp(h, 1.3, 1 - srvSmoothstep(125, 195, Math.hypot(x - 210, z + 460)));
  h = srvLerp(h, 1.0, 1 - srvSmoothstep(130, 200, Math.hypot(x + 320, z - 310)));
  h = srvLerp(h, 1.15, 1 - srvSmoothstep(120, 185, Math.hypot(x - 780, z - 560)));
  h = srvLerp(h, 1.5, 1 - srvSmoothstep(115, 180, Math.hypot(x - 760, z + 680)));
  h += (1 - srvSmoothstep(35, 260, Math.hypot(x + 40, z + 780))) * 46.0;

  const hills: ReadonlyArray<[number, number, number, number, number]> = [
    [-310, -290, 48, 175, 22.5],
    [320, -680, 45, 170, 24.0],
    [780, -320, 45, 165, 20.0],
    [-410, 680, 50, 185, 23.5],
    [430, 790, 46, 175, 21.5],
    [-720, -250, 38, 140, 15.5],
    [280, -250, 36, 130, 14.0],
  ];
  for (let i = 0; i < hills.length; i++) {
    const [hx, hz, innerR, outerR, height] = hills[i];
    const d = Math.hypot(x - hx, z - hz);
    if (d < outerR) h += (1 - srvSmoothstep(innerR, outerR, d)) * height;
  }

  const distLake = Math.hypot(x - 520, z - 440);
  h -= (1 - srvSmoothstep(75, 195, distLake)) * 7.2;

  const fieldFlat = 1 - srvSmoothstep(120, 230, Math.hypot(x - 20, z - 740));
  h = srvLerp(h, 1.2 + Math.sin(x * 0.015) * 0.9, fieldFlat * 0.72);

  const corridorX = (1 - srvSmoothstep(18, 66, Math.abs(x))) * (1 - srvSmoothstep(880, 1060, Math.abs(z)));
  const corridorZ = (1 - srvSmoothstep(18, 66, Math.abs(z))) * (1 - srvSmoothstep(880, 1060, Math.abs(x)));
  const roadFloorMask = Math.max(corridorX, corridorZ);
  if (roadFloorMask > 0.01 && h < 0.8) {
    h = srvLerp(h, 0.85, roadFloorMask);
  }

  const edgeDist = Math.max(Math.abs(x), Math.abs(z));
  if (edgeDist > SERVER_MAP_HALF - 25) {
    const rim = srvSmoothstep(SERVER_MAP_HALF - 25, SERVER_MAP_HALF + 45, edgeDist);
    const cliff = Math.sin(x * 0.025) * Math.cos(z * 0.025) * 7 + 16;
    const drop = srvSmoothstep(SERVER_MAP_HALF + 65, 1500, edgeDist);
    h += rim * cliff - drop * 28;
  }

  return h;
}

function isDryServerSpot(x: number, z: number): boolean {
  if (Math.abs(x) >= SERVER_MAP_HALF - 45 || Math.abs(z) >= SERVER_MAP_HALF - 45) return false;
  return serverGroundHeightAt(x, z) >= SERVER_WATER_LEVEL + 0.85;
}

export const SERVER_POIS = [
  { x: 0, z: 0, radius: 210 },
  { x: -580, z: -480, radius: 190 },
  { x: 560, z: -420, radius: 185 },
  { x: -620, z: 420, radius: 230 },
  { x: -40, z: -780, radius: 185 },
  { x: 20, z: 740, radius: 220 },
  { x: 820, z: 40, radius: 175 },
  { x: -820, z: -30, radius: 175 },
];

function pickDryServerSpot(hintX?: number, hintZ?: number): { x: number; z: number } {
  if (hintX !== undefined && hintZ !== undefined) {
    if (isDryServerSpot(hintX, hintZ)) return { x: hintX, z: hintZ };
    const radii = [28, 56, 90, 130, 175, 225, 280];
    for (let rIdx = 0; rIdx < radii.length; rIdx++) {
      const r = radii[rIdx];
      for (let aIdx = 0; aIdx < 12; aIdx++) {
        const ang = (aIdx / 12) * Math.PI * 2;
        const cx = hintX + Math.cos(ang) * r;
        const cz = hintZ + Math.sin(ang) * r;
        if (isDryServerSpot(cx, cz)) return { x: cx, z: cz };
      }
    }
  }
  for (let k = 0; k < 20; k++) {
    const poi = SERVER_POIS[Math.floor(Math.random() * SERVER_POIS.length)];
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * poi.radius * 0.85;
    const px = poi.x + Math.cos(a) * r;
    const pz = poi.z + Math.sin(a) * r;
    if (isDryServerSpot(px, pz)) return { x: px, z: pz };
  }
  return { x: 0, z: 0 };
}

const SERVER_BOT_NAMES = [
  'Ghost_BR', 'Viper_07', 'Kestrel_X', 'TangoFox', 'ShadowUnit', 'DeltaBravo',
  'SniperWolf', 'SableOps', 'Nomad_99', 'ApexReaper', 'TitanZero', 'Cobalt_6',
  'Falcao_BR', 'LoboAlfa', 'PhantomOps', 'Specter_V', 'Cruzador', 'Sentinela',
  'Orion_BR', 'NukeStrike', 'Valquiria', 'Corsario', 'RaioNegro', 'Vanguard',
  'Mantis_7', 'TornadoX', 'KodiakOps', 'Mercenario', 'Raptor_22', 'Banshee',
];

const SERVER_WEAPONS = [
  'x16_tactical', 'm1911_heavy', 'revolver_357', 'glock_18_auto', 'usp_tactical',
  'mp5_spec', 'mp7_swift', 'ump45_tact', 'uzi_pro', 'bizon_pp19', 'mac10_blitz', 'mpx_elite',
  'm4a1_carbine', 'ak47_iron', 'grau_556', 'scar_h', 'fal_tactical', 'aug_bullpup', 'm13_stealth', 'as_val_sp', 'famas_fr',
  'r9_0_breacher', 'origin_12', 'jak12_auto', 'model_680', 'spas_12',
  'pkm_heavy', 'kar98k_marksman', 'm24_scout', 'dragunov_svd', 'm249_saw',
  'grenade_launcher', 'rocket_launcher',
];

/** Perfis de dificuldade idênticos ao modo offline (BotSystem.BOT_DIFFICULTY_PROFILES). */
const SERVER_BOT_PROFILES = {
  easy: {
    accJitter: 0.28, reactionDelay: 1.05, sightRange: 95, sniperSightRange: 235,
    dmgScale: 0.34, cooldownMult: 1.85, maxCap: 0.24, headshotChance: 0.02,
    moveSpeedMult: 0.9, creatureRange: 75, creatureHitChance: 0.78,
  },
  normal: {
    accJitter: 0.12, reactionDelay: 0.36, sightRange: 165, sniperSightRange: 315,
    dmgScale: 0.64, cooldownMult: 1.28, maxCap: 0.44, headshotChance: 0.075,
    moveSpeedMult: 1.14, creatureRange: 98, creatureHitChance: 0.89,
  },
  hard: {
    accJitter: 0.055, reactionDelay: 0.14, sightRange: 215, sniperSightRange: 375,
    dmgScale: 1.02, cooldownMult: 0.92, maxCap: 0.72, headshotChance: 0.18,
    moveSpeedMult: 1.3, creatureRange: 120, creatureHitChance: 0.96,
  },
};

/** Pools de armas dos bots iguais às do modo offline. */
const SERVER_BOT_WEAPON_POOLS = {
  easy: ['x16_tactical', 'mp5_spec', 'm4a1_carbine', 'r9_0_breacher', 'grenade_launcher'],
  normal: ['m4a1_carbine', 'ak47_iron', 'mp5_spec', 'scar_h', 'kar98k_marksman', 'grenade_launcher', 'rocket_launcher'],
  hard: ['m4a1_carbine', 'ak47_iron', 'scar_h', 'ax50_heavy', 'mp7_swift', 'grenade_launcher', 'rocket_launcher'],
};
const SERVER_ALLY_NAMES = ['Parceiro_Delta', 'Parceiro_Echo', 'Parceiro_Bravo', 'Parceiro_Alpha'];

function pickServerBotWeapon(
  difficulty: string,
  isAlly: boolean
): { id: string; mult: number } {
  if (isAlly) return { id: 'm4a1_carbine', mult: RARITY_DAMAGE_MULT.rare };
  const key = difficulty === 'easy' ? 'easy' : difficulty === 'hard' ? 'hard' : 'normal';
  const pool = SERVER_BOT_WEAPON_POOLS[key];
  const id = pool[Math.floor(Math.random() * pool.length)];
  const mult = RARITY_DAMAGE_MULT[key === 'hard' ? 'epic' : 'rare'];
  return { id, mult };
}

/** Arenas pequenas do TDM online (mesmas plataformas planas do modo offline). */
const SERVER_TDM_ARENAS: Array<{ id: string; name: string; x: number; z: number; size: number; y: number }> = [
  { id: 'yard', name: 'Pátio de Contêineres', x: -480, z: 250, y: 1.2, size: 96 },
  { id: 'plaza', name: 'Complexo Urbano', x: 430, z: 70, y: 1.0, size: 100 },
  { id: 'ruins', name: 'Ruínas do Sul', x: -520, z: -110, y: 1.35, size: 92 },
];
const TDM_TARGET_SCORE = 50;
const TDM_RESPAWN_SECONDS = 3;
/** Tempo até o dano letal da finalização furtiva (frame fatal da animação, em ms). */
const FINISH_FATAL_DELAY_MS = 1400;
/** Quanto tempo a vítima fica travada desde o início da finalização (ms). */
const FINISH_LOCK_MS = 4200;

const AIRDROP_WEAPONS = [
  'hdr_anti_materiel', 'ax50_heavy', 'awm_arctic', 'barrett_m82',
  'bruen_mk9', 'raal_mg', 'mg42_buzzsaw', 'kilo_141', 'scar_h',
  'as_val_sp', 'fennec_45', 'origin_12', 'jak12_auto',
];

interface CustomSkinNet {
  primary: number;
  secondary: number;
  accent: number;
}

interface CustomCamoNet {
  color: number;
  metalness: number;
  roughness: number;
}

function clampColorChannel(value: unknown, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(0, Math.min(0xffffff, n));
}

function sanitizeCustomSkinNet(raw: unknown): CustomSkinNet | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.primary === undefined && o.secondary === undefined && o.accent === undefined) return null;
  return {
    primary: clampColorChannel(o.primary, 0x3f6fa8),
    secondary: clampColorChannel(o.secondary, 0x1b2430),
    accent: clampColorChannel(o.accent, 0xf59e0b),
  };
}

function sanitizeCustomCamoNet(raw: unknown): CustomCamoNet | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.color === undefined && o.metalness === undefined && o.roughness === undefined) return null;
  const clamp01 = (v: unknown, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fb;
  return {
    color: clampColorChannel(o.color, 0x7c3aed),
    metalness: clamp01(o.metalness, 0.65),
    roughness: clamp01(o.roughness, 0.32),
  };
}

interface RoomPlayer {
  id: string;
  name: string;
  skinId: string;
  camoId: string;
  customSkin: CustomSkinNet | null;
  customCamo: CustomCamoNet | null;
  ready: boolean;
  isHost: boolean;
  pingMs: number;
  teamId: number;
  platform: 'pc' | 'mobile';
  ws: LanOutboxTarget;
  // Estado em partida
  phase: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  lean: number;
  stance: string;
  isSprinting: boolean;
  isSliding: boolean;
  isAds: boolean;
  isDowned: boolean;
  alive: boolean;
  hp: number;
  armor: number;
  weaponDefId: string;
  vehicleId: string | null;
  vehicleSeat: 'driver' | 'passenger' | 'passenger2' | 'passenger3' | null;
  /** Id do jogador que está carregando este jogador no ombro (null se não carregado). */
  carriedBy: string | null;
  kills: number;
  placement: number;
  /** TDM: tempo até renascer (0 = vivo). */
  tdmRespawnTimer?: number;
  /** Está segurando a Carne com Osso: animais não atacam e se aproximam. */
  holdingMeat?: boolean;
  /** Finalização furtiva em andamento: travado até esse timestamp (ms). */
  finishLockUntil?: number;
  /** Identificador da finalização atual: cancelar invalida a morte agendada. */
  finishToken?: number;
  /** Pele de Aço: dano reduzido até esse timestamp (ms). */
  steelUntilMs?: number;
  /** Descarga do Golem: habilidades desligadas até esse timestamp (ms). */
  abilitiesDisabledUntilMs?: number;
  /** Cooldown da habilidade de boss ativa. */
  abilityReadyAtMs?: number;
}

interface ServerBot {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vz?: number;
  yaw: number;
  hp: number;
  armor: number;
  state: 'PLANE' | 'PARACHUTE' | 'ALIVE' | 'DEAD';
  weaponId: string;
  skinIdx: number;
  jumpDelay: number;
  targetX: number;
  targetZ: number;
  fireCooldown: number;
  /** Direção de strafe em combate (+1 / -1). */
  strafeDir?: number;
  strafeTimer?: number;
  /** Time no TDM online (0 ou 1). */
  teamId?: number;
  /** Tempo até renascer no TDM. */
  respawnTimer?: number;
  /** Pisada Sísmica: velocidade vertical do arremesso (presente enquanto o bot está no ar). */
  vy?: number;
  knockedBy?: string;
  /** Multiplicador de dano da raridade da arma (igual ao offline). */
  damageMult?: number;
  /** Atraso de reação ao trocar de alvo (perfil de dificuldade). */
  reactionTimer?: number;
  /** Rajada atual (pausa curta entre rajadas como um jogador). */
  burstShotsLeft?: number;
  /** Alvo atual em cache para medir o atraso de reação. */
  targetKey?: string;
  /** Munição na rajada atual e recarga (igual ao offline). */
  ammoInMag?: number;
  reloadTimer?: number;
  /** Cura (bandagens) quando fica sem alvo e com vida baixa. */
  healTimer?: number;
  healCooldown?: number;
  healCharges?: number;
  /** Contorno de parede com histerese (igual ao offline). */
  avoidDir?: number;
  avoidTimer?: number;
  /** Última posição conhecida do alvo (persegue ao perder a visão). */
  lastSeenX?: number;
  lastSeenZ?: number;
  lastSeenTimer?: number;
  /** Reação a tiro ouvido: vira para a origem e investiga. */
  alertX?: number;
  alertZ?: number;
  alertTimer?: number;
  /** Foi atingido recentemente (esquiva mais forte). */
  hitTimer?: number;
  /** Socorrista: aliado nocauteado que este bot vai reanimar. */
  reviveTargetId?: string | null;
  reviveTimer?: number;
  /** Marcas de morte para o ragdoll no cliente. */
  deathAt?: number;
  deathVx?: number;
  deathVz?: number;
  deathHeadshot?: boolean;
}

interface ServerVehicle {
  id: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  speed: number;
  hp: number;
  destroyed: boolean;
  driverId: string | null;
  passengerId: string | null;
  passenger2Id: string | null;
  passenger3Id: string | null;
  type?: string;
  dirty?: boolean;
}

interface ServerMatch {
  seed: number;
  elapsed: number;
  planeAngle: number;
  planeRad: number;
  planeStartX: number;
  planeStartZ: number;
  planeEndX: number;
  planeEndZ: number;
  planeX: number;
  planeZ: number;
  planeProgress: number;
  planeActive: boolean;
  zone: {
    phaseIndex: number;
    state: 'WAITING' | 'SHRINKING';
    timer: number;
    currentCenterX: number;
    currentCenterZ: number;
    currentRadius: number;
    startCenterX: number;
    startCenterZ: number;
    startRadius: number;
    nextCenterX: number;
    nextCenterZ: number;
    nextRadius: number;
  };
  airdropTimer: number;
  airdropsSpawned: number;
  gasTickAccum: number;
  botBroadcastTick: number;
  claimedLootIds: Set<string>;
  openedContainerIds: Set<string>;
  bots: ServerBot[];
  creatures: ServerCreature[];
  creatureBroadcastTick: number;
  vehicles: Map<string, ServerVehicle>;
  steamClouds?: Array<{ x: number; z: number; r: number; until: number }>;
  ended: boolean;
  /** TDM online: sem avião, gás, animais ou veículos. */
  tdm?: boolean;
  tdmArenaIndex?: number;
  tdmScore?: [number, number];
  nukeActive?: boolean;
  nukeTimers?: ReturnType<typeof setTimeout>[];
}

export type ServerCreatureSpecies = 'dog' | 'bear' | 'lion' | 'stalker' | 'colossus' | 'boss' | 'bigfoot' | 'minotaur' | 'golem';

interface ServerCreatureSpec {
  name: string;
  maxHp: number;
  speed: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  aggroRange: number;
  radius: number;
}

const SERVER_CREATURE_SPECS: Record<ServerCreatureSpecies, ServerCreatureSpec> = {
  dog: { name: 'Cão Selvagem', maxHp: 80, speed: 11.8, damage: 6, attackRange: 1.95, attackCooldown: 1.05, aggroRange: 34, radius: 0.48 },
  bear: { name: 'Urso Pardo', maxHp: 230, speed: 10.6, damage: 11, attackRange: 2.5, attackCooldown: 1.45, aggroRange: 30, radius: 0.85 },
  lion: { name: 'Leão Alfa', maxHp: 140, speed: 12.4, damage: 9, attackRange: 2.3, attackCooldown: 1.15, aggroRange: 36, radius: 0.62 },
  stalker: { name: 'Espectro Sombrio', maxHp: 185, speed: 12.7, damage: 13, attackRange: 2.3, attackCooldown: 1.0, aggroRange: 60, radius: 0.56 },
  colossus: { name: 'Colosso Tóxico', maxHp: 340, speed: 11.1, damage: 18, attackRange: 2.85, attackCooldown: 1.4, aggroRange: 54, radius: 0.92 },
  boss: { name: 'Guardião da Floresta', maxHp: 5000, speed: 14.0, damage: 40, attackRange: 3.6, attackCooldown: 0.8, aggroRange: 95, radius: 1.3 },
  bigfoot: { name: 'Pé Grande', maxHp: 5000, speed: 14.0, damage: 40, attackRange: 3.6, attackCooldown: 0.8, aggroRange: 95, radius: 1.3 },
  minotaur: { name: 'Touro Colossal', maxHp: 5000, speed: 14.0, damage: 40, attackRange: 3.6, attackCooldown: 0.8, aggroRange: 95, radius: 1.3 },
  golem: { name: 'Golem da Refinaria', maxHp: 5000, speed: 14.0, damage: 40, attackRange: 3.6, attackCooldown: 0.8, aggroRange: 95, radius: 1.3 },
};

function isServerBossSpecies(species: ServerCreatureSpecies): boolean {
  return species === 'boss' || species === 'bigfoot' || species === 'minotaur' || species === 'golem';
}

interface ServerCreature {
  id: string;
  species: ServerCreatureSpecies;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  attackCooldown: number;
  wanderAngle: number;
  wanderTimer: number;
  respawnTimer: number;
  homeForest: boolean;
  /** Id do jogador dono do pet, ou null para animal selvagem. */
  petOwnerId: string | null;
  /** Destino marcado pelo botão do meio (pet). */
  petGoalX?: number;
  petGoalZ?: number;
  petGoalTtl?: number;
}

interface ServerBox {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

const SERVER_CREATURE_ROSTER: ServerCreatureSpecies[] = [
  'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog',
  'bear', 'bear', 'bear', 'bear', 'bear', 'bear', 'bear',
  'lion', 'lion', 'lion', 'lion', 'lion', 'lion', 'lion', 'lion',
  'stalker', 'stalker', 'stalker', 'stalker', 'stalker',
  'colossus', 'colossus', 'colossus', 'colossus',
  // Horda da Floresta Sombria
  'stalker', 'stalker', 'stalker', 'colossus', 'bear', 'bear', 'lion', 'lion', 'dog', 'dog',
];

interface ServerRoom {
  code: string;
  name: string;
  hostId: string;
  p2pHost?: boolean;
  mode: 'solo' | 'duos' | 'squad';
  difficulty: 'easy' | 'normal' | 'hard';
  fillWithBots: boolean;
  /** Friendly Fire: permite dano entre aliados do mesmo time. */
  friendlyFire: boolean;
  /** TDM online (1v1 / 2v2 / 4v4) com respawn e placar de 50. */
  tdm: boolean;
  /** Jogadores por equipe no TDM online: 1, 2 ou 4. */
  tdmTeamSize: number;
  tdmArenaIndex: number;
  maxPlayers: number;
  status: 'LOBBY' | 'IN_MATCH';
  players: Map<string, RoomPlayer>;
  match: ServerMatch | null;
}

interface ClientSession {
  id: string;
  name: string;
  skinId: string;
  camoId: string;
  customSkin: CustomSkinNet | null;
  customCamo: CustomCamoNet | null;
  roomCode: string | null;
  pingMs: number;
  platform: 'pc' | 'mobile';
  lastSeen: number;
  ws: LanOutboxTarget;
}

function makeRoomCode(existing: Map<string, ServerRoom>): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (existing.has(code));
  return code;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function sendJson(target: LanOutboxTarget, payload: Record<string, unknown>): void {
  enqueuePacket(target, payload);
}

/**
 * Gerenciador autoritativo de salas e partidas Multiplayer LAN via WebSocket direto (baixa latência)
 * com fallback automático para pacotes HTTP /api/lan/sync.
 */
export class LanRoomManager {
  private rooms: Map<string, ServerRoom>;
  private sessions: Map<string, ClientSession>;
  private playerCounter: number;
  private tickHandle: ReturnType<typeof setInterval>;
  private cleanupHandle: ReturnType<typeof setInterval>;
  private lastTickTimeMs: number;
  private onRoomsChangedCb: (() => void) | null = null;

  // Colisores do mapa (prédios, casas, muros) fornecidos pelo host para os bots e animais do servidor
  private colliderGrid = new Map<string, ServerBox[]>();
  /** Sala/dono que enviou o último mapa de colisores (evita reconstruir o grid a cada jogador). */
  private colliderOwnerRoom: string | null = null;
  private colliderOwnerId: string | null = null;
  private colliderCellSize = 32;
  private boxQueryBuf: ServerBox[] = [];
  private boxSeen = new Set<ServerBox>();

  constructor() {
    this.rooms = new Map();
    this.sessions = new Map();
    this.playerCounter = 1;
    this.lastTickTimeMs = Date.now();
    // 25Hz (40ms) com dt real: sincronização fluida sem drift nem sobrecarregar dispositivos móveis
    this.tickHandle = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.1, Math.max(0.01, (now - this.lastTickTimeMs) / 1000));
      this.lastTickTimeMs = now;
      this.tickMatches(dt);
    }, 40);
    this.cleanupHandle = setInterval(() => this.pruneInactiveSessions(), 2500);
  }

  public setOnRoomsChanged(cb: () => void): void {
    this.onRoomsChangedCb = cb;
  }

  /**
   * Recebe o snapshot de colisores sólidos do mapa gerado no cliente host.
   * Sem isso, os bots e animais autoritativos atravessavam paredes e atiravam através de casas.
   */
  public setWorldColliders(boxes: Array<[number, number, number, number, number, number]>): void {
    this.colliderGrid.clear();
    if (!Array.isArray(boxes) || boxes.length === 0) return;
    const cell = this.colliderCellSize;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!b || b.length < 6) continue;
      const box: ServerBox = {
        minX: b[0],
        minZ: b[1],
        maxX: b[2],
        maxZ: b[3],
        minY: b[4],
        maxY: b[5],
      };
      if (
        !Number.isFinite(box.minX) ||
        !Number.isFinite(box.maxX) ||
        !Number.isFinite(box.minZ) ||
        !Number.isFinite(box.maxZ)
      ) {
        continue;
      }
      // Ignora pisos finos/calçadas: só o que realmente bloqueia o corpo de um bot/criatura
      if (box.maxY - box.minY < 0.6) continue;
      const minCx = Math.floor(box.minX / cell);
      const maxCx = Math.floor(box.maxX / cell);
      const minCz = Math.floor(box.minZ / cell);
      const maxCz = Math.floor(box.maxZ / cell);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const key = `${cx},${cz}`;
          let arr = this.colliderGrid.get(key);
          if (!arr) {
            arr = [];
            this.colliderGrid.set(key, arr);
          }
          arr.push(box);
        }
      }
    }
  }

  private queryColliders(x: number, z: number, radius: number): ServerBox[] {
    const out = this.boxQueryBuf;
    out.length = 0;
    if (this.colliderGrid.size === 0) return out;
    const cell = this.colliderCellSize;
    const seen = this.boxSeen;
    seen.clear();
    const minCx = Math.floor((x - radius) / cell);
    const maxCx = Math.floor((x + radius) / cell);
    const minCz = Math.floor((z - radius) / cell);
    const maxCz = Math.floor((z + radius) / cell);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const arr = this.colliderGrid.get(`${cx},${cz}`);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const box = arr[i];
          if (!seen.has(box)) {
            seen.add(box);
            out.push(box);
          }
        }
      }
    }
    return out;
  }

  /** Testa se um disparo/visão é bloqueado por parede, casa ou prédio */
  private serverSegmentBlocked(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number
  ): boolean {
    if (this.colliderGrid.size === 0) return false;
    const dx = bx - ax;
    const dz = bz - az;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.4) return false;
    const minY = Math.min(ay, by);
    const maxY = Math.max(ay, by) + 1.85;
    const steps = Math.max(1, Math.min(12, Math.ceil(dist / 26)));
    const checked = new Set<ServerBox>();
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const near = this.queryColliders(ax + dx * t, az + dz * t, 14);
      for (let i = 0; i < near.length; i++) {
        const box = near[i];
        if (checked.has(box)) continue;
        checked.add(box);
        if (box.maxY < minY + 0.35 || box.minY > maxY) continue;
        // Liang-Barsky 2D: interseção do segmento com o retângulo do prédio
        let tmin = 0;
        let tmax = 1;
        let blocked = true;
        const p = [-dx, dx, -dz, dz];
        const q = [ax - box.minX, box.maxX - ax, az - box.minZ, box.maxZ - az];
        for (let k = 0; k < 4; k++) {
          if (Math.abs(p[k]) < 1e-8) {
            if (q[k] < 0) {
              blocked = false;
              break;
            }
            continue;
          }
          const r = q[k] / p[k];
          if (p[k] < 0) {
            if (r > tmax) {
              blocked = false;
              break;
            }
            if (r > tmin) tmin = r;
          } else {
            if (r < tmin) {
              blocked = false;
              break;
            }
            if (r < tmax) tmax = r;
          }
        }
        if (blocked && tmin <= tmax && tmin * dist < dist - 0.55) return true;
      }
    }
    return false;
  }

  /** Empurra bots/criaturas para fora de paredes (colisão de círculo contra AABB) */
  private serverResolveCircle(
    x: number,
    z: number,
    radius: number,
    feetY: number,
    height: number
  ): { x: number; z: number; blocked: boolean } {
    if (this.colliderGrid.size === 0) return { x, z, blocked: false };
    let px = x;
    let pz = z;
    let blocked = false;
    const boxes = this.queryColliders(px, pz, radius + 1.2);
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.maxY < feetY + 0.12 || box.minY > feetY + height * 0.9) continue;
      const cx = Math.max(box.minX, Math.min(px, box.maxX));
      const cz = Math.max(box.minZ, Math.min(pz, box.maxZ));
      let ox = px - cx;
      let oz = pz - cz;
      let d = Math.hypot(ox, oz);
      if (d > radius) continue;
      blocked = true;
      if (d < 1e-4) {
        // Centro dentro do bloco: empurra pelo eixo de menor penetração
        const toLeft = px - box.minX;
        const toRight = box.maxX - px;
        const toBack = pz - box.minZ;
        const toFront = box.maxZ - pz;
        const minPen = Math.min(toLeft, toRight, toBack, toFront);
        if (minPen === toLeft) px = box.minX - radius;
        else if (minPen === toRight) px = box.maxX + radius;
        else if (minPen === toBack) pz = box.minZ - radius;
        else pz = box.maxZ + radius;
        continue;
      }
      ox /= d;
      oz /= d;
      px = cx + ox * (radius + 0.02);
      pz = cz + oz * (radius + 0.02);
    }
    return { x: px, z: pz, blocked };
  }

  /** Marca a morte do bot e guarda a direção do disparo para o ragdoll no cliente. */
  private markBotDeath(bot: ServerBot, dirX = 0, dirZ = 0, headshot = false): void {
    bot.hp = 0;
    bot.state = 'DEAD';
    bot.respawnTimer = TDM_RESPAWN_SECONDS;
    bot.vy = undefined;
    bot.deathAt = Date.now();
    const len = Math.hypot(dirX, dirZ);
    bot.deathVx = len > 0.01 ? dirX / len : 0;
    bot.deathVz = len > 0.01 ? dirZ / len : 0;
    bot.deathHeadshot = headshot;
    bot.alertTimer = 0;
    bot.healTimer = 0;
    bot.reloadTimer = 0;
  }

  /** Paredes/obstáculos na altura do pé do bot (para contornar cantos como no offline). */
  private serverWallBlockedAt(x: number, z: number, feetY: number): boolean {
    if (this.colliderGrid.size === 0) return false;
    const boxes = this.queryColliders(x, z, 0.5);
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.maxY < feetY + 0.45 || box.minY > feetY + 1.85) continue;
      if (x >= box.minX - 0.3 && x <= box.maxX + 0.3 && z >= box.minZ - 0.3 && z <= box.maxZ + 0.3) {
        return true;
      }
    }
    return false;
  }

  public dispose(): void {
    clearInterval(this.tickHandle);
    clearInterval(this.cleanupHandle);
  }

  /**
   * Conecta um cliente via WebSocket persistente (/ws/lan) para latência mínima na LAN/Wi-Fi.
   */
  public attachWebSocket(ws: LiveSocketLike): void {
    const id = `p_${this.playerCounter++}_${Math.random().toString(36).slice(2, 6)}`;
    const outboxTarget: LanOutboxTarget = { id, outbox: [], liveWs: ws };
    const session: ClientSession = {
      id,
      name: `Operador_${id.slice(2, 5).toUpperCase()}`,
      skinId: 'ghost_recon',
      camoId: 'factory_matte',
      customSkin: null,
      customCamo: null,
      roomCode: null,
      pingMs: 1,
      platform: 'pc',
      lastSeen: Date.now(),
      ws: outboxTarget,
    };
    this.sessions.set(id, session);

    sendJson(session.ws, {
      type: 'welcome',
      playerId: id,
      sessionId: id,
      transport: 'ws',
      rooms: this.getRoomSummaries(),
    });

    ws.on('message', (raw: unknown) => {
      session.lastSeen = Date.now();
      try {
        const text =
          typeof raw === 'string'
            ? raw
            : typeof Buffer !== 'undefined' && Buffer.isBuffer(raw)
              ? raw.toString('utf8')
              : String(raw);
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') return;
        if (parsed.type === 'session:disconnect') {
          this.disconnectSession(session.id);
          return;
        }
        this.handleMessage(session, parsed);
      } catch {
        // Ignora frame malformado
      }
    });

    const onDrop = () => {
      this.disconnectSession(session.id);
    };
    ws.on('close', onDrop);
    ws.on('error', onDrop);
  }

  private disconnectSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.ws.liveWs = null;
    this.leaveCurrentRoom(session);
    this.sessions.delete(sessionId);
    this.broadcastRoomsList();
  }

  private pruneInactiveSessions(): void {
    const now = Date.now();
    let changed = false;
    for (const [id, session] of this.sessions.entries()) {
      // Sessões WebSocket abertas recebem ping a cada 2s; tolera até 15s de silêncio
      const wsOpen = Boolean(session.ws.liveWs && session.ws.liveWs.readyState === 1);
      // Jogador eliminado continua na sala esperando a próxima partida: tolerância longa
      // para não ser expulso (antes ele caía da sala em ~18 s).
      const inRoom = Boolean(session.roomCode);
      const maxIdle = inRoom ? (wsOpen ? 600000 : 180000) : wsOpen ? 18000 : 12000;
      if (now - session.lastSeen > maxIdle) {
        session.ws.liveWs = null;
        this.leaveCurrentRoom(session);
        this.sessions.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.broadcastRoomsList();
    }
  }

  public getRoomSummaries() {
    const list: Array<{
      code: string;
      name: string;
      hostName: string;
      mode: 'solo' | 'duos' | 'squad';
      difficulty: 'easy' | 'normal' | 'hard';
      fillWithBots: boolean;
      friendlyFire?: boolean;
      tdm?: boolean;
      tdmTeamSize?: number;
      playerCount: number;
      maxPlayers: number;
      status: 'LOBBY' | 'IN_MATCH';
      p2pHost?: boolean;
    }> = [];
    for (const r of this.rooms.values()) {
      const host = r.players.get(r.hostId);
      list.push({
        code: r.code,
        name: r.name,
        hostName: host ? host.name : 'Host',
        mode: r.mode,
        difficulty: r.difficulty,
        fillWithBots: r.fillWithBots,
        friendlyFire: r.friendlyFire,
        tdm: r.tdm,
        tdmTeamSize: r.tdm ? r.tdmTeamSize : undefined,
        playerCount: r.players.size,
        maxPlayers: r.maxPlayers,
        status: r.status,
        p2pHost: r.p2pHost,
      });
    }
    return list;
  }

  public handleDirectSync(body: {
    sessionId?: string | null;
    playerName?: string;
    skinId?: string;
    camoId?: string;
    customSkin?: unknown;
    customCamo?: unknown;
    platform?: 'pc' | 'mobile';
    rttMs?: number;
    packets?: Array<Record<string, unknown>>;
  }): {
    sessionId: string;
    playerId: string;
    packets: Array<Record<string, unknown>>;
  } {
    const now = Date.now();
    const requestedId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    let session = requestedId ? this.sessions.get(requestedId) : undefined;

    if (!session) {
      const id = `p_${this.playerCounter++}_${Math.random().toString(36).slice(2, 6)}`;
      const outboxTarget: LanOutboxTarget = { id, outbox: [] };
      session = {
        id,
        name:
          typeof body.playerName === 'string' && body.playerName.trim()
            ? body.playerName.trim().slice(0, 18)
            : `Operador_${id.slice(2, 5).toUpperCase()}`,
        skinId: typeof body.skinId === 'string' && body.skinId ? body.skinId : 'ghost_recon',
        camoId: typeof body.camoId === 'string' && body.camoId ? body.camoId : 'factory_matte',
        customSkin: sanitizeCustomSkinNet(body.customSkin),
        customCamo: sanitizeCustomCamoNet(body.customCamo),
        roomCode: null,
        pingMs: 1,
        platform: body.platform === 'mobile' ? 'mobile' : 'pc',
        lastSeen: now,
        ws: outboxTarget,
      };
      this.sessions.set(id, session);
      sendJson(session.ws, {
        type: 'welcome',
        playerId: id,
        rooms: this.getRoomSummaries(),
      });
    } else {
      session.lastSeen = now;
      // Aparência sempre atualizada pelo último pacote HTTP (uniforme/camuflagem em tempo real)
      if (typeof body.skinId === 'string' && body.skinId) session.skinId = body.skinId;
      if (typeof body.camoId === 'string' && body.camoId) session.camoId = body.camoId;
      session.customSkin = sanitizeCustomSkinNet(body.customSkin);
      session.customCamo = sanitizeCustomCamoNet(body.customCamo);
      this.syncSessionAppearanceToRoom(session);
      if (typeof body.rttMs === 'number' && Number.isFinite(body.rttMs)) {
        session.pingMs = Math.max(1, Math.min(999, Math.round(body.rttMs)));
        if (session.roomCode) {
          const rp = this.rooms.get(session.roomCode)?.players.get(session.id);
          if (rp) rp.pingMs = session.pingMs;
        }
      }
    }

    if (Array.isArray(body.packets)) {
      for (let i = 0; i < body.packets.length; i++) {
        const pkt = body.packets[i];
        if (!pkt || typeof pkt !== 'object') continue;
        if (pkt.type === 'session:disconnect') {
          this.leaveCurrentRoom(session);
          this.sessions.delete(session.id);
          this.broadcastRoomsList();
          return { sessionId: session.id, playerId: session.id, packets: [] };
        }
        this.handleMessage(session, pkt);
      }
    }

    const flushed = session.ws.outbox.splice(0, session.ws.outbox.length);
    return {
      sessionId: session.id,
      playerId: session.id,
      packets: flushed,
    };
  }

  private syncSessionAppearanceToRoom(session: ClientSession): void {
    if (!session.roomCode) return;
    const room = this.rooms.get(session.roomCode);
    const rp = room?.players.get(session.id);
    if (!rp) return;
    rp.skinId = session.skinId;
    rp.camoId = session.camoId;
    rp.customSkin = session.customSkin;
    rp.customCamo = session.customCamo;
  }

  private handleMessage(session: ClientSession, msg: Record<string, unknown>): void {
    const type = String(msg.type || '');

    if (type === 'hello') {
      const name = String(msg.playerName || '').trim().slice(0, 18);
      if (name) session.name = name;
      if (typeof msg.skinId === 'string' && msg.skinId) session.skinId = msg.skinId;
      if (typeof msg.camoId === 'string' && msg.camoId) session.camoId = msg.camoId;
      if (msg.customSkin !== undefined) session.customSkin = sanitizeCustomSkinNet(msg.customSkin);
      if (msg.customCamo !== undefined) session.customCamo = sanitizeCustomCamoNet(msg.customCamo);
      if (msg.platform === 'mobile' || msg.platform === 'pc') {
        session.platform = msg.platform;
      }
      if (session.roomCode) {
        const room = this.rooms.get(session.roomCode);
        const rp = room?.players.get(session.id);
        if (rp) {
          rp.name = session.name;
          this.syncSessionAppearanceToRoom(session);
          rp.platform = session.platform;
          this.broadcastRoomState(room!);
        }
      }
      sendJson(session.ws, { type: 'rooms:list', rooms: this.getRoomSummaries() });
      return;
    }

    if (type === 'ping:client') {
      if (typeof msg.lastRttMs === 'number' && Number.isFinite(msg.lastRttMs)) {
        session.pingMs = Math.max(0, Math.min(999, Math.round(msg.lastRttMs)));
        if (session.roomCode) {
          const rp = this.rooms.get(session.roomCode)?.players.get(session.id);
          if (rp) rp.pingMs = session.pingMs;
        }
      }
      sendJson(session.ws, { type: 'ping:server', ts: msg.ts });
      return;
    }

    if (type === 'rooms:list') {
      sendJson(session.ws, { type: 'rooms:list', rooms: this.getRoomSummaries() });
      return;
    }

    if (type === 'world:colliders') {
      // Mapa de paredes/prédios enviado pelo cliente host: sem ele os bots e animais
      // do servidor online atiram e andam através de casas e prédios.
      const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
      if (!room || !room.players.has(session.id)) return;
      if (!Array.isArray(msg.boxes) || msg.boxes.length === 0 || msg.boxes.length > 40000) return;
      const fromSameOwner =
        this.colliderOwnerRoom === room.code ? this.colliderOwnerId === session.id : true;
      if (this.colliderGrid.size > 0 && !fromSameOwner) return;
      this.colliderOwnerRoom = room.code;
      this.colliderOwnerId = session.id;
      this.setWorldColliders(msg.boxes as Array<[number, number, number, number, number, number]>);
      return;
    }

    if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
      const targetId = String(msg.targetId || '');
      const target = this.sessions.get(targetId);
      if (target) {
        sendJson(target.ws, {
          ...msg,
          fromId: session.id,
        });
      }
      return;
    }

    if (type === 'rtc:relay') {
      const targetId = String(msg.targetId || '');
      const target = this.sessions.get(targetId);
      if (target) {
        sendJson(target.ws, {
          type: 'rtc:relay',
          fromId: session.id,
          payload: msg.payload,
        });
      }
      return;
    }

    if (type === 'room:p2p_sync') {
      const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
      if (!room || room.hostId !== session.id || !room.p2pHost) return;
      if (msg.status === 'LOBBY' || msg.status === 'IN_MATCH') {
        room.status = msg.status;
      }
      this.broadcastRoomsList();
      return;
    }

    if (type === 'room:create') {
      this.leaveCurrentRoom(session);
      const forcedRaw = typeof msg.forcedCode === 'string' ? msg.forcedCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) : '';
      const code = forcedRaw.length === 4 && !this.rooms.has(forcedRaw) ? forcedRaw : makeRoomCode(this.rooms);
      const tdm = msg.tdm === true;
      const tdmTeamSize = tdm
        ? [1, 2, 4].includes(Number(msg.tdmTeamSize))
          ? Number(msg.tdmTeamSize)
          : 4
        : 0;
      const mode = tdm
        ? 'squad'
        : msg.mode === 'squad'
          ? 'squad'
          : msg.mode === 'duos'
            ? 'duos'
            : 'solo';
      const difficulty =
        msg.difficulty === 'easy' || msg.difficulty === 'hard' ? msg.difficulty : 'normal';
      const fillWithBots = msg.fillWithBots !== false;
      const friendlyFire = msg.friendlyFire === true;
      const p2pHost = Boolean(msg.p2pHost);
      const roomName = String(msg.roomName || `Operação ${session.name}`).trim().slice(0, 28) || `Sala ${code}`;

      const room: ServerRoom = {
        code,
        name: roomName,
        hostId: session.id,
        p2pHost,
        mode,
        difficulty,
        fillWithBots,
        friendlyFire,
        tdm,
        tdmTeamSize,
        tdmArenaIndex: Math.floor(Math.random() * SERVER_TDM_ARENAS.length),
        maxPlayers: tdm ? Math.max(2, tdmTeamSize * 2) : 24,
        status: 'LOBBY',
        players: new Map(),
        match: null,
      };
      this.addPlayerToRoom(room, session, true);
      this.rooms.set(code, room);
      if (!p2pHost) {
        this.broadcastRoomState(room);
      } else {
        sendJson(session.ws, { type: 'room:p2p_registered', code, hostId: session.id });
      }
      this.broadcastRoomsList();
      return;
    }

    if (type === 'room:join') {
      const raw = String(msg.code || '').trim().toUpperCase();
      const queryMatch = raw.match(/SALA=([A-Z0-9]{4})/);
      const code = queryMatch ? queryMatch[1] : raw.replace(/[^A-Z0-9]/g, '').slice(0, 4);
      const room = this.rooms.get(code);
      if (!room) {
        sendJson(session.ws, {
          type: 'error',
          message: code
            ? `Sala "${code}" não encontrada neste servidor. Verifique se você e o host estão no mesmo endereço.`
            : 'Informe o código de 4 dígitos da sala.',
        });
        return;
      }
      if (room.status !== 'LOBBY') {
        sendJson(session.ws, { type: 'error', message: 'Esta partida já está em andamento.' });
        return;
      }
      if (room.players.size >= room.maxPlayers) {
        sendJson(session.ws, { type: 'error', message: 'A sala está lotada.' });
        return;
      }
      this.leaveCurrentRoom(session);
      this.addPlayerToRoom(
        room,
        session,
        false,
        typeof msg.teamId === 'number' ? msg.teamId : undefined
      );
      if (room.p2pHost) {
        const hostSess = this.sessions.get(room.hostId);
        if (hostSess) {
          sendJson(hostSess.ws, {
            type: 'rtc:peer_joined',
            peerId: session.id,
            playerName: session.name,
            skinId: session.skinId,
            platform: session.platform,
            roomCode: room.code,
          });
        }
        sendJson(session.ws, {
          type: 'rtc:host_info',
          hostId: room.hostId,
          roomCode: room.code,
        });
        // Sem isso o botão Entrar não abre a sala: o convidado ficava só aguardando WebRTC.
        sendJson(session.ws, { type: 'room:state', room: this.buildRoomStatePayload(room) });
      } else {
        this.broadcastRoomState(room);
      }
      this.broadcastRoomsList();
      return;
    }

    if (type === 'room:leave') {
      this.leaveCurrentRoom(session);
      this.broadcastRoomsList();
      return;
    }

    if (type === 'room:ready') {
      const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
      if (!room) return;
      const rp = room.players.get(session.id);
      if (!rp) return;
      rp.ready = typeof msg.ready === 'boolean' ? msg.ready : !rp.ready;
      this.broadcastRoomState(room);
      return;
    }

    if (type === 'room:team') {
      const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
      if (!room || room.status !== 'LOBBY' || room.mode === 'solo') return;
      const rp = room.players.get(session.id);
      if (!rp) return;
      const teamSize = room.tdm
        ? Math.max(1, room.tdmTeamSize || 4)
        : room.mode === 'squad'
          ? 4
          : 2;
      const requested = Number(msg.teamId);
      if (!Number.isFinite(requested) || requested < 0 || requested > 63) return;
      const teamId = Math.floor(requested);
      if (teamId === rp.teamId) return;
      let taken = 0;
      for (const other of room.players.values()) {
        if (other.teamId === teamId) taken++;
      }
      if (taken >= teamSize) {
        sendJson(rp.ws, { type: 'error', message: 'Essa vaga já está cheia. Escolha outra equipe.' });
        return;
      }
      rp.teamId = teamId;
      this.broadcastRoomState(room);
      return;
    }

    if (type === 'room:chat') {
      const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
      if (!room) return;
      const text = String(msg.text || '').trim().slice(0, 140);
      if (!text) return;
      const chatPayload = {
        type: 'chat:message',
        message: {
          id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          senderName: session.name,
          text,
          ts: Date.now(),
        },
      };
      this.broadcastToRoom(room, chatPayload);
      return;
    }

    if (type === 'room:start') {
      const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
      if (!room || room.hostId !== session.id) return;
      if (room.tdm && !room.fillWithBots && room.players.size < 2) {
        sendJson(session.ws, {
          type: 'error',
          message: 'TDM sem bots precisa de 2 jogadores. Ligue os bots ou espere um amigo entrar.',
        });
        return;
      }
      // Host pode iniciar a qualquer momento no lobby, inclusive reiniciando
      // uma partida anterior que ainda não tinha encerrado para todos.
      if (room.match) {
        if (room.match.nukeTimers) room.match.nukeTimers.forEach((t) => clearTimeout(t));
        room.match.ended = true;
      }
      this.startMatch(room);
      return;
    }

    // Mensagens em partida
    const room = session.roomCode ? this.rooms.get(session.roomCode) : null;
    if (!room || !room.match || room.status !== 'IN_MATCH') return;
    const match = room.match;
    const rp = room.players.get(session.id);
    if (!rp) return;

    if (type === 'player:state') {
      if (!rp.alive) return;
      // Sendo finalizado: ignora o estado do cliente, então a vítima não anda,
      // não vira e não entra em veículo até a animação acabar.
      if (rp.finishLockUntil && Date.now() < rp.finishLockUntil) return;
      rp.phase = String(msg.phase || rp.phase);
      rp.x = Number(msg.x) || 0;
      rp.y = Number(msg.y) || 0;
      rp.z = Number(msg.z) || 0;
      rp.vx = Number(msg.vx) || 0;
      rp.vy = Number(msg.vy) || 0;
      rp.vz = Number(msg.vz) || 0;
      rp.yaw = Number(msg.yaw) || 0;
      rp.pitch = Number(msg.pitch) || 0;
      rp.lean = Math.max(-1, Math.min(1, Number(msg.lean) || 0));
      rp.stance = String(msg.stance || 'stand');
      rp.isSprinting = Boolean(msg.isSprinting);
      rp.isSliding = Boolean(msg.isSliding);
      rp.isAds = Boolean(msg.isAds);
      rp.isDowned = Boolean(msg.isDowned);
      rp.holdingMeat = Boolean(msg.holdingMeat);
      rp.weaponDefId = String(msg.weaponDefId || '');
      const nextVeh = typeof msg.vehicleId === 'string' && msg.vehicleId ? msg.vehicleId : null;
      rp.vehicleId = nextVeh;
      if (!nextVeh) {
        rp.vehicleSeat = null;
      } else if (
        msg.vehicleSeat === 'passenger' ||
        msg.vehicleSeat === 'passenger2' ||
        msg.vehicleSeat === 'passenger3' ||
        msg.vehicleSeat === 'driver'
      ) {
        rp.vehicleSeat = msg.vehicleSeat;
      }

      // Atualiza posição do veículo dirigido pelo jogador (ou na banguela sem motorista com passageiro)
      if (nextVeh && typeof msg.vehX === 'number') {
        const sv = match.vehicles.get(nextVeh);
        if (sv && !sv.destroyed) {
          if (rp.vehicleSeat === 'driver' && (!sv.driverId || sv.driverId === rp.id)) {
            sv.driverId = rp.id;
            sv.x = Number(msg.vehX);
            sv.y = Number(msg.vehY) || sv.y;
            sv.z = Number(msg.vehZ);
            sv.rotationY = Number(msg.vehYaw) || 0;
            sv.speed = Number(msg.vehSpeed) || 0;
            sv.dirty = true;
          } else if (
            rp.vehicleSeat !== 'driver' &&
            !sv.driverId &&
            (sv.passengerId === rp.id || sv.passenger2Id === rp.id || sv.passenger3Id === rp.id)
          ) {
            sv.x = Number(msg.vehX);
            sv.y = Number(msg.vehY) || sv.y;
            sv.z = Number(msg.vehZ);
            sv.rotationY = Number(msg.vehYaw) || 0;
            sv.speed = Number(msg.vehSpeed) || 0;
            sv.dirty = true;
          }
        }
      }
      return;
    }

    if (type === 'player:healed') {
      if (!rp.alive) return;
      const newHp = Number(msg.hp);
      const newArmor = Number(msg.armor);
      if (Number.isFinite(newHp)) rp.hp = Math.max(0, Math.min(100, newHp));
      if (Number.isFinite(newArmor)) rp.armor = Math.max(0, Math.min(150, newArmor));
      return;
    }

    if (type === 'player:carry') {
      const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
      const victim = targetId ? room.players.get(targetId) : null;
      if (!victim || !victim.alive || victim.id === rp.id) return;
      if (room.mode !== 'solo' && victim.teamId !== rp.teamId) return;
      if (!victim.isDowned) return;
      victim.carriedBy = rp.id;
      this.broadcastToRoom(room, { type: 'player:carried', targetId: victim.id, carrierId: rp.id });
      return;
    }

    if (type === 'player:carry:drop') {
      const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
      if (!targetId) return;
      const victim = room.players.get(targetId);
      if (victim) victim.carriedBy = null;
      this.broadcastToRoom(room, { type: 'player:dropped', targetId });
      return;
    }

    if (type === 'player:carry:vehicle') {
      // Carregador coloca o aliado nocauteado no banco de passageiro do veículo.
      if (!rp.alive || rp.isDowned) return;
      const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
      const victim = targetId ? room.players.get(targetId) : null;
      if (!victim || !victim.alive || !victim.isDowned || victim.id === rp.id) return;
      if (room.mode !== 'solo' && victim.teamId !== rp.teamId) return;
      if (victim.vehicleId) return;
      const vehicleId = typeof msg.vehicleId === 'string' ? msg.vehicleId : '';
      const sv = vehicleId ? match.vehicles.get(vehicleId) : null;
      if (!sv || sv.destroyed) return;
      if (Math.hypot(victim.x - rp.x, victim.z - rp.z) > 32) return;
      const seatKeys = ['passenger', 'passenger2', 'passenger3'] as const;
      const seatOccupant = (seat: (typeof seatKeys)[number]): string | null =>
        seat === 'passenger'
          ? sv.passengerId
          : seat === 'passenger2'
            ? sv.passenger2Id
            : sv.passenger3Id;
      let seat: (typeof seatKeys)[number] | null = null;
      const preferred = seatKeys.includes(msg.seat as (typeof seatKeys)[number])
        ? (msg.seat as (typeof seatKeys)[number])
        : null;
      if (preferred && (!seatOccupant(preferred) || seatOccupant(preferred) === victim.id)) {
        seat = preferred;
      } else {
        for (const s of seatKeys) {
          if (!seatOccupant(s) || seatOccupant(s) === victim.id) {
            seat = s;
            break;
          }
        }
      }
      if (!seat) return;
      if (seat === 'passenger') sv.passengerId = victim.id;
      else if (seat === 'passenger2') sv.passenger2Id = victim.id;
      else sv.passenger3Id = victim.id;
      victim.vehicleId = vehicleId;
      victim.vehicleSeat = seat;
      victim.carriedBy = null;
      sv.dirty = true;
      this.broadcastToRoom(room, {
        type: 'player:carry:vehicle',
        targetId: victim.id,
        carrierId: rp.id,
        vehicleId,
        seat,
        pauseMs: 20000,
      });
      return;
    }

    if (type === 'vehicle:destroyed') {
      const vehicleId = String(msg.vehicleId || '');
      if (!vehicleId) return;
      for (const victim of room.players.values()) {
        if (!victim.alive) continue;
        if (victim.vehicleId !== vehicleId) continue;
        this.applyDamageToHuman(
          room,
          victim,
          9999,
          rp.id,
          rp.name,
          victim.x,
          victim.z,
          'Explosão de Veículo',
          false,
          false,
          true
        );
      }
      const sv = room.match?.vehicles.get(vehicleId);
      if (sv) {
        sv.driverId = null;
        sv.passengerId = null;
        sv.passenger2Id = null;
        sv.passenger3Id = null;
        sv.dirty = true;
      }
      return;
    }

    if (type === 'player:finish:cancel') {
      // O atacante cancelou a animação (levou tiro, morreu, etc.). Solta a vítima
      // na hora e invalida a morte agendada para o frame fatal.
      const targetPlayerId = typeof msg.targetPlayerId === 'string' ? msg.targetPlayerId : '';
      const victim = targetPlayerId ? room.players.get(targetPlayerId) : null;
      if (!victim) return;
      if (!victim.finishLockUntil || Date.now() >= victim.finishLockUntil) return;
      victim.finishLockUntil = 0;
      victim.finishToken = (victim.finishToken ?? 0) + 1;
      this.broadcastToRoom(room, {
        type: 'player:finishing:cancelled',
        targetId: victim.id,
      });
      return;
    }

    if (type === 'player:finish') {
      // Finalização furtiva: valida distância/ângulo e aplica a morte autoritativa
      // em bots ou em jogadores humanos da sala.
      if (!rp.alive || rp.isDowned || rp.vehicleId) return;

      const targetPlayerId = typeof msg.targetPlayerId === 'string' ? msg.targetPlayerId : '';
      if (targetPlayerId) {
        // Recusa sempre avisa o atacante: assim o cliente cancela a animação em vez de
        // ficar travado 3 s enquanto a vítima escapa.
        const reject = (): void => {
          sendJson(rp.ws, { type: 'player:finish:rejected' });
        };
        const victim = room.players.get(targetPlayerId);
        if (!victim || !victim.alive || victim.id === rp.id) return reject();
        if (room.mode !== 'solo' && victim.teamId === rp.teamId) return reject();
        if (victim.finishLockUntil && Date.now() < victim.finishLockUntil) return reject();
        const dx = victim.x - rp.x;
        const dz = victim.z - rp.z;
        const dist = Math.hypot(dx, dz);
        // Folga de 4,5 m / 2,2 m para absorver latência de posição; caído aceita qualquer lado.
        const maxDist = victim.isDowned ? 4.5 : 4.4;
        if (dist < 0.15 || dist > maxDist) return reject();
        if (!victim.isDowned && dist > 2.6) {
          // Jogadores usam a convenção de câmera: frente = (-sin yaw, -cos yaw).
          const dot = Math.max(
            -1,
            Math.min(1, (dx * -Math.sin(victim.yaw) + dz * -Math.cos(victim.yaw)) / dist)
          );
          if (dot >= 0.62) return reject(); // na frente do alvo: não vale como finalização
        }
        // Trava a vítima na hora: ela não consegue se soltar nem atirar.
        victim.finishLockUntil = Date.now() + FINISH_LOCK_MS;
        victim.finishToken = (victim.finishToken ?? 0) + 1;
        const finishToken = victim.finishToken;
        victim.isAds = false;
        this.broadcastToRoom(room, {
          type: 'player:finishing',
          targetId: victim.id,
          targetName: victim.name,
          attackerId: rp.id,
          attackerName: rp.name,
          attackerX: rp.x,
          attackerZ: rp.z,
          weaponName: 'Finalização Furtiva',
        });
        // Dano letal só no frame fatal da animação (~1,4 s), então a vítima vê a
        // própria morte na tela dela antes de cair.
        const attackerId = rp.id;
        const attackerName = rp.name;
        const attackerX = rp.x;
        const attackerZ = rp.z;
        const victimId = victim.id;
        setTimeout(() => {
          const v = room.players.get(victimId);
          const a = room.players.get(attackerId);
          if (!v || !v.alive) {
            if (a) sendJson(a.ws, { type: 'player:finish:rejected' });
            return;
          }
          // Finalização cancelada nesse meio tempo: ninguém morre.
          if (v.finishToken !== finishToken) return;
          v.finishLockUntil = 0;
          const killed = this.applyDamageToHuman(
            room,
            v,
            9999,
            attackerId,
            attackerName,
            attackerX,
            attackerZ,
            'Finalização Furtiva',
            false,
            false,
            true
          );
          if (killed && a) a.kills++;
          if (a) {
            sendJson(a.ws, {
              type: 'hit:confirmed',
              targetId: victimId,
              damage: 9999,
              headshot: false,
              killed: !v.alive,
            });
          }
        }, FINISH_FATAL_DELAY_MS);
        return;
      }

      const botId = typeof msg.botId === 'string' ? msg.botId : '';
      const bot = match.bots.find((b) => b.id === botId);
      if (!bot) return;
      if (bot.state !== 'ALIVE') return;
      const dx = bot.x - rp.x;
      const dz = bot.z - rp.z;
      const dist = Math.hypot(dx, dz);
      // 4,5 m tolera a latência da posição sincronizada do jogador (o warp fica a 1 m).
      if (dist < 0.15 || dist > 3.9) return;
      if (dist > 2.2) {
        const dot = Math.max(-1, Math.min(1, (dx * Math.sin(bot.yaw) + dz * Math.cos(bot.yaw)) / dist));
        if (dot >= 0.47) return; // na frente do alvo: não vale como finalização
      }

      bot.hp = 0;
      bot.armor = 0;
      bot.state = 'DEAD';
      bot.respawnTimer = TDM_RESPAWN_SECONDS;
      this.markBotDeath(bot, bot.x - rp.x, bot.z - rp.z, false);
      this.broadcastBotDeath(room, bot, rp.name);
      rp.kills++;
      if (room.tdm) this.registerTdmKill(room, rp.teamId);
      this.broadcastToRoom(room, {
        type: 'killfeed:add',
        entry: {
          id: `kf_${Date.now()}_${Math.random()}`,
          killerName: rp.name,
          killerIsPlayer: false,
          killerId: rp.id,
          victimName: bot.name,
          victimIsPlayer: false,
          weaponName: 'Finalização Furtiva',
          headshot: false,
          timestamp: Date.now(),
        },
      });
      sendJson(rp.ws, {
        type: 'hit:confirmed',
        targetId: bot.id,
        damage: 9999,
        headshot: false,
        killed: true,
      });
      this.checkMatchVictory(room);
      return;
    }

    if (type === 'player:fire') {
      if (!rp.alive) return;
      // Sendo finalizado: sem tiro (a vítima não consegue reagir).
      if (rp.finishLockUntil && Date.now() < rp.finishLockUntil) return;
      const weaponName = String(msg.weaponName || 'Rifle');
      const weaponCategory = String(msg.weaponCategory || 'assault');
      const suppressed = Boolean(msg.suppressed);

      // Retransmite traçador e som do disparo para os outros jogadores na sala
      this.broadcastToRoomExcept(room, rp.id, {
        type: 'player:fired',
        shooterId: rp.id,
        origin: msg.origin,
        end: msg.end,
        weaponCategory,
        suppressed,
      });

      // Bots ouvem o tiro e reagem (investigam / se jogam para o lado), igual ao offline.
      if (match && match.bots.length > 0) {
        const ox = Number((msg.origin as { x?: number } | undefined)?.x) || rp.x;
        const oz = Number((msg.origin as { z?: number } | undefined)?.z) || rp.z;
        const hearR = suppressed ? 34 : 78;
        for (const hb of match.bots) {
          if (hb.state !== 'ALIVE') continue;
          if (room.mode !== 'solo' && hb.teamId === rp.teamId) continue;
          if (Math.hypot(hb.x - ox, hb.z - oz) > hearR) continue;
          hb.alertX = ox;
          hb.alertZ = oz;
          hb.alertTimer = 4.5;
          hb.strafeTimer = 0;
        }
      }

      const rawDmg = Math.max(0, Math.min(260, Number(msg.damage) || 0));
      const headshot = Boolean(msg.headshot);

      if (typeof msg.hitPlayerId === 'string' && msg.hitPlayerId && rawDmg > 0) {
        const victim = room.players.get(msg.hitPlayerId);
        const sameTeam = room.mode !== 'solo' && victim && victim.teamId === rp.teamId;
        if (victim && victim.alive && victim.id !== rp.id && (!sameTeam || room.friendlyFire)) {
          const killed = this.applyDamageToHuman(room, victim, rawDmg, rp.id, rp.name, rp.x, rp.z, weaponName, headshot);
          if (killed && !sameTeam) rp.kills++;
          sendJson(rp.ws, {
            type: 'hit:confirmed',
            targetId: victim.id,
            damage: rawDmg,
            headshot,
            killed,
          });
        }
      } else if (typeof msg.hitBotId === 'string' && msg.hitBotId && rawDmg > 0) {
        const bot = match.bots.find((b) => b.id === msg.hitBotId);
        const friendlyBot = Boolean(
          bot &&
            (room.tdm || room.mode !== 'solo') &&
            typeof bot.teamId === 'number' &&
            bot.teamId === rp.teamId
        );
        if (bot && bot.state !== 'DEAD' && (!friendlyBot || room.friendlyFire)) {
          let rem = rawDmg;
          if (bot.armor > 0) {
            const abs = Math.min(bot.armor, rem * 0.65);
            bot.armor -= abs;
            rem -= abs;
          }
          bot.hp -= rem;
          const killed = bot.hp <= 0;
          // Foi atingido: fica alerta e persegue quem atirou.
          bot.hitTimer = 2.2;
          bot.alertX = rp.x;
          bot.alertZ = rp.z;
          bot.alertTimer = 4;
          bot.lastSeenX = rp.x;
          bot.lastSeenZ = rp.z;
          bot.lastSeenTimer = 4.5;
          if (killed) {
            bot.hp = 0;
            bot.state = 'DEAD';
            bot.respawnTimer = TDM_RESPAWN_SECONDS;
            this.markBotDeath(bot, bot.x - rp.x, bot.z - rp.z, headshot);
            this.broadcastBotDeath(room, bot, rp.name);
            if (!friendlyBot) rp.kills++;
            if (room.tdm && !friendlyBot) this.registerTdmKill(room, rp.teamId);
            this.broadcastToRoom(room, {
              type: 'killfeed:add',
              entry: {
                id: `kf_${Date.now()}_${Math.random()}`,
                killerName: rp.name,
                killerIsPlayer: false,
                killerId: rp.id,
                victimName: bot.name,
                victimIsPlayer: false,
                weaponName,
                headshot,
                timestamp: Date.now(),
              },
            });
            this.checkMatchVictory(room);
          }
          sendJson(rp.ws, {
            type: 'hit:confirmed',
            targetId: bot.id,
            damage: rawDmg,
            headshot,
            killed,
          });
        }
      }

      // Dano autoritativo em animais/monstros: a morte Ǹ vista por todos da sala
      if (typeof msg.hitCreatureId === 'string' && msg.hitCreatureId && rawDmg > 0) {
        const creature = match.creatures.find((c) => c.id === msg.hitCreatureId);
        if (creature && creature.alive) {
          const petOwner = creature.petOwnerId ? room.players.get(creature.petOwnerId) : null;
          const sameTeamPet =
            petOwner !== undefined &&
            petOwner !== null &&
            room.mode !== 'solo' &&
            petOwner.teamId === rp.teamId;
          const protectedPet = Boolean(petOwner && (petOwner.id === rp.id || sameTeamPet));
          if (protectedPet) {
            sendJson(rp.ws, {
              type: 'hit:confirmed',
              targetId: creature.id,
              damage: 0,
              headshot: false,
              killed: false,
              creature: true,
            });
          } else {
            const creatureKilled = this.damageServerCreature(
              room,
              rp,
              rp.name,
              rp.id,
              creature,
              rawDmg,
              weaponName,
              headshot
            ).killed;
            sendJson(rp.ws, {
              type: 'hit:confirmed',
              targetId: creature.id,
              damage: rawDmg,
              headshot,
              killed: creatureKilled,
              creature: true,
            });
          }
        }
      }
      return;
    }

    if (type === 'pet:assign') {
      // Animal vira pet do jogador (F com Carne com Osso na mão).
      if (!rp.alive || rp.isDowned || rp.phase !== 'GROUND') return;
      const creatureId = typeof msg.creatureId === 'string' ? msg.creatureId : '';
      const c = match.creatures.find((x) => x.id === creatureId);
      if (!c || !c.alive) return;
      if (c.species === 'stalker' || c.species === 'colossus' || isServerBossSpecies(c.species)) return;
      if (Math.hypot(c.x - rp.x, c.z - rp.z) > 9) return;
      // 1 pet por jogador: liberta o animal anterior.
      for (const other of match.creatures) {
        if (other !== c && other.petOwnerId === rp.id) {
          other.petOwnerId = null;
          other.maxHp = SERVER_CREATURE_SPECS[other.species].maxHp;
          other.hp = Math.min(other.hp, other.maxHp);
        }
      }
      const petSpec = SERVER_CREATURE_SPECS[c.species];
      const wasPet = c.petOwnerId !== null;
      c.petOwnerId = rp.id;
      // Pet tem o dobro de vida.
      if (c.maxHp !== petSpec.maxHp * 2) {
        c.maxHp = petSpec.maxHp * 2;
        c.hp = c.maxHp;
      } else if (!wasPet) {
        c.hp = Math.max(c.hp, Math.round(c.maxHp * 0.6));
      }
      c.attackCooldown = 0;
      c.petGoalTtl = 0;
      return;
    }

    if (type === 'pet:command') {
      if (!rp.alive) return;
      const pet = match.creatures.find((x) => x.petOwnerId === rp.id && x.alive);
      if (!pet) return;
      const tx = Number(msg.x);
      const tz = Number(msg.z);
      if (!Number.isFinite(tx) || !Number.isFinite(tz)) return;
      pet.petGoalX = tx;
      pet.petGoalZ = tz;
      pet.petGoalTtl = 30;
      return;
    }

    if (type === 'player:grenade') {
      if (!rp.alive) return;
      this.broadcastToRoomExcept(room, rp.id, {
        type: 'player:grenade',
        shooterId: rp.id,
        shooterName: rp.name,
        grenadeType: msg.grenadeType,
        origin: msg.origin,
        forward: msg.forward,
      });
      return;
    }

    if (type === 'player:ability') {
      if (!rp.alive || rp.isDowned || rp.phase !== 'GROUND') return;
      const ability = String(msg.ability || '');
      if (ability !== 'quake' && ability !== 'steel' && ability !== 'pulse' && ability !== 'steam') return;
      const now = Date.now();
      if ((rp.abilitiesDisabledUntilMs ?? 0) > now) return;
      if ((rp.abilityReadyAtMs ?? 0) > now) return;
      const cds: Record<string, number> = { quake: 30000, steel: 30000, pulse: 30000, steam: 25000 };
      rp.abilityReadyAtMs = now + cds[ability];
      const ax = Number(msg.x) || rp.x;
      const ay = Number(msg.y) || rp.y;
      const az = Number(msg.z) || rp.z;
      const yaw = Number(msg.yaw) || 0;
      this.broadcastToRoomExcept(room, rp.id, {
        type: 'ability:used',
        playerId: rp.id,
        ability,
        x: ax,
        y: ay,
        z: az,
        yaw,
      });

      if (ability === 'quake') {
        const radius = 15;
        for (const other of room.players.values()) {
          if (other.id === rp.id || !other.alive || other.phase !== 'GROUND') continue;
          if (room.mode !== 'solo' && !room.friendlyFire && other.teamId === rp.teamId) continue;
          const d = Math.hypot(other.x - ax, other.z - az);
          if (d > radius) continue;
          const dmg = Math.round(80 * (1 - (d / radius) * 0.55));
          const killed = this.applyDamageToHuman(room, other, dmg, rp.id, rp.name, ax, az, 'Pisada Sísmica', false);
          if (!killed && other.alive) {
            sendJson(other.ws, { type: 'player:knockup', vy: 29.5 });
          }
        }
        if (match) {
          for (const b of match.bots) {
            if (b.state === 'DEAD' || b.state === 'PLANE' || b.state === 'PARACHUTE') continue;
            if (room.tdm && b.teamId === rp.teamId) continue;
            const d = Math.hypot(b.x - ax, b.z - az);
            if (d > radius) continue;
            b.hp -= 80 * (1 - (d / radius) * 0.55);
            if (b.hp <= 0) {
              this.markBotDeath(b, b.x - ax, b.z - az, false);
              this.broadcastBotDeath(room, b, rp.name);
              this.checkMatchVictory(room);
            } else {
              // Arremessa o bot ~20 m para cima; a queda credita a kill a quem usou.
              b.vy = 29;
              b.knockedBy = rp.name;
            }
          }
        }
      } else if (ability === 'steel') {
        rp.steelUntilMs = now + 10000;
      } else if (ability === 'pulse') {
        for (const other of room.players.values()) {
          if (other.id === rp.id || !other.alive || other.phase !== 'GROUND') continue;
          if (room.mode !== 'solo' && !room.friendlyFire && other.teamId === rp.teamId) continue;
          if (Math.hypot(other.x - ax, other.z - az) > 20) continue;
          other.abilitiesDisabledUntilMs = now + 20000;
          sendJson(other.ws, { type: 'player:ability:disabled', durationMs: 20000 });
        }
      } else if (ability === 'steam' && match) {
        const fx = -Math.sin(yaw);
        const fz = -Math.cos(yaw);
        if (!match.steamClouds) match.steamClouds = [];
        match.steamClouds.push({
          x: ax + fx * 6.5,
          z: az + fz * 6.5,
          r: 15,
          until: now + 7000,
        });
      }
      return;
    }

    if (type === 'loot:claim') {
      // Jogadores nocauteados/mortos não podem saquear
      if (!rp.alive || rp.isDowned) return;
      const itemId = typeof msg.itemId === 'string' ? msg.itemId : null;
      const containerId = typeof msg.containerId === 'string' ? msg.containerId : null;
      if (containerId) {
        if (match.openedContainerIds.has(containerId)) return;
        match.openedContainerIds.add(containerId);
        this.broadcastToRoom(room, { type: 'loot:claimed', containerId, playerId: rp.id });
      } else if (itemId) {
        if (match.claimedLootIds.has(itemId)) return;
        match.claimedLootIds.add(itemId);
        sendJson(rp.ws, { type: 'loot:claimAck', itemId });
        this.broadcastToRoomExcept(room, rp.id, { type: 'loot:claimed', itemId, playerId: rp.id });
      }
      return;
    }

    if (type === 'loot:drop') {
      // O drop de morte chega depois que o jogador já consta como morto no servidor.
      // Só itens com prefixo drop_ (criados pelo próprio cliente) são repassados.
      const item = msg.item as Record<string, unknown> | undefined;
      if (!item || typeof item.id !== 'string' || !item.id.startsWith('drop_')) return;
      this.broadcastToRoomExcept(room, rp.id, {
        type: 'loot:dropped',
        playerId: rp.id,
        item,
      });
      return;
    }

    if (type === 'vehicle:claim') {
      const vehicleId = String(msg.vehicleId || '');
      if (!vehicleId) return;
      let sv = match.vehicles.get(vehicleId);
      if (!sv) {
        sv = {
          id: vehicleId,
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          z: Number(msg.z) || 0,
          rotationY: Number(msg.rotationY) || 0,
          speed: 0,
          hp: Number(msg.hp) || 320,
          destroyed: false,
          driverId: null,
          passengerId: null,
          passenger2Id: null,
          passenger3Id: null,
        };
        match.vehicles.set(vehicleId, sv);
      }
      if (typeof msg.vehicleType === 'string') sv.type = msg.vehicleType;
      const seatKeys = ['driver', 'passenger', 'passenger2', 'passenger3'] as const;
      const seatOccupant = (seat: (typeof seatKeys)[number]): string | null =>
        seat === 'driver'
          ? sv!.driverId
          : seat === 'passenger'
            ? sv!.passengerId
            : seat === 'passenger2'
              ? sv!.passenger2Id
              : sv!.passenger3Id;
      const setSeat = (seat: (typeof seatKeys)[number], id: string | null): void => {
        if (seat === 'driver') sv!.driverId = id;
        else if (seat === 'passenger') sv!.passengerId = id;
        else if (seat === 'passenger2') sv!.passenger2Id = id;
        else sv!.passenger3Id = id;
      };
      const clearMySeats = (): void => {
        for (const seat of seatKeys) if (seatOccupant(seat) === rp.id) setSeat(seat, null);
      };
      const claimSeat = (seat: (typeof seatKeys)[number]): void => {
        clearMySeats();
        setSeat(seat, rp.id);
        rp.vehicleId = vehicleId;
        rp.vehicleSeat = seat;
        sv!.dirty = true;
        sendJson(rp.ws, { type: 'vehicle:entered', vehicleId, seat });
      };
      if (msg.action === 'enter') {
        if (sv.destroyed) {
          sendJson(rp.ws, { type: 'vehicle:denied', vehicleId });
          return;
        }
        const preferred = seatKeys.includes(msg.seat as (typeof seatKeys)[number])
          ? (msg.seat as (typeof seatKeys)[number])
          : null;
        let target: (typeof seatKeys)[number] | null = null;
        if (preferred && (!seatOccupant(preferred) || seatOccupant(preferred) === rp.id)) {
          target = preferred;
        } else {
          for (const seat of seatKeys) {
            const occ = seatOccupant(seat);
            if (!occ || occ === rp.id) {
              target = seat;
              break;
            }
          }
        }
        if (!target) {
          sendJson(rp.ws, { type: 'vehicle:denied', vehicleId });
          return;
        }
        claimSeat(target);
      } else if (msg.action === 'switch_seat') {
        const mySeat = seatKeys.find((seat) => seatOccupant(seat) === rp.id);
        if (!mySeat) return;
        const start = seatKeys.indexOf(mySeat);
        for (let step = 1; step <= seatKeys.length; step++) {
          const seat = seatKeys[(start + step) % seatKeys.length];
          const occ = seatOccupant(seat);
          if (occ && occ !== rp.id) continue;
          claimSeat(seat);
          return;
        }
      } else {
        clearMySeats();
        rp.vehicleId = null;
        rp.vehicleSeat = null;
        sv.dirty = true;
      }
      if (typeof msg.hp === 'number') sv.hp = msg.hp;
      if (msg.destroyed) sv.destroyed = true;
      return;
    }

    if (type === 'player:ping') {
      if (!rp.alive) return;
      this.broadcastToRoom(room, {
        type: 'match:ping',
        senderId: rp.id,
        senderName: rp.name,
        teamId: rp.teamId,
        x: round1(Number(msg.x) || 0),
        y: round1(Number(msg.y) || 0),
        z: round1(Number(msg.z) || 0),
        label: String(msg.label || 'POSIÇÃO MARCADA').slice(0, 36),
        kind: msg.kind === 'enemy' ? 'enemy' : 'location',
      });
      return;
    }

    if (type === 'player:revive') {
      if (!rp.alive || room.mode === 'solo') return;
      const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
      let target: RoomPlayer | null = targetId ? room.players.get(targetId) || null : null;
      if (!target) {
        for (const other of room.players.values()) {
          if (other.id !== rp.id && other.teamId === rp.teamId && (other.isDowned || !other.alive)) {
            target = other;
            break;
          }
        }
      }
      if (!target || target.teamId !== rp.teamId) return;
      // Só reanimar quando o aliado está no chão rastejando: não no ombro nem no veículo.
      if (target.carriedBy) return;
      if (target.vehicleId) return;
      if (!target.isDowned && target.alive) return;
      target.alive = true;
      target.isDowned = false;
      target.carriedBy = null;
      target.vehicleId = null;
      target.vehicleSeat = null;
      target.hp = 75;
      target.armor = Math.max(target.armor, 25);
      target.phase = 'GROUND';
      if (msg.shop) {
        target.x = rp.x + 2.4;
        target.z = rp.z + 2.4;
        target.y = serverGroundHeightAt(target.x, target.z);
      }
      this.broadcastToRoom(room, {
        type: 'player:revived',
        targetId: target.id,
        reviverName: rp.name,
        x: round1(target.x),
        z: round1(target.z),
      });
      return;
    }

    if (type === 'player:nuke') {
      if (!rp.alive || match.ended || match.nukeActive) return;
      match.nukeActive = true;
      match.nukeTimers = [];
      const distSq = rp.x * rp.x + rp.z * rp.z;
      const escapeAngle =
        distSq > 25
          ? Math.atan2(rp.x, rp.z)
          : rp.yaw + Math.PI;

      const buyerId = rp.id;
      const buyerName = rp.name;
      const buyerTeamId = rp.teamId;

      // Quem embarca no helicóptero: quem comprou (sempre vivo) + aliados vivos
      const evacIds: string[] = [buyerId];
      if (room.mode !== 'solo') {
        for (const mate of room.players.values()) {
          if (mate.id !== buyerId && mate.alive && mate.teamId === buyerTeamId) {
            evacIds.push(mate.id);
          }
        }
      }

      this.broadcastToRoom(room, {
        type: 'match:nuke',
        buyerId,
        buyerName,
        teamId: buyerTeamId,
        evacIds,
        pickupX: round1(rp.x),
        pickupY: round1(rp.y),
        pickupZ: round1(rp.z),
        escapeAngle: Math.round(escapeAngle * 1000) / 1000,
      });

      const detTimer = setTimeout(() => {
        if (!room.match || room.match !== match || match.ended) return;
        let killedTotal = 0;
        for (let i = 0; i < match.bots.length; i++) {
          const b = match.bots[i];
          if (b.state !== 'DEAD') {
            this.markBotDeath(b, 0, 0, false);
            killedTotal++;
          }
        }
        for (const other of room.players.values()) {
          if (!other.alive || other.id === buyerId) continue;
          if (room.mode !== 'solo' && other.teamId === buyerTeamId) continue;
          other.hp = 0;
          other.armor = 0;
          killedTotal++;
        }
        const buyer = room.players.get(buyerId);
        if (buyer) {
          buyer.kills += killedTotal;
        }
        this.broadcastToRoom(room, {
          type: 'killfeed:add',
          entry: {
            id: `kf_nuke_${Date.now()}`,
            killerName: buyerName,
            killerIsPlayer: false,
            killerId: buyerId,
            victimName: `Todo o Mapa (${killedTotal})`,
            victimIsPlayer: false,
            weaponName: 'BOMBA NUCLEAR',
            headshot: false,
            timestamp: Date.now(),
          },
        });
      }, 6000);

      const endTimer = setTimeout(() => {
        if (!room.match || room.match !== match || match.ended) return;
        let aliveAllies = 0;
        for (const p of room.players.values()) {
          if (p.alive && (p.id === buyerId || (room.mode !== 'solo' && p.teamId === buyerTeamId))) {
            aliveAllies++;
          }
        }
        for (const other of room.players.values()) {
          if (!other.alive || other.id === buyerId) continue;
          if (room.mode !== 'solo' && other.teamId === buyerTeamId) continue;
          other.alive = false;
          other.hp = 0;
          other.placement = Math.max(2, aliveAllies + 1);
          sendJson(other.ws, {
            type: 'player:damaged',
            damage: 9999,
            attackerId: buyerId,
            attackerName: buyerName,
            attackerX: rp.x,
            attackerZ: rp.z,
            weaponName: 'BOMBA NUCLEAR',
            isGas: false,
            hp: 0,
            armor: 0,
            alive: false,
            placement: other.placement,
          });
        }
        this.checkMatchVictory(room);
      }, 9600);

      match.nukeTimers.push(detTimer, endTimer);
      return;
    }
  }

  private addPlayerToRoom(
    room: ServerRoom,
    session: ClientSession,
    isHost: boolean,
    preferredTeam?: number
  ): void {
    const idx = room.players.size;
    const teamSize = room.tdm
      ? Math.max(1, room.tdmTeamSize || 4)
      : room.mode === 'squad'
        ? 4
        : room.mode === 'duos'
          ? 2
          : 1;
    const teamId =
      room.mode === 'solo'
        ? idx
        : this.pickTeamForJoin(room, teamSize, isHost, preferredTeam);
    const rp: RoomPlayer = {
      id: session.id,
      name: session.name,
      skinId: session.skinId,
      camoId: session.camoId,
      customSkin: session.customSkin,
      customCamo: session.customCamo,
      ready: isHost,
      isHost,
      pingMs: session.pingMs,
      teamId,
      platform: session.platform,
      ws: session.ws,
      phase: 'PLANE',
      x: 0,
      y: 165,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
      lean: 0,
      stance: 'stand',
      isSprinting: false,
      isSliding: false,
      isAds: false,
      isDowned: false,
      alive: true,
      hp: 100,
      armor: 0,
      weaponDefId: '',
      vehicleId: null,
      vehicleSeat: null,
      carriedBy: null,
      kills: 0,
      placement: 1,
    };
    room.players.set(session.id, rp);
    session.roomCode = room.code;
  }

  /**
   * Escolhe a equipe do jogador que está entrando: usa a vaga pedida se houver
   * espaço, senão coloca na primeira equipe com vaga (host sempre na equipe 0).
   */
  private pickTeamForJoin(
    room: ServerRoom,
    teamSize: number,
    isHost: boolean,
    preferredTeam?: number
  ): number {
    if (isHost) return 0;
    const counts = new Map<number, number>();
    for (const p of room.players.values()) {
      counts.set(p.teamId, (counts.get(p.teamId) || 0) + 1);
    }
    if (room.tdm) {
      // TDM: mantém os dois times equilibrados enquanto a sala recebe jogadores.
      if (
        typeof preferredTeam === 'number' &&
        Number.isFinite(preferredTeam) &&
        (preferredTeam === 0 || preferredTeam === 1)
      ) {
        return Math.floor(preferredTeam);
      }
      return (counts.get(0) || 0) <= (counts.get(1) || 0) ? 0 : 1;
    }
    if (
      typeof preferredTeam === 'number' &&
      Number.isFinite(preferredTeam) &&
      preferredTeam >= 0 &&
      preferredTeam < 64 &&
      (counts.get(preferredTeam) || 0) < teamSize
    ) {
      return Math.floor(preferredTeam);
    }
    for (let t = 0; t < 64; t++) {
      if ((counts.get(t) || 0) < teamSize) return t;
    }
    return 0;
  }

  private leaveCurrentRoom(session: ClientSession): void {
    if (!session.roomCode) return;
    const room = this.rooms.get(session.roomCode);
    session.roomCode = null;
    if (!room) return;

    const leaving = room.players.get(session.id);
    if (leaving && room.match) {
      leaving.alive = false;
      if (leaving.vehicleId) {
        const sv = room.match.vehicles.get(leaving.vehicleId);
        if (sv) {
          if (sv.driverId === leaving.id) sv.driverId = null;
          if (sv.driverId === leaving.id) sv.driverId = null;
          if (sv.passengerId === leaving.id) sv.passengerId = null;
          if (sv.passenger2Id === leaving.id) sv.passenger2Id = null;
          if (sv.passenger3Id === leaving.id) sv.passenger3Id = null;
        }
      }
    }
    room.players.delete(session.id);

    if (room.p2pHost) {
      if (room.hostId === session.id) {
        // Host local encerrou a sala: notifica os demais participantes e remove do diretório
        for (const other of room.players.values()) {
          const otherSess = this.sessions.get(other.id);
          if (otherSess) {
            otherSess.roomCode = null;
            sendJson(otherSess.ws, {
              type: 'error',
              message: 'O Host local encerrou a sala.',
            });
            sendJson(otherSess.ws, { type: 'room:state', room: null });
          }
        }
        if (room.match?.nukeTimers) {
          room.match.nukeTimers.forEach((t) => clearTimeout(t));
        }
        this.rooms.delete(room.code);
        this.broadcastRoomsList();
        return;
      } else {
        const hostSess = this.sessions.get(room.hostId);
        if (hostSess) {
          sendJson(hostSess.ws, {
            type: 'rtc:peer_left',
            peerId: session.id,
            roomCode: room.code,
          });
        }
        return;
      }
    }

    if (room.players.size === 0) {
      if (room.match?.nukeTimers) {
        room.match.nukeTimers.forEach((t) => clearTimeout(t));
      }
      this.rooms.delete(room.code);
      return;
    }

    if (room.hostId === session.id) {
      const nextHost = room.players.values().next().value;
      if (nextHost) {
        room.hostId = nextHost.id;
        nextHost.isHost = true;
        nextHost.ready = true;
      }
    }

    if (room.status === 'IN_MATCH') {
      this.checkMatchVictory(room);
    } else {
      this.broadcastRoomState(room);
    }
  }

  private startMatch(room: ServerRoom): void {
    if (room.tdm) {
      this.startTdmMatch(room);
      return;
    }
    if (room.match?.nukeTimers) {
      room.match.nukeTimers.forEach((t) => clearTimeout(t));
    }
    room.status = 'IN_MATCH';
    const seed = Math.floor(Math.random() * 1_000_000_000);
    const planeAngle = Math.random() * Math.PI * 2;
    const planeRad = 1150;
    const planeStartX = Math.cos(planeAngle) * planeRad;
    const planeStartZ = Math.sin(planeAngle) * planeRad;
    const planeEndX = -planeStartX;
    const planeEndZ = -planeStartZ;

    let idx = 0;
    for (const rp of room.players.values()) {
      // Duos/Squad: mantém a equipe escolhida no lobby (amigos no mesmo esquadrão).
      rp.teamId = room.mode === 'solo' ? idx : rp.teamId;
      rp.phase = 'PLANE';
      rp.x = planeStartX;
      rp.y = 165;
      rp.z = planeStartZ;
      rp.hp = 100;
      rp.armor = 0;
      rp.alive = true;
      rp.isDowned = false;
      rp.weaponDefId = '';
      rp.vehicleId = null;
      rp.vehicleSeat = null;
      rp.kills = 0;
      rp.placement = 1;
      rp.finishLockUntil = 0;
      rp.tdmRespawnTimer = 0;
      idx++;
    }

    const bots: ServerBot[] = [];
    if (room.fillWithBots) {
      // Partida com 150 operadores no total (humanos da sala + bots).
      // Em duos/squad os bots completam os esquadrões humanos como aliados,
      // igual ao modo offline; os demais formam times inimigos.
      const botCount = Math.max(0, Math.min(146, 150 - room.players.size));
      const teamSize = room.mode === 'squad' ? 4 : room.mode === 'duos' ? 2 : 1;
      const humanTeamCounts = new Map<number, number>();
      for (const rp of room.players.values()) {
        humanTeamCounts.set(rp.teamId, (humanTeamCounts.get(rp.teamId) || 0) + 1);
      }
      const startArmor = room.difficulty === 'easy' ? 40 : room.difficulty === 'normal' ? 85 : 135;
      let allySeq = 0;
      const pushBot = (isAlly: boolean, teamId: number, name: string): void => {
        const idx = bots.length;
        const poi = SERVER_POIS[idx % SERVER_POIS.length];
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * poi.radius * 0.88;
        const dry = pickDryServerSpot(poi.x + Math.cos(a) * r, poi.z + Math.sin(a) * r);
        const w = pickServerBotWeapon(room.difficulty, isAlly);
        bots.push({
          id: `lbot_${idx}`,
          name,
          x: planeStartX,
          y: 165,
          z: planeStartZ,
          yaw: 0,
          hp: 100,
          armor: isAlly ? 80 : startArmor,
          state: 'PLANE',
          weaponId: w.id,
          damageMult: w.mult,
          skinIdx: idx % 6,
          jumpDelay: 4 + Math.random() * 28,
          targetX: dry.x,
          targetZ: dry.z,
          fireCooldown: 1 + Math.random() * 2,
          teamId,
        });
      };
      if (room.mode !== 'solo') {
        for (const [teamId, count] of humanTeamCounts) {
          for (let k = count; k < teamSize && bots.length < botCount; k++) {
            const baseName = SERVER_ALLY_NAMES[allySeq % SERVER_ALLY_NAMES.length];
            const name = allySeq >= SERVER_ALLY_NAMES.length ? `${baseName}_${allySeq}` : baseName;
            allySeq++;
            pushBot(true, teamId, name);
          }
        }
      }
      let enemySeq = 0;
      while (bots.length < botCount) {
        const idx = bots.length;
        // Inimigos também andam em esquadrões do mesmo tamanho do modo offline.
        const enemyTeam = room.mode === 'solo' ? 1000 + idx : 1000 + Math.floor(enemySeq / teamSize);
        enemySeq++;
        pushBot(false, enemyTeam, SERVER_BOT_NAMES[idx % SERVER_BOT_NAMES.length]);
      }
    }

    const nextAngle = Math.random() * Math.PI * 2;
    const nextDist = Math.random() * 260;

    const creatures: ServerCreature[] = [];
    for (let i = 0; i < SERVER_CREATURE_ROSTER.length; i++) {
      const species = SERVER_CREATURE_ROSTER[i];
      const homeForest = i >= 36;
      const spec = SERVER_CREATURE_SPECS[species];
      const spot = homeForest
        ? pickDryServerSpot(-620 + (Math.random() - 0.5) * 320, 420 + (Math.random() - 0.5) * 320)
        : pickDryServerSpot();
      creatures.push({
        id: `scrt_${i}`,
        species,
        x: spot.x,
        y: serverGroundHeightAt(spot.x, spot.z),
        z: spot.z,
        yaw: Math.random() * Math.PI * 2,
        hp: spec.maxHp,
        maxHp: spec.maxHp,
        alive: true,
        attackCooldown: Math.random() * 2,
        wanderAngle: Math.random() * Math.PI * 2,
        wanderTimer: 1 + Math.random() * 4,
        respawnTimer: 0,
        homeForest,
        petOwnerId: null,
      });
    }
    // Boss da Floresta Sombria
    const bossSpot = pickDryServerSpot(-620, 420);
    const bossSpec = SERVER_CREATURE_SPECS.boss;
    creatures.push({
      id: `scrt_boss`,
      species: 'boss',
      x: bossSpot.x,
      y: serverGroundHeightAt(bossSpot.x, bossSpot.z),
      z: bossSpot.z,
      yaw: Math.random() * Math.PI * 2,
      hp: bossSpec.maxHp,
      maxHp: bossSpec.maxHp,
      alive: true,
      attackCooldown: 2,
      wanderAngle: Math.random() * Math.PI * 2,
      wanderTimer: 1 + Math.random() * 4,
      respawnTimer: 0,
      homeForest: true,
      petOwnerId: null,
    });
    // Bosses regionais: Pé Grande (Montanha), Touro Colossal (Campo Aberto Sul) e Golem da Refinaria (Refinaria Leste)
    const regionalServersBosses: Array<{ species: 'bigfoot' | 'minotaur' | 'golem'; x: number; z: number; radius: number }> = [
      { species: 'bigfoot', x: -40, z: -780, radius: 185 },
      { species: 'minotaur', x: 20, z: 740, radius: 220 },
      { species: 'golem', x: 820, z: 40, radius: 175 },
    ];
    for (const rb of regionalServersBosses) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * Math.max(20, rb.radius * 0.6);
      const spot = pickDryServerSpot(rb.x + Math.cos(a) * r, rb.z + Math.sin(a) * r);
      const rbSpec = SERVER_CREATURE_SPECS[rb.species];
      creatures.push({
        id: `scrt_${rb.species}`,
        species: rb.species,
        x: spot.x,
        y: serverGroundHeightAt(spot.x, spot.z),
        z: spot.z,
        yaw: Math.random() * Math.PI * 2,
        hp: rbSpec.maxHp,
        maxHp: rbSpec.maxHp,
        alive: true,
        attackCooldown: 2,
        wanderAngle: Math.random() * Math.PI * 2,
        wanderTimer: 1 + Math.random() * 4,
        respawnTimer: 0,
        homeForest: false,
        petOwnerId: null,
      });
    }

    room.match = {
      seed,
      elapsed: 0,
      planeAngle,
      planeRad,
      planeStartX,
      planeStartZ,
      planeEndX,
      planeEndZ,
      planeX: planeStartX,
      planeZ: planeStartZ,
      planeProgress: 0,
      planeActive: true,
      zone: {
        phaseIndex: 0,
        state: 'WAITING',
        timer: SERVER_GAS_PHASES[0].waitSeconds,
        currentCenterX: 0,
        currentCenterZ: 0,
        currentRadius: SERVER_INITIAL_ZONE_RADIUS,
        startCenterX: 0,
        startCenterZ: 0,
        startRadius: SERVER_INITIAL_ZONE_RADIUS,
        nextCenterX: Math.cos(nextAngle) * nextDist,
        nextCenterZ: Math.sin(nextAngle) * nextDist,
        nextRadius: SERVER_GAS_PHASES[0].targetRadius,
      },
      airdropTimer: 65,
      airdropsSpawned: 0,
      gasTickAccum: 0,
      botBroadcastTick: 0,
      claimedLootIds: new Set(),
      openedContainerIds: new Set(),
      bots,
      creatures,
      creatureBroadcastTick: 0,
      vehicles: new Map(),
      ended: false,
    };

    const totalPlayers = room.players.size + bots.length;

    this.broadcastToRoom(room, {
      type: 'match:started',
      roomCode: room.code,
      seed,
      mode: room.mode,
      difficulty: room.difficulty,
      fillWithBots: room.fillWithBots,
      friendlyFire: room.friendlyFire,
      planeAngle,
      planeRad,
      totalPlayers,
      zone: room.match.zone,
      players: this.serializeRemotePlayers(room),
      bots: this.serializeBots(room, room.match.bots, true),
      creatures: this.serializeCreatures(room, true),
    });

    this.broadcastRoomsList();
  }

  /** Ponto de spawn do TDM online no time e na vaga indicada. */
  private tdmSpawn(room: ServerRoom, teamId: number, slot: number): { x: number; y: number; z: number } {
    const arena = SERVER_TDM_ARENAS[(room.tdmArenaIndex ?? 0) % SERVER_TDM_ARENAS.length];
    const spread = [0, -9, 9, -18];
    const x = arena.x + (teamId === 0 ? -1 : 1) * arena.size * 0.36;
    const z = arena.z + spread[slot % 4] * (arena.size / 96);
    return { x: Math.round(x * 100) / 100, y: arena.y, z: Math.round(z * 100) / 100 };
  }

  /** Marca um abate no TDM e encerra a partida quando um time chega a 50. */
  private registerTdmKill(room: ServerRoom, scorerTeam: number): void {
    const m = room.match;
    if (!m || !m.tdm || !m.tdmScore || m.ended) return;
    const team = scorerTeam === 0 ? 0 : 1;
    m.tdmScore[team]++;
    if (m.tdmScore[team] >= TDM_TARGET_SCORE) {
      this.endTdmMatch(room, team);
    }
  }

  private endTdmMatch(room: ServerRoom, winningTeam: number): void {
    const m = room.match;
    if (!m || m.ended) return;
    m.ended = true;
    room.status = 'LOBBY';
    const winnerNames: string[] = [];
    const winnerIds: string[] = [];
    for (const rp of room.players.values()) {
      if (rp.teamId === winningTeam) {
        winnerNames.push(rp.name);
        winnerIds.push(rp.id);
      }
      rp.ready = rp.isHost;
    }
    if (room.match?.nukeTimers) {
      room.match.nukeTimers.forEach((t) => clearTimeout(t));
      room.match.nukeTimers = [];
    }
    this.broadcastToRoom(room, {
      type: 'match:ended',
      winnerNames,
      winnerIds,
      tdm: true,
      score: m.tdmScore,
      winningTeam,
    });
    this.broadcastRoomState(room);
    this.broadcastRoomsList();
  }

  /** TDM online: 4v4, spawn no chão, sem avião/gás/animais e respawn de 3 s. */
  private startTdmMatch(room: ServerRoom): void {
    room.status = 'IN_MATCH';
    room.tdmArenaIndex = room.tdmArenaIndex % SERVER_TDM_ARENAS.length;
    const arena = SERVER_TDM_ARENAS[room.tdmArenaIndex];
    const seed = Math.floor(Math.random() * 1_000_000_000);

    const teamSize = Math.max(1, room.tdmTeamSize || 4);
    // Respeita a equipe escolhida na sala; se estiver cheia, equilibra.
    const teamCounts = [0, 0];
    for (const rp of room.players.values()) {
      const wanted = rp.teamId === 0 || rp.teamId === 1 ? rp.teamId : -1;
      const teamId =
        wanted >= 0 && teamCounts[wanted] < teamSize
          ? wanted
          : teamCounts[0] <= teamCounts[1]
            ? 0
            : 1;
      const slot = teamCounts[teamId]++;
      rp.teamId = teamId;
      const spawn = this.tdmSpawn(room, rp.teamId, slot);
      rp.phase = 'GROUND';
      rp.x = spawn.x;
      rp.y = spawn.y;
      rp.z = spawn.z;
      rp.vx = 0;
      rp.vy = 0;
      rp.vz = 0;
      rp.hp = 100;
      rp.armor = 0;
      rp.alive = true;
      rp.isDowned = false;
      rp.weaponDefId = '';
      rp.vehicleId = null;
      rp.vehicleSeat = null;
      rp.kills = 0;
      rp.placement = 1;
      rp.tdmRespawnTimer = 0;
    }

    const bots: ServerBot[] = [];
    // Bots completam só as vagas livres: sem bots a partida é só entre jogadores.
    const totalSlots = teamSize * 2;
    const botTotal = room.fillWithBots ? Math.max(0, totalSlots - room.players.size) : 0;
    for (let i = 0; i < botTotal; i++) {
      const teamId = teamCounts[0] <= teamCounts[1] ? 0 : 1;
      const slot = teamCounts[teamId]++;
      const spawn = this.tdmSpawn(room, teamId, slot);
      bots.push({
        id: `lbot_${i}`,
        name: SERVER_BOT_NAMES[i % SERVER_BOT_NAMES.length],
        x: spawn.x,
        y: spawn.y,
        z: spawn.z,
        yaw: teamId === 0 ? Math.PI / 2 : -Math.PI / 2,
        hp: 100,
        armor: 35,
        state: 'ALIVE',
        weaponId: pickServerBotWeapon(room.difficulty, false).id,
        damageMult: RARITY_DAMAGE_MULT[room.difficulty === 'hard' ? 'epic' : 'rare'],
        skinIdx: i % 6,
        jumpDelay: 0,
        targetX: arena.x + (Math.random() - 0.5) * arena.size * 0.5,
        targetZ: arena.z + (Math.random() - 0.5) * arena.size * 0.5,
        fireCooldown: 1 + Math.random() * 1.5,
        teamId,
        respawnTimer: 0,
      });
    }

    room.match = {
      seed,
      elapsed: 0,
      planeAngle: 0,
      planeRad: 0,
      planeStartX: 0,
      planeStartZ: 0,
      planeEndX: 0,
      planeEndZ: 0,
      planeX: 0,
      planeZ: 0,
      planeProgress: 1,
      planeActive: false,
      zone: {
        phaseIndex: 0,
        state: 'WAITING',
        timer: 999999,
        currentCenterX: arena.x,
        currentCenterZ: arena.z,
        currentRadius: 5000,
        startCenterX: arena.x,
        startCenterZ: arena.z,
        startRadius: 5000,
        nextCenterX: arena.x,
        nextCenterZ: arena.z,
        nextRadius: 5000,
      },
      airdropTimer: 999999,
      airdropsSpawned: 99,
      gasTickAccum: 0,
      botBroadcastTick: 0,
      claimedLootIds: new Set(),
      openedContainerIds: new Set(),
      bots,
      creatures: [],
      creatureBroadcastTick: 0,
      vehicles: new Map(),
      ended: false,
      tdm: true,
      tdmArenaIndex: room.tdmArenaIndex,
      tdmScore: [0, 0],
    };

    const totalPlayers = room.players.size + bots.length;
    this.broadcastToRoom(room, {
      type: 'match:started',
      roomCode: room.code,
      seed,
      mode: room.mode,
      difficulty: room.difficulty,
      fillWithBots: room.fillWithBots,
      friendlyFire: room.friendlyFire,
      tdm: true,
      tdmTeamSize: teamSize,
      tdmArenaId: arena.id,
      tdmArenaName: arena.name,
      tdmArena: { x: arena.x, y: arena.y, z: arena.z, size: arena.size },
      tdmTarget: TDM_TARGET_SCORE,
      tdmScore: [0, 0],
      planeAngle: 0,
      planeRad: 0,
      totalPlayers,
      zone: room.match.zone,
      players: this.serializeRemotePlayers(room),
      bots: this.serializeBots(room, bots, true),
      creatures: [],
    });
    this.broadcastRoomsList();
  }

  /** Respawn e placar do TDM, rodando a cada tick da partida. */
  private tickTdm(room: ServerRoom, dt: number): void {
    const m = room.match;
    if (!m || !m.tdm || m.ended) return;
    for (const rp of room.players.values()) {
      if (rp.alive) continue;
      const timer = (rp.tdmRespawnTimer ?? TDM_RESPAWN_SECONDS) - dt;
      rp.tdmRespawnTimer = timer;
      if (timer > 0) continue;
      const spawn = this.tdmSpawn(room, rp.teamId, Math.floor(Math.random() * 4));
      rp.x = spawn.x;
      rp.y = spawn.y;
      rp.z = spawn.z;
      rp.vx = 0;
      rp.vy = 0;
      rp.vz = 0;
      rp.hp = 100;
      rp.armor = 0;
      rp.phase = 'GROUND';
      rp.alive = true;
      rp.isDowned = false;
      rp.finishLockUntil = 0;
      rp.tdmRespawnTimer = 0;
      sendJson(rp.ws, {
        type: 'player:respawn',
        x: spawn.x,
        y: spawn.y,
        z: spawn.z,
        hp: 100,
        armor: 0,
      });
    }
    for (const b of m.bots) {
      if (b.state !== 'DEAD') continue;
      const timer = (b.respawnTimer ?? TDM_RESPAWN_SECONDS) - dt;
      b.respawnTimer = timer;
      if (timer > 0) continue;
      const spawn = this.tdmSpawn(room, b.teamId ?? 0, Math.floor(Math.random() * 4));
      b.x = spawn.x;
      b.y = spawn.y;
      b.z = spawn.z;
      b.vy = undefined;
      b.knockedBy = undefined;
      b.hp = 100;
      b.armor = 35;
      b.state = 'ALIVE';
      b.weaponId = b.weaponId || SERVER_WEAPONS[Math.floor(Math.random() * SERVER_WEAPONS.length)];
      b.ammoInMag = (WEAPONS[b.weaponId] || WEAPONS.m4a1_carbine).magSize;
      b.reloadTimer = 0;
      b.healTimer = 0;
      b.healCooldown = 0;
      b.healCharges = 2;
      b.alertTimer = 0;
      b.lastSeenTimer = 0;
      b.hitTimer = 0;
      b.avoidTimer = 0;
      b.avoidDir = 0;
      b.reviveTargetId = null;
      b.reviveTimer = 0;
      const spawnArena = SERVER_TDM_ARENAS[(room.tdmArenaIndex ?? 0) % SERVER_TDM_ARENAS.length];
      b.targetX = spawnArena.x + (Math.random() - 0.5) * 24;
      b.targetZ = spawnArena.z + (Math.random() - 0.5) * 24;
      b.respawnTimer = 0;
      b.fireCooldown = 1 + Math.random();
    }
  }

  private tickMatches(dt: number): void {
    for (const room of this.rooms.values()) {
      if (room.status !== 'IN_MATCH' || !room.match || room.match.ended) continue;
      const m = room.match;
      m.elapsed += dt;

      // TDM online: sem avião, sem gás e com respawn de 3 s.
      if (m.tdm) {
        this.tickTdm(room, dt);
      }

      // 1. Avião C-130 (40 segundos cruzando 2.4km)
      if (m.planeActive) {
        m.planeProgress += dt / 40;
        const t = Math.min(1, m.planeProgress);
        m.planeX = m.planeStartX + (m.planeEndX - m.planeStartX) * t;
        m.planeZ = m.planeStartZ + (m.planeEndZ - m.planeStartZ) * t;
        if (m.planeProgress >= 1) {
          m.planeActive = false;
        }
      }

      // 2. Zona de Gás (8 fases)
      const cfg = SERVER_GAS_PHASES[Math.min(m.zone.phaseIndex, SERVER_GAS_PHASES.length - 1)];
      m.zone.timer -= dt;
      if (m.zone.state === 'WAITING') {
        if (m.zone.timer <= 0) {
          m.zone.state = 'SHRINKING';
          m.zone.timer = cfg.shrinkSeconds;
          m.zone.startCenterX = m.zone.currentCenterX;
          m.zone.startCenterZ = m.zone.currentCenterZ;
          m.zone.startRadius = m.zone.currentRadius;
        }
      } else {
        const progress = Math.max(0, Math.min(1, 1 - m.zone.timer / cfg.shrinkSeconds));
        m.zone.currentCenterX = m.zone.startCenterX + (m.zone.nextCenterX - m.zone.startCenterX) * progress;
        m.zone.currentCenterZ = m.zone.startCenterZ + (m.zone.nextCenterZ - m.zone.startCenterZ) * progress;
        m.zone.currentRadius = m.zone.startRadius + (m.zone.nextRadius - m.zone.startRadius) * progress;

        if (m.zone.timer <= 0) {
          m.zone.currentCenterX = m.zone.nextCenterX;
          m.zone.currentCenterZ = m.zone.nextCenterZ;
          m.zone.currentRadius = m.zone.nextRadius;
          if (m.zone.phaseIndex < SERVER_GAS_PHASES.length - 1) {
            m.zone.phaseIndex++;
            const nextCfg = SERVER_GAS_PHASES[m.zone.phaseIndex];
            m.zone.state = 'WAITING';
            m.zone.timer = nextCfg.waitSeconds;
            const ang = Math.random() * Math.PI * 2;
            const maxOff = Math.max(0, m.zone.currentRadius - nextCfg.targetRadius) * 0.65;
            const off = Math.random() * maxOff;
            m.zone.nextCenterX = m.zone.currentCenterX + Math.cos(ang) * off;
            m.zone.nextCenterZ = m.zone.currentCenterZ + Math.sin(ang) * off;
            m.zone.nextRadius = nextCfg.targetRadius;
          } else {
            m.zone.state = 'WAITING';
            m.zone.timer = 999;
          }
        }
      }

      // 3. Airdrops autoritativos
      m.airdropTimer -= dt;
      if (m.airdropTimer <= 0 && m.zone.currentRadius > 90 && m.airdropsSpawned < 5) {
        m.airdropTimer = 95;
        m.airdropsSpawned++;
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * Math.min(780, m.zone.currentRadius * 0.55);
        const ax = round1(m.zone.currentCenterX + Math.cos(a) * r);
        const az = round1(m.zone.currentCenterZ + Math.sin(a) * r);
        const weaponId = AIRDROP_WEAPONS[Math.floor(Math.random() * AIRDROP_WEAPONS.length)];
        this.broadcastToRoom(room, {
          type: 'airdrop:spawn',
          id: `airdrop_srv_${m.airdropsSpawned}`,
          x: ax,
          z: az,
          weaponId,
        });
      }

      // 4. Dano periódico de gás para jogadores humanos
      m.gasTickAccum += dt;
      if (m.gasTickAccum >= 0.5) {
        const gasStep = m.gasTickAccum;
        m.gasTickAccum = 0;
        const dps = cfg.dps;
        for (const rp of room.players.values()) {
          if (!rp.alive || rp.phase !== 'GROUND') continue;
          const dist = Math.hypot(rp.x - m.zone.currentCenterX, rp.z - m.zone.currentCenterZ);
          if (dist > m.zone.currentRadius) {
            this.applyDamageToHuman(room, rp, dps * gasStep, '', 'Zona de Gás', m.zone.currentCenterX, m.zone.currentCenterZ, 'Gás Tóxico', false, true);
          }
        }
      }

      // 5. Atualiza Bots e Animais do Servidor
      this.updateServerBots(room, m, dt);
      this.updateServerCreatures(room, m, dt);
      this.updateServerBossVehicleCollisions(room, m);

      // 6. Envia snapshot leve e preciso (players a 25Hz; veículos apenas ativos/dirty; bots a 12.5Hz)
      m.botBroadcastTick = (m.botBroadcastTick + 1) % 50;
      m.creatureBroadcastTick = (m.creatureBroadcastTick + 1) % 3;
      const includeBots = m.bots.length > 0 && (m.botBroadcastTick % 2 === 0);
      const sendFullBots = m.botBroadcastTick % 16 === 0 || m.planeActive;
      const sendAllVehicles = m.botBroadcastTick === 0;

      const vehiclesArr: Array<{
        id: string;
        x: number;
        y: number;
        z: number;
        rotationY: number;
        speed: number;
        hp: number;
        destroyed: boolean;
        driverId: string | null;
        passengerId: string | null;
        passenger2Id: string | null;
        passenger3Id: string | null;
        type?: string;
      }> = [];
      for (const sv of m.vehicles.values()) {
        if (
          sendAllVehicles ||
          sv.dirty ||
          sv.driverId ||
          sv.passengerId ||
          sv.passenger2Id ||
          sv.passenger3Id ||
          Math.abs(sv.speed) > 0.2
        ) {
          vehiclesArr.push({
            id: sv.id,
            x: round2(sv.x),
            y: round2(sv.y),
            z: round2(sv.z),
            rotationY: Math.round(sv.rotationY * 1000) / 1000,
            speed: round1(sv.speed),
            hp: Math.ceil(sv.hp),
            destroyed: sv.destroyed,
            driverId: sv.driverId,
            passengerId: sv.passengerId,
            passenger2Id: sv.passenger2Id,
            passenger3Id: sv.passenger3Id,
            type: sv.type,
          });
          sv.dirty = false;
        }
      }

      const tickPayload: Record<string, unknown> = {
        type: 'match:tick',
        ts: Date.now(),
        planeActive: m.planeActive,
        planeProgress: Math.round(m.planeProgress * 10000) / 10000,
        zone: {
          phaseIndex: m.zone.phaseIndex,
          state: m.zone.state,
          timer: round1(m.zone.timer),
          currentCenterX: round1(m.zone.currentCenterX),
          currentCenterZ: round1(m.zone.currentCenterZ),
          currentRadius: round1(m.zone.currentRadius),
          nextCenterX: round1(m.zone.nextCenterX),
          nextCenterZ: round1(m.zone.nextCenterZ),
          nextRadius: round1(m.zone.nextRadius),
        },
        players: this.serializeRemotePlayers(room),
        vehicles: vehiclesArr,
        bots: includeBots ? this.serializeBots(room, m.bots, sendFullBots) : undefined,
        botsFull: includeBots ? sendFullBots : undefined,
        creatures: m.creatureBroadcastTick === 0 ? this.serializeCreatures(room, false) : undefined,
        aliveCount: this.countAliveTotal(room),
        tdm: m.tdm
          ? { scores: m.tdmScore ?? [0, 0], target: TDM_TARGET_SCORE }
          : undefined,
      };
      this.broadcastToRoom(room, tickPayload);
    }
  }

  /** Avisa todos os clientes para criarem a caixa de morte do bot no chão. */
  private broadcastBotDeath(room: ServerRoom, bot: ServerBot, killerName: string): void {
    // TDM: sem caixa de morte nem loot ao morrer (respawn imediato).
    if (room.match && room.match.tdm) return;
    const cash = Math.round((200 + Math.random() * 1100) / 50) * 50;
    this.broadcastToRoom(room, {
      type: 'bot:died',
      botId: bot.id,
      name: bot.name,
      x: round1(bot.x),
      y: round1(bot.y),
      z: round1(bot.z),
      weaponId: bot.weaponId || '',
      cash,
      killerName,
    });
  }

  private updateServerBots(room: ServerRoom, m: ServerMatch, dt: number): void {
    // Perfis de dificuldade idênticos ao modo offline (BotSystem).
    const profile =
      room.difficulty === 'easy'
        ? SERVER_BOT_PROFILES.easy
        : room.difficulty === 'hard'
          ? SERVER_BOT_PROFILES.hard
          : SERVER_BOT_PROFILES.normal;
    const cfg = SERVER_GAS_PHASES[Math.min(m.zone.phaseIndex, SERVER_GAS_PHASES.length - 1)];
    if (m.steamClouds && m.steamClouds.length > 0) {
      const nowMs = Date.now();
      m.steamClouds = m.steamClouds.filter((c) => c.until > nowMs);
    }

    const killBotByBot = (victim: ServerBot, killer: ServerBot, isHead: boolean, weaponName: string): void => {
      victim.hp = 0;
      victim.state = 'DEAD';
      victim.respawnTimer = TDM_RESPAWN_SECONDS;
      victim.vy = undefined;
      this.markBotDeath(victim, victim.x - killer.x, victim.z - killer.z, isHead);
      this.broadcastBotDeath(room, victim, killer.name);
      const sameTeam = room.mode !== 'solo' && (victim.teamId ?? 0) === (killer.teamId ?? 0);
      if (room.tdm && !sameTeam) this.registerTdmKill(room, killer.teamId ?? 0);
      this.broadcastToRoom(room, {
        type: 'killfeed:add',
        entry: {
          id: `kf_${Date.now()}_${Math.random()}`,
          killerName: killer.name,
          killerIsPlayer: false,
          victimName: victim.name,
          victimIsPlayer: false,
          weaponName,
          headshot: isHead,
          timestamp: Date.now(),
        },
      });
      this.checkMatchVictory(room);
    };

    // Bots vivos por time (coesão de esquadrão sem varrer todos os 150 bots por bot).
    const squadByTeam = new Map<number, ServerBot[]>();
    if (room.mode !== 'solo') {
      for (let i = 0; i < m.bots.length; i++) {
        const sb = m.bots[i];
        if (sb.state === 'PLANE' || sb.state === 'PARACHUTE') continue;
        const tid = sb.teamId ?? 0;
        let arr = squadByTeam.get(tid);
        if (!arr) {
          arr = [];
          squadByTeam.set(tid, arr);
        }
        arr.push(sb);
      }
    }

    for (let i = 0; i < m.bots.length; i++) {
      const b = m.bots[i];
      if (b.state === 'DEAD') continue;

      if (b.state === 'PLANE') {
        b.x = m.planeX;
        b.z = m.planeZ;
        b.jumpDelay -= dt;
        if (b.jumpDelay <= 0 || !m.planeActive) {
          b.state = 'PARACHUTE';
          b.x += (Math.random() - 0.5) * 14;
          b.z += (Math.random() - 0.5) * 14;
          b.y = 158;
          const distToTarget = Math.hypot(b.targetX - b.x, b.targetZ - b.z);
          if (!isDryServerSpot(b.targetX, b.targetZ)) {
            const dry = pickDryServerSpot(b.x, b.z);
            b.targetX = dry.x;
            b.targetZ = dry.z;
          } else if (distToTarget > 215) {
            const gx = b.x + ((b.targetX - b.x) / distToTarget) * 170;
            const gz = b.z + ((b.targetZ - b.z) / distToTarget) * 170;
            const dry = pickDryServerSpot(gx, gz);
            b.targetX = dry.x;
            b.targetZ = dry.z;
          }
        }
        continue;
      }

      if (b.state === 'PARACHUTE') {
        const curGy = serverGroundHeightAt(b.x, b.z);
        const overWater =
          curGy < SERVER_WATER_LEVEL + 0.45 ||
          Math.abs(b.x) >= SERVER_MAP_HALF - 22 ||
          Math.abs(b.z) >= SERVER_MAP_HALF - 22;

        if (
          !isDryServerSpot(b.targetX, b.targetZ) ||
          (overWater && b.y < SERVER_WATER_LEVEL + 26 && Math.hypot(b.targetX - b.x, b.targetZ - b.z) > 190)
        ) {
          const dry = pickDryServerSpot(b.x, b.z);
          b.targetX = dry.x;
          b.targetZ = dry.z;
        }

        const dx = b.targetX - b.x;
        const dz = b.targetZ - b.z;
        const d = Math.hypot(dx, dz);
        const glideSpeed = overWater && b.y < SERVER_WATER_LEVEL + 28 ? 35 : 26;
        if (d > 1.5) {
          b.x += (dx / d) * glideSpeed * dt;
          b.z += (dz / d) * glideSpeed * dt;
          b.yaw = Math.atan2(dx, dz);
        }
        const fallRate = overWater && b.y < SERVER_WATER_LEVEL + 20 ? 6.5 : 18;
        b.y -= fallRate * dt;

        const postGy = serverGroundHeightAt(b.x, b.z);
        const stillOverWater =
          postGy < SERVER_WATER_LEVEL + 0.45 ||
          Math.abs(b.x) >= SERVER_MAP_HALF - 22 ||
          Math.abs(b.z) >= SERVER_MAP_HALF - 22;
        if (stillOverWater) {
          if (b.y < SERVER_WATER_LEVEL + 4.2) b.y = SERVER_WATER_LEVEL + 4.2;
        } else if (b.y <= postGy + 0.2) {
          b.y = postGy;
          b.state = 'ALIVE';
          if (!b.weaponId) {
            const w = pickServerBotWeapon(room.difficulty, false);
            b.weaponId = w.id;
            b.damageMult = w.mult;
          }
        }
        continue;
      }

      const groundY = serverGroundHeightAt(b.x, b.z);
      // Pisada Sísmica: bot arremessado fica no ar, cai e pode morrer de queda.
      if (b.vy !== undefined) {
        b.vy -= 21 * dt;
        b.y += b.vy * dt;
        if (b.y <= groundY) {
          const impact = -b.vy;
          b.y = groundY;
          b.vy = undefined;
          if (impact > 24 && b.knockedBy) {
            b.hp -= Math.min(80, (impact - 24) * 4);
            if (b.hp <= 0) {
              this.markBotDeath(b, 0, 0, false);
              this.broadcastBotDeath(room, b, b.knockedBy);
              this.checkMatchVictory(room);
              b.knockedBy = undefined;
              continue;
            }
          }
          b.knockedBy = undefined;
        }
        b.vx = 0;
        b.vz = 0;
        continue;
      }

      // Estado extra da IA (mesmos comportamentos do modo offline).
      if (b.ammoInMag === undefined) {
        b.ammoInMag = (WEAPONS[b.weaponId] || WEAPONS.m4a1_carbine).magSize;
      }
      if (b.healCharges === undefined) b.healCharges = 2;
      if (b.hitTimer && b.hitTimer > 0) b.hitTimer = Math.max(0, b.hitTimer - dt);
      if (b.alertTimer && b.alertTimer > 0) b.alertTimer = Math.max(0, b.alertTimer - dt);
      if (b.lastSeenTimer && b.lastSeenTimer > 0) b.lastSeenTimer = Math.max(0, b.lastSeenTimer - dt);
      if (b.healCooldown && b.healCooldown > 0) b.healCooldown = Math.max(0, b.healCooldown - dt);
      if (b.avoidTimer && b.avoidTimer > 0) b.avoidTimer = Math.max(0, b.avoidTimer - dt);
      else b.avoidDir = 0;
      if (b.reloadTimer && b.reloadTimer > 0) {
        b.reloadTimer = Math.max(0, b.reloadTimer - dt);
        if (b.reloadTimer <= 0) {
          b.ammoInMag = (WEAPONS[b.weaponId] || WEAPONS.m4a1_carbine).magSize;
        }
      }

      const inDeepWater = groundY < SERVER_WATER_LEVEL - 0.8;
      // Jato de Vapor: bot dentro da nuvem fica lento e erra mais.
      let steamMul = 1;
      if (m.steamClouds && m.steamClouds.length > 0) {
        for (const c of m.steamClouds) {
          if (Math.hypot(b.x - c.x, b.z - c.z) < c.r) {
            steamMul = 0.58;
            break;
          }
        }
      }
      const baseSpeed = 5.2 * profile.moveSpeedMult;
      const moveSpeed = (inDeepWater ? Math.min(4.4, baseSpeed * 0.78) : baseSpeed) * steamMul;
      const distCenter = Math.hypot(b.x - m.zone.currentCenterX, b.z - m.zone.currentCenterZ);
      const distNextCenter = Math.hypot(b.x - m.zone.nextCenterX, b.z - m.zone.nextCenterZ);

      const wDef = WEAPONS[b.weaponId] || WEAPONS.m4a1_carbine;
      const isSniperBot = wDef.category === 'sniper';
      const sightRange = isSniperBot ? profile.sniperSightRange : profile.sightRange;
      const botTeam = b.teamId ?? 0;
      const bIsAlly =
        room.mode !== 'solo' &&
        Array.from(room.players.values()).some((rp) => rp.teamId === botTeam);
      const sameTeamAsBot = (team: number | undefined | null): boolean =>
        room.mode !== 'solo' && typeof team === 'number' && team === botTeam;

      // Aliado nocauteado no chão: o socorrista do esquadrão vai reanimar (igual ao offline).
      let downedMate: RoomPlayer | null = null;
      if (bIsAlly && !room.tdm) {
        let bestMateDist = 48;
        for (const rp of room.players.values()) {
          if (rp.teamId !== botTeam || !rp.alive || !rp.isDowned) continue;
          if (rp.carriedBy || rp.vehicleId) continue;
          const dd = Math.hypot(rp.x - b.x, rp.z - b.z);
          if (dd < bestMateDist) {
            bestMateDist = dd;
            downedMate = rp;
          }
        }
      }

      // Alvos: humanos, bots inimigos, pets e animais selvagens (mesmas regras do offline).
      type BotTarget =
        | { kind: 'human'; human: RoomPlayer; dist: number; yOff: number }
        | { kind: 'bot'; bot: ServerBot; dist: number; yOff: number }
        | { kind: 'creature'; creature: ServerCreature; dist: number; yOff: number };
      const candidates: BotTarget[] = [];
      for (const rp of room.players.values()) {
        if (!rp.alive || rp.phase !== 'GROUND') continue;
        if (sameTeamAsBot(rp.teamId)) continue;
        const dh = Math.hypot(rp.x - b.x, rp.z - b.z);
        if (dh >= sightRange) continue;
        if (this.serverSegmentBlocked(b.x, b.y + 1.4, b.z, rp.x, rp.y + 1.15, rp.z)) continue;
        candidates.push({ kind: 'human', human: rp, dist: dh, yOff: 1.15 });
      }
      const botEngageRange = room.tdm ? 70 : 66;
      for (const other of m.bots) {
        if (other === b || other.state !== 'ALIVE') continue;
        if (sameTeamAsBot(other.teamId ?? 0)) continue;
        const dOther = Math.hypot(other.x - b.x, other.z - b.z);
        if (dOther >= Math.min(sightRange, botEngageRange)) continue;
        if (this.serverSegmentBlocked(b.x, b.y + 1.4, b.z, other.x, other.y + 1.15, other.z)) continue;
        candidates.push({ kind: 'bot', bot: other, dist: dOther, yOff: 1.15 });
      }
      for (const pc of m.creatures) {
        if (!pc.alive) continue;
        const ownerTeam = pc.petOwnerId ? room.players.get(pc.petOwnerId)?.teamId : undefined;
        if (sameTeamAsBot(ownerTeam)) continue;
        const dp = Math.hypot(pc.x - b.x, pc.z - b.z);
        const maxRange = pc.petOwnerId ? sightRange : profile.creatureRange;
        if (dp >= maxRange) continue;
        const yOff = Math.min(1.4, Math.max(0.5, SERVER_CREATURE_SPECS[pc.species].radius * 1.6));
        if (this.serverSegmentBlocked(b.x, b.y + 1.4, b.z, pc.x, pc.y + yOff, pc.z)) continue;
        candidates.push({ kind: 'creature', creature: pc, dist: dp, yOff });
      }
      // Humanos têm leve prioridade (como o offline, que mira o jogador primeiro).
      const targetScore = (t: BotTarget): number => t.dist * (t.kind === 'human' ? 0.9 : 1);
      const target: BotTarget | null =
        candidates.length > 0 ? candidates.reduce((a, c) => (targetScore(c) < targetScore(a) ? c : a)) : null;

      const targetKey = target
        ? target.kind === 'human'
          ? `h_${target.human.id}`
          : target.kind === 'bot'
            ? `b_${target.bot.id}`
            : `c_${target.creature.id}`
        : '';
      if (targetKey !== (b.targetKey ?? '')) {
        b.targetKey = targetKey;
        b.reactionTimer = targetKey ? profile.reactionDelay : 0;
      } else if ((b.reactionTimer ?? 0) > 0) {
        b.reactionTimer = Math.max(0, (b.reactionTimer ?? 0) - dt);
      }

      const prevBotX = b.x;
      const prevBotZ = b.z;
      const zoneOutside = distCenter > m.zone.currentRadius;
      // Rotação antecipada para sobreviver ao gás (igual ao offline).
      const needRotate =
        zoneOutside ||
        (distNextCenter > m.zone.nextRadius * 0.9 &&
          (m.zone.state === 'SHRINKING' || m.zone.timer <= 42 || m.zone.phaseIndex > 0));

      // Guarda a última posição vista do alvo: se perder a visão, persegue o ponto.
      if (target) {
        b.lastSeenX = target.kind === 'human' ? target.human.x : target.kind === 'bot' ? target.bot.x : target.creature.x;
        b.lastSeenZ = target.kind === 'human' ? target.human.z : target.kind === 'bot' ? target.bot.z : target.creature.z;
        b.lastSeenTimer = 4.5;
      }

      // Cura (bandagens) quando fica sem alvo e com vida baixa, como no offline.
      if (b.healTimer && b.healTimer > 0) {
        if (target || (b.hitTimer ?? 0) > 0 || zoneOutside) {
          b.healTimer = 0;
          b.healCooldown = 4;
        }
      } else if (
        !target &&
        !downedMate &&
        b.hp < 66 &&
        !needRotate &&
        (b.healCharges ?? 0) > 0 &&
        (b.healCooldown ?? 0) <= 0 &&
        (b.alertTimer ?? 0) <= 0 &&
        (b.reloadTimer ?? 0) <= 0
      ) {
        b.healTimer = 3.0;
        b.healCharges = (b.healCharges ?? 1) - 1;
      }
      const healing = Boolean(b.healTimer && b.healTimer > 0);
      if (healing) {
        b.healTimer = (b.healTimer ?? 0) - dt;
        b.hp = Math.min(78, b.hp + 24 * dt);
        if ((b.healTimer ?? 0) <= 0) {
          b.healTimer = 0;
          b.healCooldown = 9;
        }
      }

      // Vetor de movimento desejado (unidade) + velocidade; aplicado depois do desvio de paredes.
      let moveDirX = 0;
      let moveDirZ = 0;
      let moveSpd = 0;
      let faceYaw: number | null = null;
      if (needRotate) {
        if (zoneOutside) {
          b.hp -= cfg.dps * dt;
          if (b.hp <= 0) {
            this.markBotDeath(b, 0, 0, false);
            this.broadcastBotDeath(room, b, 'Zona de Gás');
            this.checkMatchVictory(room);
            continue;
          }
        }
        const dx = m.zone.nextCenterX - b.x;
        const dz = m.zone.nextCenterZ - b.z;
        const d = Math.max(1, Math.hypot(dx, dz));
        moveDirX = dx / d;
        moveDirZ = dz / d;
        moveSpd = inDeepWater ? 4.6 : 7.4 * profile.moveSpeedMult;
        faceYaw = Math.atan2(dx, dz);
        b.targetX = m.zone.nextCenterX;
        b.targetZ = m.zone.nextCenterZ;
      } else if (downedMate) {
        // Socorrista do esquadrão: corre até o aliado nocauteado e reanima em 5 s.
        const ddx = downedMate.x - b.x;
        const ddz = downedMate.z - b.z;
        const dd = Math.hypot(ddx, ddz);
        b.targetX = downedMate.x;
        b.targetZ = downedMate.z;
        if (b.reviveTargetId !== downedMate.id) {
          b.reviveTargetId = downedMate.id;
          b.reviveTimer = 0;
        }
        if (!target) faceYaw = Math.atan2(ddx, ddz);
        if (dd > 2.3) {
          moveDirX = ddx / Math.max(0.001, dd);
          moveDirZ = ddz / Math.max(0.001, dd);
          moveSpd = moveSpeed * 1.12;
          b.reviveTimer = 0;
        } else {
          b.reviveTimer = (b.reviveTimer ?? 0) + dt;
          if (b.reviveTimer >= 5) {
            downedMate.alive = true;
            downedMate.isDowned = false;
            downedMate.carriedBy = null;
            downedMate.vehicleId = null;
            downedMate.vehicleSeat = null;
            downedMate.hp = 75;
            downedMate.armor = Math.max(downedMate.armor, 25);
            downedMate.phase = 'GROUND';
            this.broadcastToRoom(room, {
              type: 'player:revived',
              targetId: downedMate.id,
              reviverName: b.name,
              x: round1(downedMate.x),
              z: round1(downedMate.z),
            });
            b.reviveTargetId = null;
            b.reviveTimer = 0;
          }
        }
      } else if (healing) {
        // Parado enquanto se cura (como o bot offline usando bandagem).
      } else if (target) {
        const tx = target.kind === 'human' ? target.human.x : target.kind === 'bot' ? target.bot.x : target.creature.x;
        const tz = target.kind === 'human' ? target.human.z : target.kind === 'bot' ? target.bot.z : target.creature.z;
        const dxH = tx - b.x;
        const dzH = tz - b.z;
        const dH = Math.max(0.001, target.dist);
        const aimYaw = Math.atan2(dxH, dzH);
        b.yaw = aimYaw;
        faceYaw = aimYaw;
        b.reviveTargetId = null;
        b.reviveTimer = 0;
        b.strafeTimer = (b.strafeTimer ?? 0) - dt;
        if (b.strafeTimer <= 0) {
          // Sob fogo troca de lado mais rápido (reação de esquiva).
          b.strafeTimer = (b.hitTimer ?? 0) > 0 ? 0.55 + Math.random() * 0.7 : 1.1 + Math.random() * 1.7;
          b.strafeDir = Math.random() < 0.5 ? -1 : 1;
        }
        const strafe = b.strafeDir ?? 1;
        const perpX = Math.cos(aimYaw) * strafe;
        const perpZ = -Math.sin(aimYaw) * strafe;
        const cat = wDef.category;
        const idealRange =
          cat === 'sniper' ? 95 : cat === 'shotgun' ? 8 : cat === 'smg' || cat === 'pistol' ? 14 : cat === 'launcher' ? 24 : 20;
        const nx = dxH / dH;
        const nz = dzH / dH;
        const underFire = (b.hitTimer ?? 0) > 0 || (b.alertTimer ?? 0) > 0;
        const reloading = (b.reloadTimer ?? 0) > 0;
        const strafeGain = (underFire ? 0.85 : 0.6) * strafe;
        let vx = 0;
        let vz = 0;
        if (cat === 'sniper' && dH >= 55) {
          // Sniper mantém distância longa e faz micro-strafe para mirar.
          if (dH > 145) {
            vx = nx * 0.4 + perpX * 0.28;
            vz = nz * 0.4 + perpZ * 0.28;
          } else {
            vx = perpX * 0.3;
            vz = perpZ * 0.3;
          }
        } else if (dH > idealRange + 10) {
          vx = nx;
          vz = nz;
          if (dH < idealRange + 28) {
            vx += perpX * 0.35 * strafe;
            vz += perpZ * 0.35 * strafe;
          }
        } else if (dH < Math.max(4, idealRange * 0.45)) {
          // Perto demais (ou sniper encurralado): recua atirando.
          vx = -nx * 0.72 + perpX * (underFire ? 0.8 : 0.6);
          vz = -nz * 0.72 + perpZ * (underFire ? 0.8 : 0.6);
        } else {
          const advance = dH > idealRange + 3 ? 0.4 : reloading ? -0.4 : -0.1;
          const lateral = reloading ? strafeGain * 1.35 : strafeGain;
          vx = nx * advance + perpX * lateral;
          vz = nz * advance + perpZ * lateral;
        }
        const vlen = Math.hypot(vx, vz);
        if (vlen > 0.01) {
          moveDirX = vx / vlen;
          moveDirZ = vz / vlen;
          moveSpd = moveSpeed * Math.min(1, vlen);
        }
        b.targetX = b.x;
        b.targetZ = b.z;
      } else {
        b.reviveTargetId = null;
        b.reviveTimer = 0;
        // Aliado (mesmo time de um humano): acompanha o jogador do esquadrão.
        let followMate: RoomPlayer | null = null;
        if (bIsAlly) {
          let bestMate = 9999;
          for (const rp of room.players.values()) {
            if (!rp.alive || rp.isDowned || rp.phase !== 'GROUND' || rp.teamId !== botTeam) continue;
            const dMate = Math.hypot(rp.x - b.x, rp.z - b.z);
            if (dMate < bestMate) {
              bestMate = dMate;
              followMate = rp;
            }
          }
        }
        const chaseSeen =
          (b.lastSeenTimer ?? 0) > 0 && b.lastSeenX !== undefined && b.lastSeenZ !== undefined;
        const heard = (b.alertTimer ?? 0) > 0 && b.alertX !== undefined && b.alertZ !== undefined;
        if (chaseSeen) {
          // Persegue a última posição vista do inimigo (não desiste no primeiro obstáculo).
          const dx = (b.lastSeenX as number) - b.x;
          const dz = (b.lastSeenZ as number) - b.z;
          const d = Math.hypot(dx, dz);
          if (d < 3.5) {
            b.lastSeenTimer = 0;
          } else {
            moveDirX = dx / d;
            moveDirZ = dz / d;
            moveSpd = moveSpeed * 1.06;
            faceYaw = Math.atan2(dx, dz);
            b.targetX = b.lastSeenX as number;
            b.targetZ = b.lastSeenZ as number;
          }
        } else if (heard) {
          // Ouviu tiro: vira para a origem e investiga.
          const dx = (b.alertX as number) - b.x;
          const dz = (b.alertZ as number) - b.z;
          const d = Math.hypot(dx, dz);
          if (d > 6) {
            moveDirX = dx / d;
            moveDirZ = dz / d;
            moveSpd = moveSpeed * 0.9;
            faceYaw = Math.atan2(dx, dz);
            b.targetX = b.alertX as number;
            b.targetZ = b.alertZ as number;
          } else {
            faceYaw = Math.atan2(dx, dz);
          }
        } else if (followMate && Math.hypot(followMate.x - b.x, followMate.z - b.z) > 6) {
          const fp = followMate.vehicleId ? m.vehicles.get(followMate.vehicleId) ?? followMate : followMate;
          const dxM = fp.x - b.x;
          const dzM = fp.z - b.z;
          const dM = Math.max(1, Math.hypot(dxM, dzM));
          moveDirX = dxM / dM;
          moveDirZ = dzM / dM;
          moveSpd = moveSpeed * 1.02;
          faceYaw = Math.atan2(dxM, dzM);
          b.targetX = fp.x;
          b.targetZ = fp.z;
        } else {
          // Coesão de esquadrão (igual ao offline): não se afasta do time e reforça a luta dos aliados.
          let nearestMate: ServerBot | null = null;
          let nearestMateD = 45;
          if (room.mode !== 'solo') {
            const mates = squadByTeam.get(botTeam);
            if (mates) {
              for (let mi = 0; mi < mates.length; mi++) {
                const other = mates[mi];
                if (other === b || other.state === 'DEAD') continue;
                const dm = Math.hypot(other.x - b.x, other.z - b.z);
                if (dm < nearestMateD) {
                  nearestMateD = dm;
                  nearestMate = other;
                }
              }
            }
          }
          if (nearestMate && (nearestMateD > 30 || Boolean(nearestMate.targetKey))) {
            const dxm = nearestMate.x - b.x;
            const dzm = nearestMate.z - b.z;
            const dm = Math.max(0.001, Math.hypot(dxm, dzm));
            moveDirX = dxm / dm;
            moveDirZ = dzm / dm;
            moveSpd = moveSpeed * (nearestMate.targetKey ? 1.0 : 0.95);
            faceYaw = Math.atan2(dxm, dzm);
            b.targetX = nearestMate.x;
            b.targetZ = nearestMate.z;
          } else {
            // Patrulha suave perto do destino ou centro da próxima zona
            const dx = b.targetX - b.x;
            const dz = b.targetZ - b.z;
            const d = Math.hypot(dx, dz);
            if (d < 8 || Math.hypot(b.targetX - m.zone.nextCenterX, b.targetZ - m.zone.nextCenterZ) > m.zone.nextRadius * 0.85) {
              const ang = Math.random() * Math.PI * 2;
              if (room.tdm) {
                const arena = SERVER_TDM_ARENAS[(room.tdmArenaIndex ?? 0) % SERVER_TDM_ARENAS.length];
                const rad = Math.random() * arena.size * 0.42;
                b.targetX = arena.x + Math.cos(ang) * rad;
                b.targetZ = arena.z + Math.sin(ang) * rad;
              } else {
                const rad = Math.random() * Math.min(340, m.zone.nextRadius * 0.76);
                const dry = pickDryServerSpot(m.zone.nextCenterX + Math.cos(ang) * rad, m.zone.nextCenterZ + Math.sin(ang) * rad);
                b.targetX = dry.x;
                b.targetZ = dry.z;
              }
            } else if (d > 0.01) {
              moveDirX = dx / d;
              moveDirZ = dz / d;
              moveSpd = moveSpeed;
              faceYaw = Math.atan2(dx, dz);
            }
          }
        }
      }

      // Contorno de paredes com histerese + movimento (mesma lógica do offline).
      if (moveSpd > 0 && (moveDirX !== 0 || moveDirZ !== 0)) {
        let nx = moveDirX;
        let nz = moveDirZ;
        const baseYaw = Math.atan2(nx, nz);
        const wallAhead =
          this.serverWallBlockedAt(b.x + nx * 1.6, b.z + nz * 1.6, b.y) ||
          this.serverWallBlockedAt(b.x + nx * 2.6, b.z + nz * 2.6, b.y);
        if (b.avoidTimer && b.avoidTimer > 0) {
          if (!wallAhead) {
            b.avoidTimer = 0;
            b.avoidDir = 0;
          } else {
            const sign = (b.avoidDir ?? 1) >= 0 ? 1 : -1;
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
                  !this.serverWallBlockedAt(b.x + ox * 1.6, b.z + oz * 1.6, b.y) &&
                  !this.serverWallBlockedAt(b.x + ox * 2.6, b.z + oz * 2.6, b.y)
                ) {
                  nx = ox;
                  nz = oz;
                  b.avoidDir = off;
                  b.avoidTimer = Math.max(b.avoidTimer ?? 0, 0.35);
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
              !this.serverWallBlockedAt(b.x + ox * 1.6, b.z + oz * 1.6, b.y) &&
              !this.serverWallBlockedAt(b.x + ox * 2.6, b.z + oz * 2.6, b.y)
            ) {
              nx = ox;
              nz = oz;
              b.avoidDir = off;
              b.avoidTimer = 0.4;
              steered = true;
              break;
            }
          }
          if (!steered) {
            nx = -nx;
            nz = -nz;
            b.avoidTimer = 0.25;
          }
        }
        b.x += nx * moveSpd * dt;
        b.z += nz * moveSpd * dt;
        if (faceYaw === null) faceYaw = Math.atan2(nx, nz);
      }
      if (faceYaw !== null) b.yaw = faceYaw;

      // Colisão real com prédios/casas: bots nunca atravessam paredes no servidor
      const botCol = this.serverResolveCircle(b.x, b.z, 0.46, b.y, 1.8);
      if (botCol.blocked) {
        b.x = botCol.x;
        b.z = botCol.z;
        const side = Math.random() < 0.5 ? 1 : -1;
        b.targetX = Math.max(-1100, Math.min(1100, b.x + Math.sin(b.yaw + side * 1.2) * 26));
        b.targetZ = Math.max(-1100, Math.min(1100, b.z + Math.cos(b.yaw + side * 1.2) * 26));
      }
      b.vx = dt > 0.001 ? (b.x - prevBotX) / dt : 0;
      b.vz = dt > 0.001 ? (b.z - prevBotZ) / dt : 0;
      // TDM: ninguém sai da arena pequena.
      if (room.tdm) {
        const arena = SERVER_TDM_ARENAS[(room.tdmArenaIndex ?? 0) % SERVER_TDM_ARENAS.length];
        const dxA = b.x - arena.x;
        const dzA = b.z - arena.z;
        const dA = Math.hypot(dxA, dzA);
        const maxR = arena.size * 0.44;
        if (dA > maxR && dA > 0.01) {
          b.x = arena.x + (dxA / dA) * maxR;
          b.z = arena.z + (dzA / dA) * maxR;
        }
      }
      const nextGy = serverGroundHeightAt(b.x, b.z);
      b.y = nextGy < SERVER_WATER_LEVEL - 0.8 ? SERVER_WATER_LEVEL - 1.12 : nextGy;

      // Disparo com a mesma cadência, precisão e dano do modo offline.
      b.fireCooldown -= dt;
      if (target && (b.reloadTimer ?? 0) <= 0 && b.fireCooldown <= 0 && (b.reactionTimer ?? 0) <= 0) {
        const cat = wDef.category;
        const isLauncher = cat === 'launcher';
        const dist = target.dist;
        const tX = target.kind === 'human' ? target.human.x : target.kind === 'bot' ? target.bot.x : target.creature.x;
        const tZ = target.kind === 'human' ? target.human.z : target.kind === 'bot' ? target.bot.z : target.creature.z;
        const tY =
          target.kind === 'human'
            ? target.human.y + 1.15
            : target.kind === 'bot'
              ? target.bot.y + 1.15
              : target.creature.y + target.yOff;
        const muzzleY = b.y + 1.4;
        if (this.serverSegmentBlocked(b.x, muzzleY, b.z, tX, tY, tZ)) {
          b.fireCooldown = 0.18 + Math.random() * 0.14;
        } else {
          let cd =
            (60 / Math.max(20, wDef.rpm)) * profile.cooldownMult +
            Math.random() * (profile.cooldownMult > 1.8 ? 0.28 : 0.1);
          if (isLauncher) cd *= 2.0;
          // Rajadas curtas com pausa, como um jogador.
          if (wDef.automatic && cat !== 'melee') {
            b.burstShotsLeft = (b.burstShotsLeft ?? 3) - 1;
            if (b.burstShotsLeft <= 0) {
              b.burstShotsLeft = 2 + Math.floor(Math.random() * 3);
              cd += 0.24 + Math.random() * 0.42;
              if (Math.random() < 0.22) cd += 0.35 + Math.random() * 0.45;
            }
          }
          b.fireCooldown = cd;
          // Munição e recarga (pausa real no combate, como no offline).
          b.ammoInMag = Math.max(0, (b.ammoInMag ?? wDef.magSize) - 1);
          if (b.ammoInMag <= 0) {
            b.ammoInMag = 0;
            b.reloadTimer = Math.max(1.3, wDef.reloadTime || 2.0);
            b.burstShotsLeft = undefined;
          }
          b.yaw = Math.atan2(tX - b.x, tZ - b.z);
          this.broadcastToRoom(room, {
            type: 'player:fired',
            shooterId: b.id,
            origin: { x: b.x, y: muzzleY, z: b.z },
            end: { x: tX, y: tY, z: tZ },
            weaponCategory: isLauncher ? 'launcher' : cat === 'sniper' ? 'sniper' : cat,
            suppressed: false,
          });

          const effRange = isSniperBot ? Math.max(wDef.range * 1.45, 380) : wDef.range * 1.2;
          const sniperBonus = isSniperBot && dist > 55 ? 1.28 : 1.0;
          let hitChance = Math.max(
            isSniperBot ? 0.14 : 0.05,
            Math.min(
              isSniperBot ? Math.min(0.84, profile.maxCap + 0.18) : profile.maxCap,
              (1 - dist / effRange) * (1 - profile.accJitter * (isSniperBot ? 0.95 : 1.45)) * sniperBonus
            )
          );
          if (target.kind === 'creature') hitChance = profile.creatureHitChance;
          if (target.kind === 'human' && target.human.vehicleId) {
            const tv = m.vehicles.get(target.human.vehicleId);
            hitChance *= tv ? (tv.type === 'helicopter' ? 0.14 : 0.32) : 1;
          }
          if (isLauncher) hitChance *= 0.28;
          if (steamMul < 1) hitChance *= 0.35;

          if (Math.random() < hitChance) {
            const isHead = Math.random() < (isSniperBot ? profile.headshotChance * 1.65 : profile.headshotChance);
            const dmgBase = wDef.damage * (b.damageMult ?? 1) * profile.dmgScale;
            if (isLauncher) {
              const expDmg = Math.max(
                8,
                Math.round((wDef.explosionDamage ?? wDef.damage) * (b.damageMult ?? 1) * profile.dmgScale * 0.55)
              );
              this.applyBotLauncherExplosion(
                room,
                b,
                tX,
                tZ,
                wDef.explosionRadius ?? 11,
                expDmg,
                wDef.name
              );
            } else if (target.kind === 'human') {
              const dmg = Math.max(1, Math.round(dmgBase * (isHead ? wDef.headshotMult * 0.72 : 0.78)));
              this.applyDamageToHuman(room, target.human, dmg, b.id, b.name, b.x, b.z, wDef.name, isHead);
            } else if (target.kind === 'bot') {
              if (target.bot.state === 'ALIVE') {
                const vsBotMult = bIsAlly ? 0.82 : 0.55;
                const dmg = Math.max(1, dmgBase * vsBotMult * (isHead ? wDef.headshotMult * 0.72 : 0.78));
                target.bot.hp -= dmg;
                target.bot.hitTimer = 2.2;
                target.bot.alertX = b.x;
                target.bot.alertZ = b.z;
                target.bot.alertTimer = 4;
                if (target.bot.hp <= 0) killBotByBot(target.bot, b, isHead, wDef.name);
              }
            } else {
              const dmg = Math.max(1, dmgBase * (isHead ? wDef.headshotMult * 0.72 : 0.78));
              this.damageServerCreature(room, null, b.name, b.id, target.creature, dmg, wDef.name, isHead);
            }
          }
        }
      }
    }
  }

  /**
   * Dano/morte autoritativa de uma criatura do servidor. Vale para tiros, explosões,
   * ataques de pet e ataques de outros animais. Dropa Carne com Osso (30%, 15 s) de monstros.
   */
  private damageServerCreature(
    room: ServerRoom,
    attacker: RoomPlayer | null,
    attackerName: string,
    attackerId: string,
    creature: ServerCreature,
    dmg: number,
    weaponName: string,
    headshot: boolean
  ): { killed: boolean } {
    if (!creature.alive) return { killed: false };
    creature.hp -= dmg;
    if (creature.hp > 0) return { killed: false };
    creature.hp = 0;
    creature.alive = false;
    const m = room.match;
    const bossKilled = isServerBossSpecies(creature.species);
    // Boss não renasce: só solta loot quando morre, igual ao modo offline.
    creature.respawnTimer = bossKilled ? 999999 : 26 + Math.random() * 14;
    const wasPet = creature.petOwnerId !== null;
    creature.petOwnerId = null;
    creature.petGoalTtl = 0;
    if (wasPet) creature.maxHp = SERVER_CREATURE_SPECS[creature.species].maxHp;
    if (bossKilled) {
      this.broadcastToRoom(room, {
        type: 'boss:died',
        bossId: creature.id,
        species: creature.species,
        x: round1(creature.x),
        y: round1(creature.y),
        z: round1(creature.z),
      });
    }
    const spec = SERVER_CREATURE_SPECS[creature.species];
    this.broadcastToRoom(room, {
      type: 'killfeed:add',
      entry: {
        id: `kf_${Date.now()}_${Math.random()}`,
        killerName: attackerName,
        killerIsPlayer: false,
        killerId: attacker ? attacker.id : attackerId,
        victimName: wasPet ? `${spec.name} (Pet)` : spec.name,
        victimIsPlayer: false,
        weaponName,
        headshot,
        timestamp: Date.now(),
      },
    });
    // Carne com Osso: 30% de chance em monstros. O cliente remove do chão em 15 s.
    const isMonster = creature.species === 'stalker' || creature.species === 'colossus';
    if (isMonster && m && Math.random() < 0.3) {
      const ox = creature.x + (Math.random() - 0.5) * 1.6;
      const oz = creature.z + (Math.random() - 0.5) * 1.6;
      this.broadcastToRoom(room, {
        type: 'meat:drop',
        id: `drop_meat_${creature.id}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`,
        x: round2(ox),
        y: round2(Math.max(SERVER_WATER_LEVEL + 0.06, serverGroundHeightAt(ox, oz) + 0.05)),
        z: round2(oz),
      });
    }
    return { killed: true };
  }

  /** IA do pet no servidor: segue o dono, ataca bots e criaturas e pode ser abatido. */
  private updateServerPet(
    room: ServerRoom,
    m: ServerMatch,
    c: ServerCreature,
    owner: RoomPlayer,
    dt: number
  ): void {
    const spec = SERVER_CREATURE_SPECS[c.species];
    if (c.attackCooldown > 0) c.attackCooldown -= dt;
    const commanded = (c.petGoalTtl ?? 0) > 0;
    if (commanded) {
      c.petGoalTtl = (c.petGoalTtl ?? 0) - dt;
      if ((c.petGoalTtl ?? 0) <= 0) c.petGoalTtl = 0;
    }
    let goalX = owner.x;
    let goalZ = owner.z;
    let stopDist = 3.6;
    let speed = spec.speed * 1.05;
    const stillCommanded = (c.petGoalTtl ?? 0) > 0;
    if (stillCommanded) {
      const dc = Math.hypot((c.petGoalX ?? 0) - c.x, (c.petGoalZ ?? 0) - c.z);
      if (dc <= 2.4) {
        c.petGoalTtl = 0;
      } else {
        goalX = c.petGoalX ?? owner.x;
        goalZ = c.petGoalZ ?? owner.z;
        stopDist = 0.5;
        speed = spec.speed * 1.3;
      }
    }
    // Procura alvo: bot vivo ou criatura selvagem (animais, monstros e bosses).
    const searchX = stillCommanded ? c.x : owner.x;
    const searchZ = stillCommanded ? c.z : owner.z;
    const searchR = stillCommanded ? 14 : 20;
    let bestSq = searchR * searchR;
    let targetBot: ServerBot | null = null;
    let targetCreature: ServerCreature | null = null;
    for (let i = 0; i < m.bots.length; i++) {
      const b = m.bots[i];
      if (b.state !== 'ALIVE') continue;
      // Pet nunca ataca bots do mesmo time do dono, mesmo com fogo amigo ligado.
      if (room.mode !== 'solo' && (b.teamId ?? 0) === owner.teamId) continue;
      const dSq = (b.x - searchX) ** 2 + (b.z - searchZ) ** 2;
      if (dSq < bestSq) {
        bestSq = dSq;
        targetBot = b;
        targetCreature = null;
      }
    }
    for (let i = 0; i < m.creatures.length; i++) {
      const o = m.creatures[i];
      if (o === c || !o.alive || o.petOwnerId !== null) continue;
      const dSq = (o.x - searchX) ** 2 + (o.z - searchZ) ** 2;
      if (dSq < bestSq) {
        bestSq = dSq;
        targetCreature = o;
        targetBot = null;
      }
    }
    if (targetBot) {
      goalX = targetBot.x;
      goalZ = targetBot.z;
      stopDist = Math.max(0.8, spec.attackRange + 0.25);
      speed = spec.speed * 1.2;
    } else if (targetCreature) {
      goalX = targetCreature.x;
      goalZ = targetCreature.z;
      stopDist = Math.max(0.8, spec.attackRange + 0.25);
      speed = spec.speed * 1.2;
    }
    const gdx = goalX - c.x;
    const gdz = goalZ - c.z;
    const gDist = Math.hypot(gdx, gdz);
    if (gDist > 0.05) c.yaw = Math.atan2(gdx, gdz);
    if (gDist > stopDist + 0.05 && gDist > 0.001) {
      const move = Math.min(gDist - stopDist, speed * dt);
      c.x += (gdx / gDist) * move;
      c.z += (gdz / gDist) * move;
    }
    if (c.attackCooldown <= 0) {
      // A kill do pet é creditada ao dono (dano igual ao offline, sem dobrar com a vida).
      const dmg = 45 + spec.maxHp * 0.35;
      if (targetBot) {
        const d = Math.hypot(targetBot.x - c.x, targetBot.z - c.z);
        if (d <= spec.attackRange + 0.6) {
          c.attackCooldown = 0.7;
          targetBot.hp -= dmg;
          const killed = targetBot.hp <= 0;
          if (killed) {
            targetBot.hp = 0;
            targetBot.state = 'DEAD';
            targetBot.respawnTimer = TDM_RESPAWN_SECONDS;
            this.markBotDeath(targetBot, targetBot.x - c.x, targetBot.z - c.z, false);
            this.broadcastBotDeath(room, targetBot, `${owner.name} (Pet)`);
            owner.kills++;
            if (room.tdm) {
              this.registerTdmKill(room, owner.teamId);
            } else {
              this.broadcastToRoom(room, {
                type: 'killfeed:add',
                entry: {
                  id: `kf_${Date.now()}_${Math.random()}`,
                  killerName: `${owner.name} (Pet)`,
                  killerIsPlayer: false,
                  killerId: owner.id,
                  victimName: targetBot.name,
                  victimIsPlayer: false,
                  weaponName: `${spec.name} (Pet)`,
                  headshot: false,
                  timestamp: Date.now(),
                },
              });
              this.checkMatchVictory(room);
            }
            c.petGoalTtl = 0;
          }
          sendJson(owner.ws, {
            type: 'hit:confirmed',
            targetId: targetBot.id,
            damage: dmg,
            headshot: false,
            killed,
          });
        }
      } else if (targetCreature) {
        const d = Math.hypot(targetCreature.x - c.x, targetCreature.z - c.z);
        if (d <= spec.attackRange + 0.6) {
          c.attackCooldown = 0.7;
          const res = this.damageServerCreature(
            room,
            owner,
            `${owner.name} (Pet)`,
            owner.id,
            targetCreature,
            dmg,
            `${spec.name} (Pet)`,
            false
          );
          if (res.killed) c.petGoalTtl = 0;
          sendJson(owner.ws, {
            type: 'hit:confirmed',
            targetId: targetCreature.id,
            damage: dmg,
            headshot: false,
            killed: res.killed,
          });
        }
      }
    }
  }

  /** Simulação autoritativa de animais e monstros: todos os jogadores veem as mesmas criaturas e elas ferem humanos. */
  private updateServerCreatures(room: ServerRoom, m: ServerMatch, dt: number): void {
    const humans: RoomPlayer[] = [];
    for (const rp of room.players.values()) {
      // Quem está em veículo fica protegido de mordidas/golpes
      if (rp.alive && rp.phase === 'GROUND' && !rp.vehicleId) humans.push(rp);
    }
    const lim = SERVER_MAP_HALF - 20;

    for (let i = 0; i < m.creatures.length; i++) {
      const c = m.creatures[i];
      const spec = SERVER_CREATURE_SPECS[c.species];

      if (!c.alive) {
        c.respawnTimer -= dt;
        if (c.respawnTimer <= 0 && m.zone.currentRadius > 80) {
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.random() * Math.min(320, m.zone.currentRadius * 0.7);
          const spot = pickDryServerSpot(
            m.zone.currentCenterX + Math.cos(ang) * rad,
            m.zone.currentCenterZ + Math.sin(ang) * rad
          );
          c.x = spot.x;
          c.z = spot.z;
          c.y = serverGroundHeightAt(spot.x, spot.z);
          c.yaw = Math.random() * Math.PI * 2;
          c.hp = c.maxHp;
          c.alive = true;
          c.attackCooldown = 1 + Math.random();
        }
        continue;
      }

      if (c.attackCooldown > 0) c.attackCooldown -= dt;

      // Pet do jogador: o servidor controla o animal (segue o dono e ataca).
      if (c.petOwnerId !== null) {
        const owner = room.players.get(c.petOwnerId);
        if (!owner || !owner.alive || owner.phase !== 'GROUND') {
          c.petOwnerId = null;
          c.petGoalTtl = 0;
          c.maxHp = SERVER_CREATURE_SPECS[c.species].maxHp;
          c.hp = Math.min(c.hp, c.maxHp);
        } else {
          this.updateServerPet(room, m, c, owner, dt);
          c.x = Math.max(-lim, Math.min(lim, c.x));
          c.z = Math.max(-lim, Math.min(lim, c.z));
          const pres = this.serverResolveCircle(c.x, c.z, spec.radius, c.y, 1.9);
          c.x = pres.x;
          c.z = pres.z;
          c.y = serverGroundHeightAt(c.x, c.z);
          if (c.y < SERVER_WATER_LEVEL - 0.2) c.y = SERVER_WATER_LEVEL - 0.05;
          continue;
        }
      }

      // Animal atraído pela Carne com Osso: só os que estão a até 10 m de quem segura.
      if (!isServerBossSpecies(c.species) && c.species !== 'stalker' && c.species !== 'colossus') {
        let meatHuman: RoomPlayer | null = null;
        let meatDist = Math.min(spec.aggroRange, 10);
        for (let h = 0; h < humans.length; h++) {
          const rp = humans[h];
          if (!rp.holdingMeat) continue;
          const d = Math.hypot(rp.x - c.x, rp.z - c.z);
          if (d < meatDist) {
            meatDist = d;
            meatHuman = rp;
          }
        }
        if (meatHuman) {
          const mdx = meatHuman.x - c.x;
          const mdz = meatHuman.z - c.z;
          const md = Math.max(0.001, Math.hypot(mdx, mdz));
          c.yaw = Math.atan2(mdx, mdz);
          if (md > 2.6) {
            const step = Math.min(spec.speed * 0.72 * dt, md - 2.4);
            c.x += (mdx / md) * step;
            c.z += (mdz / md) * step;
          }
          c.x = Math.max(-lim, Math.min(lim, c.x));
          c.z = Math.max(-lim, Math.min(lim, c.z));
          const mres = this.serverResolveCircle(c.x, c.z, spec.radius, c.y, 1.9);
          c.x = mres.x;
          c.z = mres.z;
          c.y = serverGroundHeightAt(c.x, c.z);
          if (c.y < SERVER_WATER_LEVEL - 0.2) c.y = SERVER_WATER_LEVEL - 0.05;
          continue;
        }
      }

      let target: RoomPlayer | null = null;
      let bestDist = spec.aggroRange;
      for (let h = 0; h < humans.length; h++) {
        const rp = humans[h];
        const d = Math.hypot(rp.x - c.x, rp.z - c.z);
        if (d >= bestDist) continue;
        if (this.serverSegmentBlocked(c.x, c.y + 1.2, c.z, rp.x, rp.y + 1.2, rp.z)) continue;
      // Boss não persegue quem está em telhado/casa.
      if (isServerBossSpecies(c.species) && Math.abs(rp.y - c.y) > 2.5) continue;
        bestDist = d;
        target = rp;
      }

      // Pet de jogador também é alvo para animais, monstros e bosses.
      let petTarget: ServerCreature | null = null;
      if (!target) {
        let bestPetDist = spec.aggroRange;
        for (let oi = 0; oi < m.creatures.length; oi++) {
          const o = m.creatures[oi];
          if (o === c || !o.alive || o.petOwnerId === null) continue;
          const d = Math.hypot(o.x - c.x, o.z - c.z);
          if (d >= bestPetDist) continue;
          if (isServerBossSpecies(c.species) && Math.abs(o.y - c.y) > 2.5) continue;
          if (this.serverSegmentBlocked(c.x, c.y + 1.2, c.z, o.x, o.y + 1.2, o.z)) continue;
          bestPetDist = d;
          petTarget = o;
        }
      }

      if (target) {
        const dx = target.x - c.x;
        const dz = target.z - c.z;
        const d = Math.max(0.001, Math.hypot(dx, dz));
        c.yaw = Math.atan2(dx, dz);
        if (d > spec.attackRange * 0.78) {
          const step = spec.speed * dt;
          let nx = dx / d;
          let nz = dz / d;
          if (this.serverSegmentBlocked(c.x, c.y + 1.0, c.z, c.x + nx * 2.4, c.y + 1.0, c.z + nz * 2.4)) {
            const base = Math.atan2(nx, nz);
            const offsets = [0.7, -0.7, 1.4, -1.4, 2.1, -2.1];
            for (let o = 0; o < offsets.length; o++) {
              const ta = base + offsets[o];
              const tx = Math.sin(ta);
              const tz = Math.cos(ta);
              if (!this.serverSegmentBlocked(c.x, c.y + 1.0, c.z, c.x + tx * 2.4, c.y + 1.0, c.z + tz * 2.4)) {
                nx = tx;
                nz = tz;
                break;
              }
            }
          }
          c.x += nx * step;
          c.z += nz * step;
        }
        if (isServerBossSpecies(c.species) && d > 6 && d < 45 && c.attackCooldown <= 0) {
          c.attackCooldown = 2.5;
          // Pedra não atravessa parede: jogador dentro de casa fica protegido.
          if (!this.serverSegmentBlocked(c.x, c.y + 1.2, c.z, target.x, target.y + 1.2, target.z)) {
            this.applyDamageToHuman(room, target, 25, c.id, spec.name, c.x, c.z, 'Pedra', false);
          }
        } else if (d <= spec.attackRange && c.attackCooldown <= 0) {
          c.attackCooldown = spec.attackCooldown;
          if (!this.serverSegmentBlocked(c.x, c.y + 1.2, c.z, target.x, target.y + 1.2, target.z)) {
            this.applyDamageToHuman(room, target, c.homeForest ? Math.round(spec.damage * 0.85) : spec.damage, c.id, spec.name, c.x, c.z, spec.name, false);
          }
        }
      } else if (petTarget) {
        // Persegue e morde o pet do jogador.
        const pdx = petTarget.x - c.x;
        const pdz = petTarget.z - c.z;
        const pd = Math.max(0.001, Math.hypot(pdx, pdz));
        c.yaw = Math.atan2(pdx, pdz);
        if (pd > spec.attackRange * 0.78) {
          const step = spec.speed * dt;
          c.x += (pdx / pd) * step;
          c.z += (pdz / pd) * step;
        }
        if (pd <= spec.attackRange && c.attackCooldown <= 0) {
          c.attackCooldown = spec.attackCooldown;
          const dmg = c.homeForest ? Math.round(spec.damage * 0.85) : spec.damage;
          this.damageServerCreature(room, null, spec.name, c.id, petTarget, dmg, spec.name, false);
        }
        c.x = Math.max(-lim, Math.min(lim, c.x));
        c.z = Math.max(-lim, Math.min(lim, c.z));
        const ptRes = this.serverResolveCircle(c.x, c.z, spec.radius, c.y, 1.9);
        c.x = ptRes.x;
        c.z = ptRes.z;
        c.y = serverGroundHeightAt(c.x, c.z);
        if (c.y < SERVER_WATER_LEVEL - 0.2) c.y = SERVER_WATER_LEVEL - 0.05;
        continue;
      } else {
        c.wanderTimer -= dt;
        if (c.wanderTimer <= 0) {
          c.wanderTimer = 2.5 + Math.random() * 4.5;
          if (c.homeForest) {
            const dxF = -620 - c.x;
            const dzF = 420 - c.z;
            if (dxF * dxF + dzF * dzF > 215 * 215) {
              c.wanderAngle = Math.atan2(dxF, dzF) + (Math.random() - 0.5) * 0.7;
            } else {
              c.wanderAngle += (Math.random() - 0.5) * 2.2;
            }
          } else {
            c.wanderAngle += (Math.random() - 0.5) * 2.2;
          }
        }
        const patrol = spec.speed * 0.42;
        const nx = Math.sin(c.wanderAngle);
        const nz = Math.cos(c.wanderAngle);
        if (this.serverSegmentBlocked(c.x, c.y + 1.0, c.z, c.x + nx * 2.2, c.y + 1.0, c.z + nz * 2.2)) {
          c.wanderAngle += Math.PI * (0.6 + Math.random() * 0.5);
        } else {
          c.x += nx * patrol * dt;
          c.z += nz * patrol * dt;
          c.yaw = c.wanderAngle;
        }
      }

      c.x = Math.max(-lim, Math.min(lim, c.x));
      c.z = Math.max(-lim, Math.min(lim, c.z));
      const resolved = this.serverResolveCircle(c.x, c.z, spec.radius, c.y, 1.9);
      c.x = resolved.x;
      c.z = resolved.z;
      c.y = serverGroundHeightAt(c.x, c.z);
      if (c.y < SERVER_WATER_LEVEL - 0.2) c.y = SERVER_WATER_LEVEL - 0.05;
    }
  }

  /** Veículo que tenta atropelar um boss explode e mata os ocupantes (igual ao modo normal). */
  private updateServerBossVehicleCollisions(room: ServerRoom, m: ServerMatch): void {
    for (let i = 0; i < m.creatures.length; i++) {
      const c = m.creatures[i];
      if (!c.alive || !isServerBossSpecies(c.species)) continue;
      for (const sv of m.vehicles.values()) {
        if (sv.destroyed) continue;
        const dx = sv.x - c.x;
        const dz = sv.z - c.z;
        if (dx * dx + dz * dz >= 4.5 * 4.5) continue;
        const occupants: RoomPlayer[] = [];
        for (const rp of room.players.values()) {
          if (rp.alive && rp.vehicleId === sv.id) occupants.push(rp);
        }
        sv.hp = 0;
        sv.destroyed = true;
        sv.speed = 0;
        sv.dirty = true;
        sv.driverId = null;
        sv.passengerId = null;
        sv.passenger2Id = null;
        sv.passenger3Id = null;
        const spec = SERVER_CREATURE_SPECS[c.species];
        for (let o = 0; o < occupants.length; o++) {
          const rp = occupants[o];
          rp.vehicleId = null;
          rp.vehicleSeat = null;
          this.applyDamageToHuman(room, rp, 9999, c.id, spec.name, c.x, c.z, 'Explosão', false, false, true);
        }
      }
    }
  }

  private serializeCreatures(room: ServerRoom, fullSnapshot: boolean) {
    const arr: Array<{
      id: string;
      species: ServerCreatureSpecies;
      x: number;
      y: number;
      z: number;
      yaw: number;
      hp: number;
      alive: boolean;
      petOwnerId: string | null;
    }> = [];
    if (!room.match) return arr;
    const humans: RoomPlayer[] = [];
    if (!fullSnapshot) {
      for (const rp of room.players.values()) {
        if (rp.alive) humans.push(rp);
      }
    }
    for (let i = 0; i < room.match.creatures.length; i++) {
      const c = room.match.creatures[i];
      // Criaturas mortas só vão para a rede por alguns segundos (tempo da animação de queda)
      let include = fullSnapshot || (!c.alive && c.respawnTimer > 22);
      if (!include && humans.length > 0) {
        for (let h = 0; h < humans.length; h++) {
          const dx = c.x - humans[h].x;
          const dz = c.z - humans[h].z;
          if (dx * dx + dz * dz <= 210 * 210) {
            include = true;
            break;
          }
        }
      } else if (!include) {
        include = true;
      }
      if (!include) continue;
      arr.push({
        id: c.id,
        species: c.species,
        x: round1(c.x),
        y: round1(c.y),
        z: round1(c.z),
        yaw: Math.round(c.yaw * 100) / 100,
        hp: Math.ceil(c.hp),
        alive: c.alive,
        petOwnerId: c.petOwnerId,
      });
    }
    return arr;
  }

  /** Explosão de bots com lançadores: dano em área em humanos e bots próximos. */
  private applyBotLauncherExplosion(
    room: ServerRoom,
    attackerBot: ServerBot,
    x: number,
    z: number,
    radius: number,
    maxDmg: number,
    weaponName: string
  ): void {
    const m = room.match;
    if (!m) return;
    const attackerTeam = attackerBot.teamId ?? 0;
    for (const victim of room.players.values()) {
      if (!victim.alive) continue;
      if (!room.friendlyFire && victim.teamId === attackerTeam) continue;
      const d = Math.hypot(victim.x - x, victim.z - z);
      if (d >= radius) continue;
      const dmg = Math.max(1, Math.round(maxDmg * Math.pow(1 - d / radius, 1.35)));
      this.applyDamageToHuman(
        room,
        victim,
        dmg,
        attackerBot.id,
        attackerBot.name,
        attackerBot.x,
        attackerBot.z,
        weaponName,
        false
      );
    }
    for (const other of m.bots) {
      if (other === attackerBot || other.state !== 'ALIVE') continue;
      if (!room.friendlyFire && (other.teamId ?? 0) === attackerTeam) continue;
      const d = Math.hypot(other.x - x, other.z - z);
      if (d >= radius) continue;
      const dmg = Math.max(1, maxDmg * Math.pow(1 - d / radius, 1.35));
      other.hp -= dmg;
      other.hitTimer = 2.5;
      other.alertX = attackerBot.x;
      other.alertZ = attackerBot.z;
      other.alertTimer = 4;
      if (other.hp > 0) continue;
      other.hp = 0;
      other.state = 'DEAD';
      other.respawnTimer = TDM_RESPAWN_SECONDS;
      this.markBotDeath(other, other.x - x, other.z - z, false);
      this.broadcastBotDeath(room, other, attackerBot.name);
      const enemyTeam = (other.teamId ?? 0) !== attackerTeam;
      if (room.tdm && enemyTeam) this.registerTdmKill(room, attackerTeam);
      this.broadcastToRoom(room, {
        type: 'killfeed:add',
        entry: {
          id: `kf_${Date.now()}_${Math.random()}`,
          killerName: attackerBot.name,
          killerIsPlayer: false,
          victimName: other.name,
          victimIsPlayer: false,
          weaponName,
          headshot: false,
          timestamp: Date.now(),
        },
      });
      this.checkMatchVictory(room);
    }
  }

  private applyDamageToHuman(
    room: ServerRoom,
    victim: RoomPlayer,
    rawDamage: number,
    attackerId: string,
    attackerName: string,
    attackerX: number,
    attackerZ: number,
    weaponName: string,
    headshot: boolean,
    isGas = false,
    execution = false
  ): boolean {
    if (!victim.alive) return false;

    if (victim.steelUntilMs && Date.now() < victim.steelUntilMs) {
      rawDamage *= (1 - 0.7);
    }
    let rem = rawDamage;
    if (!isGas && victim.armor > 0) {
      const abs = Math.min(victim.armor, rem * 0.72);
      victim.armor -= abs;
      rem -= abs;
    }
    victim.hp = Math.max(0, victim.hp - rem);
    let killed = victim.hp <= 0;

    if (killed && !execution && room.mode !== 'solo' && !victim.isDowned && !room.tdm) {
      let hasActivePartner = false;
      for (const other of room.players.values()) {
        if (other.id !== victim.id && other.teamId === victim.teamId && other.alive && !other.isDowned) {
          hasActivePartner = true;
          break;
        }
      }
      if (hasActivePartner) {
        victim.isDowned = true;
        victim.hp = 75;
        victim.alive = true;
        victim.carriedBy = null;
        killed = false;
        if (victim.vehicleId && room.match) {
          const sv = room.match.vehicles.get(victim.vehicleId);
          if (sv) {
            if (sv.driverId === victim.id) sv.driverId = null;
            if (sv.passengerId === victim.id) sv.passengerId = null;
            if (sv.passenger2Id === victim.id) sv.passenger2Id = null;
            if (sv.passenger3Id === victim.id) sv.passenger3Id = null;
          }
          victim.vehicleId = null;
          victim.vehicleSeat = null;
        }
      }
    }

    if (killed) {
      const aliveBefore = this.countAliveTotal(room);
      victim.alive = false;
      victim.isDowned = false;
      victim.hp = 0;
      victim.carriedBy = null;
      victim.placement = Math.max(1, aliveBefore);
      // Libera aliados que estavam no ombro deste jogador.
      for (const other of room.players.values()) {
        if (other.carriedBy === victim.id) other.carriedBy = null;
      }

      if (room.tdm) {
        const attackerRp = room.players.get(attackerId);
        const attackerBot = room.match?.bots.find((b) => b.id === attackerId);
        const scorerTeam = attackerRp ? attackerRp.teamId : attackerBot?.teamId;
        if (scorerTeam !== undefined && scorerTeam !== victim.teamId) {
          this.registerTdmKill(room, scorerTeam);
        }
        victim.tdmRespawnTimer = TDM_RESPAWN_SECONDS;
      }

      if (victim.vehicleId && room.match) {
        const sv = room.match.vehicles.get(victim.vehicleId);
        if (sv) {
          if (sv.driverId === victim.id) sv.driverId = null;
          if (sv.passengerId === victim.id) sv.passengerId = null;
          if (sv.passenger2Id === victim.id) sv.passenger2Id = null;
          if (sv.passenger3Id === victim.id) sv.passenger3Id = null;
        }
        victim.vehicleId = null;
        victim.vehicleSeat = null;
      }

      this.broadcastToRoom(room, {
        type: 'killfeed:add',
        entry: {
          id: `kf_${Date.now()}_${Math.random()}`,
          killerName: attackerName,
          killerIsPlayer: true,
          killerId: attackerId,
          victimName: victim.name,
          victimIsPlayer: true,
          victimId: victim.id,
          weaponName,
          headshot,
          timestamp: Date.now(),
        },
      });
    }

    sendJson(victim.ws, {
      type: 'player:damaged',
      damage: rawDamage,
      attackerId,
      attackerName,
      attackerX,
      attackerZ,
      weaponName,
      isGas,
      hp: Math.ceil(victim.hp),
      armor: Math.ceil(victim.armor),
      alive: victim.alive,
      isDowned: victim.isDowned,
      placement: victim.placement,
    });

    if (killed && !room.tdm) {
      this.checkMatchVictory(room);
    }

    return killed;
  }

  private countAliveTotal(room: ServerRoom): number {
    let count = 0;
    for (const rp of room.players.values()) {
      if (rp.alive) count++;
    }
    if (room.match) {
      for (let i = 0; i < room.match.bots.length; i++) {
        if (room.match.bots[i].state !== 'DEAD') count++;
      }
    }
    return count;
  }

  private checkMatchVictory(room: ServerRoom): void {
    // No TDM a vitória é por placar, não por último sobrevivente.
    if (room.tdm) return;
    if (!room.match || room.match.ended) return;

    const aliveHumans: RoomPlayer[] = [];
    for (const rp of room.players.values()) {
      if (rp.alive) aliveHumans.push(rp);
    }
    let aliveBots = 0;
    for (let i = 0; i < room.match.bots.length; i++) {
      if (room.match.bots[i].state !== 'DEAD') aliveBots++;
    }

    const aliveTeams = new Set(aliveHumans.map((h) => h.teamId));
    // Bots aliados (mesmo time de um humano vivo) não impedem a vitória do esquadrão.
    let hostileBotsAlive = 0;
    for (let i = 0; i < room.match.bots.length; i++) {
      const b = room.match.bots[i];
      if (b.state === 'DEAD') continue;
      if (room.mode !== 'solo' && typeof b.teamId === 'number' && aliveTeams.has(b.teamId)) continue;
      hostileBotsAlive++;
    }
    const humanVictory = hostileBotsAlive === 0 && aliveHumans.length > 0 && (aliveHumans.length === 1 || (room.mode !== 'solo' && aliveTeams.size === 1));
    // Morrer não encerra mais a partida para quem caiu: ele vira espectador.
    // Só encerra quando não resta NINGUÉM vivo (humanos e bots).
    // Um jogador nocauteado não conta como "vivo funcional": se só restarem
    // nocauteados (sem ninguém de pé), a partida acaba.
    const functionalHumans = aliveHumans.filter((h) => !h.isDowned);
    const nobodyLeft = aliveBots === 0 && functionalHumans.length === 0;

    if (humanVictory || nobodyLeft) {
      room.match.ended = true;
      room.status = 'LOBBY';

      const winnerNames = aliveHumans.map((h) => h.name);
      this.broadcastToRoom(room, {
        type: 'match:ended',
        winnerNames,
        winnerIds: aliveHumans.map((h) => h.id),
      });

      if (room.match?.nukeTimers) {
        room.match.nukeTimers.forEach((t) => clearTimeout(t));
        room.match.nukeTimers = [];
      }
      for (const rp of room.players.values()) {
        rp.ready = rp.isHost;
      }
      this.broadcastRoomState(room);
      this.broadcastRoomsList();
    }
  }

  private serializeRemotePlayers(room: ServerRoom) {
    const arr = [];
    const now = Date.now();
    for (const rp of room.players.values()) {
      arr.push({
        id: rp.id,
        name: rp.name,
        skinId: rp.skinId,
        camoId: rp.camoId,
        customSkin: rp.customSkin,
        customCamo: rp.customCamo,
        teamId: rp.teamId,
        platform: rp.platform,
        phase: rp.phase,
        x: round2(rp.x),
        y: round2(rp.y),
        z: round2(rp.z),
        vx: round1(rp.vx || 0),
        vy: round1(rp.vy || 0),
        vz: round1(rp.vz || 0),
        ts: now,
        yaw: Math.round(rp.yaw * 1000) / 1000,
        pitch: Math.round(rp.pitch * 100) / 100,
        lean: Math.round(rp.lean * 100) / 100,
        stance: rp.stance,
        isSprinting: rp.isSprinting,
        isSliding: rp.isSliding,
        isAds: rp.isAds,
        isDowned: rp.isDowned,
        alive: rp.alive,
        hp: Math.ceil(rp.hp),
        armor: Math.ceil(rp.armor),
        weaponDefId: rp.weaponDefId,
        vehicleId: rp.vehicleId,
        vehicleSeat: rp.vehicleSeat,
        kills: rp.kills,
      });
    }
    return arr;
  }

  private serializeBots(room: ServerRoom, bots: ServerBot[], fullSnapshot = true) {
    const arr = [];
    const humans: Array<{ x: number; z: number }> = [];
    if (!fullSnapshot) {
      for (const rp of room.players.values()) {
        if (rp.alive) humans.push({ x: rp.x, z: rp.z });
      }
    }
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      // Mortos recentes vão no snapshot por 1,5 s para o cliente iniciar o ragdoll.
      const deadAge = b.state === 'DEAD' && b.deathAt !== undefined ? Date.now() - b.deathAt : 99999;
      if (b.state === 'DEAD' && deadAge > 1500) continue;
      if (!fullSnapshot && humans.length > 0) {
        let nearAny = false;
        for (let h = 0; h < humans.length; h++) {
          const dx = b.x - humans[h].x;
          const dz = b.z - humans[h].z;
          if (dx * dx + dz * dz <= 360 * 360) {
            nearAny = true;
            break;
          }
        }
        if (!nearAny) continue;
      }
      arr.push({
        id: b.id,
        name: b.name,
        x: round2(b.x),
        y: round1(b.y),
        z: round2(b.z),
        vx: round1(b.vx || 0),
        vz: round1(b.vz || 0),
        yaw: Math.round(b.yaw * 100) / 100,
        hp: Math.ceil(b.hp),
        state: b.state,
        weaponId: b.weaponId,
        skinIdx: b.skinIdx,
        teamId: b.teamId,
        ...(b.state === 'DEAD'
          ? {
              dvx: round2(b.deathVx ?? 0),
              dvz: round2(b.deathVz ?? 0),
              dh: Boolean(b.deathHeadshot),
            }
          : {}),
      });
    }
    return arr;
  }

  private buildRoomStatePayload(room: ServerRoom): Record<string, unknown> {
    const players = [];
    for (const rp of room.players.values()) {
      players.push({
        id: rp.id,
        name: rp.name,
        skinId: rp.skinId,
        ready: rp.ready,
        isHost: rp.isHost,
        pingMs: rp.pingMs,
        teamId: rp.teamId,
        platform: rp.platform,
      });
    }
    const host = room.players.get(room.hostId);
    return {
      code: room.code,
      name: room.name,
      hostId: room.hostId,
      hostName: host ? host.name : 'Host',
      mode: room.mode,
      difficulty: room.difficulty,
      fillWithBots: room.fillWithBots,
      friendlyFire: room.friendlyFire,
      tdm: room.tdm,
      playerCount: room.players.size,
      maxPlayers: room.maxPlayers,
      teamSize: room.tdm
        ? Math.max(1, room.tdmTeamSize || 4)
        : room.mode === 'squad'
          ? 4
          : room.mode === 'duos'
            ? 2
            : 1,
      status: room.status,
      players,
    };
  }

  private broadcastRoomState(room: ServerRoom): void {
    this.broadcastToRoom(room, { type: 'room:state', room: this.buildRoomStatePayload(room) });
  }

  private broadcastToRoom(room: ServerRoom, payload: Record<string, unknown>): void {
    // Serializa JSON uma única vez por sala em vez de repetir N vezes por jogador (reduz CPU e latência)
    const serialized = JSON.stringify(payload);
    for (const rp of room.players.values()) {
      enqueuePacket(rp.ws, payload, serialized);
    }
  }

  private broadcastToRoomExcept(room: ServerRoom, exceptId: string, payload: Record<string, unknown>): void {
    const serialized = JSON.stringify(payload);
    for (const rp of room.players.values()) {
      if (rp.id !== exceptId) {
        enqueuePacket(rp.ws, payload, serialized);
      }
    }
  }

  private broadcastRoomsList(): void {
    const payload: Record<string, unknown> = { type: 'rooms:list', rooms: this.getRoomSummaries() };
    const serialized = JSON.stringify(payload);
    for (const sess of this.sessions.values()) {
      if (!sess.roomCode) {
        enqueuePacket(sess.ws, payload, serialized);
      }
    }
    this.onRoomsChangedCb?.();
  }
}
