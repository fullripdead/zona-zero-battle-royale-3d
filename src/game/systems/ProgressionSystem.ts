import { DEFAULT_CUSTOM_CAMO, DEFAULT_CUSTOM_SKIN, OPERATOR_SKINS, WEAPON_CAMOS } from '../constants';
import { getDeviceProfile } from '../deviceProfile';
import { CareerProgression, GameSettings, GraphicsQuality } from '../types';

const PROGRESSION_KEY = 'zonazero_career_v1';
const SETTINGS_KEY = 'zonazero_settings_v3';
const LEGACY_SETTINGS_KEY = 'zonazero_settings_v2';

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1.0,
  adsSensitivity: 1.0,
  scopeSensitivity: 0.95,
  aimSensitivityMaster: 1.0,
  opticSensitivity: {},
  mobileGyroOpticSensitivity: {},
  masterVolume: 0.75,
  sfxVolume: 0.85,
  musicVolume: 0.06,
  footstepsVolume: 1.0,
  weaponsVolume: 1.0,
  vehiclesVolume: 1.0,
  planeVolume: 1.0,
  explosionsVolume: 1.0,
  ambientVolume: 1.0,
  uiVolume: 1.0,
  graphicsQuality: 'high',
  timeOfDay: 'afternoon',
  bloomEnabled: false,
  ssaoEnabled: false,
  aaEnabled: false,
  dofEnabled: false,
  motionBlurEnabled: false,
  colorGradingEnabled: false,
  waterEffectsEnabled: true,
  windEnabled: true,
  dynamicWeather: true,
  debugPanel: false,
  fov: 78,
  showFps: true,
  friendlyFire: false,
  thirdPersonDefault: false,
  renderScale: 1.0,
  shadowQuality: 'medium',
  viewDistance: 'far',
  particleQuality: 'high',
  fpsLimit: 0,
  adaptivePerformance: true,
  touchControlsMode: 'auto',
  touchSensitivity: 1.15,
  mobileAdsSensitivity: 0.78,
  mobileAdsMode: 'toggle',
  mobileQuickScopeFire: false,
  mobileJoystickMode: 'floating',
  mobileAutoSprint: true,
  mobileAimAssist: true,
  mobileAimAcceleration: 0.35,
  mobileJoystickDeadzone: 0.12,
  mobileVibration: true,
  autoFireMobile: false,
  gamepadEnabled: true,
  gamepadSensitivity: 1.0,
  gamepadDeadzone: 0.16,
  gamepadAimAssist: true,
};

/** Aplica um preset gráfico completo (Desempenho Extremo / Baixo / Médio / Alto / Ultra) mantendo controles do usuário */
export function applyGraphicsPreset(current: GameSettings, quality: GraphicsQuality): GameSettings {
  if (quality === 'potato') {
    return {
      ...current,
      graphicsQuality: quality,
      renderScale: 0.7,
      shadowQuality: 'off',
      viewDistance: 'near',
      particleQuality: 'low',
      fpsLimit: 0,
      bloomEnabled: false,
      ssaoEnabled: false,
      aaEnabled: false,
      dofEnabled: false,
      motionBlurEnabled: false,
      colorGradingEnabled: false,
      waterEffectsEnabled: false,
      windEnabled: false,
      adaptivePerformance: true,
    };
  }
  if (quality === 'low') {
    return {
      ...current,
      graphicsQuality: quality,
      renderScale: 0.8,
      shadowQuality: 'off',
      viewDistance: 'medium',
      particleQuality: 'low',
      fpsLimit: 0,
      bloomEnabled: false,
      ssaoEnabled: false,
      aaEnabled: false,
      dofEnabled: false,
      motionBlurEnabled: false,
      colorGradingEnabled: false,
      waterEffectsEnabled: false,
      windEnabled: false,
    };
  }
  if (quality === 'medium') {
    return {
      ...current,
      graphicsQuality: quality,
      renderScale: 0.9,
      shadowQuality: 'low',
      viewDistance: 'medium',
      particleQuality: 'medium',
      fpsLimit: 0,
      bloomEnabled: false,
      ssaoEnabled: false,
      aaEnabled: false,
      dofEnabled: false,
      motionBlurEnabled: false,
      colorGradingEnabled: false,
      waterEffectsEnabled: true,
      windEnabled: true,
    };
  }
  if (quality === 'high') {
    return {
      ...current,
      graphicsQuality: quality,
      renderScale: 1.0,
      shadowQuality: 'medium',
      viewDistance: 'far',
      particleQuality: 'high',
      fpsLimit: 0,
      bloomEnabled: false,
      ssaoEnabled: false,
      aaEnabled: false,
      dofEnabled: false,
      motionBlurEnabled: false,
      colorGradingEnabled: true,
      waterEffectsEnabled: true,
      windEnabled: true,
    };
  }
  // ultra
  return {
    ...current,
    graphicsQuality: quality,
    renderScale: 1.0,
    shadowQuality: 'high',
    viewDistance: 'ultra',
    particleQuality: 'high',
    fpsLimit: 0,
    bloomEnabled: false,
    ssaoEnabled: false,
    aaEnabled: false,
    dofEnabled: false,
    motionBlurEnabled: false,
    colorGradingEnabled: true,
    waterEffectsEnabled: true,
    windEnabled: true,
  };
}

