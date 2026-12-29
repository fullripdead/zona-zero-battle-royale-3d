import * as THREE from 'three';
import { SurfaceType } from '../types';

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  grow: number;
  gravity: number;
  color: THREE.Color;
}

interface Tracer {
  active: boolean;
  life: number;
  maxLife: number;
}

interface ShellCasing {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  life: number;
}

interface Shockwave {
  active: boolean;
  life: number;
  maxLife: number;
  maxRadius: number;
  mesh: THREE.Mesh;
}

/**
 * Sistema completo de VFX com Object Pooling (zero GC no loop principal):
 * - Partículas instanciadas (fagulhas, poeira, lascas, fumaça, sangue leve, ambiente)
 * - Cápsulas ejetadas com física simples
 * - Marcas de bala (decals) com polygonOffset
 * - Onda de choque em explosões + rastros de projéteis (tracers)
 */
export class ParticleSystem {
  private particles: Particle[] = [];
  private instMesh: THREE.InstancedMesh;
  private maxParticles = 420;
  private colorDirty = false;
  private activeParticleCount = 0;
  private dummy = new THREE.Object3D();

  private tracers: Tracer[] = [];
  private maxTracers = 56;
  /** Todos os rastros de bala em UM InstancedMesh (1 draw call em vez de até 56). */
  private tracerInst!: THREE.InstancedMesh;
  private tracerDummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  // Pool de cápsulas ejetadas
  private shells: ShellCasing[] = [];
  private shellInst: THREE.InstancedMesh;
  private maxShells = 48;

  // Pool circular de marcas de bala (decals) em UM InstancedMesh (1 draw call em vez de até 45).
  private decalInst!: THREE.InstancedMesh;
  private decalIndex = 0;
  private maxDecals = 45;

  // Pool de ondas de choque
  private shockwaves: Shockwave[] = [];

  private smokeVolumes: {
    pos: THREE.Vector3;
    radius: number;
    timer: number;
    maxDuration: number;
    emitTimer: number;
    colorHex: number;
    blocksVision: boolean;
  }[] = [];
  private qualityScale = 1.0;
  private tmpQuat = new THREE.Quaternion();
  private upVec = new THREE.Vector3(0, 0, 1);
  private tmpSpawnPos = new THREE.Vector3();
  private tmpSpawnVel = new THREE.Vector3();

