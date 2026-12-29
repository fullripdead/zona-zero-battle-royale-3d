import { GameSettings, SurfaceType, WeaponCategory } from '../types';

export interface SpatialVec3 {
  x: number;
  y: number;
  z: number;
}

/** Loop 3D contínuo que segue um objeto móvel (veículo remoto, avião de drop). */
export interface SpatialLoopState {
  id: string;
  key: string;
  x: number;
  y: number;
  z: number;
  /** 0 = parado, 1 = velocidade máxima (controla volume e rotação do motor). */
  speedRatio?: number;
  fixedPitch?: boolean;
  refDistance?: number;
  maxDistance?: number;
  rolloff?: number;
  maxGain?: number;
  filterFreq?: number;
}

/**
 * Motor de Áudio do Zona Zero:
 * - TODOS os sons são arquivos de áudio reais em `public/sounds/` (OGG), carregados no
 *   início da partida. Nenhum som é gerado por síntese em tempo de execução.
 * - Cada arma tem o seu próprio som (`gun_<id da arma>`).
 * - Cada veículo tem o seu próprio motor em loop (`vehicle_<tipo>`).
 * - Espacialização 3D (PannerNode HRTF/equalpower + absorção por distância) para tiros,
 *   passos, explosões, criaturas e veículos.
 */

