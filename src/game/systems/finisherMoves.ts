import type { OperatorRig } from '../world/PropsAndModels';
import type { WeaponCategory } from '../types';

/**
 * Variações de finalização (finishing moves) armadas.
 *
 * Cada variação é uma timeline sincronizada entre atacante e vítima, com pose,
 * arma na mão, ritmo, câmera e janela de queda próprios. Todas duram entre
 * 2,5 s e 4,0 s:
 *  - pistol_exec → Execução à Queima-Roupa (pistola) 2,60 s
 *  - rifle_butt  → Coronhada e Tiro (fuzil)          2,85 s
 *  - shotgun     → Descarga (escopeta)               3,10 s
 *  - smg_burst   → Rajada de Contenção (SMG)         3,40 s
 *  - sniper_exec → Tiro de Precisão (sniper)         3,80 s
 *
 * A arma fica presa ao `weaponMount` da mão direita do rig; a mão esquerda
 * acompanha o guarda-mão. Os tiros (`shotTimes`) disparam clarão de boca de
 * cano, som de disparo e o recuo nas duas poses.
 *
 * Convenções do rig:
 *  - rotation.x negativo nos braços = braço levantado à frente (apontar/agarrar);
 *  - group.rotation.x positivo = corpo cai de bruços, negativo = cai de costas.
 */

export type FinisherId = 'pistol_exec' | 'rifle_butt' | 'shotgun' | 'smg_burst' | 'sniper_exec';

export interface FinisherCamera {
  /** Deslocamento inicial da órbita (rad) em relação à frente da vítima. */
  orbitStart: number;
  /** Varredura total da órbita (rad); positivo e negativo giram para lados opostos. */
  orbitSweep: number;
  startRadius: number;
  endRadius: number;
  startHeight: number;
  endHeight: number;
  lookHeight: number;
  lookDrop: number;
  shake: number;
}

export interface VictimPoseCtx {
  t: number;
  duration: number;
  /** Progresso normalizado 0..1. */
  n: number;
  /** Progresso da queda 0..1. */
  fall: number;
  x: number;
  z: number;
  groundY: number;
  yaw: number;
}

export interface FinisherWeapon {
  category: WeaponCategory;
  /** Usada quando a arma equipada do jogador é de outra categoria. */
  fallbackId: string;
}

export interface FinisherVariant {
  id: FinisherId;
  label: string;
  /** Duração total da animação (s). Sempre 2,5–4,0 s. */
  duration: number;
  /** Instante do dano letal (s). */
  fatalTime: number;
  /** Instante do handoff para o ragdoll da vítima (s). */
  releaseTime: number;
  /** Disparos (s): clarão, estampido e recuo. */
  shotTimes: number[];
  /** Janela da queda em fração da duração. */
  fallStart: number;
  fallEnd: number;
  /** Distância atrás da vítima (m) no início e no fim da aproximação. */
  anchorStart: number;
  anchorEnd: number;
  weapon: FinisherWeapon;
  camera: FinisherCamera;
  attacker: (rig: OperatorRig, t: number, dur: number) => void;
  victim: (rig: OperatorRig, ctx: VictimPoseCtx) => void;
}

function ss(edge0: number, edge1: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return k * k * (3 - 2 * k);
}

function resetLegs(rig: OperatorRig): void {
  rig.leftLeg.position.y = 0.78;
  rig.rightLeg.position.y = 0.78;
}

/** Braços segurando a arma: direita no punho, esquerda no guarda-mão. */
function holdWeapon(rig: OperatorRig, aim: number, support: number): void {
  rig.rightArm.rotation.set(-1.3 * aim, 0, -0.14 * aim);
  rig.rightForearm.rotation.set(-0.24 * aim, 0, 0);
  rig.leftArm.rotation.set(-1.18 * support, 0, 0.66 * support);
  rig.leftForearm.rotation.set(-0.62 * support, 0, 0);
}

/* ------------------------------------------------------------------ *
 * 1) EXECUÇÃO À QUEIMA-ROUPA — pistola na nuca do ajoelhado (2,60 s)
 * ------------------------------------------------------------------ */
