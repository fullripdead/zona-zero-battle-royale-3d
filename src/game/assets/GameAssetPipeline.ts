import * as THREE from 'three';
import { GraphicsQuality } from '../types';
import { applyTextureQuality, setTextureQuality } from './TextureQuality';
import { disposeObject3D } from './disposeUtils';

interface LoadedLoaders {
  ktx2: {
    loadAsync: (url: string, onProgress?: (event: ProgressEvent) => void) => Promise<THREE.Texture>;
  } | null;
  gltf: {
    loadAsync: (url: string, onProgress?: (event: ProgressEvent) => void) => Promise<{ scene: THREE.Group }>;
  };
  draco: unknown;
  meshopt: unknown;
}

type LoaderCtor<T = object> = new (...args: never[]) => T;

/**
 * Pipeline único de assets externos:
 * - Texturas .ktx2 / .basis via KTX2Loader (Basis Universal -> transcodifica para GPU).
 * - Modelos .glb/.gltf com Draco (wasm) e Meshopt.
 * - Qualidade de textura (limite 512/1024/2048) e anisotropia adaptativa.
 * - Cache em memória e dispose explícito.
 *
 * Os loaders são importados sob demanda (dynamic import), então entram em chunks
 * separados e não atrasam o primeiro carregamento do jogo procedural.
 */
class GameAssetPipeline {
  private renderer: THREE.WebGLRenderer | null = null;
  private maxAnisotropy = 1;
  private quality: GraphicsQuality = 'high';
  private loadersPromise: Promise<LoadedLoaders> | null = null;
  private fallbackLoader = new THREE.TextureLoader();
  private textureCache = new Map<string, Promise<THREE.Texture>>();
  private modelCache = new Map<string, Promise<THREE.Group>>();

  configure(renderer: THREE.WebGLRenderer, quality: GraphicsQuality): void {
    this.renderer = renderer;
    this.maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    this.setQuality(quality);
  }

  setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    setTextureQuality(quality);
  }

  private async ensureLoaders(): Promise<LoadedLoaders> {
    if (!this.loadersPromise) {
      this.loadersPromise = (async () => {
        const [ktx2Mod, gltfMod, dracoMod, meshoptMod] = await Promise.all([
          import('three/examples/jsm/loaders/KTX2Loader.js'),
          import('three/examples/jsm/loaders/GLTFLoader.js'),
          import('three/examples/jsm/loaders/DRACOLoader.js'),
          import('three/examples/jsm/libs/meshopt_decoder.module.js'),
        ]);

        const KTX2LoaderCtor = ktx2Mod.KTX2Loader as unknown as LoaderCtor<{
          setTranscoderPath: (path: string) => void;
          setWorkerLimit: (limit: number) => void;
          detectSupport: (renderer: THREE.WebGLRenderer) => unknown;
          loadAsync: (url: string) => Promise<THREE.Texture>;
        }>;
        const ktx2 = new KTX2LoaderCtor();
        ktx2.setTranscoderPath('/libs/basis/');
        ktx2.setWorkerLimit(2);
        if (this.renderer) ktx2.detectSupport(this.renderer);

        const DRACOLoaderCtor = dracoMod.DRACOLoader as unknown as LoaderCtor<{
          setDecoderPath: (path: string) => void;
          setDecoderConfig: (config: { type: string }) => void;
          dispose: () => void;
        }>;
        const draco = new DRACOLoaderCtor();
        draco.setDecoderPath('/libs/draco/');
        draco.setDecoderConfig({ type: 'wasm' });

        const GLTFLoaderCtor = gltfMod.GLTFLoader as unknown as LoaderCtor<{
          setDRACOLoader: (loader: unknown) => void;
          setMeshoptDecoder: (decoder: unknown) => void;
          loadAsync: (url: string) => Promise<{ scene: THREE.Group }>;
        }>;
        const gltf = new GLTFLoaderCtor();
        gltf.setDRACOLoader(draco);
        gltf.setMeshoptDecoder(meshoptMod.MeshoptDecoder);

        return { ktx2, gltf, draco, meshopt: meshoptMod.MeshoptDecoder };
      })();
    }
    return this.loadersPromise;
  }

  /** Pré-carrega os decodificadores (KTX2/Basis, Draco, Meshopt) em chunks assíncronos. */
  async warmUp(): Promise<void> {
    await this.ensureLoaders();
  }

  async loadTexture(
    url: string,
    options: { colorSpace?: THREE.ColorSpace } = {}
  ): Promise<THREE.Texture> {
    const key = `${url}|${options.colorSpace ?? ''}`;
    let pending = this.textureCache.get(key);
    if (!pending) {
      pending = (async () => {
        const lower = url.split('?')[0].toLowerCase();
        let tex: THREE.Texture;
        if (lower.endsWith('.ktx2') || lower.endsWith('.basis')) {
          const loaders = await this.ensureLoaders();
          if (!loaders.ktx2) throw new Error('KTX2Loader indisponível');
          tex = await loaders.ktx2.loadAsync(url);
        } else {
          tex = await this.fallbackLoader.loadAsync(url);
        }
        if (options.colorSpace) tex.colorSpace = options.colorSpace;
        applyTextureQuality(tex, this.maxAnisotropy, this.quality);
        return tex;
      })();
      this.textureCache.set(key, pending);
    }
    return pending;
  }

  async loadModel(url: string): Promise<THREE.Group> {
    let pending = this.modelCache.get(url);
    if (!pending) {
      pending = (async () => {
        const loaders = await this.ensureLoaders();
        const gltf = await loaders.gltf.loadAsync(url);
        const model = gltf.scene;
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of materials) {
            if (!mat) continue;
            const record = mat as unknown as Record<string, unknown>;
            for (const key of Object.keys(record)) {
              const value = record[key];
              if (value && (value as THREE.Texture).isTexture) {
                applyTextureQuality(value as THREE.Texture, this.maxAnisotropy, this.quality);
              }
            }
          }
        });
        return model;
      })();
      this.modelCache.set(url, pending);
    }
    return pending;
  }

  /** Libera um asset específico do cache e da GPU. */
  async disposeTexture(url: string): Promise<void> {
    for (const [key, pending] of this.textureCache) {
      if (!key.startsWith(`${url}|`)) continue;
      try {
        (await pending).dispose();
      } catch {
        // asset que falhou ao carregar não tem GPU para liberar
      }
      this.textureCache.delete(key);
    }
  }

  /** Libera todos os modelos/texturas externos e os decodificadores. */
  disposeAll(): void {
    for (const pending of this.textureCache.values()) {
      void pending.then((tex) => tex.dispose()).catch(() => undefined);
    }
    this.textureCache.clear();
    for (const pending of this.modelCache.values()) {
      void pending.then((model) => disposeObject3D(model)).catch(() => undefined);
    }
    this.modelCache.clear();
    if (this.loadersPromise) {
      void this.loadersPromise
        .then((loaders) => {
          const draco = loaders.draco as { dispose?: () => void };
          draco.dispose?.();
        })
        .catch(() => undefined);
      this.loadersPromise = null;
    }
  }
}

export const gameAssets = new GameAssetPipeline();
