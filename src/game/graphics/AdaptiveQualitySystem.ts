import { getDeviceProfile } from '../deviceProfile';
import type { GPUDetectorInfo } from './GPUDetector';
import type { QualityId } from './QualityPresets';

/**
 * AdaptiveQualitySystem
 * ---------------------
 * Duas partes da qualidade adaptativa:
 *
 * 1. runStartupBenchmark(): benchmark curto no carregamento (usa o GPUDetector)
 *    para escolher o preset BAIXO / MÉDIO / ALTO / ULTRA automaticamente.
 *
 * 2. AdaptiveResolutionController: resolução dinâmica em tempo real. Ajusta o
 *    devicePixelRatio (via renderer.setPixelRatio, feito pelo PostProcessingManager)
 *    para segurar 60 FPS, com histerese para não alternar a cada frame.
 */

export interface BenchmarkResult {
  /** Preset sugerido pelo benchmark. */
  quality: QualityId;
  /** FPS médios do teste sintético (quanto maior, mais forte a GPU). */
  fps: number;
  /** Duração do teste em milissegundos. */
  ms: number;
  /** Pontuação final (FPS + informações do GPUDetector). */
  score: number;
  /** Nome da GPU lido pelo GPUDetector. */
  renderer: string;
  /** Motivo curto da escolha (aparece no console). */
  reason: string;
}

/** Tamanho do canvas do benchmark: pequeno para terminar rápido em qualquer aparelho. */
const BENCH_W = 256;
const BENCH_H = 144;
/** Tempo máximo do benchmark (ms). Muito abaixo disso já dá para separar GPU forte de fraca. */
const BENCH_MAX_MS = 160;
/** Mínimo de quadros desenhados (garante medida > 0 em GPU muito rápida). */
const BENCH_MIN_FRAMES = 4;

/**
 * Benchmark curto de GPU no carregamento.
 * - Se o GPUDetector já disser que é software/sem WebGL: BAIXO na hora, sem teste.
 * - Senão, desenha um triângulo em tela cheia com um shader de cálculo médio
 *   (sen/cos em loop) e espera a GPU terminar cada quadro (gl.finish()).
 *   Mede quantos quadros cabem em ~160 ms.
 * - Cruza o resultado com o GPUDetector (GPU forte/fraca, celular, núcleos, RAM)
 *   para escolher o preset. Celular nunca passa de MÉDIO.
 */