const pistolExec: FinisherVariant = {
  id: 'pistol_exec',
  label: 'Execução à Queima-Roupa',
  duration: 2.6,
  fatalTime: 1.35,
  releaseTime: 2.1,
  shotTimes: [1.35],
  fallStart: 0.56,
  fallEnd: 0.82,
  anchorStart: 1.0,
  anchorEnd: 0.5,
  weapon: { category: 'pistol', fallbackId: 'deagle_50' },
  camera: {
    orbitStart: -0.55,
    orbitSweep: Math.PI * 1.1,
    startRadius: 4,
    endRadius: 3.45,
    startHeight: 2.05,
    endHeight: 1.85,
    lookHeight: 1.18,
    lookDrop: 0.22,
    shake: 0.06,
  },
  attacker: (rig, t, dur) => {
    const n = t / dur;
    const down = ss(0.02, 0.2, n);
    const aim = ss(0.16, 0.4, n);
    const recoil = ss(0.5, 0.56, n) * (1 - ss(0.62, 0.78, n));
    const active = 1 - ss(0.8, 0.98, n);

    // Empurra o ombro para baixo e encaixa o cano na nuca.
    rig.torso.rotation.set((0.16 * down + 0.22 * aim) * active, -0.14 * down * active, 0);
    rig.head.rotation.set(-0.12 * aim * active, -0.1 * down * active, 0);
    rig.rightArm.rotation.set((-0.55 * down - 0.85 * aim + 0.3 * recoil) * active, 0, -0.1 * active);
    rig.rightForearm.rotation.set((-0.4 * down - 0.5 * aim + 0.32 * recoil) * active, 0, 0);
    rig.leftArm.rotation.set((-0.8 * down - 1.0 * aim) * active, 0, (0.25 * down + 0.4 * aim) * active);
    rig.leftForearm.rotation.set(-0.55 * down * active, 0, 0);

    rig.leftLeg.rotation.set(-0.25 * down * active, 0, 0.06 * down * active);
    rig.rightLeg.rotation.set((-0.15 * down + 0.4 * aim) * active, 0, -0.06 * down * active);
    rig.leftShin.rotation.set((0.3 * down + 0.45 * aim) * active, 0, 0);
    rig.rightShin.rotation.set((0.2 * down + 0.3 * aim) * active, 0, 0);
    resetLegs(rig);
  },
  victim: (rig, ctx) => {
    const { n, fall, groundY } = ctx;
    const grabbed = ss(0.02, 0.18, n);
    const kneel = ss(0.16, 0.42, n);
    const shot = ss(0.5, 0.56, n);
    const slack = ss(0.56, 0.74, n);

    // Ajoelha: a raiz desce junto com os joelhos dobrados.
    rig.group.position.set(ctx.x, groundY - 0.28 * kneel * (1 - fall) + 0.14 * fall, ctx.z);
    rig.group.rotation.set(0.55 * kneel * (1 - fall) + 1.45 * fall, ctx.yaw, 0, 'YXZ');

    // Joelhos dobram no chão, tronco reto até o tiro.
    rig.torso.rotation.set(0.1 * grabbed + 0.3 * shot + 0.2 * slack, -0.2 * grabbed, 0);
    rig.head.rotation.set(-0.25 * grabbed + 0.45 * shot + 0.5 * slack, 0.35 * grabbed, 0);
    rig.leftArm.rotation.set(-1.1 * grabbed - 0.5 * slack, 0, 0.55 * grabbed);
    rig.rightArm.rotation.set(-0.95 * grabbed - 0.6 * slack, 0, -0.5 * grabbed);
    rig.leftForearm.rotation.set(-1.0 * grabbed, 0, 0);
    rig.rightForearm.rotation.set(-0.9 * grabbed, 0, 0);

    rig.leftLeg.rotation.set(-1.35 * kneel * (1 - fall) + 0.2 * fall, 0, 0.16 * kneel);
    rig.rightLeg.rotation.set(-1.45 * kneel * (1 - fall) + 0.16 * fall, 0, -0.16 * kneel);
    rig.leftShin.rotation.set(1.9 * kneel * (1 - fall) + 0.3 * fall, 0, 0);
    rig.rightShin.rotation.set(2.0 * kneel * (1 - fall) + 0.26 * fall, 0, 0);
    rig.leftLeg.position.y = 0.78 - 0.42 * kneel * (1 - fall);
    rig.rightLeg.position.y = 0.78 - 0.42 * kneel * (1 - fall);
  },
};

