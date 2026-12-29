import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RARITY_COLORS, resolveOpticKind, WEAPONS } from '../constants';
import {
  AmmoType,
  AttachmentType,
  ConsumableType,
  GrenadeType,
  Rarity,
  VehicleType,
} from '../types';
import { createProceduralPBRMaps, groundHeightAt } from './Terrain';
import { applyTextureQuality } from '../assets/TextureQuality';

export interface OperatorRig {
  group: THREE.Group;
  head: THREE.Mesh;
  torso: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftForearm: THREE.Group;
  rightForearm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftShin: THREE.Group;
  rightShin: THREE.Group;
  parachute: THREE.Group;
  weaponMount: THREE.Group;
}

/**
 * NOCAUTEADO (pose + animações procedurais com AnimationMixer).
 * A mecânica (vida, sangramento, reviver, rede) continua intacta nos sistemas existentes:
 * aqui só cuidamos da pose de quatro (joelhos + mãos/antebraços), das animações
 * (queda, parado, rastejar, levantar) e do ajuste de mãos/joelhos ao terreno.
 */
export type DownedGroundSampler = (x: number, z: number, fromY: number) => number;

const DOWNED_FALL_DURATION = 0.6;
const DOWNED_GETUP_DURATION = 1.0;
const DOWNED_IDLE_DURATION = 2.6;
const DOWNED_CRAWL_DURATION = 1.9;

interface DownedBoneRot {
  rx: number;
  ry: number;
  rz: number;
}

interface DownedSnapshot {
  torsoY: number;
  leftLegY: number;
  rightLegY: number;
  torso: DownedBoneRot;
  head: DownedBoneRot;
  leftArm: DownedBoneRot;
  rightArm: DownedBoneRot;
  leftForearm: DownedBoneRot;
  rightForearm: DownedBoneRot;
  leftLeg: DownedBoneRot;
  rightLeg: DownedBoneRot;
  leftShin: DownedBoneRot;
  rightShin: DownedBoneRot;
}

const DOWNED_BONE_NAMES = [
  'torso',
  'head',
  'leftArm',
  'rightArm',
  'leftForearm',
  'rightForearm',
  'leftLeg',
  'rightLeg',
  'leftShin',
  'rightShin',
] as const;

const drot = (rx: number, ry = 0, rz = 0): DownedBoneRot => ({ rx, ry, rz });

/** Pose base caída: de quatro, tronco quase paralelo ao chão, joelhos ~90° e botas para trás. */
function downedBaseSnapshot(): DownedSnapshot {
  return {
    torsoY: 0.42,
    leftLegY: 0.42,
    rightLegY: 0.42,
    torso: drot(1.48, 0, 0),
    head: drot(0.16, 0, 0),
    leftArm: drot(-0.93, 0.06, 0.16),
    rightArm: drot(-0.9, -0.06, -0.16),
    leftForearm: drot(-0.88, 0, 0),
    rightForearm: drot(-0.9, 0, 0),
    leftLeg: drot(-0.28, 0, 0.1),
    rightLeg: drot(-0.2, 0, -0.1),
    leftShin: drot(1.8, 0, 0),
    rightShin: drot(1.72, 0, 0),
  };
}

function standingSnapshot(): DownedSnapshot {
  return {
    torsoY: 0.78,
    leftLegY: 0.78,
    rightLegY: 0.78,
    torso: drot(0),
    head: drot(0),
    leftArm: drot(0),
    rightArm: drot(0),
    leftForearm: drot(0),
    rightForearm: drot(0),
    leftLeg: drot(0),
    rightLeg: drot(0),
    leftShin: drot(0),
    rightShin: drot(0),
  };
}

function buildClipFromKeys(
  name: string,
  keys: Array<{ t: number; pose: DownedSnapshot }>
): THREE.AnimationClip {
  const times = keys.map((k) => k.t);
  const torsoPos: number[] = [];
  const leftLegPos: number[] = [];
  const rightLegPos: number[] = [];
  const quats: Record<string, number[]> = {};
  for (const b of DOWNED_BONE_NAMES) quats[b] = [];
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  for (const k of keys) {
    torsoPos.push(0, k.pose.torsoY, 0);
    leftLegPos.push(0.135, k.pose.leftLegY, 0);
    rightLegPos.push(-0.135, k.pose.rightLegY, 0);
    for (const b of DOWNED_BONE_NAMES) {
      const rot = k.pose[b];
      e.set(rot.rx, rot.ry, rot.rz, 'XYZ');
      q.setFromEuler(e);
      quats[b].push(q.x, q.y, q.z, q.w);
    }
  }
  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack('torso.position', times, torsoPos),
    new THREE.VectorKeyframeTrack('leftLeg.position', times, leftLegPos),
    new THREE.VectorKeyframeTrack('rightLeg.position', times, rightLegPos),
  ];
  for (const b of DOWNED_BONE_NAMES) {
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, times, quats[b]));
  }
  return new THREE.AnimationClip(name, keys[keys.length - 1].t, tracks);
}

function buildSampledClip(
  name: string,
  duration: number,
  steps: number,
  poseAt: (u: number) => DownedSnapshot
): THREE.AnimationClip {
  const keys: Array<{ t: number; pose: DownedSnapshot }> = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    keys.push({ t: u * duration, pose: poseAt(u) });
  }
  return buildClipFromKeys(name, keys);
}

function downedIdlePose(u: number): DownedSnapshot {
  const s = downedBaseSnapshot();
  const w = Math.PI * 2 * u;
  const breathe = Math.sin(w);
  const tremorA = Math.sin(w * 7);
  const tremorB = Math.sin(w * 9 + 1.1);
  // Respiração pesada + leve tremor nos braços (loop perfeito).
  s.torsoY += 0.012 * breathe;
  s.leftLegY = s.torsoY;
  s.rightLegY = s.torsoY;
  s.torso.rx += 0.02 * breathe + 0.006 * Math.sin(w * 2);
  s.torso.rz = 0.012 * Math.sin(w + 0.4);
  s.head.rx += 0.022 * breathe;
  s.head.rz = 0.02 * tremorA;
  s.leftArm.rx += 0.01 * breathe + 0.012 * tremorA;
  s.leftArm.rz += 0.006 * tremorB;
  s.rightArm.rx += 0.01 * breathe + 0.012 * tremorB;
  s.rightArm.rz -= 0.006 * tremorA;
  s.leftForearm.rx += 0.01 * tremorA - 0.008 * breathe;
  s.rightForearm.rx += 0.01 * tremorB - 0.008 * breathe;
  s.leftLeg.rx += 0.006 * breathe;
  s.rightLeg.rx += 0.006 * breathe;
  s.leftShin.rx += 0.01 * breathe;
  s.rightShin.rx += 0.01 * breathe;
  return s;
}

function downedCrawlPose(u: number): DownedSnapshot {
  const s = downedBaseSnapshot();
  const w = Math.PI * 2 * u;
  const sn = Math.sin(w);
  const cs = Math.cos(w);
  // Rastejo baixo estilo PUBG: barriga perto do chão, um braço estica à frente e puxa o
  // corpo enquanto o joelho do lado oposto arrasta; depois alterna os lados.
  const rReach = 0.5 + 0.5 * cs;
  const lReach = 1 - rReach;
  const lKnee = Math.max(0, sn);
  const rKnee = Math.max(0, -sn);
  s.torsoY = 0.34 + 0.012 * Math.cos(w * 2);
  s.leftLegY = s.torsoY;
  s.rightLegY = s.torsoY;
  s.torso = drot(1.54 + 0.015 * Math.abs(sn), 0.05 * sn, 0.09 * cs);
  s.head = drot(0.06 + 0.03 * Math.abs(cs), 0, -0.05 * sn);
  s.leftArm = drot(-1.15 - 0.75 * lReach, 0.1, 0.2 - 0.06 * lReach);
  s.leftForearm = drot(-1.25 + 0.9 * lReach, 0, 0);
  s.rightArm = drot(-1.15 - 0.75 * rReach, -0.1, -0.2 + 0.06 * rReach);
  s.rightForearm = drot(-1.25 + 0.9 * rReach, 0, 0);
  const legL = 0.1 + 0.24 * lKnee;
  const legR = 0.14 + 0.24 * rKnee;
  s.leftLeg = drot(legL, 0, 0.13 + 0.03 * sn);
  s.rightLeg = drot(legR, 0, -0.13 - 0.03 * sn);
  s.leftShin = drot(1.5 - legL, 0, 0);
  s.rightShin = drot(1.54 - legR, 0, 0);
  return s;
}

let sharedDownedClips: {
  fall: THREE.AnimationClip;
  idle: THREE.AnimationClip;
  crawl: THREE.AnimationClip;
  getUp: THREE.AnimationClip;
} | null = null;

function getDownedClips() {
  if (sharedDownedClips) return sharedDownedClips;
  const base = downedBaseSnapshot();

  const crouch = downedBaseSnapshot();
  crouch.torsoY = 0.6;
  crouch.leftLegY = 0.6;
  crouch.rightLegY = 0.6;
  crouch.torso = drot(0.62, 0, 0);
  crouch.head = drot(0.12, 0, 0);
  crouch.leftArm = drot(-1.1, 0.05, 0.14);
  crouch.rightArm = drot(-1.08, -0.05, -0.14);
  crouch.leftForearm = drot(-0.55, 0, 0);
  crouch.rightForearm = drot(-0.6, 0, 0);
  crouch.leftLeg = drot(-0.95, 0, 0.07);
  crouch.rightLeg = drot(-0.9, 0, -0.07);
  crouch.leftShin = drot(1.65, 0, 0);
  crouch.rightShin = drot(1.7, 0, 0);

  const catchPose = downedBaseSnapshot();
  catchPose.torsoY = 0.5;
  catchPose.leftLegY = 0.5;
  catchPose.rightLegY = 0.5;
  catchPose.torso = drot(1.08, 0, 0.03);
  catchPose.head = drot(0.22, 0, 0);
  catchPose.leftArm = drot(-1.46, 0.06, 0.18);
  catchPose.rightArm = drot(-1.42, -0.06, -0.18);
  catchPose.leftForearm = drot(-0.58, 0, 0);
  catchPose.rightForearm = drot(-0.62, 0, 0);
  catchPose.leftLeg = drot(-0.52, 0, 0.1);
  catchPose.rightLeg = drot(-0.46, 0, -0.1);
  catchPose.leftShin = drot(1.72, 0, 0);
  catchPose.rightShin = drot(1.72, 0, 0);

  const impact = downedBaseSnapshot();
  impact.torsoY = 0.4;
  impact.leftLegY = 0.4;
  impact.rightLegY = 0.4;
  impact.torso = drot(1.44, 0, 0.02);
  impact.head = drot(0.28, 0, 0);
  impact.leftArm = drot(-0.9, 0.06, 0.18);
  impact.rightArm = drot(-0.87, -0.06, -0.18);
  impact.leftForearm = drot(-1.0, 0, 0);
  impact.rightForearm = drot(-1.02, 0, 0);
  impact.leftLeg = drot(-0.34, 0, 0.11);
  impact.rightLeg = drot(-0.27, 0, -0.11);
  impact.leftShin = drot(1.86, 0, 0);
  impact.rightShin = drot(1.78, 0, 0);

  const fall = buildClipFromKeys('DownedFall', [
    { t: 0, pose: standingSnapshot() },
    { t: 0.15, pose: crouch },
    { t: 0.32, pose: catchPose },
    { t: 0.47, pose: impact },
    { t: DOWNED_FALL_DURATION, pose: base },
  ]);

  const idle = buildSampledClip('DownedIdle', DOWNED_IDLE_DURATION, 52, downedIdlePose);
  const crawl = buildSampledClip('DownedCrawl', DOWNED_CRAWL_DURATION, 38, downedCrawlPose);

  const getUpPush = downedBaseSnapshot();
  getUpPush.torsoY = 0.48;
  getUpPush.leftLegY = 0.48;
  getUpPush.rightLegY = 0.48;
  getUpPush.torso = drot(1.1, 0, 0);
  getUpPush.head = drot(0.1, 0, 0);
  getUpPush.leftArm = drot(-1.28, 0.05, 0.14);
  getUpPush.rightArm = drot(-1.25, -0.05, -0.14);
  getUpPush.leftForearm = drot(-0.62, 0, 0);
  getUpPush.rightForearm = drot(-0.68, 0, 0);
  getUpPush.leftLeg = drot(-0.62, 0, 0.11);
  getUpPush.rightLeg = drot(-0.55, 0, -0.11);
  getUpPush.leftShin = drot(1.9, 0, 0);
  getUpPush.rightShin = drot(1.88, 0, 0);

  const getUpRise = downedBaseSnapshot();
  getUpRise.torsoY = 0.6;
  getUpRise.leftLegY = 0.6;
  getUpRise.rightLegY = 0.6;
  getUpRise.torso = drot(0.55, 0, 0);
  getUpRise.head = drot(0.04, 0, 0);
  getUpRise.leftArm = drot(-0.55, 0.02, 0.08);
  getUpRise.rightArm = drot(-0.55, -0.02, -0.08);
  getUpRise.leftForearm = drot(-0.6, 0, 0);
  getUpRise.rightForearm = drot(-0.72, 0, 0);
  getUpRise.leftLeg = drot(-0.95, 0, 0.07);
  getUpRise.rightLeg = drot(-0.88, 0, -0.07);
  getUpRise.leftShin = drot(1.55, 0, 0);
  getUpRise.rightShin = drot(1.55, 0, 0);

  const getUpNear = downedBaseSnapshot();
  getUpNear.torsoY = 0.72;
  getUpNear.leftLegY = 0.72;
  getUpNear.rightLegY = 0.72;
  getUpNear.torso = drot(0.18, 0, 0);
  getUpNear.head = drot(0.02, 0, 0);
  getUpNear.leftArm = drot(-0.34, 0.02, 0.05);
  getUpNear.rightArm = drot(-0.34, -0.02, -0.05);
  getUpNear.leftForearm = drot(-0.62, 0, 0);
  getUpNear.rightForearm = drot(-0.78, 0, 0);
  getUpNear.leftLeg = drot(-0.35, 0, 0.04);
  getUpNear.rightLeg = drot(-0.3, 0, -0.04);
  getUpNear.leftShin = drot(0.65, 0, 0);
  getUpNear.rightShin = drot(0.6, 0, 0);

  const getUp = buildClipFromKeys('DownedGetUp', [
    { t: 0, pose: base },
    { t: 0.22, pose: getUpPush },
    { t: 0.48, pose: getUpRise },
    { t: 0.75, pose: getUpNear },
    { t: DOWNED_GETUP_DURATION, pose: standingSnapshot() },
  ]);

  sharedDownedClips = { fall, idle, crawl, getUp };
  return sharedDownedClips;
}

type DownedClipName = 'fall' | 'idle' | 'crawl' | 'getUp';

interface DownedRigAnimator {
  mixer: THREE.AnimationMixer;
  actions: Record<DownedClipName, THREE.AnimationAction>;
  phase: 'downed' | 'getup';
  current: DownedClipName | null;
  fallRemaining: number;
  getUpRemaining: number;
  savedWeaponVisible: boolean;
}

const downedAnimators = new WeakMap<OperatorRig, DownedRigAnimator>();

function getDownedAnimator(rig: OperatorRig): DownedRigAnimator {
  let st = downedAnimators.get(rig);
  if (st) return st;
  const clips = getDownedClips();
  const mixer = new THREE.AnimationMixer(rig.group);
  const fall = mixer.clipAction(clips.fall);
  fall.setLoop(THREE.LoopOnce, 1);
  fall.clampWhenFinished = true;
  const idle = mixer.clipAction(clips.idle);
  idle.setLoop(THREE.LoopRepeat, Infinity);
  const crawl = mixer.clipAction(clips.crawl);
  crawl.setLoop(THREE.LoopRepeat, Infinity);
  const getUp = mixer.clipAction(clips.getUp);
  getUp.setLoop(THREE.LoopOnce, 1);
  getUp.clampWhenFinished = true;
  st = {
    mixer,
    actions: { fall, idle, crawl, getUp },
    // Começa em 'getup' para o primeiro applyDownedOperatorPose disparar a
    // animação de queda (antes o estado inicial 'downed' pulava a transição).
    phase: 'getup',
    current: null,
    fallRemaining: 0,
    getUpRemaining: 0,
    savedWeaponVisible: true,
  };
  downedAnimators.set(rig, st);
  return st;
}

function startDownedAction(st: DownedRigAnimator, name: DownedClipName, fade: number): void {
  if (st.current === name) return;
  const next = st.actions[name];
  const prev = st.current ? st.actions[st.current] : null;
  next.reset();
  next.enabled = true;
  next.setEffectiveTimeScale(1);
  next.setEffectiveWeight(1);
  next.play();
  if (prev && prev !== next && fade > 0) {
    next.crossFadeFrom(prev, fade, false);
  } else if (fade > 0) {
    next.fadeIn(fade);
  }
  st.current = name;
}

// Pontos de contato das mãos, joelhos e botas (espaço local do osso) para o ajuste ao terreno.
type DownedContactBone =
  | 'leftForearm'
  | 'rightForearm'
  | 'leftShin'
  | 'rightShin'
  | 'torso'
  | 'head';
const DOWNED_CONTACTS: ReadonlyArray<{ bone: DownedContactBone; local: THREE.Vector3 }> = [
  { bone: 'leftForearm', local: new THREE.Vector3(0, -0.295, 0.15) },
  { bone: 'rightForearm', local: new THREE.Vector3(0, -0.285, 0.16) },
  { bone: 'leftShin', local: new THREE.Vector3(0, -0.06, 0.05) },
  { bone: 'rightShin', local: new THREE.Vector3(0, -0.06, 0.05) },
  { bone: 'leftShin', local: new THREE.Vector3(0, -0.425, 0.035) },
  { bone: 'rightShin', local: new THREE.Vector3(0, -0.425, 0.035) },
  // Peito, pelve e cabeça também são checados: antes só mãos/joelhos/botas
  // eram considerados e o tronco podia afundar no piso durante o rastejo.
  { bone: 'torso', local: new THREE.Vector3(0, 0.36, 0) },
  { bone: 'torso', local: new THREE.Vector3(0, 0.04, 0) },
  { bone: 'head', local: new THREE.Vector3(0, 0, 0) },
];
const CONTACT_COUNT = DOWNED_CONTACTS.length;
const _dcX = new Float64Array(CONTACT_COUNT);
const _dcY = new Float64Array(CONTACT_COUNT);
const _dcZ = new Float64Array(CONTACT_COUNT);
const _dcGround = new Float64Array(CONTACT_COUNT);
const _dcVec = new THREE.Vector3();

const defaultDownedGroundSampler: DownedGroundSampler = (x, z) => groundHeightAt(x, z);

/** Amostra o piso (raycast para baixo) sob mãos, joelhos e botas; devolve a menor folga. */
function sampleDownedContacts(rig: OperatorRig, sampler: DownedGroundSampler): number {
  for (let i = 0; i < DOWNED_CONTACTS.length; i++) {
    const def = DOWNED_CONTACTS[i];
    _dcVec.copy(def.local);
    (rig[def.bone] as THREE.Object3D).localToWorld(_dcVec);
    _dcX[i] = _dcVec.x;
    _dcY[i] = _dcVec.y;
    _dcZ[i] = _dcVec.z;
    _dcGround[i] = sampler(_dcVec.x, _dcVec.z, _dcVec.y + 0.8);
  }
  let min = Infinity;
  for (let i = 0; i < CONTACT_COUNT; i++) {
    const clearance = _dcY[i] - _dcGround[i];
    if (clearance < min) min = clearance;
  }
  return min;
}