export const DEFAULT_CAREER: CareerProgression = {
  playerName: 'Operador_Zero',
  xp: 0,
  level: 1,
  kills: 0,
  wins: 0,
  matches: 0,
  damageDealt: 0,
  selectedSkinId: OPERATOR_SKINS[0].id,
  selectedCamoId: WEAPON_CAMOS[0].id,
  customSkinPrimary: DEFAULT_CUSTOM_SKIN.primary,
  customSkinSecondary: DEFAULT_CUSTOM_SKIN.secondary,
  customSkinAccent: DEFAULT_CUSTOM_SKIN.accent,
  customCamoColor: DEFAULT_CUSTOM_CAMO.color,
  customCamoMetalness: DEFAULT_CUSTOM_CAMO.metalness,
  customCamoRoughness: DEFAULT_CUSTOM_CAMO.roughness,
};

/** XP necessário para alcançar o nível N */
export function xpForLevel(level: number): number {
  return Math.floor(500 * Math.pow(level - 1, 1.35));
}

export function computeLevelFromXp(xp: number): number {
  let lvl = 1;
  while (lvl < 50 && xp >= xpForLevel(lvl + 1)) {
    lvl++;
  }
  return lvl;
}

export function getRankTitle(level: number): string {
  if (level >= 15) return 'General da Zona';
  if (level >= 10) return 'Comandante Tático';
  if (level >= 7) return 'Capitão Fantasma';
  if (level >= 5) return 'Tenente de Assalto';
  if (level >= 3) return 'Sargento Veterano';
  if (level >= 2) return 'Cabo Operacional';
  return 'Recruta';
}

/**
 * Nick do jogador: 1 a 18 caracteres, sem quebras de linha, tags ou espaços sobrando.
 * É o mesmo nome mostrado no HUD, na placa do operador e para os outros jogadores no LAN.
 */
export function sanitizePlayerName(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[<>\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18)
    .trim();
  return cleaned || DEFAULT_CAREER.playerName;
}

export function loadCareer(): CareerProgression {
  try {
    const raw = localStorage.getItem(PROGRESSION_KEY);
    if (!raw) return { ...DEFAULT_CAREER };
    const parsed = JSON.parse(raw);
    const career = { ...DEFAULT_CAREER, ...parsed } as CareerProgression;
    career.playerName = sanitizePlayerName(career.playerName);
    return career;
  } catch {
    return { ...DEFAULT_CAREER };
  }
}

export function saveCareer(career: CareerProgression): void {
  try {
    localStorage.setItem(
      PROGRESSION_KEY,
      JSON.stringify({ ...career, playerName: sanitizePlayerName(career.playerName) })
    );
  } catch {
    // Ignora falha de quota em modo privado
  }
}

/**
 * Ajuste automático por aparelho: em GPU fraca (Mali-G71/G51, Adreno 5xx, pouca RAM)
 * cai para o preset mais leve e trava 30 FPS. Nunca sobrescreve uma escolha manual
 * do jogador (qualityUserSet).
 */
