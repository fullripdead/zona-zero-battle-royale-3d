import * as THREE from 'three';

/** Modos de jogo suportados */
export type TdmMode = 'tdm1' | 'tdm2' | 'tdm4';
export type GameMode = 'solo' | 'duos' | 'squad' | TdmMode;

/** Fases do ciclo de partida */
export type MatchPhase =
  | 'LOBBY'
  | 'PLANE'
  | 'SKYDIVE'
  | 'PARACHUTE'
  | 'GROUND'
  | 'VICTORY'
  | 'ELIMINATED'
  | 'SPECTATING'
  | 'KILLCAM';

/** Níveis de dificuldade da IA */
export type BotDifficulty = 'easy' | 'normal' | 'hard';

/** Qualidade gráfica */
export type GraphicsQuality = 'potato' | 'low' | 'medium' | 'high' | 'ultra';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';
export type ViewDistanceQuality = 'near' | 'medium' | 'far' | 'ultra';
export type ParticleQuality = 'low' | 'medium' | 'high';
export type MobileAdsMode = 'toggle' | 'hold';
export type MobileJoystickMode = 'fixed' | 'floating';

/** Ciclo de horário atmosférico / Skyboxes */
export type TimeOfDay =
  | 'morning'
  | 'afternoon'
  | 'sunset'
  | 'night'
  | 'storm'
  | 'aurora'
  | 'desert_haze'
  | 'cyber_dusk';

/** Raridade de itens e armas */
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

/** Categorias de armas */
export type WeaponCategory =
  | 'pistol'
  | 'smg'
  | 'assault'
  | 'shotgun'
  | 'sniper'
  | 'lmg'
  | 'launcher'
  | 'melee';

/** Tipos de munição */
export type AmmoType = '9mm' | '556' | '762' | '12g' | '50cal' | 'rocket' | '40mm';

/** Tipos de mira ótica suportados */
export type OpticKind = 'iron' | 'reddot' | '2x' | '3x' | '4x' | '6x' | '8x';

/** Acessórios acopláveis às armas */
export type AttachmentType =
  | 'optic_reddot'
  | 'optic_2x'
  | 'optic_3x'
  | 'optic_4x'
  | 'optic_6x'
  | 'optic_8x'
  | 'suppressor'
  | 'extended_mag'
  | 'grip'
  | 'laser_tactical'
  | 'tactical_stock';

/** Tipos de granadas */
export type GrenadeType = 'frag' | 'smoke' | 'flashbang' | 'molotov';

/** Tipos de itens de cura / colete / utilitários */
export type ConsumableType =
  | 'bandage'
  | 'medkit'
  | 'armor_plate'
  | 'self_revive'
  | 'stim'
  | 'adrenaline'
  | 'repair_kit'
  | 'extra_armor_vest'
  | 'grapple'
  | 'meat_bone'
  | 'boss_speed'
  | 'boss_jump'
  | 'boss_aim'
  | 'boss_dash'
  | 'boss_quake'
  | 'boss_steel'
  | 'boss_pulse'
  | 'boss_steam';

/** Habilidades ativas/passivas dos bosses (cada jogador usa só uma). */
export type BossBuff =
  | 'speed'
  | 'jump'
  | 'aim'
  | 'dash'
  | 'quake'
  | 'steel'
  | 'pulse'
  | 'steam';

/** Postura do jogador */
export type Stance = 'stand' | 'crouch' | 'prone';

/** Tipo de superfície para som de passos e texturas */
export type SurfaceType = 'grass' | 'concrete' | 'metal' | 'water' | 'rock' | 'wood' | 'sand';