/** Ajusta a pose caída ao relevo com raycast: inclina o corpo e garante que mãos/joelhos não atravessem o chão. */
function fitDownedOperatorToGround(rig: OperatorRig, sampler: DownedGroundSampler): void {
  rig.group.updateMatrixWorld(true);
  sampleDownedContacts(rig, sampler);

  const frontX = (_dcX[0] + _dcX[1]) * 0.5;
  const frontZ = (_dcZ[0] + _dcZ[1]) * 0.5;
  const backX = (_dcX[2] + _dcX[3]) * 0.5;
  const backZ = (_dcZ[2] + _dcZ[3]) * 0.5;
  const frontFrom = Math.max(_dcY[0], _dcY[1]) + 0.9;
  const backFrom = Math.max(_dcY[2], _dcY[3]) + 0.9;
  const frontH = sampler(frontX, frontZ, frontFrom);
  const backH = sampler(backX, backZ, backFrom);
  const pitchDist = Math.max(0.3, Math.hypot(frontX - backX, frontZ - backZ));

  const leftX = (_dcX[0] + _dcX[2] + _dcX[4]) / 3;
  const leftZ = (_dcZ[0] + _dcZ[2] + _dcZ[4]) / 3;
  const rightX = (_dcX[1] + _dcX[3] + _dcX[5]) / 3;
  const rightZ = (_dcZ[1] + _dcZ[3] + _dcZ[5]) / 3;
  const leftFrom = Math.max(_dcY[0], _dcY[2], _dcY[4]) + 0.9;
  const rightFrom = Math.max(_dcY[1], _dcY[3], _dcY[5]) + 0.9;
  const leftH = sampler(leftX, leftZ, leftFrom);
  const rightH = sampler(rightX, rightZ, rightFrom);
  const rollDist = Math.max(0.3, Math.hypot(leftX - rightX, leftZ - rightZ));

  // Inclinação curta: inclinar muito o corpo deitado em torno da raiz empurrava
  // tronco/cabeça para dentro do piso.
  const pitch = THREE.MathUtils.clamp(-Math.atan2(frontH - backH, pitchDist) * 0.45, -0.16, 0.16);
  const roll = THREE.MathUtils.clamp(Math.atan2(leftH - rightH, rollDist) * 0.45, -0.16, 0.16);
  rig.group.rotation.x = pitch;
  rig.group.rotation.z = roll;
  rig.group.updateMatrixWorld(true);

  sampleDownedContacts(rig, sampler);
  // Mão ou joelho flutuando sobre terreno mais baixo: estica um pouco o membro para baixo.
  let adjusted = false;
  const lhC = _dcY[0] - _dcGround[0];
  if (lhC > 0.045) {
    rig.leftForearm.rotation.x += Math.min(0.16, (lhC - 0.035) * 1.0);
    adjusted = true;
  }
  const rhC = _dcY[1] - _dcGround[1];
  if (rhC > 0.045) {
    rig.rightForearm.rotation.x += Math.min(0.16, (rhC - 0.035) * 1.0);
    adjusted = true;
  }
  const lkC = _dcY[2] - _dcGround[2];
  if (lkC > 0.045) {
    rig.leftLeg.rotation.x += Math.min(0.12, (lkC - 0.035) * 0.9);
    adjusted = true;
  }
  const rkC = _dcY[3] - _dcGround[3];
  if (rkC > 0.045) {
    rig.rightLeg.rotation.x += Math.min(0.12, (rkC - 0.035) * 0.9);
    adjusted = true;
  }
  let minAfter: number;
  if (adjusted) {
    rig.group.updateMatrixWorld(true);
    minAfter = sampleDownedContacts(rig, sampler);
  } else {
    minAfter = Infinity;
    for (let i = 0; i < CONTACT_COUNT; i++) {
      const c = _dcY[i] - _dcGround[i];
      if (c < minAfter) minAfter = c;
    }
  }
  if (minAfter < 0.018) {
    rig.group.position.y += 0.018 - minAfter;
  }
}

/** Só garante que as mãos/joelhos não afundem no chão durante o levantar. */
function liftDownedAboveGround(rig: OperatorRig, sampler: DownedGroundSampler): void {
  rig.group.updateMatrixWorld(true);
  const min = sampleDownedContacts(rig, sampler);
  if (min < 0.018) rig.group.position.y += 0.018 - min;
}

/**
 * Aplica a pose caída e avança a animação de nocaute (queda → parado/rastejar).
 * `moving` liga o rastejar; `groundSampler` faz o raycast do terreno sob mãos e joelhos.
 */
export function applyDownedOperatorPose(
  rig: OperatorRig,
  dt: number,
  _rate = 14,
  opts?: { moving?: boolean; groundSampler?: DownedGroundSampler }
): void {
  const st = getDownedAnimator(rig);
  const safeDt = THREE.MathUtils.clamp(dt, 0, 0.1);
  if (st.phase !== 'downed') {
    // Entrou no nocaute (ou foi derrubado de novo durante o levantar).
    if (st.phase !== 'getup' || st.current === null) {
      st.savedWeaponVisible = rig.weaponMount.visible;
    }
    st.phase = 'downed';
    st.fallRemaining = DOWNED_FALL_DURATION;
    st.getUpRemaining = 0;
    startDownedAction(st, 'fall', 0.12);
  }
  // Sem arma nas mãos enquanto estiver caído.
  rig.weaponMount.visible = false;
  st.mixer.update(safeDt);
  if (st.fallRemaining > 0) {
    st.fallRemaining -= safeDt;
    if (st.fallRemaining <= 0) {
      startDownedAction(st, opts?.moving ? 'crawl' : 'idle', 0.32);
    }
  } else {
    const want: DownedClipName = opts?.moving ? 'crawl' : 'idle';
    if (st.current !== want) startDownedAction(st, want, 0.34);
  }
  if (st.fallRemaining <= 0) {
    fitDownedOperatorToGround(rig, opts?.groundSampler ?? defaultDownedGroundSampler);
  }
}

/**
 * Chamado quando o operador deixa de estar caído (levantou/reanimou): toca a animação de
 * levantar (1 s) com crossFade. Retorna true enquanto ainda controla a pose.
 */
export function updateDownedOperatorGetUp(
  rig: OperatorRig,
  dt: number,
  groundSampler?: DownedGroundSampler
): boolean {
  const st = downedAnimators.get(rig);
  if (!st) return false;
  const safeDt = THREE.MathUtils.clamp(dt, 0, 0.1);
  if (st.phase === 'downed') {
    st.phase = 'getup';
    st.getUpRemaining = DOWNED_GETUP_DURATION;
    startDownedAction(st, 'getUp', 0.2);
  }
  if (st.phase !== 'getup') return false;
  rig.weaponMount.visible = false;
  st.mixer.update(safeDt);
  st.getUpRemaining -= safeDt;
  if (st.getUpRemaining > 0) {
    if (st.getUpRemaining < 0.55) {
      liftDownedAboveGround(rig, groundSampler ?? defaultDownedGroundSampler);
    }
    return true;
  }
  // Terminou de levantar: devolve a pose ao sistema normal e restaura a arma.
  st.mixer.stopAllAction();
  st.current = null;
  downedAnimators.delete(rig);
  // Reseta todos os ossos para a pose em pé neutra, evitando perna torta/tronco torto residual.
  resetOperatorRigStandingPose(rig);
  rig.weaponMount.visible = st.savedWeaponVisible && rig.weaponMount.children.length > 0;
  return false;
}

/** Zera todos os ossos do operador para a pose em pé neutra (sem resíduo de nocaute/rastejo). */
export function resetOperatorRigStandingPose(rig: OperatorRig): void {
  rig.torso.rotation.set(0, 0, 0);
  rig.head.rotation.set(0, 0, 0);
  rig.leftArm.rotation.set(0, 0, 0);
  rig.rightArm.rotation.set(0, 0, 0);
  rig.leftForearm.rotation.set(0, 0, 0);
  rig.rightForearm.rotation.set(0, 0, 0);
  rig.leftLeg.rotation.set(0, 0, 0);
  rig.rightLeg.rotation.set(0, 0, 0);
  rig.leftShin.rotation.set(0, 0, 0);
  rig.rightShin.rotation.set(0, 0, 0);
  rig.torso.position.set(0, 0.78, 0);
  rig.leftLeg.position.set(0.135, 0.78, 0);
  rig.rightLeg.position.set(-0.135, 0.78, 0);
  rig.group.scale.set(1, 1, 1);
  rig.group.rotation.x = 0;
  rig.group.rotation.z = 0;
}

/** Limpa o estado de animação de nocaute (morte, respawn, rig devolvido ao pool). */
export function resetDownedOperatorAnimator(rig: OperatorRig, restoreWeapon = false): void {
  const st = downedAnimators.get(rig);
  if (st) {
    st.mixer.stopAllAction();
    downedAnimators.delete(rig);
  }
  resetOperatorRigStandingPose(rig);
  if (restoreWeapon) {
    rig.weaponMount.visible = rig.weaponMount.children.length > 0;
  }
}

// Geometrias compartilhadas para operadores (alta fidelidade anatômica com zero custo extra de memória para 99 bots)
let sharedOpGeos: {
  thigh: THREE.CylinderGeometry;
  shin: THREE.CylinderGeometry;
  knee: THREE.BoxGeometry;
  bootAnkle: THREE.CylinderGeometry;
  bootFoot: THREE.BoxGeometry;
  bootSole: THREE.BoxGeometry;
  holster: THREE.BoxGeometry;
  pelvis: THREE.BoxGeometry;
  chest: THREE.BoxGeometry;
  neck: THREE.CylinderGeometry;
  collar: THREE.CylinderGeometry;
  vest: THREE.BoxGeometry;
  plateFront: THREE.BoxGeometry;
  magPouch: THREE.BoxGeometry;
  radioPouch: THREE.BoxGeometry;
  antenna: THREE.CylinderGeometry;
  belt: THREE.BoxGeometry;
  beltBuckle: THREE.BoxGeometry;
  backpack: THREE.BoxGeometry;
  packPocket: THREE.BoxGeometry;
  head: THREE.SphereGeometry;
  balaclava: THREE.SphereGeometry;
  helmet: THREE.SphereGeometry;
  helmetBrim: THREE.BoxGeometry;
  helmetRail: THREE.BoxGeometry;
  earcup: THREE.CylinderGeometry;
  nvgMount: THREE.BoxGeometry;
  nvgTube: THREE.CylinderGeometry;
  visor: THREE.BoxGeometry;
  bicep: THREE.CylinderGeometry;
  forearm: THREE.CylinderGeometry;
  elbowPad: THREE.BoxGeometry;
  shoulderPad: THREE.BoxGeometry;
  glove: THREE.BoxGeometry;
  watch: THREE.BoxGeometry;
  canopy: THREE.SphereGeometry;
} | null = null;

/**
 * Malha dos operadores em modo "fina": menos segmentos por cilindro/esfera.
 * Sem perda perceptível na silhueta, corta ~45% dos vértices de cada boneco —
 * decisivo no celular, onde 99 operadores são desenhados juntos.
 */
let operatorLowDetail = false;

export function setOperatorLowDetail(flag: boolean): void {
  operatorLowDetail = flag;
}

function getOpGeos() {
  if (sharedOpGeos) return sharedOpGeos;
  const lo = operatorLowDetail;
  const cyl = (rt: number, rb: number, h: number, seg: number) =>
    new THREE.CylinderGeometry(rt, rb, h, lo ? Math.max(5, Math.round(seg * 0.6)) : seg);
  const sph = (
    r: number,
    w: number,
    hSeg: number,
    phiStart?: number,
    phiLength?: number,
    thetaStart?: number,
    thetaLength?: number
  ) =>
    new THREE.SphereGeometry(
      r,
      lo ? Math.max(6, Math.round(w * 0.62)) : w,
      lo ? Math.max(4, Math.round(hSeg * 0.62)) : hSeg,
      phiStart,
      phiLength,
      thetaStart,
      thetaLength
    );
  const earcup = cyl(0.062, 0.062, 0.045, 10);
  earcup.rotateZ(Math.PI / 2);
  const nvgTube = cyl(0.022, 0.024, 0.085, 8);
  nvgTube.rotateX(Math.PI / 2);

  sharedOpGeos = {
    thigh: cyl(0.112, 0.094, 0.36, 10),
    shin: cyl(0.09, 0.074, 0.35, 10),
    knee: new THREE.BoxGeometry(0.135, 0.12, 0.14),
    bootAnkle: cyl(0.078, 0.082, 0.12, 8),
    bootFoot: new THREE.BoxGeometry(0.13, 0.095, 0.25),
    bootSole: new THREE.BoxGeometry(0.138, 0.035, 0.265),
    holster: new THREE.BoxGeometry(0.065, 0.15, 0.11),
    pelvis: new THREE.BoxGeometry(0.41, 0.15, 0.24),
    chest: new THREE.BoxGeometry(0.46, 0.54, 0.26),
    neck: cyl(0.072, 0.082, 0.12, 10),
    collar: cyl(0.115, 0.135, 0.08, 10),
    vest: new THREE.BoxGeometry(0.5, 0.44, 0.3),
    plateFront: new THREE.BoxGeometry(0.34, 0.34, 0.33),
    magPouch: new THREE.BoxGeometry(0.088, 0.135, 0.055),
    radioPouch: new THREE.BoxGeometry(0.075, 0.13, 0.05),
    antenna: cyl(0.006, 0.008, 0.24, 6),
    belt: new THREE.BoxGeometry(0.48, 0.085, 0.28),
    beltBuckle: new THREE.BoxGeometry(0.09, 0.065, 0.03),
    backpack: new THREE.BoxGeometry(0.34, 0.42, 0.16),
    packPocket: new THREE.BoxGeometry(0.28, 0.22, 0.06),
    head: sph(0.138, 12, 10),
    balaclava: sph(0.141, 12, 10),
    helmet: sph(0.162, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
    helmetBrim: new THREE.BoxGeometry(0.29, 0.045, 0.29),
    helmetRail: new THREE.BoxGeometry(0.025, 0.04, 0.16),
    earcup,
    nvgMount: new THREE.BoxGeometry(0.075, 0.055, 0.05),
    nvgTube,
    visor: new THREE.BoxGeometry(0.235, 0.072, 0.065),
    bicep: cyl(0.082, 0.072, 0.26, 10),
    forearm: cyl(0.07, 0.056, 0.25, 10),
    elbowPad: new THREE.BoxGeometry(0.095, 0.095, 0.095),
    shoulderPad: new THREE.BoxGeometry(0.16, 0.14, 0.18),
    glove: new THREE.BoxGeometry(0.095, 0.11, 0.115),
    watch: new THREE.BoxGeometry(0.082, 0.035, 0.085),
    canopy: new THREE.SphereGeometry(1.75, lo ? 9 : 14, lo ? 5 : 9, 0, Math.PI * 2, 0, Math.PI * 0.45),
  };
  return sharedOpGeos;
}

let sharedOpStatic: {
  skinMat: THREE.MeshStandardMaterial;
  bootMat: THREE.MeshStandardMaterial;
  darkGearMat: THREE.MeshStandardMaterial;
  nvgLensMat: THREE.MeshStandardMaterial;
  cordMat: THREE.LineBasicMaterial;
  cordGeo: THREE.BufferGeometry;
} | null = null;

const opPaletteMatCache = new Map<
  string,
  {
    clothMat: THREE.MeshStandardMaterial;
    armorMat: THREE.MeshStandardMaterial;
    visorMat: THREE.MeshStandardMaterial;
    canopyMat: THREE.MeshStandardMaterial;
  }
>();

function getOpSharedMats(options: {
  primaryColor: number;
  secondaryColor: number;
  accentColor: number;
}) {
  if (!sharedOpStatic) {
    const cordPts = [
      new THREE.Vector3(-1.4, -0.1, 0), new THREE.Vector3(-0.2, -1.5, 0),
      new THREE.Vector3(1.4, -0.1, 0), new THREE.Vector3(0.2, -1.5, 0),
      new THREE.Vector3(0, -0.1, 0.95), new THREE.Vector3(0, -1.5, 0.1),
      new THREE.Vector3(0, -0.1, -0.95), new THREE.Vector3(0, -1.5, -0.1),
    ];
    sharedOpStatic = {
      skinMat: new THREE.MeshStandardMaterial({ color: 0xc89d7c, roughness: 0.72, metalness: 0.02 }),
      bootMat: new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.55, metalness: 0.18 }),
      darkGearMat: new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.58, metalness: 0.22 }),
      nvgLensMat: new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x059669,
        emissiveIntensity: 0.55,
        roughness: 0.15,
        metalness: 0.6,
      }),
      cordMat: new THREE.LineBasicMaterial({ color: 0xd4d4d8 }),
      cordGeo: new THREE.BufferGeometry().setFromPoints(cordPts),
    };
  }

  const key = `${options.primaryColor}_${options.secondaryColor}_${options.accentColor}`;
  let pal = opPaletteMatCache.get(key);
  if (!pal) {
    const fabricMaps = createProceduralPBRMaps('fabric_tactical', 2, operatorLowDetail);
    const armorMaps = createProceduralPBRMaps('weapon_metal', 2, operatorLowDetail);
    pal = {
      clothMat: new THREE.MeshStandardMaterial({
        color: options.primaryColor,
        map: fabricMaps.map,
        normalMap: fabricMaps.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: fabricMaps.roughnessMap,
        roughness: 0.93,
        metalness: 0.02,
        envMapIntensity: 0.35,
      }),
      armorMat: new THREE.MeshStandardMaterial({
        color: options.secondaryColor,
        normalMap: armorMaps.normalMap,
        normalScale: new THREE.Vector2(0.5, 0.5),
        roughness: 0.44,
        metalness: 0.42,
        envMapIntensity: 0.7,
      }),
      visorMat: new THREE.MeshStandardMaterial({
        color: options.accentColor,
        emissive: options.accentColor,
        emissiveIntensity: 0.42,
        roughness: 0.12,
        metalness: 0.85,
      }),
      canopyMat: new THREE.MeshStandardMaterial({
        color: options.accentColor,
        side: THREE.DoubleSide,
        roughness: 0.75,
        metalness: 0.05,
      }),
    };
    opPaletteMatCache.set(key, pal);
  }
  return { ...sharedOpStatic, ...pal };
}

/**
 * Constrói um Operador Tático articulado de alta fidelidade (coxa + joelho/canela + coturno,
 * bíceps + cotovelo/antebraço + luva, plate carrier com porta-carregadores, rádio, coldre,
 * capacete FAST com headset e NVG binocular), mantendo geometrias e materiais 100% compartilhados.
 */