  constructor(private scene: THREE.Scene) {
    const pGeo = new THREE.IcosahedronGeometry(0.28, 0);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    this.instMesh = new THREE.InstancedMesh(pGeo, pMat, this.maxParticles);
    this.instMesh.frustumCulled = false;
    this.instMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        scale: 1,
        grow: 0,
        gravity: 0,
        color: new THREE.Color(0xffffff),
      });
      this.instMesh.setMatrixAt(i, this.zeroMatrix);
      this.instMesh.setColorAt(i, this.tmpColor.setHex(0xffffff));
    }
    this.instMesh.instanceMatrix.needsUpdate = true;
    if (this.instMesh.instanceColor) this.instMesh.instanceColor.needsUpdate = true;
    scene.add(this.instMesh);

    // Rastros de bala: UM InstancedMesh para todos os tracers (1 draw call em vez de até 56).
    const tGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 4);
    tGeo.rotateX(Math.PI / 2);
    const tMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    this.tracerInst = new THREE.InstancedMesh(tGeo, tMat, this.maxTracers);
    this.tracerInst.frustumCulled = false;
    this.tracerInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.maxTracers; i++) {
      this.tracerInst.setMatrixAt(i, this.zeroMatrix);
      this.tracerInst.setColorAt(i, this.tmpColor.setHex(0xfef08a));
      this.tracers.push({ active: false, life: 0, maxLife: 0.085 });
    }
    this.tracerInst.instanceMatrix.needsUpdate = true;
    if (this.tracerInst.instanceColor) this.tracerInst.instanceColor.needsUpdate = true;
    scene.add(this.tracerInst);

    // Cápsulas de munição (latão)
    const shellGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.048, 6);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xd9a441,
      metalness: 0.85,
      roughness: 0.25,
    });
    this.shellInst = new THREE.InstancedMesh(shellGeo, shellMat, this.maxShells);
    this.shellInst.frustumCulled = false;
    this.shellInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.maxShells; i++) {
      this.shells.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        spin: new THREE.Vector3(),
        life: 0,
      });
      this.shellInst.setMatrixAt(i, this.zeroMatrix);
    }
    this.shellInst.instanceMatrix.needsUpdate = true;
    scene.add(this.shellInst);

    // Decals de marcas de impacto: UM InstancedMesh (1 draw call em vez de até 45).
    const decalGeo = new THREE.CircleGeometry(0.095, 8);
    const decalMat = new THREE.MeshBasicMaterial({
      color: 0x111214,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.decalInst = new THREE.InstancedMesh(decalGeo, decalMat, this.maxDecals);
    this.decalInst.frustumCulled = false;
    this.decalInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.maxDecals; i++) {
      this.decalInst.setMatrixAt(i, this.zeroMatrix);
    }
    this.decalInst.instanceMatrix.needsUpdate = true;
    scene.add(this.decalInst);

    // Ondas de choque (explosões)
    const swGeo = new THREE.RingGeometry(0.65, 1.0, 24);
    swGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const swMesh = new THREE.Mesh(
        swGeo,
        new THREE.MeshBasicMaterial({
          color: 0xfdba74,
          transparent: true,
          opacity: 0.75,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      swMesh.visible = false;
      scene.add(swMesh);
      this.shockwaves.push({ active: false, life: 0, maxLife: 0.35, maxRadius: 10, mesh: swMesh });
    }
  }

  public getActiveCount(): number {
    return this.activeParticleCount;
  }

  /**
   * Mostra/oculta os efeitos que nascem escondidos (rastros, marcas de bala, ondas
   * de choque) para o `renderer.compile` pré-compilar os shaders deles.
   * Sem isso o primeiro tiro ou a primeira explosão da partida compila o programa
   * na hora e congela 1-2 frames no meio do combate (engasgo clássico de stutter).
   */
  public setPoolsVisibleForCompile(visible: boolean): void {
    this.tracerInst.visible = visible;
    this.decalInst.visible = visible;
    this.shockwaves.forEach((s) => (s.mesh.visible = visible));
  }

  /** Devolve os pools ao estado normal depois do warmup de shaders. */
  public resetPoolsVisibility(): void {
    // Tracers e decals ficam sempre visíveis: instâncias inativas usam matriz zero.
    this.tracerInst.visible = true;
    this.decalInst.visible = true;
    this.shockwaves.forEach((s) => (s.mesh.visible = false));
  }

  private spawnParticle(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: number,
    scale: number,
    maxLife: number,
    gravity = 0,
    grow = 0
  ): void {
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.pos.copy(pos);
        p.vel.copy(vel);
        p.life = maxLife;
        p.maxLife = maxLife;
        p.scale = scale;
        p.grow = grow;
        p.gravity = gravity;
        p.color.setHex(colorHex);
        this.instMesh.setColorAt(i, p.color);
        // Só marca para upload no fim do frame: marcar por partícula reenviava o
        // buffer inteiro de cores a cada disparo (dezenas de uploads por frame).
        this.colorDirty = true;
        return;
      }
    }
  }

  public spawnTracer(start: THREE.Vector3, end: THREE.Vector3, colorHex = 0xfef08a): void {
    for (let i = 0; i < this.maxTracers; i++) {
      const t = this.tracers[i];
      if (!t.active) {
        t.active = true;
        t.life = 0.085;
        t.maxLife = 0.085;
        const dist = start.distanceTo(end);
        // Reutiliza o mesmo Object3D auxiliar: zero alocação por disparo.
        this.tracerDummy.position.copy(start).lerp(end, 0.5);
        this.tracerDummy.lookAt(end);
        this.tracerDummy.scale.set(1, 1, Math.max(0.5, dist));
        this.tracerDummy.updateMatrix();
        this.tracerInst.setMatrixAt(i, this.tracerDummy.matrix);
        this.tracerInst.setColorAt(i, this.tmpColor.setHex(colorHex));
        this.tracerInst.instanceMatrix.needsUpdate = true;
        if (this.tracerInst.instanceColor) this.tracerInst.instanceColor.needsUpdate = true;
        return;
      }
    }
  }

  /** Ejeta cápsula girando para a direita da câmera */
  public spawnShellCasing(pos: THREE.Vector3, rightDir: THREE.Vector3): void {
    for (let i = 0; i < this.maxShells; i++) {
      const s = this.shells[i];
      if (!s.active) {
        s.active = true;
        s.pos.copy(pos);
        this.tmpSpawnVel.set(
          (Math.random() - 0.5) * 0.4,
          2.0 + Math.random() * 0.9,
          (Math.random() - 0.5) * 0.4
        );
        s.vel
          .copy(rightDir)
          .multiplyScalar(2.4 + Math.random() * 1.4)
          .add(this.tmpSpawnVel);
        s.rot.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        s.spin.set(14 + Math.random() * 10, 10 + Math.random() * 10, 18);
        s.life = 1.4;
        return;
      }
    }
  }

  /** Cria marca de tiro (decal) orientada à normal da superfície atingida */
  public spawnBulletDecal(pos: THREE.Vector3, normal: THREE.Vector3): void {
    const i = this.decalIndex;
    this.decalIndex = (this.decalIndex + 1) % this.maxDecals;
    this.tracerDummy.position.copy(pos).addScaledVector(normal, 0.025);
    // Quaternion da normal + giro aleatório no mesmo quaternion (sem alocar Euler/Matrix4).
    this.tmpQuat.setFromUnitVectors(this.upVec, normal);
    this.tracerDummy.quaternion.copy(this.tmpQuat);
    this.tracerDummy.rotateZ(Math.random() * Math.PI * 2);
    const sc = 0.8 + Math.random() * 0.5;
    this.tracerDummy.scale.set(sc, sc, sc);
    this.tracerDummy.updateMatrix();
    this.decalInst.setMatrixAt(i, this.tracerDummy.matrix);
    this.decalInst.instanceMatrix.needsUpdate = true;
  }

  /** Impacto visual diferenciado por superfície */
  public spawnSurfaceImpact(pos: THREE.Vector3, normal: THREE.Vector3, surface: SurfaceType): void {
    this.spawnBulletDecal(pos, normal);
    let count = 6;
    let color = 0xa1a1aa;
    let scale = 0.36;
    let grav = 10;

    if (surface === 'metal') {
      count = 8;
      color = 0xfbbf24; // Fagulhas douradas
      scale = 0.25;
      grav = 14;
    } else if (surface === 'wood') {
      count = 7;
      color = 0x9a6b3f; // Lascas de madeira
      scale = 0.34;
      grav = 12;
    } else if (surface === 'water') {
      count = 8;
      color = 0xbae6fd; // Respingos
      scale = 0.45;
      grav = 11;
    } else if (surface === 'grass' || surface === 'sand') {
      count = 7;
      color = surface === 'sand' ? 0xd6b88d : 0x6b5c42; // Poeira/terra
      scale = 0.48;
      grav = 7;
    }

    for (let i = 0; i < count; i++) {
      this.tmpSpawnVel.set(
        normal.x * 3.5 + (Math.random() - 0.5) * 4.5,
        normal.y * 3.5 + Math.random() * 3.2 + 0.8,
        normal.z * 3.5 + (Math.random() - 0.5) * 4.5
      );
      this.spawnParticle(pos, this.tmpSpawnVel, color, scale, 0.3 + Math.random() * 0.22, grav, 0.25);
    }
  }

  /** Poeira levantada no chão ao dar slide, pular ou cair */
  public spawnDustBurst(pos: THREE.Vector3, count = 5): void {
    for (let i = 0; i < count; i++) {
      this.tmpSpawnVel.set(
        (Math.random() - 0.5) * 4.2,
        Math.random() * 2.1 + 0.5,
        (Math.random() - 0.5) * 4.2
      );
      this.spawnParticle(pos, this.tmpSpawnVel, 0x9ca38c, 0.44, 0.28 + Math.random() * 0.14, 5.5, 0.35);
    }
  }

  /** Mantido para acerto em combatentes (sangue leve) e fallback */
  public spawnImpact(pos: THREE.Vector3, isFlesh: boolean): void {
    const count = isFlesh ? 7 : 5;
    const color = isFlesh ? 0xdc2626 : 0xfbbf24;
    for (let i = 0; i < count; i++) {
      this.tmpSpawnVel.set((Math.random() - 0.5) * 6, Math.random() * 4 + 1, (Math.random() - 0.5) * 6);
      this.spawnParticle(
        pos,
        this.tmpSpawnVel,
        color,
        isFlesh ? 0.42 : 0.34,
        0.28 + Math.random() * 0.16,
        12,
        -0.45
      );
    }
  }

  /** Explosão completa com fogo, fumaça densa, detritos e onda de choque */
  public spawnExplosion(pos: THREE.Vector3, scaleMult = 1): void {
    // Onda de choque
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) {
        sw.active = true;
        sw.life = 0.36;
        sw.maxLife = 0.36;
        sw.maxRadius = 9.5 * scaleMult;
        sw.mesh.position.set(pos.x, pos.y + 0.25, pos.z);
        sw.mesh.scale.setScalar(0.5);
        sw.mesh.visible = true;
        break;
      }
    }

    for (let i = 0; i < 34; i++) {
      const isFire = i < 16;
      const isDebris = i >= 28;
      this.tmpSpawnVel.set(
        (Math.random() - 0.5) * (isDebris ? 20 : 14) * scaleMult,
        (Math.random() * (isDebris ? 14 : 10) + 2.5) * scaleMult,
        (Math.random() - 0.5) * (isDebris ? 20 : 14) * scaleMult
      );
      this.spawnParticle(
        pos,
        this.tmpSpawnVel,
        isFire ? (i % 2 === 0 ? 0xf97316 : 0xfacc15) : isDebris ? 0x18181b : 0x3f3f46,
        (isFire ? 1.8 : isDebris ? 0.45 : 2.8) * scaleMult,
        isFire ? 0.55 : isDebris ? 0.95 : 1.75,
        isDebris ? 19 : isFire ? 4 : -1.4,
        isFire ? 1.6 : isDebris ? 0 : 3.8
      );
    }
  }

  /** Ajusta a densidade de emissão de partículas em dispositivos mais fracos */
  public setQualityScale(scale: number): void {
    // Piso 0.12: antes o clamp em 0.35 anulava os valores bem baixos pedidos pelo
    // GameEngine para celular fraco (0.10–0.22), mantendo fumaça/poeira pesadas.
    this.qualityScale = THREE.MathUtils.clamp(scale, 0.12, 1.0);
  }

  /** Nuvem de fumaça volumétrica no chão (granada dura 20s contínuos e cega visão dos bots) */
  public spawnSmokeCloud(pos: THREE.Vector3, colorHex = 0xcbd5e1, duration = 20, radius = 9.2): void {
    const isTacticalSmoke = duration >= 8;
    if (duration > 3) {
      this.smokeVolumes.push({
        pos: pos.clone(),
        radius: isTacticalSmoke ? radius : 5.0,
        timer: duration,
        maxDuration: duration,
        emitTimer: 0.14,
        colorHex,
        blocksVision: isTacticalSmoke,
      });
    }
    const baseCount = isTacticalSmoke ? Math.round(20 * this.qualityScale) : 4;
    const spreadR = isTacticalSmoke ? radius * 0.62 : 1.3;
    for (let i = 0; i < baseCount; i++) {
      const ang = (i / Math.max(1, baseCount)) * Math.PI * 2 + Math.random() * 0.5;
      const dist = isTacticalSmoke ? Math.pow(Math.random(), 0.7) * spreadR : Math.random() * spreadR;
      this.tmpSpawnPos.set(
        pos.x + Math.cos(ang) * dist,
        pos.y + (isTacticalSmoke ? 0.55 + Math.random() * 2.1 : 0.8 + Math.random() * 1.8),
        pos.z + Math.sin(ang) * dist
      );
      this.tmpSpawnVel.set(
        (Math.random() - 0.5) * (isTacticalSmoke ? 1.1 : 1.3),
        isTacticalSmoke ? 0.22 + Math.random() * 0.42 : 0.7 + Math.random() * 0.9,
        (Math.random() - 0.5) * (isTacticalSmoke ? 1.1 : 1.3)
      );
      this.spawnParticle(
        this.tmpSpawnPos,
        this.tmpSpawnVel,
        colorHex,
        (isTacticalSmoke ? 5.6 : 1.8) + Math.random() * (isTacticalSmoke ? 2.6 : 1.4),
        isTacticalSmoke ? 3.8 + Math.random() * 1.8 : Math.min(duration, 4.0),
        isTacticalSmoke ? -0.06 : -0.35,
        isTacticalSmoke ? 1.65 : 2.0
      );
    }
  }

  /** Poeira/folhas sutis ao vento ao redor do jogador */
  public spawnAmbientDust(center: THREE.Vector3): void {
    if (this.qualityScale < 0.55) return;
    this.tmpSpawnPos.set(
      center.x + (Math.random() - 0.5) * 34,
      center.y + 0.5 + Math.random() * 7,
      center.z + (Math.random() - 0.5) * 34
    );
    this.tmpSpawnVel.set(1.4 + Math.random(), -0.15 + Math.random() * 0.3, 0.7);
    this.spawnParticle(
      this.tmpSpawnPos,
      this.tmpSpawnVel,
      0xd6d3c9,
      0.16 + Math.random() * 0.14,
      2.4,
      0,
      0
    );
  }

  /** Chamas ascendentes para poças de Molotov */
  public spawnFireFlame(pos: THREE.Vector3, radius = 4.6): void {
    const count = this.qualityScale < 0.6 ? 2 : 3;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius * 0.85;
      this.tmpSpawnPos.set(
        pos.x + Math.cos(a) * r,
        pos.y + 0.15 + Math.random() * 0.35,
        pos.z + Math.sin(a) * r
      );
      this.tmpSpawnVel.set(
        (Math.random() - 0.5) * 1.4,
        2.6 + Math.random() * 2.4,
        (Math.random() - 0.5) * 1.4
      );
      const color = i === 0 ? 0xfef08a : i === 1 ? 0xf97316 : 0xef4444;
      this.spawnParticle(
        this.tmpSpawnPos,
        this.tmpSpawnVel,
        color,
        0.58 + Math.random() * 0.45,
        0.42 + Math.random() * 0.25,
        -1.2,
        0.55
      );
    }
  }

  /** Retorna true se a posição estiver dentro de uma nuvem ativa de fumaça no chão */
  public isPointInSmoke(p: THREE.Vector3): boolean {
    for (let i = 0; i < this.smokeVolumes.length; i++) {
      const sv = this.smokeVolumes[i];
      if (!sv.blocksVision || sv.timer <= 0.45) continue;
      const dy = p.y - sv.pos.y;
      if (dy < -1.5 || dy > 6.2) continue;
      const dx = p.x - sv.pos.x;
      const dz = p.z - sv.pos.z;
      if (dx * dx + dz * dz < sv.radius * sv.radius) return true;
    }
    return false;
  }

  /** Retorna true se a linha de visão (a -> b) atravessar qualquer nuvem de fumaça ativa */
  public isSegmentBlockedBySmoke(a: THREE.Vector3, b: THREE.Vector3): boolean {
    if (this.smokeVolumes.length === 0) return false;
    const abX = b.x - a.x;
    const abY = b.y - a.y;
    const abZ = b.z - a.z;
    const abLenSq = abX * abX + abY * abY + abZ * abZ;
    if (abLenSq < 0.001) return this.isPointInSmoke(a);

    for (let i = 0; i < this.smokeVolumes.length; i++) {
      const sv = this.smokeVolumes[i];
      if (!sv.blocksVision || sv.timer <= 0.45) continue;
      const cy = sv.pos.y + 2.0;
      const t = THREE.MathUtils.clamp(
        ((sv.pos.x - a.x) * abX + (cy - a.y) * abY + (sv.pos.z - a.z) * abZ) / abLenSq,
        0,
        1
      );
      const closestX = a.x + abX * t;
      const closestY = a.y + abY * t;
      const closestZ = a.z + abZ * t;
      const dx = closestX - sv.pos.x;
      const dz = closestZ - sv.pos.z;
      const dy = closestY - cy;
      if (Math.abs(dy) <= 3.8 && dx * dx + dz * dz <= sv.radius * sv.radius) {
        return true;
      }
    }
    return false;
  }

  /** Intensidade [0..1] de neblina caso a câmera do jogador esteja dentro da granada de fumaça */
  public getSmokeImmersion(p: THREE.Vector3): number {
    let best = 0;
    for (let i = 0; i < this.smokeVolumes.length; i++) {
      const sv = this.smokeVolumes[i];
      if (!sv.blocksVision || sv.timer <= 0.2) continue;
      const dy = p.y - sv.pos.y;
      if (dy < -1.5 || dy > 5.8) continue;
      const d = Math.hypot(p.x - sv.pos.x, p.z - sv.pos.z);
      if (d < sv.radius) {
        const edgeFade = THREE.MathUtils.clamp(1 - d / sv.radius, 0, 1);
        const timeFade = THREE.MathUtils.clamp(sv.timer / 2.5, 0, 1);
        const amt = Math.pow(edgeFade, 0.55) * timeFade;
        if (amt > best) best = amt;
      }
    }
    return best;
  }

  public update(delta: number): void {
    for (let i = this.smokeVolumes.length - 1; i >= 0; i--) {
      const sv = this.smokeVolumes[i];
      sv.timer -= delta;
      if (sv.timer <= 0) {
        this.smokeVolumes.splice(i, 1);
        continue;
      }
      // Emissão contínua de fumaça densa rente ao chão durante todos os 20 segundos
      if (sv.blocksVision && sv.timer > 2.0) {
        sv.emitTimer -= delta;
        if (sv.emitTimer <= 0) {
          sv.emitTimer = this.qualityScale < 0.65 ? 0.34 : 0.21;
          const puffs = this.qualityScale < 0.65 ? 2 : 3;
          const fadeOut = THREE.MathUtils.clamp((sv.timer - 1.5) / 3.0, 0.35, 1.0);
          for (let pIdx = 0; pIdx < puffs; pIdx++) {
            const ang = Math.random() * Math.PI * 2;
            const r = Math.pow(Math.random(), 0.72) * sv.radius * 0.76;
            this.tmpSpawnPos.set(
              sv.pos.x + Math.cos(ang) * r,
              sv.pos.y + 0.45 + Math.random() * 1.9,
              sv.pos.z + Math.sin(ang) * r
            );
            this.tmpSpawnVel.set(
              (Math.random() - 0.5) * 0.75,
              0.18 + Math.random() * 0.34,
              (Math.random() - 0.5) * 0.75
            );
            const shade = pIdx === 0 ? sv.colorHex : 0xdbe2ea;
            this.spawnParticle(
              this.tmpSpawnPos,
              this.tmpSpawnVel,
              shade,
              (5.2 + Math.random() * 2.5) * fadeOut,
              Math.min(sv.timer, 3.2 + Math.random() * 1.4),
              -0.04,
              1.45
            );
          }
        }
      }
    }

    let dirty = false;
    let activeCount = 0;
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life -= delta;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.instMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      activeCount++;
      p.vel.y -= p.gravity * delta;
      p.pos.addScaledVector(p.vel, delta);
      p.scale = Math.max(0.04, p.scale + p.grow * delta);
      const fade = p.life / p.maxLife;

      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(p.scale * (0.4 + 0.6 * fade));
      this.dummy.updateMatrix();
      this.instMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.activeParticleCount = activeCount;

    if (dirty) {
      this.instMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.colorDirty) {
      this.colorDirty = false;
      if (this.instMesh.instanceColor) this.instMesh.instanceColor.needsUpdate = true;
    }

    // Atualiza cápsulas
    let shellDirty = false;
    for (let i = 0; i < this.maxShells; i++) {
      const s = this.shells[i];
      if (!s.active) continue;
      shellDirty = true;
      s.life -= delta;
      if (s.life <= 0) {
        s.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.shellInst.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      s.vel.y -= 16 * delta;
      s.pos.addScaledVector(s.vel, delta);
      s.rot.x += s.spin.x * delta;
      s.rot.y += s.spin.y * delta;
      s.rot.z += s.spin.z * delta;
      this.dummy.position.copy(s.pos);
      this.dummy.rotation.copy(s.rot);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.shellInst.setMatrixAt(i, this.dummy.matrix);
    }
    if (shellDirty) this.shellInst.instanceMatrix.needsUpdate = true;

    // Atualiza tracers (InstancedMesh único: só mexe na matriz quando um tracer expira)
    let tracerDirty = false;
    for (let i = 0; i < this.maxTracers; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.life -= delta;
      if (t.life <= 0) {
        t.active = false;
        this.tracerInst.setMatrixAt(i, this.zeroMatrix);
        tracerDirty = true;
      }
    }
    if (tracerDirty) this.tracerInst.instanceMatrix.needsUpdate = true;

    // Atualiza ondas de choque
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.life -= delta;
      if (sw.life <= 0) {
        sw.active = false;
        sw.mesh.visible = false;
      } else {
        const p = 1 - sw.life / sw.maxLife;
        sw.mesh.scale.setScalar(0.6 + p * sw.maxRadius);
        (sw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.72;
      }
    }
  }
}
