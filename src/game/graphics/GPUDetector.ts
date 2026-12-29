/**
 * GPUDetector
 * -----------
 * Lê as informações do aparelho que importam para escolher o backend gráfico
 * e o nível de qualidade do jogo.
 *
 * Pode ser usado de duas formas:
 *  1. Antes do renderer existir: `getGPUInfo()` cria um canvas temporário, lê os
 *     dados e devolve o contexto para não gastar um slot de WebGL do navegador.
 *  2. Já com o jogo rodando: `readGPUFromContext(gl)` lê direto do contexto WebGL
 *     do renderer (ex.: para mostrar no painel F3).
 */

/** Backends que o jogo entende. */
export type GraphicsBackend = 'webgpu' | 'webgl2' | 'webgl1' | 'none';

/** Resumo do adaptador WebGPU (quando o navegador expõe essa informação). */
export interface GPUAdapterSummary {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
}

/** Tudo que o GPUDetector descobre sobre a GPU/CPU/navegador. */
export interface GPUDetectorInfo {
  /** Backend preferido: "webgpu" quando navigator.gpu existe; senão "webgl2" ou "webgl1". */
  backend: GraphicsBackend;
  /** Backend WebGL que realmente existe no canvas (webgl2 tem prioridade). */
  glBackend: 'webgl2' | 'webgl1' | 'none';
  /** Nome real da GPU (ex.: "NVIDIA GeForce RTX 3060/PCIe/SSE2"). */
  renderer: string;
  /** Fabricante da GPU (ex.: "NVIDIA Corporation"). */
  vendor: string;
  /** Valor de MAX_TEXTURE_SIZE (ex.: 16384). */
  maxTextureSize: number;
  /** Valor de MAX_RENDERBUFFER_SIZE (usado por filtros/pós-processamento). */
  maxRenderbufferSize: number;
  /** Extensões WebGL disponíveis (ex.: KHR_texture_compression_astc_ldr). */
  extensions: string[];
  /** Núcleos lógicos da CPU (navigator.hardwareConcurrency). */
  hardwareConcurrency: number;
  /** RAM aproximada em GB (navigator.deviceMemory). 0 = o navegador não informa. */
  deviceMemory: number;
  /** Densidade de pixels da tela (window.devicePixelRatio). */
  devicePixelRatio: number;
  /** true quando navigator.gpu existe (navegador com WebGPU). */
  webgpuAvailable: boolean;
  /** Adaptador WebGPU (preenchido depois por detectWebGPUAdapter()). */
  webgpuAdapter: GPUAdapterSummary | null;
  /** true quando a "GPU" é renderização por software (SwiftShader/llvmpipe): muito lenta. */
  isSoftware: boolean;
  /** true em celular/tablet com tela de toque. */
  isTouch: boolean;
}

/** Assinatura de renderização por software (GPU de mentira, feita na CPU). */
const SOFTWARE_GPU_RE = /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Microsoft Basic Render/i;

/** Executa uma leitura de GPU sem deixar um erro derrubar o jogo. */
function safeCall<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** Dados crus lidos de um contexto WebGL. */
export interface RawGLInfo {
  glBackend: 'webgl2' | 'webgl1';
  renderer: string;
  vendor: string;
  maxTextureSize: number;
  maxRenderbufferSize: number;
  extensions: string[];
}

/**
 * Lê renderer, vendor, MAX_TEXTURE_SIZE, MAX_RENDERBUFFER_SIZE e extensões
 * de um contexto WebGL já existente (WebGL2 ou WebGL1).
 */
export function readGPUFromContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext
): RawGLInfo {
  const isWebGL2 =
    typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

  // WEBGL_debug_renderer_info revela o nome real da GPU; sem ele, usa o genérico.
  const debugInfo = safeCall(() => gl.getExtension('WEBGL_debug_renderer_info'), null);
  const rendererParam = debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const vendorParam = debugInfo ? debugInfo.UNMASKED_VENDOR_WEBGL : gl.VENDOR;

  const renderer = String(safeCall(() => gl.getParameter(rendererParam), '') || '');
  const vendor = String(safeCall(() => gl.getParameter(vendorParam), '') || '');
  const maxTextureSize = Number(safeCall(() => gl.getParameter(gl.MAX_TEXTURE_SIZE), 0) || 0);
  const maxRenderbufferSize = Number(
    safeCall(() => gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), 0) || 0
  );
  const extensions = safeCall(() => gl.getSupportedExtensions(), [] as string[]) || [];

  return {
    glBackend: isWebGL2 ? 'webgl2' : 'webgl1',
    renderer,
    vendor,
    maxTextureSize,
    maxRenderbufferSize,
    extensions,
  };
}

/**
 * Descobre GPU/CPU/navegador. Se `gl` for passado, usa o contexto do renderer;
 * senão, cria um canvas temporário só para a leitura e libera o contexto no fim.
 */
