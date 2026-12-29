import * as THREE from 'three';
import { setSubtreeVisible } from '../graphics/subtreeVisibility';
import { MAP_HALF, POIS } from '../constants';
import { CreatureSpecies, LanCreatureNetState } from '../types';
import { MapWorld } from '../world/MapBuilder';
import { groundHeightAt, WATER_LEVEL } from '../world/Terrain';
import { AudioSystem } from '../audio/AudioSystem';
import { BotAgent, BotSystem } from './BotSystem';
import { ParticleSystem } from './ParticleSystem';
import { ZoneSystem } from './ZoneSystem';
import { RagdollSystem } from './RagdollSystem';
import type { VehicleSystem } from './VehicleSystem';

export interface CreatureSpec {
  species: CreatureSpecies;
  name: string;
  isMonster: boolean;
  maxHp: number;
  baseSpeed: number;
  lungeSpeed: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  aggroRange: number;
  radius: number;
  headHeight: number;
  bodyHeight: number;
}

export const CREATURE_SPECS: Record<CreatureSpecies, CreatureSpec> = {
      dog: {
    species: 'dog',
    name: 'Cão Selvagem',
    isMonster: false,
    maxHp: 80,
    baseSpeed: 12.2,
    lungeSpeed: 14.2,
    damage: 6,
    attackRange: 1.95,
    attackCooldown: 1.05,
    aggroRange: 34,
    radius: 0.48,
    headHeight: 0.72,
    bodyHeight: 0.92,
  },
  bear: {
    species: 'bear',
    name: 'Urso Pardo',
    isMonster: false,
    maxHp: 230,
    baseSpeed: 11.2,
    lungeSpeed: 12.8,
    damage: 11,
    attackRange: 2.5,
    attackCooldown: 1.45,
    aggroRange: 30,
    radius: 0.85,
    headHeight: 1.25,
    bodyHeight: 1.55,
  },
  lion: {
    species: 'lion',
    name: 'Leão Alfa',
    isMonster: false,
    maxHp: 140,
    baseSpeed: 13.0,
    lungeSpeed: 15.0,
    damage: 9,
    attackRange: 2.3,
    attackCooldown: 1.15,
    aggroRange: 36,
    radius: 0.62,
    headHeight: 0.95,
    bodyHeight: 1.15,
  },
  stalker: {
    species: 'stalker',
    name: 'Espectro Sombrio',
    isMonster: true,
    maxHp: 185,
    baseSpeed: 13.2,
    lungeSpeed: 16.8,
    damage: 13,
    attackRange: 2.3,
    attackCooldown: 1.0,
    aggroRange: 60,
    radius: 0.56,
    headHeight: 1.48,
    bodyHeight: 1.85,
  },
  colossus: {
    species: 'colossus',
    name: 'Colosso Tóxico',
    isMonster: true,
    maxHp: 340,
    baseSpeed: 11.6,
    lungeSpeed: 13.0,
    damage: 18,
    attackRange: 2.85,
    attackCooldown: 1.4,
    aggroRange: 54,
    radius: 0.92,
    headHeight: 2.05,
    bodyHeight: 2.45,
  },
  boss: {
    species: 'boss',
    name: 'Guardião da Floresta',
    isMonster: true,
    maxHp: 5000,
    baseSpeed: 16.5,
    lungeSpeed: 22.0,
    damage: 35,
    attackRange: 3.2,
    attackCooldown: 0.9,
    aggroRange: 200,
    radius: 1.1,
    headHeight: 2.6,
    bodyHeight: 3.0,
  },
  bigfoot: {
    species: 'bigfoot',
    name: 'Pé Grande',
    isMonster: true,
    maxHp: 5000,
    baseSpeed: 16.5,
    lungeSpeed: 22.0,
    damage: 35,
    attackRange: 3.2,
    attackCooldown: 0.9,
    aggroRange: 200,
    radius: 1.25,
    headHeight: 2.9,
    bodyHeight: 3.4,
  },
  minotaur: {
    species: 'minotaur',
    name: 'Touro Colossal',
    isMonster: true,
    maxHp: 5000,
    baseSpeed: 16.5,
    lungeSpeed: 22.0,
    damage: 35,
    attackRange: 3.2,
    attackCooldown: 0.9,
    aggroRange: 200,
    radius: 1.15,
    headHeight: 2.7,
    bodyHeight: 3.2,
  },
  golem: {
    species: 'golem',
    name: 'Golem da Refinaria',
    isMonster: true,
    maxHp: 5000,
    baseSpeed: 16.5,
    lungeSpeed: 22.0,
    damage: 35,
    attackRange: 3.2,
    attackCooldown: 0.9,
    aggroRange: 200,
    radius: 1.2,
    headHeight: 2.8,
    bodyHeight: 3.3,
  },
};

/** Todos os bosses (mesmas regras: pedra, imune a respawn, derruba veículo etc.). */
export function isBossSpecies(species: CreatureSpecies): boolean {
  return species === 'boss' || species === 'bigfoot' || species === 'minotaur' || species === 'golem';
}

/** Rótulo do ataque de pedra de cada boss. */
function bossStoneLabel(species: CreatureSpecies): string {
  if (species === 'bigfoot') return 'Pé Grande (Pedra)';
  if (species === 'minotaur') return 'Touro Colossal (Pedra)';
  if (species === 'golem') return 'Golem da Refinaria (Pedra)';
  return 'Guardião (Pedra)';
}

interface CreatureRig {
  group: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  flLeg: THREE.Mesh;
  frLeg: THREE.Mesh;
  blLeg: THREE.Mesh;
  brLeg: THREE.Mesh;
  extra?: THREE.Object3D;
}

export interface CreatureEntity {
  id: string;
  species: CreatureSpecies;
  spec: CreatureSpec;
  position: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  attackTimer: number;
  specialTimer: number;
  wanderTimer: number;
  wanderAngle: number;
  animPhase: number;
  /** Velocidade suavizada da passada (evita saltos ao parar/correr). */
  animSpeed?: number;
  /** Intensidade suavizada do bote/golpe. */
  animAttack?: number;
  currentSpeed: number;
  deathAnimTimer: number;
  provokedByBotIds: Set<string>;
  isPet?: boolean;
  homeForest?: boolean;
  rig: CreatureRig;
  meshVisible: boolean;
}

interface SharedCreatureGeos {
  dogBody: THREE.BoxGeometry;
  dogHead: THREE.BoxGeometry;
  dogSnout: THREE.BoxGeometry;
  dogEar: THREE.ConeGeometry;
  dogLeg: THREE.BoxGeometry;
  dogTail: THREE.BoxGeometry;

  bearBody: THREE.BoxGeometry;
  bearHump: THREE.BoxGeometry;
  bearHead: THREE.BoxGeometry;
  bearEar: THREE.BoxGeometry;
  bearLeg: THREE.BoxGeometry;

  lionBody: THREE.BoxGeometry;
  lionHead: THREE.BoxGeometry;
  lionMane: THREE.DodecahedronGeometry;
  lionLeg: THREE.BoxGeometry;
  lionTail: THREE.BoxGeometry;

  stalkerTorso: THREE.BoxGeometry;
  stalkerHead: THREE.BoxGeometry;
  stalkerLimb: THREE.BoxGeometry;
  stalkerEye: THREE.BoxGeometry;
  stalkerSpine: THREE.ConeGeometry;

  colossusTorso: THREE.BoxGeometry;
  colossusHead: THREE.BoxGeometry;
  colossusArm: THREE.BoxGeometry;
  colossusLeg: THREE.BoxGeometry;
  colossusHorn: THREE.ConeGeometry;
  colossusCore: THREE.SphereGeometry;
}

interface SharedCreatureMats {
  dogFur: THREE.MeshStandardMaterial;
  dogMuzzle: THREE.MeshStandardMaterial;
  bearFur: THREE.MeshStandardMaterial;
  bearDark: THREE.MeshStandardMaterial;
  lionFur: THREE.MeshStandardMaterial;
  lionMane: THREE.MeshStandardMaterial;
  stalkerSkin: THREE.MeshStandardMaterial;
  stalkerGlow: THREE.MeshStandardMaterial;
  colossusSkin: THREE.MeshStandardMaterial;
  colossusGlow: THREE.MeshStandardMaterial;
  eyeDark: THREE.MeshStandardMaterial;
}

let cachedGeos: SharedCreatureGeos | null = null;
let cachedMats: SharedCreatureMats | null = null;

function getSharedAssets(): { geos: SharedCreatureGeos; mats: SharedCreatureMats } {
  if (!cachedGeos) {
    cachedGeos = {
      dogBody: new THREE.BoxGeometry(0.42, 0.42, 0.92),
      dogHead: new THREE.BoxGeometry(0.28, 0.26, 0.34),
      dogSnout: new THREE.BoxGeometry(0.16, 0.14, 0.22),
      dogEar: new THREE.ConeGeometry(0.06, 0.14, 4),
      dogLeg: new THREE.BoxGeometry(0.11, 0.42, 0.12),
      dogTail: new THREE.BoxGeometry(0.07, 0.07, 0.36),

      bearBody: new THREE.BoxGeometry(0.95, 0.88, 1.55),
      bearHump: new THREE.BoxGeometry(0.84, 0.34, 0.65),
      bearHead: new THREE.BoxGeometry(0.54, 0.48, 0.56),
      bearEar: new THREE.BoxGeometry(0.14, 0.14, 0.08),
      bearLeg: new THREE.BoxGeometry(0.26, 0.68, 0.28),

      lionBody: new THREE.BoxGeometry(0.56, 0.54, 1.24),
      lionHead: new THREE.BoxGeometry(0.36, 0.34, 0.40),
      lionMane: new THREE.DodecahedronGeometry(0.36, 0),
      lionLeg: new THREE.BoxGeometry(0.15, 0.56, 0.16),
      lionTail: new THREE.BoxGeometry(0.06, 0.06, 0.56),

      stalkerTorso: new THREE.BoxGeometry(0.56, 0.82, 0.42),
      stalkerHead: new THREE.BoxGeometry(0.34, 0.36, 0.38),
      stalkerLimb: new THREE.BoxGeometry(0.16, 0.84, 0.18),
      stalkerEye: new THREE.BoxGeometry(0.08, 0.05, 0.06),
      stalkerSpine: new THREE.ConeGeometry(0.07, 0.24, 4),

      colossusTorso: new THREE.BoxGeometry(1.18, 1.24, 0.72),
      colossusHead: new THREE.BoxGeometry(0.46, 0.46, 0.46),
      colossusArm: new THREE.BoxGeometry(0.30, 1.18, 0.30),
      colossusLeg: new THREE.BoxGeometry(0.34, 0.96, 0.36),
      colossusHorn: new THREE.ConeGeometry(0.09, 0.34, 5),
      colossusCore: new THREE.SphereGeometry(0.24, 8, 8),
    };
  }
  if (!cachedMats) {
    cachedMats = {
      dogFur: new THREE.MeshStandardMaterial({ color: 0x4b3526, roughness: 0.88, metalness: 0.04 }),
      dogMuzzle: new THREE.MeshStandardMaterial({ color: 0x9c7b5a, roughness: 0.82 }),
      bearFur: new THREE.MeshStandardMaterial({ color: 0x3b2618, roughness: 0.92, metalness: 0.02 }),
      bearDark: new THREE.MeshStandardMaterial({ color: 0x22160e, roughness: 0.9 }),
      lionFur: new THREE.MeshStandardMaterial({ color: 0xc89548, roughness: 0.82, metalness: 0.05 }),
      lionMane: new THREE.MeshStandardMaterial({ color: 0x563218, roughness: 0.9 }),
      stalkerSkin: new THREE.MeshStandardMaterial({ color: 0x1a1f29, roughness: 0.65, metalness: 0.18 }),
      stalkerGlow: new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x10b981,
        emissiveIntensity: 1.6,
        roughness: 0.25,
      }),
      colossusSkin: new THREE.MeshStandardMaterial({ color: 0x27192d, roughness: 0.7, metalness: 0.15 }),
      colossusGlow: new THREE.MeshStandardMaterial({
        color: 0xe11d48,
        emissive: 0xe11d48,
        emissiveIntensity: 1.75,
        roughness: 0.22,
      }),
      eyeDark: new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
        emissiveIntensity: 0.65,
      }),
    };
  }
  return { geos: cachedGeos, mats: cachedMats };
}