/* ------------------------------------------------------------------ *
 * 2) CORONHADA E TIRO — golpe com a culatra e tiro no peito (2,85 s)
 * ------------------------------------------------------------------ */
const rifleButt: FinisherVariant = {
  id: 'rifle_butt',
  label: 'Coronhada e Tiro',
  duration: 2.85,
  fatalTime: 1.95,
  releaseTime: 2.5,
  shotTimes: [1.95],
  fallStart: 0.66,
  fallEnd: 0.9,
  anchorStart: 1.05,
  anchorEnd: 0.6,
  weapon: { category: 'assault', fallbackId: 'm4a1_carbine' },
  camera: {
    orbitStart: -0.35,
    orbitSweep: -Math.PI * 1.15,
    startRadius: 3.95,
    endRadius: 3.4,
    startHeight: 2.1,
    endHeight: 1.9,
    lookHeight: 1.22,
    lookDrop: 0.32,
    shake: 0.09,
  },
  attacker: (rig, t, dur) => {
    const n = t / dur;
    const grab = ss(0.02, 0.16, n);
    const windup = ss(0.16, 0.3, n);
    const swing = ss(0.3, 0.38, n);
    const aim = ss(0.5, 0.64, n);
    const recoil = ss(0.68, 0.72, n) * (1 - ss(0.76, 0.88, n));
    const active = 1 - ss(0.8, 0.96, n);

    rig.torso.rotation.set(
      (0.12 * grab + 0.22 * swing + 0.2 * aim + 0.14 * recoil) * active,
      (0.3 * windup - 0.45 * swing) * active,
      0
    );
    rig.head.rotation.set(-0.1 * aim * active, -0.12 * windup * active + 0.16 * swing * active, 0);

    // Mão esquerda no colarinho; direita bate com a culatra e depois aponta.
    rig.leftArm.rotation.set((-1.5 * grab - 0.2 * aim) * active, 0, (0.42 * grab) * active);
    rig.leftForearm.rotation.set((-1.0 * grab) * active, 0, 0);
    // Golpe com a culatra some enquanto a mira assume (sem somar os dois arcos).
    const buttArm = -0.35 * grab + 1.0 * windup - 2.25 * swing;
    const aimArm = -1.28 * aim + 0.3 * recoil;
    rig.rightArm.rotation.set(
      (buttArm * (1 - aim) + aimArm) * active,
      0,
      ((-0.2 * grab - 0.45 * windup + 0.2 * swing) * (1 - aim)) * active
    );
    rig.rightForearm.rotation.set(
      ((-0.3 * grab - 1.3 * windup + 0.35 * swing) * (1 - aim) - 0.26 * aim + 0.28 * recoil) * active,
      0,
      0
    );

    rig.leftLeg.rotation.set((-0.22 * grab - 0.3 * swing - 0.12 * aim) * active, 0, 0.04 * grab * active);
    rig.rightLeg.rotation.set((0.2 * grab + 0.4 * swing + 0.25 * aim) * active, 0, -0.06 * grab * active);
    rig.leftShin.rotation.set((0.3 * grab + 0.3 * swing + 0.2 * aim) * active, 0, 0);
    rig.rightShin.rotation.set((0.2 * grab + 0.32 * swing + 0.3 * aim) * active, 0, 0);
    resetLegs(rig);
  },
  victim: (rig, ctx) => {
    const { n, fall, groundY } = ctx;
    const pulled = ss(0.02, 0.18, n);
    const butt = ss(0.32, 0.4, n);
    const stagger = ss(0.4, 0.62, n);
    const shot = ss(0.68, 0.74, n);

    rig.group.position.set(ctx.x, groundY + 0.1 * pulled * (1 - fall) + 0.13 * fall, ctx.z);
    rig.group.rotation.set(-0.18 * shot * (1 - fall) + 1.35 * fall, ctx.yaw - 0.35 * stagger, 0.2 * butt * (1 - fall), 'YXZ');

    rig.torso.rotation.set(0.16 * pulled + 0.3 * butt - 0.4 * shot, -0.25 * stagger, 0.3 * butt * (1 - fall));
    rig.head.rotation.set(0.2 * pulled - 0.55 * butt - 0.3 * shot, -0.5 * butt, -0.3 * butt);
    rig.leftArm.rotation.set(-0.75 * pulled - 1.5 * butt - 0.5 * shot, 0, 0.5 * butt);
    rig.rightArm.rotation.set(-0.5 * pulled - 1.2 * butt - 0.45 * shot, 0, -0.4 * butt);
    rig.leftForearm.rotation.set(-0.6 * pulled - 1.1 * butt, 0, 0);
    rig.rightForearm.rotation.set(-0.45 * pulled - 0.95 * butt, 0, 0);

    rig.leftLeg.rotation.set(-0.4 * stagger + 0.2 * fall, 0, 0.14 * stagger);
    rig.rightLeg.rotation.set(-0.15 * stagger + 0.12 * fall, 0, -0.16 * stagger);
    rig.leftShin.rotation.set(0.65 * stagger + 0.24 * fall, 0, 0);
    rig.rightShin.rotation.set(0.8 * stagger + 0.2 * fall, 0, 0);
    resetLegs(rig);
  },
};

