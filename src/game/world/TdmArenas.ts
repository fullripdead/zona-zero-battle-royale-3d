import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GraphicsQuality } from '../types';
import { MapWorld } from './MapBuilder';
import { groundHeightAt, WATER_LEVEL, TDM_FLAT_PADS } from './Terrain';
import { MAP_HALF } from '../constants';

/**
 * Três mapas pequenos e fechados usados só no modo TDM (1v1 / 2v2 / 4v4).
 * Cada arena tem paredes de contenção, cobertura variada e duas áreas de spawn
 * opostas. Os colisores entram no MapWorld antes do BotSystem assar o nav grid,
 * então os bots enxergam paredes e cobertura desde o primeiro frame.
 */
export interface TdmArenaDef {
  id: string;
  name: string;
  tagline: string;
  /** Centro da arena no mundo */
  x: number;
  z: number;
  /** Largura jogável (metros) */
  size: number;
  /** Cor de destaque usada no HUD */
  accent: string;
  /** Pontos de spawn dos dois times (time A inclui o jogador) */
  spawnsA: THREE.Vector3[];
  spawnsB: THREE.Vector3[];
}

const TEAM_SPREAD = [0, -9, 9, -18];

function makeSpawns(
  centerX: number,
  centerZ: number,
  size: number,
  side: -1 | 1
): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) {
    const x = centerX + side * size * 0.36;
    const z = centerZ + TEAM_SPREAD[i] * (size / 96);
    out.push(new THREE.Vector3(x, groundHeightAt(x, z) + 0.08, z));
  }
  return out;
}

function createArena(id: string, name: string, tagline: string, x: number, z: number, size: number, accent: string): TdmArenaDef {
  return {
    id,
    name,
    tagline,
    x,
    z,
    size,
    accent,
    spawnsA: makeSpawns(x, z, size, -1),
    spawnsB: makeSpawns(x, z, size, 1),
  };
}

/** Pequenos mapas fechados de TDM, cada um sobre uma plataforma plana do terreno */
export const TDM_ARENAS: TdmArenaDef[] = [
  createArena(
    'yard',
    'Pátio de Contêineres',
    'Corredores de contêineres e caixotes',
    TDM_FLAT_PADS[0].x,
    TDM_FLAT_PADS[0].z,
    96,
    '#F59E0B'
  ),
  createArena(
    'plaza',
    'Complexo Urbano',
    'Bunker central, muros baixos e vielas',
    TDM_FLAT_PADS[1].x,
    TDM_FLAT_PADS[1].z,
    100,
    '#38BDF8'
  ),
  createArena(
    'ruins',
    'Ruínas do Sul',
    'Paredes quebradas e linha de tiro longa',
    TDM_FLAT_PADS[2].x,
    TDM_FLAT_PADS[2].z,
    92,
    '#A78BFA'
  ),
];

export function getTdmArena(id: string): TdmArenaDef {
  return TDM_ARENAS.find((a) => a.id === id) || TDM_ARENAS[0];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface BoxSpec {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  /** Rotação em Y; usar 0 ou Math.PI/2 para o AABB ficar exato */
  rot?: number;
  color: number;
  emissive?: number;
  vaultable?: boolean;
  /** Enterra a base no terreno para não abrir fresta em rampa suave */
  sink?: number;
}

/**
 * Constrói as três arenas de TDM no mapa, uma única vez no boot.
 * Custo: ~60 AABBs e 3 draw calls por arena (geometrias mescladas por cor),
 * então o modo pequeno roda muito mais leve que o Battle Royale.
 */
/**
 * Ajuste fino do centro: as arenas já nascem sobre plataformas planas, então a
 * busca só corrige alguns metros para não sobrepor árvores, pedras ou casas.
 * Candidato com colisor dentro da área é descartado; entre os livres vence o mais
 * plano e mais perto do centro nominal.
 */
function findClearCenter(
  world: MapWorld,
  arena: TdmArenaDef
): { x: number; z: number } {
  const half = arena.size / 2 + 6;
  const maxCoord = MAP_HALF - half - 15;
  let bestX = arena.x;
  let bestZ = arena.z;
  let bestScore = Infinity;

  const flatness = (cx: number, cz: number): number => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2;
      const h = groundHeightAt(cx + Math.cos(ang) * half * 0.9, cz + Math.sin(ang) * half * 0.9);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    return hi - lo;
  };

  for (let ring = 0; ring <= 20; ring += 4) {
    const steps = ring === 0 ? 1 : Math.max(8, Math.round((Math.PI * 2 * ring) / 8));
    for (let s = 0; s < steps; s++) {
      const ang = (s / steps) * Math.PI * 2;
      const cx = THREE.MathUtils.clamp(arena.x + Math.cos(ang) * ring, -maxCoord, maxCoord);
      const cz = THREE.MathUtils.clamp(arena.z + Math.sin(ang) * ring, -maxCoord, maxCoord);
      if (groundHeightAt(cx, cz) < WATER_LEVEL + 1.2) continue;

      const near = world.queryNear(cx, cz, half + 8);
      let blockers = 0;
      for (let i = 0; i < near.length; i++) {
        const b = near[i];
        if (b.maxY - b.minY < 0.45) continue;
        if (cx + half < b.minX || cx - half > b.maxX) continue;
        if (cz + half < b.minZ || cz - half > b.maxZ) continue;
        blockers++;
      }
      if (blockers > 0) continue;
      const score = flatness(cx, cz) * 400 + ring * 0.5;
      if (score < bestScore) {
        bestScore = score;
        bestX = cx;
        bestZ = cz;
      }
    }
  }
  return { x: bestX, z: bestZ };
}