/** Perfil de recuo estilo PUBG específico por arma */
export interface WeaponRecoilProfile {
  firstShotMult: number; // Coice extra no primeiro tiro da rajada
  climbRatio: number; // Parcela do recuo que desloca a mira (exige puxar o mouse)
  recoveryRatio: number; // Parcela recuperada automaticamente após cessar fogo
  recoveryRate: number; // Velocidade de retorno da mira (rad/s)
  recoveryDelay: number; // Atraso até começar a recuperar (s)
  horizontalBias: number; // Tendência direcional horizontal (-1 esq .. +1 dir)
  horizontalSway: number; // Oscilação lateral S-curve em rajadas longas (rad)
  cameraRollKick: number; // Inclinação momentânea da câmera no disparo (rad)
  viewmodelKickZ: number; // Coice para trás na malha 1ª pessoa
  viewmodelKickPitch: number; // Levantamento do cano na malha 1ª pessoa
  bloomPerShot: number; // Aumento de dispersão por tiro consecutivo
  maxBloom: number; // Teto de dispersão acumulada
}

/** Definição estática de uma arma */
export interface WeaponDef {
  id: string;
  name: string;
  category: WeaponCategory;
  ammoType: AmmoType;
  damage: number;
  headshotMult: number;
  rpm: number; // Tiros por minuto
  range: number; // Alcance efetivo em metros
  bulletSpeed: number; // Velocidade do projétil (m/s)
  bulletDrop: number; // Gravidade aplicada ao projétil
  pellets?: number; // Para escopetas
  magSize: number;
  reloadTime: number; // Segundos
  adsZoomFov: number; // FOV ao mirar (ADS)
  baseSpread: number; // Dispersão hipfire
  adsSpread: number; // Dispersão em ADS
  recoilVertical: number;
  recoilHorizontal: number;
  recoil: WeaponRecoilProfile;
  moveSpeedMult: number;
  automatic: boolean;
  defaultRarity: Rarity;
  color: number;
  barrelLength: number;
  bodyLength: number;
  /** Raio (m) e dano máximo da explosão ao impactar (armas explosivas) */
  explosionRadius?: number;
  explosionDamage?: number;
}

/** Instância de arma no inventário ou no chão */
export interface WeaponInstance {
  uid: string;
  defId: string;
  rarity: Rarity;
  ammoInMag: number;
  attachments: AttachmentType[];
}

/** Item de loot no mundo */
export interface LootItem {
  id: string;
  kind: 'weapon' | 'ammo' | 'consumable' | 'grenade' | 'attachment' | 'cash';
  name: string;
  rarity: Rarity;
  position: THREE.Vector3;
  weapon?: WeaponInstance;
  ammoType?: AmmoType;
  amount?: number;
  consumableType?: ConsumableType;
  grenadeType?: GrenadeType;
  attachmentType?: AttachmentType;
  fromChest?: boolean;
  isAirdrop?: boolean;
  mesh?: THREE.Object3D;
  pickedUp: boolean;
  /** Item some do chão quando performance.now() passar deste valor (ms). */
  expiresAtMs?: number;
  dropProtectedUntilMs?: number;
}

/** Baú ou caixa de suprimentos interativa */
export interface LootContainer {
  id: string;
  type: 'chest' | 'airdrop' | 'deathbox';
  rarity: Rarity;
  position: THREE.Vector3;
  opened: boolean;
  items: Omit<LootItem, 'id' | 'position' | 'pickedUp' | 'mesh'>[];
  mesh: THREE.Group;
  flareTimer?: number;
}

/** Caixa de colisão AABB para prédios, paredes, pisos e cobertura */
export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  surface: SurfaceType;
  vaultable?: boolean; // Obstáculo baixo escalável
  blocksBullets?: boolean;
  isRamp?: boolean;
  rampDir?: 'x+' | 'x-' | 'z+' | 'z-'; // Direção da subida
  isRoof?: boolean; // Telhado inclinado / cobertura que bloqueia balas e permite subir
  /** Raio de colisor circular (cilindros: silos, tanques). A AABB vira só o limite de busca. */
  cylRadius?: number;
  /** Colisor desligado: continua na grade, mas é ignorado por todas as consultas. */
  disabled?: boolean;
  /** Grupo do colisor (ex.: 'tdm') para ligar/desligar em conjunto. */
  tag?: string;
  /** Cache da chave de rampa (evita montar strings a cada busca de escada dos bots). */
  stairKey?: string;
}