let cachedBossBump: THREE.Texture | null | undefined;
function getBossBumpTexture(): THREE.Texture | null {
  if (cachedBossBump !== undefined) return cachedBossBump;
  cachedBossBump = null;
  if (typeof document === 'undefined') return cachedBossBump;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return cachedBossBump;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // Fibras musculares alongadas na vertical com ruído
      const fiber = Math.sin(x * 0.55 + Math.sin(y * 0.09) * 2.2) * 0.5 + 0.5;
      const grain = (Math.sin(x * 1.9 + y * 0.4) * 0.5 + 0.5) * 0.25;
      const v = Math.min(255, Math.max(0, Math.floor(60 + fiber * 150 + grain * 60 + Math.random() * 18)));
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  cachedBossBump = tex;
  return tex;
}

function createCreatureRig(species: CreatureSpecies): CreatureRig {
  const { geos, mats } = getSharedAssets();
  const group = new THREE.Group();
  const body = new THREE.Group();
  const head = new THREE.Group();
  group.add(body);

  let flLeg: THREE.Mesh;
  let frLeg: THREE.Mesh;
  let blLeg: THREE.Mesh;
  let brLeg: THREE.Mesh;
  let extra: THREE.Object3D | undefined;

  if (species === 'dog') {
    body.position.set(0, 0.52, 0);
    const torso = new THREE.Mesh(geos.dogBody, mats.dogFur);
    body.add(torso);

    head.position.set(0, 0.18, 0.48);
    const skull = new THREE.Mesh(geos.dogHead, mats.dogFur);
    const snout = new THREE.Mesh(geos.dogSnout, mats.dogMuzzle);
    snout.position.set(0, -0.04, 0.22);
    const lEar = new THREE.Mesh(geos.dogEar, mats.dogFur);
    lEar.position.set(-0.10, 0.18, -0.05);
    const rEar = new THREE.Mesh(geos.dogEar, mats.dogFur);
    rEar.position.set(0.10, 0.18, -0.05);
    const eyeL = new THREE.Mesh(geos.stalkerEye, mats.eyeDark);
    eyeL.position.set(-0.08, 0.04, 0.16);
    const eyeR = new THREE.Mesh(geos.stalkerEye, mats.eyeDark);
    eyeR.position.set(0.08, 0.04, 0.16);
    head.add(skull, snout, lEar, rEar, eyeL, eyeR);
    body.add(head);

    const tail = new THREE.Mesh(geos.dogTail, mats.dogFur);
    tail.position.set(0, 0.12, -0.58);
    tail.rotation.x = 0.55;
    body.add(tail);
    extra = tail;

    flLeg = new THREE.Mesh(geos.dogLeg, mats.dogMuzzle);
    flLeg.position.set(-0.15, 0.26, 0.32);
    frLeg = new THREE.Mesh(geos.dogLeg, mats.dogMuzzle);
    frLeg.position.set(0.15, 0.26, 0.32);
    blLeg = new THREE.Mesh(geos.dogLeg, mats.dogFur);
    blLeg.position.set(-0.15, 0.26, -0.32);
    brLeg = new THREE.Mesh(geos.dogLeg, mats.dogFur);
    brLeg.position.set(0.15, 0.26, -0.32);
    group.add(flLeg, frLeg, blLeg, brLeg);
  } else if (species === 'bear') {
    body.position.set(0, 0.88, 0);
    const torso = new THREE.Mesh(geos.bearBody, mats.bearFur);
    const hump = new THREE.Mesh(geos.bearHump, mats.bearDark);
    hump.position.set(0, 0.42, 0.35);
    body.add(torso, hump);

    head.position.set(0, 0.22, 0.85);
    const skull = new THREE.Mesh(geos.bearHead, mats.bearFur);
    const snout = new THREE.Mesh(geos.dogSnout, mats.bearDark);
    snout.scale.set(1.6, 1.5, 1.2);
    snout.position.set(0, -0.06, 0.30);
    const earL = new THREE.Mesh(geos.bearEar, mats.bearDark);
    earL.position.set(-0.22, 0.26, -0.05);
    const earR = new THREE.Mesh(geos.bearEar, mats.bearDark);
    earR.position.set(0.22, 0.26, -0.05);
    const eyeL = new THREE.Mesh(geos.stalkerEye, mats.eyeDark);
    eyeL.position.set(-0.14, 0.08, 0.26);
    const eyeR = new THREE.Mesh(geos.stalkerEye, mats.eyeDark);
    eyeR.position.set(0.14, 0.08, 0.26);
    head.add(skull, snout, earL, earR, eyeL, eyeR);
    body.add(head);

    flLeg = new THREE.Mesh(geos.bearLeg, mats.bearFur);
    flLeg.position.set(-0.34, 0.36, 0.48);
    frLeg = new THREE.Mesh(geos.bearLeg, mats.bearFur);
    frLeg.position.set(0.34, 0.36, 0.48);
    blLeg = new THREE.Mesh(geos.bearLeg, mats.bearDark);
    blLeg.position.set(-0.34, 0.36, -0.48);
    brLeg = new THREE.Mesh(geos.bearLeg, mats.bearDark);
    brLeg.position.set(0.34, 0.36, -0.48);
    group.add(flLeg, frLeg, blLeg, brLeg);
  } else if (species === 'lion') {
    body.position.set(0, 0.70, 0);
    const torso = new THREE.Mesh(geos.lionBody, mats.lionFur);
    body.add(torso);

    head.position.set(0, 0.20, 0.66);
    const mane = new THREE.Mesh(geos.lionMane, mats.lionMane);
    mane.scale.set(1.05, 1.12, 0.85);
    const skull = new THREE.Mesh(geos.lionHead, mats.lionFur);
    skull.position.set(0, 0.0, 0.14);
    const snout = new THREE.Mesh(geos.dogSnout, mats.lionFur);
    snout.scale.set(1.15, 1.1, 0.9);
    snout.position.set(0, -0.05, 0.34);
    const eyeL = new THREE.Mesh(geos.stalkerEye, mats.eyeDark);
    eyeL.position.set(-0.10, 0.06, 0.32);
    const eyeR = new THREE.Mesh(geos.stalkerEye, mats.eyeDark);
    eyeR.position.set(0.10, 0.06, 0.32);
    head.add(mane, skull, snout, eyeL, eyeR);
    body.add(head);

    const tail = new THREE.Mesh(geos.lionTail, mats.lionMane);
    tail.position.set(0, 0.10, -0.82);
    tail.rotation.x = 0.45;
    body.add(tail);
    extra = tail;

    flLeg = new THREE.Mesh(geos.lionLeg, mats.lionFur);
    flLeg.position.set(-0.20, 0.32, 0.44);
    frLeg = new THREE.Mesh(geos.lionLeg, mats.lionFur);
    frLeg.position.set(0.20, 0.32, 0.44);
    blLeg = new THREE.Mesh(geos.lionLeg, mats.lionFur);
    blLeg.position.set(-0.20, 0.32, -0.44);
    brLeg = new THREE.Mesh(geos.lionLeg, mats.lionFur);
    brLeg.position.set(0.20, 0.32, -0.44);
    group.add(flLeg, frLeg, blLeg, brLeg);
  } else if (species === 'stalker') {
    body.position.set(0, 1.02, 0);
    const torso = new THREE.Mesh(geos.stalkerTorso, mats.stalkerSkin);
    torso.rotation.x = 0.28;
    const sp1 = new THREE.Mesh(geos.stalkerSpine, mats.stalkerGlow);
    sp1.position.set(0, 0.25, -0.22);
    sp1.rotation.x = -0.8;
    const sp2 = new THREE.Mesh(geos.stalkerSpine, mats.stalkerGlow);
    sp2.position.set(0, 0.02, -0.26);
    sp2.rotation.x = -0.9;
    body.add(torso, sp1, sp2);

    head.position.set(0, 0.48, 0.18);
    const skull = new THREE.Mesh(geos.stalkerHead, mats.stalkerSkin);
    const eyeL = new THREE.Mesh(geos.stalkerEye, mats.stalkerGlow);
    eyeL.position.set(-0.09, 0.04, 0.18);
    const eyeR = new THREE.Mesh(geos.stalkerEye, mats.stalkerGlow);
    eyeR.position.set(0.09, 0.04, 0.18);
    head.add(skull, eyeL, eyeR);
    body.add(head);

    flLeg = new THREE.Mesh(geos.stalkerLimb, mats.stalkerSkin);
    flLeg.position.set(-0.36, 1.05, 0.14);
    frLeg = new THREE.Mesh(geos.stalkerLimb, mats.stalkerSkin);
    frLeg.position.set(0.36, 1.05, 0.14);
    blLeg = new THREE.Mesh(geos.stalkerLimb, mats.stalkerSkin);
    blLeg.position.set(-0.18, 0.42, 0);
    brLeg = new THREE.Mesh(geos.stalkerLimb, mats.stalkerSkin);
    brLeg.position.set(0.18, 0.42, 0);
    group.add(flLeg, frLeg, blLeg, brLeg);
  } else if (species === 'minotaur') {
    // Touro Colossal (Campo Aberto Sul): brutamontes bovino com chifres enormes e olhos dourados
    body.position.set(0, 2.25, 0);
    const hide = new THREE.MeshStandardMaterial({ color: 0x4b2a17, roughness: 0.85, metalness: 0.08 });
    const hideDark = new THREE.MeshStandardMaterial({ color: 0x2c170c, roughness: 0.9, metalness: 0.05 });
    const hornMat = new THREE.MeshStandardMaterial({ color: 0xe9ddc2, roughness: 0.6, metalness: 0.1 });
    const goldGlow = new THREE.MeshStandardMaterial({ color: 0xffc83d, emissive: 0xffb300, emissiveIntensity: 2.2, roughness: 0.25 });
    const goldMetal = new THREE.MeshStandardMaterial({ color: 0xd9a520, roughness: 0.35, metalness: 0.8 });

    // Tronco largo com corcova de touro
    const chest = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.25, 1.15), hide);
    chest.position.set(0, 0.45, 0);
    const hump = new THREE.Mesh(new THREE.SphereGeometry(0.72, 8, 6), hideDark);
    hump.position.set(0, 1.05, -0.35);
    hump.scale.set(1.25, 0.8, 1.0);
    const belly = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.85, 0.95), hideDark);
    belly.position.set(0, -0.45, 0.02);
    const belt = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.18, 1.0), goldMetal);
    belt.position.set(0, -0.1, 0.02);
    body.add(chest, hump, belly, belt);

    // Cabeça de touro com focinho, argola no nariz e chifres longos
    head.position.set(0, 1.3, 0.35);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.66, 0.78), hide);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.4, 0.42), hideDark);
    snout.position.set(0, -0.18, 0.5);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.04, 6, 10), goldMetal);
    ring.position.set(0, -0.3, 0.7);
    head.add(skull, snout, ring);
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.05, 6), hornMat);
      horn.position.set(side * 0.62, 0.45, 0.05);
      horn.rotation.z = -side * 1.05;
      horn.rotation.x = -0.3;
      head.add(horn);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.45, 6), hornMat);
      tip.position.set(side * 1.02, 0.82, 0.16);
      tip.rotation.z = -side * 0.15;
      tip.rotation.x = 0.45;
      head.add(tip);
      const ear = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.12, 0.14), hideDark);
      ear.position.set(side * 0.5, 0.12, -0.05);
      ear.rotation.z = side * 0.3;
      head.add(ear);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.06), goldGlow);
      eye.position.set(side * 0.2, 0.12, 0.4);
      head.add(eye);
    }
    body.add(head);

    // Ombros com placas douradas
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.78), hideDark);
      shoulder.position.set(side * 1.2, 0.9, 0);
      body.add(shoulder);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 0.86), goldMetal);
      plate.position.set(side * 1.22, 1.24, 0);
      body.add(plate);
    }

    // Braços grossos com cascos
    flLeg = new THREE.Mesh(new THREE.BoxGeometry(0.46, 1.95, 0.5), hide);
    flLeg.position.set(-1.25, 0.0, 0.06);
    frLeg = new THREE.Mesh(new THREE.BoxGeometry(0.46, 1.95, 0.5), hide);
    frLeg.position.set(1.25, 0.0, 0.06);
    for (const arm of [flLeg, frLeg]) {
      const hoof = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.4, 0.58), hideDark);
      hoof.position.set(0, -1.02, 0.05);
      arm.add(hoof);
    }

    // Pernas com cascos e joelheiras douradas
    blLeg = new THREE.Mesh(new THREE.BoxGeometry(0.54, 1.6, 0.58), hide);
    blLeg.position.set(-0.5, -1.45, 0);
    brLeg = new THREE.Mesh(new THREE.BoxGeometry(0.54, 1.6, 0.58), hide);
    brLeg.position.set(0.5, -1.45, 0);
    for (const leg of [blLeg, brLeg]) {
      const hoof = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.84), hideDark);
      hoof.position.set(0, -0.82, 0.14);
      leg.add(hoof);
    }
    body.add(flLeg, frLeg, blLeg, brLeg);
    extra = hump;
  } else if (species === 'golem') {
    // Golem da Refinaria (Refinaria Leste): autômato de aço com caldeira, tubos e núcleo laranja
    body.position.set(0, 2.3, 0);
    const steel = new THREE.MeshStandardMaterial({ color: 0x3d4650, roughness: 0.5, metalness: 0.7 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x1c2229, roughness: 0.62, metalness: 0.6 });
    const rust = new THREE.MeshStandardMaterial({ color: 0x9a4a1c, roughness: 0.8, metalness: 0.3 });
    const fireGlow = new THREE.MeshStandardMaterial({ color: 0xff8a1f, emissive: 0xff6a00, emissiveIntensity: 3.0, roughness: 0.2 });

    // Tronco-caldeira industrial
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.8, 1.65, 10), steel);
    torso.position.set(0, 0.2, 0);
    const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.0, 0.4), darkSteel);
    chestPlate.position.set(0, 0.55, 0.55);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), fireGlow);
    core.position.set(0, 0.48, 0.74);
    const grate = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.12, 0.14), rust);
    grate.position.set(0, 0.12, 0.72);
    const grate2 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.12, 0.14), rust);
    grate2.position.set(0, 0.82, 0.72);
    body.add(torso, chestPlate, core, grate, grate2);
    extra = core;

    // Chaminés nas costas
    for (const side of [-1, 1]) {
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.2, 8), darkSteel);
      stack.position.set(side * 0.42, 1.2, -0.55);
      const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 8), rust);
      lip.position.set(side * 0.42, 1.82, -0.55);
      body.add(stack, lip);
    }

    // Cabeça pequena com visor único
    head.position.set(0, 1.32, 0.12);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.5, 0.66), darkSteel);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.08), fireGlow);
    visor.position.set(0, 0.03, 0.34);
    const boltL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 6), rust);
    boltL.rotation.z = Math.PI / 2;
    boltL.position.set(-0.4, 0.05, 0.1);
    const boltR = boltL.clone();
    boltR.position.x = 0.4;
    head.add(skull, visor, boltL, boltR);
    body.add(head);

    // Ombros-cilindro com válvulas
    for (const side of [-1, 1]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.85, 8), steel);
      tank.rotation.z = Math.PI / 2;
      tank.position.set(side * 1.18, 0.9, 0);
      const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.26, 6), rust);
      valve.position.set(side * 1.18, 1.35, 0);
      body.add(tank, valve);
    }

    // Braços com pistões e punhos
    flLeg = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1.9, 0.46), steel);
    flLeg.position.set(-1.22, 0, 0.05);
    frLeg = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1.9, 0.46), steel);
    frLeg.position.set(1.22, 0, 0.05);
    for (const arm of [flLeg, frLeg]) {
      const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.1, 6), rust);
      piston.position.set(0, -0.1, 0.27);
      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 0.56), darkSteel);
      fist.position.set(0, -1.0, 0.04);
      arm.add(piston, fist);
    }

    // Pernas de aço reforçadas
    blLeg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.55, 0.54), darkSteel);
    blLeg.position.set(-0.45, -1.5, 0);
    brLeg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.55, 0.54), darkSteel);
    brLeg.position.set(0.45, -1.5, 0);
    for (const leg of [blLeg, brLeg]) {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.24, 0.86), rust);
      foot.position.set(0, -0.8, 0.14);
      leg.add(foot);
    }
    body.add(flLeg, frLeg, blLeg, brLeg);
  } else if (species === 'boss' || species === 'bigfoot') {
    // Boss: colosso demoníaco estilizado (estilo low-poly do jogo)
    body.position.set(0, 2.3, 0);
    const bossSkin = new THREE.MeshStandardMaterial({ color: 0x1b1220, roughness: 0.72, metalness: 0.18 });
    const bossDark = new THREE.MeshStandardMaterial({ color: 0x0e0912, roughness: 0.85, metalness: 0.12 });
    const bossBone = new THREE.MeshStandardMaterial({ color: 0xbfae93, roughness: 0.8, metalness: 0.05 });
    const bossGlow = new THREE.MeshStandardMaterial({ color: 0xff2d2d, emissive: 0xff2d2d, emissiveIntensity: 2.6, roughness: 0.2 });

    // Tronco largo e imponente
    const chest = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.15, 0.95), bossSkin);
    chest.position.set(0, 0.45, 0);
    const abdomen = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.85, 0.8), bossDark);
    abdomen.position.set(0, -0.45, 0.02);
    // Placas de armadura / costelas no peito
    for (let i = 0; i < 3; i++) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(1.15 - i * 0.12, 0.12, 0.12), bossBone);
      plate.position.set(0, 0.72 - i * 0.24, 0.5);
      body.add(plate);
    }
    // Núcleo brilhante no peito
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), bossGlow);
    core.position.set(0, 0.5, 0.52);
    body.add(chest, abdomen, core);
    extra = core;

    // Cabeça com chifres e olhos vermelhos
    head.position.set(0, 1.25, 0.1);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.52, 0.56), bossSkin);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.46), bossDark);
    jaw.position.set(0, -0.32, 0.05);
    const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.62, 6), bossBone);
    hornL.position.set(-0.32, 0.42, -0.02);
    hornL.rotation.z = 0.55;
    hornL.rotation.x = -0.25;
    const hornR = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.62, 6), bossBone);
    hornR.position.set(0.32, 0.42, -0.02);
    hornR.rotation.z = -0.55;
    hornR.rotation.x = -0.25;
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.07, 0.05), bossGlow);
    eyeL.position.set(-0.15, 0.08, 0.29);
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.07, 0.05), bossGlow);
    eyeR.position.set(0.15, 0.08, 0.29);
    head.add(skull, jaw, hornL, hornR, eyeL, eyeR);
    body.add(head);

    // Ombros enormes com espinhos
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.6), bossDark);
      shoulder.position.set(side * 0.98, 0.85, 0);
      body.add(shoulder);
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.45, 5), bossBone);
      sp.position.set(side * 1.05, 1.22, 0);
      sp.rotation.z = -side * 0.3;
      body.add(sp);
    }

    // Braços longos e grossos com garras (flLeg/frLeg)
    flLeg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.9, 0.42), bossSkin);
    flLeg.position.set(-1.05, 0.0, 0.05);
    frLeg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.9, 0.42), bossSkin);
    frLeg.position.set(1.05, 0.0, 0.05);
    for (const arm of [flLeg, frLeg]) {
      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 0.48), bossDark);
      fist.position.set(0, -0.98, 0.04);
      arm.add(fist);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 5), bossBone);
        claw.position.set(c * 0.13, -1.3, 0.12);
        claw.rotation.x = 0.35;
        arm.add(claw);
      }
    }

    // Pernas grossas e pés largos (blLeg/brLeg)
    blLeg = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.6, 0.52), bossSkin);
    blLeg.position.set(-0.42, -1.55, 0);
    brLeg = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.6, 0.52), bossSkin);
    brLeg.position.set(0.42, -1.55, 0);
    for (const leg of [blLeg, brLeg]) {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.2, 0.78), bossDark);
      foot.position.set(0, -0.8, 0.14);
      leg.add(foot);
    }
    body.add(flLeg, frLeg, blLeg, brLeg);

    // Espinhos nas costas em leque (estilo low-poly)
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.9 + (i % 3) * 0.25, 5), bossDark);
      const angle = (t - 0.5) * 1.8;
      sp.position.set(Math.sin(angle) * 0.6, 0.9 - t * 0.7, -0.5);
      sp.rotation.x = -0.85;
      sp.rotation.z = -angle * 0.5;
      body.add(sp);
    }
  
  } else {
    // Colossus
    body.position.set(0, 1.44, 0);
    const torso = new THREE.Mesh(geos.colossusTorso, mats.colossusSkin);
    const core = new THREE.Mesh(geos.colossusCore, mats.colossusGlow);
    core.position.set(0, 0.12, 0.28);
    body.add(torso, core);
    extra = core;

    head.position.set(0, 0.72, 0.14);
    const skull = new THREE.Mesh(geos.colossusHead, mats.colossusSkin);
    const hornL = new THREE.Mesh(geos.colossusHorn, mats.colossusGlow);
    hornL.position.set(-0.22, 0.26, 0);
    hornL.rotation.z = 0.42;
    const hornR = new THREE.Mesh(geos.colossusHorn, mats.colossusGlow);
    hornR.position.set(0.22, 0.26, 0);
    hornR.rotation.z = -0.42;
    const eyeL = new THREE.Mesh(geos.stalkerEye, mats.colossusGlow);
    eyeL.position.set(-0.11, 0.05, 0.22);
    const eyeR = new THREE.Mesh(geos.stalkerEye, mats.colossusGlow);
    eyeR.position.set(0.11, 0.05, 0.22);
    head.add(skull, hornL, hornR, eyeL, eyeR);
    body.add(head);

    flLeg = new THREE.Mesh(geos.colossusArm, mats.colossusSkin);
    flLeg.position.set(-0.76, 1.48, 0.12);
    frLeg = new THREE.Mesh(geos.colossusArm, mats.colossusSkin);
    frLeg.position.set(0.76, 1.48, 0.12);
    blLeg = new THREE.Mesh(geos.colossusLeg, mats.colossusSkin);
    blLeg.position.set(-0.32, 0.48, 0);
    brLeg = new THREE.Mesh(geos.colossusLeg, mats.colossusSkin);
    brLeg.position.set(0.32, 0.48, 0);
    group.add(flLeg, frLeg, blLeg, brLeg);
  }

  return { group, body, head, flLeg, frLeg, blLeg, brLeg, extra };
}