export function createOperatorModel(options: {
  primaryColor: number;
  secondaryColor: number;
  accentColor: number;
}): OperatorRig {
  const group = new THREE.Group();
  const geos = getOpGeos();
  const {
    clothMat,
    armorMat,
    visorMat,
    skinMat,
    bootMat,
    darkGearMat,
    nvgLensMat,
    canopyMat,
    cordMat,
    cordGeo,
  } = getOpSharedMats(options);

  // === PERNA ESQUERDA (+X quando olhando para +Z) ===
  const leftLeg = new THREE.Group();
  leftLeg.position.set(0.135, 0.78, 0);
  const leftThigh = new THREE.Mesh(geos.thigh, clothMat);
  leftThigh.position.set(0, -0.18, 0);
  leftThigh.castShadow = true;
  leftLeg.add(leftThigh);

  const leftShin = new THREE.Group();
  leftShin.position.set(0, -0.36, 0);
  const leftKnee = new THREE.Mesh(geos.knee, armorMat);
  leftKnee.position.set(0, 0.01, 0.035);
  const leftShinMesh = new THREE.Mesh(geos.shin, clothMat);
  leftShinMesh.position.set(0, -0.175, 0);
  leftShinMesh.castShadow = true;
  const leftAnkle = new THREE.Mesh(geos.bootAnkle, bootMat);
  leftAnkle.position.set(0, -0.31, 0);
  const leftBoot = new THREE.Mesh(geos.bootFoot, bootMat);
  leftBoot.position.set(0, -0.37, 0.035);
  const leftSole = new THREE.Mesh(geos.bootSole, darkGearMat);
  leftSole.position.set(0, -0.41, 0.035);
  leftShin.add(leftKnee, leftShinMesh, leftAnkle, leftBoot, leftSole);
  leftLeg.add(leftShin);
  group.add(leftLeg);

  // === PERNA DIREITA (-X quando olhando para +Z, com coldre lateral direito) ===
  const rightLeg = new THREE.Group();
  rightLeg.position.set(-0.135, 0.78, 0);
  const rightThigh = new THREE.Mesh(geos.thigh, clothMat);
  rightThigh.position.set(0, -0.18, 0);
  rightThigh.castShadow = true;
  const thighHolster = new THREE.Mesh(geos.holster, bootMat);
  thighHolster.position.set(-0.11, -0.16, 0.01);
  rightLeg.add(rightThigh, thighHolster);

  const rightShin = new THREE.Group();
  rightShin.position.set(0, -0.36, 0);
  const rightKnee = new THREE.Mesh(geos.knee, armorMat);
  rightKnee.position.set(0, 0.01, 0.035);
  const rightShinMesh = new THREE.Mesh(geos.shin, clothMat);
  rightShinMesh.position.set(0, -0.175, 0);
  rightShinMesh.castShadow = true;
  const rightAnkle = new THREE.Mesh(geos.bootAnkle, bootMat);
  rightAnkle.position.set(0, -0.31, 0);
  const rightBoot = new THREE.Mesh(geos.bootFoot, bootMat);
  rightBoot.position.set(0, -0.37, 0.035);
  const rightSole = new THREE.Mesh(geos.bootSole, darkGearMat);
  rightSole.position.set(0, -0.41, 0.035);
  rightShin.add(rightKnee, rightShinMesh, rightAnkle, rightBoot, rightSole);
  rightLeg.add(rightShin);
  group.add(rightLeg);

  // === TRONCO TÁTICO (Pelve + Cinto + Torso + Plate Carrier + Porta-Mags + Rádio + Mochila) ===
  const torso = new THREE.Group();
  torso.position.set(0, 0.78, 0);
  group.add(torso);

  const pelvis = new THREE.Mesh(geos.pelvis, clothMat);
  pelvis.position.set(0, 0.04, 0);
  torso.add(pelvis);

  const belt = new THREE.Mesh(geos.belt, bootMat);
  belt.position.set(0, 0.09, 0);
  const buckle = new THREE.Mesh(geos.beltBuckle, darkGearMat);
  buckle.position.set(0, 0.09, 0.145);
  torso.add(belt, buckle);

  const chestMesh = new THREE.Mesh(geos.chest, clothMat);
  chestMesh.position.set(0, 0.34, 0);
  chestMesh.castShadow = true;
  torso.add(chestMesh);

  const collar = new THREE.Mesh(geos.collar, clothMat);
  collar.position.set(0, 0.62, 0);
  const neck = new THREE.Mesh(geos.neck, skinMat);
  neck.position.set(0, 0.66, 0);
  torso.add(collar, neck);

  const vest = new THREE.Mesh(geos.vest, armorMat);
  vest.position.set(0, 0.36, 0);
  const plateFront = new THREE.Mesh(geos.plateFront, darkGearMat);
  plateFront.position.set(0, 0.36, 0);
  torso.add(vest, plateFront);

  // 3 Porta-carregadores frontais + Rádio no peito
  for (let m = -1; m <= 1; m++) {
    const pouch = new THREE.Mesh(geos.magPouch, armorMat);
    pouch.position.set(m * 0.105, 0.27, 0.175);
    torso.add(pouch);
  }
  const radio = new THREE.Mesh(geos.radioPouch, bootMat);
  radio.position.set(0.16, 0.49, 0.16);
  const antenna = new THREE.Mesh(geos.antenna, bootMat);
  antenna.position.set(0.18, 0.65, 0.15);
  torso.add(radio, antenna);

  const backpack = new THREE.Mesh(geos.backpack, armorMat);
  backpack.position.set(0, 0.37, -0.21);
  const packPocket = new THREE.Mesh(geos.packPocket, darkGearMat);
  packPocket.position.set(0, 0.31, -0.3);
  torso.add(backpack, packPocket);

  // === CABEÇA + CAPACETE FAST + HEADSET TÁTICO + ÓCULOS/VISOR + NVG BINOCULAR ===
  const head = new THREE.Mesh(geos.head, skinMat);
  head.position.set(0, 0.77, 0);
  torso.add(head);

  const balaclava = new THREE.Mesh(geos.balaclava, darkGearMat);
  balaclava.position.set(0, -0.02, -0.01);
  balaclava.scale.set(0.98, 0.88, 0.96);
  head.add(balaclava);

  const helmet = new THREE.Mesh(geos.helmet, armorMat);
  helmet.position.set(0, 0.02, -0.005);
  head.add(helmet);

  const helmetBrim = new THREE.Mesh(geos.helmetBrim, armorMat);
  helmetBrim.position.set(0, 0.075, 0);
  head.add(helmetBrim);

  [-0.15, 0.15].forEach((sideX) => {
    const rail = new THREE.Mesh(geos.helmetRail, darkGearMat);
    rail.position.set(sideX, 0.065, 0.01);
    const cup = new THREE.Mesh(geos.earcup, bootMat);
    cup.position.set(sideX * 0.95, -0.005, -0.01);
    head.add(rail, cup);
  });

  const nvgMount = new THREE.Mesh(geos.nvgMount, bootMat);
  nvgMount.position.set(0, 0.115, 0.15);
  head.add(nvgMount);

  [-0.036, 0.036].forEach((nx) => {
    const tube = new THREE.Mesh(geos.nvgTube, bootMat);
    tube.position.set(nx, 0.145, 0.185);
    tube.rotation.x = -0.38;
    const lens = new THREE.Mesh(geos.nvgTube, nvgLensMat);
    lens.scale.set(0.75, 0.75, 0.18);
    lens.position.set(nx, 0.16, 0.22);
    lens.rotation.x = -0.38;
    head.add(tube, lens);
  });

  const visor = new THREE.Mesh(geos.visor, visorMat);
  visor.position.set(0, 0.015, 0.125);
  head.add(visor);

  // === BRAÇO ESQUERDO ARTICULADO (+X olhando para +Z: Ombro -> Bíceps -> Antebraço -> Relógio + Luva) ===
  const leftArm = new THREE.Group();
  leftArm.position.set(0.32, 0.56, 0);
  const leftPad = new THREE.Mesh(geos.shoulderPad, armorMat);
  leftPad.position.set(0.02, -0.02, 0);
  const leftBicep = new THREE.Mesh(geos.bicep, clothMat);
  leftBicep.position.set(0, -0.13, 0.04);
  leftBicep.rotation.x = -0.28;
  leftArm.add(leftPad, leftBicep);

  const leftForearm = new THREE.Group();
  leftForearm.position.set(0, -0.24, 0.08);
  leftForearm.rotation.x = -0.38;
  const leftElbow = new THREE.Mesh(geos.elbowPad, armorMat);
  leftElbow.position.set(0, 0, -0.02);
  const leftForearmMesh = new THREE.Mesh(geos.forearm, clothMat);
  leftForearmMesh.position.set(0, -0.11, 0.06);
  leftForearmMesh.rotation.x = -0.35;
  const leftWatch = new THREE.Mesh(geos.watch, visorMat);
  leftWatch.position.set(0, -0.2, 0.11);
  const leftGlove = new THREE.Mesh(geos.glove, bootMat);
  leftGlove.position.set(0, -0.24, 0.14);
  leftForearm.add(leftElbow, leftForearmMesh, leftWatch, leftGlove);
  leftArm.add(leftForearm);
  torso.add(leftArm);

  // === BRAÇO DIREITO ARTICULADO (-X olhando para +Z: Ombro -> Bíceps -> Antebraço -> Luva + Suporte da Arma) ===
  const rightArm = new THREE.Group();
  rightArm.position.set(-0.32, 0.56, 0);
  const rightPad = new THREE.Mesh(geos.shoulderPad, armorMat);
  rightPad.position.set(-0.02, -0.02, 0);
  const rightBicep = new THREE.Mesh(geos.bicep, clothMat);
  rightBicep.position.set(0, -0.13, 0.05);
  rightBicep.rotation.x = -0.42;
  rightArm.add(rightPad, rightBicep);

  const rightForearm = new THREE.Group();
  rightForearm.position.set(0, -0.23, 0.11);
  rightForearm.rotation.x = -0.65;
  const rightElbow = new THREE.Mesh(geos.elbowPad, armorMat);
  rightElbow.position.set(0, 0, -0.02);
  const rightForearmMesh = new THREE.Mesh(geos.forearm, clothMat);
  rightForearmMesh.position.set(0, -0.11, 0.06);
  rightForearmMesh.rotation.x = -0.4;
  const rightGlove = new THREE.Mesh(geos.glove, bootMat);
  rightGlove.position.set(0, -0.23, 0.15);
  rightForearm.add(rightElbow, rightForearmMesh, rightGlove);
  rightArm.add(rightForearm);
  torso.add(rightArm);

  const weaponMount = new THREE.Group();
  // Acoplado diretamente à luva direita no antebraço para a arma ficar sempre firme na mão
  weaponMount.position.set(0, -0.23, 0.15);
  weaponMount.rotation.set(1.0, 0, 0);
  rightForearm.add(weaponMount);

  // === PARAQUEDAS TÁTICO ===
  const parachute = new THREE.Group();
  parachute.position.set(0, 2.75, 0);
  parachute.visible = false;

  const canopy = new THREE.Mesh(geos.canopy, canopyMat);
  canopy.scale.set(1.25, 0.65, 0.9);
  parachute.add(canopy);
  parachute.add(new THREE.LineSegments(cordGeo, cordMat));
  group.add(parachute);

  // Cada membro animado vira UMA malha só (cor por vértice): pele, tecido, placa,
  // botas, capacete, NVG, viseira — tudo achatado dentro do membro. Antes eram ~54
  // draw calls por bot; com 30 bots na tela isso sozinho custava ~10 ms de GPU.
  // Não há mais peças pequenas separadas, então o LOD de "só de perto" é dispensável.
  group.userData.nearOnlyMeshes = [];

  const paletteKey = `${options.primaryColor}_${options.secondaryColor}_${options.accentColor}_${operatorLowDetail ? 1 : 0}`;
  const geoKey = (part: string) => `${paletteKey}_${part}`;
  mergeStaticSubtreeVertexColor(head, [], geoKey('head'));
  mergeStaticSubtreeVertexColor(torso, [head, leftArm, rightArm], geoKey('torso'));
  mergeStaticSubtreeVertexColor(leftArm, [leftForearm], geoKey('larm'));
  mergeStaticSubtreeVertexColor(rightArm, [rightForearm], geoKey('rarm'));
  mergeStaticSubtreeVertexColor(leftForearm, [weaponMount], geoKey('lfore'));
  mergeStaticSubtreeVertexColor(rightForearm, [weaponMount], geoKey('rfore'));
  mergeStaticSubtreeVertexColor(leftLeg, [leftShin], geoKey('lleg'));
  mergeStaticSubtreeVertexColor(rightLeg, [rightShin], geoKey('rleg'));
  mergeStaticSubtreeVertexColor(leftShin, [], geoKey('lshin'));
  mergeStaticSubtreeVertexColor(rightShin, [], geoKey('rshin'));

  // Nomes dos ossos/grupos: usados pelo AnimationMixer (clipes de nocaute) e para depuração.
  group.name = 'root';
  torso.name = 'torso';
  head.name = 'head';
  leftArm.name = 'leftArm';
  rightArm.name = 'rightArm';
  leftForearm.name = 'leftForearm';
  rightForearm.name = 'rightForearm';
  leftLeg.name = 'leftLeg';
  rightLeg.name = 'rightLeg';
  leftShin.name = 'leftShin';
  rightShin.name = 'rightShin';
  parachute.name = 'parachute';
  weaponMount.name = 'weaponMount';

  return {
    group,
    head,
    torso,
    leftArm,
    rightArm,
    leftForearm,
    rightForearm,
    leftLeg,
    rightLeg,
    leftShin,
    rightShin,
    parachute,
    weaponMount,
  };
}

/**
 * Braços e mãos táticas em primeira pessoa com manga anatômica, relógio tático GPS,
 * placa de carbono nas juntas e dedos articulados no grip.
 */
export function createFirstPersonArms(skin: {
  primaryColor: number;
  secondaryColor: number;
}): {
  group: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  leftForearm: THREE.Mesh;
  rightForearm: THREE.Mesh;
} {
  const group = new THREE.Group();
  const fabricMaps = createProceduralPBRMaps('fabric_tactical', 2, operatorLowDetail);

  const sleeveMat = new THREE.MeshLambertMaterial({
    color: skin.primaryColor,
    map: fabricMaps.map,
  });
  const gloveMat = new THREE.MeshLambertMaterial({
    color: 0x232730,
  });
  const padMat = new THREE.MeshLambertMaterial({
    color: skin.secondaryColor,
  });
  const watchScreenMat = new THREE.MeshLambertMaterial({
    color: 0x10b981,
    emissive: 0x059669,
    emissiveIntensity: 0.85,
  });

  // Braço esquerdo (apoia guarda-mão / carregador + relógio GPS tático no pulso)
  const leftHand = new THREE.Group();
  leftHand.position.set(-0.07, -0.09, -0.16);
  const lForearmGeo = new THREE.CylinderGeometry(0.036, 0.044, 0.34, 10);
  lForearmGeo.rotateX(Math.PI / 2);
  const lForearm = new THREE.Mesh(lForearmGeo, sleeveMat);
  lForearm.position.set(-0.07, -0.07, 0.16);
  lForearm.rotation.set(0.32, -0.35, 0.15);

  const lCuff = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.064, 0.045), padMat);
  lCuff.position.set(0.01, -0.005, 0.025);
  const lWatchScreen = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.008, 0.028), watchScreenMat);
  lWatchScreen.position.set(0.015, 0.029, 0.025);

  const lGlove = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.054, 0.088), gloveMat);
  lGlove.position.set(0.04, 0.02, -0.02);
  const lKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.018, 0.044), padMat);
  lKnuckle.position.set(0.04, 0.046, -0.025);
  const lThumb = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.048), gloveMat);
  lThumb.position.set(0.068, 0.035, -0.035);
  lThumb.rotation.y = -0.35;
  leftHand.add(lForearm, lCuff, lWatchScreen, lGlove, lKnuckle, lThumb);
  group.add(leftHand);

  // Braço direito (segura o pistol grip + dedo no gatilho)
  const rightHand = new THREE.Group();
  rightHand.position.set(0.03, -0.095, 0.09);
  const rForearmGeo = new THREE.CylinderGeometry(0.037, 0.045, 0.34, 10);
  rForearmGeo.rotateX(Math.PI / 2);
  const rForearm = new THREE.Mesh(rForearmGeo, sleeveMat);
  rForearm.position.set(0.08, -0.06, 0.16);
  rForearm.rotation.set(0.24, 0.38, -0.1);

  const rCuff = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.064, 0.042), padMat);
  rCuff.position.set(0.0, -0.005, 0.025);
  const rGlove = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.06, 0.088), gloveMat);
  rGlove.position.set(-0.02, 0.015, -0.02);
  const rKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.018, 0.044), padMat);
  rKnuckle.position.set(-0.02, 0.044, -0.026);
  const rTriggerFinger = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.046), gloveMat);
  rTriggerFinger.position.set(-0.025, 0.028, -0.068);
  rightHand.add(rForearm, rCuff, rGlove, rKnuckle, rTriggerFinger);
  group.add(rightHand);

  return { group, leftHand, rightHand, leftForearm: lForearm, rightForearm: rForearm };
}

let sharedWeaponStaticMats: {
  darkMetal: THREE.MeshPhongMaterial;
  darkMetalDouble: THREE.MeshPhongMaterial;
  gripMat: THREE.MeshLambertMaterial;
  sightGlowMat: THREE.MeshBasicMaterial;
  redDotGlowMat: THREE.MeshBasicMaterial;
  lensGlassMat: THREE.MeshBasicMaterial;
} | null = null;
const receiverMatCache = new Map<string, THREE.MeshPhongMaterial>();

