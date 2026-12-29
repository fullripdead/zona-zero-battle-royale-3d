import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import type { OperatorRig } from '../world/PropsAndModels';

/**
 * Ragdoll real (cannon-es) para os operadores abatidos.
 *
 * O corpo é o MESMO modelo do jogo: em vez de criar caixas novas, as 6 peças
 * articuladas do rig (torso, cabeça, 2 braços e 2 pernas) são soltas da
 * hierarquia e passam a seguir corpos físicos com juntas. Assim o visual
 * (texturas, colete, capacete, arma na mão) não muda.
 *
 * Quando o corpo termina, as peças voltam para o rig original com as
 * transformações locais guardadas — o bot pode renascer (TDM) sem peças faltando.
 */

export interface RagdollImpulse {
  /** Velocidade horizontal aplicada ao corpo (m/s) */
  vx: number;
  /** Velocidade vertical (m/s) */
  vy: number;
  vz: number;
  /** Altura do piso no ponto de morte */
  groundY: number;
  /** Multiplicador de giro inicial (explosão usa > 1 para o corpo rodopiar) */
  spin?: number;
  /**
   * Freio de giro no chão (1/s). 0 = desligado. Animais usam um valor alto para o
   * corpo parar de rodar em vez de ficar girando para sempre.
   */
  groundSpinDamp?: number;
}

interface PartDef {
  part: THREE.Object3D;
  size: { x: number; y: number; z: number };
  center: { x: number; y: number; z: number };
  mass: number;
}

interface RestoreRecord {
  obj: THREE.Object3D;
  parent: THREE.Object3D;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

export interface RagdollPartSpec {
  obj: THREE.Object3D;
  /** Tamanho da caixa de colisão local (m). */
  size: { x: number; y: number; z: number };
  /** Deslocamento do centro da caixa em relação à origem da peça. */
  center?: { x: number; y: number; z: number };
  /** Ponto de encaixe (junta) no espaço local da peça. Sem ele, usa a origem. */
  anchor?: { x: number; y: number; z: number };
  mass: number;
}

interface Entry {
  groundY: number;
  groundSpinDamp: number;
  /** Tempo de vida e tempo parado (usados para congelar o corpo no chão). */
  age: number;
  calm: number;
  frozen: boolean;
  bodies: CANNON.Body[];
  constraints: CANNON.Constraint[];
  links: Array<{ obj: THREE.Object3D; body: CANNON.Body }>;
  restore: RestoreRecord[];
}

const GRAVITY = -21.5; // mesma gravidade do jogo (movementConfig.gravityUp)
const STEP = 1 / 60;

export class RagdollSystem {
  private world: CANNON.World;
  private entries = new Map<string, Entry>();
  private static readonly MAX_ACTIVE = 10;
  /** Contador para dar a cada ragdoll um grupo de colisão próprio (ver nextCollisionGroup). */
  private filterSeq = 0;

  /**
   * Grupo de colisão exclusivo por ragdoll: as peças do MESMO corpo não colidem
   * entre si (as caixas do tronco e dos membros se sobrepõem e travavam o corpo
   * suspenso no ar), mas corpos de ragdolls diferentes continuam colidindo.
   */
  private nextCollisionGroup(): number {
    this.filterSeq = (this.filterSeq % 30) + 1;
    return 1 << this.filterSeq;
  }

  private setCollisionFilter(body: CANNON.Body, group: number): void {
    body.collisionFilterGroup = group;
    body.collisionFilterMask = ~group;
  }