/**
 * Caixa alinhada, no espaço local da peça, que envolve a malha da peça e seus
 * filhos visíveis (cascos, punhos, garras, chifres). `exclude` ignora subárvores
 * que viram peças separadas do ragdoll.
 */
function localPartBounds(root: THREE.Object3D, exclude?: Set<THREE.Object3D>): THREE.Box3 {
  const bounds = new THREE.Box3();
  const stack: Array<{ o: THREE.Object3D; m: THREE.Matrix4 | null }> = [{ o: root, m: null }];
  while (stack.length > 0) {
    const item = stack.pop()!;
    const o = item.o;
    if (exclude && exclude.has(o)) continue;
    o.updateMatrix();
    const local = item.m ? new THREE.Matrix4().multiplyMatrices(item.m, o.matrix) : new THREE.Matrix4();
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const gb = mesh.geometry.boundingBox;
      if (gb) bounds.union(gb.clone().applyMatrix4(local));
    }
    for (const ch of o.children) stack.push({ o: ch, m: local });
  }
  if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-0.2, -0.2, -0.2), new THREE.Vector3(0.2, 0.2, 0.2));
  return bounds;
}

/**
 * Sistema otimizado de Animais Selvagens (Cachorro, Urso, Leão) e Monstros Disruptivos:
 * - Geometrias/materiais compartilhados, culling por distância (>165m), zero alocações por frame
 * - Animais mais rápidos que o jogador e bots
 * - Monstros aplicam lentidão/onda de choque e interrompem recargas/curas
 */