function getSharedWeaponMats(color: number, metalness: number, roughness: number) {
  const weaponMetalMaps = createProceduralPBRMaps('weapon_metal', 2, operatorLowDetail);
  if (!sharedWeaponStaticMats) {
    sharedWeaponStaticMats = {
      darkMetal: new THREE.MeshPhongMaterial({
        color: 0x262b34,
        specular: 0x556070,
        shininess: 55,
      }),
      darkMetalDouble: new THREE.MeshPhongMaterial({
        color: 0x222730,
        specular: 0x4b5563,
        shininess: 45,
        side: THREE.DoubleSide,
      }),
      gripMat: new THREE.MeshLambertMaterial({
        color: 0x20242c,
      }),
      sightGlowMat: new THREE.MeshBasicMaterial({
        color: 0x22c55e,
      }),
      redDotGlowMat: new THREE.MeshBasicMaterial({ color: 0xff2a2a }),
      lensGlassMat: new THREE.MeshBasicMaterial({
        color: 0xbae6fd,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    };
  }
  const rKey = `${color}_${metalness.toFixed(2)}_${roughness.toFixed(2)}`;
  let receiverMat = receiverMatCache.get(rKey);
  if (!receiverMat) {
    const shininess = Math.max(15, Math.round((1 - roughness) * 90));
    const specHex = metalness > 0.5 ? 0x6b7b8e : 0x383e47;
    receiverMat = new THREE.MeshPhongMaterial({
      color,
      map: weaponMetalMaps.map,
      specular: specHex,
      shininess,
    });
    receiverMatCache.set(rKey, receiverMat);
  }
  return { ...sharedWeaponStaticMats, receiverMat };
}

export function createNameplateSprite(
  name: string,
  variant: 'self' | 'ally' | 'enemy' = 'self'
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 68;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 320, 68);
    ctx.fillStyle = 'rgba(11, 14, 20, 0.86)';
    ctx.strokeStyle =
      variant === 'ally'
        ? '#38bdf8'
        : variant === 'self'
          ? '#f59e0b'
          : '#f43f5e';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(10, 10, 300, 48, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle =
      variant === 'ally'
        ? '#38bdf8'
        : variant === 'self'
          ? '#fbbf24'
          : '#fb7185';
    ctx.beginPath();
    ctx.arc(32, 34, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = 'bold 23px sans-serif';
    ctx.fillStyle = variant === 'ally' ? '#bae6fd' : variant === 'self' ? '#fef3c7' : '#ffe4e6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 18), 170, 35);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.55, 0.34, 1);
  sprite.position.set(0, 2.18, 0);
  sprite.renderOrder = 12;
  return sprite;
}

/**
 * Constrói modelo 3D detalhado da arma com texturas PBR compartilhadas,
 * ferrolho animado, carregador destacável e 6 modelos óticos distintos (Red Dot, 2x, 3x, 4x, 6x, 8x).
 */
export function createWeaponMesh(
  weaponId: string,
  attachments: AttachmentType[] = [],
  camoOverride?: { color: number; metalness: number; roughness: number }
): THREE.Group {
  const def = WEAPONS[weaponId] || WEAPONS.m4a1_carbine;
  const g = new THREE.Group();

  const { receiverMat, darkMetal, darkMetalDouble, gripMat, sightGlowMat, redDotGlowMat, lensGlassMat } =
    getSharedWeaponMats(
      camoOverride ? camoOverride.color : def.color,
      camoOverride ? camoOverride.metalness : 0.72,
      camoOverride ? camoOverride.roughness : 0.34
    );

  // === FACA TÁTICA DE COMBATE (MODELO 3D COMPÓSITO OTIMIZADO) ===
  if (def.category === 'melee') {
    const bladeSteelMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.22,
      metalness: 0.96,
      envMapIntensity: 1.1,
    });
    const bladeDarkMat = new THREE.MeshStandardMaterial({
      color: 0x252c36,
      roughness: 0.42,
      metalness: 0.82,
      envMapIntensity: 0.9,
    });
    const edgeAccentMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.12,
      metalness: 1.0,
      envMapIntensity: 1.25,
    });

    const knifeRoot = new THREE.Group();
    // Empunhadura tática ergonômica com textura ripada
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.135, 10), gripMat);
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0, -0.01, 0.045);
    knifeRoot.add(handle);

    // Anéis antiderrapantes no cabo
    for (let r = 0; r < 4; r++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0185, 0.0032, 6, 10), darkMetal);
      ring.position.set(0, -0.01, 0.005 + r * 0.026);
      knifeRoot.add(ring);
    }

    // Pomo metálico + argola tática (estilo Karambit/Combat)
    const pommel = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.016, 0.022, 10), darkMetal);
    pommel.rotation.x = Math.PI / 2;
    pommel.position.set(0, -0.01, 0.118);
    knifeRoot.add(pommel);

    const pommelRing = new THREE.Mesh(new THREE.TorusGeometry(0.019, 0.0045, 8, 14), darkMetal);
    pommelRing.rotation.y = Math.PI / 2;
    pommelRing.position.set(0, -0.01, 0.145);
    knifeRoot.add(pommelRing);

    // Guarda de mão (crossguard) assimétrica
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.072, 0.016), darkMetal);
    guard.position.set(0, -0.004, -0.024);
    knifeRoot.add(guard);

    // Corpo principal da lâmina Tanto em aço escovado escuro
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, -0.016);
    bladeShape.lineTo(0.205, -0.013);
    bladeShape.lineTo(0.255, 0.004);
    bladeShape.lineTo(0.215, 0.020);
    bladeShape.lineTo(0, 0.020);
    bladeShape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.0055,
      bevelEnabled: true,
      bevelThickness: 0.0018,
      bevelSize: 0.0016,
      bevelSegments: 2,
    });
    bladeGeo.translate(0, 0, -0.00275);
    bladeGeo.rotateY(Math.PI / 2);
    const bladeMain = new THREE.Mesh(bladeGeo, bladeDarkMat);
    bladeMain.position.set(0, -0.002, -0.03);
    knifeRoot.add(bladeMain);

    // Fio cortante polido (brilho metálico na parte inferior da lâmina)
    const edgeBevel = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.009, 0.215), edgeAccentMat);
    edgeBevel.position.set(0, -0.017, -0.14);
    knifeRoot.add(edgeBevel);

    // Ponta Tanto afiada
    const tipBevel = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.011, 0.058), bladeSteelMat);
    tipBevel.rotation.x = 0.34;
    tipBevel.position.set(0, -0.007, -0.26);
    knifeRoot.add(tipBevel);

    // Sulco central (fuller) + serrilhado tático no dorso
    const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.0092, 0.007, 0.135), bladeSteelMat);
    fuller.position.set(0, 0.004, -0.125);
    knifeRoot.add(fuller);

    for (let s = 0; s < 5; s++) {
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.009), darkMetal);
      tooth.position.set(0, 0.019, -0.055 - s * 0.016);
      knifeRoot.add(tooth);
    }

    // Inclina levemente a lâmina para postura tática pronta de corte
    knifeRoot.rotation.set(0.16, 0.12, -0.18);
    knifeRoot.position.set(0, -0.02, -0.04);
    g.add(knifeRoot);
    return g;
  }

  // === LANÇADORES EXPLOSIVOS (LANÇA-MÍSSIL E LANÇA-GRANADA) ===
  if (def.category === 'launcher') {
    const lRoot = new THREE.Group();
    const isRocket = def.id === 'rocket_launcher';
    const accentMat = new THREE.MeshStandardMaterial({
      color: isRocket ? 0xb91c1c : 0xf59e0b,
      roughness: 0.5,
      metalness: 0.35,
    });
    const oliveMat = getSharedWeaponMats(isRocket ? 0x4d5340 : 0x33383a, 0.45, 0.5).receiverMat;
    // Altura da linha de mira (centro da alça fantasma e topo da massa de mira):
    // o viewmodel em ADS usa este valor para o retículo cair exatamente na mira.
    const launcherSightY = 0.125;

    if (isRocket) {
      // Tubo principal do lança-míssil
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 1.35, 16), oliveMat);
      tube.rotation.x = Math.PI / 2;
      tube.position.set(0, 0.03, -0.12);
      lRoot.add(tube);
      // Boca reforçada e cone traseiro de exaustão
      const frontRing = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.056, 0.16, 16), darkMetal);
      frontRing.rotation.x = Math.PI / 2;
      frontRing.position.set(0, 0.03, -0.76);
      const rearCone = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.052, 0.16, 16), darkMetal);
      rearCone.rotation.x = Math.PI / 2;
      rearCone.position.set(0, 0.03, 0.62);
      lRoot.add(frontRing, rearCone);
      // Ogiva do míssil aparecendo na boca do tubo
      const warhead = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.24, 14), oliveMat);
      warhead.rotation.x = -Math.PI / 2;
      warhead.position.set(0, 0.03, -0.9);
      const warheadTip = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.1, 14), accentMat);
      warheadTip.rotation.x = -Math.PI / 2;
      warheadTip.position.set(0, 0.03, -1.05);
      lRoot.add(warhead, warheadTip);
      // Punhos, gatilho e apoio de ombro
      const gripRear = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.13, 0.06), gripMat);
      gripRear.position.set(0, -0.09, 0.28);
      gripRear.rotation.x = 0.3;
      const triggerGuard = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.022, 0.05), darkMetal);
      triggerGuard.position.set(0, -0.08, 0.2);
      const gripFront = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.11, 0.055), gripMat);
      gripFront.position.set(0, -0.075, -0.32);
      lRoot.add(gripRear, triggerGuard, gripFront);
      // Mira de ferro alinhada ao centro: alça fantasma traseira + massa de mira
      const rearSightBase = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.05), darkMetal);
      rearSightBase.position.set(0, 0.096, 0.14);
      const rearSightRing = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.004, 6, 14), darkMetal);
      rearSightRing.position.set(0, launcherSightY, 0.14);
      const frontSightBase = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.04), darkMetal);
      frontSightBase.position.set(0, 0.086, -0.6);
      const frontSightPost = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.036, 0.01), darkMetal);
      frontSightPost.position.set(0, launcherSightY - 0.018, -0.6);
      lRoot.add(rearSightBase, rearSightRing, frontSightBase, frontSightPost);
    } else {
      // Lança-granada: tambor rotativo com 6 câmaras
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.1, 0.34), oliveMat);
      frame.position.set(0, 0.018, -0.06);
      lRoot.add(frame);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.098, 0.26, 16), darkMetal);
      drum.rotation.x = Math.PI / 2;
      drum.position.set(0, 0.012, -0.14);
      lRoot.add(drum);
      for (let c = 0; c < 6; c++) {
        const a = (c / 6) * Math.PI * 2;
        const chamber = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.018, 10), accentMat);
        chamber.rotation.x = Math.PI / 2;
        chamber.position.set(Math.cos(a) * 0.062, 0.012 + Math.sin(a) * 0.062, -0.275);
        lRoot.add(chamber);
      }
      // Cano curto e grosso
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.06, 0.44, 16), darkMetal);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.018, -0.5);
      lRoot.add(barrel);
      const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.058, 0.07, 16), darkMetal);
      muzzle.rotation.x = Math.PI / 2;
      muzzle.position.set(0, 0.018, -0.72);
      lRoot.add(muzzle);
      // Coronha, punho, alça de transporte e miras
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.1, 0.28), oliveMat);
      stock.position.set(0, -0.02, 0.24);
      const pistolGrip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.12, 0.06), gripMat);
      pistolGrip.position.set(0, -0.09, 0.06);
      pistolGrip.rotation.x = 0.3;
      const carry = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.045, 0.3), darkMetal);
      carry.position.set(0, 0.095, -0.16);
      // Miras de ferro alinhadas ao centro: alça fantasma traseira + massa de mira
      const rearSightBase = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.037, 0.05), darkMetal);
      rearSightBase.position.set(0, 0.0865, 0.06);
      const rearSightRing = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.004, 6, 14), darkMetal);
      rearSightRing.position.set(0, launcherSightY, 0.06);
      const frontSightBase = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.013, 0.04), darkMetal);
      frontSightBase.position.set(0, 0.08, -0.64);
      const frontSightPost = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.04, 0.01), darkMetal);
      frontSightPost.position.set(0, launcherSightY - 0.02, -0.64);
      lRoot.add(stock, pistolGrip, carry, rearSightBase, rearSightRing, frontSightBase, frontSightPost);
    }
    const boltDummy = new THREE.Mesh(new THREE.BoxGeometry(0.001, 0.001, 0.001), darkMetal);
    boltDummy.visible = false;
    lRoot.add(boltDummy);
    g.add(lRoot);
    g.userData.boltMesh = boltDummy;
    g.userData.boltBaseZ = 0;
    g.userData.opticKind = 'iron';
    g.userData.ironSightY = launcherSightY;
    return g;
  }

  const bodyW = def.category === 'lmg' ? 0.095 : 0.068;
  const bodyH = def.category === 'lmg' ? 0.13 : 0.095;
  const recLen = def.bodyLength * 0.58;

  // Corpo principal (Receiver)
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, recLen), receiverMat);
  g.add(receiver);

  // Trilho superior Picatinny + Janela de ejeção + Ferrolho móvel
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.012, recLen * 0.88), darkMetal);
  rail.position.set(0, bodyH * 0.5 + 0.006, -0.01);
  g.add(rail);

  const ejectionPort = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.022, 0.075), darkMetal);
  ejectionPort.position.set(bodyW * 0.5 + 0.001, 0.016, -0.02);
  g.add(ejectionPort);

  const boltBaseZ = -0.018;
  const boltMesh = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.016, 0.065), darkMetal);
  boltMesh.position.set(bodyW * 0.5 + 0.005, 0.018, boltBaseZ);
  g.add(boltMesh);

  // Guarda-mão (Handguard)
  const isWoodFurniture =
    weaponId === 'ak47_iron' ||
    weaponId === 'kar98k_marksman' ||
    weaponId === 'dragunov_svd' ||
    weaponId === 'model_680';
  const isBullpup =
    weaponId === 'aug_bullpup' || weaponId === 'famas_fr' || weaponId === 'p90_viper';
  const isRevolver = weaponId === 'revolver_357';
  const hasIntegralSuppressor = weaponId === 'as_val_sp';

  const furnitureMat = isWoodFurniture
    ? getSharedWeaponMats(0x6e472b, 0.14, 0.72).receiverMat
    : gripMat;

  if (def.category !== 'pistol') {
    const hgLen = def.barrelLength * 0.58;
    const handguard = new THREE.Mesh(
      new THREE.BoxGeometry(bodyW * 0.92, bodyH * 0.78, hgLen),
      furnitureMat
    );
    handguard.position.set(0, 0.006, -recLen * 0.5 - hgLen * 0.45);
    g.add(handguard);
  }

  // Tambor giratório exclusivo para Revólver .357
  if (isRevolver) {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.068, 10), darkMetal);
    cyl.rotation.x = Math.PI / 2;
    cyl.position.set(0, 0.008, -0.02);
    g.add(cyl);
  }

  // Cano + Quebra-chamas (ou silenciador integrado na AS VAL)
  const barrelRadius = hasIntegralSuppressor
    ? 0.024
    : def.category === 'shotgun'
      ? 0.022
      : 0.014;
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadius, barrelRadius * 1.1, def.barrelLength, 10),
    darkMetal
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.015, -def.bodyLength * 0.28 - def.barrelLength * 0.5);
  g.add(barrel);

  // Manga ventilada para LMGs pesadas (MG42 / M249 / PKM)
  if (weaponId === 'mg42_buzzsaw' || weaponId === 'm249_saw' || weaponId === 'pkm_heavy') {
    const shroud = new THREE.Mesh(
      new THREE.BoxGeometry(0.052, 0.052, def.barrelLength * 0.68),
      darkMetal
    );
    shroud.position.set(0, 0.015, -def.bodyLength * 0.28 - def.barrelLength * 0.36);
    g.add(shroud);
  }

  const muzzleBrake =
    weaponId === 'barrett_m82' || weaponId === 'awm_arctic' || weaponId === 'hdr_anti_materiel'
      ? new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.032, 0.065), darkMetal)
      : new THREE.Mesh(
          new THREE.CylinderGeometry(barrelRadius * 1.35, barrelRadius * 1.2, 0.045, 8),
          darkMetal
        );
  if (
    weaponId !== 'barrett_m82' &&
    weaponId !== 'awm_arctic' &&
    weaponId !== 'hdr_anti_materiel'
  ) {
    muzzleBrake.rotation.x = Math.PI / 2;
  }
  muzzleBrake.position.set(0, 0.015, -def.bodyLength * 0.28 - def.barrelLength);
  g.add(muzzleBrake);

  // Bipé tático em snipers pesadas e LMGs
  if (
    weaponId === 'barrett_m82' ||
    weaponId === 'awm_arctic' ||
    weaponId === 'mg42_buzzsaw' ||
    weaponId === 'm249_saw' ||
    weaponId === 'raal_mg'
  ) {
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.007, 0.18, 6), darkMetal);
    legL.position.set(-0.042, -0.075, -def.bodyLength * 0.28 - def.barrelLength * 0.58);
    legL.rotation.set(0.28, 0, 0.34);
    const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.007, 0.18, 6), darkMetal);
    legR.position.set(0.042, -0.075, -def.bodyLength * 0.28 - def.barrelLength * 0.58);
    legR.rotation.set(0.28, 0, -0.34);
    g.add(legL, legR);
  }

  // Coronha (Stock / Coronha Estabilizadora)
  if (def.category !== 'pistol') {
    if (attachments.includes('tactical_stock')) {
      const topTube = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.036, 0.27), darkMetal);
      topTube.position.set(0, 0.008, def.bodyLength * 0.34);
      const buttPad = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.115, 0.042), gripMat);
      buttPad.position.set(0, -0.025, def.bodyLength * 0.34 + 0.125);
      const cheekRest = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.032, 0.14), gripMat);
      cheekRest.position.set(0, 0.028, def.bodyLength * 0.32);
      const lowerStrut = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.024, 0.22), darkMetal);
      lowerStrut.position.set(0, -0.058, def.bodyLength * 0.32);
      lowerStrut.rotation.x = 0.22;
      g.add(topTube, buttPad, cheekRest, lowerStrut);
    } else {
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.09, 0.25), furnitureMat);
      stock.position.set(0, -0.015, def.bodyLength * 0.34);
      g.add(stock);
    }
  }

  // Suporte lateral aberto para bullpups (FAMAS / AUG) sem tampar o centro da mira
  if (weaponId === 'famas_fr' || weaponId === 'aug_bullpup') {
    const carryL = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018, recLen * 0.68), darkMetal);
    carryL.position.set(-0.015, bodyH * 0.5 + 0.012, -0.01);
    const carryR = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018, recLen * 0.68), darkMetal);
    carryR.position.set(0.015, bodyH * 0.5 + 0.012, -0.01);
    g.add(carryL, carryR);
  }

  // Cabo (Pistol grip)
  const pistolGrip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.11, 0.055), gripMat);
  pistolGrip.position.set(0, -0.08, def.bodyLength * 0.12);
  pistolGrip.rotation.x = 0.28;
  g.add(pistolGrip);

  // Carregador destacável (helicoidal na Bizon, tambor na JAK12/MG42, traseiro em Bullpup)
  const hasExtMag = attachments.includes('extended_mag');
  const magH = def.category === 'lmg' ? 0.15 : hasExtMag ? 0.22 : 0.14;
  const magW = def.category === 'lmg' ? 0.14 : 0.04;
  let magBaseY = -0.09 - (magH - 0.14) * 0.4;
  let magMesh: THREE.Mesh;

  if (weaponId === 'bizon_pp19') {
    magBaseY = -0.068;
    magMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.26, 10), darkMetal);
    magMesh.rotation.x = Math.PI / 2;
    magMesh.position.set(0, magBaseY, -def.bodyLength * 0.20);
  } else if (weaponId === 'jak12_auto' || weaponId === 'mg42_buzzsaw') {
    magBaseY = -0.105;
    magMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.068, 12), darkMetal);
    magMesh.rotation.x = Math.PI / 2;
    magMesh.position.set(weaponId === 'mg42_buzzsaw' ? -0.06 : 0, magBaseY, -def.bodyLength * 0.06);
  } else {
    magMesh = new THREE.Mesh(new THREE.BoxGeometry(magW, magH, 0.065), darkMetal);
    const magZ = isBullpup ? def.bodyLength * 0.25 : -def.bodyLength * 0.06;
    magMesh.position.set(0, magBaseY, magZ);
    magMesh.rotation.x = -0.14;
  }
  g.add(magMesh);

  // Alça & Massa de Mira de Ferro fina e aberta (rebatida quando houver ótica e oculta na Bizon para visão limpa)
  const opticKind = resolveOpticKind(attachments, def.category, def.id);
  if (weaponId !== 'bizon_pp19') {
    const frontPost = new THREE.Mesh(
      new THREE.BoxGeometry(0.005, opticKind === 'iron' ? 0.016 : 0.009, 0.008),
      darkMetal
    );
    frontPost.position.set(0, bodyH * 0.5 + (opticKind === 'iron' ? 0.015 : 0.009), -recLen * 0.45);
    g.add(frontPost);
    if (opticKind === 'iron') {
      const sightDot = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.0032, 0.0032), sightGlowMat);
      sightDot.position.set(0, bodyH * 0.5 + 0.024, -recLen * 0.45);
      g.add(sightDot);
    }
  }

  // Acessório: Silenciador
  if (attachments.includes('suppressor')) {
    const supp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.19, 12),
      darkMetal
    );
    supp.rotation.x = Math.PI / 2;
    supp.position.set(0, 0.015, -def.bodyLength * 0.28 - def.barrelLength - 0.085);
    g.add(supp);
  }

  // Acessórios Óticos 3D Transparentes e Ocos (Red Dot, 2x, 3x, 4x, 6x, 8x)
  const railTopY = bodyH * 0.5 + 0.012;
  if (opticKind === 'reddot') {
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.011, 0.062), darkMetal);
    mount.position.set(0, railTopY + 0.0055, 0.01);
    const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.032, 0.048), darkMetal);
    frameL.position.set(-0.023, railTopY + 0.026, 0.01);
    const frameR = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.032, 0.048), darkMetal);
    frameR.position.set(0.023, railTopY + 0.026, 0.01);
    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(0.0505, 0.0045, 0.048), darkMetal);
    frameTop.position.set(0, railTopY + 0.043, 0.01);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.041, 0.031), lensGlassMat);
    lens.position.set(0, railTopY + 0.027, -0.008);
    g.add(mount, frameL, frameR, frameTop, lens);
  } else if (opticKind === '2x') {
    // Tubo totalmente oco (openEnded=true) para visão 100% desobstruída pelo centro da mira 2x
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.013, 0.072), darkMetal);
    mount.position.set(0, railTopY + 0.0065, 0.01);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.023, 0.095, 14, 1, true), darkMetalDouble);
    body.rotation.x = Math.PI / 2;
    body.position.set(0, railTopY + 0.028, 0.01);
    const objective = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.025, 0.026, 14, 1, true),
      darkMetalDouble
    );
    objective.rotation.x = Math.PI / 2;
    objective.position.set(0, railTopY + 0.028, -0.046);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.022, 14), lensGlassMat);
    glass.position.set(0, railTopY + 0.028, 0.01);
    g.add(mount, body, objective, glass);
  } else if (opticKind === '3x') {
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.015, 0.088), darkMetal);
    mount.position.set(0, railTopY + 0.0075, 0.005);
    const prism = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.115, 8, 1, true),
      darkMetalDouble
    );
    prism.rotation.x = Math.PI / 2;
    prism.position.set(0, railTopY + 0.032, 0.005);
    const bell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.027, 0.024, 0.035, 12, 1, true),
      darkMetalDouble
    );
    bell.rotation.x = Math.PI / 2;
    bell.position.set(0, railTopY + 0.032, -0.068);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.014, 8), receiverMat);
    turret.position.set(0, railTopY + 0.058, 0.005);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), lensGlassMat);
    glass.position.set(0, railTopY + 0.032, 0.005);
    g.add(mount, prism, bell, turret, glass);
  } else if (opticKind === '4x') {
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.016, 0.105), darkMetal);
    mount.position.set(0, railTopY + 0.008, 0);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.020, 0.16, 12, 1, true), darkMetalDouble);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, railTopY + 0.032, 0);
    const objBell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.022, 0.044, 12, 1, true),
      darkMetalDouble
    );
    objBell.rotation.x = Math.PI / 2;
    objBell.position.set(0, railTopY + 0.032, -0.092);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.016, 8), darkMetal);
    turret.position.set(0, railTopY + 0.056, -0.01);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.018, 12), lensGlassMat);
    glass.position.set(0, railTopY + 0.032, 0.075);
    g.add(mount, tube, objBell, turret, glass);
  } else if (opticKind === '6x' || opticKind === '8x') {
    const is8x = opticKind === '8x';
    const tubeLen = is8x ? 0.28 : 0.23;
    const mountF = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.022, 0.026), darkMetal);
    mountF.position.set(0, railTopY + 0.011, -0.055);
    const mountR = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.022, 0.026), darkMetal);
    mountR.position.set(0, railTopY + 0.011, 0.045);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, tubeLen, 14, 1, true), darkMetalDouble);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, railTopY + 0.034, -0.01);
    const objBell = new THREE.Mesh(
      new THREE.CylinderGeometry(is8x ? 0.034 : 0.030, 0.021, is8x ? 0.075 : 0.055, 14, 1, true),
      darkMetalDouble
    );
    objBell.rotation.x = Math.PI / 2;
    objBell.position.set(0, railTopY + 0.034, -0.01 - tubeLen * 0.5 - (is8x ? 0.034 : 0.024));
    const eyeBell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.023, 0.025, 0.042, 14, 1, true),
      darkMetalDouble
    );
    eyeBell.rotation.x = Math.PI / 2;
    eyeBell.position.set(0, railTopY + 0.034, -0.01 + tubeLen * 0.5 + 0.015);
    const elevTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 10), darkMetal);
    elevTurret.position.set(0, railTopY + 0.06, -0.01);
    const windTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.018, 10), darkMetal);
    windTurret.rotation.z = Math.PI / 2;
    windTurret.position.set(0.024, railTopY + 0.034, -0.01);
    const rearGlass = new THREE.Mesh(new THREE.CircleGeometry(0.02, 12), lensGlassMat);
    rearGlass.position.set(0, railTopY + 0.034, -0.01 + tubeLen * 0.5 + 0.034);
    g.add(mountF, mountR, tube, objBell, eyeBell, elevTurret, windTurret, rearGlass);
  }

  // Acessório: Empunhadura vertical
  if (attachments.includes('grip')) {
    const foregrip = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.1, 8), gripMat);
    foregrip.position.set(0, -0.085, -def.bodyLength * 0.22);
    g.add(foregrip);
  }

  // Acessório: Laser Tático lateral + ponto emissor
  if (attachments.includes('laser_tactical')) {
    const laserBox = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.068), darkMetal);
    laserBox.position.set(bodyW * 0.5 + 0.014, 0.008, -recLen * 0.48 - 0.04);
    const emitter = new THREE.Mesh(new THREE.SphereGeometry(0.004, 6, 6), redDotGlowMat);
    emitter.position.set(bodyW * 0.5 + 0.014, 0.008, -recLen * 0.48 - 0.078);
    g.add(laserBox, emitter);
  }

  g.userData.magMesh = magMesh;
  g.userData.magBaseY = magBaseY;
  g.userData.magBaseRotX = magMesh.rotation.x;
  g.userData.boltMesh = boltMesh;
  g.userData.boltBaseZ = boltBaseZ;
  g.userData.opticKind = opticKind;

  return g;
}