function autoAdjustForDevice(settings: GameSettings): GameSettings {
  const profile = getDeviceProfile();
  // A trava de 30 FPS existe só para aparelho de entrada (2 GB RAM / PowerVR).
  // Ela ficava salva para sempre: quem escolhia o preset BAIXO uma vez continuava
  // a 30 FPS mesmo depois de voltar para ALTO/ULTRA em um aparelho forte.
  if (!profile.veryLow && settings.fpsLimit === 30) {
    settings = { ...settings, fpsLimit: 0 };
  }
  if (settings.qualityUserSet) return settings;
  try {
    const rank: Record<GraphicsQuality, number> = {
      potato: 0,
      low: 1,
      medium: 2,
      high: 3,
      ultra: 4,
    };
    // Celular: teto de preset mesmo para GPU forte (Instalação antiga em "high" travava o jogo)
    if (profile.isTouch) {
      const mobileCeiling: GraphicsQuality =
        profile.tier === 'high' ? 'low' : 'potato';
      if (rank[settings.graphicsQuality] <= rank[mobileCeiling]) return settings;
      const capped = applyGraphicsPreset(settings, mobileCeiling);
      return profile.veryLow
        ? {
            ...capped,
            renderScale: 0.7,
            viewDistance: 'near',
            particleQuality: 'low',
            fpsLimit: 30,
            qualityUserSet: false,
          }
        : { ...capped, qualityUserSet: false };
    }
    if (profile.tier !== 'low') return settings;
    // Já está no preset mínimo e o aparelho é normal: não força nada
    if (rank[settings.graphicsQuality] === 0 && !profile.veryLow) return settings;
    const preset = applyGraphicsPreset(settings, 'potato');
    if (!profile.veryLow) return { ...preset, qualityUserSet: false };
    // Modo sobrevivência (Unisoc SC9863A / PowerVR GE8322 / 2 GB RAM):
    // resolução interna e alcance mínimos, sem sombras, vento ou água dinâmica.
    return {
      ...preset,
      renderScale: 0.7,
      viewDistance: 'near',
      particleQuality: 'low',
      fpsLimit: 30,
      qualityUserSet: false,
    };
  } catch {
    return settings;
  }
}

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.musicVolume === 'number') {
        parsed.musicVolume = Math.min(parsed.musicVolume, 0.06);
      }
      const merged = { ...DEFAULT_SETTINGS, ...parsed };
      for (const k of ['footstepsVolume','weaponsVolume','vehiclesVolume','planeVolume','explosionsVolume','ambientVolume','uiVolume'] as const) {
        if (typeof merged[k] !== 'number') merged[k] = DEFAULT_SETTINGS[k] ?? 1;
      }
      return autoAdjustForDevice(merged);
    }
    const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<GameSettings>;
      const migrated: GameSettings = {
        ...DEFAULT_SETTINGS,
        sensitivity: legacy.sensitivity ?? DEFAULT_SETTINGS.sensitivity,
        adsSensitivity: legacy.adsSensitivity ?? DEFAULT_SETTINGS.adsSensitivity,
        scopeSensitivity: legacy.scopeSensitivity ?? DEFAULT_SETTINGS.scopeSensitivity,
        aimSensitivityMaster: legacy.aimSensitivityMaster ?? DEFAULT_SETTINGS.aimSensitivityMaster,
        opticSensitivity: legacy.opticSensitivity ?? DEFAULT_SETTINGS.opticSensitivity,
        mobileGyroOpticSensitivity:
          legacy.mobileGyroOpticSensitivity ?? DEFAULT_SETTINGS.mobileGyroOpticSensitivity,
        masterVolume: legacy.masterVolume ?? DEFAULT_SETTINGS.masterVolume,
        sfxVolume: legacy.sfxVolume ?? DEFAULT_SETTINGS.sfxVolume,
        musicVolume: legacy.musicVolume ?? DEFAULT_SETTINGS.musicVolume,
        fov: legacy.fov ?? DEFAULT_SETTINGS.fov,
        timeOfDay: legacy.timeOfDay ?? DEFAULT_SETTINGS.timeOfDay,
        dynamicWeather: legacy.dynamicWeather ?? DEFAULT_SETTINGS.dynamicWeather,
        graphicsQuality: legacy.graphicsQuality ?? DEFAULT_SETTINGS.graphicsQuality,
        showFps: legacy.showFps ?? DEFAULT_SETTINGS.showFps,
        thirdPersonDefault: legacy.thirdPersonDefault ?? DEFAULT_SETTINGS.thirdPersonDefault,
      };
      const finalSettings =
        migrated.graphicsQuality === 'ultra'
          ? applyGraphicsPreset(migrated, 'ultra')
          : applyGraphicsPreset(migrated, migrated.graphicsQuality);
      saveSettings(finalSettings);
      return autoAdjustForDevice(finalSettings);
    }
    // Primeiro boot: escolhe o preset conforme o aparelho (celular fraco já abre em 30 FPS)
    const profile = getDeviceProfile();
    const initial: GameSettings = {
      ...applyGraphicsPreset(DEFAULT_SETTINGS, profile.suggestedQuality),
      ...(profile.veryLow
        ? { renderScale: 0.7, viewDistance: 'near' as const, particleQuality: 'low' as const, fpsLimit: 30 }
        : {}),
      qualityUserSet: false,
    };
    return initial;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignora erro
  }
}