export class CreatureSystem {
  public creatures: CreatureEntity[] = [];
  public onBossKilled?: (pos: THREE.Vector3, species?: CreatureSpecies) => void;
  /** Monstro morto: dropa Carne com Osso (só offline). */
  public onMonsterDrop?: (pos: THREE.Vector3, species: CreatureSpecies, killerIsPlayer: boolean) => void;
  public onPetDied?: (name: string) => void;
  public isFriendlyFireOn?: () => boolean;
  /** Pet atual do jogador (id da criatura) e marcação de destino (botão do meio). */
  public petId: string | null = null;
  public petCommand: { x: number; z: number; ttl: number } | null = null;
  private petAttackTimer = 0;
  private petRngSeed = 0;
  private frameTick = 0;
  /** Animais autoritativos do servidor LAN (todos os jogadores veem os mesmos) */
  private remoteById = new Map<string, CreatureEntity>();

  // Vetores temporários reutilizáveis (zero GC)
  private tmpToTarget = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private tmpStoneOrigin = new THREE.Vector3();
  private tmpStoneTarget = new THREE.Vector3();
  private tmpStoneDir = new THREE.Vector3();
  private tmpStoneRoof = new THREE.Vector3();
  private readonly tmpStoneUp = new THREE.Vector3(0, 1, 0);

  constructor(
    private scene: THREE.Scene,
    private world: MapWorld,
    private particles: ParticleSystem,
    private bots: BotSystem,
    private audio: AudioSystem,
    private ragdoll?: RagdollSystem
  ) {}

  public clear(): void {
    for (let i = 0; i < this.creatures.length; i++) {
      this.ragdoll?.release(`crt_${this.creatures[i].id}`);
      this.scene.remove(this.creatures[i].rig.group);
    }
    this.creatures = [];
    this.remoteById.clear();
    this.petId = null;
    this.petCommand = null;
    this.petAttackTimer = 0;
  }

  /** Cria ragdoll físico para a criatura abatida (animais, monstros e bosses). */
  private startCreatureRagdoll(c: CreatureEntity): boolean {
    if (!this.ragdoll) return false;
    const id = `crt_${c.id}`;
    if (this.ragdoll.isActive(id)) return false;
    c.meshVisible = true;
    setSubtreeVisible(c.rig.group, true);
    c.rig.group.visible = true;
    c.rig.group.position.copy(c.position);
    c.rig.group.rotation.set(0, c.yaw, 0, 'YXZ');
    c.rig.group.updateMatrixWorld(true);
    const h = c.spec.bodyHeight;
    // Massa proporcional ao porte: o tronco não pode esmagar braços e pernas.
    const massScale = THREE.MathUtils.clamp(h / 1.8, 0.6, 2.4);
    const limbs = [c.rig.flLeg, c.rig.frLeg, c.rig.blLeg, c.rig.brLeg];
    // O tronco não inclui na sua caixa a cabeça, os membros nem a cauda/núcleo.
    const bodyExclude = new Set<THREE.Object3D>([c.rig.head, ...limbs]);
    if (c.rig.extra && c.rig.extra.parent === c.rig.body) bodyExclude.add(c.rig.extra);
    const isBoss = isBossSpecies(c.species);
    const makePart = (
      obj: THREE.Object3D,
      mass: number,
      joint: 'core' | 'top' | 'bottom',
      exclude?: Set<THREE.Object3D>,
      limits?: {
        maxX?: number;
        maxY?: number;
        maxZ?: number;
        keepY?: 'top' | 'bottom';
        keepZ?: 'front' | 'back';
      }
    ) => {
      const bb = localPartBounds(obj, exclude);
      if (limits) {
        // Bosses têm ombros, espinhos e garras enormes: a caixa física precisa cobrir
        // só o tronco/membro. Com a caixa gigante, as peças se sobrepunham e o corpo
        // travava suspenso no ar (braços abertos) em vez de cair no chão.
        if (limits.maxX !== undefined && bb.max.x - bb.min.x > limits.maxX) {
          const mid = (bb.min.x + bb.max.x) / 2;
          bb.min.x = mid - limits.maxX / 2;
          bb.max.x = mid + limits.maxX / 2;
        }
        if (limits.maxY !== undefined && bb.max.y - bb.min.y > limits.maxY) {
          if (limits.keepY === 'top') bb.min.y = bb.max.y - limits.maxY;
          else bb.max.y = bb.min.y + limits.maxY;
        }
        if (limits.maxZ !== undefined && bb.max.z - bb.min.z > limits.maxZ) {
          if (limits.keepZ === 'back') bb.max.z = bb.min.z + limits.maxZ;
          else bb.min.z = bb.max.z - limits.maxZ;
        }
      }
      const size = bb.getSize(new THREE.Vector3());
      const center = bb.getCenter(new THREE.Vector3());
      const anchor =
        joint === 'top'
          ? { x: center.x, y: bb.max.y, z: center.z }
          : joint === 'bottom'
            ? { x: center.x, y: bb.min.y, z: center.z }
            : undefined;
      return {
        obj,
        // Medidas reais da malha: sem caixas grandes demais que empurram os membros para fora.
        size: { x: Math.max(0.1, size.x), y: Math.max(0.1, size.y), z: Math.max(0.1, size.z) },
        center: { x: center.x, y: center.y, z: center.z },
        anchor,
        mass: mass * massScale,
      };
    };
    // Bosses: tronco sem ombros/espinhos e braços sem as garras (0.52/0.64/0.34 e 0.67 do porte).
    const bossCoreLimits = isBoss
      ? { maxX: h * 0.52, maxY: h * 0.64, maxZ: h * 0.34, keepY: 'bottom' as const, keepZ: 'front' as const }
      : undefined;
    const bossArmLimits = isBoss ? { maxY: h * 0.67, keepY: 'top' as const } : undefined;
    const parts = [
      makePart(c.rig.body, 6, 'core', bodyExclude, bossCoreLimits),
      makePart(c.rig.head, 1.4, 'bottom'),
      makePart(c.rig.flLeg, 1.6, 'top', undefined, bossArmLimits),
      makePart(c.rig.frLeg, 1.6, 'top', undefined, bossArmLimits),
      makePart(c.rig.blLeg, 1.8, 'top'),
      makePart(c.rig.brLeg, 1.8, 'top'),
    ];
    this.petRngSeed++;
    const back = (this.petRngSeed % 2 === 0 ? 1 : -1) * (Math.random() * 0.6 + 0.4);
    const dx = -Math.sin(c.yaw) * back;
    const dz = -Math.cos(c.yaw) * back;
    return this.ragdoll.startParts(id, parts, {
      vx: dx * (c.spec.isMonster ? 4.5 : 3.2),
      vy: c.spec.isMonster ? 2.1 : 1.7,
      vz: dz * (c.spec.isMonster ? 4.5 : 3.2),
      groundY: groundHeightAt(c.position.x, c.position.z),
      // Animal morto tomba; não pode rodopiar como pião.
      spin: c.spec.isMonster ? 0.7 : 0.3,
      groundSpinDamp: 0,
    });
  }

  public hasPet(): boolean {
    if (!this.petId) return false;
    const pet = this.creatures.find((c) => c.id === this.petId && c.alive);
    if (!pet) {
      this.petId = null;
      this.petCommand = null;
      return false;
    }
    return true;
  }

  public getPetName(): string | null {
    if (!this.hasPet()) return null;
    const pet = this.creatures.find((c) => c.id === this.petId);
    return pet ? pet.spec.name : null;
  }