/**
 * Acopla corretamente qualquer arma (fuzil, SMG, sniper, pistola ou faca)
 * dentro da mão direita (luva) de um OperatorRig, com o cano apontado para frente (+Z).
 */
export function attachWeaponToOperatorRig(
  rig: OperatorRig,
  weaponId: string | null,
  attachments: AttachmentType[] = [],
  camo?: { color: number; metalness: number; roughness: number } | null,
  mergeForBot = false
): void {
  while (rig.weaponMount.children.length > 0) {
    rig.weaponMount.remove(rig.weaponMount.children[0]);
  }
  if (!weaponId) {
    rig.weaponMount.visible = false;
    return;
  }
  const def = WEAPONS[weaponId];
  const mesh = createWeaponMesh(weaponId, attachments, camo ?? undefined);
  if (mergeForBot) {
    // Arma de bot não troca pente nem anima peças: achata as ~20 malhas em UMA com cor por
    // vértice (mesma geometria em cache para todos os bots). Corta centenas de draw calls.
    const attKey = attachments.length ? attachments.join('-') : 'none';
    const camoKey = camo ? `${camo.color}_${camo.metalness}_${camo.roughness}` : 'std';
    mergeStaticSubtreeVertexColor(
      mesh,
      [],
      `botweapon_${weaponId}_${attKey}_${camoKey}_${operatorLowDetail ? 1 : 0}`
    );
    mesh.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).castShadow = false;
        (o as THREE.Mesh).receiveShadow = true;
        o.userData.noShadow = true;
      }
    });
  }
  if (def && def.category === 'melee') {
    // Faca tática firme na luva direita com lâmina apontada para frente/baixo pronta para golpe
    mesh.scale.setScalar(1.02);
    mesh.rotation.set(0.18, Math.PI, -0.08);
    mesh.position.set(0, 0.015, 0.055);
  } else if (def && def.category === 'pistol') {
    mesh.scale.setScalar(0.95);
    mesh.rotation.set(0, Math.PI, 0);
    mesh.position.set(0, 0.072, (def.bodyLength || 0.28) * 0.11);
  } else {
    const scale = def && def.category === 'sniper' ? 0.92 : 0.94;
    mesh.scale.setScalar(scale);
    mesh.rotation.set(0, Math.PI, 0);
    // Coloca o pistol grip exatamente dentro da luva direita (0,0,0 do weaponMount)
    mesh.position.set(0, 0.074 * scale, (def ? def.bodyLength : 0.7) * 0.12 * scale);
  }
  rig.weaponMount.add(mesh);
  rig.weaponMount.visible = true;
}

let sharedVehicleMats: {
  metalMaps: ReturnType<typeof createProceduralPBRMaps>;
  tireMat: THREE.MeshLambertMaterial;
  rimMat: THREE.MeshPhongMaterial;
  brakeMat: THREE.MeshLambertMaterial;
  trimMat: THREE.MeshLambertMaterial;
  interiorMat: THREE.MeshLambertMaterial;
  glassMat: THREE.MeshPhongMaterial;
  headlightMat: THREE.MeshBasicMaterial;
  taillightMat: THREE.MeshBasicMaterial;
  amberLightMat: THREE.MeshBasicMaterial;
} | null = null;
const vehicleBodyMatCache = new Map<VehicleType, THREE.MeshPhongMaterial>();

function getSharedVehicleMats() {
  if (!sharedVehicleMats) {
    const metalMaps = createProceduralPBRMaps('weapon_metal', 2, operatorLowDetail);
    const tireMaps = createProceduralPBRMaps('tire_rubber', 2, operatorLowDetail);
    sharedVehicleMats = {
      metalMaps,
      tireMat: new THREE.MeshLambertMaterial({
        color: 0x1e1f22,
        map: tireMaps.map,
      }),
      rimMat: new THREE.MeshPhongMaterial({
        color: 0x9ca3af,
        specular: 0xd1d5db,
        shininess: 65,
      }),
      brakeMat: new THREE.MeshLambertMaterial({
        color: 0x4b5563,
      }),
      trimMat: new THREE.MeshLambertMaterial({
        color: 0x20242b,
      }),
      interiorMat: new THREE.MeshLambertMaterial({
        color: 0x22272f,
      }),
      glassMat: new THREE.MeshPhongMaterial({
        color: 0x1c3d61,
        emissive: 0x0b2239,
        emissiveIntensity: 0.32,
        specular: 0x7dd3fc,
        shininess: 90,
      }),
      headlightMat: new THREE.MeshBasicMaterial({
        color: 0xfef08a,
      }),
      taillightMat: new THREE.MeshBasicMaterial({
        color: 0xef4444,
      }),
      amberLightMat: new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
      }),
    };
  }
  return sharedVehicleMats;
}

function createDetailedWheel(
  radius: number,
  width: number,
  mats: ReturnType<typeof getSharedVehicleMats>
): THREE.Group {
  const wheelGroup = new THREE.Group();

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, mats.tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheelGroup.add(tire);

  const rimRadius = radius * 0.62;
  const rimGeo = new THREE.CylinderGeometry(rimRadius, rimRadius, width * 1.03, 12);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, mats.rimMat);
  wheelGroup.add(rim);

  const discGeo = new THREE.CylinderGeometry(rimRadius * 0.76, rimRadius * 0.76, width * 1.05, 10);
  discGeo.rotateZ(Math.PI / 2);
  const disc = new THREE.Mesh(discGeo, mats.brakeMat);
  wheelGroup.add(disc);

  const spokeGeo = new THREE.BoxGeometry(width * 1.07, rimRadius * 1.72, radius * 0.13);
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.Mesh(spokeGeo, mats.rimMat);
    spoke.rotation.x = (i * Math.PI) / 5;
    wheelGroup.add(spoke);
  }

  const hubGeo = new THREE.CylinderGeometry(radius * 0.18, radius * 0.18, width * 1.12, 8);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, mats.trimMat);
  wheelGroup.add(hub);

  return wheelGroup;
}

/**
 * Funde, por material, todas as malhas estáticas de uma subárvore em uma única geometria,
 * preservando exatamente os mesmos materiais, cores e sombras. Peças animadas (rodas,
 * rotores) ficam de fora: seus grupos continuam intactos e girando.
 *
 * Ganho: um veículo de ~30 peças passa a ~5 draw calls (e ~30 → ~5 no shadow map).
 */
function mergeStaticSubtreeByMaterial(
  root: THREE.Object3D,
  animatedRoots: THREE.Object3D[] = [],
  keepSeparate: THREE.Object3D[] = []
): void {
  const skip = new Set<THREE.Object3D>(animatedRoots);
  const keep = new Set<THREE.Object3D>(keepSeparate);
  const buckets = new Map<THREE.Material, THREE.Mesh[]>();

  root.updateWorldMatrix(true, true);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || mesh === root || Array.isArray(mesh.material) || keep.has(mesh)) return;
    for (let p: THREE.Object3D | null = mesh; p && p !== root; p = p.parent) {
      if (skip.has(p)) return;
    }
    const bucket = buckets.get(mesh.material);
    if (bucket) bucket.push(mesh);
    else buckets.set(mesh.material, [mesh]);
  });

  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  for (const [material, list] of buckets) {
    if (list.length < 2) continue;
    const geos: THREE.BufferGeometry[] = [];
    let cast = false;
    let receive = false;
    for (const mesh of list) {
      const geo = mesh.geometry.clone();
      geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld));
      for (const attr of Object.keys(geo.attributes)) {
        if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') geo.deleteAttribute(attr);
      }
      geos.push(geo);
      cast = cast || mesh.castShadow;
      receive = receive || mesh.receiveShadow;
    }
    const merged = mergeGeometries(geos, false);
    if (!merged) {
      for (const g of geos) g.dispose();
      continue;
    }
    const mergedMesh = new THREE.Mesh(merged, material);
    mergedMesh.castShadow = cast;
    mergedMesh.receiveShadow = receive;
    mergedMesh.name = 'merged_part';
    for (const mesh of list) mesh.parent?.remove(mesh);
    for (const g of geos) g.dispose();
    root.add(mergedMesh);
  }
}

/** Material único (cor por vértice) usado pelas malhas achatadas dos operadores. */
const operatorVertexColorMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.82,
  metalness: 0.1,
});

/**
 * Geometria achatada por paleta/membro. Sem este cache cada um dos 149 bots guardaria
 * a própria cópia (~50 MB); com ele todos os bots da mesma equipe compartilham as malhas.
 */
const operatorRigGeoCache = new Map<string, THREE.BufferGeometry>();

/**
 * Achata o subárvore estático de um membro (pele, tecido, placa, botas, viseira) em UMA
 * malha com cor por vértice. Os membros que articulam continuam separados, então a
 * animação (inclusive o ragdoll) não muda — só o número de draw calls cai.
 */
function mergeStaticSubtreeVertexColor(
  root: THREE.Object3D,
  animatedRoots: THREE.Object3D[] = [],
  cacheKey?: string
): void {
  const skip = new Set<THREE.Object3D>(animatedRoots);
  const meshes: THREE.Mesh[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || mesh === root || Array.isArray(mesh.material)) return;
    for (let p: THREE.Object3D | null = mesh; p && p !== root; p = p.parent) {
      if (skip.has(p)) return;
    }
    meshes.push(mesh);
  });
  if (meshes.length < 2) return;

  const cached = cacheKey ? operatorRigGeoCache.get(cacheKey) : undefined;
  if (cached) {
    const reuse = new THREE.Mesh(cached, operatorVertexColorMat);
    reuse.castShadow = true;
    reuse.receiveShadow = true;
    reuse.name = 'rig_merged';
    for (const mesh of meshes) mesh.parent?.remove(mesh);
    root.add(reuse);
    return;
  }

  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const geos: THREE.BufferGeometry[] = [];
  const m4 = new THREE.Matrix4();
  const tint = new THREE.Color();
  const emissive = new THREE.Color();
  for (const mesh of meshes) {
    const src = mesh.geometry;
    const geo = src.index ? src.toNonIndexed() : src.clone();
    geo.applyMatrix4(m4.multiplyMatrices(invRoot, mesh.matrixWorld));
    const mat = mesh.material as THREE.MeshStandardMaterial;
    tint.setRGB(1, 1, 1);
    if (mat.color) tint.copy(mat.color).convertSRGBToLinear();
    if (mat.emissive && mat.emissive.getHex() !== 0) {
      emissive.copy(mat.emissive).convertSRGBToLinear();
      tint.lerp(emissive, 0.55);
    }
    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tint.r;
      colors[i * 3 + 1] = tint.g;
      colors[i * 3 + 2] = tint.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    for (const attr of Object.keys(geo.attributes)) {
      if (attr !== 'position' && attr !== 'normal' && attr !== 'color') geo.deleteAttribute(attr);
    }
    geos.push(geo);
  }

  const merged = mergeGeometries(geos, false) ?? undefined;
  if (merged && cacheKey) operatorRigGeoCache.set(cacheKey, merged);
  for (const g of geos) g.dispose();
  if (!merged) return;
  const mergedMesh = new THREE.Mesh(merged, operatorVertexColorMat);
  mergedMesh.castShadow = true;
  mergedMesh.receiveShadow = true;
  mergedMesh.name = 'rig_merged';
  for (const mesh of meshes) mesh.parent?.remove(mesh);
  root.add(mergedMesh);
}