/** Chaves locais que formam o perfil transferível (configs, controles e HUD mobile). */
const PROFILE_STORAGE_KEYS = [
  'zonazero_mobile_hud_v1',
  'zonazero_pause_btn_pos',
  'zonazero_inv_btn_pos',
  'zonazero_map_btn_pos',
] as const;

interface ProfileBackupFile {
  app: 'zona-zero';
  backupVersion: number;
  exportedAt: string;
  settings: GameSettings;
  career: CareerProgression;
  storage: Record<string, string>;
}

/** Gera um código/arquivo com todas as configurações, controles e HUD do aparelho. */
export function exportPlayerProfile(): string {
  const storage: Record<string, string> = {};
  for (const key of PROFILE_STORAGE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) storage[key] = raw;
    } catch {
      // ignora
    }
  }
  const payload: ProfileBackupFile = {
    app: 'zona-zero',
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: loadSettings(),
    career: loadCareer(),
    storage,
  };
  return JSON.stringify(payload);
}

/** Aplica um código/arquivo gerado por exportPlayerProfile em outro aparelho. */
export function importPlayerProfile(raw: string): {
  ok: boolean;
  error?: string;
  settings?: GameSettings;
  career?: CareerProgression;
} {
  try {
    const text = String(raw ?? '').trim();
    if (!text) return { ok: false, error: 'Código vazio. Cole o código salvo ou escolha o arquivo.' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Código inválido. Copie o código inteiro.' };
    }
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'Arquivo de configurações inválido.' };
    }
    const data = parsed as Partial<ProfileBackupFile>;
    const rawSettings = data.settings && typeof data.settings === 'object' ? data.settings : null;
    if (!rawSettings) {
      return { ok: false, error: 'O arquivo não contém configurações.' };
    }
    const merged: GameSettings = {
      ...DEFAULT_SETTINGS,
      ...(rawSettings as Partial<GameSettings>),
      qualityUserSet: true,
    };
    if (typeof merged.musicVolume === 'number') {
      merged.musicVolume = Math.max(0, Math.min(1, merged.musicVolume));
    }
    for (const k of ['footstepsVolume','weaponsVolume','vehiclesVolume','planeVolume','explosionsVolume','ambientVolume','uiVolume'] as const) {
      if (typeof merged[k] !== 'number') merged[k] = DEFAULT_SETTINGS[k] ?? 1;
    }
    saveSettings(merged);
    const career: CareerProgression = data.career && typeof data.career === 'object'
      ? { ...DEFAULT_CAREER, ...(data.career as Partial<CareerProgression>) }
      : loadCareer();
    career.playerName = sanitizePlayerName(career.playerName);
    saveCareer(career);
    if (data.storage && typeof data.storage === 'object') {
      for (const key of PROFILE_STORAGE_KEYS) {
        const value = (data.storage as Record<string, unknown>)[key];
        if (typeof value === 'string') {
          try {
            localStorage.setItem(key, value);
          } catch {
            // ignora quota
          }
        }
      }
    }
    return { ok: true, settings: merged, career };
  } catch {
    return { ok: false, error: 'Não foi possível ler o arquivo de configurações.' };
  }
}

export function applyMatchProgression(params: {
  kills: number;
  damageDealt: number;
  survivalTime: number;
  placement: number;
  won: boolean;
}): {
  career: CareerProgression;
  xpEarned: {
    total: number;
    survival: number;
    kills: number;
    damage: number;
    placementBonus: number;
  };
  leveledUp: boolean;
} {
  const career = loadCareer();
  const prevLevel = career.level;

  const survival = Math.floor(params.survivalTime * 2.2);
  const killsXp = params.kills * 120;
  const damageXp = Math.floor(params.damageDealt * 0.4);
  let placementBonus = 40;
  if (params.won) placementBonus = 650;
  else if (params.placement <= 5) placementBonus = 320;
  else if (params.placement <= 15) placementBonus = 180;
  else if (params.placement <= 30) placementBonus = 100;

  const total = survival + killsXp + damageXp + placementBonus;
  career.xp += total;
  career.level = computeLevelFromXp(career.xp);
  career.kills += params.kills;
  career.matches += 1;
  career.damageDealt += Math.round(params.damageDealt);
  if (params.won) career.wins += 1;

  saveCareer(career);

  return {
    career,
    xpEarned: {
      total,
      survival,
      kills: killsXp,
      damage: damageXp,
      placementBonus,
    },
    leveledUp: career.level > prevLevel,
  };
}