  /** Animal selvagem mais próximo dentro do alcance para receber a Carne com Osso. */
  public findTameCandidate(playerPos: THREE.Vector3, maxDist = 4.0): CreatureEntity | null {
    if (this.hasPet()) return null;
    let best: CreatureEntity | null = null;
    let bestSq = maxDist * maxDist;
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (!c.alive || c.spec.isMonster || c.isPet) continue;
      const dx = c.position.x - playerPos.x;
      const dz = c.position.z - playerPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = c;
      }
    }
    return best;
  }

  /** Torna o animal escolhido em pet do jogador. */
  public makePet(c: CreatureEntity): void {
    this.petId = c.id;
    c.isPet = true;
    c.provokedByBotIds.clear();
    // Pet tem o dobro de vida.
    c.maxHp = c.spec.maxHp * 2;
    c.hp = c.maxHp;
    c.attackTimer = 0;
    this.petCommand = null;
    this.petAttackTimer = 0;
  }

  /** Marca destino do pet (botão do meio do mouse). */
  public commandPet(x: number, z: number): void {
    if (!this.hasPet()) return;
    this.petCommand = { x, z, ttl: 30 };
  }

  /** Pedra do boss é bloqueada por parede ou telhado (jogador dentro de casa protegido). */
  private isStoneShotBlocked(c: CreatureEntity, targetX: number, targetY: number, targetZ: number): boolean {
    const origin = this.tmpStoneOrigin.set(c.position.x, c.position.y + c.spec.bodyHeight * 0.8, c.position.z);
    const toTarget = this.tmpStoneTarget.set(targetX, targetY + 1.1, targetZ);
    const dir = this.tmpStoneDir.copy(toTarget).sub(origin);
    const dist = dir.length();
    if (dist < 0.5) return false;
    dir.multiplyScalar(1 / dist);
    // Cobertura (telhado) acima do alvo
    const roofHit = this.world.raycastWorld(
      this.tmpStoneRoof.set(targetX, targetY + 1.3, targetZ),
      this.tmpStoneUp,
      40
    );
    if (roofHit.hit) return true;
    // Parede ou telhado no caminho entre o boss e o alvo
    const pathHit = this.world.raycastWorld(origin, dir, Math.max(0.1, dist - 0.6));
    return pathHit.hit;
  }

  /**
   * Sincroniza os animais/monstros enviados pelo servidor LAN.
   * Garante que o mesmo animal aparece para todos os jogadores da sala e que o dano/morte é compartilhado.
   */
  public syncRemote(
    states: LanCreatureNetState[],
    delta: number,
    playerPos: THREE.Vector3,
    localPlayerId?: string | null
  ): void {
    if (!states || states.length === 0) return;
    this.frameTick++;
    const visibleDistSq = 165 * 165;

    for (let i = 0; i < states.length; i++) {
      const s = states[i];
      let c = this.remoteById.get(s.id);
      if (!c) {
        const spec = CREATURE_SPECS[s.species];
        if (!spec) continue;
        const rig = createCreatureRig(s.species);
        rig.group.position.set(s.x, s.y, s.z);
        rig.group.visible = false;
        this.scene.add(rig.group);
        c = {
          id: s.id,
          species: s.species,
          spec,
          position: new THREE.Vector3(s.x, s.y, s.z),
          yaw: s.yaw,
          hp: s.hp,
          maxHp: spec.maxHp,
          alive: s.alive,
          respawnTimer: 0,
          attackTimer: 0,
          specialTimer: 0,
          wanderTimer: 0,
          wanderAngle: 0,
          animPhase: Math.random() * Math.PI * 2,
          currentSpeed: 0,
          deathAnimTimer: 0,
          provokedByBotIds: new Set<string>(),
          rig,
          meshVisible: false,
        };
        this.creatures.push(c);
        this.remoteById.set(s.id, c);
      }

      const prevX = c.position.x;
      const prevZ = c.position.z;
      const snapDx = s.x - prevX;
      const snapDz = s.z - prevZ;
      if (snapDx * snapDx + snapDz * snapDz > 64) {
        c.position.set(s.x, s.y, s.z);
      } else {
        // Interpolação suave entre snapshots do servidor (~8Hz) para movimento natural
        c.position.x = THREE.MathUtils.damp(c.position.x, s.x, 18, delta);
        c.position.y = THREE.MathUtils.damp(c.position.y, s.y, 18, delta);
        c.position.z = THREE.MathUtils.damp(c.position.z, s.z, 18, delta);
      }
      c.yaw = s.yaw;
      c.hp = s.hp;
      // Pet: o dono é definido pelo servidor; todos os clientes veem o mesmo pet.
      const netOwner = s.petOwnerId ?? null;
      c.isPet = netOwner !== null;
      // Pet tem o dobro de vida (o servidor manda o hp dentro desse máximo).
      const petMaxHp = netOwner !== null ? c.spec.maxHp * 2 : c.spec.maxHp;
      if (c.maxHp !== petMaxHp) c.maxHp = petMaxHp;
      if (c.hp > c.maxHp) c.hp = c.maxHp;
      if (netOwner !== null && localPlayerId && netOwner === localPlayerId) {
        if (this.petId !== c.id) {
          this.petId = c.id;
          this.petCommand = null;
          this.petAttackTimer = 0;
        }
      } else if (this.petId === c.id) {
        this.petId = null;
        this.petCommand = null;
      }
      if (c.alive !== s.alive) {
        const ragId = `crt_${c.id}`;
        if (!s.alive) {
          // Morte no servidor: ragdoll físico local, igual ao modo offline.
          c.position.set(s.x, s.y, s.z);
          c.rig.group.position.copy(c.position);
          c.rig.group.rotation.set(0, c.yaw, 0, 'YXZ');
          c.rig.group.updateMatrixWorld(true);
          const ragdollStarted = this.startCreatureRagdoll(c);
          c.deathAnimTimer = ragdollStarted ? 8.0 : 0.65;
          c.rig.group.rotation.z = 0;
          if (this.petId === c.id) {
            this.petId = null;
            this.petCommand = null;
            c.isPet = false;
            this.onPetDied?.(c.spec.name);
          }
        } else {
          // Renasceu no servidor: devolve as peças do ragdoll ao rig.
          if (this.ragdoll?.isActive(ragId)) this.ragdoll.release(ragId);
          c.deathAnimTimer = 0;
          c.rig.group.rotation.set(0, c.yaw, 0, 'YXZ');
          c.rig.group.position.copy(c.position);
        }
        c.alive = s.alive;
      }
      const moved = Math.hypot(c.position.x - prevX, c.position.z - prevZ);
      const targetSpeed = delta > 0.001 ? moved / delta : 0;
      c.currentSpeed = THREE.MathUtils.damp(c.currentSpeed, targetSpeed, 12, delta);

      const distSq = c.position.distanceToSquared(playerPos);
      const shouldShow = distSq <= visibleDistSq;

      if (!c.alive) {
        const ragId = `crt_${c.id}`;
        if (this.ragdoll?.isActive(ragId)) {
          // Corpo físico controlado pelo RagdollSystem: some depois de um tempo.
          c.deathAnimTimer = Math.max(0, c.deathAnimTimer - delta);
          c.rig.group.visible = false;
          c.meshVisible = false;
          if (c.deathAnimTimer <= 0) this.ragdoll.release(ragId);
          continue;
        }
        const showCorpse = shouldShow && c.deathAnimTimer > 0;
        c.meshVisible = showCorpse;
        c.rig.group.visible = showCorpse;
        if (c.deathAnimTimer > 0) {
          c.deathAnimTimer = Math.max(0, c.deathAnimTimer - delta);
          c.rig.group.rotation.z = THREE.MathUtils.lerp(c.rig.group.rotation.z, Math.PI * 0.48, Math.min(1, delta * 11));
          c.rig.group.position.set(c.position.x, c.position.y - (1 - c.deathAnimTimer / 0.65) * 0.2, c.position.z);
          if (c.deathAnimTimer <= 0) c.rig.group.visible = false;
        }
        continue;
      }

      if (c.meshVisible !== shouldShow) {
        c.meshVisible = shouldShow;
        setSubtreeVisible(c.rig.group, shouldShow);
      }
      if (!shouldShow) continue;
      c.rig.group.position.copy(c.position);
      c.rig.group.rotation.y = c.yaw;
      if (distSq <= 8100 || this.frameTick % 2 === 0) {
        this.animateCreatureRig(c, delta * (distSq <= 8100 ? 1 : 2));
      }
    }
  }

  public spawnInitialCreatures(): void {
    this.clear();

    const globalRoster: CreatureSpecies[] = [
      // 12 Cães Selvagens espalhados pelo mapa
      'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog', 'dog',
      // 7 Ursos Pardos
      'bear', 'bear', 'bear', 'bear', 'bear', 'bear', 'bear',
      // 8 Leões Alfa
      'lion', 'lion', 'lion', 'lion', 'lion', 'lion', 'lion', 'lion',
      // 5 Espectros Sombrios (Monstro ágil disruptor)
      'stalker', 'stalker', 'stalker', 'stalker', 'stalker',
      // 4 Colossos Tóxicos (Monstro pesado com onda de choque)
      'colossus', 'colossus', 'colossus', 'colossus',
    ];

    // Horda densa de monstros e animais selvagens habitando a Floresta Sombria
    const forestRoster: CreatureSpecies[] = [
      // 6 Espectros Sombrios
      'stalker', 'stalker', 'stalker', 'stalker', 'stalker', 'stalker',
      // 4 Colossos Tóxicos
      'colossus', 'colossus', 'colossus', 'colossus',
      // 6 Ursos Pardos
      'bear', 'bear', 'bear', 'bear', 'bear', 'bear',
      // 5 Leões Alfa
      'lion', 'lion', 'lion', 'lion', 'lion',
      // 5 Cães Selvagens
      'dog', 'dog', 'dog', 'dog', 'dog',
      // 1 Guardião da Floresta (Boss)
      'boss',
    ];

    const forestPoi = POIS.find((p) => p.id === 'forest') || { x: -620, z: 420, radius: 230 };

    const spawnList: Array<{ species: CreatureSpecies; inForest: boolean }> = [
      ...globalRoster.map((species) => ({ species, inForest: false })),
      ...forestRoster.map((species) => ({ species, inForest: true })),
    ];

    for (let i = 0; i < spawnList.length; i++) {
      const { species, inForest } = spawnList[i];
      const spec = CREATURE_SPECS[species];
      const pos = inForest
        ? this.findValidSpawnNear(forestPoi.x, forestPoi.z, 16, forestPoi.radius - 10)
        : this.findValidSpawnPoint(55, 920);
      const rig = createCreatureRig(species);
      rig.group.position.copy(pos);
      rig.group.visible = false;
      this.scene.add(rig.group);

      this.creatures.push({
        id: `crt_${i}`,
        species,
        spec,
        position: pos,
        yaw: Math.random() * Math.PI * 2,
        hp: spec.maxHp,
        maxHp: spec.maxHp,
        alive: true,
        respawnTimer: 0,
        attackTimer: 0,
        specialTimer: 2 + Math.random() * 3,
        wanderTimer: 1 + Math.random() * 4,
        wanderAngle: Math.random() * Math.PI * 2,
        animPhase: Math.random() * Math.PI * 2,
        currentSpeed: 0,
        deathAnimTimer: 0,
        provokedByBotIds: new Set<string>(),
        homeForest: inForest,
        rig,
        meshVisible: false,
      });
    }

    // Pé Grande no pico da montanha
    {
      const mountainPoi = POIS.find((p) => p.id === 'mountain') || { x: -40, z: -780, radius: 185 };
      const species: CreatureSpecies = 'bigfoot';
      const spec = CREATURE_SPECS[species];
      const pos = this.findValidSpawnNear(mountainPoi.x, mountainPoi.z, 8, mountainPoi.radius - 10);
      const rig = createCreatureRig(species);
      rig.group.position.copy(pos);
      rig.group.visible = false;
      this.scene.add(rig.group);
      this.creatures.push({
        id: `crt_bigfoot`,
        species,
        spec,
        position: pos,
        yaw: Math.random() * Math.PI * 2,
        hp: spec.maxHp,
        maxHp: spec.maxHp,
        alive: true,
        respawnTimer: 0,
        attackTimer: 0,
        specialTimer: 2 + Math.random() * 3,
        wanderTimer: 1 + Math.random() * 4,
        wanderAngle: Math.random() * Math.PI * 2,
        animPhase: Math.random() * Math.PI * 2,
        currentSpeed: 0,
        deathAnimTimer: 0,
        provokedByBotIds: new Set<string>(),
        homeForest: false,
        rig,
        meshVisible: false,
      });
    }

    // Bosses regionais: Touro Colossal (Campo Aberto Sul) e Golem da Refinaria (Refinaria Leste)
    const regionalBosses: Array<{ species: CreatureSpecies; poiId: string; fallback: { x: number; z: number; radius: number } }> = [
      { species: 'minotaur', poiId: 'fields', fallback: { x: 20, z: 740, radius: 220 } },
      { species: 'golem', poiId: 'refinery', fallback: { x: 820, z: 40, radius: 175 } },
    ];
    for (const rb of regionalBosses) {
      const poi = POIS.find((p) => p.id === rb.poiId) || rb.fallback;
      const spec = CREATURE_SPECS[rb.species];
      const pos = this.findValidSpawnNear(poi.x, poi.z, 8, poi.radius - 10);
      const rig = createCreatureRig(rb.species);
      rig.group.position.copy(pos);
      rig.group.visible = false;
      this.scene.add(rig.group);
      this.creatures.push({
        id: `crt_${rb.species}`,
        species: rb.species,
        spec,
        position: pos,
        yaw: Math.random() * Math.PI * 2,
        hp: spec.maxHp,
        maxHp: spec.maxHp,
        alive: true,
        respawnTimer: 0,
        attackTimer: 0,
        specialTimer: 2 + Math.random() * 3,
        wanderTimer: 1 + Math.random() * 4,
        wanderAngle: Math.random() * Math.PI * 2,
        animPhase: Math.random() * Math.PI * 2,
        currentSpeed: 0,
        deathAnimTimer: 0,
        provokedByBotIds: new Set<string>(),
        homeForest: false,
        rig,
        meshVisible: false,
      });
    }
  }

  private findValidSpawnPoint(minRadius: number, maxRadius: number): THREE.Vector3 {
    for (let attempt = 0; attempt < 20; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = minRadius + Math.random() * (maxRadius - minRadius);
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      const y = groundHeightAt(x, z);
      if (y > WATER_LEVEL + 0.45) {
        return new THREE.Vector3(x, y, z);
      }
    }
    return new THREE.Vector3(120, groundHeightAt(120, 120), 120);
  }

  private findValidSpawnNear(cx: number, cz: number, minRadius: number, maxRadius: number): THREE.Vector3 {
    const lim = MAP_HALF - 25;
    for (let attempt = 0; attempt < 24; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = minRadius + Math.sqrt(Math.random()) * Math.max(10, maxRadius - minRadius);
      const x = THREE.MathUtils.clamp(cx + Math.cos(ang) * dist, -lim, lim);
      const z = THREE.MathUtils.clamp(cz + Math.sin(ang) * dist, -lim, lim);
      const y = groundHeightAt(x, z);
      if (y > WATER_LEVEL + 0.45) {
        return new THREE.Vector3(x, y, z);
      }
    }
    const fy = Math.max(WATER_LEVEL + 0.5, groundHeightAt(cx, cz));
    return new THREE.Vector3(cx, fy, cz);
  }

  public damageCreature(
    c: CreatureEntity,
    damage: number,
    _attackerId: string,
    attackerName: string,
    attackerIsPlayer: boolean,
    weaponName: string,
    headshot: boolean,
    onKill?: (
      killerId: string,
      killerName: string,
      killerIsPlayer: boolean,
      victimName: string,
      weaponName: string,
      headshot: boolean
    ) => void
  ): { killed: boolean } {
    if (!c.alive) return { killed: false };
    const isLocalPet = this.petId === c.id;
    // Pet do jogador local: nunca recebe dano do próprio jogador nem de bot aliado.
    // Isso vale mesmo com fogo amigo ligado, para não iniciar traição entre aliados.
    if (isLocalPet) {
      const attackerIsAllyBot = _attackerId.startsWith('bot_') && this.bots.bots.some((b) => b.id === _attackerId && b.isTeammate);
      if (attackerIsPlayer || _attackerId === 'player' || attackerIsAllyBot) {
        return { killed: false };
      }
    }
    if (!attackerIsPlayer && _attackerId && _attackerId.startsWith('bot_')) {
      c.provokedByBotIds.add(_attackerId);
    }
    c.hp -= damage;
    if (c.hp <= 0) {
      c.hp = 0;
      c.alive = false;
      const ragdollStarted = this.startCreatureRagdoll(c);
      c.deathAnimTimer = ragdollStarted ? 8.0 : 0.65;
      c.respawnTimer = isBossSpecies(c.species) ? 999999 : 26 + Math.random() * 14;
      if (isBossSpecies(c.species)) {
        this.onBossKilled?.(c.position.clone(), c.species);
      }
      if (c.spec.isMonster) {
        this.onMonsterDrop?.(c.position.clone(), c.species, attackerIsPlayer);
      }
      if (this.petId === c.id) {
        this.petId = null;
        this.petCommand = null;
        c.isPet = false;
        this.onPetDied?.(c.spec.name);
      }
      c.provokedByBotIds.clear();
      this.particles.spawnImpact(
        this.tmpPos.set(c.position.x, c.position.y + c.spec.headHeight * 0.7, c.position.z),
        true
      );
      if (c.species === 'colossus') {
        this.particles.spawnSmokeCloud(c.position, 0x84cc16, 4.5);
      }
      onKill?.(_attackerId, attackerName, attackerIsPlayer, c.spec.name, weaponName, headshot);
      return { killed: true };
    }
    return { killed: false };
  }

  public update(params: {
    delta: number;
    playerPos: THREE.Vector3;
    playerAlive: boolean;
    playerVehicleId: string | null;
    playerVehicleAirborne: boolean;
    zone: ZoneSystem;
    vehicles?: VehicleSystem;
    allowBotAttack?: boolean;
    playerHoldingMeat?: boolean;
    onPlayerAttacked: (
      damage: number,
      fromPos: THREE.Vector3,
      attackerName: string,
      disrupt: boolean,
      heavyShake: boolean
    ) => void;
    onBotKilled: (
      killerId: string,
      killerName: string,
      killerIsPlayer: boolean,
      victimName: string,
      weaponName: string,
      headshot: boolean
    ) => void;
  }): void {
    const { delta, playerPos, playerAlive, playerVehicleAirborne, zone, vehicles, allowBotAttack = true } = params;
    this.frameTick++;
    if (this.petCommand) {
      this.petCommand.ttl -= delta;
      if (this.petCommand.ttl <= 0) this.petCommand = null;
    }

    const visibleDistSq = 165 * 165;
    const activeDistSq = 120 * 120;
    const collisionDistSq = 95 * 95;
    const lim = MAP_HALF - 15;

    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];

      // Respawn gradual dentro da zona segura para manter o mapa vivo
      if (!c.alive) {
        const ragId = `crt_${c.id}`;
        if (this.ragdoll?.isActive(ragId)) {
          // Corpo físico (ragdoll) controlado pelo RagdollSystem: só some depois de um tempo.
          c.deathAnimTimer = Math.max(0, c.deathAnimTimer - delta);
          if (c.deathAnimTimer <= 0) {
            this.ragdoll.release(ragId);
            c.rig.group.visible = false;
            c.meshVisible = false;
          }
        } else if (c.deathAnimTimer > 0) {
          c.deathAnimTimer = Math.max(0, c.deathAnimTimer - delta);
          c.rig.group.rotation.z = THREE.MathUtils.lerp(
            c.rig.group.rotation.z,
            Math.PI * 0.48,
            Math.min(1, delta * 11)
          );
          c.rig.group.position.y = c.position.y - (1 - c.deathAnimTimer / 0.65) * 0.2;
          if (c.deathAnimTimer <= 0) {
            c.rig.group.visible = false;
            c.meshVisible = false;
          }
        }
        c.respawnTimer -= delta;
        if (c.respawnTimer <= 0 && zone.currentRadius > 80 && !isBossSpecies(c.species)) {
          if (this.ragdoll?.isActive(ragId)) this.ragdoll.release(ragId);
          const forestPoi = POIS.find((p) => p.id === 'forest') || { x: -620, z: 420, radius: 230 };
          const forestInZone =
            c.homeForest &&
            Math.hypot(forestPoi.x - zone.currentCenter.x, forestPoi.z - zone.currentCenter.y) <
              zone.currentRadius - 35;

          const rMin = forestInZone ? 16 : Math.min(45, zone.currentRadius * 0.2);
          const rMax = forestInZone ? forestPoi.radius - 15 : Math.max(rMin + 20, zone.currentRadius * 0.88);
          const cx = forestInZone ? forestPoi.x : zone.currentCenter.x;
          const cz = forestInZone ? forestPoi.z : zone.currentCenter.y;
          for (let att = 0; att < 12; att++) {
            const ang = Math.random() * Math.PI * 2;
            const dist = rMin + Math.random() * (rMax - rMin);
            const rx = THREE.MathUtils.clamp(cx + Math.cos(ang) * dist, -lim, lim);
            const rz = THREE.MathUtils.clamp(cz + Math.sin(ang) * dist, -lim, lim);
            const ry = groundHeightAt(rx, rz);
            if (ry > WATER_LEVEL + 0.45 && Math.hypot(rx - playerPos.x, rz - playerPos.z) > 72) {
              c.position.set(rx, ry, rz);
              c.hp = c.maxHp;
              c.alive = true;
              c.provokedByBotIds.clear();
              c.rig.group.rotation.set(0, c.yaw, 0, 'YXZ');
              break;
            }
          }
        }
        continue;
      }

      const dxP = playerPos.x - c.position.x;
      const dzP = playerPos.z - c.position.z;
      const distPlayerSq = dxP * dxP + dzP * dzP;

      // Culling de renderização (> 165m)
      const shouldShow = distPlayerSq <= visibleDistSq;
      if (c.meshVisible !== shouldShow) {
        c.meshVisible = shouldShow;
        setSubtreeVisible(c.rig.group, shouldShow);
      }

      // Criaturas longe do player só pensam a cada 4 frames para manter 60 FPS
      const isNear = distPlayerSq <= activeDistSq;
      if (!isNear && (i + this.frameTick) % 4 !== 0) {
        continue;
      }
      const stepDt = isNear ? delta : delta * 4;

      // Pet do jogador: IA própria (seguir, proteger ou ir até a marcação).
      if (c.id === this.petId) {
        this.updatePet(c, playerPos, playerAlive, params.onBotKilled, delta, stepDt);
        continue;
      }

      if (c.attackTimer > 0) c.attackTimer -= stepDt;
      if (c.specialTimer > 0) c.specialTimer -= stepDt;
      const prevX = c.position.x;
      const prevZ = c.position.z;
      const wasInsideBuilding =
        isBossSpecies(c.species) && this.world.isInsideBuilding(c.position.x, c.position.z, 0.2);

      // Mantém animais/monstros migrando para dentro da zona segura se o gás avançar
      const distZoneSq =
        (c.position.x - zone.currentCenter.x) ** 2 + (c.position.z - zone.currentCenter.y) ** 2;
      if (distZoneSq > (zone.currentRadius + 25) ** 2 && distPlayerSq > 110 * 110) {
        const ang = Math.random() * Math.PI * 2;
        const dist = zone.currentRadius * (0.35 + Math.random() * 0.5);
        const rx = THREE.MathUtils.clamp(zone.currentCenter.x + Math.cos(ang) * dist, -lim, lim);
        const rz = THREE.MathUtils.clamp(zone.currentCenter.y + Math.sin(ang) * dist, -lim, lim);
        const ry = groundHeightAt(rx, rz);
        if (ry > WATER_LEVEL + 0.4 && Math.hypot(rx - playerPos.x, rz - playerPos.z) > 75) {
          c.position.set(rx, ry, rz);
          continue;
        }
      }

      // Procura alvo mais próximo: Player humano OU qualquer Bot vivo no solo
      let targetX = 0;
      let targetY = 0;
      let targetZ = 0;
      let bestTargetDistSq = c.spec.aggroRange * c.spec.aggroRange;
      let targetKind: 'none' | 'player' | 'bot' | 'pet' = 'none';
      let targetBot: BotAgent | null = null;
      let targetPet: CreatureEntity | null = null;
      // Com Carne com Osso na mão o animal não ataca: se aproxima para ganhar o alimento.
      // Só animais a até 10 m são atraídos pela Carne com Osso na mão.
      const friendlyAnimal =
        !c.spec.isMonster && params.playerHoldingMeat === true && distPlayerSq <= 100;

      if (playerAlive && !playerVehicleAirborne && !friendlyAnimal) {
        // Boss não persegue quem está em telhado/casa: busca outro alvo ou patrulha.
        const bossCanReachPlayer =
          !isBossSpecies(c.species) ||
          (distPlayerSq <= c.spec.aggroRange * c.spec.aggroRange &&
            Math.abs(playerPos.y - c.position.y) <= 2.5 &&
            !this.isStoneShotBlocked(c, playerPos.x, playerPos.y, playerPos.z) &&
            !this.world.isInsideBuilding(playerPos.x, playerPos.z, 0));
        if (bossCanReachPlayer) {
          const dPlayer3dSq = distPlayerSq + (playerPos.y - c.position.y) * (playerPos.y - c.position.y);
          if (dPlayer3dSq < bestTargetDistSq) {
            bestTargetDistSq = dPlayer3dSq;
            targetX = playerPos.x;
            targetY = playerPos.y;
            targetZ = playerPos.z;
            targetKind = 'player';
          }
        }
      }

      // Checa bots próximos somente quando bots são locais (offline).
      // Animais NÃO priorizam bots e só atacam um bot se esse bot tiver atacado o animal primeiro.
      if (allowBotAttack && (c.spec.isMonster || c.provokedByBotIds.size > 0)) {
        const botSearchSq =
          isBossSpecies(c.species)
            ? Math.min(bestTargetDistSq, 200 * 200)
            : c.spec.isMonster
            ? Math.min(bestTargetDistSq, 36 * 36)
            : Math.max(bestTargetDistSq, 56 * 56);
        let bestBotDistSq = c.spec.isMonster ? bestTargetDistSq : botSearchSq;
        for (let bIdx = 0; bIdx < this.bots.bots.length; bIdx++) {
          const b = this.bots.bots[bIdx];
          if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE' || b.state === 'PARACHUTE') {
            continue;
          }
          if (!c.spec.isMonster && !c.provokedByBotIds.has(b.id)) {
            continue;
          }
          const bx = b.position.x - c.position.x;
          const bz = b.position.z - c.position.z;
          const bDistSq = bx * bx + bz * bz;
          // Boss não persegue alvo em telhado/casa. Para bots, usa só a checagem de altura
          // (raycast por bot a cada frame custava caro quando o boss estava perto de muitos bots).
          if (isBossSpecies(c.species)) {
            if (Math.abs(b.position.y - c.position.y) > 2.5) continue;
            if (this.world.isInsideBuilding(b.position.x, b.position.z, 0)) continue;
          }
          if (bDistSq < bestBotDistSq && (c.spec.isMonster || targetKind !== 'player' || bDistSq < bestTargetDistSq)) {
            bestBotDistSq = bDistSq;
            bestTargetDistSq = bDistSq;
            targetX = b.position.x;
            targetY = b.position.y;
            targetZ = b.position.z;
            targetKind = 'bot';
            targetBot = b;
          }
        }
      }

      // O pet do jogador também é um alvo válido para animais, monstros e bosses.
      if (!friendlyAnimal && c.id !== this.petId) {
        for (let pi = 0; pi < this.creatures.length; pi++) {
          const other = this.creatures[pi];
          if (!other.isPet || !other.alive || other === c) continue;
          const px = other.position.x - c.position.x;
          const pz = other.position.z - c.position.z;
          const pDistSq = px * px + pz * pz;
          if (pDistSq >= bestTargetDistSq) continue;
          if (isBossSpecies(c.species) && Math.abs(other.position.y - c.position.y) > 2.5) continue;
          if (isBossSpecies(c.species) && this.world.isInsideBuilding(other.position.x, other.position.z, 0)) continue;
          bestTargetDistSq = pDistSq;
          targetX = other.position.x;
          targetY = other.position.y;
          targetZ = other.position.z;
          targetKind = 'pet';
          targetPet = other;
        }
      }

      const targetDist = Math.sqrt(bestTargetDistSq);

      // Evasão moderada de veículos: animais tentam desviar de leve e monstros são mais pesados,
      // permitindo ao jogador atropelar com sucesso ao mirar o veículo ou acelerar!
      let evadingVehicle = false;
      if (vehicles && vehicles.vehicles.length > 0) {
        let evadeX = 0;
        let evadeZ = 0;
        let bestUrgency = 0;
        let panicFactor = 1.0;
        for (let vIdx = 0; vIdx < vehicles.vehicles.length; vIdx++) {
          const v = vehicles.vehicles[vIdx];
          if (v.destroyed) continue;
          const vSpeedMag = Math.hypot(v.speed, v.lateralSpeed);
          if (vSpeedMag < 5.5) continue;
          if (v.type === 'helicopter' && v.isAirborne && v.position.y - c.position.y > 4.5) continue;

          const relX = c.position.x - v.position.x;
          const relZ = c.position.z - v.position.z;
          const distSq = relX * relX + relZ * relZ;
          // Alcance de reação bem mais curto: só percebem o carro quando já está relativamente perto
          const detectRange = Math.min(15.5, 7.2 + vSpeedMag * 0.28);
          if (distSq > detectRange * detectRange) continue;

          // Vetor real de deslocamento do veículo (funciona inclusive em ré)
          const sinY = Math.sin(v.rotationY);
          const cosY = Math.cos(v.rotationY);
          const velX = sinY * v.speed + cosY * v.lateralSpeed;
          const velZ = cosY * v.speed - sinY * v.lateralSpeed;
          const velNorm = Math.hypot(velX, velZ) || 1;
          const dirVx = velX / velNorm;
          const dirVz = velZ / velNorm;

          const forwardProj = relX * dirVx + relZ * dirVz;
          if (forwardProj < -1.2) continue;

          // Corredor de perigo mais estreito para não desviarem longe demais da trajetória
          const rightVx = dirVz;
          const rightVz = -dirVx;
          const lateralOff = relX * rightVx + relZ * rightVz;
          const dangerCorridor = (v.type === 'armored_suv' ? 3.2 : 2.65) + c.spec.radius * 0.65;

          if (Math.abs(lateralOff) < dangerCorridor) {
            const distV = Math.sqrt(distSq);
            const urgency = (1 - distV / detectRange) + (1 - Math.abs(lateralOff) / dangerCorridor);
            if (urgency > bestUrgency) {
              bestUrgency = urgency;
              const sideSign =
                Math.abs(lateralOff) > 0.45 ? (lateralOff >= 0 ? 1 : -1) : i % 2 === 0 ? 1 : -1;
              // Desvio mais aberto/diagonal (menos instantâneo lateralmente)
              evadeX = rightVx * sideSign * 0.72 + dirVx * 0.69;
              evadeZ = rightVz * sideSign * 0.72 + dirVz * 0.69;
              const eLen = Math.hypot(evadeX, evadeZ) || 1;
              evadeX /= eLen;
              evadeZ /= eLen;
              // Quando o carro já está muito perto ou em alta velocidade, a criatura hesita/não consegue escapar
              panicFactor = distV < 5.6 || (vSpeedMag > 18 && distV < 9.5) ? 0.3 : 1.0;
              evadingVehicle = true;
            }
          }
        }

        if (evadingVehicle) {
          // Monstros são mais pesados/agressivos e desviam bem menos; animais tentam um desvio moderado
          const baseDodgeMult = c.spec.isMonster ? 0.36 : 0.52;
          const dodgeSpeed = c.spec.baseSpeed * baseDodgeMult * panicFactor;
          c.yaw = Math.atan2(evadeX, evadeZ);
          c.position.x += evadeX * dodgeSpeed * stepDt;
          c.position.z += evadeZ * dodgeSpeed * stepDt;
          c.currentSpeed = dodgeSpeed;
          if (distPlayerSq < 48 * 48 && Math.random() < stepDt * 0.85) {
            if (isBossSpecies(c.species)) {
              this.audio.playBossSound('voice', c.position, Math.sqrt(distPlayerSq));
            } else {
              this.audio.playCreatureSound('growl', c.position, Math.sqrt(distPlayerSq), c.spec.isMonster, c.species);
            }
          }
        }
      }

      if (!evadingVehicle && targetKind !== 'none') {
        const dirX = targetDist > 0.001 ? (targetX - c.position.x) / targetDist : 0;
        const dirZ = targetDist > 0.001 ? (targetZ - c.position.z) / targetDist : 1;
        c.yaw = Math.atan2(dirX, dirZ);

        // Habilidade especial do Stalker (arrancada) e Colosso (onda de choque tóxica)
        let moveSpeed = c.spec.baseSpeed;
        if (c.species === 'stalker' && c.specialTimer <= 0 && targetDist < 16 && targetDist > 3.5) {
          c.specialTimer = 4.2;
          moveSpeed = c.spec.lungeSpeed;
          if (distPlayerSq < 55 * 55) {
            this.audio.playCreatureSound('growl', c.position, Math.sqrt(distPlayerSq), true, c.species);
          }
        } else if (targetDist < 9.5) {
          moveSpeed = c.spec.lungeSpeed;
        }

        if (isBossSpecies(c.species) && c.specialTimer <= 0 && targetDist > 6 && targetDist < 45) {
          c.specialTimer = 3.2;
          const stoneDmg = c.homeForest ? 30 : 25;
          // Pedra não atravessa parede/telhado: jogador dentro de casa fica protegido.
          if (targetKind === 'player' && this.isStoneShotBlocked(c, targetX, targetY, targetZ)) {
            c.specialTimer = 0.8;
          } else {
            this.audio.playBossSound('attack', c.position, Math.sqrt(distPlayerSq));
            if (targetKind === 'player') {
              params.onPlayerAttacked(stoneDmg, c.position, bossStoneLabel(c.species), true, false);
            } else if (targetBot) {
              targetBot.reactionTimer = Math.max(targetBot.reactionTimer, 1.2);
              this.bots.damageBot(targetBot, stoneDmg, c.id, c.spec.name, false, 'Pedra', false, params.onBotKilled);
            } else if (targetPet) {
              this.damageCreature(targetPet, stoneDmg, c.id, c.spec.name, false, 'Pedra', false, params.onBotKilled);
            }
            this.particles.spawnImpact(this.tmpPos.set(targetX, targetY + 1, targetZ), true);
          }
        }

        if (c.species === 'colossus' && c.specialTimer <= 0 && targetDist < 7.2) {
          c.specialTimer = 4.6;
          this.particles.spawnSmokeCloud(c.position, 0xe11d48, 3.8);
          if (distPlayerSq < 55 * 55) {
            this.audio.playCreatureSound('attack', c.position, Math.sqrt(distPlayerSq), true, c.species);
          }
          if (playerAlive && !playerVehicleAirborne && Math.sqrt(distPlayerSq) < 8.5) {
            params.onPlayerAttacked(c.homeForest ? 16 : 18, c.position, c.spec.name, true, true);
          }
          if (allowBotAttack) {
            for (let bIdx = 0; bIdx < this.bots.bots.length; bIdx++) {
              const b = this.bots.bots[bIdx];
              if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE') continue;
              if (b.position.distanceToSquared(c.position) < 8.5 * 8.5) {
                b.reactionTimer = Math.max(b.reactionTimer, 1.1);
                this.bots.damageBot(b, c.homeForest ? 27 : 18, c.id, c.spec.name, false, 'Onda Tóxica', false, params.onBotKilled);
              }
            }
          }
          // Onda tóxica também fere o pet que estiver perto.
          for (let pi = 0; pi < this.creatures.length; pi++) {
            const o = this.creatures[pi];
            if (!o.isPet || !o.alive || o === c) continue;
            if (o.position.distanceToSquared(c.position) < 8.5 * 8.5) {
              this.damageCreature(o, c.homeForest ? 27 : 18, c.id, c.spec.name, false, 'Onda Tóxica', false, params.onBotKilled);
            }
          }
        }

        if (targetDist > c.spec.attackRange * 0.72) {
          c.position.x += dirX * moveSpeed * stepDt;
          c.position.z += dirZ * moveSpeed * stepDt;
          c.currentSpeed = moveSpeed;
          if (distPlayerSq < 42 * 42 && Math.random() < stepDt * 0.25) {
            if (isBossSpecies(c.species)) {
              this.audio.playBossSound('voice', c.position, Math.sqrt(distPlayerSq));
            } else {
              this.audio.playCreatureSound('growl', c.position, Math.sqrt(distPlayerSq), c.spec.isMonster, c.species);
            }
          }
        } else {
          c.currentSpeed = 0;
        }

        // Ataque corpo-a-corpo no Player ou Bot
        if (targetDist <= c.spec.attackRange && c.attackTimer <= 0 && Math.abs(targetY - c.position.y) < 3.2) {
          c.attackTimer = c.spec.attackCooldown;
          if (distPlayerSq < 52 * 52) {
            if (isBossSpecies(c.species)) {
              this.audio.playBossSound('attack', c.position, Math.sqrt(distPlayerSq));
            } else {
              this.audio.playCreatureSound('attack', c.position, Math.sqrt(distPlayerSq), c.spec.isMonster, c.species);
            }
          }
          if (targetKind === 'player') {
            params.onPlayerAttacked(
              isBossSpecies(c.species)
                ? c.spec.damage
                : c.homeForest
                  ? Math.round(c.spec.damage * 0.85)
                  : c.spec.damage,
              c.position,
              c.spec.name,
              c.spec.isMonster,
              c.species === 'bear' || c.species === 'colossus'
            );
          } else if (targetBot) {
            if (c.spec.isMonster) {
              targetBot.reactionTimer = Math.max(targetBot.reactionTimer, 1.25);
            }
            this.bots.damageBot(
              targetBot,
              c.homeForest ? Math.round(c.spec.damage * 1.5) : c.spec.damage,
              c.id,
              c.spec.name,
              false,
              c.spec.isMonster ? 'Ataque Sobrenatural' : 'Garras/Presas',
              false,
              params.onBotKilled
            );
          } else if (targetPet) {
            this.damageCreature(
              targetPet,
              c.homeForest ? Math.round(c.spec.damage * 1.5) : c.spec.damage,
              c.id,
              c.spec.name,
              false,
              c.spec.isMonster ? 'Ataque Sobrenatural' : 'Garras/Presas',
              false,
              params.onBotKilled
            );
          }
        }
      } else if (!evadingVehicle && friendlyAnimal) {
        // Animal atraído pela Carne com Osso: chega perto e espera, sem atacar.
        const distP = Math.sqrt(distPlayerSq);
        if (distP > 2.6 && distP > 0.01) {
          c.yaw = Math.atan2(dxP / distP, dzP / distP);
          const sp = Math.min(c.spec.baseSpeed * 0.72, Math.max(0, (distP - 2.4) * 2.2));
          c.position.x += (dxP / distP) * sp * stepDt;
          c.position.z += (dzP / distP) * sp * stepDt;
          c.currentSpeed = sp;
        } else {
          c.yaw = Math.atan2(dxP, dzP);
          c.currentSpeed = 0;
        }
      } else if (!evadingVehicle) {
        // Patrulha orgânica pelo terreno (criaturas da Floresta Sombria permanecem patrulhando a mata)
        c.wanderTimer -= stepDt;
        if (c.wanderTimer <= 0) {
          c.wanderTimer = 2.5 + Math.random() * 4.5;
          if (c.homeForest) {
            const dxF = -620 - c.position.x;
            const dzF = 420 - c.position.z;
            if (dxF * dxF + dzF * dzF > 215 * 215) {
              c.wanderAngle = Math.atan2(dxF, dzF) + (Math.random() - 0.5) * 0.7;
            } else {
              c.wanderAngle += (Math.random() - 0.5) * 2.2;
            }
          } else {
            c.wanderAngle += (Math.random() - 0.5) * 2.2;
          }
        }
        const patrolSpeed = c.spec.baseSpeed * 0.42;
        c.yaw = c.wanderAngle;
        c.position.x += Math.sin(c.wanderAngle) * patrolSpeed * stepDt;
        c.position.z += Math.cos(c.wanderAngle) * patrolSpeed * stepDt;
        c.currentSpeed = patrolSpeed;
      }

      c.position.x = THREE.MathUtils.clamp(c.position.x, -lim, lim);
      c.position.z = THREE.MathUtils.clamp(c.position.z, -lim, lim);

      // Evita água funda e resolve colisão com paredes somente próximo ao player
      const gy = groundHeightAt(c.position.x, c.position.z);
      if (gy < WATER_LEVEL - 0.1) {
        c.wanderAngle += Math.PI * 0.85;
        c.position.y = WATER_LEVEL - 0.05;
      } else {
        c.position.y = gy;
      }

      if (distPlayerSq <= collisionDistSq) {
        const stepUp = 0.55;
        this.world.resolveCircleCollisions(c.position, c.spec.radius, c.spec.bodyHeight, stepUp);
      }

      // Boss não entra em casas/prédios: se ia entrar, volta; se já estava dentro, é
      // empurrado para fora para não ficar preso nas paredes internas.
      if (isBossSpecies(c.species) && this.world.isInsideBuilding(c.position.x, c.position.z, 0.2)) {
        if (!wasInsideBuilding) {
          c.position.x = prevX;
          c.position.z = prevZ;
        } else {
          this.world.pushOutsideBuilding(c.position, 0.8);
        }
        const bgy = groundHeightAt(c.position.x, c.position.z);
        c.position.y = bgy < WATER_LEVEL - 0.1 ? WATER_LEVEL - 0.05 : bgy;
      }

      if (shouldShow) {
        c.rig.group.position.copy(c.position);
        c.rig.group.rotation.y = c.yaw;
        // LOD de animação: criaturas distantes (>90m) animam em ~30Hz sem diferença visível
        if (distPlayerSq <= 8100 || (this.frameTick + i) % 2 === 0) {
          this.animateCreatureRig(c, delta * (distPlayerSq <= 8100 ? 1 : 2));
        }
      }
    }
  }

  /** IA do pet: segue o dono, protege (alvos até 20 m) ou vai até a marcação e mata inimigos. */
  private updatePet(
    c: CreatureEntity,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    onBotKilled: (
      killerId: string,
      killerName: string,
      killerIsPlayer: boolean,
      victimName: string,
      weaponName: string,
      headshot: boolean
    ) => void,
    delta: number,
    stepDt: number
  ): void {
    const lim = MAP_HALF - 15;
    this.petAttackTimer -= delta;
    if (c.attackTimer > 0) c.attackTimer -= stepDt;
    const findEnemy = (cx: number, cz: number, radius: number): BotAgent | null => {
      let best: BotAgent | null = null;
      let bestSq = radius * radius;
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (b.state === 'DEAD' || b.state === 'DYING' || b.state === 'PLANE' || b.state === 'PARACHUTE') continue;
        // O pet nunca ataca aliados do jogador, mesmo com fogo amigo ligado.
        if (b.isTeammate) continue;
        const dx = b.position.x - cx;
        const dz = b.position.z - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq && Math.abs(b.position.y - c.position.y) < 4.5) {
          bestSq = dSq;
          best = b;
        }
      }
      return best;
    };
    // Animais, monstros e bosses selvagens também são alvos do pet.
    const findCreatureEnemy = (cx: number, cz: number, radius: number): CreatureEntity | null => {
      let best: CreatureEntity | null = null;
      let bestSq = radius * radius;
      for (let i = 0; i < this.creatures.length; i++) {
        const o = this.creatures[i];
        if (o === c || !o.alive || o.isPet) continue;
        const dx = o.position.x - cx;
        const dz = o.position.z - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq && Math.abs(o.position.y - c.position.y) < 5.5) {
          bestSq = dSq;
          best = o;
        }
      }
      return best;
    };
    const pickNearest = (
      bot: BotAgent | null,
      creature: CreatureEntity | null
    ): { bot: BotAgent | null; creature: CreatureEntity | null } => {
      if (!bot || !creature) return { bot, creature };
      const bd = Math.hypot(bot.position.x - c.position.x, bot.position.z - c.position.z);
      const cd = Math.hypot(creature.position.x - c.position.x, creature.position.z - c.position.z);
      return cd < bd ? { bot: null, creature } : { bot, creature: null };
    };

    let goalX = playerPos.x;
    let goalZ = playerPos.z;
    let stopDist = 3.6;
    let speed = c.spec.baseSpeed * 1.05;
    let targetBot: BotAgent | null = null;
    let targetCreature: CreatureEntity | null = null;

    if (this.petCommand) {
      const dc = Math.hypot(this.petCommand.x - c.position.x, this.petCommand.z - c.position.z);
      if (dc <= 2.4) {
        this.petCommand = null;
      } else {
        goalX = this.petCommand.x;
        goalZ = this.petCommand.z;
        stopDist = 0.5;
        speed = c.spec.baseSpeed * 1.3;
        const picked = pickNearest(
          findEnemy(c.position.x, c.position.z, 14),
          findCreatureEnemy(c.position.x, c.position.z, 14)
        );
        targetBot = picked.bot;
        targetCreature = picked.creature;
      }
    }
    if (!this.petCommand) {
      // Sem marcação: segue e protege o dono contra inimigos até 20 m dele.
      const near = findEnemy(playerPos.x, playerPos.z, 20);
      const nearSafe = near && Math.hypot(near.position.x - playerPos.x, near.position.z - playerPos.z) <= 24 ? near : null;
      const picked = pickNearest(nearSafe, findCreatureEnemy(playerPos.x, playerPos.z, 20));
      targetBot = picked.bot;
      targetCreature = picked.creature;
      if (targetBot || targetCreature) speed = c.spec.baseSpeed * 1.2;
    }
    if (targetBot) {
      goalX = targetBot.position.x;
      goalZ = targetBot.position.z;
      stopDist = Math.max(0.8, c.spec.attackRange + 0.25);
    } else if (targetCreature) {
      goalX = targetCreature.position.x;
      goalZ = targetCreature.position.z;
      stopDist = Math.max(0.8, c.spec.attackRange + 0.25);
    }

    const gdx = goalX - c.position.x;
    const gdz = goalZ - c.position.z;
    const gDist = Math.hypot(gdx, gdz);
    if (gDist > 0.05) c.yaw = Math.atan2(gdx, gdz);
    if (gDist > stopDist + 0.05 && gDist > 0.001) {
      const move = Math.min(gDist - stopDist, speed * stepDt);
      c.position.x += (gdx / gDist) * move;
      c.position.z += (gdz / gDist) * move;
      c.currentSpeed = speed;
      if (!targetBot && Math.hypot(c.position.x - playerPos.x, c.position.z - playerPos.z) > 75) {
        // Não fica perdido longe demais: volta a seguir o dono se abandonado.
        if (this.petCommand && Math.hypot(this.petCommand.x - playerPos.x, this.petCommand.z - playerPos.z) > 120) {
          this.petCommand = null;
        }
      }
    } else {
      c.currentSpeed = 0;
    }

    // Ataque do pet: a kill é creditada ao jogador (killerIsPlayer = true).
    if (targetBot && this.petAttackTimer <= 0) {
      const bdx = targetBot.position.x - c.position.x;
      const bdz = targetBot.position.z - c.position.z;
      const d = Math.hypot(bdx, bdz);
      if (d <= c.spec.attackRange + 0.6 && Math.abs(targetBot.position.y - c.position.y) < 4.0) {
        this.petAttackTimer = 0.7;
        c.attackTimer = c.spec.attackCooldown;
        const dmg = 45 + c.spec.maxHp * 0.35;
        const res = this.bots.damageBot(
          targetBot,
          dmg,
          'player',
          'Você',
          true,
          `${c.spec.name} (Pet)`,
          false,
          onBotKilled,
          {
            dirX: d > 0.01 ? bdx / d : 0,
            dirZ: d > 0.01 ? bdz / d : 1,
            power: 1.0,
            kind: 'melee',
          }
        );
        if (res.killed) this.petCommand = null;
        const dpSq = (c.position.x - playerPos.x) ** 2 + (c.position.z - playerPos.z) ** 2;
        if (dpSq < 55 * 55) {
          this.audio.playCreatureSound('attack', c.position, Math.sqrt(dpSq), false, c.species);
        }
      }
    }
    if (!targetBot && targetCreature && this.petAttackTimer <= 0) {
      const cdx = targetCreature.position.x - c.position.x;
      const cdz = targetCreature.position.z - c.position.z;
      const d = Math.hypot(cdx, cdz);
      if (d <= c.spec.attackRange + 0.6 && Math.abs(targetCreature.position.y - c.position.y) < 5.0) {
        this.petAttackTimer = 0.7;
        c.attackTimer = c.spec.attackCooldown;
        const dmg = 45 + c.spec.maxHp * 0.35;
        this.damageCreature(
          targetCreature,
          dmg,
          'player',
          'Você',
          true,
          `${c.spec.name} (Pet)`,
          false,
          onBotKilled
        );
        if (!targetCreature.alive) this.petCommand = null;
        const dpSq = (c.position.x - playerPos.x) ** 2 + (c.position.z - playerPos.z) ** 2;
        if (dpSq < 55 * 55) {
          this.audio.playCreatureSound('attack', c.position, Math.sqrt(dpSq), false, c.species);
        }
      }
    }

    c.position.x = THREE.MathUtils.clamp(c.position.x, -lim, lim);
    c.position.z = THREE.MathUtils.clamp(c.position.z, -lim, lim);
    const gy = groundHeightAt(c.position.x, c.position.z);
    if (gy < WATER_LEVEL - 0.1) {
      c.position.y = WATER_LEVEL - 0.05;
    } else {
      c.position.y = gy;
    }
    this.world.resolveCircleCollisions(c.position, c.spec.radius, c.spec.bodyHeight, 0.55);
    if (c.meshVisible) {
      c.rig.group.position.copy(c.position);
      c.rig.group.rotation.y = c.yaw;
      this.animateCreatureRig(c, delta);
    }
  }

  private animateCreatureRig(c: CreatureEntity, delta: number): void {
    const speedTarget = THREE.MathUtils.clamp(c.currentSpeed / Math.max(1, c.spec.baseSpeed), 0, 1.3);
    // Aceleração/desaceleração suave: a passada cresce e diminui sem saltos
    c.animSpeed = THREE.MathUtils.damp(c.animSpeed ?? speedTarget, speedTarget, 7, delta);
    const speedRatio = c.animSpeed;
    c.animPhase += delta * (4 + speedRatio * 13);

    const swing = Math.sin(c.animPhase) * 0.72 * Math.min(1, speedRatio + 0.15);
    const gallop = Math.cos(c.animPhase) * 0.08 * speedRatio;
    const attackTarget = c.attackTimer > c.spec.attackCooldown - 0.2 ? 0.42 : 0;
    c.animAttack = THREE.MathUtils.damp(c.animAttack ?? 0, attackTarget, 18, delta);
    const attackJolt = c.animAttack;

    if (c.spec.isMonster) {
      // Bípede monstruoso: braços estendidos/golpeando e pernas sincronizadas
      c.rig.flLeg.rotation.x = -0.55 - attackJolt + swing * 0.45;
      c.rig.frLeg.rotation.x = -0.55 - attackJolt - swing * 0.45;
      c.rig.blLeg.rotation.x = swing * 0.85;
      c.rig.brLeg.rotation.x = -swing * 0.85;
      c.rig.body.rotation.x = 0.14 + attackJolt * 0.4 + Math.sin(c.animPhase * 0.5) * 0.05;
      c.rig.head.rotation.y = Math.sin(c.animPhase * 0.4) * 0.14;
      if (c.rig.extra && c.species === 'colossus') {
        const pulse = 1 + Math.sin(c.animPhase * 0.6) * 0.18;
        c.rig.extra.scale.setScalar(pulse);
      }
    } else {
      // Quadrúpedes: galope rápido sincronizado (patas dianteiras vs traseiras)
      c.rig.flLeg.rotation.x = swing;
      c.rig.frLeg.rotation.x = swing * 0.88 + 0.12;
      c.rig.blLeg.rotation.x = -swing;
      c.rig.brLeg.rotation.x = -swing * 0.88 - 0.12;
      c.rig.body.rotation.x = gallop - attackJolt * 0.32;
      c.rig.head.rotation.x = -gallop * 0.6 + attackJolt * 0.45;
      if (c.rig.extra) {
        c.rig.extra.rotation.y = Math.sin(c.animPhase * 0.9) * 0.35;
      }
    }
  }
}