/** Ponto de Interesse (POI) no mapa */
export interface POIDef {
  id: string;
  name: string;
  subtitle: string;
  x: number;
  z: number;
  radius: number;
  lootTier: 'medium' | 'high' | 'extreme';
  color: string;
}

/** Estados da máquina de estados dos Bots */
export type BotAIState =
  | 'PLANE'
  | 'PARACHUTE'
  | 'LOOT'
  | 'PATROL'
  | 'ENGAGE'
  | 'SEEK_COVER'
  | 'GRAPPLE_ESCAPE'
  | 'HEAL'
  | 'FLEE_GAS'
  | 'DOWNED'
  | 'DYING'
  | 'DEAD';

/** Tipos de veículos */
export type VehicleType = 'jeep' | 'quad' | 'helicopter' | 'buggy' | 'armored_suv';

/** Bancos do veículo: 1 motorista + 3 passageiros (os passageiros podem atirar). */
export const VEHICLE_SEATS = ['driver', 'passenger', 'passenger2', 'passenger3'] as const;
export type VehicleSeat = (typeof VEHICLE_SEATS)[number];

/** Dados de veículo em tempo real */
export interface VehicleData {
  id: string;
  type: VehicleType;
  name: string;
  position: THREE.Vector3;
  rotationY: number;
  speed: number;
  lateralSpeed: number;
  steering: number;
  suspensionOffset: number;
  suspensionVel: number;
  chassisRoll: number;
  chassisPitch: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  driverId: string | null;
  passengerId?: string | null;
  passenger2Id?: string | null;
  passenger3Id?: string | null;
  group: THREE.Group;
  chassisGroup: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheelPivots: THREE.Group[];
  rotors?: THREE.Object3D[];
  rotorSpeed?: number;
  verticalVel?: number;
  isAirborne?: boolean;
}

/** Entrada do Killfeed */
export interface KillFeedEntry {
  id: string;
  killerName: string;
  killerIsPlayer: boolean;
  victimName: string;
  victimIsPlayer: boolean;
  weaponName: string;
  headshot: boolean;
  timestamp: number;
}

/** Espécies de animais selvagens e monstros */
export type CreatureSpecies =
  | 'dog'
  | 'bear'
  | 'lion'
  | 'stalker'
  | 'colossus'
  | 'boss'
  | 'bigfoot'
  | 'minotaur'
  | 'golem';

/** Snapshot de estado de um combatente para minimapa/HUD */
export interface MapEntityDot {
  x: number;
  z: number;
  yaw?: number;
  kind:
    | 'bot_fire'
    | 'teammate'
    | 'vehicle'
    | 'airdrop'
    | 'chest'
    | 'remote_player'
    | 'remote_teammate'
    | 'creature'
    | 'boss'
    | 'bigfoot'
    | 'minotaur'
    | 'boss_dead'
    | 'golem'
    | 'uav_enemy';
}

/** Inventário completo do jogador */
export interface PlayerInventory {
  weapons: [WeaponInstance | null, WeaponInstance | null, WeaponInstance];
  activeSlot: 0 | 1 | 2;
  ammo: Record<AmmoType, number>;
  consumables: Record<ConsumableType, number>;
  grenades: Record<GrenadeType, number>;
  activeGrenade: GrenadeType;
  maxWeight: number;
}

