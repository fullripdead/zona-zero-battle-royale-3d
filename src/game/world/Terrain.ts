import * as THREE from 'three';
import { MAP_HALF, TERRAIN_EXTENT } from '../constants';
import { SurfaceType, TimeOfDay } from '../types';
import { applyTextureQuality, getTextureLimit } from '../assets/TextureQuality';

export const WATER_LEVEL = -1.6;

export interface PBRMapSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export type ProceduralMapKind =
  | 'terrain'
  | 'concrete'
  | 'metal'
  | 'wood'
  | 'asphalt'
  | 'brick'
  | 'stucco'
  | 'roof_tile'
  | 'window_facade'
  | 'weapon_metal'
  | 'polymer_grip'
  | 'fabric_tactical'
  | 'tire_rubber';

const pbrMapCache = new Map<string, PBRMapSet>();

/** Libera todas as texturas procedurais PBR do cache (usado no dispose do motor). */
export function clearTerrainTextureCache(): void {
  for (const set of pbrMapCache.values()) {
    set.map.dispose();
    set.normalMap.dispose();
    set.roughnessMap.dispose();
  }
  pbrMapCache.clear();
}

function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

/**
 * Gera mapas PBR completos em alta definição (512x512 para superfícies do mundo, 256x256 para props)
 * usando manipulação direta de ImageData (muito mais rápida que fillRect) + cache compartilhado.
 */
