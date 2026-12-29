import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GameSettings } from '../types';
import { getDeviceProfile } from '../deviceProfile';

/**
 * Shader unificado de Pós-Processamento Ultra-Leve (1 único pass GPU):
 * - Micro-Contraste / Oclusão Tática (substitui SSAOPass pesado sem re-renderizar a cena!)
 * - Nitidez adaptativa estilo Warzone (unsharp mask leve de 4 taps)
 * - Correção de cor cinematográfica + vinheta discreta
 * - Motion blur radial + DOF leve ao mirar (ADS) + efeitos de combate (vida baixa, cura, gás)
 */
const TacticalGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uColorGrading: { value: 1.0 },
    uMicroAo: { value: 0.0 },
    uVignette: { value: 0.24 },
    uMotionBlur: { value: 0.0 },
    uAdsBlur: { value: 0.0 },
    uLowHealth: { value: 0.0 },
    uHealFlash: { value: 0.0 },
    uInGas: { value: 0.0 },
    uGrain: { value: 0.0 },
    uChromatic: { value: 0.0 },
    uTime: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uColorGrading;
    uniform float uMicroAo;
    uniform float uVignette;
    uniform float uMotionBlur;
    uniform float uAdsBlur;
    uniform float uLowHealth;
    uniform float uHealFlash;
    uniform float uInGas;
    uniform float uGrain;
    uniform float uChromatic;
    uniform float uTime;
    varying vec2 vUv;

    void main() {
      vec2 dir = vUv - vec2(0.5);
      float dist = length(dir);
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));

      vec4 col = texture2D(tDiffuse, vUv);

      // Aberração cromática leve nas bordas (0 nas configurações baixas)
      if (uChromatic > 0.001) {
        vec2 off = dir * uChromatic * 0.0026 * smoothstep(0.15, 0.9, dist);
        col.r = texture2D(tDiffuse, vUv + off).r;
        col.b = texture2D(tDiffuse, vUv - off).b;
      }

      // Motion blur radial MUITO sutil (só quando ativado) — sem borrar a imagem toda
      float radialAmt = max(uMotionBlur, uAdsBlur * smoothstep(0.55, 0.95, dist));
      if (radialAmt > 0.002) {
        vec2 stepUv = dir * radialAmt * 0.009;
        vec3 acc = col.rgb;
        acc += texture2D(tDiffuse, vUv - stepUv).rgb;
        acc += texture2D(tDiffuse, vUv + stepUv).rgb;
        col.rgb = mix(col.rgb, acc * 0.3333, smoothstep(0.45, 0.95, dist) * 0.8);
      }

      // Nitidez tática 5-taps (luma-only) + micro-oclusão em frestas
      if (uMicroAo > 0.01) {
        vec3 nL = texture2D(tDiffuse, vUv + vec2(-texel.x, 0.0)).rgb;
        vec3 nR = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
        vec3 nU = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
        vec3 nD = texture2D(tDiffuse, vUv + vec2(0.0, -texel.y)).rgb;
        float lumaC = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
        float lumaAvg = dot((nL + nR + nU + nD) * 0.25, vec3(0.2126, 0.7152, 0.0722));
        float detail = lumaC - lumaAvg;
        // Unsharp mask conservador: realça bordas sem halo branco
        col.rgb += detail * (0.34 * uMicroAo) * normalize(max(col.rgb, vec3(0.02)));
        float aoMask = clamp((lumaAvg - lumaC) * 1.6, 0.0, 0.16);
        col.rgb -= aoMask * (0.4 * uMicroAo);
      }

      // Color grading cinematográfico: contraste em S-curve, split toning e saturação
      if (uColorGrading > 0.5) {
        float luma = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
        // Contraste suave (S-curve) sem esmagar sombras nem estourar altas luzes
        col.rgb = mix(col.rgb, col.rgb * col.rgb * (3.0 - 2.0 * col.rgb), 0.16);
        col.rgb = clamp((col.rgb - 0.5) * 1.045 + 0.5, 0.0, 1.0);
        // Saturação global discreta
        col.rgb = mix(vec3(luma), col.rgb, 1.08);
        // Split toning: sombras levemente frias, altas luzes levemente quentes
        float shadowW = 1.0 - smoothstep(0.0, 0.55, luma);
        float highW = smoothstep(0.45, 1.0, luma);
        col.rgb += vec3(-0.012, 0.0, 0.02) * shadowW;
        col.rgb += vec3(0.022, 0.01, -0.016) * highW;
      }

      // Efeito de baixa vida (dessaturação + borda carmesim)
      if (uLowHealth > 0.01) {
        float luma = dot(col.rgb, vec3(0.299, 0.587, 0.114));
        col.rgb = mix(col.rgb, vec3(luma), uLowHealth * 0.52);
        float edge = smoothstep(0.32, 0.85, dist);
        col.rgb = mix(col.rgb, vec3(0.55, 0.04, 0.04), edge * uLowHealth * 0.55);
      }

      // Pulso esmeralda ao completar cura
      if (uHealFlash > 0.01) {
        float edge = smoothstep(0.35, 0.88, dist);
        col.rgb += vec3(0.06, 0.42, 0.22) * edge * uHealFlash * 0.65;
      }

      // Gás tóxico nas bordas
      if (uInGas > 0.01) {
        float edge = smoothstep(0.34, 0.88, dist);
        col.rgb = mix(col.rgb, vec3(0.36, 0.55, 0.08), edge * uInGas * 0.42);
      }

      // Vinheta cinematográfica discreta
      if (uVignette > 0.001) {
        float vig = smoothstep(0.46, 0.98, dist) * uVignette;
        col.rgb *= (1.0 - vig);
      }

      // Film grain sutil (desligado nas configurações baixas)
      if (uGrain > 0.001) {
        float grain = fract(sin(dot(vUv * uResolution + uTime, vec2(12.9898, 78.233))) * 43758.5453);
        col.rgb += (grain - 0.5) * uGrain * 0.035;
      }

      // Dithering 8-bit (elimina banding do céu e do gás)
      float dither = fract(sin(dot(vUv * uResolution, vec2(12.9898, 78.233))) * 43758.5453);
      col.rgb += (dither - 0.5) / 255.0;

      gl_FragColor = vec4(clamp(col.rgb, 0.0, 1.0), col.a);
    }
  `,
};

/**
 * Gerenciador de Pós-Processamento Otimizado (Alto FPS em celulares fracos e Ultra suave em PCs):
 * - Inicialização preguiçosa (lazy): não aloca NENHUM framebuffer extra quando pós-FX está desligado.
 * - Elimina SSAOPass/BokehPass (que re-renderizavam toda a cena 3D duas vezes por frame).
 * - Respeita escala de resolução do usuário (0.50x..1.25x) + escala dinâmica adaptativa.
 */
export class PostProcessingManager {
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: ShaderPass | null = null;
  private smaaPass: SMAAPass | null = null;
  private adaptiveBypass = false;
  /** Últimas configurações aplicadas: usadas para recriar o composer após perda de contexto. */
  private lastSettings: GameSettings | null = null;
  private baseDpr = 1;
  private dynamicDprScale = 1;
  /** Piso de resolução interna. Em celular o piso é alto: nitidez não é negociável. */
  private minDpr = 0.5;
  private width: number;
  private height: number;
  /**
   * Detecção de dispositivo calculada UMA vez. `needsComposer()` roda a cada frame;
   * antes ela fazia `navigator.userAgent.toLowerCase()` + regex + checagem de touch
   * dentro do render — alocava uma string inteira por frame sem necessidade.
   */
  private readonly isTouchDevice: boolean =
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0);
  private readonly isUnisocGpu: boolean =
    typeof navigator !== 'undefined' &&
    (/unisoc|sc9863a|ge8322|powervr.*ge8/i.test(navigator.userAgent?.toLowerCase() || '') ||
      (typeof window !== 'undefined' &&
        /powervr.*ge8322|ge8322/.test(
          ((window as unknown as { __GPU_RENDERER_NAME?: string }).__GPU_RENDERER_NAME ?? '').toLowerCase()
        )));

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private isSoftwareGl: boolean,
    width: number,
    height: number
  ) {
    this.width = Math.max(2, width);
    this.height = Math.max(2, height);
  }

  private ensureComposer(): void {
    if (this.composer || this.isSoftwareGl) return;
    const w = this.width;
    const h = this.height;
    const hw = Math.max(2, Math.floor(w / 2));
    const hh = Math.max(2, Math.floor(h / 2));

    this.composer = new EffectComposer(this.renderer);
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(this.getEffectiveDpr());

    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(hw, hh), 0.2, 0.22, 0.94);
    this.bloomPass.enabled = false;
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    this.gradePass = new ShaderPass(TacticalGradeShader);
    this.gradePass.uniforms.uResolution.value.set(w, h);
    this.composer.addPass(this.gradePass);

    this.smaaPass = new SMAAPass();
    this.smaaPass.enabled = false;
    this.composer.addPass(this.smaaPass);
  }

  private needsComposer(settings: GameSettings): boolean {
    if (this.isSoftwareGl || this.adaptiveBypass) return false;
    // Unisoc SC9863A: nunca usa composer (renderização direta sempre)
    if (this.isUnisocGpu) return false;
    // Celular: EffectComposer (bloom/SMAA + passe de cor em tela cheia) custa fill-rate
    // demais em Mali/Adreno/Apple GPU. Renderização direta com tone mapping nativo.
    if (this.isTouchDevice) return false;
    if (settings.graphicsQuality === 'potato' || settings.graphicsQuality === 'low') {
      return false;
    }
    // Renderização direta (zero latência de fila GPU e FPS máximo) quando apenas correção de cor está ativa:
    // usa ACESFilmicToneMapping nativo do WebGLRenderer sem precisar de EffectComposer!
    return Boolean(
      settings.bloomEnabled ||
        settings.ssaoEnabled ||
        settings.aaEnabled ||
        settings.dofEnabled ||
        settings.motionBlurEnabled
    );
  }

  public applySettings(settings: GameSettings): void {
    this.lastSettings = settings;
    const presetScale =
      settings.graphicsQuality === 'potato'
        ? 0.68
        : settings.graphicsQuality === 'low'
          ? 0.8
          : settings.graphicsQuality === 'medium'
            ? 0.85
            : settings.graphicsQuality === 'high'
              ? 0.95
              : 1.0;

    const userScale = THREE.MathUtils.clamp(settings.renderScale ?? presetScale, 0.5, 1.25);
    const isTouchDevice = this.isTouchDevice;
    const profile = getDeviceProfile();
    // Teto de DPR por tier (o mesmo do boot).
    // Nitidez primeiro (o pedido foi justamente não perder gráfico no celular):
    // o teto volta ao valor cheio por tier e a economia vem do conteúdo (LOD, sombras
    // desligadas, shaders com textura de ruído), não de borrar a tela.
    // Celulares: DPR máximo entre 1.0 e 1.5 (resolução dinâmica ajusta abaixo disso).
    const touchDprCap = profile.veryLow
      ? 1.0
      : profile.tier === 'low'
        ? 1.0
        : profile.tier === 'mid'
          ? 1.15
          : 1.25;
    const nativeDpr = window.devicePixelRatio || 1;

    if (isTouchDevice) {
      // CELULAR: nitidez primeiro. O preset gráfico (potato/low/…) NÃO encolhe mais a
      // imagem — ele muda o conteúdo (vegetação, alcance, partículas). A resolução
      // interna é sempre >= 1 pixel por pixel CSS e sobe até o teto do aparelho.
      const cap = Math.max(1, Math.min(nativeDpr, touchDprCap));
      const target = Math.min(nativeDpr, touchDprCap) * Math.max(1, userScale);
      // Nunca abaixo de ~1 pixel CSS: o governador adaptativo pode aliviar carga,
      // mas não pode entregar imagem borrada (era o que deixava o mobile "feio").
      // Piso mais baixo que o DPR base: permite a resolução dinâmica cair até ~65%
      // da resolução base para segurar 60 FPS em celulares mais fracos. Em celular
      // fraco (Helio P80/G80-class) o piso desce até 55%.
      this.minDpr = profile.weakMobile ? 0.55 : 0.65;
      this.baseDpr = this.isSoftwareGl ? 1 : THREE.MathUtils.clamp(target, Math.min(1, cap), cap);
      this.applyEffectiveDpr();
    } else {
      // Teto por preset: BAIXO 1, MÉDIO 1.25, ALTO 1.5, ULTRA até 2.
      const maxNativeDpr =
        settings.graphicsQuality === 'ultra'
          ? 2
          : settings.graphicsQuality === 'high'
            ? 1.5
            : settings.graphicsQuality === 'medium'
              ? 1.25
              : 1;
      this.minDpr = 0.75;
      const cappedNative = Math.min(nativeDpr, maxNativeDpr);
      this.baseDpr = this.isSoftwareGl
        ? 1
        : THREE.MathUtils.clamp(cappedNative * userScale, this.minDpr, maxNativeDpr);
      this.applyEffectiveDpr();
    }

    // Contraste / brilho tático nativo no WebGLRenderer (0ms de custo extra de GPU)
    this.renderer.toneMappingExposure = settings.colorGradingEnabled ? 1.24 : 1.16;

    if (!this.needsComposer(settings)) {
      return;
    }

    this.ensureComposer();
    if (!this.composer) return;

    if (this.bloomPass) {
      this.bloomPass.enabled = settings.bloomEnabled;
      this.bloomPass.strength = settings.graphicsQuality === 'ultra' ? 0.22 : 0.15;
    }
    if (this.smaaPass) {
      this.smaaPass.enabled = settings.aaEnabled;
    }
    if (this.gradePass) {
      this.gradePass.uniforms.uColorGrading.value = settings.colorGradingEnabled ? 1.0 : 0.0;
      this.gradePass.uniforms.uMicroAo.value = settings.ssaoEnabled ? 1.0 : 0.0;
      this.gradePass.uniforms.uVignette.value = settings.colorGradingEnabled ? 0.16 : 0.0;
      // Vinheta, grão e aberração cromática: só nos presets com correção de cor.
      this.gradePass.uniforms.uGrain.value = settings.colorGradingEnabled ? 0.22 : 0.0;
      this.gradePass.uniforms.uChromatic.value = settings.colorGradingEnabled ? 0.2 : 0.0;
    }
  }

  public setAdaptiveBypass(bypass: boolean): void {
    this.adaptiveBypass = bypass;
  }

  public setDynamicDprScale(scale: number): void {
    const clamped = THREE.MathUtils.clamp(scale, this.minDpr, 1.0);
    if (Math.abs(clamped - this.dynamicDprScale) < 0.02) return;
    this.dynamicDprScale = clamped;
    this.applyEffectiveDpr();
  }

  private getEffectiveDpr(): number {
    return this.isSoftwareGl ? 1 : Math.max(this.minDpr, this.baseDpr * this.dynamicDprScale);
  }

  private applyEffectiveDpr(): void {
    const dpr = this.getEffectiveDpr();
    this.renderer.setPixelRatio(dpr);
    if (this.composer) {
      this.composer.setPixelRatio(Math.min(1.35, dpr));
    }
  }

  public updateFrameEffects(params: {
    settings: GameSettings;
    isAds: boolean;
    speedRatio: number;
    turnRate: number;
    healthRatio: number;
    healFlash: number;
    inGas: boolean;
  }): void {
    if (!this.gradePass) return;

    this.gradePass.uniforms.uTime.value = performance.now() * 0.001;
    const motionAmt = params.settings.motionBlurEnabled
      ? THREE.MathUtils.clamp(params.speedRatio * 0.3 + params.turnRate * 0.2, 0, 1) * 0.55
      : 0;
    this.gradePass.uniforms.uMotionBlur.value = motionAmt;
    this.gradePass.uniforms.uAdsBlur.value = params.settings.dofEnabled && params.isAds ? 0.35 : 0.0;
    this.gradePass.uniforms.uLowHealth.value =
      params.healthRatio < 0.35 ? THREE.MathUtils.clamp((0.35 - params.healthRatio) / 0.35, 0, 1) : 0;
    this.gradePass.uniforms.uHealFlash.value = params.healFlash;
    this.gradePass.uniforms.uInGas.value = params.inGas ? 1.0 : 0.0;
  }

  public render(settings: GameSettings): void {
    if (this.needsComposer(settings)) {
      this.ensureComposer();
      if (this.composer) {
        this.composer.render();
        return;
      }
    }
    // Renderização direta sem overhead de EffectComposer (FPS máximo + zero input lag)
    this.renderer.render(this.scene, this.camera);
  }

  public setSize(width: number, height: number): void {
    this.width = Math.max(2, width);
    this.height = Math.max(2, height);
    if (!this.composer) return;
    const hw = Math.max(2, Math.floor(this.width / 2));
    const hh = Math.max(2, Math.floor(this.height / 2));
    this.composer.setSize(this.width, this.height);
    this.bloomPass?.setSize(hw, hh);
    this.smaaPass?.setSize(this.width, this.height);
    this.gradePass?.uniforms.uResolution.value.set(this.width, this.height);
  }

  /**
   * Chamado quando o contexto WebGL é restaurado: todos os framebuffers/texturas
   * do EffectComposer ficam inválidos. Descarta o composer e recria no próximo
   * frame com as mesmas configurações (sem travar o jogo).
   */
  public resetAfterContextRestore(): void {
    this.bloomPass?.dispose();
    this.gradePass?.dispose();
    this.smaaPass?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.gradePass = null;
    this.smaaPass = null;
    if (this.lastSettings) {
      this.applySettings(this.lastSettings);
    }
  }

  public dispose(): void {
    this.bloomPass?.dispose();
    this.gradePass?.dispose();
    this.smaaPass?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.gradePass = null;
    this.smaaPass = null;
    this.lastSettings = null;
  }
}
