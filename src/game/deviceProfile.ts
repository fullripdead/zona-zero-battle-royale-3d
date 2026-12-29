import type { GraphicsQuality } from './types';
import { getGPUInfo } from './graphics/GPUDetector';

export type DeviceTier = 'low' | 'mid' | 'high';

export interface DeviceProfile {
  tier: DeviceTier;
  /** GPU exposta pelo WebGL (não confiável em navegadores com privacidade, mas ótima heurística) */
  gpu: string;
  cores: number;
  /** GB aproximados quando o navegador expõe navigator.deviceMemory */
  memory: number;
  isTouch: boolean;
  /** Aparelho de entrada muito fraco (PowerVR GE8322, 2 GB RAM…): ativa o modo sobrevivência */
  veryLow: boolean;
  /** Unisoc SC9863A (PowerVR GE8322) detectado: otimizações extras */
  isUnisocSC9863A: boolean;
  /**
   * Celular fraco/intermediário (classe Helio P80/G80/P70/P60: Mali-G52/G72, Adreno 5xx/6xx,
   * PowerVR): recebe perfil leve extra (mundo leve, distância curta, IA mais barata).
   */
  weakMobile: boolean;
  /** Preset gráfico recomendado para este aparelho no primeiro boot */
  suggestedQuality: GraphicsQuality;
}

// GPUs móveis de entrada/2016-2018 (Helio P30 = Mali-G71 MP2, Snapdragon 4xx/6xx antigos, PowerVR)
const WEAK_GPU =
  /mali-[gt]\d|mali-4\d\d|adreno\s*(4\d\d|5\d\d|60[0-9]|61[0-9]|62[0-9])|powervr|videocore|swiftshader|llvmpipe|softpipe|software|basic render/i;
// iGPU de notebook moderno roda bem, mas não é "forte"
const INTEGRATED_GPU = /intel|hd graphics|uhd graphics|gma|radeon graphics|vega \d+ graphics/i;
// GPUs de entrada real (Unisoc SC9863A = PowerVR GE8322, Mali-400/T, VideoCore)
const VERY_WEAK_GPU = /powervr|videocore|ge8[0-9]{3}|mali-4\d\d|mali-t\d{3}|\bgt\d{3}\b/i;
// Unisoc SC9863A específico (PowerVR GE8322, 8×A55 @1.6GHz, 2GB RAM)
const UNISOC_SC9863A = /unisoc|sc9863a|ge8322|powervr.*ge8/i;
// GPUs de celular fraco/intermediário (Helio P60/P70/G80/P80-class, Snapdragon 6xx antigo):
// Mali-G52/G57/G72 (poucos núcleos), Adreno 4xx/5xx/6xx baixos, PowerVR.
const WEAK_MOBILE_GPU = /mali-(g3\d|g5\d|g7[0-2]|t\d{3})|adreno\s*(4\d\d|5\d\d|6[0-3]\d)|powervr|ge8[0-9]{3}/i;
// GPUs móveis de topo. Antes só o sufixo "MP" era reconhecido: Mali-G77 MC9
// (Exynos/Dimensity) era lida como fraca e prendia o aparelho em BAIXO + 30 FPS.
const STRONG_GPU =
  /rtx|radeon rx|apple m\d|apple gpu|adreno\s*(6[5-9]\d|7\d\d|8\d\d)|mali-g(7[0-9]|8\d|9\d)\s*m[cp]([6-9]|1[0-9])|xclipse|geforce (gtx|rtx)/i;

function readGpuString(): string {
  if (typeof document === 'undefined') return '';
  try {
    // Reaproveita o GPUDetector (uma única leitura de GPU no boot).
    return getGPUInfo().renderer || '';
  } catch {
    return '';
  }
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0;
}

export function detectDeviceProfile(): DeviceProfile {
  const gpu = readGpuString();
  const gpuLower = gpu.toLowerCase();
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const memory =
    typeof navigator !== 'undefined'
      ? Number((navigator as unknown as { deviceMemory?: number }).deviceMemory || 0)
      : 0;
  const touch = isTouchDevice();

  const strongGpu = gpu.length > 0 && STRONG_GPU.test(gpu);
  // Uma GPU reconhecida como forte (Mali-G76 MP12, Adreno 7xx...) nunca cai no perfil fraco
  const weakGpu = gpu.length > 0 && WEAK_GPU.test(gpu) && !strongGpu;
  const integratedGpu = gpu.length > 0 && INTEGRATED_GPU.test(gpu);
  const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu);

  // Detecção específica do Unisoc SC9863A (PowerVR GE8322)
  const isUnisocSC9863A = UNISOC_SC9863A.test(gpuLower) ||
    (touch && memory > 0 && memory <= 2 && /powervr|ge8322|ge8[0-9]{3}/i.test(gpuLower));

  // "Sobrevivência": PowerVR/VideoCore/Mali antiga ou celular com 2 GB ou menos de RAM.
  // É o caso do Unisoc SC9863A (PowerVR GE8322, 8×A55, 720p).
  const veryLow = software || (gpu.length > 0 && VERY_WEAK_GPU.test(gpu) && !strongGpu) || (touch && memory > 0 && memory <= 2) || isUnisocSC9863A;

  let tier: DeviceTier = 'mid';
  if (software || weakGpu || cores <= 4 || (memory > 0 && memory <= 2)) {
    tier = 'low';
  }
  if (strongGpu && cores >= 8 && !weakGpu && !software) {
    tier = 'high';
  }
  // Celular com GPU desconhecida e pouca RAM: trata como fraco (bateria/térmica)
  if (touch && !strongGpu && !software && (memory > 0 ? memory <= 3 : cores <= 6)) {
    tier = 'low';
  }
  // iGPU de notebook (Intel/AMD integrada): fica no meio-termo, não no perfil extremo
  if (integratedGpu && !software && cores > 4 && memory !== 2) {
    tier = 'mid';
  }

  // Celular fraco/intermediário (Helio P80/G80/P70/P60): Mali-G52/G72, Adreno 5xx/6xx
  // antigos, PowerVR — ou aparelho de toque que já caiu no tier baixo. Recebe o perfil
  // leve extra para segurar FPS mesmo sem GPU dedicada.
  const weakMobileGpu =
    gpu.length > 0 && WEAK_MOBILE_GPU.test(gpu) && !strongGpu && !integratedGpu && !software;
  const weakMobile =
    touch &&
    !software &&
    (weakMobileGpu ||
      tier === 'low' ||
      (!strongGpu && ((memory > 0 && memory <= 3) || (memory === 0 && cores <= 6))));

  // Celular nunca abre em high/ultra: mesmo flagships sofrem com 100+ operadores,
  // sombras e vegetação instanciada. No PC o preset segue pelo tier da GPU.
  const suggestedQuality: GraphicsQuality = touch
    ? weakMobile
      ? 'potato'
      : tier === 'high'
        ? 'medium'
        : tier === 'mid'
          ? 'low'
          : 'potato'
    : tier === 'low'
      ? 'potato'
      : tier === 'mid'
        ? 'medium'
        : 'high';

  return {
    tier,
    gpu,
    cores,
    memory,
    isTouch: touch,
    veryLow,
    isUnisocSC9863A,
    weakMobile,
    suggestedQuality,
  };
}

let cachedProfile: DeviceProfile | null = null;

export function getDeviceProfile(): DeviceProfile {
  if (!cachedProfile) cachedProfile = detectDeviceProfile();
  return cachedProfile;
}