/** Posição utilizável para PannerNode/AudioParam (descarta NaN e Infinity). */
function isFinitePos(p?: SpatialVec3 | null): p is SpatialVec3 {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

/**
 * Chave -> nome do arquivo em public/sounds/ (sem extensão; o .ogg é o formato usado).
 * Arquivos antigos com espaço no nome (Boss) são mapeados aqui.
 */
const SOUND_FILES: Record<string, string> = {
  // Música e ambientes (arquivos já existentes)
  menu_music: 'menu_music',
  forest_music: 'forest_music',
  mountain_music: 'mountain_music',
  fields_music: 'fields_music',
  refinery_music: 'refinery_music',
  heartbeat: 'heartbeat',
  helicopter: 'helicopter',
  // Criaturas e Boss (arquivos já existentes)
  lion: 'lion',
  bear: 'bear',
  wolf: 'wolf',
  monster_small: 'monster_small',
  monster_big: 'monster_big',
  boss_far: 'Boss Longa distancia',
  boss_mid: 'Boss Media distancia',
  boss_near_1: 'Boss curta distancia 1',
  boss_near_2: 'Boss curta distancia 2',
  boss_attack: 'Attack Boss',
  boss_finish: 'Finish Boss',

  // Armas: uma gravação real para cada arma
  gun_combat_knife: 'gun_combat_knife',
  gun_x16_tactical: 'gun_x16_tactical',
  gun_deagle_50: 'gun_deagle_50',
  gun_m1911_heavy: 'gun_m1911_heavy',
  gun_revolver_357: 'gun_revolver_357',
  gun_glock_18_auto: 'gun_glock_18_auto',
  gun_usp_tactical: 'gun_usp_tactical',
  gun_mp5_spec: 'gun_mp5_spec',
  gun_p90_viper: 'gun_p90_viper',
  gun_fennec_45: 'gun_fennec_45',
  gun_mp7_swift: 'gun_mp7_swift',
  gun_ump45_tact: 'gun_ump45_tact',
  gun_uzi_pro: 'gun_uzi_pro',
  gun_bizon_pp19: 'gun_bizon_pp19',
  gun_mac10_blitz: 'gun_mac10_blitz',
  gun_mpx_elite: 'gun_mpx_elite',
  gun_m4a1_carbine: 'gun_m4a1_carbine',
  gun_ak47_iron: 'gun_ak47_iron',
  gun_kilo_141: 'gun_kilo_141',
  gun_grau_556: 'gun_grau_556',
  gun_scar_h: 'gun_scar_h',
  gun_fal_tactical: 'gun_fal_tactical',
  gun_aug_bullpup: 'gun_aug_bullpup',
  gun_m13_stealth: 'gun_m13_stealth',
  gun_as_val_sp: 'gun_as_val_sp',
  gun_famas_fr: 'gun_famas_fr',
  gun_r9_0_breacher: 'gun_r9_0_breacher',
  gun_origin_12: 'gun_origin_12',
  gun_jak12_auto: 'gun_jak12_auto',
  gun_model_680: 'gun_model_680',
  gun_spas_12: 'gun_spas_12',
  gun_kar98k_marksman: 'gun_kar98k_marksman',
  gun_hdr_anti_materiel: 'gun_hdr_anti_materiel',
  gun_ax50_heavy: 'gun_ax50_heavy',
  gun_dragunov_svd: 'gun_dragunov_svd',
  gun_awm_arctic: 'gun_awm_arctic',
  gun_m24_scout: 'gun_m24_scout',
  gun_barrett_m82: 'gun_barrett_m82',
  gun_pkm_heavy: 'gun_pkm_heavy',
  gun_bruen_mk9: 'gun_bruen_mk9',
  gun_raal_mg: 'gun_raal_mg',
  gun_mg42_buzzsaw: 'gun_mg42_buzzsaw',
  gun_m249_saw: 'gun_m249_saw',
  gun_rocket_launcher: 'gun_rocket_launcher',
  gun_grenade_launcher: 'gun_grenade_launcher',
  gun_suppressed: 'gun_suppressed',
  gun_pistol: 'gun_pistol',
  gun_smg: 'gun_smg',
  gun_assault: 'gun_assault',
  gun_shotgun: 'gun_shotgun',
  gun_sniper: 'gun_sniper',
  gun_lmg: 'gun_lmg',
  gun_launcher: 'gun_launcher',
  gun_melee: 'gun_melee',
  gunshot: 'gunshot',

  // Veículos: um motor real para cada tipo
  vehicle_jeep: 'vehicle_jeep',
  vehicle_quad: 'vehicle_quad',
  vehicle_buggy: 'vehicle_buggy',
  vehicle_armored_suv: 'vehicle_armored_suv',
  vehicle_helicopter: 'vehicle_helicopter',
  plane_engine: 'plane_engine',
  airdrop_incoming: 'airdrop_incoming',
  airdrop_descent: 'airdrop_descent',

  // Efeitos
  reload: 'reload',
  reload_pistol: 'reload_pistol',
  reload_shotgun: 'reload_shotgun',
  hitmarker: 'hitmarker',
  hitmarker_kill: 'hitmarker_kill',
  pickup: 'pickup',
  heal: 'heal',
  explosion: 'explosion',
  smoke: 'smoke',
  molotov: 'molotov',
  footstep: 'footstep',
  footstep_grass: 'footstep_grass',
  footstep_concrete: 'footstep_concrete',
  footstep_wood: 'footstep_wood',
  footstep_metal: 'footstep_metal',
  footstep_rock: 'footstep_rock',
  footstep_sand: 'footstep_sand',
  footstep_water: 'footstep_water',
  slide: 'slide',
  landing: 'landing',
  vault: 'vault',
  weapon_switch: 'weapon_switch',
  grenade_throw: 'grenade_throw',
  chest_open: 'chest_open',
  cash: 'cash',
  knife: 'knife',
  armor_break: 'armor_break',
  bullet_impact: 'bullet_impact',
  bullet_impact_metal: 'bullet_impact_metal',
  bullet_impact_wood: 'bullet_impact_wood',
  bullet_impact_soft: 'bullet_impact_soft',
  body_fall: 'body_fall',
  death_roadkill: 'death_roadkill',
  death_fall: 'death_fall',
  grapple: 'grapple',
  flashbang: 'flashbang',
  damage: 'damage',
  repair: 'repair',
  creature: 'creature',
  creature_growl: 'creature_growl',
  creature_attack: 'creature_attack',
  plane_jump: 'plane_jump',
  parachute: 'parachute',
  airdrop_landed: 'airdrop_landed',
  nuke_siren: 'nuke_siren',
  nuke_explosion: 'nuke_explosion',
};

const SOUND_EXTS = ['ogg', 'mp3', 'wav'] as const;

const SURFACE_SOUND: Record<SurfaceType, string> = {
  grass: 'footstep_grass',
  concrete: 'footstep_concrete',
  metal: 'footstep_metal',
  water: 'footstep_water',
  rock: 'footstep_rock',
  wood: 'footstep_wood',
  sand: 'footstep_sand',
};

interface PlayOpts {
  volume?: number;
  rate?: number;
  worldPos?: SpatialVec3;
  refDistance?: number;
  maxDistance?: number;
  rolloff?: number;
  fadeIn?: number;
  fadeOut?: number;
}

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  /** Gain dedicado da música do menu, independente do volume geral (master). */
  private menuMusicGain: GainNode | null = null;
  /** Bus próprio de loops contínuos (motores, helicóptero, avião, vento, coração).
   *  Não passa pelo compressor/saturação dos efeitos para não bombear com tiros. */
  private loopGain: GainNode | null = null;

  private musicSource: AudioBufferSourceNode | null = null;
  private menuMusicWanted = false;
  private heartbeatSource: AudioBufferSourceNode | null = null;
  private heartbeatGain: GainNode | null = null;
  private heartbeatWanted = false;
  private helicopterSource: AudioBufferSourceNode | null = null;
  private helicopterGain: GainNode | null = null;
  private helicopterWanted = false;
  private musicLoops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  private musicWanted = new Set<string>();

  // Motor contínuo do veículo do jogador (loop real com playbackRate pela velocidade)
  private vehicleSrc: AudioBufferSourceNode | null = null;
  private vehicleGain: GainNode | null = null;
  private vehicleFilter: BiquadFilterNode | null = null;
  private vehicleKey = '';

  // Motor real do Avião Inicial em loop 3D
  private planeSrc: AudioBufferSourceNode | null = null;
  private planeGain: GainNode | null = null;
  private planeFilter: BiquadFilterNode | null = null;
  private planePanner: PannerNode | null = null;

  // Loops 3D de veículos remotos e aviões de airdrop (seguem a posição real)
  private spatialLoops = new Map<
    string,
    {
      key: string;
      src: AudioBufferSourceNode;
      filter: BiquadFilterNode;
      gain: GainNode;
      panner: PannerNode;
      stopAt: number | null;
    }
  >();

  // Buffer reutilizado do update de loops espaciais (evita Set/Array novos a cada chamada).
  private readonly spatialLoopSeen = new Set<string>();
  private readonly spatialLoopDead: string[] = [];

  // Vento do Drop descendo em loop 3D
  private dropSrc: AudioBufferSourceNode | null = null;
  private dropGain: GainNode | null = null;
  private dropPanner: PannerNode | null = null;

  private listenerPos: SpatialVec3 = { x: 0, y: 0, z: 0 };
  private lastCreatureSoundTime = 0;
  private lastBossVoiceTime = 0;

  /** Orçamento de vozes por janela de 100 ms (evita saturação em tiroteios). */
  private voiceWindowStart = -1;
  private voiceCount = 0;
  private closeVoiceCount = 0;

  private masterVol = 0.7;
  private sfxVol = 0.85;
  private musicVol = 0.12;
  private footstepsVol = 1;
  private weaponsVol = 1;
  private vehiclesVol = 1;
  private planeVol = 1;
  private explosionsVol = 1;
  private ambientVol = 1;
  private uiVol = 1;
  private muted = false;
  /** Modo econômico (celulares fracos): usa panning "equalpower" em vez de HRTF. */
  public lowCostMode = false;
  private deviceLowCostSet = false;
  private deviceLowCost = false;
  private visibilityHandlerAdded = false;

  // Arquivos carregados de public/sounds/ (chave -> buffer decodificado)
  private buffers = new Map<string, AudioBuffer>();
  private loadPromise: Promise<void> | null = null;

  public init(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'playback' });
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.menuMusicGain = this.ctx.createGain();
      this.loopGain = this.ctx.createGain();

      // Compressor na saída para evitar estouro em tiroteios intensos.
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 6;
      comp.ratio.value = 12;
      comp.attack.value = 0.001;
      comp.release.value = 0.08;

      this.sfxGain.connect(comp);
      this.musicGain.connect(this.masterGain);
      this.menuMusicGain.connect(this.ctx.destination);
      this.loopGain.connect(this.masterGain);
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.createSoftClipCurve() as typeof shaper.curve;
      shaper.oversample = '2x';
      comp.connect(shaper);
      shaper.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      if (!this.deviceLowCostSet) {
        this.deviceLowCost = this.lowCostMode;
        this.deviceLowCostSet = true;
      }
      this.syncGains();
    }
    if (!this.visibilityHandlerAdded) {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.ctx && this.ctx.state !== 'running') {
          this.ctx.resume().catch(() => {});
        }
      });
      this.visibilityHandlerAdded = true;
    }
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }
    this.loadSounds();
  }

  /** Carrega todos os arquivos de public/sounds/ (uma vez). */
  private loadSounds(): void {
    if (this.loadPromise || !this.ctx) return;
    const ctx = this.ctx;
    const entries = Object.entries(SOUND_FILES).filter(([key]) => !this.buffers.has(key));
    if (entries.length === 0) return;

    const loadOne = async (key: string, fileName: string): Promise<void> => {
      for (const ext of SOUND_EXTS) {
        try {
          const res = await fetch(`sounds/${encodeURIComponent(fileName)}.${ext}`);
          if (!res.ok) continue;
          const contentType = res.headers.get('content-type') || '';
          if (!contentType.startsWith('audio/') && !contentType.includes('octet-stream')) continue;
          const data = await res.arrayBuffer();
          const buffer = await ctx.decodeAudioData(data);
          this.buffers.set(key, buffer);
          return;
        } catch {
          // Arquivo ausente ou inválido: tenta a próxima extensão.
        }
      }
    };

    this.loadPromise = Promise.all(entries.map(([key, file]) => loadOne(key, file))).then(() => {
      this.loadPromise = null;
      // Sons em loop/ambiente que estavam esperando o arquivo.
      this.retryPendingLoops();
    });
  }

  private retryPendingLoops(): void {
    if (this.menuMusicWanted && !this.musicSource) this.tryStartMenuMusic();
    if (this.heartbeatWanted && !this.heartbeatSource) this.tryStartHeartbeat();
    if (this.helicopterWanted && !this.helicopterSource) this.tryStartHelicopter();
    for (const key of this.musicWanted) this.tryStartMusicLoop(key);
  }

  /** Sincroniza posição e orientação da câmera do jogador no ouvinte 3D a cada frame. */
  public updateListener(pos: SpatialVec3, forward: SpatialVec3, up: SpatialVec3): void {
    this.listenerPos.x = pos.x;
    this.listenerPos.y = pos.y;
    this.listenerPos.z = pos.z;
    if (!this.ctx) return;
    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;
    if (listener.positionX) {
      // Suaviza posição e direção: evita estalos de panning em curvas/rápidas.
      const sp = 0.028;
      const so = 0.05;
      listener.positionX.setTargetAtTime(pos.x, now, sp);
      listener.positionY.setTargetAtTime(pos.y, now, sp);
      listener.positionZ.setTargetAtTime(pos.z, now, sp);
      listener.forwardX.setTargetAtTime(forward.x, now, so);
      listener.forwardY.setTargetAtTime(forward.y, now, so);
      listener.forwardZ.setTargetAtTime(forward.z, now, so);
      listener.upX.setTargetAtTime(up.x, now, so);
      listener.upY.setTargetAtTime(up.y, now, so);
      listener.upZ.setTargetAtTime(up.z, now, so);
    } else if (typeof listener.setPosition === 'function') {
      listener.setPosition(pos.x, pos.y, pos.z);
      listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  /** Cadeia de saída 3D: filtro de absorção por distância + PannerNode. */
  private createOutputNode(
    worldPos?: SpatialVec3,
    refDistance = 9,
    maxDistance = 240,
    rolloff = 1.15,
    airAbsorption = 1
  ): AudioNode {
    if (!this.ctx || !this.sfxGain || !isFinitePos(worldPos)) {
      return this.sfxGain!;
    }
    try {
      const dist = this.spatialDistance(worldPos);
      const panner = this.ctx.createPanner();
      // HRTF sempre que possível: direção/escala reais no fone e nos alto-falantes.
      // Só o modo econômico (celular fraco) usa equalpower.
      panner.panningModel = this.lowCostMode ? 'equalpower' : 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = Math.max(1.5, refDistance);
      panner.maxDistance = maxDistance;
      panner.rolloffFactor = rolloff;
      const now = this.ctx.currentTime;
      if (panner.positionX) {
        panner.positionX.setValueAtTime(worldPos.x, now);
        panner.positionY.setValueAtTime(worldPos.y, now);
        panner.positionZ.setValueAtTime(worldPos.z, now);
      } else if (typeof panner.setPosition === 'function') {
        panner.setPosition(worldPos.x, worldPos.y, worldPos.z);
      }

      const absorption = this.ctx.createBiquadFilter();
      absorption.type = 'lowpass';
      const t = Math.min(1, dist / Math.max(30, maxDistance * 0.72));
      const cutoff = 2200 + 15500 * Math.pow(1 - t, 2.1 * airAbsorption);
      absorption.frequency.setValueAtTime(Math.max(700, cutoff), now);
      absorption.Q.value = 0.55;

      absorption.connect(panner);
      panner.connect(this.sfxGain);
      return absorption;
    } catch {
      return this.sfxGain;
    }
  }

  /** Reserva uma voz na janela de 100 ms. Sons próximos têm prioridade. */
  private takeVoice(distance: number, cost = 1): boolean {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    if (now - this.voiceWindowStart > 0.1) {
      this.voiceWindowStart = now;
      this.voiceCount = 0;
      this.closeVoiceCount = 0;
    }
    if (distance <= 32) {
      const closeLimit = this.lowCostMode ? 5 : 10;
      if (this.closeVoiceCount + cost > closeLimit) return false;
      this.closeVoiceCount += cost;
      return true;
    }
    const limit = this.lowCostMode ? 8 : 16;
    if (this.voiceCount + cost > limit) return false;
    this.voiceCount += cost;
    return true;
  }

  private spatialDistance(worldPos: SpatialVec3): number {
    const d = Math.hypot(
      worldPos.x - this.listenerPos.x,
      worldPos.y - this.listenerPos.y,
      worldPos.z - this.listenerPos.z
    );
    return Number.isFinite(d) ? d : 0;
  }

  public applySettings(s: GameSettings): void {
    if (!this.deviceLowCostSet) {
      this.deviceLowCost = this.lowCostMode;
      this.deviceLowCostSet = true;
    }
    this.masterVol = s.masterVolume;
    this.sfxVol = s.sfxVolume;
    this.musicVol = s.musicVolume;
    this.footstepsVol = s.footstepsVolume ?? 1;
    this.weaponsVol = s.weaponsVolume ?? 1;
    this.vehiclesVol = s.vehiclesVolume ?? 1;
    this.planeVol = s.planeVolume ?? 1;
    this.explosionsVol = s.explosionsVolume ?? 1;
    this.ambientVol = s.ambientVolume ?? 1;
    this.uiVol = s.uiVolume ?? 1;
    this.lowCostMode = this.deviceLowCost || s.graphicsQuality === 'potato' || s.graphicsQuality === 'low';
    this.syncGains();
  }

  private soundCategory(key: string): string {
    const k = key.toLowerCase();
    if (k.startsWith('gun_') || k === 'gunshot' || k.startsWith('reload') || k === 'weapon_switch' || k === 'knife' || k.startsWith('hitmarker')) return 'weapons';
    if (k.startsWith('footstep') || k === 'slide' || k === 'landing' || k === 'vault') return 'footsteps';
    if (k.startsWith('vehicle_')) return 'vehicles';
    if (k.startsWith('plane_') || k === 'parachute' || k.startsWith('airdrop_') || k === 'plane_jump') return 'plane';
    if (k === 'explosion' || k.startsWith('bullet_impact') || k === 'molotov' || k === 'smoke' || k === 'grapple' || k === 'flashbang' || k === 'body_fall' || k.startsWith('death_') || k === 'armor_break') return 'explosions';
    if (k === 'heartbeat' || k === 'helicopter' || k.startsWith('creature') || k.startsWith('boss_') || k === 'lion' || k === 'bear' || k === 'wolf' || k === 'monster_small' || k === 'monster_big') return 'ambient';
    return 'ui';
  }

  private categoryMultiplier(cat: string): number {
    switch (cat) {
      case 'footsteps': return this.footstepsVol;
      case 'weapons': return this.weaponsVol;
      case 'vehicles': return this.vehiclesVol;
      case 'plane': return this.planeVol;
      case 'explosions': return this.explosionsVol;
      case 'ambient': return this.ambientVol;
      case 'ui': return this.uiVol;
      default: return 1;
    }
  }

  private syncGains(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.musicGain || !this.menuMusicGain || !this.loopGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.sfxGain.gain.cancelScheduledValues(now);
    this.musicGain.gain.cancelScheduledValues(now);
    this.menuMusicGain.gain.cancelScheduledValues(now);
    this.loopGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.masterVol, now);
    this.sfxGain.gain.setValueAtTime(this.sfxVol, now);
    this.musicGain.gain.setValueAtTime(this.musicVol, now);
    this.menuMusicGain.gain.setValueAtTime(this.muted ? 0 : this.musicVol, now);
    this.loopGain.gain.setValueAtTime(this.muted ? 0 : this.sfxVol, now);
  }

  /** Curva de saturação suave (tanh) para o bus master. */
  private createSoftClipCurve(): Float32Array {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 1.35) * 0.92;
    }
    return curve;
  }

  /** Toca um arquivo de som real (primeira chave disponível). */
  private playSample(keys: string[], opts: PlayOpts = {}): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain) return false;
    let buffer: AudioBuffer | null = null;
    for (const key of keys) {
      const b = this.buffers.get(key);
      if (b) {
        buffer = b;
        break;
      }
    }
    if (!buffer) return false;
    const dest = opts.worldPos
      ? this.createOutputNode(
          opts.worldPos,
          opts.refDistance ?? 9,
          opts.maxDistance ?? 240,
          opts.rolloff ?? 1.15
        )
      : this.sfxGain;
    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const rate = opts.rate ?? 1;
      const rateSafe = Number.isFinite(rate) && rate > 0 ? rate : 1;
      if (rateSafe !== 1) src.playbackRate.value = rateSafe;
      const g = ctx.createGain();
      const vol = opts.volume ?? 1;
      const catMult = this.categoryMultiplier(this.soundCategory(keys[0] ?? ''));
      const targetVol = Number.isFinite(vol) ? Math.max(0.0001, Math.min(2, vol * catMult)) : 1;
      const now = ctx.currentTime;
      const dur = Math.max(0.05, buffer.duration / rateSafe);
      const end = now + dur;
      const fadeIn = Math.max(0.003, Math.min(opts.fadeIn ?? 0.008, dur * 0.4));
      const fadeOut = Math.max(0.01, Math.min(opts.fadeOut ?? 0.05, dur * 0.4));
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(targetVol, now + fadeIn);
      const fadeStart = Math.max(now + fadeIn + 0.004, end - fadeOut);
      g.gain.setValueAtTime(targetVol, fadeStart);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      src.connect(g);
      g.connect(dest);
      src.start(now);
      src.stop(end + 0.03);
      return true;
    } catch {
      return false;
    }
  }

  /** Indica se o arquivo do som existe/carregou. */
  public hasCustomSound(key: string): boolean {
    return this.buffers.has(key);
  }

  /**
   * Disparo de arma: usa a gravação real da arma (`gun_<id>`). Com supressor usa o
   * arquivo de tiro abafado. Espacializado em 3D quando vem de outro atirador.
   */
  public playGunshot(
    category: WeaponCategory,
    suppressed: boolean,
    distance = 0,
    worldPos?: SpatialVec3,
    weaponId?: string
  ): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (!Number.isFinite(distance)) distance = 0;
    if (!isFinitePos(worldPos)) worldPos = undefined;

    const maxRange = category === 'sniper' ? 380 : category === 'shotgun' ? 250 : 230;
    if (distance > maxRange) return;
    const isSpatial = Boolean(worldPos && distance > 1.8);
    if (!this.takeVoice(distance, 2)) return;

    const weaponKey = weaponId ? `gun_${weaponId}` : '';
    const keys = suppressed
      ? ['gun_suppressed', weaponKey, `gun_${category}`, 'gunshot']
      : [weaponKey, `gun_${category}`, 'gunshot'];
    const playKeys = keys.filter((k) => k.length > 0);

    // Tiro local audível sem estourar; tiro de terceiro cai pelo Panner 3D.
    const vol = isSpatial ? 1 : 0.45 * Math.max(0.05, 1 - distance / maxRange);
    const ok = this.playSample(playKeys, {
      volume: suppressed ? vol * 0.55 : vol * 0.9,
      rate: suppressed ? 0.94 + Math.random() * 0.08 : 0.96 + Math.random() * 0.08,
      worldPos: isSpatial ? worldPos : undefined,
      refDistance: category === 'sniper' ? 18 : 11,
      maxDistance: maxRange,
      rolloff: category === 'sniper' ? 0.9 : 1.15,
    });
    void ok;
  }

  /** Passos do jogador local (baixos, sem abafar os inimigos). */
  public playFootstep(surface: SurfaceType, running: boolean): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const key = SURFACE_SOUND[surface] ?? 'footstep';
    // Passos próprios bem suaves para não abafar o resto do áudio.
    const soft = surface === 'sand' ? 0.72 : 1;
    this.playSample([key, 'footstep'], {
      volume: (running ? 0.06 : 0.04) * soft,
      rate: 0.92 + Math.random() * 0.16,
    });
  }

  /** Passos 3D de inimigos/bots próximos. */
  public playEnemyFootstep(
    worldPos: SpatialVec3,
    surface: SurfaceType,
    running: boolean,
    distance: number
  ): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (!isFinitePos(worldPos)) return;
    if (!Number.isFinite(distance)) distance = this.spatialDistance(worldPos);
    if (distance > 38) return;
    if (!this.takeVoice(distance)) return;
    const key = SURFACE_SOUND[surface] ?? 'footstep';
    const soft = surface === 'sand' ? 0.8 : 1;
    this.playSample([key, 'footstep'], {
      volume: (running ? 0.3 : 0.22) * soft,
      rate: 0.9 + Math.random() * 0.18,
      worldPos,
      refDistance: 4.2,
      maxDistance: 42,
      rolloff: 1.62,
    });
  }

  public playHitmarker(headshot: boolean, kill: boolean): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(kill ? ['hitmarker_kill', 'hitmarker'] : ['hitmarker'], {
      volume: kill ? (headshot ? 1 : 0.9) : headshot ? 0.6 : 0.5,
      rate: headshot ? 1.08 : 1,
    });
  }

  /** Recarga: som real de recarga (variante por arma quando informada). */
  public playReload(duration = 2.2, weaponId?: string): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const keys = weaponId && weaponId.includes('shotgun') ? ['reload_shotgun', 'reload'] : ['reload', 'reload_pistol'];
    const rate = Math.max(0.75, Math.min(1.25, 2.0 / Math.max(0.6, duration)));
    this.playSample(keys, { volume: 0.7, rate });
  }

  public playPickup(isArmor = false): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['pickup', 'cash'], { volume: 0.4, rate: isArmor ? 0.88 : 1 });
  }

  public playHealComplete(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['heal'], { volume: 0.65 });
  }

  /** Explosão real com espacialização 3D. */
  public playExplosion(distance = 0, worldPos?: SpatialVec3): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (!Number.isFinite(distance)) distance = 0;
    if (!isFinitePos(worldPos)) worldPos = undefined;
    const maxDist = 260;
    if (distance > maxDist) return;
    const isSpatial = Boolean(worldPos && distance > 2.0);
    if (!this.takeVoice(distance, 3)) return;
    this.playSample(['explosion'], {
      volume: isSpatial ? 0.85 : 0.65 * Math.max(0.02, 1 - distance / maxDist),
      rate: 0.95 + Math.random() * 0.1,
      worldPos: isSpatial ? worldPos : undefined,
      refDistance: 18,
      maxDistance: maxDist,
      rolloff: 0.88,
    });
  }

  public playSmokeHiss(distance = 0, worldPos?: SpatialVec3): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (distance > 110) return;
    const isSpatial = Boolean(worldPos && distance > 1.5);
    const atten = isSpatial ? Math.max(0.22, 1 - distance / 130) : Math.max(0.02, 1 - distance / 110);
    this.playSample(['smoke'], {
      volume: isSpatial ? 1 : atten,
      worldPos: isSpatial ? worldPos : undefined,
      refDistance: 8,
      maxDistance: 115,
      rolloff: 1.2,
    });
  }

  public playMolotovBreak(distance = 0, worldPos?: SpatialVec3): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (distance > 110) return;
    if (!this.takeVoice(distance)) return;
    const isSpatial = Boolean(worldPos && distance > 1.5);
    const atten = isSpatial ? Math.max(0.22, 1 - distance / 130) : Math.max(0.02, 1 - distance / 110);
    this.playSample(['molotov'], {
      volume: isSpatial ? 1 : atten,
      worldPos: isSpatial ? worldPos : undefined,
      refDistance: 9,
      maxDistance: 115,
      rolloff: 1.2,
    });
  }

  /** Som 3D de criaturas e animais (usa as gravações de cada espécie). */
  public playCreatureSound(
    kind: 'growl' | 'attack',
    worldPos: SpatialVec3,
    distance: number,
    isMonster: boolean,
    species?: string
  ): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (distance > 58) return;
    const now = this.ctx.currentTime;
    if (kind === 'growl' && now - this.lastCreatureSoundTime < 2.0) return;
    void isMonster;
    const speciesKey =
      species === 'lion'
        ? 'lion'
        : species === 'bear'
          ? 'bear'
          : species === 'stalker'
            ? 'monster_small'
            : species === 'colossus'
              ? 'monster_big'
              : species === 'dog'
                ? 'wolf'
                : undefined;
    const keys = [
      speciesKey,
      kind === 'attack' ? 'creature_attack' : 'creature_growl',
      'creature',
    ].filter((k): k is string => !!k);
    if (!this.takeVoice(distance)) return;
    this.lastCreatureSoundTime = now;
    this.playSample(keys, {
      worldPos,
      refDistance: 7,
      maxDistance: 62,
      rolloff: 1.3,
      volume: 0.85,
      fadeIn: 0.04,
      fadeOut: 0.18,
    });
  }

  /** Sons do Boss (Guardião da Floresta) a partir dos arquivos reais. */
  public playBossSound(
    kind: 'voice' | 'attack' | 'finish',
    worldPos?: SpatialVec3,
    distance = 0
  ): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (kind === 'finish') {
      this.playSample(['boss_finish'], { volume: 0.7, fadeIn: 0.06, fadeOut: 0.24 });
      return;
    }
    if (now - this.lastBossVoiceTime < (kind === 'attack' ? 0.35 : 0.85)) return;
    const pos = worldPos && isFinitePos(worldPos) ? worldPos : undefined;
    if (kind === 'attack') {
      if (distance > 70) return;
      this.lastBossVoiceTime = now;
      this.playSample(['boss_attack'], {
        worldPos: pos,
        refDistance: 10,
        maxDistance: 90,
        rolloff: 1.05,
        volume: 0.8,
        fadeIn: 0.04,
        fadeOut: 0.18,
      });
      return;
    }
    if (distance > 120) return;
    const key =
      distance > 40
        ? 'boss_far'
        : distance > 16
          ? 'boss_mid'
          : Math.random() < 0.5
            ? 'boss_near_1'
            : 'boss_near_2';
    this.lastBossVoiceTime = now;
    this.playSample([key], {
      worldPos: pos,
      refDistance: 12,
      maxDistance: 130,
      rolloff: 0.9,
      volume: 0.75,
      fadeIn: 0.08,
      fadeOut: 0.28,
    });
  }

  /** Coração em loop (arquivo real). */
  public startHeartbeat(): void {
    this.init();
    if (this.heartbeatSource) return;
    this.heartbeatWanted = true;
    this.tryStartHeartbeat();
  }

  private tryStartHeartbeat(): void {
    if (!this.ctx || !this.sfxGain || this.heartbeatSource) return;
    const buffer = this.buffers.get('heartbeat');
    if (!buffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const g = this.ctx.createGain();
      g.gain.value = 0.8 * this.ambientVol;
      src.connect(g);
      g.connect(this.loopGain ?? this.sfxGain);
      src.start();
      this.heartbeatSource = src;
      this.heartbeatGain = g;
    } catch {
      // ignore
    }
  }

  public stopHeartbeat(): void {
    this.heartbeatWanted = false;
    if (this.heartbeatSource) {
      try { this.heartbeatSource.stop(); } catch { /* ignore */ }
      try { this.heartbeatSource.disconnect(); } catch { /* ignore */ }
      this.heartbeatSource = null;
    }
    if (this.heartbeatGain) {
      try { this.heartbeatGain.disconnect(); } catch { /* ignore */ }
      this.heartbeatGain = null;
    }
  }

  /** Som do helicóptero em loop real (usado quando o jogador pilota). */
  public startHelicopterLoop(): void {
    this.init();
    if (this.helicopterSource) return;
    this.helicopterWanted = true;
    this.tryStartHelicopter();
  }

  private tryStartHelicopter(): void {
    if (!this.ctx || !this.sfxGain || this.helicopterSource) return;
    const buffer = this.buffers.get('helicopter') ?? this.buffers.get('vehicle_helicopter');
    if (!buffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2000;
      const g = this.ctx.createGain();
      const now = this.ctx.currentTime;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.4 * this.vehiclesVol, now + 0.8);
      src.connect(lp);
      lp.connect(g);
      g.connect(this.loopGain ?? this.sfxGain);
      src.start();
      this.helicopterSource = src;
      this.helicopterGain = g;
    } catch {
      this.helicopterSource = null;
      this.helicopterGain = null;
    }
  }

  public stopHelicopterLoop(): void {
    this.helicopterWanted = false;
    if (this.helicopterSource && this.helicopterGain && this.ctx) {
      const src = this.helicopterSource;
      const g = this.helicopterGain;
      const now = this.ctx.currentTime;
      try {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
      } catch { /* ignore */ }
      try { src.stop(now + 0.65); } catch { /* ignore */ }
      const cleanup = () => {
        try { src.disconnect(); } catch { /* ignore */ }
        try { g.disconnect(); } catch { /* ignore */ }
        if (this.helicopterSource === src) {
          this.helicopterSource = null;
          this.helicopterGain = null;
        }
      };
      try { src.onended = cleanup; } catch { setTimeout(cleanup, 700); }
    }
  }

  // ---------- Músicas de ambiente (arquivos reais em loop) ----------
  private tryStartMenuMusic(): boolean {
    if (!this.ctx || !this.musicGain || this.musicSource) return !!this.musicSource;
    const buffer = this.buffers.get('menu_music');
    if (!buffer) return false;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(this.menuMusicGain!);
      src.start();
      this.musicSource = src;
      return true;
    } catch {
      return false;
    }
  }

  public startMenuMusic(): void {
    this.init();
    if (this.musicSource) return;
    this.menuMusicWanted = true;
    this.tryStartMenuMusic();
  }

  public stopMenuMusic(): void {
    this.menuMusicWanted = false;
    if (this.musicSource) {
      try { this.musicSource.stop(); } catch { /* ignore */ }
      try { this.musicSource.disconnect(); } catch { /* ignore */ }
      this.musicSource = null;
    }
  }

  private tryStartMusicLoop(key: string): void {
    if (!this.ctx || !this.musicGain || this.musicLoops.has(key)) return;
    const buffer = this.buffers.get(key);
    if (!buffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const g = this.ctx.createGain();
      g.gain.value = 0.55;
      src.connect(g);
      g.connect(this.musicGain);
      src.start();
      this.musicLoops.set(key, { src, gain: g });
    } catch {
      // ignore
    }
  }

  private startMusicLoop(key: string): void {
    this.init();
    this.musicWanted.add(key);
    this.tryStartMusicLoop(key);
  }

  private stopMusicLoop(key: string): void {
    this.musicWanted.delete(key);
    const loop = this.musicLoops.get(key);
    if (!loop) return;
    this.musicLoops.delete(key);
    try { loop.src.stop(); } catch { /* ignore */ }
    try { loop.src.disconnect(); } catch { /* ignore */ }
    try { loop.gain.disconnect(); } catch { /* ignore */ }
  }

  public startForestMusic(): void {
    this.startMusicLoop('forest_music');
  }
  public stopForestMusic(): void {
    this.stopMusicLoop('forest_music');
  }
  public startMountainMusic(): void {
    this.startMusicLoop('mountain_music');
  }
  public stopMountainMusic(): void {
    this.stopMusicLoop('mountain_music');
  }
  public startFieldsMusic(): void {
    this.startMusicLoop('fields_music');
  }
  public stopFieldsMusic(): void {
    this.stopMusicLoop('fields_music');
  }
  public startRefineryMusic(): void {
    this.startMusicLoop('refinery_music');
  }
  public stopRefineryMusic(): void {
    this.stopMusicLoop('refinery_music');
  }

  // ---------- Ações do jogador ----------
  public playSlide(surface: SurfaceType = 'concrete'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    void surface;
    this.playSample(['slide'], { volume: 0.05, rate: 0.94 + Math.random() * 0.12 });
  }

  public playLandingImpact(surface: SurfaceType, intensity = 0.5): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const power = Math.max(0.2, Math.min(1, intensity));
    const keys = surface === 'water' ? ['footstep_water', 'landing'] : ['landing'];
    this.playSample(keys, { volume: power * 0.75 });
  }

  public playVault(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['vault'], { volume: 0.6, rate: 0.95 + Math.random() * 0.1 });
  }

  public playWeaponSwitch(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['weapon_switch'], { volume: 0.65 });
  }

  public playGrenadeThrow(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['grenade_throw'], { volume: 0.65 });
  }

  public playChestOpen(
    rarity: 'common' | 'rare' | 'epic' | 'legendary' = 'common',
    worldPos?: SpatialVec3,
    distance = 0
  ): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const rate = rarity === 'legendary' ? 1.12 : rarity === 'epic' ? 1.07 : rarity === 'rare' ? 1.03 : 1;
    this.playSample(['chest_open'], {
      volume: 0.4,
      rate,
      worldPos: worldPos && distance > 1.5 ? worldPos : undefined,
      refDistance: 6,
      maxDistance: 48,
      rolloff: 1.5,
    });
  }

  public playCashPickup(worldPos?: SpatialVec3, distance = 0): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['cash'], {
      volume: 0.4,
      rate: 0.96 + Math.random() * 0.08,
      worldPos: worldPos && distance > 1.5 ? worldPos : undefined,
      refDistance: 4.5,
      maxDistance: 42,
      rolloff: 1.65,
    });
  }

  public playArmorBreak(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['armor_break'], { volume: 0.7 });
  }

  public playBulletImpact(surface: SurfaceType, worldPos: SpatialVec3, distance: number): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (distance > 62) return;
    if (!this.takeVoice(distance)) return;
    const key =
      surface === 'metal'
        ? 'bullet_impact_metal'
        : surface === 'wood'
          ? 'bullet_impact_wood'
          : surface === 'grass' || surface === 'sand' || surface === 'water'
            ? 'bullet_impact_soft'
            : 'bullet_impact';
    this.playSample([key, 'bullet_impact'], {
      volume: 0.65,
      rate: 0.94 + Math.random() * 0.12,
      worldPos,
      refDistance: 3.2,
      maxDistance: 64,
      rolloff: 1.85,
    });
  }

  public playBodyFall(worldPos: SpatialVec3, distance: number, heavy = false): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (distance > 55) return;
    if (!this.takeVoice(distance)) return;
    this.playSample(['body_fall'], {
      volume: heavy ? 0.85 : 0.65,
      worldPos,
      refDistance: 3.6,
      maxDistance: 58,
      rolloff: 1.7,
    });
  }

  public playGrapple(isTree = false, distance = 0, worldPos?: SpatialVec3): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    if (distance > 115) return;
    void isTree;
    const isSpatial = Boolean(worldPos && distance > 2.0);
    const atten = isSpatial ? Math.max(0.22, 1 - distance / 130) : Math.max(0.08, 1 - distance / 115);
    this.playSample(['grapple'], {
      volume: isSpatial ? 0.8 : atten * 0.75,
      worldPos: isSpatial ? worldPos : undefined,
      refDistance: 10,
      maxDistance: 120,
      rolloff: 1.15,
    });
  }

  public playFlashbangRing(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['flashbang'], { volume: 0.65 });
  }

  /** Som próprio de morte por atropelamento (impacto pesado de veículo). */
  public playDeathByRoadkill(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['death_roadkill', 'body_fall'], { volume: 0.85, fadeOut: 0.18 });
  }

  /** Som próprio de morte por queda de altura (vento + impacto no chão). */
  public playDeathByFall(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['death_fall', 'body_fall'], { volume: 0.85, fadeOut: 0.18 });
  }

  public playDamageTaken(isGas = false): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['damage'], {
      volume: isGas ? 0.17 : 0.26,
      rate: isGas ? 0.75 : 0.9,
    });
  }

  /**
   * Motor contínuo do veículo do jogador: loop real do veículo (`vehicle_<tipo>`)
   * com volume e rotação (playbackRate) seguindo a velocidade.
   */
  public updateVehicleEngine(
    active: boolean,
    speedRatio: number,
    isHelicopter = false,
    vehicleKey?: string
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    if (this.muted) active = false;
    const now = this.ctx.currentTime;
    const desiredKey = vehicleKey
      ? `vehicle_${vehicleKey}`
      : isHelicopter
        ? 'vehicle_helicopter'
        : this.vehicleKey || 'vehicle_jeep';

    if (active && (!this.vehicleSrc || this.vehicleKey !== desiredKey)) {
      this.stopVehicleEngine();
      const buffer = this.buffers.get(desiredKey) ?? this.buffers.get('vehicle_jeep');
      if (buffer) {
        try {
          const src = this.ctx.createBufferSource();
          src.buffer = buffer;
          src.loop = true;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.value = 900;
          const g = this.ctx.createGain();
          g.gain.value = 0.0001;
          src.connect(filter);
          filter.connect(g);
          g.connect(this.loopGain ?? this.sfxGain);
          src.start();
          this.vehicleSrc = src;
          this.vehicleFilter = filter;
          this.vehicleGain = g;
          this.vehicleKey = desiredKey;
        } catch {
          // ignore
        }
      }
    }

    if (!this.vehicleSrc || !this.vehicleGain || !this.vehicleFilter) return;
    if (active) {
      const clamped = Math.max(0, Math.min(1.15, speedRatio));
      const isHeli = desiredKey === 'vehicle_helicopter';
      const rate = isHeli ? 0.85 + clamped * 0.35 : 0.72 + clamped * 0.8;
      // Motor de carro mais presente: volume alto mesmo em marcha lenta.
      const baseGain = isHeli ? 0.7 + clamped * 0.25 : 0.95 + clamped * 0.35;
      const gain = Math.min(1.6, baseGain) * this.vehiclesVol;
      this.vehicleSrc.playbackRate.setTargetAtTime(rate, now, 0.09);
      // Filtro aberto para o ronco do motor sair também em alto-falantes pequenos
      this.vehicleFilter.frequency.setTargetAtTime(2400 + clamped * 6000, now, 0.1);
      this.vehicleGain.gain.setTargetAtTime(gain, now, 0.08);
    } else {
      this.vehicleGain.gain.setTargetAtTime(0.0001, now, 0.12);
    }
  }

  private stopVehicleEngine(): void {
    const src = this.vehicleSrc;
    const g = this.vehicleGain;
    const f = this.vehicleFilter;
    this.vehicleSrc = null;
    this.vehicleFilter = null;
    this.vehicleGain = null;
    this.vehicleKey = '';
    if (src && g && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        g.gain.cancelScheduledValues(now);
        g.gain.setTargetAtTime(0.0001, now, 0.04);
        src.stop(now + 0.2);
        src.onended = () => {
          try { src.disconnect(); } catch { /* ignore */ }
          try { g.disconnect(); } catch { /* ignore */ }
          try { f?.disconnect(); } catch { /* ignore */ }
        };
        return;
      } catch { /* ignore */ }
    }
    try { src?.stop(); } catch { /* ignore */ }
    try { src?.disconnect(); } catch { /* ignore */ }
    try { f?.disconnect(); } catch { /* ignore */ }
    try { g?.disconnect(); } catch { /* ignore */ }
  }

  /** Motor real do Avião Inicial em loop 3D (dentro do avião ou no céu). */
  public updatePlaneEngine(
    active: boolean,
    worldPos?: SpatialVec3,
    playerPos?: SpatialVec3,
    insidePlane = false
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    if (this.muted) active = false;
    const now = this.ctx.currentTime;
    if (active && !this.planeSrc) this.tryStartPlaneEngine();
    if (!this.planeSrc || !this.planeGain || !this.planeFilter) return;

    if (!active || !worldPos) {
      this.planeGain.gain.setTargetAtTime(0.0001, now, 0.22);
      return;
    }
    const refPos = playerPos ?? this.listenerPos;
    const dist = insidePlane
      ? 0
      : Math.hypot(worldPos.x - refPos.x, worldPos.y - refPos.y, worldPos.z - refPos.z);

    if (this.planePanner) {
      // Dentro do avião o som fica centralizado na câmera/ouvinte (não gira com a câmera).
      const px = insidePlane ? this.listenerPos.x : worldPos.x;
      const py = insidePlane ? this.listenerPos.y : worldPos.y;
      const pz = insidePlane ? this.listenerPos.z : worldPos.z;
      if (this.planePanner.positionX) {
        this.planePanner.positionX.setTargetAtTime(px, now, 0.04);
        this.planePanner.positionY.setTargetAtTime(py, now, 0.04);
        this.planePanner.positionZ.setTargetAtTime(pz, now, 0.04);
      } else if (typeof this.planePanner.setPosition === 'function') {
        this.planePanner.setPosition(px, py, pz);
      }
    }

    if (insidePlane) {
      this.planeFilter.frequency.setTargetAtTime(1500, now, 0.1);
      this.planeSrc.playbackRate.setTargetAtTime(1, now, 0.1);
      this.planeGain.gain.setTargetAtTime(0.7 * this.planeVol, now, 0.16);
    } else {
      const atten = Math.max(0, 1 - dist / 950);
      const shaped = atten * atten;
      if (shaped <= 0.002) {
        this.planeGain.gain.setTargetAtTime(0.0001, now, 0.18);
        return;
      }
      this.planeFilter.frequency.setTargetAtTime(300 + shaped * 1400, now, 0.12);
      this.planeSrc.playbackRate.setTargetAtTime(0.9 + shaped * 0.1, now, 0.12);
      this.planeGain.gain.setTargetAtTime(0.75 * shaped * this.planeVol, now, 0.14);
    }
  }

  private tryStartPlaneEngine(): void {
    if (!this.ctx || !this.sfxGain || this.planeSrc) return;
    const buffer = this.buffers.get('plane_engine');
    if (!buffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      const g = this.ctx.createGain();
      g.gain.value = 0.0001;
      src.connect(filter);
      filter.connect(g);
      try {
        const panner = this.ctx.createPanner();
        panner.panningModel = this.lowCostMode ? 'equalpower' : 'HRTF';
        panner.distanceModel = 'linear';
        panner.refDistance = 90;
        panner.maxDistance = 1200;
        panner.rolloffFactor = 0.65;
        g.connect(panner);
        panner.connect(this.loopGain ?? this.sfxGain);
        this.planePanner = panner;
      } catch {
        g.connect(this.loopGain ?? this.sfxGain);
        this.planePanner = null;
      }
      src.start();
      this.planeSrc = src;
      this.planeFilter = filter;
      this.planeGain = g;
    } catch {
      // ignore
    }
  }

  public playPlaneJump(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['plane_jump'], { volume: 0.65 });
  }

  public playParachuteOpen(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['parachute'], { volume: 0.65 });
  }

  /** Avião do Drop chegando (gravação real espacializada). */
  public playAirdropIncoming(dropPos: SpatialVec3, playerPos?: SpatialVec3): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    void playerPos;
    this.playSample(['airdrop_incoming'], {
      volume: 1,
      worldPos: dropPos,
      refDistance: 65,
      maxDistance: 1600,
      rolloff: 0.65,
    });
  }

  /** Vento do Drop descendo em loop 3D (arquivo real). */
  public updateAirdropDescent(
    active: boolean,
    dropPos?: SpatialVec3,
    playerPos?: SpatialVec3,
    delta = 0.016
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    void delta;
    if (this.muted) active = false;
    const now = this.ctx.currentTime;
    if (active && !this.dropSrc) this.tryStartDropWind();
    if (!this.dropSrc || !this.dropGain) return;
    if (!active || !dropPos) {
      this.dropGain.gain.setTargetAtTime(0.0001, now, 0.16);
      return;
    }
    const refPos = playerPos ?? this.listenerPos;
    const dist = Math.hypot(dropPos.x - refPos.x, dropPos.y - refPos.y, dropPos.z - refPos.z);
    if (dist > 340) {
      this.dropGain.gain.setTargetAtTime(0.0001, now, 0.16);
      return;
    }
    if (this.dropPanner) {
      if (this.dropPanner.positionX) {
        this.dropPanner.positionX.setTargetAtTime(dropPos.x, now, 0.04);
        this.dropPanner.positionY.setTargetAtTime(dropPos.y, now, 0.04);
        this.dropPanner.positionZ.setTargetAtTime(dropPos.z, now, 0.04);
      } else if (typeof this.dropPanner.setPosition === 'function') {
        this.dropPanner.setPosition(dropPos.x, dropPos.y, dropPos.z);
      }
    }
    const atten = Math.max(0, 1 - dist / 340);
    this.dropGain.gain.setTargetAtTime(0.32 * atten * this.planeVol, now, 0.1);
  }

  private tryStartDropWind(): void {
    if (!this.ctx || !this.sfxGain || this.dropSrc) return;
    const buffer = this.buffers.get('airdrop_descent');
    if (!buffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const g = this.ctx.createGain();
      g.gain.value = 0.0001;
      src.connect(g);
      try {
        const panner = this.ctx.createPanner();
        panner.panningModel = 'equalpower';
        panner.distanceModel = 'inverse';
        panner.refDistance = 18;
        panner.maxDistance = 360;
        panner.rolloffFactor = 1.1;
        g.connect(panner);
        panner.connect(this.loopGain ?? this.sfxGain);
        this.dropPanner = panner;
      } catch {
        g.connect(this.loopGain ?? this.sfxGain);
        this.dropPanner = null;
      }
      src.start();
      this.dropSrc = src;
      this.dropGain = g;
    } catch {
      // ignore
    }
  }

  public playAirdropLanded(dropPos: SpatialVec3, playerPos?: SpatialVec3): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const refPos = playerPos ?? this.listenerPos;
    const dist = Math.hypot(dropPos.x - refPos.x, dropPos.y - refPos.y, dropPos.z - refPos.z);
    if (dist > 480) return;
    this.playSample(['airdrop_landed'], {
      volume: 0.85,
      worldPos: dropPos,
      refDistance: 20,
      maxDistance: 480,
      rolloff: 0.95,
    });
  }

  public playNukeSiren(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['nuke_siren'], { volume: 0.8 });
  }

  public playNukeExplosion(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['nuke_explosion'], { volume: 0.9 });
  }

  public playKnifeSlash(hitTarget = false): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['knife', 'gun_combat_knife'], {
      volume: hitTarget ? 0.75 : 0.65,
      rate: 0.95 + Math.random() * 0.1,
    });
  }

  public playRepair(): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    this.playSample(['repair'], { volume: 0.65 });
  }

  /**
   * Atualiza loops 3D que seguem objetos móveis (motores de veículos remotos e
   * aviões de airdrop). Cada item ativo mantém um PannerNode preso à sua posição
   * real; quem sai da lista tem fade-out e é removido.
   */
  public updateSpatialLoops(states: SpatialLoopState[]): void {
    if (!this.ctx || !this.loopGain) return;
    const now = this.ctx.currentTime;
    const seen = this.spatialLoopSeen;
    seen.clear();
    for (let i = 0; i < states.length; i++) {
      const st = states[i];
      if (!Number.isFinite(st.x) || !Number.isFinite(st.y) || !Number.isFinite(st.z)) continue;
      seen.add(st.id);
      let loop = this.spatialLoops.get(st.id);
      if (loop && (loop.key !== st.key || loop.stopAt !== null)) {
        this.releaseSpatialLoop(st.id, 0.05);
        loop = undefined;
      }
      if (!loop) {
        const buffer = this.buffers.get(st.key);
        if (!buffer) continue;
        try {
          const src = this.ctx.createBufferSource();
          src.buffer = buffer;
          src.loop = true;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.value = st.filterFreq ?? 2200;
          const gain = this.ctx.createGain();
          gain.gain.value = 0.0001;
          const panner = this.ctx.createPanner();
          panner.panningModel = this.lowCostMode ? 'equalpower' : 'HRTF';
          panner.distanceModel = 'inverse';
          panner.refDistance = Math.max(2, st.refDistance ?? 9);
          panner.maxDistance = st.maxDistance ?? 220;
          panner.rolloffFactor = st.rolloff ?? 1.25;
          if (panner.positionX) {
            panner.positionX.setValueAtTime(st.x, now);
            panner.positionY.setValueAtTime(st.y, now);
            panner.positionZ.setValueAtTime(st.z, now);
          } else if (typeof panner.setPosition === 'function') {
            panner.setPosition(st.x, st.y, st.z);
          }
          src.connect(filter);
          filter.connect(gain);
          gain.connect(panner);
          panner.connect(this.loopGain);
          src.start();
          loop = { key: st.key, src, filter, gain, panner, stopAt: null };
          this.spatialLoops.set(st.id, loop);
        } catch {
          continue;
        }
      }
      loop.stopAt = null;
      const speed = Math.max(0, Math.min(1, st.speedRatio ?? 0.65));
      const maxGain = st.maxGain ?? 0.5;
      const targetGain = maxGain * (0.32 + speed * 0.68) * this.categoryMultiplier(this.soundCategory(st.key));
      const rate = st.fixedPitch ? 1 : 0.74 + speed * 0.72;
      loop.gain.gain.setTargetAtTime(targetGain, now, 0.12);
      loop.src.playbackRate.setTargetAtTime(rate, now, 0.1);
      loop.filter.frequency.setTargetAtTime((st.filterFreq ?? 2200) * (0.7 + speed * 0.6), now, 0.12);
      if (loop.panner.positionX) {
        loop.panner.positionX.setTargetAtTime(st.x, now, 0.05);
        loop.panner.positionY.setTargetAtTime(st.y, now, 0.05);
        loop.panner.positionZ.setTargetAtTime(st.z, now, 0.05);
      } else if (typeof loop.panner.setPosition === 'function') {
        loop.panner.setPosition(st.x, st.y, st.z);
      }
    }
    const deadIds = this.spatialLoopDead;
    deadIds.length = 0;
    this.spatialLoops.forEach((loop, id) => {
      if (seen.has(id)) return;
      if (loop.stopAt === null) {
        loop.stopAt = now + 0.5;
        loop.gain.gain.setTargetAtTime(0.0001, now, 0.12);
        try { loop.src.stop(now + 0.55); } catch { /* ignore */ }
      } else if (now > loop.stopAt) {
        deadIds.push(id);
      }
    });
    for (let i = 0; i < deadIds.length; i++) {
      const loop = this.spatialLoops.get(deadIds[i]);
      this.spatialLoops.delete(deadIds[i]);
      if (!loop) continue;
      try { loop.src.disconnect(); } catch { /* ignore */ }
      try { loop.filter.disconnect(); } catch { /* ignore */ }
      try { loop.gain.disconnect(); } catch { /* ignore */ }
      try { loop.panner.disconnect(); } catch { /* ignore */ }
    }
  }

  private releaseSpatialLoop(id: string, fade = 0.08): void {
    const loop = this.spatialLoops.get(id);
    if (!loop || !this.ctx) return;
    this.spatialLoops.delete(id);
    const now = this.ctx.currentTime;
    try {
      loop.gain.gain.cancelScheduledValues(now);
      loop.gain.gain.setTargetAtTime(0.0001, now, fade);
      loop.src.stop(now + fade * 4);
    } catch { /* ignore */ }
    const src = loop.src;
    const cleanup = () => {
      try { src.disconnect(); } catch { /* ignore */ }
      try { loop.filter.disconnect(); } catch { /* ignore */ }
      try { loop.gain.disconnect(); } catch { /* ignore */ }
      try { loop.panner.disconnect(); } catch { /* ignore */ }
    };
    try { src.onended = cleanup; } catch { setTimeout(cleanup, 600); }
  }

  /** Para todos os loops 3D móveis (fim de partida, lobby, descarte). */
  public stopSpatialLoops(): void {
    for (const id of Array.from(this.spatialLoops.keys())) this.releaseSpatialLoop(id, 0.08);
  }

  public dispose(): void {
    this.stopMenuMusic();
    for (const key of Array.from(this.musicLoops.keys())) this.stopMusicLoop(key);
    this.stopHeartbeat();
    this.stopHelicopterLoop();
    this.stopVehicleEngine();
    this.stopSpatialLoops();
    try {
      this.planeSrc?.stop();
      this.planeSrc?.disconnect();
      this.dropSrc?.stop();
      this.dropSrc?.disconnect();
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.planeSrc = null;
    this.dropSrc = null;
    this.ctx = null;
  }
}
