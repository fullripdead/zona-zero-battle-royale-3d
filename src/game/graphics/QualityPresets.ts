import type { GameSettings, GraphicsQuality } from '../types';

/**
 * Presets de qualidade gráfica (BAIXO / MÉDIO / ALTO / ULTRA).
 * Cada preset vira um patch de GameSettings, aplicado pelo fluxo normal do jogo
 * (aplicarSettings), então nenhum sistema precisa de caminho separado.
 */
export type QualityId = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPresetDef {
  id: QualityId;
  label: string;
  /** Tecla 1-4 no lobby */
  key: 'Digit1' | 'Digit2' | 'Digit3' | 'Digit4';
  /** Teto de devicePixelRatio */
  pixelRatio: number;
  /** Tamanho do shadow map (controla as sombras). */
  shadowMapSize: number;
  /** Densidade relativa de vegetação (0..1) — aplicada pelo MapBuilder via graphicsQuality. */
  vegetationDensity: number;
  /** Escala das partículas/efeitos (0..1). */
  particleScale: number;
  /** Pós-processamento (bloom/SMAA) ligado no preset. */
  bloom: boolean;
  ssao: boolean;
  smaa: boolean;
  /** Antialias MSAA no contexto WebGL (desktop; no celular fica sempre desligado). */
  antialias: boolean;
  renderScale: number;
}

export const QUALITY_ORDER: readonly QualityId[] = ['low', 'medium', 'high', 'ultra'];

export const QUALITY_PRESETS: Record<QualityId, QualityPresetDef> = {
  low: {
    id: 'low',
    label: 'BAIXO',
    key: 'Digit1',
    pixelRatio: 1,
    shadowMapSize: 512,
    vegetationDensity: 0.25,
    particleScale: 0.38,
    bloom: false,
    ssao: false,
    smaa: false,
    antialias: false,
    renderScale: 0.8,
  },
  medium: {
    id: 'medium',
    label: 'MÉDIO',
    key: 'Digit2',
    pixelRatio: 1.25,
    shadowMapSize: 1024,
    vegetationDensity: 0.55,
    particleScale: 0.72,
    bloom: false,
    ssao: false,
    smaa: false,
    antialias: false,
    renderScale: 0.9,
  },
  high: {
    id: 'high',
    label: 'ALTO',
    key: 'Digit3',
    pixelRatio: 1.5,
    shadowMapSize: 1024,
    vegetationDensity: 0.8,
    particleScale: 1,
    bloom: true,
    ssao: false,
    smaa: true,
    antialias: true,
    renderScale: 1,
  },
  ultra: {
    id: 'ultra',
    label: 'ULTRA',
    key: 'Digit4',
    pixelRatio: 2,
    shadowMapSize: 2048,
    vegetationDensity: 1,
    particleScale: 1,
    bloom: true,
    ssao: true,
    smaa: true,
    antialias: true,
    renderScale: 1,
  },
};

export function qualityIdFromSettings(quality: GraphicsQuality): QualityId {
  if (quality === 'potato' || quality === 'low') return 'low';
  if (quality === 'medium') return 'medium';
  if (quality === 'high') return 'high';
  return 'ultra';
}

/** Converte o preset em um patch de GameSettings (não altera o objeto original). */
export function qualitySettingsPatch(id: QualityId): Partial<GameSettings> {
  const p = QUALITY_PRESETS[id];
  return {
    graphicsQuality: id as GraphicsQuality,
    renderScale: p.renderScale,
    // Sombras: BAIXO desliga; MÉDIO usa sombra simples; ALTO/ULTRA ligam textura maior.
    shadowQuality: id === 'low' ? 'off' : id === 'medium' ? 'low' : id === 'high' ? 'medium' : 'high',
    // Distância de visão (alcance da câmera e neblina).
    viewDistance: id === 'low' ? 'near' : id === 'medium' ? 'medium' : id === 'high' ? 'far' : 'ultra',
    // Partículas/explosões.
    particleQuality: id === 'low' ? 'low' : id === 'medium' ? 'medium' : 'high',
    // Pós-processamento (bloom/SMAA/SSAO/correção de cor).
    bloomEnabled: p.bloom,
    ssaoEnabled: p.ssao,
    aaEnabled: p.smaa,
    colorGradingEnabled: p.bloom || p.smaa || id === 'medium',
    waterEffectsEnabled: id !== 'low',
    windEnabled: id !== 'low',
    fpsLimit: id === 'low' ? 60 : 0,
    // A densidade de vegetação é derivada do graphicsQuality pelo MapBuilder
    // (BAIXO ~0.25, MÉDIO ~0.55, ALTO ~0.8, ULTRA 1.0).
    qualityUserSet: true,
  };
}

/**
 * Governador automático de qualidade.
 * - Mede o FPS dos primeiros 5 s de gameplay (sem contar o lobby/boot).
 * - Média abaixo de 45 FPS: desce um preset.
 * - Média acima de 90 FPS por 10 s seguidos: sobe um preset.
 * - Cooldown de 15 s entre trocas (cada troca realoca sombras/framebuffers).
 */
export class AdaptiveQualityGovernor {
  public enabled = true;
  private elapsed = 0;
  private bucketTime = 0;
  private bucketFrames = 0;
  private history: number[] = [];
  private goodStreak = 0;
  private cooldown = 0;
  private started = false;

  constructor(
    private readonly getQuality: () => QualityId,
    private readonly onChange: (id: QualityId) => void
  ) {}

  public reset(): void {
    this.elapsed = 0;
    this.bucketTime = 0;
    this.bucketFrames = 0;
    this.history.length = 0;
    this.goodStreak = 0;
    this.cooldown = 0;
    this.started = false;
  }

  public update(dt: number, fps: number, active: boolean): void {
    if (!this.enabled || !active || fps <= 0) return;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.bucketTime += dt;
    this.bucketFrames++;
    if (this.bucketTime < 1) return;

    const avg = this.bucketFrames / this.bucketTime;
    this.bucketTime = 0;
    this.bucketFrames = 0;
    this.elapsed += 1;
    if (!this.started) {
      // Os primeiros 2 s incluem compilação de shader e não dizem nada sobre o FPS real.
      if (this.elapsed < 2) return;
      this.started = true;
    }

    this.history.push(avg);
    if (this.history.length > 5) this.history.shift();

    if (this.elapsed < 5 || this.cooldown > 0) return;
    const mean = this.history.reduce((a, b) => a + b, 0) / Math.max(1, this.history.length);

    const current = this.getQuality();
    const index = QUALITY_ORDER.indexOf(current);
    if (mean < 50 && index > 0) {
      this.onChange(QUALITY_ORDER[index - 1]);
      this.history.length = 0;
      this.goodStreak = 0;
      this.cooldown = 10;
      return;
    }
    if (mean > 90) {
      this.goodStreak++;
      if (this.goodStreak >= 10 && index < QUALITY_ORDER.length - 1) {
        this.onChange(QUALITY_ORDER[index + 1]);
        this.history.length = 0;
        this.goodStreak = 0;
        this.cooldown = 10;
      }
    } else {
      this.goodStreak = 0;
    }
  }
}
