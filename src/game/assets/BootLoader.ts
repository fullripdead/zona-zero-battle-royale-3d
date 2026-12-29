import * as THREE from 'three';
import { getDeviceProfile } from '../deviceProfile';
import { loadSettings } from '../systems/ProgressionSystem';
import { createProceduralPBRMaps, ProceduralMapKind } from '../world/Terrain';
import { gameAssets } from './GameAssetPipeline';
import { setTextureQuality } from './TextureQuality';

const TERRAIN_KINDS: ProceduralMapKind[] = ['terrain', 'asphalt'];
const BUILDING_KINDS: ProceduralMapKind[] = [
  'concrete',
  'metal',
  'wood',
  'brick',
  'stucco',
  'roof_tile',
  'window_facade',
];
const PROP_KINDS: ProceduralMapKind[] = [
  'weapon_metal',
  'polymer_grip',
  'fabric_tactical',
  'tire_rubber',
];

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

interface PreloadManifest {
  textures?: string[];
  models?: string[];
}

/**
 * Carregamento progressivo do boot:
 * 1) baixa/instancia os decodificadores KTX2/Basis, Draco e Meshopt (chunks assíncronos);
 * 2) gera as texturas procedurais PBR em etapas, cedendo o frame entre elas para a tela de loading;
 * 3) se existir /assets/preload-manifest.json, carrega texturas KTX2 e modelos glTF em paralelo.
 * Tudo fica em cache, então o GameEngine reaproveita sem gerar de novo.
 */
export async function preloadGameBoot(
  onProgress: (percent: number, label: string) => void
): Promise<void> {
  const settings = loadSettings();
  const quality = settings.graphicsQuality;
  setTextureQuality(quality);
  const lowWorld = quality === 'low' || quality === 'potato';
  const profile = getDeviceProfile();
  // Mesmo critério do GameEngine.lowDetailAssets: reaproveita o cache sem gerar de novo.
  const lowDetail = profile.isTouch || profile.veryLow || profile.tier === 'low';

  onProgress(3, 'Carregando decodificadores de assets...');
  await nextFrame();
  try {
    await gameAssets.warmUp();
  } catch (error) {
    console.warn('[Assets] Falha ao pré-carregar decodificadores:', error);
  }

  const steps: Array<{ label: string; run: () => void }> = [
    ...TERRAIN_KINDS.map((kind) => ({
      label: `Gerando textura do terreno (${kind})...`,
      run: () => {
        createProceduralPBRMaps(kind, 16, lowDetail);
      },
    })),
    ...BUILDING_KINDS.map((kind) => ({
      label: `Gerando texturas de construção (${kind.replace('_', ' ')})...`,
      run: () => {
        createProceduralPBRMaps(kind, 16, lowWorld);
      },
    })),
    ...PROP_KINDS.map((kind) => ({
      label: `Gerando texturas de props (${kind.replace('_', ' ')})...`,
      run: () => {
        createProceduralPBRMaps(kind, 16, lowDetail);
      },
    })),
  ];

  for (let i = 0; i < steps.length; i++) {
    onProgress(10 + Math.round(((i + 0.5) / steps.length) * 70), steps[i].label);
    await nextFrame();
    steps[i].run();
    onProgress(10 + Math.round(((i + 1) / steps.length) * 70), steps[i].label);
    await nextFrame();
  }

  onProgress(82, 'Verificando modelos e texturas extras...');
  await nextFrame();

  try {
    const res = await fetch('/assets/preload-manifest.json', { cache: 'force-cache' });
    if (res.ok) {
      const manifest = (await res.json()) as PreloadManifest;
      const textures = manifest.textures ?? [];
      const models = manifest.models ?? [];
      const total = textures.length + models.length;
      let done = 0;
      const bump = (label: string): void => {
        done++;
        onProgress(82 + Math.round((done / Math.max(1, total)) * 16), label);
      };
      await Promise.all([
        ...textures.map(async (url) => {
          try {
            await gameAssets.loadTexture(url, { colorSpace: THREE.SRGBColorSpace });
          } catch (error) {
            console.warn('[Assets] Textura não carregada:', url, error);
          }
          bump(`Carregando textura ${done + 1}/${total}...`);
        }),
        ...models.map(async (url) => {
          try {
            await gameAssets.loadModel(url);
          } catch (error) {
            console.warn('[Assets] Modelo não carregado:', url, error);
          }
          bump(`Carregando modelo ${done + 1}/${total}...`);
        }),
      ]);
    }
  } catch {
    // Sem manifest: o jogo usa apenas os assets procedurais.
  }

  onProgress(99, 'Finalizando...');
  await nextFrame();
}