export function buildTdmArenas(
  scene: THREE.Scene,
  world: MapWorld,
  quality: GraphicsQuality
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'tdm-arenas';
  scene.add(root);

  const lowQuality = quality === 'potato' || quality === 'low';
  const materials = new Map<number, THREE.Material>();
  const getMaterial = (color: number, emissive?: number): THREE.Material => {
    const key = emissive ?? color;
    let mat = materials.get(key);
    if (!mat) {
      mat = lowQuality
        ? new THREE.MeshLambertMaterial({
            color,
            emissive: emissive ?? 0x000000,
            emissiveIntensity: emissive ? 0.6 : 0,
          })
        : new THREE.MeshStandardMaterial({
            color,
            emissive: emissive ?? 0x000000,
            emissiveIntensity: emissive ? 0.9 : 0,
            roughness: 0.78,
            metalness: 0.12,
          });
      materials.set(key, mat);
    }
    return mat;
  };

  const geometryBuckets = new Map<number, THREE.BufferGeometry[]>();
  const pushBox = (spec: BoxSpec): void => {
    const rot = spec.rot ?? 0;
    // Caixas só giram em 90°: o AABB do colisor fica exato.
    const worldW = rot === 0 ? spec.w : spec.d;
    const worldD = rot === 0 ? spec.d : spec.w;
    const sink = spec.sink ?? 0;
    const baseY = groundHeightAt(spec.x, spec.z) - sink;
    const geo = new THREE.BoxGeometry(spec.w, spec.h + sink, spec.d);
    geo.rotateY(rot);
    geo.translate(spec.x, baseY + (spec.h + sink) / 2, spec.z);
    const key = spec.emissive ?? spec.color;
    let list = geometryBuckets.get(key);
    if (!list) {
      list = [];
      geometryBuckets.set(key, list);
    }
    list.push(geo);
    world.addCollider({
      minX: spec.x - worldW / 2,
      maxX: spec.x + worldW / 2,
      minZ: spec.z - worldD / 2,
      maxZ: spec.z + worldD / 2,
      minY: baseY,
      maxY: baseY + spec.h + sink,
      surface: 'concrete',
      vaultable: spec.vaultable ?? false,
      blocksBullets: true,
      // Arenas nascem desligadas: só ficam sólidas quando o modo TDM abre a arena.
      disabled: true,
      tag: 'tdm',
    });
  };

  for (let arenaIndex = 0; arenaIndex < TDM_ARENAS.length; arenaIndex++) {
    const arena = TDM_ARENAS[arenaIndex];
    // Ajusta o centro para uma área livre do mapa grande e reconstrói os spawns
    const center = findClearCenter(world, arena);
    arena.x = center.x;
    arena.z = center.z;
    arena.spawnsA = makeSpawns(center.x, center.z, arena.size, -1);
    arena.spawnsB = makeSpawns(center.x, center.z, arena.size, 1);
    geometryBuckets.clear();
    const rand = mulberry32(1337 + arenaIndex * 7919);
    const half = arena.size / 2;
    const wallT = 1.4;
    const wallH = 4.6;
    const wallOff = half + wallT / 2;

    // Muro de contenção fechado (ninguém foge da arena). Fica fora do campo jogável
    // e bem enterrado, para nenhuma fresta aparecer na borda da plataforma plana.
    pushBox({ x: arena.x, z: arena.z - wallOff, w: arena.size + wallT * 2, h: wallH, d: wallT, color: 0x3f4652, sink: 3 });
    pushBox({ x: arena.x, z: arena.z + wallOff, w: arena.size + wallT * 2, h: wallH, d: wallT, color: 0x3f4652, sink: 3 });
    pushBox({ x: arena.x - wallOff, z: arena.z, w: wallT, h: wallH, d: arena.size + wallT * 2, color: 0x3f4652, sink: 3 });
    pushBox({ x: arena.x + wallOff, z: arena.z, w: wallT, h: wallH, d: arena.size + wallT * 2, color: 0x3f4652, sink: 3 });

    // Sem placas no chão: os pontos de spawn são apenas posições lógicas.

    if (arena.id === 'yard') {
      // Labirinto de contêineres com corredores centrais
      const colors = [0x2557d6, 0xa32222, 0xc25e0e, 0x2f6f4f];
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          const x = arena.x - 22 + col * 22 + (row === 1 ? 6 : 0);
          const z = arena.z - 16 + row * 30;
          pushBox({
            x,
            z,
            w: 4.2,
            h: 2.9,
            d: 13.5,
            rot: rand() < 0.5 ? 0 : Math.PI / 2,
            color: colors[(row * 3 + col) % colors.length],
          });
        }
      }
      // Caixotes escaláveis e barreiras centrais
      for (let i = 0; i < 14; i++) {
        const ang = rand() * Math.PI * 2;
        const rad = 8 + rand() * (half - 16);
        pushBox({
          x: arena.x + Math.cos(ang) * rad,
          z: arena.z + Math.sin(ang) * rad,
          w: 1.5 + rand() * 0.7,
          h: 1.15,
          d: 1.5 + rand() * 0.7,
          color: 0x8d633d,
          vaultable: true,
        });
      }
      pushBox({ x: arena.x, z: arena.z, w: 7, h: 1.25, d: 7, color: 0x64748b, vaultable: true });
    } else if (arena.id === 'plaza') {
      // Bunker central com telhado e quatro pilares de referência
      pushBox({ x: arena.x, z: arena.z, w: 12, h: 3.2, d: 12, color: 0x586273 });
      pushBox({ x: arena.x, z: arena.z, w: 12.6, h: 0.35, d: 12.6, color: 0x1f2937 });
      pushBox({ x: arena.x + 9, z: arena.z - 6, w: 5, h: 2.2, d: 5, color: 0x747b86 });
      pushBox({ x: arena.x - 9, z: arena.z + 6, w: 5, h: 2.2, d: 5, color: 0x747b86 });
      for (let i = 0; i < 4; i++) {
        const sx = i % 2 === 0 ? -1 : 1;
        const sz = i < 2 ? -1 : 1;
        pushBox({
          x: arena.x + sx * 26,
          z: arena.z + sz * 22,
          w: 10,
          h: 1.4,
          d: 1.1,
          rot: sz === -1 ? 0 : Math.PI / 2,
          color: 0xb5bcc7,
          vaultable: true,
        });
      }
      for (let i = 0; i < 12; i++) {
        const ang = rand() * Math.PI * 2;
        const rad = 14 + rand() * (half - 22);
        pushBox({
          x: arena.x + Math.cos(ang) * rad,
          z: arena.z + Math.sin(ang) * rad,
          w: 2.6 + rand() * 2.6,
          h: 2.4,
          d: 1.1,
          rot: rand() < 0.5 ? 0 : Math.PI / 2,
          color: 0xc57b66,
        });
      }
    } else {
      // Ruínas: paredes em L e blocos de concreto caídos
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + 0.4;
        const rad = 17 + (i % 2) * 9;
        const cx = arena.x + Math.cos(ang) * rad;
        const cz = arena.z + Math.sin(ang) * rad;
        pushBox({ x: cx, z: cz, w: 13, h: 3.1, d: 1.2, rot: i % 2 === 0 ? 0 : Math.PI / 2, color: 0x8b8578 });
        pushBox({ x: cx + 2.4, z: cz + 2.4, w: 1.2, h: 3.1, d: 7, color: 0x8b8578 });
      }
      for (let i = 0; i < 16; i++) {
        const ang = rand() * Math.PI * 2;
        const rad = 4 + rand() * (half - 12);
        pushBox({
          x: arena.x + Math.cos(ang) * rad,
          z: arena.z + Math.sin(ang) * rad,
          w: 1.2 + rand() * 2.2,
          h: 0.8 + rand() * 0.9,
          d: 1.2 + rand() * 2.2,
          color: 0x6b7280,
          vaultable: true,
        });
      }
      pushBox({ x: arena.x, z: arena.z, w: 4, h: 5.4, d: 4, color: 0x475569 });
    }

    for (const [colorKey, geos] of geometryBuckets) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mat = getMaterial(
        // Chave emissiva: a cor base fica no emissive escuro correspondente
        colorKey === 0x10b981 ? 0x0b3b2e : colorKey === 0xef4444 ? 0x3b1111 : colorKey,
        colorKey === 0x10b981 || colorKey === 0xef4444 ? colorKey : undefined
      );
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = !lowQuality;
      mesh.receiveShadow = true;
      root.add(mesh);
    }
  }

  // Arenas são 100% estáticas: calcula a matriz uma vez e desliga o update automático.
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.matrixAutoUpdate = false;
    }
  });

  return root;
}