/** Configurações salvas do usuário */
export interface GameSettings {
  sensitivity: number;
  adsSensitivity: number;
  scopeSensitivity: number;
  /** Barra geral de sensibilidade de mira: vale para mouse, toque e giroscópio. 1.0 = padrão */
  aimSensitivityMaster?: number;
  /** Sensibilidade ao mirar por tipo de mira (cada mira tem o seu valor). */
  opticSensitivity?: Partial<Record<OpticKind, number>>;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  // Volumes por categoria de efeito sonoro (0..1)
  footstepsVolume?: number;
  weaponsVolume?: number;
  vehiclesVolume?: number;
  planeVolume?: number;
  explosionsVolume?: number;
  ambientVolume?: number;
  uiVolume?: number;
  graphicsQuality: GraphicsQuality;
  timeOfDay: TimeOfDay;
  bloomEnabled: boolean;
  ssaoEnabled: boolean;
  aaEnabled: boolean;
  dofEnabled: boolean;
  motionBlurEnabled: boolean;
  colorGradingEnabled: boolean;
  waterEffectsEnabled: boolean;
  windEnabled: boolean;
  /** Clima dinâmico (ciclo dia/noite). false = clima travado no preset escolhido. */
  dynamicWeather?: boolean;
  debugPanel: boolean;
  fov: number;
  showFps: boolean;
  /** Friendly Fire: permite causar dano em aliados (bots offline). */
  friendlyFire?: boolean;
  thirdPersonDefault: boolean;
  // Opções gráficas avançadas (FPS & Qualidade)
  renderScale?: number; // 0.50 .. 1.25
  shadowQuality?: ShadowQuality;
  viewDistance?: ViewDistanceQuality;
  particleQuality?: ParticleQuality;
  fpsLimit?: 0 | 30 | 60 | 120;
  adaptivePerformance?: boolean;
  /** true quando o jogador escolheu a qualidade manualmente (impede o auto-ajuste por dispositivo) */
  qualityUserSet?: boolean;
  // Controles e ajustes finos Mobile
  touchControlsMode?: 'auto' | 'on' | 'off';
  touchSensitivity?: number;
  mobileAdsSensitivity?: number;
  mobileAdsMode?: MobileAdsMode;
  mobileQuickScopeFire?: boolean;
  mobileJoystickMode?: MobileJoystickMode;
  mobileAutoSprint?: boolean;
  mobileAimAssist?: boolean;
  mobileAimAcceleration?: number;
  mobileJoystickDeadzone?: number;
  mobileVibration?: boolean;
  autoFireMobile?: boolean;
  // Giroscópio (motion aim)
  mobileGyroEnabled?: boolean;
  mobileGyroSensitivity?: number; // 0.5 .. 3.0
  mobileGyroScopeEnabled?: boolean; // usar giroscópio só em ADS
  /** Sensibilidade do giroscópio por tipo de mira (vale ao mirar com aquela mira). */
  mobileGyroOpticSensitivity?: Partial<Record<OpticKind, number>>;
  mobileGyroInvertX?: boolean;
  mobileGyroInvertY?: boolean;
  // Controles (joystick / gamepad Xbox, PlayStation e genéricos)
  gamepadEnabled?: boolean;
  gamepadSensitivity?: number;
  gamepadDeadzone?: number;
  gamepadAimAssist?: boolean;
  /** Ação → índice do botão físico (mapeamento standard do Gamepad API). */
  gamepadBindings?: Record<string, number>;
}

/** Progressão local do jogador */
export interface CareerProgression {
  playerName: string;
  xp: number;
  level: number;
  kills: number;
  wins: number;
  matches: number;
  damageDealt: number;
  selectedSkinId: string;
  selectedCamoId: string;
  /** Cores do uniforme personalizado (hex "#RRGGBB"). */
  customSkinPrimary?: string;
  customSkinSecondary?: string;
  customSkinAccent?: string;
  /** Camuflagem personalizada da arma. */
  customCamoColor?: string;
  customCamoMetalness?: number;
  customCamoRoughness?: number;
}

/** Definição de skin desbloqueável */
export interface SkinDef {
  id: string;
  name: string;
  unlockLevel: number;
  primaryColor: number;
  secondaryColor: number;
  accentColor: number;
  hexPreview: string;
}

/** Definição de camuflagem de arma */
export interface CamoDef {
  id: string;
  name: string;
  unlockLevel: number;
  color: number;
  metalness: number;
  roughness: number;
  hexPreview: string;
}