export function runStartupBenchmark(info: GPUDetectorInfo): BenchmarkResult {
  const profile = getDeviceProfile();
  const base = {
    renderer: info.renderer,
  };

  // Sem WebGL ou GPU por software: não há o que medir.
  if (info.glBackend === 'none' || info.isSoftware || profile.veryLow) {
    return {
      ...base,
      quality: 'low',
      fps: 0,
      ms: 0,
      score: 0,
      reason: 'GPU por software/aparelho muito fraco',
    };
  }

  let fps = 0;
  let ms = 0;

  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = BENCH_W;
      canvas.height = BENCH_H;
      const gl = (canvas.getContext('webgl2') ||
        canvas.getContext('webgl')) as WebGLRenderingContext | null;
      if (gl) {
        const vs = gl.createShader(gl.VERTEX_SHADER);
        const fs = gl.createShader(gl.FRAGMENT_SHADER);
        if (vs && fs) {
          gl.shaderSource(vs, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }');
          gl.compileShader(vs);
          gl.shaderSource(
            fs,
            `precision mediump float;
             uniform float uT;
             void main() {
               vec2 uv = gl_FragCoord.xy * 0.02;
               float a = 0.0;
               for (int i = 1; i <= 16; i++) {
                 a += sin(uv.x * float(i) + uT) * cos(uv.y * float(i) - uT);
               }
               gl_FragColor = vec4(vec3(0.5 + a * 0.05), 1.0);
             }`
          );
          gl.compileShader(fs);

          const prog = gl.createProgram();
          if (prog) {
            gl.attachShader(prog, vs);
            gl.attachShader(prog, fs);
            gl.linkProgram(prog);
            if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
              gl.useProgram(prog);
              const buf = gl.createBuffer();
              gl.bindBuffer(gl.ARRAY_BUFFER, buf);
              gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array([-1, -1, 3, -1, -1, 3]),
                gl.STATIC_DRAW
              );
              const loc = gl.getAttribLocation(prog, 'p');
              gl.enableVertexAttribArray(loc);
              gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
              const uT = gl.getUniformLocation(prog, 'uT');
              gl.viewport(0, 0, BENCH_W, BENCH_H);

              const t0 = performance.now();
              let frames = 0;
              // Para quando passou do tempo máximo (e já desenhou o mínimo de quadros).
              while (true) {
                gl.uniform1f(uT, frames * 0.13);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.finish(); // espera a GPU realmente terminar o quadro
                frames++;
                const elapsed = performance.now() - t0;
                if (frames >= BENCH_MIN_FRAMES && elapsed >= BENCH_MAX_MS) break;
                if (frames >= 400) break; // trava de segurança
                if (frames < 2 && elapsed > 1500) break; // GPU travada: não prende o boot
              }
              ms = Math.max(0.001, performance.now() - t0);
              fps = (frames * 1000) / ms;
            }
          }
        }
        // Libera o contexto temporário do benchmark.
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    }
  } catch {
    // Sem benchmark: cai na heurística do GPUDetector.
  }

  const cores = info.hardwareConcurrency;
  const mem = info.deviceMemory;
  const touch = info.isTouch || profile.isTouch;

  // Pontuação: FPS do teste + bônus por CPU/RAM. O teto evita que uma GPU
  // muito rápida em teste pequeno distorça o resultado.
  const score =
    Math.min(300, fps) +
    Math.min(20, Math.max(0, cores - 4) * 2) +
    (mem >= 8 ? 15 : mem >= 4 ? 8 : 0);

  let quality: QualityId;
  let reason: string;

  if (touch) {
    // Celular: DPR e tela pequena; nunca passa de MÉDIO pelo benchmark automático.
    if (profile.tier === 'high' && fps >= 35) {
      quality = 'medium';
      reason = 'celular com GPU forte';
    } else if (fps >= 28 && profile.tier !== 'low') {
      quality = 'medium';
      reason = 'celular com GPU intermediária';
    } else {
      quality = 'low';
      reason = 'celular com GPU fraca';
    }
  } else if (profile.tier === 'high') {
    if (fps >= 85 && cores >= 8) {
      quality = 'ultra';
      reason = 'GPU forte e benchmark alto';
    } else if (fps >= 40) {
      quality = 'high';
      reason = 'GPU forte';
    } else {
      quality = 'medium';
      reason = 'GPU forte com benchmark baixo';
    }
  } else if (profile.tier === 'low') {
    quality = 'low';
    reason = 'GPU integrada/fraca';
  } else {
    if (fps >= 75 && cores >= 6) {
      quality = 'high';
      reason = 'GPU intermediária com benchmark alto';
    } else {
      quality = 'medium';
      reason = 'GPU intermediária';
    }
  }

  return { ...base, quality, fps, ms, score, reason };
}

export interface AdaptiveResolutionOptions {
  /** Escala mínima do DPR (0.55 = 55% da resolução base). */
  minScale?: number;
  /** Queda de um passo por vez (ex.: 0.06 = 6% da resolução base). */
  stepDown?: number;
  /** Subida de um passo por vez (menor que a queda: sobe devagar, desce rápido). */
  stepUp?: number;
  /** Tempo entre medições (segundos). */
  sampleSeconds?: number;
  /** Tempo de espera depois de uma mudança (segundos) para não oscilar. */
  cooldownSeconds?: number;
  /** Quantas medições boas seguidas são necessárias para SUBIR a resolução. */
  goodWindowsToRaise?: number;
}

/**
 * Resolução dinâmica com histerese.
 *
 * Como funciona (em linguagem simples):
 * - A cada 0,5 s olha o FPS médio.
 * - Se cair abaixo de 90% do alvo (ex.: 54 FPS para alvo 60), baixa a resolução
 *   um degrau e espera 1,2 s antes de mexer de novo.
 * - Se ficar acima de 99,5% do alvo por 3 medições seguidas (~1,5 s), sobe um
 *   degrau menor, com espera de 2 s.
 * - Entre 90% e 99,5% do alvo fica parado: essa "faixa morta" é a histerese,
 *   que impede o efeito de liga/desliga a cada frame.
 */
