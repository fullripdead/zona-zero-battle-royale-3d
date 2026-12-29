import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { GPUDetectorInfo, getGPUInfo, detectWebGPUAdapter } from './GPUDetector';

/** Backend realmente criado para desenhar o jogo. */
export type RendererBackend = 'webgpu' | 'webgl2' | 'webgl1';

/**
 * O WebGPURenderer (three/webgpu) NÃO roda os shaders GLSL do jogo:
 *  - céu e parede de gás usam THREE.ShaderMaterial (GLSL);
 *  - terreno, água e vegetação usam onBeforeCompile (GLSL);
 *  - o pós-processamento usa EffectComposer (WebGL).
 * Por isso o caminho WebGPU está implementado em createWebGPURenderer(), mas só
 * deve ser ligado depois de portar esses shaders para TSL/NodeMaterial.
 */
export const WEBGPU_READY = false;

export interface CreateGameRendererOptions {
  /** MSAA (antialias) — vem da qualidade gráfica escolhida pelo jogador. */
  antialias: boolean;
  /** Canvas opcional; por padrão cria um novo. */
  canvas?: HTMLCanvasElement;
}

export interface CreatedGameRenderer {
  renderer: THREE.WebGLRenderer;
  backend: RendererBackend;
  info: GPUDetectorInfo;
}

/**
 * Atributos pedidos ao navegador ao criar o contexto WebGL.
 * - powerPreference "high-performance": pede a GPU dedicada em notebooks com 2 GPUs.
 * - alpha false: o jogo cobre a tela inteira, não precisa de transparência.
 * - stencil false: economiza memória (o jogo não usa stencil).
 * - antialias: ligado/desligado conforme a qualidade gráfica.
 */
export function buildContextAttributes(antialias: boolean): WebGLContextAttributes {
  return {
    alpha: false,
    antialias,
    depth: true,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: false,
  };
}

/**
 * Cria o renderer do jogo:
 *  - WebGL2 primeiro (padrão do Three.js atual);
 *  - se WebGL2 não existir, tenta WebGL1 ("webgl" / "experimental-webgl");
 *  - se nada funcionar, lança um erro claro (o App trata e avisa o jogador).
 */
export function createGameRenderer(options: CreateGameRendererOptions): CreatedGameRenderer {
  const info = getGPUInfo();
  const canvas = options.canvas || document.createElement('canvas');
  const attrs = buildContextAttributes(options.antialias);

  let backend: RendererBackend = 'webgl2';
  let context: WebGL2RenderingContext | WebGLRenderingContext | null = null;

  // 1) WebGL2
  try {
    context = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
  } catch {
    context = null;
  }

  // 2) Fallback WebGL1
  if (!context) {
    backend = 'webgl1';
    try {
      context = (canvas.getContext('webgl', attrs) ||
        canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null;
    } catch {
      context = null;
    }
  }

  if (!context) {
    throw new Error('WebGL indisponível: este aparelho/navegador não suporta WebGL2 nem WebGL1.');
  }

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      context,
      antialias: options.antialias,
      alpha: false,
      stencil: false,
      depth: true,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    // O Three.js 0.187 exige WebGL2; se só havia WebGL1, avisa de forma clara.
    if (backend === 'webgl1') {
      throw new Error('Este navegador só tem WebGL1, e o Three.js atual exige WebGL2.');
    }
    throw err;
  }

  // Padrões visuais do jogo (o GameEngine pode ajustar exposição depois).
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  return { renderer, backend, info };
}

export interface CreatedWebGPURenderer {
  renderer: WebGPURenderer;
  backend: 'webgpu';
}

/**
 * Caminho WebGPU (assíncrono): só tenta quando WEBGPU_READY = true e navigator.gpu existe.
 * Se o adaptador falhar ou o renderer der erro, retorna null para o chamador usar o WebGL.
 */
export async function createWebGPURenderer(options: {
  canvas: HTMLCanvasElement;
  antialias: boolean;
}): Promise<CreatedWebGPURenderer | null> {
  if (!WEBGPU_READY) return null;
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return null;
  if (typeof window !== 'undefined' && window.isSecureContext === false) return null;

  try {
    const adapter = await detectWebGPUAdapter();
    if (!adapter) return null;

    const { WebGPURenderer: WebGPU } = await import('three/webgpu');
    const renderer = new WebGPU({
      canvas: options.canvas,
      antialias: options.antialias,
      alpha: false,
      stencil: false,
      depth: true,
    });
    await renderer.init();
    return { renderer, backend: 'webgpu' };
  } catch (err) {
    console.warn('[GPU] WebGPU falhou; usando WebGLRenderer como fallback.', err);
    return null;
  }
}