/** Rótulo projetado de cidade/POI estilo Warzone durante o voo de avião e salto */
export interface PlanePoiLabel {
  id: string;
  name: string;
  subtitle: string;
  xPct: number;
  yPct: number;
  distance: number;
  lootTier: 'medium' | 'high' | 'extreme';
  color: string;
  scale: number;
  opacity: number;
}

export interface TeammateHudInfo {
  id?: string;
  alive: boolean;
  downed: boolean;
  hp: number;
  maxHp?: number;
  bleedoutTimer?: number;
  x: number;
  y?: number;
  z: number;
  name: string;
  distance?: number;
  screenX?: number;
  screenY?: number;
  onScreen?: boolean;
  inVehicle?: boolean;
}

/** Ruído inimigo audível (tiro/passo), desenhado como marca direcional no HUD */
export interface SoundIndicator {
  id: number;
  kind: 'gunshot' | 'footstep';
  /** Ângulo relativo à direção da câmera (rad): 0 = na frente, +π/2 = à direita */
  angle: number;
  distance: number;
  /** 0..1 — opacidade do marcador, decai até desaparecer */
  strength: number;
}

/** Snapshot reativo enviado à UI React a ~15-20Hz (evita re-renders pesados a 60fps) */
export interface HudSnapshot {
  phase: MatchPhase;
  mode: GameMode;
  difficulty: BotDifficulty;
  playersAlive: number;
  totalPlayers: number;
  kills: number;
  damageDealt: number;
  survivalTime: number;
  health: number;
  maxHealth: number;
  armor: number;
  maxArmor: number;
  armorPlatesCount: number;
  isDowned: boolean;
  bleedoutTimer: number;
  stance: Stance;
  isSprinting: boolean;
  isSliding: boolean;
  isDiving: boolean;
  isSupine: boolean;
  isVaulting: boolean;
  leanDir: number;
  isAds: boolean;
  isThirdPerson: boolean;
  playerName?: string;
  inVehicle: boolean;
  inVehicleSeat?: VehicleSeat | null;
  vehicleType: VehicleType | null;
  vehicleName: string;
  vehicleHp: number;
  vehicleMaxHp: number;
  vehicleSpeedKmh: number;
  isReloading: boolean;
  reloadProgress: number;
  isHealing: boolean;
  healingLabel: string;
  healingProgress: number;
  healFlash: number;
  speedBoostTimer: number;
  bossAbility?: {
    kind: 'speed' | 'jump' | 'aim' | 'dash' | 'quake' | 'steel' | 'pulse' | 'steam';
    name: string;
    cooldownRemaining: number;
    activeRemaining: number;
    ready: boolean;
  } | null;
  cash: number;
  uavTimer: number;
  isInWater: boolean;
  isSwimming: boolean;
  grapple: {
    active: boolean;
    cooldown: number;
    maxCooldown: number;
    inRange: boolean;
    targetDistance: number;
    targetIsTree?: boolean;
    hasGrapple?: boolean;
    charges?: number;
    maxCharges?: number;
    rechargeTimer?: number;
  };
  activeWeapon: {
    name: string;
    category: WeaponCategory;
    rarity: Rarity;
    ammoInMag: number;
    magSize: number;
    reserveAmmo: number;
    attachments: AttachmentType[];
    isSniperScope: boolean;
    opticKind: OpticKind;
    opticZoom: number;
    opticLabel: string;
    adsProgress: number;
    isHoldingBreath: boolean;
    crosshairBloom: number;
  } | null;
  inventory: PlayerInventory;
  playerPos: { x: number; y: number; z: number; yaw: number };
  altitude: number;
  /** "Cair junto com o amigo": aliados acompanham o salto do jogador */
  jumpWithSquad: boolean;
  /** Aliados disponíveis para escolher no "cair junto" (duos/squad) */
  squadJumpChoices?: { id: string; name: string; isHuman: boolean }[];
  /** Aliado escolhido (null = automático: o primeiro aliado que saltar) */
  squadJumpTargetId?: string | null;
  /** Nome do aliado que o velame está seguindo agora (null = voo livre) */
  squadJumpFollowingName?: string | null;
  zone: {
    phase: number;
    totalPhases: number;
    state: 'WAITING' | 'SHRINKING';
    timer: number;
    currentCenterX: number;
    currentCenterZ: number;
    currentRadius: number;
    nextCenterX: number;
    nextCenterZ: number;
    nextRadius: number;
    inGas: boolean;
    gasDps: number;
  };
  interactionPrompt: string | null;
  /** Aliado nocauteado carregado no ombro (botão dedicado no mobile). */
  carryingAlly?: boolean;
  /** O modo permite carregar aliado (duos/squad offline): mostra o botão dedicado. */
  canCarryAlly?: boolean;
  /** Loja física ao alcance: estoque próprio de 10 itens. */
  nearbyShop?: {
    id: string;
    name: string;
    items: { id: string; label: string; sub: string; price: number }[];
  } | null;
  /** Estado de modal sincronizado com o motor (para o React abrir/fechar). */
  modalOpen?: 'none' | 'inventory' | 'map' | 'pause' | 'shop';
  /** Veículo ao alcance (ou dentro dele): a aba flutuante de saque fica escondida e valem os comandos normais */
  nearVehicle?: boolean;
  /** Menu flutuante de saque: itens/baús próximos, selecionável com o scroll do mouse */
  lootMenu: {
    entries: {
      id: string;
      kind: 'container' | 'item';
      label: string;
      sub: string;
      rarity: Rarity;
      distance: number;
    }[];
    selected: number;
  } | null;
  /** Controle conectado: o HUD troca as dicas para as setas do D-Pad */
  gamepadActive?: boolean;
  hitmarker: 'none' | 'normal' | 'headshot' | 'kill';
  damageFlash: number;
  damageDirectionAngle: number | null;
  /** Marcas direcionais de tiros e passos de inimigos próximos */
  soundIndicators?: SoundIndicator[];
  flashbangAlpha: number;
  killfeed: KillFeedEntry[];
  teammate: TeammateHudInfo | null;
  teammates?: TeammateHudInfo[];
  reviveProgress?: {
    targetName: string;
    progress: number;
    remainingSec: number;
  } | null;
  beingRevivedProgress?: {
    reviverName: string;
    progress: number;
    remainingSec: number;
  } | null;
  /** Kill cam: mostra de onde veio o disparo que matou o jogador */
  killCam?: {
    killerName: string;
    weaponName: string;
  } | null;
  /** Modo espectador LAN: jogador eliminado assistindo aliado vivo até ser reanimado */
  spectating?: {
    targetName: string;
    targetsAlive: number;
    remainingSec: number;
    /** Offline: dinheiro do aliado bot assistido (quanto falta para comprar seu retorno). */
    allyCash?: number;
    /** Preço do retorno na Loja Tática. */
    reviveCost?: number;
  } | null;
  pingPos: {
    x: number;
    y?: number;
    z: number;
    label?: string;
    kind?: 'location' | 'enemy';
    distance?: number;
    screenX?: number;
    screenY?: number;
    onScreen?: boolean;
    senderName?: string;
  } | null;
  mapDots: MapEntityDot[];
  planePos: { x: number; z: number; yaw: number } | null;
  planePoiLabels?: PlanePoiLabel[];
  fps: number;
  /** Adaptador gráfico em uso (WEBGL_debug_renderer_info), exibido no painel de telemetria */
  gpuName?: string;
  debug: {
    frameTimeMs: number;
    drawCalls: number;
    triangles: number;
    activeParticles: number;
    visibleBots: number;
    speedMs: number;
    grounded: boolean;
    coyoteActive: boolean;
    quality: GraphicsQuality;
    timeOfDay: TimeOfDay;
  };
  pointerLocked: boolean;
  placement: number;
  killerName: string;
  killerWeapon: string;
  xpEarned: {
    total: number;
    survival: number;
    kills: number;
    damage: number;
    placementBonus: number;
  } | null;
  lanConnected?: boolean;
  lanPingMs?: number;
  lanPlayersCount?: number;
  lanRoomCode?: string;
  nukeState: {
    active: boolean;
    stage: 'EXFIL_APPROACH' | 'BOARDED' | 'BOMB_FALLING' | 'DETONATION';
    buyerName: string;
    timer: number;
    isAlly: boolean;
  } | null;
  nukeVictory: boolean;
  /** Placar do modo TDM (1v1 / 2v2 / 4v4); null fora do TDM */
  tdm?: {
    arenaId: string;
    arenaName: string;
    teamSize: number;
    allies: number;
    enemies: number;
    targetScore: number;
    respawnInSec: number;
  } | null;
}