export class AdaptiveResolutionController {
  private current = 1;
  private maxScale = 1;
  private windowTime = 0;
  private windowFrames = 0;
  private goodWindows = 0;
  private cooldown = 0;

  private readonly minScale: number;
  private readonly stepDown: number;
  private readonly stepUp: number;
  private readonly sampleSeconds: number;
  private readonly cooldownSeconds: number;
  private readonly goodWindowsToRaise: number;

  constructor(options: AdaptiveResolutionOptions = {}) {
    this.minScale = options.minScale ?? 0.7;
    this.stepDown = options.stepDown ?? 0.04;
    this.stepUp = options.stepUp ?? 0.08;
    this.sampleSeconds = options.sampleSeconds ?? 0.5;
    this.cooldownSeconds = options.cooldownSeconds ?? 1.0;
    this.goodWindowsToRaise = options.goodWindowsToRaise ?? 2;
  }

  /** Escala atual aplicada sobre o DPR base (1 = resolução cheia, 0.55 = 55%). */
  public get scale(): number {
    return this.current;
  }

  /** Volta para resolução cheia (1.0) e zera as medições. */
  public reset(): void {
    this.current = 1;
    this.windowTime = 0;
    this.windowFrames = 0;
    this.goodWindows = 0;
    this.cooldown = 0;
  }

  /**
   * Limita a escala máxima (usado pelo governador quando o aparelho está em modo
   * leve). Se a escala atual estiver acima do teto, desce na hora.
   * Retorna a escala que deve ser aplicada.
   */
  public setMaxScale(maxScale: number): number {
    this.maxScale = Math.max(this.minScale, Math.min(1, maxScale));
    if (this.current > this.maxScale) {
      this.current = this.maxScale;
      this.goodWindows = 0;
    }
    return this.current;
  }

  /**
   * Alimenta o controlador com o FPS do período. Retorna a nova escala quando
   * mudou (para chamar renderer.setPixelRatio), ou null quando nada mudou.
   */
  public update(dt: number, fps: number, targetFps: number): number | null {
    if (dt <= 0 || fps <= 0) return null;

    this.cooldown = Math.max(0, this.cooldown - dt);
    this.windowTime += dt;
    this.windowFrames++;

    if (this.windowTime < this.sampleSeconds) return null;
    const avgFps = this.windowFrames / this.windowTime;
    this.windowTime = 0;
    this.windowFrames = 0;

    if (this.cooldown > 0) return null;

    const target = Math.max(24, targetFps);
    const lowerThreshold = target * 0.8; // 48 FPS quando o alvo é 60
    const upperThreshold = target * 0.97; // ~58 FPS quando o alvo é 60
    const veryLowThreshold = target * 0.6; // ~36 FPS: queda mais forte

    if (avgFps < lowerThreshold) {
      // FPS baixo: desce um degrau (dois degraus se estiver muito ruim).
      this.goodWindows = 0;
      const step = avgFps < veryLowThreshold ? this.stepDown * 2 : this.stepDown;
      const next = Math.max(this.minScale, this.current - step);
      if (next < this.current - 0.001) {
        this.current = next;
        this.cooldown = this.cooldownSeconds;
        return this.current;
      }
      return null;
    }

    if (avgFps > upperThreshold && this.current < this.maxScale - 0.001) {
      // FPS sobrando: espera várias medições boas antes de subir.
      this.goodWindows++;
      if (this.goodWindows >= this.goodWindowsToRaise) {
        this.goodWindows = 0;
        const next = Math.min(this.maxScale, this.current + this.stepUp);
        if (next > this.current + 0.001) {
          this.current = next;
          this.cooldown = this.cooldownSeconds + 0.8;
          return this.current;
        }
      }
      return null;
    }

    // Faixa morta (histerese): FPS entre 90% e 99,5% do alvo → não muda nada.
    this.goodWindows = 0;
    return null;
  }
}