/** Constrói veículo composto (Jipe, Buggy, Blindado 6x6, Quadriciclo ou Helicóptero Tático) com pintura metálica e detalhes automotivos 3D */
export function createVehicleModel(type: VehicleType): {
  group: THREE.Group;
  chassisGroup: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheelPivots: THREE.Group[];
  rotors: THREE.Object3D[];
} {
  const group = new THREE.Group();
  const chassisGroup = new THREE.Group();
  group.add(chassisGroup);

  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Group[] = [];
  const rotors: THREE.Object3D[] = [];

  const mats = getSharedVehicleMats();
  const {
    metalMaps,
    trimMat,
    interiorMat,
    glassMat,
    headlightMat,
    taillightMat,
    amberLightMat,
    rimMat,
  } = mats;

  let bodyMat = vehicleBodyMatCache.get(type);
  if (!bodyMat) {
    bodyMat = new THREE.MeshPhongMaterial({
      color:
        type === 'jeep'
          ? 0x42563c
          : type === 'helicopter'
            ? 0x3b4943
            : type === 'buggy'
              ? 0xea580c
              : type === 'armored_suv'
                ? 0x333f4f
                : 0xd97706,
      map: metalMaps.map,
      specular: 0x5c6876,
      shininess: type === 'armored_suv' ? 35 : 62,
    });
    vehicleBodyMatCache.set(type, bodyMat);
  }

  if (type === 'jeep') {
    // Chassi principal e assoalho reforçado
    const underbody = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.24, 4.25), trimMat);
    underbody.position.set(0, 0.52, 0);
    chassisGroup.add(underbody);

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.62, 4.28), bodyMat);
    chassis.position.set(0, 0.84, 0);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    chassisGroup.add(chassis);

    // Capô esculpido com relevo central (power dome) e grade frontal de 7 fendas
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.34, 1.35), bodyMat);
    hood.position.set(0, 1.22, 1.36);
    hood.castShadow = true;
    chassisGroup.add(hood);

    const hoodVent = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.08, 0.88), trimMat);
    hoodVent.position.set(0, 1.41, 1.32);
    chassisGroup.add(hoodVent);

    const grillePanel = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.46, 0.08), trimMat);
    grillePanel.position.set(0, 1.02, 2.13);
    chassisGroup.add(grillePanel);
    for (let s = -3; s <= 3; s++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.32, 0.1), bodyMat);
      slot.position.set(s * 0.21, 1.02, 2.14);
      chassisGroup.add(slot);
    }

    // Para-lamas largos (Wheel arches) e estribos laterais
    [-1.12, 1.12].forEach((sx) => {
      const fArch = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 1.08), trimMat);
      fArch.position.set(sx, 0.98, 1.4);
      const rArch = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 1.08), trimMat);
      rArch.position.set(sx, 0.98, -1.4);
      const sideStep = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 1.65), trimMat);
      sideStep.position.set(sx, 0.46, 0);
      chassisGroup.add(fArch, rArch, sideStep);
    });

    // Cabine fechada com teto rígido, colunas e vidros fumê (oculta ocupantes)
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.88, 2.12), bodyMat);
    cabin.position.set(0, 1.56, -0.32);
    cabin.castShadow = true;
    chassisGroup.add(cabin);

    const hardTop = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.12, 2.18), trimMat);
    hardTop.position.set(0, 2.02, -0.32);
    chassisGroup.add(hardTop);

    // Rack de teto + barra de LED tática
    const roofRack = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.08, 1.55), trimMat);
    roofRack.position.set(0, 2.1, -0.42);
    const roofLed = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.1, 0.1), headlightMat);
    roofLed.position.set(0, 2.1, 0.68);
    chassisGroup.add(roofRack, roofLed);

    // Para-brisa, janelas laterais com divisória e vigia traseira
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.62, 0.08), glassMat);
    windshield.position.set(0, 1.56, 0.74);
    windshield.rotation.x = -0.18;
    chassisGroup.add(windshield);

    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.54, 0.08), glassMat);
    rearGlass.position.set(0, 1.58, -1.39);
    chassisGroup.add(rearGlass);

    [-1.0, 1.0].forEach((sx) => {
      const fWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.54, 0.82), glassMat);
      fWin.position.set(sx, 1.58, 0.16);
      const rWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.54, 0.82), glassMat);
      rWin.position.set(sx, 1.58, -0.82);
      const handle1 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.16), trimMat);
      handle1.position.set(sx * 1.06, 1.08, -0.12);
      const handle2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.16), trimMat);
      handle2.position.set(sx * 1.06, 1.08, -1.05);
      const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.06), trimMat);
      mirrorArm.position.set(sx * 1.12, 1.38, 0.58);
      const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.12), trimMat);
      mirrorHead.position.set(sx * 1.22, 1.42, 0.58);
      chassisGroup.add(fWin, rWin, handle1, handle2, mirrorArm, mirrorHead);
    });

    // Bancos internos e volante visíveis em silhueta através do para-brisa
    [-0.48, 0.48].forEach((sx) => {
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.68, 0.16), interiorMat);
      seatBack.position.set(sx, 1.25, -0.05);
      chassisGroup.add(seatBack);
    });
    const steerWheel = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.03, 8, 14), trimMat);
    steerWheel.position.set(-0.48, 1.32, 0.42);
    steerWheel.rotation.x = 0.45;
    chassisGroup.add(steerWheel);

    // Para-choques dianteiro com quebra-mato (Bull bar) + guincho e traseiro
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.28, 0.28), trimMat);
    frontBumper.position.set(0, 0.56, 2.22);
    const bullBarTop = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.42, 0.12), trimMat);
    bullBarTop.position.set(0, 0.86, 2.32);
    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.26, 0.24), trimMat);
    rearBumper.position.set(0, 0.56, -2.2);
    chassisGroup.add(frontBumper, bullBarTop, rearBumper);

    // Estepe traseiro + galão tático (Jerrycan)
    const spareWheel = createDetailedWheel(0.44, 0.28, mats);
    spareWheel.rotation.y = Math.PI / 2;
    spareWheel.position.set(0.25, 1.18, -2.28);
    const jerryCan = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.46, 0.18), bodyMat);
    jerryCan.position.set(-0.62, 1.16, -2.22);
    chassisGroup.add(spareWheel, jerryCan);

    // Faróis dianteiros redondos + piscas âmbar + lanternas traseiras vermelhas
    [-0.68, 0.68].forEach((lx) => {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 12), headlightMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(lx, 1.04, 2.15);
      const blinker = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.08), amberLightMat);
      blinker.position.set(lx * 1.24, 0.86, 2.15);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.08), taillightMat);
      tl.position.set(lx * 1.32, 1.02, -2.14);
      chassisGroup.add(hl, blinker, tl);
    });

    const wheelOffsets: [number, number, number, boolean][] = [
      [-1.14, 0.48, 1.4, true],
      [1.14, 0.48, 1.4, true],
      [-1.14, 0.48, -1.4, false],
      [1.14, 0.48, -1.4, false],
    ];
    for (const [wx, wy, wz, isFront] of wheelOffsets) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);
      pivot.userData = { baseY: wy, localX: wx, localZ: wz, isFront };
      const w = createDetailedWheel(0.48, 0.36, mats);
      pivot.add(w);
      group.add(pivot);
      wheels.push(w);
      if (isFront) frontWheelPivots.push(pivot);
    }
  } else if (type === 'helicopter') {
    // Fuselagem principal esculpida
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.36, 1.65, 5.25), bodyMat);
    hull.position.set(0, 1.45, 0.2);
    hull.castShadow = true;
    hull.receiveShadow = true;
    chassisGroup.add(hull);

    // Nariz aerodinâmico + torreta FLIR de observação sob o bico
    const noseLower = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.86, 1.62), bodyMat);
    noseLower.position.set(0, 1.05, 3.36);
    noseLower.castShadow = true;
    const flirPod = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), trimMat);
    flirPod.position.set(0, 0.72, 4.18);
    chassisGroup.add(noseLower, flirPod);

    // Cockpit blindado com vidros fumê reflexivos + divisórias estruturais
    const canopyGlass = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.96, 1.52), glassMat);
    canopyGlass.position.set(0, 1.72, 2.95);
    canopyGlass.rotation.x = 0.42;
    const canopyFrame = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.02, 1.56), trimMat);
    canopyFrame.position.set(0, 1.74, 2.96);
    canopyFrame.rotation.x = 0.42;
    chassisGroup.add(canopyGlass, canopyFrame);

    // Assentos de piloto/copiloto e painel no interior da cabine
    [-0.52, 0.52].forEach((sx) => {
      const pilotSeat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.85, 0.55), interiorMat);
      pilotSeat.position.set(sx, 1.32, 2.25);
      chassisGroup.add(pilotSeat);
    });

    // Portas corrediças laterais e janelas táticas
    [-1.19, 1.19].forEach((sx) => {
      const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.64, 2.35), glassMat);
      sideWin.position.set(sx, 1.68, 1.15);
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.38, 1.65), trimMat);
      doorFrame.position.set(sx, 1.38, 0.45);
      chassisGroup.add(sideWin, doorFrame);
    });

    // Bloco superior das turbinas gêmeas com entradas de ar e escapamentos
    const turbineDeck = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.74, 3.45), trimMat);
    turbineDeck.position.set(0, 2.55, -0.1);
    turbineDeck.castShadow = true;
    chassisGroup.add(turbineDeck);

    [-0.95, 0.95].forEach((ex) => {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.3, 2.35, 12), bodyMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(ex, 2.46, -0.35);
      pod.castShadow = true;
      const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.2, 12), interiorMat);
      intake.rotation.x = Math.PI / 2;
      intake.position.set(ex, 2.46, 0.8);
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.35, 10), trimMat);
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.set(ex, 2.48, -1.62);
      chassisGroup.add(pod, intake, exhaust);
    });

    // Asas laterais curtas (Stub wings) + casulos de foguetes decorativos
    const stubWings = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.18, 0.98), bodyMat);
    stubWings.position.set(0, 1.45, -0.25);
    stubWings.castShadow = true;
    chassisGroup.add(stubWings);

    [-1.78, 1.78].forEach((wx) => {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.55), trimMat);
      pylon.position.set(wx, 1.24, -0.25);
      const rocketPod = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.25, 10), trimMat);
      rocketPod.rotation.x = Math.PI / 2;
      rocketPod.position.set(wx, 1.05, -0.2);
      chassisGroup.add(pylon, rocketPod);
    });

    // Esquis de pouso tubulares + travessas
    const skidGeo = new THREE.CylinderGeometry(0.09, 0.09, 4.95, 8);
    skidGeo.rotateX(Math.PI / 2);
    [-1.25, 1.25].forEach((kx) => {
      const skid = new THREE.Mesh(skidGeo, trimMat);
      skid.position.set(kx, 0.1, 0.55);
      chassisGroup.add(skid);
      [-0.85, 1.45].forEach((sz) => {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.65, 0.11), trimMat);
        strut.position.set(kx * 0.86, 0.4, sz);
        strut.rotation.z = kx > 0 ? -0.34 : 0.34;
        chassisGroup.add(strut);
      });
    });

    // Cauda alongada + estabilizador vertical & horizontal
    const tailBoom = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 4.85), bodyMat);
    tailBoom.position.set(0, 1.75, -4.6);
    tailBoom.castShadow = true;
    chassisGroup.add(tailBoom);

    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.88, 1.18), bodyMat);
    tailFin.position.set(0, 2.46, -6.6);
    tailFin.rotation.x = 0.25;
    tailFin.castShadow = true;
    chassisGroup.add(tailFin);

    const tailPlane = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.12, 0.68), trimMat);
    tailPlane.position.set(0, 1.85, -6.2);
    chassisGroup.add(tailPlane);

    // Farol frontal + luz estroboscópica de navegação na cauda
    const noseLight = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.1), headlightMat);
    noseLight.position.set(0, 0.9, 4.15);
    const tailBeacon = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), taillightMat);
    tailBeacon.position.set(0, 3.44, -6.8);
    chassisGroup.add(noseLight, tailBeacon);

    // Rotor Principal (4 pás giratórias no eixo Y)
    const mainRotor = new THREE.Group();
    mainRotor.position.set(0, 3.18, 0.1);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.55, 8), trimMat);
    mast.position.y = -0.22;
    mainRotor.add(mast);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 10), trimMat);
    mainRotor.add(hub);

    const bladeGeo = new THREE.BoxGeometry(0.28, 0.04, 4.8);
    const tipGeo = new THREE.BoxGeometry(0.29, 0.045, 0.45);
    for (let b = 0; b < 4; b++) {
      const arm = new THREE.Group();
      arm.rotation.y = (b * Math.PI) / 2;
      const blade = new THREE.Mesh(bladeGeo, trimMat);
      blade.position.z = 2.55;
      blade.castShadow = true;
      const tip = new THREE.Mesh(tipGeo, amberLightMat);
      tip.position.z = 4.8;
      arm.add(blade, tip);
      mainRotor.add(arm);
    }
    chassisGroup.add(mainRotor);
    rotors.push(mainRotor);

    // Rotor de Cauda (gira no eixo X)
    const tailRotor = new THREE.Group();
    tailRotor.position.set(0.22, 2.75, -6.75);
    const tailHub = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.18, 8), trimMat);
    tailHub.rotation.z = Math.PI / 2;
    tailRotor.add(tailHub);
    const tailBlade1 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.45, 0.14), trimMat);
    const tailBlade2 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.14, 1.45), trimMat);
    tailRotor.add(tailBlade1, tailBlade2);
    chassisGroup.add(tailRotor);
    rotors.push(tailRotor);
  } else if (type === 'buggy') {
    // Chassi tubular de rali + carenagem agressiva
    const floorPan = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.32, 3.68), bodyMat);
    floorPan.position.set(0, 0.62, 0);
    floorPan.castShadow = true;
    chassisGroup.add(floorPan);

    const sidePodsL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.44, 1.75), bodyMat);
    sidePodsL.position.set(-0.84, 0.86, -0.08);
    const sidePodsR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.44, 1.75), bodyMat);
    sidePodsR.position.set(0.84, 0.86, -0.08);
    chassisGroup.add(sidePodsL, sidePodsR);

    const nosePanel = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.28, 1.25), bodyMat);
    nosePanel.position.set(0, 0.88, 1.28);
    nosePanel.rotation.x = 0.18;
    chassisGroup.add(nosePanel);

    const skidPlate = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.36, 0.28), rimMat);
    skidPlate.position.set(0, 0.58, 1.9);
    skidPlate.rotation.x = -0.35;
    chassisGroup.add(skidPlate);

    // Bancos concha de competição + volante esportivo
    [-0.4, 0.4].forEach((sx) => {
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.14), interiorMat);
      seatBack.position.set(sx, 1.08, -0.32);
      seatBack.rotation.x = -0.14;
      const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.48), interiorMat);
      seatBase.position.set(sx, 0.76, -0.12);
      chassisGroup.add(seatBack, seatBase);
    });
    const steerWheel = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.028, 8, 14), trimMat);
    steerWheel.position.set(-0.4, 1.16, 0.35);
    steerWheel.rotation.x = 0.38;
    chassisGroup.add(steerWheel);

    // Gaiola fechada com para-brisa tático e telas laterais
    const barGeo = new THREE.CylinderGeometry(0.052, 0.052, 1.18, 8);
    [
      [-0.78, 1.32, 0.55, -0.35],
      [0.78, 1.32, 0.55, -0.35],
      [-0.78, 1.35, -0.85, 0.25],
      [0.78, 1.35, -0.85, 0.25],
    ].forEach(([bx, by, bz, rx]) => {
      const b = new THREE.Mesh(barGeo, trimMat);
      b.position.set(bx, by, bz);
      b.rotation.x = rx;
      chassisGroup.add(b);
    });

    const buggyWindshield = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.62, 0.06), glassMat);
    buggyWindshield.position.set(0, 1.35, 0.58);
    buggyWindshield.rotation.x = -0.36;
    const roofFrame = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.1, 1.38), trimMat);
    roofFrame.position.set(0, 1.84, -0.15);
    const roofIntake = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.58), bodyMat);
    roofIntake.position.set(0, 1.92, -0.32);
    chassisGroup.add(buggyWindshield, roofFrame, roofIntake);

    // Motor traseiro V6 com amortecedores aparentes, aerofólio e ponteiras duplas de escapamento
    const engineBay = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.54, 1.02), trimMat);
    engineBay.position.set(0, 0.94, -1.28);
    engineBay.castShadow = true;
    const spoilerWing = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.08, 0.36), bodyMat);
    spoilerWing.position.set(0, 1.72, -1.52);
    spoilerWing.rotation.x = 0.18;
    chassisGroup.add(engineBay, spoilerWing);

    [-0.52, 0.52].forEach((sx) => {
      const shock = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.68, 8), amberLightMat);
      shock.position.set(sx, 0.92, -1.32);
      shock.rotation.z = sx > 0 ? 0.28 : -0.28;
      const exhaustPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.42, 8), rimMat);
      exhaustPipe.rotation.x = Math.PI / 2;
      exhaustPipe.position.set(sx * 0.76, 0.88, -1.86);
      const tailLed = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.08), taillightMat);
      tailLed.position.set(sx, 1.14, -1.8);
      chassisGroup.add(shock, exhaustPipe, tailLed);
    });

    const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.12, 0.12), headlightMat);
    lightBar.position.set(0, 1.92, 0.46);
    chassisGroup.add(lightBar);
    [-0.48, 0.48].forEach((lx) => {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.08), headlightMat);
      hl.position.set(lx, 0.86, 1.88);
      chassisGroup.add(hl);
    });

    const wheelOffsets: [number, number, number, boolean][] = [
      [-1.04, 0.46, 1.32, true],
      [1.04, 0.46, 1.32, true],
      [-1.1, 0.48, -1.28, false],
      [1.1, 0.48, -1.28, false],
    ];
    for (const [wx, wy, wz, isFront] of wheelOffsets) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);
      pivot.userData = { baseY: wy, localX: wx, localZ: wz, isFront };
      const w = createDetailedWheel(isFront ? 0.46 : 0.48, isFront ? 0.33 : 0.38, mats);
      pivot.add(w);
      group.add(pivot);
      wheels.push(w);
      if (isFront) frontWheelPivots.push(pivot);
    }
  } else if (type === 'armored_suv') {
    // Blindado Tático 6x6 estilo APC com blindagem inclinada, seteiras e torreta superior
    const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(2.46, 0.86, 5.18), bodyMat);
    lowerHull.position.set(0, 0.96, 0);
    lowerHull.castShadow = true;
    lowerHull.receiveShadow = true;
    chassisGroup.add(lowerHull);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.46, 1.48), bodyMat);
    hood.position.set(0, 1.48, 1.65);
    hood.castShadow = true;
    const armorGrille = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.52, 0.12), trimMat);
    armorGrille.position.set(0, 1.18, 2.58);
    chassisGroup.add(hood, armorGrille);

    const armoredCabin = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.98, 2.98), bodyMat);
    armoredCabin.position.set(0, 1.84, -0.55);
    armoredCabin.castShadow = true;
    chassisGroup.add(armoredCabin);

    // Para-brisa blindado bipartido + janelas laterais balísticas
    [-0.52, 0.52].forEach((vx) => {
      const viewport = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.38, 0.1), glassMat);
      viewport.position.set(vx, 1.88, 0.96);
      viewport.rotation.x = -0.18;
      chassisGroup.add(viewport);
    });

    [-1.16, 1.16].forEach((sx) => {
      for (const wz of [0.18, -0.82]) {
        const sidePort = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.62), glassMat);
        sidePort.position.set(sx, 1.9, wz);
        chassisGroup.add(sidePort);
      }
      const sideArmorPlate = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.52, 4.4), trimMat);
      sideArmorPlate.position.set(sx, 1.12, -0.2);
      chassisGroup.add(sideArmorPlate);
    });

    // Ariete frontal pesado (Ram bar) + para-choque traseiro com escotilha
    const bullBar = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.62, 0.36), trimMat);
    bullBar.position.set(0, 0.86, 2.68);
    const rearDoor = new THREE.Mesh(new THREE.BoxGeometry(1.52, 1.24, 0.14), trimMat);
    rearDoor.position.set(0, 1.54, -2.06);
    chassisGroup.add(bullBar, rearDoor);

    // Torreta superior com escudo balístico e metralhadora pesada .50
    const turretRing = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.74, 0.26, 12), trimMat);
    turretRing.position.set(0, 2.42, -0.35);
    const gunShield = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.44, 0.12), bodyMat);
    gunShield.position.set(0, 2.68, 0.18);
    const heavyGunBody = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.68), trimMat);
    heavyGunBody.position.set(0, 2.64, 0.05);
    const heavyGunBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 8), trimMat);
    heavyGunBarrel.rotation.x = Math.PI / 2;
    heavyGunBarrel.position.set(0, 2.66, 0.72);
    chassisGroup.add(turretRing, gunShield, heavyGunBody, heavyGunBarrel);

    [-0.84, 0.84].forEach((lx) => {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.2, 0.1), headlightMat);
      hl.position.set(lx, 1.18, 2.6);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.1), taillightMat);
      tl.position.set(lx * 1.15, 1.16, -2.58);
      chassisGroup.add(hl, tl);
    });

    const wheelOffsets: [number, number, number, boolean][] = [
      [-1.3, 0.54, 1.75, true],
      [1.3, 0.54, 1.75, true],
      [-1.3, 0.54, -0.45, false],
      [1.3, 0.54, -0.45, false],
      [-1.3, 0.54, -1.85, false],
      [1.3, 0.54, -1.85, false],
    ];
    for (const [wx, wy, wz, isFront] of wheelOffsets) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);
      pivot.userData = { baseY: wy, localX: wx, localZ: wz, isFront };
      const w = createDetailedWheel(0.54, 0.42, mats);
      pivot.add(w);
      group.add(pivot);
      wheels.push(w);
      if (isFront) frontWheelPivots.push(pivot);
    }
  } else {
    // Quadriciclo Tático ATV com carenagem, para-lamas, racks de carga e guidão completo
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.44, 2.24), bodyMat);
    frame.position.set(0, 0.62, 0);
    frame.castShadow = true;
    chassisGroup.add(frame);

    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.36, 0.75), trimMat);
    engineBlock.position.set(0, 0.48, 0.05);
    chassisGroup.add(engineBlock);

    [-0.58, 0.58].forEach((sx) => {
      const fFender = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.68), bodyMat);
      fFender.position.set(sx, 0.76, 0.78);
      const rFender = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.68), bodyMat);
      rFender.position.set(sx, 0.78, -0.78);
      const footRest = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, 0.54), trimMat);
      footRest.position.set(sx, 0.38, -0.05);
      chassisGroup.add(fFender, rFender, footRest);
    });

    const frontRack = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.06, 0.46), trimMat);
    frontRack.position.set(0, 0.88, 0.84);
    const rearRack = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.06, 0.48), trimMat);
    rearRack.position.set(0, 0.92, -0.88);
    chassisGroup.add(frontRack, rearRack);

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.24, 0.96), interiorMat);
    seat.position.set(0, 0.94, -0.22);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.26, 0.14), interiorMat);
    backrest.position.set(0, 1.12, -0.66);
    chassisGroup.add(seat, backrest);

    const steerStem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.42, 8), trimMat);
    steerStem.position.set(0, 1.0, 0.54);
    steerStem.rotation.x = -0.24;
    const handlebar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.06), trimMat);
    handlebar.position.set(0, 1.18, 0.58);
    chassisGroup.add(steerStem, handlebar);

    [-0.26, 0.26].forEach((lx) => {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.08), headlightMat);
      hl.position.set(lx, 0.84, 1.13);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.08), taillightMat);
      tl.position.set(lx, 0.84, -1.13);
      chassisGroup.add(hl, tl);
    });

    const wheelOffsets: [number, number, number, boolean][] = [
      [-0.68, 0.36, 0.82, true],
      [0.68, 0.36, 0.82, true],
      [-0.68, 0.36, -0.82, false],
      [0.68, 0.36, -0.82, false],
    ];
    for (const [wx, wy, wz, isFront] of wheelOffsets) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);
      pivot.userData = { baseY: wy, localX: wx, localZ: wz, isFront };
      const w = createDetailedWheel(0.36, 0.28, mats);
      pivot.add(w);
      group.add(pivot);
      wheels.push(w);
      if (isFront) frontWheelPivots.push(pivot);
    }
  }

  // Batch estático: chassis inteiro por material + cada roda por material.
  // Rotores e rodas continuam em seus grupos para as animações de giro/suspensão.
  mergeStaticSubtreeByMaterial(chassisGroup, rotors);
  for (let i = 0; i < wheels.length; i++) {
    mergeStaticSubtreeByMaterial(wheels[i]);
  }

  return { group, chassisGroup, wheels, frontWheelPivots, rotors };
}