/** Informações de um jogador na sala LAN */
export interface LanPlayerInfo {
  id: string;
  name: string;
  skinId: string;
  ready: boolean;
  isHost: boolean;
  pingMs: number;
  teamId: number;
  platform?: 'pc' | 'mobile';
}

/** Resumo de uma sala ativa na LAN */
export interface LanRoomSummary {
  code: string;
  name: string;
  hostName: string;
  mode: GameMode;
  difficulty: BotDifficulty;
  fillWithBots: boolean;
  /** Sala de TDM online (1v1 / 2v2 / 4v4). */
  tdm?: boolean;
  /** Jogadores por equipe no TDM online. */
  tdmTeamSize?: number;
  /** Friendly Fire da sala online. */
  friendlyFire?: boolean;
  playerCount: number;
  maxPlayers: number;
  status: 'LOBBY' | 'IN_MATCH';
  hostUrl?: string;
  hostAddress?: string;
}

/** Estado completo da sala LAN atual */
export interface LanRoomState extends LanRoomSummary {
  hostId: string;
  players: LanPlayerInfo[];
  /** Tamanho de cada equipe conforme o modo (1 solo, 2 duos, 4 squad). */
  teamSize: number;
}

export interface LanChatMessage {
  id: string;
  senderName: string;
  text: string;
  ts: number;
}