/* ------------------------------------------------------------------ *
 * 3) DESCARGA — puxa pelo colete e dá o tiro nas costas (3,10 s)
 * ------------------------------------------------------------------ */
const shotgun: FinisherVariant = {
  id: 'shotgun',
  label: 'Descarga',
  duration: 3.1,
  fatalTime: 1.7,
  releaseTime: 2.65,
  shotTimes: [1.7],
  fallStart: 0.55,
  fallEnd: 0.8,
  anchorStart: 1.0,
  anchorEnd: 0.45,
  weapon: { category: 'shotgun', fallbackId: 'r9_0_breacher' },
  camera: {
    orbitStart: -0.7,
    orbitSweep: Math.PI * 1.25,
    startRadius: 4.15,
    endRadius: 3.55,
    startHeight: 2.15,
    endHeight: 1.9,
    lookHeight: 1.22,
    lookDrop: 0.38,
    shake: 0.16,
  },
  attacker: (rig, t, dur) => {
    const n = t / dur;
    const grab = ss(0.02, 0.16, n);
    const yank = ss(0.16, 0.34, n);
    const plant = ss(0.34, 0.5, n);
    const recoil = ss(0.54, 0.58, n) * (1 - ss(0.62, 0.78, n));
    const active = 1 - ss(0.8, 0.98, n);

    // Puxa o colete para trás, encaixa a boca do cano e absorve o coice.
    rig.torso.rotation.set(
      (-0.14 * grab - 0.26 * yank + 0.3 * plant - 0.22 * recoil) * active,
      (0.22 * grab + 0.24 * yank - 0.3 * plant) * active,
      0
    );
    rig.head.rotation.set((-0.1 * plant + 0.16 * recoil) * active, -0.18 * yank * active, 0);
    rig.leftArm.rotation.set((-1.35 * grab - 0.35 * yank + 0.2 * plant) * active, 0, (0.4 * grab + 0.2 * yank) * active);
    rig.leftForearm.rotation.set((-1.05 * grab - 0.15 * yank) * active, 0, 0);
    rig.rightArm.rotation.set((-0.45 * grab - 0.3 * yank - 0.55 * plant + 0.4 * recoil) * active, 0, -0.16 * grab * active);
    rig.rightForearm.rotation.set((-0.5 * grab - 0.4 * yank - 0.4 * plant + 0.34 * recoil) * active, 0, 0);

    rig.leftLeg.rotation.set((0.12 * yank - 0.4 * plant) * active, 0, 0.06 * grab * active);
    rig.rightLeg.rotation.set((-0.28 * yank + 0.3 * plant + 0.2 * recoil) * active, 0, -0.06 * grab * active);
    rig.leftShin.rotation.set((0.35 * plant + 0.2 * recoil) * active, 0, 0);
    rig.rightShin.rotation.set((0.45 * plant + 0.2 * recoil) * active, 0, 0);
    resetLegs(rig);
  },
  victim: (rig, ctx) => {
    const { n, fall, groundY } = ctx;
    const yanked = ss(0.04, 0.34, n);
    const knees = ss(0.38, 0.56, n);
    const blast = ss(0.53, 0.6, n);

    // Arrastado para trás, joelhos cedem e a descarga joga o corpo à frente.
    rig.group.position.set(
      ctx.x,
      groundY + 0.1 * yanked * (1 - fall) - 0.22 * knees * (1 - fall) + 0.15 * fall,
      ctx.z
    );
    rig.group.rotation.set(1.5 * fall, ctx.yaw + 0.2 * yanked, 0.18 * blast * (1 - fall), 'YXZ');

    rig.torso.rotation.set(-0.2 * yanked + 0.25 * knees + 0.45 * blast, 0.25 * yanked, 0);
    rig.head.rotation.set(-0.3 * yanked + 0.35 * blast, 0.4 * yanked, 0);
    rig.leftArm.rotation.set(-1.2 * yanked - 0.9 * blast, 0, 0.5 * yanked + 0.3 * blast);
    rig.rightArm.rotation.set(-1.1 * yanked - 0.8 * blast, 0, -0.45 * yanked - 0.3 * blast);
    rig.leftForearm.rotation.set(-1.1 * yanked - 0.5 * blast, 0, 0);
    rig.rightForearm.rotation.set(-1.0 * yanked - 0.45 * blast, 0, 0);

    rig.leftLeg.rotation.set(-0.55 * knees + 0.2 * fall, 0, 0.12 * knees);
    rig.rightLeg.rotation.set(-0.65 * knees + 0.16 * fall, 0, -0.12 * knees);
    rig.leftShin.rotation.set(1.25 * knees + 0.22 * fall, 0, 0);
    rig.rightShin.rotation.set(1.35 * knees + 0.18 * fall, 0, 0);
    rig.leftLeg.position.y = 0.78 - 0.3 * knees * (1 - fall);
    rig.rightLeg.position.y = 0.78 - 0.3 * knees * (1 - fall);
  },
};