export function detectGPUInfo(
  gl?: WebGLRenderingContext | WebGL2RenderingContext
): GPUDetectorInfo {
  let raw: RawGLInfo | null = null;

  if (gl) {
    raw = readGPUFromContext(gl);
  } else if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    const attrs: WebGLContextAttributes = {
      failIfMajorPerformanceCaveat: false,
      powerPreference: 'high-performance',
    };
    const tempGl = safeCall(
      () =>
        (canvas.getContext('webgl2', attrs) ||
          canvas.getContext('webgl', attrs) ||
          canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null,
      null
    );
    if (tempGl) {
      raw = readGPUFromContext(tempGl);
      // Devolve o contexto temporário: navegadores limitam quantos WebGL ficam abertos.
      safeCall(() => {
        tempGl.getExtension('WEBGL_lose_context')?.loseContext();
      }, undefined);
    }
  }

  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const navWithGpu = nav as unknown as { gpu?: unknown; deviceMemory?: number } | null;
  const webgpuAvailable = Boolean(navWithGpu?.gpu);
  const glBackend = raw?.glBackend ?? 'none';
  const renderer = raw?.renderer || 'GPU desconhecida';
  const isTouch =
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || (nav?.maxTouchPoints ?? 0) > 0);

  return {
    // Preferência: WebGPU > WebGL2 > WebGL1 > nenhum.
    backend: webgpuAvailable ? 'webgpu' : glBackend,
    glBackend,
    renderer,
    vendor: raw?.vendor || 'Desconhecido',
    maxTextureSize: raw?.maxTextureSize ?? 0,
    maxRenderbufferSize: raw?.maxRenderbufferSize ?? 0,
    extensions: raw?.extensions ?? [],
    hardwareConcurrency: nav?.hardwareConcurrency || 4,
    deviceMemory: Number(navWithGpu?.deviceMemory || 0),
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    webgpuAvailable,
    webgpuAdapter: null,
    isSoftware: SOFTWARE_GPU_RE.test(renderer),
    isTouch,
  };
}

/** Guarda o resultado para não repetir a leitura de GPU a cada chamada. */
let cachedInfo: GPUDetectorInfo | null = null;

/** Retorna as informações de GPU (calculadas uma única vez). */
export function getGPUInfo(
  gl?: WebGLRenderingContext | WebGL2RenderingContext
): GPUDetectorInfo {
  if (!cachedInfo) cachedInfo = detectGPUInfo(gl);
  return cachedInfo;
}

/**
 * Pede ao navegador o adaptador WebGPU real (assíncrono).
 * Retorna null se WebGPU não existir ou o adaptador for negado.
 */
export async function detectWebGPUAdapter(): Promise<GPUAdapterSummary | null> {
  if (typeof navigator === 'undefined') return null;
  const gpu = (
    navigator as unknown as {
      gpu?: {
        requestAdapter?: (opts?: { powerPreference?: string }) => Promise<unknown>;
      };
    }
  ).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') return null;

  try {
    const adapter = (await gpu.requestAdapter({ powerPreference: 'high-performance' })) as
      | {
          info?: Partial<GPUAdapterSummary>;
          requestAdapterInfo?: () => Promise<Partial<GPUAdapterSummary>>;
        }
      | null;
    if (!adapter) return null;
    const info =
      adapter.info ??
      (typeof adapter.requestAdapterInfo === 'function'
        ? await adapter.requestAdapterInfo()
        : {});
    return {
      vendor: String(info.vendor || ''),
      architecture: String(info.architecture || ''),
      device: String(info.device || ''),
      description: String(info.description || ''),
    };
  } catch {
    return null;
  }
}

/** Mostra no console (F12) um resumo do hardware detectado. */
export function logGPUInfo(info: GPUDetectorInfo): void {
  console.info(
    `[GPU] Renderer: ${info.renderer} | Vendor: ${info.vendor} | Backend preferido: ${info.backend.toUpperCase()} | WebGL: ${info.glBackend.toUpperCase()}`
  );
  console.info(
    `[GPU] MAX_TEXTURE_SIZE: ${info.maxTextureSize} | Extensões: ${info.extensions.length} | CPU: ${info.hardwareConcurrency} núcleos | RAM: ${info.deviceMemory || '?'} GB | DPR: ${info.devicePixelRatio}`
  );
  if (info.isSoftware) {
    console.warn(
      '[GPU] Renderização por SOFTWARE detectada (SwiftShader/llvmpipe). O jogo vai reduzir a qualidade ao mínimo.'
    );
  }
}

/** Texto curto com as informações de GPU (útil para painel de debug). */
export function formatGPUInfo(info: GPUDetectorInfo): string {
  return [
    `Renderer: ${info.renderer}`,
    `Vendor: ${info.vendor}`,
    `Backend: ${info.backend} (WebGL: ${info.glBackend})`,
    `WebGPU: ${info.webgpuAvailable ? 'disponível' : 'indisponível'}`,
    `MAX_TEXTURE_SIZE: ${info.maxTextureSize}`,
    `Extensões: ${info.extensions.length}`,
    `CPU: ${info.hardwareConcurrency} núcleos`,
    `RAM: ${info.deviceMemory || '?'} GB`,
    `DPR: ${info.devicePixelRatio}`,
  ].join(' | ');
}