/** Snapshot de jogador remoto recebido do servidor a ~20Hz */
export interface RemotePlayerNetState {
  id: string;
  name: string;
  skinId: string;
  /** Camuflagem da arma equipada (id de WEAPON_CAMOS ou 'custom_camo'). */
  camoId?: string;
  /** Paleta resolvida do uniforme (enviada para o visual ficar igual nos outros aparelhos). */
  customSkin?: { primary: number; secondary: number; accent: number };
  /** Camuflagem resolvida da arma. */
  customCamo?: { color: number; metalness: number; roughness: number };
  teamId: number;
  platform?: 'pc' | 'mobile';
  phase: MatchPhase;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  ts?: number;
  yaw: number;
  pitch: number;
  stance: Stance;
  isSprinting: boolean;
  isSliding: boolean;
  isAds: boolean;
  isDowned: boolean;
  alive: boolean;
  hp: number;
  armor: number;
  weaponDefId: string;
  vehicleId: string | null;
  vehicleSeat?: 'driver' | 'passenger' | null;
  kills: number;
  /** Inclinação lateral (lean Q/E) sincronizada com os outros jogadores */
  lean?: number;
}

/** Snapshot compacto de animal/monstro sincronizado pelo servidor LAN */
export interface LanCreatureNetState {
  id: string;
  species: CreatureSpecies;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  alive: boolean;
  /** Dono do pet (id do jogador) ou null quando é animal selvagem. */
  petOwnerId?: string | null;
}

/** Snapshot compacto de bot sincronizado pelo servidor LAN */
export interface LanBotNetState {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vz?: number;
  yaw: number;
  hp: number;
  state: 'PLANE' | 'PARACHUTE' | 'ALIVE' | 'DYING' | 'DEAD';
  weaponId: string;
  skinIdx: number;
  /** Time do bot no TDM online. */
  teamId?: number;
  /** Empurrão do corpo ao morrer (direção do disparo) para o ragdoll online. */
  dvx?: number;
  dvz?: number;
  dh?: boolean;
}