/** Constrói o Avião C-130 de salto inicial */
export function createDropPlaneModel(): { group: THREE.Group; propellers: THREE.Object3D[] } {
  const group = new THREE.Group();
  const propellers: THREE.Object3D[] = [];

  const hullMat = new THREE.MeshLambertMaterial({ color: 0x455045 });
  const accentMat = new THREE.MeshLambertMaterial({ color: 0x28303b });
  const glassMat = new THREE.MeshLambertMaterial({
    color: 0x162542,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.35,
  });
  const warningMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b });

  // Fuselagem tática principal
  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.4, 25, 16), hullMat);
  fuselage.rotation.x = Math.PI / 2;
  group.add(fuselage);

  // Nariz aerodinâmico
  const nose = new THREE.Mesh(new THREE.ConeGeometry(2.7, 5.5, 16), accentMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 15;
  group.add(nose);

  // Cabine / Janelas do cockpit com vidro brilhante
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.9, 2.2), glassMat);
  cockpit.position.set(0, 1.2, 13.2);
  cockpit.rotation.x = -0.15;
  group.add(cockpit);

  // Rampas / Portas traseiras de carga
  const ramp = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.2, 3.5), accentMat);
  ramp.position.set(0, -0.2, -12.2);
  group.add(ramp);

  // Asas principais robustas
  const wings = new THREE.Mesh(new THREE.BoxGeometry(36, 0.7, 5.6), hullMat);
  wings.position.set(0, 1.9, 1);
  group.add(wings);

  // Luzes de navegação nas pontas das asas (Vermelha esquerda, Verde direita)
  const leftLight = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  leftLight.position.set(-18, 1.9, 1);
  group.add(leftLight);

  const rightLight = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial({ color: 0x10b981 }));
  rightLight.position.set(18, 1.9, 1);
  group.add(rightLight);

  // Cauda em T (Estabilizador vertical e horizontal)
  const tailV = new THREE.Mesh(new THREE.BoxGeometry(0.65, 7.2, 4.8), accentMat);
  tailV.position.set(0, 4.5, -11.2);
  group.add(tailV);

  const tailH = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.5, 3.2), hullMat);
  tailH.position.set(0, 2.2, -11.5);
  group.add(tailH);

  // 4 Nacelles de motores turboélice com hélices cruzadas de 4 pás
  const propMat = new THREE.MeshLambertMaterial({ color: 0x1a2230 });
  [-11.5, -6.0, 6.0, 11.5].forEach((px) => {
    const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.6, 3.0, 10), accentMat);
    nac.rotation.x = Math.PI / 2;
    nac.position.set(px, 1.4, 3.4);
    group.add(nac);

    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.2, 8), warningMat);
    spinner.rotation.x = Math.PI / 2;
    spinner.position.set(px, 1.4, 5.0);
    group.add(spinner);

    const propGroup = new THREE.Group();
    propGroup.position.set(px, 1.4, 4.8);
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.28, 0.08), propMat);
    const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.2, 0.08), propMat);
    propGroup.add(blade1);
    propGroup.add(blade2);
    group.add(propGroup);
    propellers.push(propGroup);
  });

  return { group, propellers };
}

let sharedChestAssets: {
  airdropCrateGeo: THREE.BoxGeometry;
  airdropStripeGeo: THREE.BoxGeometry;
  airdropBeaconGeo: THREE.CylinderGeometry;
  deathboxGeo: THREE.BoxGeometry;
  deathboxTrimGeo: THREE.BoxGeometry;
  chestBaseGeo: THREE.BoxGeometry;
  chestLidGeo: THREE.BoxGeometry;
  chestTrimGeo: THREE.BoxGeometry;
  airdropCrateMat: THREE.MeshLambertMaterial;
  airdropStripeMat: THREE.MeshBasicMaterial;
  airdropBeaconMat: THREE.MeshBasicMaterial;
  deathboxMat: THREE.MeshLambertMaterial;
  deathboxTrimMat: THREE.MeshBasicMaterial;
  chestBaseMat: THREE.MeshLambertMaterial;
  rarityTrimMats: Map<Rarity, THREE.MeshBasicMaterial>;
} | null = null;

function getSharedChestAssets() {
  if (!sharedChestAssets) {
    const metalMaps = createProceduralPBRMaps('metal', 2, operatorLowDetail);
    sharedChestAssets = {
      airdropCrateGeo: new THREE.BoxGeometry(1.7, 1.4, 1.7),
      airdropStripeGeo: new THREE.BoxGeometry(1.76, 0.26, 1.76),
      airdropBeaconGeo: new THREE.CylinderGeometry(0.12, 0.12, 22, 6),
      deathboxGeo: new THREE.BoxGeometry(0.95, 0.52, 0.68),
      deathboxTrimGeo: new THREE.BoxGeometry(0.98, 0.08, 0.71),
      chestBaseGeo: new THREE.BoxGeometry(1.15, 0.55, 0.72),
      chestLidGeo: new THREE.BoxGeometry(1.16, 0.11, 0.74),
      chestTrimGeo: new THREE.BoxGeometry(1.19, 0.1, 0.76),
      airdropCrateMat: new THREE.MeshLambertMaterial({ color: 0x445840, map: metalMaps.map }),
      airdropStripeMat: new THREE.MeshBasicMaterial({ color: 0xf59e0b }),
      airdropBeaconMat: new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.35 }),
      deathboxMat: new THREE.MeshLambertMaterial({ color: 0x2c3038 }),
      deathboxTrimMat: new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
      chestBaseMat: new THREE.MeshLambertMaterial({ color: 0x2d323c }),
      rarityTrimMats: new Map(),
    };
  }
  return sharedChestAssets;
}

/** Constrói Baú de Loot ou Caixa de Suprimento (Airdrop) com geometrias e materiais 100% compartilhados */
export function createChestModel(type: 'chest' | 'airdrop' | 'deathbox', rarity: Rarity): THREE.Group {
  const g = new THREE.Group();
  const assets = getSharedChestAssets();

  if (type === 'airdrop') {
    const crate = new THREE.Mesh(assets.airdropCrateGeo, assets.airdropCrateMat);
    crate.position.y = 0.7;
    crate.castShadow = true;
    g.add(crate);

    const stripe = new THREE.Mesh(assets.airdropStripeGeo, assets.airdropStripeMat);
    stripe.position.y = 1.05;
    g.add(stripe);

    const beacon = new THREE.Mesh(assets.airdropBeaconGeo, assets.airdropBeaconMat);
    beacon.position.y = 11;
    g.add(beacon);
    return g;
  }

  if (type === 'deathbox') {
    const box = new THREE.Mesh(assets.deathboxGeo, assets.deathboxMat);
    box.position.y = 0.26;
    box.castShadow = true;
    g.add(box);

    const trim = new THREE.Mesh(assets.deathboxTrimGeo, assets.deathboxTrimMat);
    trim.position.y = 0.48;
    g.add(trim);
    return g;
  }

  const base = new THREE.Mesh(assets.chestBaseGeo, assets.chestBaseMat);
  base.position.y = 0.275;
  base.castShadow = true;
  g.add(base);

  let trimMat = assets.rarityTrimMats.get(rarity);
  if (!trimMat) {
    trimMat = new THREE.MeshBasicMaterial({ color: RARITY_COLORS[rarity].num });
    assets.rarityTrimMats.set(rarity, trimMat);
  }
  const glowTrim = new THREE.Mesh(assets.chestTrimGeo, trimMat);
  glowTrim.position.y = 0.52;
  g.add(glowTrim);

  // Tampa com dobradiça própria: cada baú abre (e fecha) de forma independente
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, 0.575, -0.37);
  const lid = new THREE.Mesh(assets.chestLidGeo, assets.chestBaseMat);
  lid.position.z = 0.37;
  lid.castShadow = true;
  lidPivot.add(lid);
  g.add(lidPivot);
  g.userData.lid = lidPivot;

  return g;
}

// ============================================================================
// SISTEMA DE LOOT 3D COM TEXTURAS PROCEDURAIS INDIVIDUAIS POR ITEM (CACHED)
// ============================================================================

const lootTexCache = new Map<string, THREE.CanvasTexture>();
const lootMatCache = new Map<string, THREE.MeshLambertMaterial>();
const lootGeoCache = new Map<string, THREE.BufferGeometry>();

function getLootGeo(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let geo = lootGeoCache.get(key);
  if (!geo) {
    geo = factory();
    lootGeoCache.set(key, geo);
  }
  return geo;
}

function getLootTex(key: string, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const existing = lootTexCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  applyTextureQuality(tex, 8);
  lootTexCache.set(key, tex);
  return tex;
}

/** Libera texturas, materiais e geometrias do loot (chamado no dispose do motor). */
export function disposeLootAssetCaches(): void {
  lootTexCache.forEach((tex) => tex.dispose());
  lootTexCache.clear();
  lootMatCache.forEach((mat) => mat.dispose());
  lootMatCache.clear();
  lootGeoCache.forEach((geo) => geo.dispose());
  lootGeoCache.clear();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function getLootMatLazy(
  key: string,
  factory: () => THREE.MeshStandardMaterialParameters
): THREE.MeshLambertMaterial {
  let mat = lootMatCache.get(key);
  if (!mat) {
    const p = factory();
    // Só envia parâmetros realmente definidos: evita warnings do THREE e recompilação de material
    const params: THREE.MeshLambertMaterialParameters = {
      color: p.color !== undefined ? p.color : 0xffffff,
    };
    if (p.map) params.map = p.map;
    if (p.emissive !== undefined) params.emissive = p.emissive;
    if (p.emissiveIntensity !== undefined) params.emissiveIntensity = p.emissiveIntensity;
    if (p.transparent !== undefined) params.transparent = p.transparent;
    if (p.opacity !== undefined) params.opacity = p.opacity;
    if (p.side !== undefined) params.side = p.side;
    mat = new THREE.MeshLambertMaterial(params);
    lootMatCache.set(key, mat);
  }
  return mat;
}

function getAmmoMaterialSafe(ammoType: AmmoType): THREE.MeshLambertMaterial {
  return getLootMatLazy(`ammo_${ammoType}`, () => {
    const cfg: Record<AmmoType, { bg: string; stripe: string; label: string; sub: string }> = {
      '9mm': { bg: '#262b33', stripe: '#f59e0b', label: '9MM', sub: 'PARABELLUM' },
      '556': { bg: '#2c3a27', stripe: '#84cc16', label: '5.56', sub: 'NATO FMJ' },
      '762': { bg: '#3b2e21', stripe: '#ea580c', label: '7.62', sub: 'AP CORE' },
      '12g': { bg: '#3f1e1e', stripe: '#ef4444', label: '12G', sub: 'BUCKSHOT' },
      '50cal': { bg: '#1e2430', stripe: '#eab308', label: '.50', sub: 'BMG MATCH' },
      rocket: { bg: '#33291f', stripe: '#dc2626', label: 'RPG', sub: 'ANTI-TANK' },
      '40mm': { bg: '#2c2a1f', stripe: '#f59e0b', label: '40MM', sub: 'HE GRENADE' },
    };
    const c = cfg[ammoType] || cfg['556'];
    const tex = getLootTex(`tex_ammo_${ammoType}`, (ctx) => {
      ctx.fillStyle = c.bg;
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 6;
      ctx.strokeRect(5, 5, 118, 118);
      ctx.fillStyle = c.stripe;
      ctx.fillRect(0, 18, 128, 22);
      ctx.fillStyle = '#090b0e';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(c.sub, 64, 34);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 38px sans-serif';
      ctx.fillText(c.label, 64, 86);
      ctx.fillStyle = c.stripe;
      for (let k = 0; k < 5; k++) {
        ctx.fillRect(22 + k * 19, 98, 10, 18);
      }
    });
    return { map: tex, roughness: 0.45, metalness: 0.35 };
  });
}

function getConsumableMaterial(cType: ConsumableType): THREE.MeshLambertMaterial {
  return getLootMatLazy(`cons_${cType}`, () => {
    const tex = getLootTex(`tex_cons_${cType}`, (ctx) => {
      if (cType === 'bandage') {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(0, 0, 128, 18);
        ctx.fillRect(0, 110, 128, 18);
        ctx.fillRect(54, 34, 20, 60);
        ctx.fillRect(34, 54, 60, 20);
      } else if (cType === 'medkit') {
        ctx.fillStyle = '#b91c1c';
        ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = '#fca5a5';
        ctx.lineWidth = 6;
        ctx.strokeRect(6, 6, 116, 116);
        ctx.fillStyle = '#ffffff';
        drawRoundedRect(ctx, 26, 26, 76, 76, 12);
        ctx.fill();
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(54, 36, 20, 56);
        ctx.fillRect(36, 54, 56, 20);
      } else if (cType === 'armor_plate') {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, 128, 128);
        // Trama balística kevlar
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 4;
        for (let i = -128; i < 256; i += 16) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + 128, 128);
          ctx.stroke();
        }
        // Emblema escudo ciano
        ctx.fillStyle = '#0284c7';
        ctx.beginPath();
        ctx.moveTo(64, 20);
        ctx.lineTo(104, 36);
        ctx.lineTo(96, 86);
        ctx.lineTo(64, 110);
        ctx.lineTo(32, 86);
        ctx.lineTo(24, 36);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.fillStyle = '#e0f2fe';
        ctx.font = 'bold 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('ARMOR', 64, 72);
      } else if (cType === 'self_revive') {
        ctx.fillStyle = '#1e1b4b';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#eab308';
        ctx.fillRect(0, 0, 128, 20);
        ctx.fillRect(0, 108, 128, 20);
        // Raio AED dourado/ciano
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.moveTo(74, 26);
        ctx.lineTo(40, 68);
        ctx.lineTo(62, 68);
        ctx.lineTo(50, 102);
        ctx.lineTo(90, 56);
        ctx.lineTo(66, 56);
        ctx.closePath();
        ctx.fill();
      } else if (cType === 'stim') {
        ctx.fillStyle = '#064e3b';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#10b981';
        ctx.fillRect(10, 14, 108, 100);
        ctx.fillStyle = '#ecfdf5';
        ctx.fillRect(54, 24, 20, 44);
        ctx.fillRect(42, 36, 44, 20);
        ctx.fillStyle = '#022c22';
        ctx.font = 'bold 24px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('STIM', 64, 98);
      } else if (cType === 'adrenaline') {
        ctx.fillStyle = '#451a03';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(10, 10, 108, 108);
        ctx.fillStyle = '#1c1917';
        ctx.beginPath();
        ctx.moveTo(72, 20);
        ctx.lineTo(42, 66);
        ctx.lineTo(62, 66);
        ctx.lineTo(52, 104);
        ctx.lineTo(88, 56);
        ctx.lineTo(66, 56);
        ctx.closePath();
        ctx.fill();
      } else if (cType === 'meat_bone') {
        // Carne crua com osso
        ctx.fillStyle = '#7f1d1d';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#b91c1c';
        drawRoundedRect(ctx, 20, 30, 88, 68, 22);
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        drawRoundedRect(ctx, 32, 40, 38, 22, 10);
        ctx.fill();
        ctx.fillStyle = '#f1e7d0';
        ctx.fillRect(58, 58, 52, 12);
        ctx.beginPath();
        ctx.arc(60, 52, 9, 0, Math.PI * 2);
        ctx.arc(60, 76, 9, 0, Math.PI * 2);
        ctx.arc(112, 52, 9, 0, Math.PI * 2);
        ctx.arc(112, 76, 9, 0, Math.PI * 2);
        ctx.fill();
      } else if (cType === 'extra_armor_vest') {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 7;
        ctx.strokeRect(5, 5, 118, 118);
        // Colete balístico pesado em dourado/ciano
        ctx.fillStyle = '#1e293b';
        drawRoundedRect(ctx, 26, 22, 76, 84, 10);
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(36, 40, 56, 28);
        ctx.fillStyle = '#fef3c7';
        ctx.font = 'bold 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('+50 MAX', 64, 94);
      } else {
        // repair_kit
        ctx.fillStyle = '#334155';
        ctx.fillRect(0, 0, 128, 128);
        // Listras amarelas/pretas de oficina
        for (let i = -32; i < 160; i += 24) {
          ctx.fillStyle = '#eab308';
          ctx.beginPath();
          ctx.moveTo(i, 100);
          ctx.lineTo(i + 12, 100);
          ctx.lineTo(i + 24, 128);
          ctx.lineTo(i + 12, 128);
          ctx.closePath();
          ctx.fill();
        }
        // Chave inglesa estilizada
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 14;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(36, 84);
        ctx.lineTo(86, 34);
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.arc(88, 32, 10, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    return {
      map: tex,
      roughness: cType === 'armor_plate' || cType === 'extra_armor_vest' ? 0.35 : 0.45,
      metalness: cType === 'repair_kit' || cType === 'armor_plate' || cType === 'extra_armor_vest' ? 0.48 : 0.15,
    };
  });
}

function getGrenadeMaterial(gType: GrenadeType): THREE.MeshLambertMaterial {
  return getLootMatLazy(`gren_${gType}`, () => {
    const tex = getLootTex(`tex_gren_${gType}`, (ctx) => {
      if (gType === 'frag') {
        ctx.fillStyle = '#3f5228';
        ctx.fillRect(0, 0, 128, 128);
        // Grade segmentada de granada abacaxi
        ctx.strokeStyle = '#1f2b12';
        ctx.lineWidth = 5;
        for (let p = 0; p <= 128; p += 26) {
          ctx.beginPath();
          ctx.moveTo(p, 0);
          ctx.lineTo(p, 128);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, p);
          ctx.lineTo(128, p);
          ctx.stroke();
        }
        ctx.fillStyle = '#facc15';
        ctx.fillRect(0, 46, 128, 14);
      } else if (gType === 'smoke') {
        ctx.fillStyle = '#475569';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(0, 38, 128, 48);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 26px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('SMOKE', 64, 71);
      } else if (gType === 'flashbang') {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(0, 26, 128, 22);
        ctx.fillRect(0, 80, 128, 22);
        // Furos metálicos do corpo
        ctx.fillStyle = '#94a3b8';
        for (let x = 22; x <= 106; x += 28) {
          ctx.beginPath();
          ctx.arc(x, 64, 7, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // molotov: garrafa âmbar com líquido flamejante
        ctx.fillStyle = '#7c2d12';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#f97316';
        ctx.fillRect(0, 56, 128, 72);
        // Rótulo de chama
        ctx.fillStyle = '#fef3c7';
        drawRoundedRect(ctx, 22, 34, 84, 58, 8);
        ctx.fill();
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.moveTo(64, 42);
        ctx.quadraticCurveTo(86, 68, 64, 84);
        ctx.quadraticCurveTo(42, 68, 64, 42);
        ctx.fill();
      }
    });
    return {
      map: tex,
      roughness: gType === 'molotov' ? 0.18 : 0.42,
      metalness: gType === 'molotov' ? 0.1 : 0.48,
    };
  });
}

function getAttachmentMaterial(attType: AttachmentType): THREE.MeshLambertMaterial {
  return getLootMatLazy(`att_${attType}`, () => {
    const tex = getLootTex(`tex_att_${attType}`, (ctx) => {
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, 128, 128);
      if (attType.startsWith('optic_')) {
        const label =
          attType === 'optic_reddot'
            ? '1X'
            : attType.replace('optic_', '').toUpperCase();
        ctx.strokeStyle = '#a855f7';
        ctx.lineWidth = 6;
        ctx.strokeRect(8, 8, 112, 112);
        ctx.fillStyle = '#7e22ce';
        ctx.fillRect(10, 14, 108, 28);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 42px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, 64, 92);
      } else if (attType === 'suppressor') {
        ctx.fillStyle = '#27272a';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#3f3f46';
        for (let y = 10; y < 120; y += 16) {
          ctx.fillRect(0, y, 128, 7);
        }
      } else if (attType === 'extended_mag') {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, 128, 128);
        // Janela com cartuchos dourados visíveis
        ctx.fillStyle = '#09090b';
        ctx.fillRect(36, 18, 56, 92);
        ctx.fillStyle = '#fbbf24';
        for (let y = 26; y < 104; y += 14) {
          ctx.fillRect(44, y, 40, 8);
        }
      } else if (attType === 'laser_tactical') {
        ctx.fillStyle = '#292524';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(0, 18, 128, 22);
        ctx.fillStyle = '#facc15';
        ctx.font = 'bold 20px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('PEQ-15', 64, 78);
      } else if (attType === 'tactical_stock') {
        ctx.fillStyle = '#27272a';
        ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = '#52525b';
        ctx.lineWidth = 6;
        for (let y = 12; y < 128; y += 20) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(128, y);
          ctx.stroke();
        }
      } else {
        // grip
        ctx.fillStyle = '#18181b';
        ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = '#3f3f46';
        ctx.lineWidth = 5;
        for (let i = -64; i < 192; i += 16) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + 64, 128);
          ctx.stroke();
        }
      }
    });
    return { map: tex, roughness: 0.36, metalness: 0.58 };
  });
}