export function createProceduralPBRMaps(
  kind: ProceduralMapKind,
  maxAnisotropy: number,
  lowQuality = false
): PBRMapSet {
  const textureLimit = getTextureLimit();
  const cacheKey = `${kind}_${lowQuality ? 'low' : 'hi'}_${textureLimit}`;
  const cached = pbrMapCache.get(cacheKey);
  if (cached) return cached;

  const isTerrainOrRoad = kind === 'terrain' || kind === 'asphalt';
  const isBuildingKind =
    kind === 'concrete' ||
    kind === 'metal' ||
    kind === 'wood' ||
    kind === 'brick' ||
    kind === 'stucco' ||
    kind === 'roof_tile' ||
    kind === 'window_facade';
  // Tamanho base por tipo, sempre limitado ao teto do perfil (512/1024/2048).
  const baseSize = isTerrainOrRoad
    ? lowQuality
      ? 256
      : 512
    : isBuildingKind
      ? lowQuality
        ? 64
        : 128
      : lowQuality
        ? 128
        : 256;
  const size = Math.min(baseSize, textureLimit);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const actx = albedoCanvas.getContext('2d')!;
  const aImg = actx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;
  const rImg = rctx.createImageData(size, size);

  const height = new Float32Array(size * size);
  const invSize = 1 / size;

  for (let y = 0; y < size; y++) {
    const ny = y * invSize;
    for (let x = 0; x < size; x++) {
      const nx = x * invSize;
      const idx = y * size + x;
      const p = idx * 4;

      let r = 128;
      let g = 128;
      let b = 128;
      let rough = 200;
      let h = 0.5;

      if (kind === 'concrete') {
        // Textura fina e leve para paredes/reboco das casas (menos ruído e carregamento rápido)
        const f1 = fbm2D(nx * 8, ny * 8, 2);
        const f2 = hash2D(x * 0.75, y * 0.75);
        const seam = x < 2 || y < 2;

        const base = 136 + f1 * 18 + (f2 - 0.5) * 8;
        r = base;
        g = base + 1;
        b = base + 3;
        h = f1 * 0.4 + f2 * 0.15;
        rough = 205 + f1 * 24;

        if (seam) {
          r *= 0.86;
          g *= 0.86;
          b *= 0.88;
          h = 0.25;
          rough = 225;
        }
      } else if (kind === 'metal') {
        // Chapa metálica corrugada industrial com desgaste nas cristas
        const rib = Math.sin(ny * Math.PI * 16);
        const ridgeWear = Math.max(0, rib);
        const brush = fbm2D(nx * 40, ny * 6, 3);
        const rust = Math.max(0, fbm2D(nx * 9 + 4.1, ny * 9 + 2.7, 3) - 0.62) * 2.6;
        const rivet =
          (x % 64 < 5 && y % 64 < 5) &&
          Math.hypot((x % 64) - 2.5, (y % 64) - 2.5) < 2.3;

        r = 76 + ridgeWear * 26 + brush * 18 + rust * 55;
        g = 86 + ridgeWear * 28 + brush * 18 + rust * 20;
        b = 98 + ridgeWear * 30 + brush * 20 - rust * 15;
        h = 0.5 + rib * 0.34 + brush * 0.1;
        rough = 92 + (1 - ridgeWear) * 46 + rust * 110;

        if (rivet) {
          r += 32;
          g += 32;
          b += 34;
          h = 0.96;
          rough = 72;
        }
      } else if (kind === 'wood') {
        const plankIdx = Math.floor(ny * 8);
        const plankOff = hash2D(plankIdx, 13.7) * 50;
        const warp = fbm2D(nx * 5 + plankOff, ny * 18, 3) * 0.45;
        const grain = Math.sin((ny * 68 + warp * 14) * Math.PI) * 0.5 + 0.5;
        const plankSeam = (y % Math.floor(size / 8)) < 2;
        const shade = 0.88 + hash2D(plankIdx, 4.2) * 0.24;

        r = (92 + grain * 44) * shade;
        g = (62 + grain * 32) * shade;
        b = (38 + grain * 20) * shade;
        h = 0.45 + grain * 0.3;
        rough = 175 + (1 - grain) * 55;

        if (plankSeam) {
          r *= 0.45;
          g *= 0.45;
          b *= 0.45;
          h = 0.06;
          rough = 245;
        }
      } else if (kind === 'asphalt') {
        const agg = hash2D(x * 0.9, y * 0.9);
        const fine = hash2D(x * 2.3 + 7.1, y * 2.3 - 3.4);
        const base = 42 + agg * 18 + fine * 10;
        r = base;
        g = base + 1;
        b = base + 3;
        h = 0.35 + agg * 0.42 + fine * 0.23;
        rough = 182 + agg * 48;
      } else if (kind === 'weapon_metal') {
        // Aço anodizado escovado longitudinalmente
        const brush = fbm2D(nx * 56, ny * 6, 3);
        const micro = hash2D(x * 0.7, y * 0.7);
        const base = 188 + brush * 34 + (micro - 0.5) * 14;
        r = base;
        g = base;
        b = base + 4;
        h = 0.5 + brush * 0.25 + micro * 0.08;
        rough = 72 + (1 - brush) * 58;
      } else if (kind === 'polymer_grip') {
        // Textura pontilhada (stippling) para empunhadura e coronha
        const cellX = (x % 6) - 2.5;
        const cellY = (y % 6) - 2.5;
        const bump = Math.max(0, 1 - Math.hypot(cellX, cellY) * 0.42);
        const n = hash2D(x, y);
        const base = 38 + bump * 24 + n * 10;
        r = base;
        g = base + 1;
        b = base + 3;
        h = 0.35 + bump * 0.55;
        rough = 205 - bump * 35;
      } else if (kind === 'fabric_tactical') {
        // Tecido Ripstop tático com trama cruzada
        const gridX = x % 8 === 0 ? 1 : 0;
        const gridY = y % 8 === 0 ? 1 : 0;
        const weave = ((x + y) % 2) * 0.12;
        const rip = Math.max(gridX, gridY);
        const f = fbm2D(nx * 16, ny * 16, 3);
        const base = 205 + f * 35 - rip * 26;
        r = base;
        g = base;
        b = base;
        h = 0.42 + weave + rip * 0.38;
        rough = 215 - rip * 20;
      } else if (kind === 'tire_rubber') {
        // Banda de rodagem off-road para pneus
        const tread = Math.sin(ny * Math.PI * 12 + Math.abs(nx - 0.5) * 8) > 0.15 ? 1 : 0;
        const grain = hash2D(x * 0.8, y * 0.8);
        const base = 24 + tread * 16 + grain * 10;
        r = base;
        g = base;
        b = base + 2;
        h = 0.22 + tread * 0.65 + grain * 0.1;
        rough = 225 - tread * 30;
      } else if (kind === 'brick') {
        // Tijolo aparente arquitetônico com argamassa e variação de queima
        const rows = 8;
        const cols = 4;
        const rowIdx = Math.floor(ny * rows);
        const rowFrac = (ny * rows) % 1;
        const shift = (rowIdx % 2) * 0.5;
        const colIdx = Math.floor((nx * cols + shift) % cols);
        const colFrac = (nx * cols + shift) % 1;
        const isMortar = rowFrac < 0.11 || colFrac < 0.065;
        const brickSeed = hash2D(colIdx * 13.7 + rowIdx * 7.1, rowIdx * 5.3);
        const grain = fbm2D(nx * 14, ny * 14, 3);
        if (isMortar) {
          r = 148 + grain * 18;
          g = 142 + grain * 18;
          b = 132 + grain * 16;
          h = 0.22 + grain * 0.1;
          rough = 238;
        } else {
          const shade = 0.84 + brickSeed * 0.32;
          r = (162 + grain * 24) * shade;
          g = (88 + grain * 18) * shade;
          b = (68 + grain * 14) * shade;
          h = 0.72 + grain * 0.22;
          rough = 205 + (1 - grain) * 28;
        }
      } else if (kind === 'stucco') {
        // Reboco/estuque residencial realista com textura fina e sutis marcas de clima
        const coarse = fbm2D(nx * 6, ny * 6, 3);
        const fine = valueNoise2D(nx * 28, ny * 28);
        const streaks = Math.sin(nx * Math.PI * 6 + coarse * 2.5) * 0.04;
        const v = 186 + coarse * 32 + (fine - 0.5) * 18 - Math.max(0, ny - 0.7) * 26 + streaks * 40;
        r = v + 4;
        g = v + 1;
        b = v - 4;
        h = 0.45 + coarse * 0.25 + fine * 0.22;
        rough = 212 + (1 - fine) * 26;
      } else if (kind === 'roof_tile') {
        // Telhas cerâmicas/ardósia escalonadas em ondas
        const rows = 8;
        const cols = 10;
        const rowF = (ny * rows) % 1;
        const colWave = Math.sin(nx * cols * Math.PI * 2) * 0.5 + 0.5;
        const shadowBand = rowF < 0.16 ? 0.62 : 0.85 + rowF * 0.18;
        const grain = valueNoise2D(nx * 20, ny * 20);
        const base = (118 + colWave * 36 + grain * 22) * shadowBand;
        r = base * 1.18;
        g = base * 0.78;
        b = base * 0.64;
        h = 0.32 + colWave * 0.42 + (rowF < 0.16 ? -0.18 : 0.14);
        rough = 178 + (1 - colWave) * 42;
      } else if (kind === 'window_facade') {
        // Fachada envidraçada moderna com montantes metálicos e vidro reflexivo escuro
        const wx = (nx * 4) % 1;
        const wy = (ny * 2) % 1;
        const isMullion = wx < 0.11 || wx > 0.89 || wy < 0.14 || wy > 0.86;
        const paneSeed = hash2D(Math.floor(nx * 4) * 9.3, Math.floor(ny * 2) * 17.1);
        if (isMullion) {
          r = 44;
          g = 49;
          b = 58;
          h = 0.86;
          rough = 135;
        } else {
          const refl = Math.sin((wx + wy) * Math.PI) * 28 + (paneSeed > 0.78 ? 22 : 0);
          r = 38 + refl * 0.65;
          g = 56 + refl * 0.85;
          b = 76 + refl * 1.05;
          h = 0.24;
          rough = 36 + paneSeed * 20;
        }
      } else {
        // Terreno: grama fibrosa + solo orgânico + micro pedregulhos
        const f = fbm2D(nx * 14, ny * 14, 4);
        const blades = fbm2D(nx * 46, ny * 18, 3);
        const grit = hash2D(x * 0.85, y * 0.85);
        r = 78 + f * 34 + blades * 20 + (grit - 0.5) * 14;
        g = 104 + f * 40 + blades * 28 + (grit - 0.5) * 14;
        b = 58 + f * 22 + blades * 12 + (grit - 0.5) * 10;
        h = f * 0.48 + blades * 0.36 + grit * 0.16;
        rough = 210 + (1 - blades) * 32;
      }

      aImg.data[p] = Math.max(0, Math.min(255, Math.round(r)));
      aImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      aImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      aImg.data[p + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(rough)));
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = h;
    }
  }

  actx.putImageData(aImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  // Converte altura em Normal Map RGB linear via operador Sobel
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nctx = normalCanvas.getContext('2d')!;
  const nImg = nctx.createImageData(size, size);
  const strength =
    kind === 'metal' || kind === 'tire_rubber'
      ? 2.8
      : kind === 'polymer_grip' || kind === 'wood'
        ? 2.3
        : kind === 'weapon_metal'
          ? 1.5
          : 1.9;

  for (let y = 0; y < size; y++) {
    const ym1 = (y - 1 + size) % size;
    const yp1 = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm1 = (x - 1 + size) % size;
      const xp1 = (x + 1) % size;

      const tl = height[ym1 * size + xm1];
      const l = height[y * size + xm1];
      const bl = height[yp1 * size + xm1];
      const tr = height[ym1 * size + xp1];
      const r = height[y * size + xp1];
      const br = height[yp1 * size + xp1];
      const t = height[ym1 * size + x];
      const b = height[yp1 * size + x];

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p = (y * size + x) * 4;
      nImg.data[p] = Math.round((nx * 0.5 + 0.5) * 255);
      nImg.data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nImg.data[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nImg.data[p + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);

  const cfgTex = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    // Mipmaps + anisotropia adaptativa por perfil de qualidade (prédios ficam em 1x).
    applyTextureQuality(tex, maxAnisotropy);
    if (isBuildingKind) tex.anisotropy = 1;
    return tex;
  };

  const result: PBRMapSet = {
    map: cfgTex(albedoCanvas, true),
    normalMap: cfgTex(normalCanvas, false),
    roughnessMap: cfgTex(roughCanvas, false),
  };
  pbrMapCache.set(cacheKey, result);
  return result;
}

/** Mantido para compatibilidade direta */
export function createProceduralTexture(
  kind: ProceduralMapKind,
  maxAnisotropy: number
): THREE.CanvasTexture {
  return createProceduralPBRMaps(kind, maxAnisotropy).map;
}

/** Smoothstep utilitário */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Plataformas planas onde ficam as arenas de TDM. O terreno é nivelado dentro de
 * `inner` (metros) e volta suavemente ao normal até `outer`, assim muros, caixotes
 * e jogadores ficam no mesmo chão horizontal, sem flutuar nem afundar.
 */
export interface FlatPad {
  x: number;
  z: number;
  height: number;
  inner: number;
  outer: number;
}

export const TDM_FLAT_PADS: FlatPad[] = [
  { x: -480, z: 250, height: 1.2, inner: 78, outer: 138 },
  { x: 430, z: 70, height: 1.0, inner: 80, outer: 140 },
  { x: -520, z: -110, height: 1.35, inner: 76, outer: 134 },
];

/** Verdadeiro se o ponto fica na área plana de alguma arena de TDM. */
export function insideTdmPad(x: number, z: number, margin = 0): boolean {
  for (let i = 0; i < TDM_FLAT_PADS.length; i++) {
    const pad = TDM_FLAT_PADS[i];
    if (Math.hypot(x - pad.x, z - pad.z) < pad.inner + margin) return true;
  }
  return false;
}

/**
 * Núcleo determinístico da altura do terreno (usado só pelo cache abaixo).
 * Custo alto: ~10 hipots + dezenas de senos/cossenos por chamada.
 */
function computeGroundHeightAt(x: number, z: number): number {
  const n1 = Math.sin(x * 0.0062) * Math.cos(z * 0.0062) * 5.2;
  const n2 = Math.sin(x * 0.016 + 1.2) * Math.sin(z * 0.015 - 0.7) * 1.8;
  const n3 = Math.cos((x + z) * 0.0032) * 3.4;
  let h = n1 + n2 + n3;

  const distCity = Math.hypot(x, z);
  const cityFlat = 1 - smoothstep(145, 230, distCity);
  h = THREE.MathUtils.lerp(h, 0.5, cityFlat);

  const distMil = Math.hypot(x + 580, z + 480);
  const milFlat = 1 - smoothstep(130, 220, distMil);
  h = THREE.MathUtils.lerp(h, 2.2, milFlat);

  const distFac = Math.hypot(x - 560, z + 420);
  const facFlat = 1 - smoothstep(125, 205, distFac);
  h = THREE.MathUtils.lerp(h, 1.0, facFlat);

  const distRef = Math.hypot(x - 820, z - 40);
  const refFlat = 1 - smoothstep(110, 190, distRef);
  h = THREE.MathUtils.lerp(h, 1.4, refFlat);

  const distVil = Math.hypot(x + 820, z + 30);
  const vilFlat = 1 - smoothstep(110, 190, distVil);
  h = THREE.MathUtils.lerp(h, 1.1, vilFlat);

  // 4 Novas Cidades Urbanas (platôs nivelados para prédios de 6 andares e bairros)
  const distNorthMetro = Math.hypot(x - 210, z + 460);
  const northMetroFlat = 1 - smoothstep(125, 195, distNorthMetro);
  h = THREE.MathUtils.lerp(h, 1.3, northMetroFlat);

  const distHorizon = Math.hypot(x + 320, z - 310);
  const horizonFlat = 1 - smoothstep(130, 200, distHorizon);
  h = THREE.MathUtils.lerp(h, 1.0, horizonFlat);

  const distPorto = Math.hypot(x - 780, z - 560);
  const portoFlat = 1 - smoothstep(120, 185, distPorto);
  h = THREE.MathUtils.lerp(h, 1.15, portoFlat);

  const distAurora = Math.hypot(x - 760, z + 680);
  const auroraFlat = 1 - smoothstep(115, 180, distAurora);
  h = THREE.MathUtils.lerp(h, 1.5, auroraFlat);

  const distMtn = Math.sqrt((x + 40) * (x + 40) + (z + 780) * (z + 780));
  const mtnRise = 1 - smoothstep(35, 260, distMtn);
  h += mtnRise * 46.0;

  // Morros e platôs estratégicos distribuídos pelo mapa (fora das estradas principais)
  const addHill = (hx: number, hz: number, innerR: number, outerR: number, height: number) => {
    const d = Math.hypot(x - hx, z - hz);
    if (d >= outerR) return;
    const rise = 1 - smoothstep(innerR, outerR, d);
    h += rise * height;
  };
  addHill(-310, -290, 48, 175, 22.5); // Morro Noroeste
  addHill(320, -680, 45, 170, 24.0);  // Morro Norte-Leste
  addHill(780, -320, 45, 165, 20.0);  // Morro Leste
  addHill(-410, 680, 50, 185, 23.5);  // Morro Sudoeste
  addHill(430, 790, 46, 175, 21.5);   // Morro Sudeste
  addHill(-720, -250, 38, 140, 15.5); // Colina Militar Sul
  addHill(280, -250, 36, 130, 14.0);  // Colina Central Leste

  const distLake = Math.hypot(x - 520, z - 440);
  const lakeDip = 1 - smoothstep(75, 195, distLake);
  h -= lakeDip * 7.2;

  const distFields = Math.hypot(x - 20, z - 740);
  const fieldFlat = 1 - smoothstep(120, 230, distFields);
  h = THREE.MathUtils.lerp(h, 1.2 + Math.sin(x * 0.015) * 0.9, fieldFlat * 0.72);

  // Piso totalmente plano das arenas de TDM (aplicado por último para vencer
  // morros, depressões e o platô do lago).
  for (let p = 0; p < TDM_FLAT_PADS.length; p++) {
    const pad = TDM_FLAT_PADS[p];
    const dPad = Math.hypot(x - pad.x, z - pad.z);
    if (dPad >= pad.outer) continue;
    const padFlat = 1 - smoothstep(pad.inner, pad.outer, dPad);
    h = THREE.MathUtils.lerp(h, pad.height, padFlat);
  }

  // Garante corredores das rodovias principais e das 4 vilas marginais sempre acima do nível da água
  const corridorX = (1 - smoothstep(18, 66, Math.abs(x))) * (1 - smoothstep(880, 1060, Math.abs(z)));
  const corridorZ = (1 - smoothstep(18, 66, Math.abs(z))) * (1 - smoothstep(880, 1060, Math.abs(x)));
  const roadFloorMask = Math.max(corridorX, corridorZ);
  if (roadFloorMask > 0.01 && h < 0.8) {
    h = THREE.MathUtils.lerp(h, 0.85, roadFloorMask);
  }

  const edgeDist = Math.max(Math.abs(x), Math.abs(z));
  if (edgeDist > MAP_HALF - 25) {
    const rim = smoothstep(MAP_HALF - 25, MAP_HALF + 45, edgeDist);
    const cliff = Math.sin(x * 0.025) * Math.cos(z * 0.025) * 7 + 16;
    const drop = smoothstep(MAP_HALF + 65, TERRAIN_EXTENT * 0.5, edgeDist);
    h += rim * cliff - drop * 28;
  }

  return h;
}

/**
 * Cache direto (open addressing) de groundHeightAt.
 * A altura do terreno é pura (mesma entrada = mesma saída), e esta função é a mais
 * chamada do jogo: jogador, 150 bots, veículos, colisões, raycasts de tiro e o
 * passo de terreno do raycast a cada 3 m. Sem cache, cada consulta repete ~10 raízes
 * e ~20 senos/cossenos. Chaves guardadas em Float64 e comparadas exatamente: uma
 * colisão de hash apenas gera um miss (recalcula), nunca um valor errado.
 */
const GH_CACHE_SIZE = 4096;
const GH_CACHE_MASK = GH_CACHE_SIZE - 1;
const ghCacheX = new Float64Array(GH_CACHE_SIZE);
const ghCacheZ = new Float64Array(GH_CACHE_SIZE);
const ghCacheY = new Float64Array(GH_CACHE_SIZE);
const ghCacheFilled = new Uint8Array(GH_CACHE_SIZE);

/** Função determinística de altura do terreno em qualquer coordenada (x, z). */
export function groundHeightAt(x: number, z: number): number {
  const xi = Math.round(x * 512);
  const zi = Math.round(z * 512);
  const slot =
    (Math.imul(xi | 0, 73856093) ^ Math.imul(zi | 0, 19349663)) & GH_CACHE_MASK;
  if (ghCacheFilled[slot] === 1 && ghCacheX[slot] === x && ghCacheZ[slot] === z) {
    return ghCacheY[slot];
  }
  const y = computeGroundHeightAt(x, z);
  ghCacheFilled[slot] = 1;
  ghCacheX[slot] = x;
  ghCacheZ[slot] = z;
  ghCacheY[slot] = y;
  return y;
}

let activeTerrainSegments = 168;

/**
 * Retorna a altura exata do triângulo renderizado da malha do terreno em (x, z),
 * evitando que vértices grosseiros do terreno furem o asfalto ou façam a rua flutuar em morros.
 */
export function renderedTerrainHeightAt(x: number, z: number): number {
  const segs = activeTerrainSegments;
  const gx = THREE.MathUtils.clamp((x / TERRAIN_EXTENT + 0.5) * segs, 0, segs - 1e-4);
  const gz = THREE.MathUtils.clamp((z / TERRAIN_EXTENT + 0.5) * segs, 0, segs - 1e-4);
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const step = TERRAIN_EXTENT / segs;
  const half = TERRAIN_EXTENT * 0.5;
  const x0 = ix * step - half;
  const x1 = (ix + 1) * step - half;
  const z0 = iz * step - half;
  const z1 = (iz + 1) * step - half;

  const h01 = groundHeightAt(x0, z1);
  const h10 = groundHeightAt(x1, z0);
  if (fx + fz <= 1) {
    const h00 = groundHeightAt(x0, z0);
    return h00 + fx * (h10 - h00) + fz * (h01 - h00);
  }
  const h11 = groundHeightAt(x1, z1);
  return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
}

/** Normal aproximada do terreno para alinhar veículos e props à inclinação */
export function groundNormalAt(x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
  const eps = 1.2;
  const hL = groundHeightAt(x - eps, z);
  const hR = groundHeightAt(x + eps, z);
  const hD = groundHeightAt(x, z - eps);
  const hU = groundHeightAt(x, z + eps);
  return target.set(hL - hR, 2 * eps, hD - hU).normalize();
}

/**
 * Elevação extra das faixas de asfalto, ciclovias, calçadas, anel viário e cruzamentos
 * construídos em MapBuilder.ts sobre `Math.max(groundHeightAt, renderedTerrainHeightAt)`.
 */
export function roadElevationOffsetAt(x: number, z: number): number {
  let lift = 0;
  const ax = Math.abs(x);
  const az = Math.abs(z);

  // Cruzamento central (21m x 21m, yLift = 0.195)
  if (ax <= 10.6 && az <= 10.6) {
    lift = Math.max(lift, 0.195);
  }

  // Cruzamentos do anel viário (±116m)
  if (
    (ax <= 8.85 && Math.abs(az - 116) <= 8.85) ||
    (az <= 8.85 && Math.abs(ax - 116) <= 8.85)
  ) {
    lift = Math.max(lift, 0.195);
  }
  if (Math.abs(ax - 116) <= 7.6 && Math.abs(az - 116) <= 7.6) {
    lift = Math.max(lift, 0.195);
  }

  // Cruzamentos periféricos (±320m)
  if (
    (ax <= 8.35 && Math.abs(az - 320) <= 8.35) ||
    (az <= 8.35 && Math.abs(ax - 320) <= 8.35)
  ) {
    lift = Math.max(lift, 0.192);
  }

  // Avenida principal N-S (alongZ = true, length = 1820 -> az <= 910)
  if (az <= 910) {
    if (ax <= 6.55) lift = Math.max(lift, 0.14);
    else if (ax >= 6.45 && ax <= 8.85) lift = Math.max(lift, 0.165);
    else if (ax >= 8.75 && ax <= 11.05) lift = Math.max(lift, 0.21);
  }

  // Avenida principal L-O (alongZ = false, length = 1820 -> ax <= 910)
  if (ax <= 910) {
    if (az <= 6.55) lift = Math.max(lift, 0.155);
    else if (az >= 6.45 && az <= 8.85) lift = Math.max(lift, 0.175);
    else if (az >= 8.75 && az <= 11.05) lift = Math.max(lift, 0.22);
  }

  // Anel viário secundário (±116m, length = 246 -> ±123m)
  if (az <= 123) {
    const dRingX = Math.abs(ax - 116);
    if (dRingX <= 4.75) lift = Math.max(lift, 0.145);
    else if (Math.abs(ax - 121.8) <= 1.05) lift = Math.max(lift, 0.168);
  }
  if (ax <= 123) {
    const dRingZ = Math.abs(az - 116);
    if (dRingZ <= 4.75) lift = Math.max(lift, 0.158);
    else if (Math.abs(az - 121.8) <= 1.05) lift = Math.max(lift, 0.178);
  }

  return lift;
}

/**
 * Altura exata da superfície visual do solo (malha triangular do terreno + asfalto/calçadas/cruzamentos),
 * garantindo que rodas de veículos e pés de personagens nunca afundem em morros ou no asfalto.
 */
export function visualGroundHeightAt(x: number, z: number): number {
  const meshY = renderedTerrainHeightAt(x, z);
  const roadLift = roadElevationOffsetAt(x, z);
  if (roadLift > 0) {
    return Math.max(groundHeightAt(x, z), meshY) + roadLift;
  }
  return Math.max(meshY, groundHeightAt(x, z) - 0.04);
}

/** Normal da superfície visual (incluindo malha triangular e vias asfaltadas) */
export function visualGroundNormalAt(x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
  const eps = 1.05;
  const hL = visualGroundHeightAt(x - eps, z);
  const hR = visualGroundHeightAt(x + eps, z);
  const hD = visualGroundHeightAt(x, z - eps);
  const hU = visualGroundHeightAt(x, z + eps);
  return target.set(hL - hR, 2 * eps, hD - hU).normalize();
}

/** Tipo de superfície no solo para som de passos e impactos */
export function surfaceAt(x: number, z: number): SurfaceType {
  const h = groundHeightAt(x, z);
  if (h <= WATER_LEVEL + 0.15) return 'water';
  if (Math.hypot(x, z) < 195) return 'concrete';
  if (Math.hypot(x + 580, z + 480) < 175) return 'concrete';
  if (Math.hypot(x - 560, z + 420) < 170) return 'metal';
  if (Math.hypot(x - 820, z - 40) < 155) return 'metal';
  if (Math.hypot(x + 820, z + 30) < 155) return 'concrete';
  if (Math.hypot(x - 210, z + 460) < 155) return 'concrete';
  if (Math.hypot(x + 320, z - 310) < 165) return 'concrete';
  if (Math.hypot(x - 780, z - 560) < 150) return 'concrete';
  if (Math.hypot(x - 760, z + 680) < 145) return 'concrete';
  if (h > 14.5 || Math.hypot(x + 40, z + 780) < 180) return 'rock';
  if (Math.hypot(x - 520, z - 440) < 210) return 'sand';
  if ((Math.abs(x) < 7.5 && Math.abs(z) < 1040) || (Math.abs(z) < 7.5 && Math.abs(x) < 1040)) {
    return 'concrete';
  }
  return 'grass';
}

/** Configurações visuais para os 8 Skyboxes atmosféricos */
export interface SkyboxPreset {
  label: string;
  sunPos: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  starsIntensity: number;
  cloudCoverage: number;
  cloudDarkness: number;
  auroraIntensity: number;
  moonMode: number;
}

export const TIME_OF_DAY_PRESETS: Record<TimeOfDay, SkyboxPreset> = {
  morning: {
    label: 'Manhã',
    sunPos: [210, 145, 95],
    sunColor: 0xffe8c8,
    sunIntensity: 1.5,
    hemiSky: 0xd4ebff,
    hemiGround: 0x454d35,
    hemiIntensity: 0.78,
    skyTop: 0x3b78b8,
    skyHorizon: 0xb7d4ea,
    fogColor: 0xaac6de,
    fogDensity: 0.0014,
    exposure: 1.08,
    starsIntensity: 0.0,
    cloudCoverage: 0.42,
    cloudDarkness: 0.0,
    auroraIntensity: 0.0,
    moonMode: 0.0,
  },
  afternoon: {
    label: 'Tarde',
    sunPos: [140, 235, 110],
    sunColor: 0xfff3db,
    sunIntensity: 1.65,
    hemiSky: 0xcbe4ff,
    hemiGround: 0x3b442b,
    hemiIntensity: 0.72,
    skyTop: 0x2b6cb0,
    skyHorizon: 0x93b7d4,
    fogColor: 0x8eaac4,
    fogDensity: 0.0013,
    exposure: 1.06,
    starsIntensity: 0.0,
    cloudCoverage: 0.46,
    cloudDarkness: 0.0,
    auroraIntensity: 0.0,
    moonMode: 0.0,
  },
  sunset: {
    label: 'Pôr do Sol',
    sunPos: [-260, 68, 175],
    sunColor: 0xff8a47,
    sunIntensity: 1.75,
    hemiSky: 0xffb380,
    hemiGround: 0x2c2530,
    hemiIntensity: 0.62,
    skyTop: 0x2a294d,
    skyHorizon: 0xe38354,
    fogColor: 0x9c6d63,
    fogDensity: 0.00165,
    exposure: 1.12,
    starsIntensity: 0.16,
    cloudCoverage: 0.56,
    cloudDarkness: 0.12,
    auroraIntensity: 0.0,
    moonMode: 0.0,
  },
  night: {
    label: 'Noite Estrelada',
    sunPos: [-160, 195, -140],
    sunColor: 0xbfd8ff,
    sunIntensity: 0.92,
    hemiSky: 0x4b6a9b,
    hemiGround: 0x161d29,
    hemiIntensity: 0.62,
    skyTop: 0x050a18,
    skyHorizon: 0x162642,
    fogColor: 0x111d33,
    fogDensity: 0.00145,
    exposure: 1.16,
    starsIntensity: 1.0,
    cloudCoverage: 0.28,
    cloudDarkness: 0.78,
    auroraIntensity: 0.0,
    moonMode: 1.0,
  },
  storm: {
    label: 'Tempestade',
    sunPos: [120, 170, -180],
    sunColor: 0xaab9c8,
    sunIntensity: 0.95,
    hemiSky: 0x6c7c8c,
    hemiGround: 0x262c28,
    hemiIntensity: 0.72,
    skyTop: 0x1d2630,
    skyHorizon: 0x52606e,
    fogColor: 0x495663,
    fogDensity: 0.00215,
    exposure: 1.02,
    starsIntensity: 0.0,
    cloudCoverage: 0.92,
    cloudDarkness: 0.64,
    auroraIntensity: 0.0,
    moonMode: 0.0,
  },
  aurora: {
    label: 'Aurora Boreal',
    sunPos: [90, 165, -220],
    sunColor: 0x9df7e5,
    sunIntensity: 0.98,
    hemiSky: 0x458b89,
    hemiGround: 0x16252b,
    hemiIntensity: 0.66,
    skyTop: 0x061322,
    skyHorizon: 0x16384a,
    fogColor: 0x132f3f,
    fogDensity: 0.0014,
    exposure: 1.15,
    starsIntensity: 0.92,
    cloudCoverage: 0.22,
    cloudDarkness: 0.62,
    auroraIntensity: 1.0,
    moonMode: 1.0,
  },
  desert_haze: {
    label: 'Crepúsculo Rubro',
    sunPos: [-230, 92, -165],
    sunColor: 0xff6b3d,
    sunIntensity: 1.72,
    hemiSky: 0xf4a261,
    hemiGround: 0x3b261b,
    hemiIntensity: 0.66,
    skyTop: 0x4a1d1f,
    skyHorizon: 0xd97242,
    fogColor: 0xb06645,
    fogDensity: 0.00185,
    exposure: 1.08,
    starsIntensity: 0.06,
    cloudCoverage: 0.62,
    cloudDarkness: 0.25,
    auroraIntensity: 0.0,
    moonMode: 0.0,
  },
  cyber_dusk: {
    label: 'Anoitecer Violeta',
    sunPos: [240, 74, -170],
    sunColor: 0xff7eb6,
    sunIntensity: 1.42,
    hemiSky: 0xa78bfa,
    hemiGround: 0x241b36,
    hemiIntensity: 0.68,
    skyTop: 0x1b1238,
    skyHorizon: 0x9d4edd,
    fogColor: 0x4c2a6b,
    fogDensity: 0.00155,
    exposure: 1.12,
    starsIntensity: 0.65,
    cloudCoverage: 0.48,
    cloudDarkness: 0.34,
    auroraIntensity: 0.32,
    moonMode: 0.0,
  },
};

/** Skybox Atmosférico Procedural com 8 climas: estrelas, lua/sol, nuvens densas e aurora boreal */
let sharedNoiseTex: THREE.DataTexture | null = null;

/**
 * Textura de ruído tileável (R = manchas macro do terreno, G = manchas médias,
 * B = nuvens fbm 4 oitavas). Substitui as funções de ruído por pixel do céu e do
 * terreno: 1 fetch com mipmap no lugar de dezenas de sin/hash — MESMO desenho em
 * todos os aparelhos, custo de fill-rate ~10x menor no celular.
 */
export function getNoiseTexture(): THREE.DataTexture {
  if (sharedNoiseTex) return sharedNoiseTex;
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  const hash2 = (x: number, y: number): number => {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const wrapIdx = (i: number, p: number) => ((i % p) + p) % p;
  const vnoise = (u: number, v: number, period: number): number => {
    const x = u * period;
    const y = v * period;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = smooth(x - xi);
    const fy = smooth(y - yi);
    const a = hash2(wrapIdx(xi, period), wrapIdx(yi, period));
    const b = hash2(wrapIdx(xi + 1, period), wrapIdx(yi, period));
    const c = hash2(wrapIdx(xi, period), wrapIdx(yi + 1, period));
    const d = hash2(wrapIdx(xi + 1, period), wrapIdx(yi + 1, period));
    const top = a + (b - a) * fx;
    const bottom = c + (d - c) * fx;
    return top + (bottom - top) * fy;
  };
  const fbm = (u: number, v: number, base: number, octaves: number): number => {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let p = base;
    for (let o = 0; o < octaves; o++) {
      sum += vnoise(u, v, p) * amp;
      norm += amp;
      amp *= 0.5;
      p *= 2;
    }
    return sum / norm;
  };
  // Normaliza cada canal para 0..1 (o ruído de valor não sai com média 0.5 exata;
  // sem isso as nuvens ficavam quase invisíveis e o terreno sem contraste).
  const chanR = new Float32Array(S * S);
  const chanG = new Float32Array(S * S);
  const chanB = new Float32Array(S * S);
  const bounds = [
    { arr: chanR, lo: 1, hi: 0 },
    { arr: chanG, lo: 1, hi: 0 },
    { arr: chanB, lo: 1, hi: 0 },
  ];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const k = y * S + x;
      const r = fbm(u, v, 3, 3);
      const g = fbm(u, v, 10, 2);
      const b = fbm(u, v, 2, 4);
      chanR[k] = r;
      chanG[k] = g;
      chanB[k] = b;
      if (r < bounds[0].lo) bounds[0].lo = r;
      if (r > bounds[0].hi) bounds[0].hi = r;
      if (g < bounds[1].lo) bounds[1].lo = g;
      if (g > bounds[1].hi) bounds[1].hi = g;
      if (b < bounds[2].lo) bounds[2].lo = b;
      if (b > bounds[2].hi) bounds[2].hi = b;
    }
  }
  for (let k = 0; k < S * S; k++) {
    const i = k * 4;
    const norm = (val: number, c: { lo: number; hi: number }) =>
      Math.max(0, Math.min(255, ((val - c.lo) / Math.max(1e-5, c.hi - c.lo)) * 255));
    data[i] = norm(chanR[k], bounds[0]);
    data[i + 1] = norm(chanG[k], bounds[1]);
    data[i + 2] = norm(chanB[k], bounds[2]);
    data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  sharedNoiseTex = tex;
  return tex;
}

export function createSkyDome(scene: THREE.Scene): {
  mesh: THREE.Mesh;
  uniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uTime: { value: number };
    uStarsIntensity: { value: number };
    uCloudCoverage: { value: number };
    uCloudDarkness: { value: number };
    uAuroraIntensity: { value: number };
    uMoonMode: { value: number };
    uNoiseTex: { value: THREE.Texture };
  };
} {
  const uniforms = {
    uTopColor: { value: new THREE.Color(0x2b6cb0) },
    uHorizonColor: { value: new THREE.Color(0x93b7d4) },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.4).normalize() },
    uTime: { value: 0 },
    uStarsIntensity: { value: 0.0 },
    uCloudCoverage: { value: 0.46 },
    uCloudDarkness: { value: 0.0 },
    uAuroraIntensity: { value: 0.0 },
    uMoonMode: { value: 0.0 },
    uNoiseTex: { value: getNoiseTexture() },
  };

  const skyMat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          vec4 clipPos = projectionMatrix * viewMatrix * wp;
          gl_Position = vec4(clipPos.xy, clipPos.w * 0.9999, clipPos.w);
        }
      `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uStarsIntensity;
      uniform float uCloudCoverage;
      uniform float uCloudDarkness;
      uniform float uAuroraIntensity;
      uniform float uMoonMode;
      uniform sampler2D uNoiseTex;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 sky = mix(uHorizonColor, uTopColor, pow(h, 0.56));

        // Estrelas cintilantes em céus noturnos / crepúsculo / aurora
        if (uStarsIntensity > 0.01 && dir.y > 0.05) {
          vec2 starGrid = floor(dir.xz / (dir.y + 0.35) * 145.0);
          float rnd = hash(starGrid);
          if (rnd > 0.991) {
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.4 + rnd * 90.0);
            float elevMask = smoothstep(0.05, 0.32, dir.y);
            sky += vec3(0.88, 0.94, 1.0) * twinkle * elevMask * uStarsIntensity * 0.95;
          }
        }

        // Cortinas animadas de Aurora Boreal
        if (uAuroraIntensity > 0.01 && dir.y > 0.08) {
          vec2 aUv = dir.xz / (dir.y + 0.25);
          float wave1 = sin(aUv.x * 2.4 + uTime * 0.22 + noise(aUv * 1.4 + uTime * 0.06) * 3.0);
          float wave2 = sin(aUv.x * 4.1 - uTime * 0.16 + aUv.y * 1.8);
          float ribbon = smoothstep(0.35, 0.96, wave1 * 0.55 + wave2 * 0.45);
          float heightMask = smoothstep(0.08, 0.34, dir.y) * (1.0 - smoothstep(0.58, 0.92, dir.y));
          vec3 auroraCol = mix(vec3(0.08, 0.95, 0.58), vec3(0.28, 0.52, 1.0), clamp(dir.y * 1.5, 0.0, 1.0));
          sky += auroraCol * ribbon * heightMask * uAuroraIntensity * 0.68;
        }

        // Halo e disco solar ou lunar
        float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
        if (uMoonMode > 0.5) {
          sky += uSunColor * pow(sunAmt, 24.0) * 0.22;
          float moonDisc = smoothstep(0.9986, 0.9993, sunAmt);
          sky = mix(sky, vec3(0.94, 0.97, 1.0), moonDisc * 0.92);
        } else {
          sky += uSunColor * pow(sunAmt, 12.0) * (0.28 * (1.0 - uCloudDarkness * 0.65));
          sky += uSunColor * smoothstep(0.9982, 0.9994, sunAmt) * (2.2 * (1.0 - uCloudDarkness * 0.8));
        }

        // Nuvens procedurais multicamadas com luz de borda
        if (dir.y > 0.03 && uCloudCoverage > 0.02) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.35 + vec2(uTime * 0.0085, uTime * 0.0045);
          // Nuvens: 3 oitavas de ruído procedural (12 sin/hash por pixel, tela cheia)
          // viraram 1 fetch de textura com mipmap. Desenho idêntico e sem serrilhado
          // no horizonte, onde a versão analítica aliasava feio.
          float c = texture2D(uNoiseTex, cloudUv * 0.16).b;
          float lowCut = mix(0.68, 0.30, uCloudCoverage);
          float highCut = lowCut + 0.28;
          float cloudMask = smoothstep(lowCut, highCut, c) * smoothstep(0.03, 0.26, dir.y);
          vec3 brightCloud = mix(uHorizonColor * 1.16, vec3(1.0, 0.98, 0.95), 0.62);
          vec3 darkCloud = mix(uTopColor * 0.72, vec3(0.18, 0.22, 0.28), 0.58);
          vec3 cloudCol = mix(brightCloud, darkCloud, uCloudDarkness);
          cloudCol += uSunColor * pow(sunAmt, 6.0) * 0.26 * (1.0 - uCloudDarkness * 0.55);
          sky = mix(sky, cloudCol, cloudMask * mix(0.42, 0.84, uCloudCoverage));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  // Raio 420m + clamp de profundidade no vertex shader: nunca recorta em nenhum camera.far (560m..4800m)
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(420, 24, 16), skyMat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  scene.add(mesh);
  return { mesh, uniforms };
}

export interface TerrainBuildResult {
  terrainMesh: THREE.Mesh;
  waterMesh: THREE.Mesh;
  waterUniforms: {
    uTime: { value: number };
    uSkyColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uWaterEffects: { value: number };
  };
}

/** Constrói a malha PBR do terreno com mistura procedural multi-textura e água ondulante */
export function buildTerrainMesh(
  scene: THREE.Scene,
  maxAnisotropy: number,
  segments = 192,
  lowRes = false
): TerrainBuildResult {
  activeTerrainSegments = segments;
  const geo = new THREE.PlaneGeometry(TERRAIN_EXTENT, TERRAIN_EXTENT, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = groundHeightAt(x, z);
    pos.setY(i, y);

    const distCity = Math.hypot(x, z);
    const distMil = Math.hypot(x + 580, z + 480);
    const distFac = Math.hypot(x - 560, z + 420);
    const distRef = Math.hypot(x - 820, z - 40);
    const distVil = Math.hypot(x + 820, z + 30);
    const distNorthMetro = Math.hypot(x - 210, z + 460);
    const distHorizon = Math.hypot(x + 320, z - 310);
    const distPorto = Math.hypot(x - 780, z - 560);
    const distAurora = Math.hypot(x - 760, z + 680);
    const distLake = Math.hypot(x - 520, z - 440);
    const distForest = Math.hypot(x + 620, z - 420);
    const onRoad =
      (Math.abs(x) < 8 && Math.abs(z) < 1040) ||
      (Math.abs(z) < 8 && Math.abs(x) < 1040);
    const onTdmPad = insideTdmPad(x, z, 2);

    if (y < WATER_LEVEL + 0.75 && distLake < 225) {
      tmpColor.setHex(0xb8a378);
    } else if (onRoad) {
      tmpColor.setHex(0x3a3e44);
    } else if (onTdmPad) {
      tmpColor.setHex(0x5c6167);
    } else if (
      distCity < 195 ||
      distMil < 175 ||
      distFac < 170 ||
      distRef < 155 ||
      distVil < 155 ||
      distNorthMetro < 155 ||
      distHorizon < 165 ||
      distPorto < 150 ||
      distAurora < 145
    ) {
      tmpColor.setHex(distFac < 170 || distRef < 155 ? 0x56595e : 0x676b70);
    } else if (y > 16.5) {
      tmpColor.setHex(y > 32 ? 0x8d949c : 0x686e75);
    } else if (y > 12.5) {
      tmpColor.setHex(0x4c5d3a);
    } else if (distForest < 260) {
      tmpColor.setHex(0x354d2b);
    } else {
      const tint = Math.sin(x * 0.025) * Math.cos(z * 0.025) * 0.045;
      tmpColor.setRGB(0.32 + tint, 0.44 + tint, 0.24 + tint * 0.5);
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const terrainMaps = createProceduralPBRMaps('terrain', maxAnisotropy, lowRes);
  terrainMaps.map.repeat.set(240, 240);
  terrainMaps.normalMap.repeat.set(240, 240);
  terrainMaps.roughnessMap.repeat.set(240, 240);

  // O terreno cobre a tela inteira: o shader PBR completo (IBL + BRDF + roughnessMap)
  // é o maior custo de fill-rate do frame em celular. No modo leve ele usa Lambert
  // (iluminação difusa, mesma variação de cor/rocha/terra e mesmo normal map), o que
  // paga a resolução interna maior sem perder a leitura visual do mapa.
  const terrainMat = lowRes
    ? new THREE.MeshLambertMaterial({
        vertexColors: true,
        map: terrainMaps.map,
        normalMap: terrainMaps.normalMap,
        normalScale: new THREE.Vector2(1.05, 1.05),
      })
    : new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: terrainMaps.map,
        normalMap: terrainMaps.normalMap,
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: terrainMaps.roughnessMap,
        roughness: 0.90,
        metalness: 0.04,
      });

  // Mistura procedural multi-escala (quebra tiling + varia terra/rocha por inclinação + estratos rochosos)
  // O ruído analítico (tNoise/tHash, 8 sin por pixel em meia tela) virou textura
  // tileável: mesmo desenho em celular e PC, custo de fill-rate muito menor.
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNoiseTex = { value: getNoiseTexture() };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uNoiseTex;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        float tHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float tNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
                     mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float slope = 1.0 - clamp(vWorldNorm.y, 0.0, 1.0);
        float macroVar = texture2D(uNoiseTex, vWorldPos.xz * 0.0062).r;
        float medVar = texture2D(uNoiseTex, vWorldPos.xz * 0.0077).g;
        float microVar = sin(vWorldPos.x * 0.22 + vWorldPos.z * 0.17) * 0.5 + 0.5;
        vec3 dirtCol = vec3(0.38, 0.31, 0.21);
        vec3 mossCol = vec3(0.24, 0.36, 0.18);
        float strata = sin(vWorldPos.y * 1.8 + macroVar * 3.5) * 0.5 + 0.5;
        vec3 rockCol = mix(vec3(0.38, 0.40, 0.43), vec3(0.54, 0.55, 0.58), strata);
        float dirtMask = smoothstep(0.52, 0.82, macroVar) * (1.0 - smoothstep(10.0, 22.0, vWorldPos.y));
        float mossMask = smoothstep(0.55, 0.85, medVar) * (1.0 - smoothstep(0.15, 0.35, slope));
        diffuseColor.rgb = mix(diffuseColor.rgb, dirtCol, dirtMask * 0.28);
        diffuseColor.rgb = mix(diffuseColor.rgb, mossCol, mossMask * 0.20);
        diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, smoothstep(0.20, 0.54, slope));
        // Escurece levemente perto do nível da água (areia/terra úmida)
        float wet = 1.0 - smoothstep(-1.4, -0.3, vWorldPos.y);
        diffuseColor.rgb *= mix(1.0, 0.72, wet * 0.65);
        diffuseColor.rgb *= (0.89 + microVar * 0.18);
        // Longe (>500 m) o tiling do mapa/ruído vira listras e serrilhado no avião.
        // Funde para o tom médio da vegetação, mantendo só a variação macro.
        float farFade = smoothstep(500.0, 1600.0, distance(cameraPosition, vWorldPos));
        vec3 farTone = mix(vec3(0.20, 0.34, 0.17), vec3(0.30, 0.36, 0.24), macroVar);
        diffuseColor.rgb = mix(diffuseColor.rgb, farTone, farFade * 0.82);`
      );
  };

  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  // Água com ondulação nos vértices e reflexo Fresnel dinâmico (oceano estendido até o horizonte para voo de avião e helicóptero)
  const waterGeo = new THREE.PlaneGeometry(12000, 12000, 64, 64);
  waterGeo.rotateX(-Math.PI / 2);

  const waterUniforms = {
    uTime: { value: 0 },
    uSkyColor: { value: new THREE.Color(0x93b7d4) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.4).normalize() },
    uWaterEffects: { value: 1.0 },
  };

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x0f4656,
    roughness: 0.12,
    metalness: 0.34,
    // Celular: água opaca. Transparência sobre metade da tela é blending por pixel no
    // celular inteiro; a 90% de opacidade a diferença visual é imperceptível.
    transparent: !lowRes,
    opacity: lowRes ? 1 : 0.9,
  });

  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterUniforms.uTime;
    shader.uniforms.uSkyColor = waterUniforms.uSkyColor;
    shader.uniforms.uSunDir = waterUniforms.uSunDir;
    shader.uniforms.uWaterEffects = waterUniforms.uWaterEffects;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWaterEffects;
        varying vec3 vWaterWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        // Sem deslocamento nos vértices: o oceano tem 12 km / 64 segmentos (células de
        // 187 m), então uma ondulação de 25 m era amostrada 7x menos que o necessário e
        // virava aquele "xadrez" visto do avião. A ondulação continua no fragment.
        vec4 wp0 = modelMatrix * vec4(transformed, 1.0);
        vWaterWorldPos = wp0.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSkyColor;
        uniform vec3 uSunDir;
        uniform float uWaterEffects;
        varying vec3 vWaterWorldPos;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uWaterEffects > 0.5) {
          vec3 viewVec = normalize(cameraPosition - vWaterWorldPos);
          // Microrrelevo some com a distância: a 1-2 km cada pixel cobre dezenas de
          // ondas (padrão de tela de galinheiro visto do avião/paraquedas). Longe o
          // oceano fica liso, só com o Fresnel do céu.
          float waveFade = 1.0 - smoothstep(60.0, 340.0, length(cameraPosition - vWaterWorldPos));
          float r1 = sin(vWaterWorldPos.x * 1.35 + uTime * 2.4) * cos(vWaterWorldPos.z * 1.45 - uTime * 2.0);
          float r2 = sin(vWaterWorldPos.x * 3.1 - uTime * 1.7 + vWaterWorldPos.z * 2.7);
          float ripple = (r1 + r2 * 0.45) * 0.075 * waveFade;
          vec3 wNorm = normalize(vec3(ripple, 1.0, (r1 - r2 * 0.45) * 0.075 * waveFade));
          float fresnel = pow(1.0 - max(dot(viewVec, wNorm), 0.0), 3.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, uSkyColor * 0.9, clamp(fresnel * 0.78, 0.0, 0.78));
          vec3 halfV = normalize(normalize(uSunDir) + viewVec);
          float spec = pow(max(dot(wNorm, halfV), 0.0), 96.0);
          diffuseColor.rgb += vec3(1.0, 0.95, 0.85) * spec * 0.65 * waveFade;
        }`
      );
  };

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WATER_LEVEL;
  waterMesh.receiveShadow = true;
  waterMesh.renderOrder = 1;
  scene.add(waterMesh);

  return { terrainMesh, waterMesh, waterUniforms };
}