  constructor(
    private scene: THREE.Scene,
    private maxActive = RagdollSystem.MAX_ACTIVE
  ) {
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, GRAVITY, 0) });
    (this.world.solver as CANNON.GSSolver).iterations = 8;
    this.world.allowSleep = true;
    this.world.defaultContactMaterial.friction = 0.55;
    this.world.defaultContactMaterial.restitution = 0.04;
  }

  public get activeCount(): number {
    return this.entries.size;
  }

  public isActive(id: string): boolean {
    return this.entries.has(id);
  }

  /** Posição atual do tronco do ragdoll (para a câmera acompanhar o corpo arremessado). */
  public getPosition(id: string, out: THREE.Vector3): boolean {
    const entry = this.entries.get(id);
    const body = entry?.bodies[0];
    if (!body) return false;
    out.set(body.position.x, body.position.y, body.position.z);
    return true;
  }

  /**
   * Solta o corpo do bot na física. Retorna false quando não há vaga/corpo válido,
   * e nesse caso o jogo segue com a animação antiga.
   */
  public start(id: string, rig: OperatorRig, impulse: RagdollImpulse): boolean {
    if (this.entries.has(id)) return false;
    if (this.entries.size >= this.maxActive) return false;

    rig.group.updateMatrixWorld(true);

    const defs: PartDef[] = [
      { part: rig.torso, size: { x: 0.5, y: 0.64, z: 0.32 }, center: { x: 0, y: 0.33, z: 0 }, mass: 6 },
      { part: rig.head, size: { x: 0.3, y: 0.32, z: 0.32 }, center: { x: 0, y: 0.02, z: 0 }, mass: 1.4 },
      { part: rig.leftArm, size: { x: 0.2, y: 0.58, z: 0.22 }, center: { x: 0, y: -0.29, z: 0.06 }, mass: 1.6 },
      { part: rig.rightArm, size: { x: 0.2, y: 0.58, z: 0.22 }, center: { x: 0, y: -0.29, z: 0.06 }, mass: 1.6 },
      { part: rig.leftLeg, size: { x: 0.22, y: 0.82, z: 0.24 }, center: { x: 0, y: -0.4, z: 0.02 }, mass: 2.6 },
      { part: rig.rightLeg, size: { x: 0.22, y: 0.82, z: 0.24 }, center: { x: 0, y: -0.4, z: 0.02 }, mass: 2.6 },
    ];

    const restore: RestoreRecord[] = [];
    const bodies: CANNON.Body[] = [];
    const links: Array<{ obj: THREE.Object3D; body: CANNON.Body }> = [];
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    const collisionGroup = this.nextCollisionGroup();

    for (const def of defs) {
      const obj = def.part;
      restore.push({
        obj,
        parent: obj.parent ?? rig.group,
        position: obj.position.clone(),
        quaternion: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      });

      obj.getWorldPosition(worldPos);
      obj.getWorldQuaternion(worldQuat);
      // Solta a peça para a cena, mantendo a posição/rotação no mundo
      this.scene.attach(obj);

      const body = new CANNON.Body({
        mass: def.mass,
        position: new CANNON.Vec3(worldPos.x, worldPos.y, worldPos.z),
        linearDamping: 0.02,
        angularDamping: 0.3,
      });
      body.addShape(
        new CANNON.Box(new CANNON.Vec3(def.size.x / 2, def.size.y / 2, def.size.z / 2)),
        new CANNON.Vec3(def.center.x, def.center.y, def.center.z)
      );
      body.quaternion.set(worldQuat.x, worldQuat.y, worldQuat.z, worldQuat.w);
      body.sleepSpeedLimit = 0.1;
      body.sleepTimeLimit = 0.7;
      this.setCollisionFilter(body, collisionGroup);
      body.velocity.set(
        impulse.vx + (Math.random() - 0.5) * 0.55,
        impulse.vy + (Math.random() - 0.5) * 0.35,
        impulse.vz + (Math.random() - 0.5) * 0.55
      );
      const spin = impulse.spin ?? 1;
      body.angularVelocity.set(
        (Math.random() - 0.5) * 5.5 * spin,
        (Math.random() - 0.5) * 5.5 * spin,
        (Math.random() - 0.5) * 5.5 * spin
      );
      this.world.addBody(body);
      bodies.push(body);
      links.push({ obj, body });
    }

    const [torso, head, armL, armR, legL, legR] = bodies;
    const constraints: CANNON.Constraint[] = [];
    const joint = (
      a: CANNON.Body,
      pa: [number, number, number],
      b: CANNON.Body,
      pb: [number, number, number]
    ) => {
      const c = new CANNON.PointToPointConstraint(
        a,
        new CANNON.Vec3(pa[0], pa[1], pa[2]),
        b,
        new CANNON.Vec3(pb[0], pb[1], pb[2])
      );
      this.world.addConstraint(c);
      constraints.push(c);
    };
    // Pescoço
    joint(torso, [0, 0.77, 0], head, [0, 0, 0]);
    // Ombros
    joint(torso, [0.32, 0.56, 0], armL, [0, 0, 0]);
    joint(torso, [-0.32, 0.56, 0], armR, [0, 0, 0]);
    // Quadris
    joint(torso, [0.135, 0, 0], legL, [0, 0, 0]);
    joint(torso, [-0.135, 0, 0], legR, [0, 0, 0]);

    const entry: Entry = {
      groundY: impulse.groundY,
      groundSpinDamp: impulse.groundSpinDamp ?? 0,
      age: 0,
      calm: 0,
      frozen: false,
      bodies,
      constraints,
      links,
      restore,
    };
    this.settleOnGround(entry);
    this.entries.set(id, entry);
    return true;
  }

  /**
   * Ragdoll genérico (animais, monstros, bosses): solta as peças visuais na física e
   * liga cabeça/pernas ao corpo com juntas. A peça 0 é o corpo central.
   */
  public startParts(id: string, parts: RagdollPartSpec[], impulse: RagdollImpulse): boolean {
    if (this.entries.has(id)) return false;
    if (this.entries.size >= this.maxActive) return false;
    if (parts.length === 0) return false;

    const restore: RestoreRecord[] = [];
    const bodies: CANNON.Body[] = [];
    const links: Array<{ obj: THREE.Object3D; body: CANNON.Body }> = [];
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    const collisionGroup = this.nextCollisionGroup();

    for (const def of parts) {
      const obj = def.obj;
      restore.push({
        obj,
        parent: obj.parent ?? this.scene,
        position: obj.position.clone(),
        quaternion: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      });
      obj.getWorldPosition(worldPos);
      obj.getWorldQuaternion(worldQuat);
      this.scene.attach(obj);

      const body = new CANNON.Body({
        mass: def.mass,
        position: new CANNON.Vec3(worldPos.x, worldPos.y, worldPos.z),
        linearDamping: 0.04,
        angularDamping: 0.35,
      });
      const c = def.center ?? { x: 0, y: 0, z: 0 };
      body.addShape(
        new CANNON.Box(new CANNON.Vec3(def.size.x / 2, def.size.y / 2, def.size.z / 2)),
        new CANNON.Vec3(c.x, c.y, c.z)
      );
      body.quaternion.set(worldQuat.x, worldQuat.y, worldQuat.z, worldQuat.w);
      body.sleepSpeedLimit = 0.12;
      body.sleepTimeLimit = 0.8;
      this.setCollisionFilter(body, collisionGroup);
      body.velocity.set(
        impulse.vx + (Math.random() - 0.5) * 0.6,
        impulse.vy + (Math.random() - 0.5) * 0.4,
        impulse.vz + (Math.random() - 0.5) * 0.6
      );
      const spin = impulse.spin ?? 1;
      body.angularVelocity.set(
        (Math.random() - 0.5) * 5.0 * spin,
        (Math.random() - 0.5) * 5.0 * spin,
        (Math.random() - 0.5) * 5.0 * spin
      );
      this.world.addBody(body);
      bodies.push(body);
      links.push({ obj, body });
    }

    // Juntas: cada peça extra presa ao corpo central no ponto em que estava.
    const constraints: CANNON.Constraint[] = [];
    const core = bodies[0];
    for (let i = 1; i < bodies.length; i++) {
      const b = bodies[i];
      // Encaixe real da peça (ex.: coxa no topo da perna) para a junta não deixar a
      // peça girar solta em volta do próprio centro.
      const a = parts[i].anchor ?? { x: 0, y: 0, z: 0 };
      const anchor = new CANNON.Vec3(a.x, a.y, a.z);
      const world = b.pointToWorldFrame(anchor);
      const local = core.pointToLocalFrame(world);
      // Se a peça estava muito longe do corpo, limita a âncora para a junta não explodir.
      const lim = 3.2;
      local.x = Math.max(-lim, Math.min(lim, local.x));
      local.y = Math.max(-lim, Math.min(lim, local.y));
      local.z = Math.max(-lim, Math.min(lim, local.z));
      const c = new CANNON.PointToPointConstraint(core, local, b, anchor);
      this.world.addConstraint(c);
      constraints.push(c);
    }

    const entry: Entry = {
      groundY: impulse.groundY,
      groundSpinDamp: impulse.groundSpinDamp ?? 0,
      age: 0,
      calm: 0,
      frozen: false,
      bodies,
      constraints,
      links,
      restore,
    };
    this.settleOnGround(entry);
    this.entries.set(id, entry);
    return true;
  }

  /**
   * Piso próprio de cada ragdoll (sem CANNON.Plane): vários planos infinitos em alturas
   * diferentes no mesmo mundo se empurravam e lançavam os corpos ao céu. Aqui cada
   * corpo é apoiado na altura do chão do seu próprio ponto de morte.
   */
  private settleOnGround(entry: Entry): void {
    for (const link of entry.links) {
      const body = link.body;
      const shape = body.shapes[0] as CANNON.Box | undefined;
      if (!shape || !shape.halfExtents) continue;
      const he = shape.halfExtents;
      const off = body.shapeOffsets[0] ?? new CANNON.Vec3();
      const q = body.quaternion;
      const x = q.x;
      const y = q.y;
      const z = q.z;
      const w = q.w;
      // Linha Y da matriz de rotação (mundo): altura do centro e extensão da caixa.
      const m10 = 2 * (x * y + w * z);
      const m11 = 1 - 2 * (x * x + z * z);
      const m12 = 2 * (y * z - w * x);
      const offY = m10 * off.x + m11 * off.y + m12 * off.z;
      const extY = Math.abs(m10) * he.x + Math.abs(m11) * he.y + Math.abs(m12) * he.z;
      const lowest = body.position.y + offY - extY;
      const onGround = lowest <= entry.groundY + 0.12;
      if (lowest < entry.groundY) {
        body.position.y += entry.groundY - lowest;
        if (body.velocity.y < 0) body.velocity.y = 0;
        body.velocity.x *= 0.86;
        body.velocity.z *= 0.86;
        body.angularVelocity.x *= 0.9;
        body.angularVelocity.y *= 0.9;
        body.angularVelocity.z *= 0.9;
      }
      // Atrito de giro no chão: aplica sempre que a peça está apoiada, não só
      // quando penetra o piso. Sem isto o corpo gira como pião para sempre.
      if (onGround) {
        body.velocity.x *= 0.94;
        body.velocity.z *= 0.94;
        body.angularVelocity.x *= 0.92;
        body.angularVelocity.y *= 0.92;
        body.angularVelocity.z *= 0.92;
        if (entry.groundSpinDamp > 0) {
          const k = Math.exp(-entry.groundSpinDamp * STEP);
          body.angularVelocity.scale(k, body.angularVelocity);
        }
      }
    }
  }

  /**
   * Congela o corpo no chão: tira da física e zera as velocidades. Sem isto o
   * ragdoll de animal fica tremendo/girando para sempre por causa das juntas.
   */
  private freeze(entry: Entry): void {
    entry.frozen = true;
    for (const c of entry.constraints) this.world.removeConstraint(c);
    entry.constraints = [];
    for (const b of entry.bodies) {
      b.velocity.setZero();
      b.angularVelocity.setZero();
      this.world.removeBody(b);
    }
  }

  public step(delta: number): void {
    if (this.entries.size === 0) return;
    let anyActive = false;
    for (const entry of this.entries.values()) {
      if (!entry.frozen) {
        anyActive = true;
        break;
      }
    }
    if (anyActive) this.world.step(STEP, Math.min(delta, 1 / 30), 3);
    for (const entry of this.entries.values()) {
      if (!entry.frozen) {
        this.settleOnGround(entry);
        if (entry.groundSpinDamp > 0) {
          // Corpo de criatura: quando perde a velocidade, para de vez.
          entry.age += delta;
          let maxV = 0;
          let maxW = 0;
          for (const b of entry.bodies) {
            maxV = Math.max(maxV, b.velocity.length());
            maxW = Math.max(maxW, b.angularVelocity.length());
          }
          // Limites folgados: as juntas dão picos de velocidade curtos.
          if (entry.age > 1.0 && maxV < 0.9 && maxW < 2.2) {
            entry.calm += delta;
            if (entry.calm > 0.5) this.freeze(entry);
          } else {
            entry.calm = 0;
          }
        }
      }
      for (const link of entry.links) {
        link.obj.position.set(link.body.position.x, link.body.position.y, link.body.position.z);
        link.obj.quaternion.set(
          link.body.quaternion.x,
          link.body.quaternion.y,
          link.body.quaternion.z,
          link.body.quaternion.w
        );
      }
    }
  }

  /** Devolve as peças ao rig original (bot pode renascer) e limpa a física. */
  public release(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;

    if (!entry.frozen) {
      for (const link of entry.links) {
        this.world.removeBody(link.body);
      }
      for (const c of entry.constraints) {
        this.world.removeConstraint(c);
      }
    }

    for (const rec of entry.restore) {
      rec.obj.position.copy(rec.position);
      rec.obj.quaternion.copy(rec.quaternion);
      rec.obj.scale.copy(rec.scale);
      rec.parent.add(rec.obj);
    }

    this.entries.delete(id);
  }

  public clear(): void {
    for (const id of [...this.entries.keys()]) this.release(id);
  }

  /** Aplica impulso (tiro etc.) a um corpo em ragdoll específico. */
  public applyImpulse(id: string, dir: THREE.Vector3, force: number): void {
    const entry = this.entries.get(id);
    if (!entry || entry.frozen) return;
    for (const body of entry.bodies) {
      body.velocity.x += dir.x * force;
      body.velocity.y += dir.y * force;
      body.velocity.z += dir.z * force;
      body.angularVelocity.x += (Math.random() - 0.5) * force * 0.4;
      body.angularVelocity.y += (Math.random() - 0.5) * force * 0.4;
      body.angularVelocity.z += (Math.random() - 0.5) * force * 0.4;
      body.wakeUp();
    }
  }

  /**
   * Aplica impulso de explosão a todos os corpos em ragdoll dentro do raio.
   * Mantém a física ativa (sem congelar) para o corpo ser arremessado mesmo após a morte.
   */
  public applyBlast(center: THREE.Vector3, radius: number, force: number): void {
    for (const entry of this.entries.values()) {
      for (const body of entry.bodies) {
        const dx = body.position.x - center.x;
        const dy = body.position.y - (center.y + 0.2);
        const dz = body.position.z - center.z;
        const d = Math.hypot(dx, dy, dz);
        if (d < 0.01 || d > radius) continue;
        const k = 1 - d / radius;
        const f = force * k;
        body.velocity.x += (dx / d) * f;
        body.velocity.y += (dy / d) * f + k * 3.2;
        body.velocity.z += (dz / d) * f;
        body.angularVelocity.x += (Math.random() - 0.5) * f * 0.6;
        body.angularVelocity.y += (Math.random() - 0.5) * f * 0.6;
        body.angularVelocity.z += (Math.random() - 0.5) * f * 0.6;
        body.wakeUp();
      }
    }
  }
}