/** Cria o modelo 3D detalhado e com textura individual de cada item de loot (sem alocar por instância) */
export function createLootItemMesh(spec: {
  kind: 'ammo' | 'consumable' | 'grenade' | 'attachment' | 'cash';
  ammoType?: AmmoType;
  consumableType?: ConsumableType;
  grenadeType?: GrenadeType;
  attachmentType?: AttachmentType;
}): THREE.Group {
  const g = new THREE.Group();

  const metalMat = getLootMatLazy('shared_metal', () => ({
    color: 0x94a3b8,
    roughness: 0.32,
    metalness: 0.82,
  }));
  const darkMat = getLootMatLazy('shared_dark', () => ({
    color: 0x18181b,
    roughness: 0.52,
    metalness: 0.45,
  }));
  const brassMat = getLootMatLazy('shared_brass', () => ({
    color: 0xf59e0b,
    roughness: 0.25,
    metalness: 0.88,
  }));
  const clothMat = getLootMatLazy('shared_cloth', () => ({
    color: 0xf1f5f9,
    roughness: 0.88,
    metalness: 0.02,
  }));

  if (spec.kind === 'cash') {
    const cashMat = getLootMatLazy('cash_bundle', () => {
      const tex = getLootTex('tex_cash_bundle', (ctx) => {
        ctx.fillStyle = '#15803d';
        ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = '#86efac';
        ctx.lineWidth = 6;
        ctx.strokeRect(8, 8, 112, 112);
        ctx.fillStyle = '#166534';
        ctx.beginPath();
        ctx.arc(64, 64, 30, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#dcfce7';
        ctx.font = 'bold 34px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('R$', 64, 66);
      });
      return {
        map: tex,
        emissive: 0x16a34a,
        emissiveIntensity: 0.22,
        roughness: 0.55,
        metalness: 0.08,
      };
    });

    const stackBottom = new THREE.Mesh(
      getLootGeo('cash_stack_a', () => new THREE.BoxGeometry(0.46, 0.14, 0.26)),
      cashMat
    );
    stackBottom.position.y = 0.09;
    g.add(stackBottom);

    const stackTop = new THREE.Mesh(
      getLootGeo('cash_stack_b', () => new THREE.BoxGeometry(0.44, 0.12, 0.24)),
      cashMat
    );
    stackTop.position.set(0.02, 0.21, 0.01);
    stackTop.rotation.y = 0.24;
    g.add(stackTop);

    const bandBottom = new THREE.Mesh(
      getLootGeo('cash_band_a', () => new THREE.BoxGeometry(0.11, 0.15, 0.27)),
      brassMat
    );
    bandBottom.position.y = 0.09;
    g.add(bandBottom);

    const bandTop = new THREE.Mesh(
      getLootGeo('cash_band_b', () => new THREE.BoxGeometry(0.11, 0.13, 0.25)),
      brassMat
    );
    bandTop.position.set(0.02, 0.21, 0.01);
    bandTop.rotation.y = 0.24;
    g.add(bandTop);

    return g;
  }

  if (spec.kind === 'ammo') {
    const ammoType = spec.ammoType || '556';
    const boxMat = getAmmoMaterialSafe(ammoType);
    const body = new THREE.Mesh(
      getLootGeo('ammo_body', () => new THREE.BoxGeometry(0.42, 0.28, 0.3)),
      boxMat
    );
    body.position.y = 0.14;
    g.add(body);

    const lid = new THREE.Mesh(
      getLootGeo('ammo_lid', () => new THREE.BoxGeometry(0.44, 0.06, 0.32)),
      darkMat
    );
    lid.position.y = 0.29;
    g.add(lid);

    // Cartuchos dourados aparecendo na lateral superior
    const bulletGeo = getLootGeo('ammo_tip', () => new THREE.CylinderGeometry(0.024, 0.024, 0.1, 6));
    for (let k = -1; k <= 1; k++) {
      const tip = new THREE.Mesh(bulletGeo, brassMat);
      tip.position.set(k * 0.09, 0.34, 0);
      g.add(tip);
    }
    return g;
  }

  if (spec.kind === 'consumable') {
    const ct = spec.consumableType || 'bandage';
    const mat = getConsumableMaterial(ct);

    if (ct === 'medkit') {
      const caseMesh = new THREE.Mesh(
        getLootGeo('medkit_case', () => new THREE.BoxGeometry(0.46, 0.22, 0.36)),
        mat
      );
      caseMesh.position.y = 0.12;
      g.add(caseMesh);

      const handle = new THREE.Mesh(
        getLootGeo('medkit_handle', () => new THREE.BoxGeometry(0.18, 0.06, 0.06)),
        clothMat
      );
      handle.position.set(0, 0.25, 0);
      g.add(handle);

      const latchGeo = getLootGeo('medkit_latch', () => new THREE.BoxGeometry(0.06, 0.08, 0.03));
      [-0.13, 0.13].forEach((lx) => {
        const latch = new THREE.Mesh(latchGeo, metalMat);
        latch.position.set(lx, 0.14, 0.19);
        g.add(latch);
      });
    } else if (ct === 'bandage') {
      const box = new THREE.Mesh(
        getLootGeo('band_box', () => new THREE.BoxGeometry(0.32, 0.22, 0.24)),
        mat
      );
      box.position.set(-0.05, 0.12, 0);
      g.add(box);

      const roll = new THREE.Mesh(
        getLootGeo('band_roll', () => new THREE.CylinderGeometry(0.09, 0.09, 0.18, 10)),
        clothMat
      );
      roll.rotation.z = Math.PI / 2;
      roll.position.set(0.16, 0.1, 0.06);
      g.add(roll);
    } else if (ct === 'armor_plate') {
      const plate = new THREE.Mesh(
        getLootGeo('armor_plate', () => new THREE.BoxGeometry(0.38, 0.44, 0.08)),
        mat
      );
      plate.position.y = 0.22;
      plate.rotation.x = -0.35;
      g.add(plate);

      const topCut = new THREE.Mesh(
        getLootGeo('armor_top', () => new THREE.BoxGeometry(0.24, 0.08, 0.09)),
        darkMat
      );
      topCut.position.set(0, 0.42, -0.07);
      topCut.rotation.x = -0.35;
      g.add(topCut);
    } else if (ct === 'self_revive') {
      const base = new THREE.Mesh(
        getLootGeo('revive_base', () => new THREE.BoxGeometry(0.44, 0.18, 0.34)),
        mat
      );
      base.position.y = 0.1;
      g.add(base);

      const padMat = getLootMatLazy('revive_pad', () => ({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.75,
        roughness: 0.3,
      }));
      const padGeo = getLootGeo('revive_pad_geo', () => new THREE.BoxGeometry(0.14, 0.06, 0.18));
      [-0.11, 0.11].forEach((px) => {
        const pad = new THREE.Mesh(padGeo, padMat);
        pad.position.set(px, 0.21, 0);
        g.add(pad);
      });
    } else if (ct === 'stim' || ct === 'adrenaline') {
      const tube = new THREE.Mesh(
        getLootGeo('syringe_tube', () => new THREE.CylinderGeometry(0.075, 0.075, 0.36, 10)),
        mat
      );
      tube.rotation.z = Math.PI / 3;
      tube.position.y = 0.18;
      g.add(tube);

      const needle = new THREE.Mesh(
        getLootGeo('syringe_needle', () => new THREE.CylinderGeometry(0.016, 0.022, 0.12, 6)),
        metalMat
      );
      needle.rotation.z = Math.PI / 3;
      needle.position.set(-0.2, 0.29, 0);
      g.add(needle);

      const plunger = new THREE.Mesh(
        getLootGeo('syringe_plunger', () => new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8)),
        brassMat
      );
      plunger.rotation.z = Math.PI / 3;
      plunger.position.set(0.18, 0.08, 0);
      g.add(plunger);
    } else if (ct === 'meat_bone') {
      const fleshMat = getLootMatLazy('meat_bone_flesh', () => ({
        color: 0xa61b1b,
        roughness: 0.75,
        metalness: 0.05,
      }));
      const boneMat = getLootMatLazy('meat_bone_bone', () => ({
        color: 0xf1e7d0,
        roughness: 0.7,
        metalness: 0.02,
      }));
      const meat = new THREE.Mesh(
        getLootGeo('meat_bone_meat', () => new THREE.DodecahedronGeometry(0.19, 0)),
        fleshMat
      );
      meat.scale.set(1.25, 0.9, 0.95);
      meat.position.set(-0.07, 0.22, 0);
      g.add(meat);
      const bone = new THREE.Mesh(
        getLootGeo('meat_bone_bone_geo', () => new THREE.CylinderGeometry(0.035, 0.035, 0.42, 6)),
        boneMat
      );
      bone.rotation.z = Math.PI / 2;
      bone.position.set(0.14, 0.2, 0);
      g.add(bone);
      const knobGeo = getLootGeo('meat_bone_knob', () => new THREE.SphereGeometry(0.06, 6, 6));
      [-0.07, 0.07].forEach((kz) => {
        const k = new THREE.Mesh(knobGeo, boneMat);
        k.position.set(0.35, 0.2 + kz, 0);
        g.add(k);
      });
    } else if (ct === 'extra_armor_vest') {
      const torsoArmor = new THREE.Mesh(
        getLootGeo('extra_vest_body', () => new THREE.BoxGeometry(0.46, 0.5, 0.2)),
        mat
      );
      torsoArmor.position.y = 0.27;
      torsoArmor.rotation.x = -0.2;
      g.add(torsoArmor);

      const strapGeo = getLootGeo('extra_vest_strap', () => new THREE.BoxGeometry(0.09, 0.14, 0.21));
      [-0.14, 0.14].forEach((sx) => {
        const strap = new THREE.Mesh(strapGeo, darkMat);
        strap.position.set(sx, 0.52, -0.05);
        strap.rotation.x = -0.2;
        g.add(strap);
      });

      const badge = new THREE.Mesh(
        getLootGeo('extra_vest_badge', () => new THREE.BoxGeometry(0.24, 0.16, 0.04)),
        brassMat
      );
      badge.position.set(0, 0.3, 0.1);
      badge.rotation.x = -0.2;
      g.add(badge);
    } else {
      // repair_kit
      const box = new THREE.Mesh(
        getLootGeo('repair_box', () => new THREE.BoxGeometry(0.48, 0.24, 0.3)),
        mat
      );
      box.position.y = 0.12;
      g.add(box);

      const handle = new THREE.Mesh(
        getLootGeo('repair_handle', () => new THREE.BoxGeometry(0.22, 0.07, 0.05)),
        brassMat
      );
      handle.position.set(0, 0.27, 0);
      g.add(handle);
    }
    return g;
  }

  if (spec.kind === 'grenade') {
    const gt = spec.grenadeType || 'frag';
    const mat = getGrenadeMaterial(gt);

    if (gt === 'frag') {
      const body = new THREE.Mesh(
        getLootGeo('frag_body', () => new THREE.SphereGeometry(0.15, 10, 8)),
        mat
      );
      body.scale.set(1, 1.25, 1);
      body.position.y = 0.2;
      g.add(body);

      const fuse = new THREE.Mesh(
        getLootGeo('gren_fuse', () => new THREE.CylinderGeometry(0.045, 0.055, 0.09, 8)),
        metalMat
      );
      fuse.position.y = 0.4;
      g.add(fuse);

      const spoon = new THREE.Mesh(
        getLootGeo('gren_spoon', () => new THREE.BoxGeometry(0.04, 0.18, 0.03)),
        metalMat
      );
      spoon.position.set(0.08, 0.32, 0);
      spoon.rotation.z = -0.3;
      g.add(spoon);
    } else if (gt === 'molotov') {
      const bottle = new THREE.Mesh(
        getLootGeo('molo_bottle', () => new THREE.CylinderGeometry(0.09, 0.1, 0.3, 10)),
        mat
      );
      bottle.position.y = 0.16;
      g.add(bottle);

      const neck = new THREE.Mesh(
        getLootGeo('molo_neck', () => new THREE.CylinderGeometry(0.036, 0.08, 0.13, 8)),
        mat
      );
      neck.position.y = 0.36;
      g.add(neck);

      const rag = new THREE.Mesh(
        getLootGeo('molo_rag', () => new THREE.BoxGeometry(0.06, 0.14, 0.06)),
        clothMat
      );
      rag.position.set(0.03, 0.45, 0);
      rag.rotation.z = -0.4;
      g.add(rag);
    } else {
      // smoke ou flashbang
      const cyl = new THREE.Mesh(
        getLootGeo('canister_body', () => new THREE.CylinderGeometry(0.095, 0.095, 0.34, 10)),
        mat
      );
      cyl.position.y = 0.18;
      g.add(cyl);

      const top = new THREE.Mesh(
        getLootGeo('canister_top', () => new THREE.CylinderGeometry(0.05, 0.07, 0.07, 8)),
        metalMat
      );
      top.position.y = 0.38;
      g.add(top);
    }
    return g;
  }

  // Attachments
  const att = spec.attachmentType || 'optic_reddot';
  const mat = getAttachmentMaterial(att);

  if (att.startsWith('optic_')) {
    const lensMat = getLootMatLazy('optic_lens', () => ({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.65,
      roughness: 0.1,
      metalness: 0.3,
    }));
    const rail = new THREE.Mesh(
      getLootGeo('optic_rail', () => new THREE.BoxGeometry(0.14, 0.07, 0.24)),
      darkMat
    );
    rail.position.y = 0.07;
    g.add(rail);

    const opticKind = resolveOpticKind([att]);
    if (opticKind === 'reddot') {
      const frame = new THREE.Mesh(
        getLootGeo('reddot_frame', () => new THREE.BoxGeometry(0.16, 0.16, 0.2)),
        mat
      );
      frame.position.y = 0.18;
      g.add(frame);

      const dotLens = new THREE.Mesh(
        getLootGeo('reddot_lens', () => new THREE.BoxGeometry(0.11, 0.1, 0.03)),
        getLootMatLazy('reddot_glow', () => ({
          color: 0xef4444,
          emissive: 0xdc2626,
          emissiveIntensity: 1.1,
          roughness: 0.1,
        }))
      );
      dotLens.position.set(0, 0.19, 0.09);
      g.add(dotLens);
    } else {
      const scopeLen = opticKind === '8x' ? 0.46 : opticKind === '6x' ? 0.42 : opticKind === '4x' ? 0.36 : 0.3;
      const tube = new THREE.Mesh(
        getLootGeo(`scope_tube_${opticKind}`, () => new THREE.CylinderGeometry(0.075, 0.085, scopeLen, 10)),
        mat
      );
      tube.rotation.x = Math.PI / 2;
      tube.position.y = 0.19;
      g.add(tube);

      const lens = new THREE.Mesh(
        getLootGeo('scope_lens', () => new THREE.CylinderGeometry(0.068, 0.068, 0.02, 10)),
        lensMat
      );
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 0.19, scopeLen * 0.5);
      g.add(lens);
    }
  } else if (att === 'suppressor') {
    const cyl = new THREE.Mesh(
      getLootGeo('supp_body', () => new THREE.CylinderGeometry(0.065, 0.065, 0.42, 10)),
      mat
    );
    cyl.rotation.z = Math.PI / 2;
    cyl.position.y = 0.16;
    g.add(cyl);

    const collar = new THREE.Mesh(
      getLootGeo('supp_collar', () => new THREE.CylinderGeometry(0.078, 0.078, 0.07, 10)),
      metalMat
    );
    collar.rotation.z = Math.PI / 2;
    collar.position.set(-0.18, 0.16, 0);
    g.add(collar);
  } else if (att === 'extended_mag') {
    const magUpper = new THREE.Mesh(
      getLootGeo('mag_upper', () => new THREE.BoxGeometry(0.11, 0.28, 0.18)),
      mat
    );
    magUpper.position.set(0, 0.18, 0);
    magUpper.rotation.x = 0.18;
    g.add(magUpper);

    const plate = new THREE.Mesh(
      getLootGeo('mag_plate', () => new THREE.BoxGeometry(0.13, 0.05, 0.2)),
      brassMat
    );
    plate.position.set(0, 0.05, 0.03);
    g.add(plate);
  } else if (att === 'laser_tactical') {
    const body = new THREE.Mesh(
      getLootGeo('laser_body', () => new THREE.BoxGeometry(0.24, 0.12, 0.28)),
      mat
    );
    body.position.y = 0.12;
    g.add(body);

    const emitter = new THREE.Mesh(
      getLootGeo('laser_emit', () => new THREE.CylinderGeometry(0.035, 0.035, 0.04, 8)),
      getLootMatLazy('laser_glow', () => ({
        color: 0xef4444,
        emissive: 0xef4444,
        emissiveIntensity: 1.2,
      }))
    );
    emitter.rotation.x = Math.PI / 2;
    emitter.position.set(0.05, 0.13, 0.15);
    g.add(emitter);
  } else if (att === 'tactical_stock') {
    const strut = new THREE.Mesh(
      getLootGeo('stock_strut', () => new THREE.BoxGeometry(0.08, 0.16, 0.36)),
      mat
    );
    strut.position.set(0, 0.17, 0);
    g.add(strut);

    const pad = new THREE.Mesh(
      getLootGeo('stock_pad', () => new THREE.BoxGeometry(0.1, 0.26, 0.08)),
      darkMat
    );
    pad.position.set(0, 0.15, -0.18);
    g.add(pad);
  } else {
    // grip
    const clamp = new THREE.Mesh(
      getLootGeo('grip_clamp', () => new THREE.BoxGeometry(0.14, 0.08, 0.2)),
      darkMat
    );
    clamp.position.y = 0.28;
    g.add(clamp);

    const handle = new THREE.Mesh(
      getLootGeo('grip_handle', () => new THREE.CylinderGeometry(0.05, 0.055, 0.24, 8)),
      mat
    );
    handle.position.y = 0.15;
    handle.rotation.x = 0.14;
    g.add(handle);
  }

  return g;
}