/* ------------------------------------------------------------------ *
 * 4) RAJADA DE CONTENÇÃO — segura pelo colarinho e descarrega (3,40 s)
 * ------------------------------------------------------------------ */
const smgBurst: FinisherVariant = {
  id: 'smg_burst',
  label: 'Rajada de Contenção',
  duration: 3.4,
  fatalTime: 2.0,
  releaseTime: 2.95,
  shotTimes: [2.0, 2.13, 2.26],
  fallStart: 0.6,
  fallEnd: 0.85,
  anchorStart: 1.0,
  anchorEnd: 0.52,
  weapon: { category: 'smg', fallbackId: 'mp5_spec' },
  camera: {
    orbitStart: -0.45,
    orbitSweep: -Math.PI * 1.05,
    startRadius: 3.85,
    endRadius: 3.35,
    startHeight: 2.05,
    endHeight: 1.85,
    lookHeight: 1.2,
    lookDrop: 0.28,
    shake: 0.055,
  },
  attacker: (rig, t, dur) => {
    const n = t / dur;
    const grab = ss(0.02, 0.2, n);
    const lift = ss(0.18, 0.38, n);
    const three = ss(0.46, 0.5, n) + ss(0.56, 0.6, n) + ss(0.66, 0.7, n);
    const recoil = Math.min(1, three) * (1 - ss(0.74, 0.88, n));
    const active = 1 - ss(0.82, 0.98, n);
    // Tremor do recuo automático durante a rajada.
    const buzz = Math.sin(n * Math.PI * 30) * 0.035 * recoil;

    rig.torso.rotation.set((-0.1 * lift + 0.16 * grab + 0.14 * recoil + buzz) * active, (0.2 * grab) * active, 0);
    rig.head.rotation.set(-0.08 * lift * active, 0.12 * grab * active, 0);
    rig.leftArm.rotation.set((-1.45 * grab - 0.25 * lift) * active, 0, (0.38 * grab) * active);
    rig.leftForearm.rotation.set((-1.15 * grab) * active, 0, 0);
    rig.rightArm.rotation.set((-1.28 * lift - 0.2 * grab + 0.18 * recoil + buzz) * active, 0, -0.12 * active);
    rig.rightForearm.rotation.set((-0.3 * lift + 0.16 * recoil) * active, 0, 0);

    rig.leftLeg.rotation.set((-0.2 * grab + 0.15 * lift) * active, 0, 0.05 * grab * active);
    rig.rightLeg.rotation.set((-0.25 * lift + 0.3 * recoil) * active, 0, -0.05 * grab * active);
    rig.leftShin.rotation.set((0.3 * grab + 0.2 * lift) * active, 0, 0);
    rig.rightShin.rotation.set((0.25 * grab + 0.3 * lift) * active, 0, 0);
    resetLegs(rig);
  },
  victim: (rig, ctx) => {
    const { n, fall, groundY } = ctx;
    const held = ss(0.04, 0.22, n);
    const lifted = ss(0.22, 0.42, n);
    const hit = ss(0.58, 0.62, n) + ss(0.63, 0.67, n) + ss(0.68, 0.72, n);
    const limp = ss(0.72, 0.84, n);

    rig.group.position.set(ctx.x, groundY + 0.14 * lifted * (1 - fall) + 0.14 * fall, ctx.z);
    rig.group.rotation.set(1.4 * fall, ctx.yaw + 0.18 * limp, 0.12 * Math.min(1, hit) * (1 - fall), 'YXZ');

    rig.torso.rotation.set(0.14 * held + 0.1 * Math.min(1, hit) + 0.25 * limp, -0.2 * held, 0);
    rig.head.rotation.set(-0.2 * held + 0.3 * Math.min(1, hit), 0.4 * held, 0);
    rig.leftArm.rotation.set(-1.3 * held - 0.3 * Math.min(1, hit) - 0.4 * limp, 0, 0.5 * held);
    rig.rightArm.rotation.set(-1.2 * held - 0.35 * Math.min(1, hit) - 0.35 * limp, 0, -0.45 * held);
    rig.leftForearm.rotation.set(-1.2 * held, 0, 0);
    rig.rightForearm.rotation.set(-1.05 * held, 0, 0);

    rig.leftLeg.rotation.set(-0.45 * lifted * (1 - fall) + 0.2 * fall, 0, 0.14 * lifted);
    rig.rightLeg.rotation.set(-0.55 * lifted * (1 - fall) + 0.15 * fall, 0, -0.14 * lifted);
    rig.leftShin.rotation.set(0.9 * lifted * (1 - fall) + 0.26 * fall, 0, 0);
    rig.rightShin.rotation.set(1.05 * lifted * (1 - fall) + 0.22 * fall, 0, 0);
    rig.leftLeg.position.y = 0.78 - 0.18 * lifted * (1 - fall);
    rig.rightLeg.position.y = 0.78 - 0.18 * lifted * (1 - fall);
  },
};

