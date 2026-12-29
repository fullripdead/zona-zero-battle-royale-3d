import * as THREE from 'three';
import { GraphicsQuality } from '../types';

/** Limite de textura por perfil de qualidade: 512 (baixo), 1024 (médio), 2048 (alto/ultra). */
export type TextureLimit = 512 | 1024 | 2048;

let activeQuality: GraphicsQuality = 'high';

export function setTextureQuality(quality: GraphicsQuality): void {
  activeQuality = quality;
}

export function getTextureQuality(): GraphicsQuality {
  return activeQuality;
}

export function getTextureLimit(quality: GraphicsQuality = activeQuality): TextureLimit {
  switch (quality) {
    case 'potato':
    case 'low':
      return 512;
    case 'medium':
      return 1024;
    default:
      return 2048;
  }
}

/** Anisotropia adaptativa: cresce com o preset, sempre limitada pelo que a GPU suporta. */
export function getAdaptiveAnisotropy(
  maxAnisotropy: number,
  quality: GraphicsQuality = activeQuality
): number {
  const cap =
    quality === 'potato'
      ? 1
      : quality === 'low'
        ? 2
        : quality === 'medium'
          ? 4
          : quality === 'high'
            ? 8
            : 16;
  return Math.max(1, Math.min(Math.max(1, maxAnisotropy), cap));
}

/**
 * Configura mipmaps, filtro trilinear e anisotropia adaptativa em uma textura.
 * Use antes do primeiro upload para GPU.
 */
export function applyTextureQuality(
  tex: THREE.Texture,
  maxAnisotropy: number,
  quality: GraphicsQuality = activeQuality
): THREE.Texture {
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = getAdaptiveAnisotropy(maxAnisotropy, quality);
  tex.needsUpdate = true;
  return tex;
}

/** Reduz um canvas para caber no limite de textura do perfil (mantém proporção). */
export function downscaleCanvasToLimit(
  canvas: HTMLCanvasElement,
  limit: number = getTextureLimit()
): HTMLCanvasElement {
  const maxDim = Math.max(canvas.width, canvas.height);
  if (maxDim <= limit) return canvas;
  const scale = limit / maxDim;
  const w = Math.max(1, Math.floor(canvas.width * scale));
  const h = Math.max(1, Math.floor(canvas.height * scale));
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, w, h);
  return out;
}