/* ------------------------------------------------------------------ *
 * 5) TIRO DE PRECISÃO — afasta a vítima e acerta à distância (3,80 s)
 * ------------------------------------------------------------------ */
const sniperExec: FinisherVariant = {
  id: 'sniper_exec',
  label: 'Tiro de Precisão',
  duration: 3.8,
  fatalTime: 2.4,
  releaseTime: 3.35,
  shotTimes: [2.4],
  fallStart: 0.64,
  fallEnd: 0.88,
  anchorStart: 0.85,
  anchorEnd: 1.35,
  weapon: { category: 'sniper', fallbackId: 'kar98k_marksman' },
  camera: {
    orbitStart: -0.6,
    orbitSweep: Math.PI * 1.3,
    startRadius: 4.4,
    endRadius: 3.85,
    startHeight: 2.15,
    endHeight: 1.9,
    lookHeight: 1.2,
    lookDrop: 0.3,
    shake: 0.14,
  },
  attacker: (rig, t, dur) => {
    const n = t / dur;
    const shove = ss(0.04, 0.2, n);
    const raise = ss(0.22, 0.46, n);
    const settle = ss(0.46, 0.56, n);
    const recoil = ss(0.62, 0.66, n) * (1 - ss(0.7, 0.86, n));
    const active = 1 - ss(0.86, 0.98, n);
    // Micro-oscilação de mira antes do disparo (respiração contida).
    const sway = Math.sin(n * Math.PI * 6) * 0.012 * settle * (1 - recoil);

    // Empurra a vítima para longe e ergue o fuzil em apoio de ombro.
    rig.torso.rotation.set((0.22 * shove - 0.1 * raise + 0.12 * recoil + sway) * active, (-0.3 * shove + 0.16 * raise) * active, 0);
    rig.head.rotation.set((-0.08 * raise) * active, (0.14 * shove) * active, 0);
    rig.leftArm.rotation.set((-1.5 * shove) * active, 0, (0.4 * shove) * active);
    rig.leftForearm.rotation.set((-0.9 * shove) * active, 0, 0);

    holdWeapon(rig, raise * active, (raise * 0.85 + shove * 0.15) * active);
    rig.rightArm.rotation.x += 0.24 * recoil * active;
    rig.rightForearm.rotation.x += 0.2 * recoil * active;

    rig.leftLeg.rotation.set((-0.3 * shove + 0.16 * raise) * active, 0, 0.06 * shove * active);
    rig.rightLeg.rotation.set((0.32 * shove - 0.12 * raise + 0.2 * recoil) * active, 0, -0.06 * shove * active);
    rig.leftShin.rotation.set((0.35 * shove + 0.2 * raise) * active, 0, 0);
    rig.rightShin.rotation.set((0.25 * shove + 0.15 * raise) * active, 0, 0);
    resetLegs(rig);
  },
  victim: (rig, ctx) => {
    const { n, fall, groundY } = ctx;
    const shoved = ss(0.04, 0.24, n);
    const stagger = ss(0.24, 0.5, n);
    const impact = ss(0.62, 0.68, n);
    const thrown = ss(0.66, 0.86, n);

    // Cambaleia de costas e é arremessado pelo impacto no peito.
    rig.group.position.set(
      ctx.x,
      groundY + 0.1 * stagger * (1 - fall) + 0.2 * thrown * (1 - fall) + 0.12 * fall,
      ctx.z
    );
    rig.group.rotation.set(-1.45 * fall, ctx.yaw + 0.35 * stagger, -0.15 * impact * (1 - fall), 'YXZ');

    rig.torso.rotation.set(-0.16 * shoved - 0.45 * impact, 0.2 * stagger, 0.2 * impact * (1 - fall));
    rig.head.rotation.set(0.2 * shoved - 0.4 * impact, 0.3 * stagger, 0);
    rig.leftArm.rotation.set(-0.9 * shoved - 0.7 * stagger - 1.0 * impact, 0, 0.5 * shoved + 0.45 * impact);
    rig.rightArm.rotation.set(-0.85 * shoved - 0.65 * stagger - 0.9 * impact, 0, -0.45 * shoved - 0.4 * impact);
    rig.leftForearm.rotation.set(-0.8 * shoved - 0.4 * impact, 0, 0);
    rig.rightForearm.rotation.set(-0.7 * shoved - 0.35 * impact, 0, 0);

    rig.leftLeg.rotation.set(-0.35 * stagger - 0.5 * thrown * (1 - fall) + 0.24 * fall, 0, 0.12 * stagger);
    rig.rightLeg.rotation.set(-0.5 * stagger - 0.4 * thrown * (1 - fall) + 0.2 * fall, 0, -0.12 * stagger);
    rig.leftShin.rotation.set(0.55 * stagger + 0.45 * thrown * (1 - fall) + 0.3 * fall, 0, 0);
    rig.rightShin.rotation.set(0.7 * stagger + 0.5 * thrown * (1 - fall) + 0.26 * fall, 0, 0);
    resetLegs(rig);
  },
};

/** As 5 variações, na ordem em que são sorteadas (sem repetir a anterior). */
export const FINISHERS: FinisherVariant[] = [pistolExec, rifleButt, shotgun, smgBurst, sniperExec];

/** Sorteia a próxima variação evitando repetir a última usada. */
export function pickFinisher(lastId: FinisherId | null): FinisherVariant {
  const pool = lastId ? FINISHERS.filter((f) => f.id !== lastId) : FINISHERS;
  return pool[Math.floor(Math.random() * pool.length)] ?? FINISHERS[0];
}

