import * as THREE from 'three';
import { MAP_HALF } from '../constants';
import { MOVEMENT_CONFIG } from '../movementConfig';
import { ColliderBox, VehicleData, VehicleType } from '../types';
import { createVehicleModel } from '../world/PropsAndModels';
import {
  groundHeightAt,
  groundNormalAt,
  visualGroundHeightAt,
  visualGroundNormalAt,
  WATER_LEVEL,
} from '../world/Terrain';
import { MapWorld } from '../world/MapBuilder';
import { ParticleSystem } from './ParticleSystem';

/**
 * Resistência (vida máxima) por tipo de veículo.
 * Blindado 6x6 e helicóptero são os mais fortes; quanto menor o veículo, mais rápido ele explode.
 */
export const VEHICLE_MAX_HP: Record<VehicleType, number> = {
  armored_suv: 5000,
  helicopter: 4500,
  jeep: 2800,
  buggy: 2200,
  quad: 1500,
};

export interface RemoteVehicleNetState {
  id: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  speed: number;
  hp: number;
  destroyed: boolean;
  driverId: string | null;
  passengerId?: string | null;
  passenger2Id?: string | null;
  passenger3Id?: string | null;
}

/**
 * Sistema de Veículos dirigíveis com suspensão amortecida, derrapagem lateral (drift),
 * inclinação dinâmica do chassi nas curvas e sincronização LAN.
 */
export class VehicleSystem {
  public vehicles: VehicleData[] = [];
  private tmpNormal = new THREE.Vector3();
  private tmpVecFwd = new THREE.Vector3();
  private tmpVecRight = new THREE.Vector3();
  private upVec = new THREE.Vector3(0, 1, 0);
  private tmpQuatA = new THREE.Quaternion();
  private tmpQuatB = new THREE.Quaternion();
  private tmpSmokePos = new THREE.Vector3();
  private tmpRemotePos = new THREE.Vector3();
  private remoteTargets = new Map<
    string,
    { x: number; y: number; z: number; rotationY: number; speed: number; lastPacketAt: number }
  >();
  // Caixas de colisão dos destroços: removidas do mapa quando a partida reinicia.
  private wreckColliders = new Map<string, ColliderBox>();
  /** Descarga do Golem: veículos parados até esse timestamp (ms). */
  private stunUntil = new Map<string, number>();
  /** Callback chamado quando um veículo é destruído (para matar ocupantes). */
  public onVehicleDestroyed?: (veh: VehicleData) => void;

  private clearWreckColliders(): void {
    for (const box of this.wreckColliders.values()) {
      this.world.removeCollider(box);
    }
    this.wreckColliders.clear();
  }

  constructor(
    private scene: THREE.Scene,
    private world: MapWorld,
    private particles: ParticleSystem
  ) {}

  /** Remove todos os veículos da cena (TDM usa mapa próprio, sem carros/helicópteros). */
  public clearAllVehicles(): void {
    this.vehicles.forEach((v) => this.scene.remove(v.group));
    this.vehicles = [];
    this.wreckBurnTimers.clear();
    this.wreckColliderAdded.clear();
    this.stunUntil.clear();
    this.clearWreckColliders();
  }

  /** Para por alguns instantes os veículos dentro do raio (Descarga do Golem). */
  public stunVehiclesNear(x: number, z: number, radius: number, durationMs: number): void {
    const until = performance.now() + durationMs;
    for (const v of this.vehicles) {
      if (v.destroyed) continue;
      if (Math.hypot(v.position.x - x, v.position.z - z) > radius) continue;
      this.stunUntil.set(v.id, until);
      v.speed = 0;
      v.lateralSpeed = 0;
    }
  }

  public spawnInitialVehicles(): void {
    this.vehicles.forEach((v) => this.scene.remove(v.group));
    this.vehicles = [];
    this.wreckBurnTimers.clear();
    this.wreckColliderAdded.clear();
    this.clearWreckColliders();

    // 42 veículos (Jipes, Quadriciclos, Buggies Táticos, Blindados 6x6 e 7 Helicópteros) pelo mapa 2.4km
    const spots: [number, number, VehicleType, number][] = [
      // Cidade Central
      [18, -95, 'jeep', 0.4],
      [-92, 22, 'quad', 1.8],
      [145, 24, 'buggy', -0.9],
      [155, -145, 'helicopter', -0.6],
      [-125, -125, 'armored_suv', 0.5],
      [88, -110, 'quad', -1.4],
      [-45, 130, 'buggy', 2.2],
      // Base Militar
      [-510, -420, 'armored_suv', 0.2],
      [-530, -430, 'helicopter', 0.9],
      [-610, -395, 'quad', 2.4],
      [-665, -490, 'jeep', -0.8],
      [-560, -585, 'helicopter', 1.5],
      // Fábrica Industrial
      [485, -365, 'jeep', -1.2],
      [580, -505, 'helicopter', -2.1],
      [590, -455, 'quad', 0.7],
      [515, -485, 'armored_suv', 0.4],
      [645, -355, 'buggy', -1.8],
      // Floresta / Oeste
      [-545, 360, 'quad', 1.1],
      [-645, 455, 'jeep', -0.4],
      [-585, 495, 'buggy', 1.9],
      // Lago Esmeralda
      [420, 395, 'jeep', 2.1],
      [475, 495, 'buggy', -0.6],
      [365, 480, 'helicopter', 0.3],
      // Campo Aberto Sul
      [35, 675, 'jeep', 0.0],
      [-85, 765, 'quad', -1.6],
      [85, 785, 'armored_suv', 2.8],
      [-15, 845, 'buggy', 0.9],
      // Pico da Montanha
      [-20, -680, 'quad', 2.7],
      [-95, -785, 'helicopter', 0.5],
      // Refinaria Leste
      [755, 25, 'jeep', 1.5],
      [750, -35, 'helicopter', 2.4],
      [840, 85, 'quad', -2.3],
      [875, -15, 'armored_suv', 1.2],
      // Vila Oeste
      [-760, -18, 'jeep', 0.9],
      [-855, -80, 'quad', -0.7],
      [-835, 75, 'buggy', 2.5],
      // Vilas intermediárias e corredores N/S/L/O
      [25, 355, 'quad', 1.2],
      [28, -360, 'jeep', -0.3],
      [-350, 24, 'jeep', 1.6],
      [360, -28, 'buggy', -1.1],
      [-320, -290, 'jeep', 0.8],
      [320, 290, 'quad', -2.0],
    ];

    const findDryVehicleSpot = (origX: number, origZ: number): [number, number, number] => {
      const isDrySpot = (cx: number, cz: number): number | null => {
        const gy = visualGroundHeightAt(cx, cz);
        if (gy < WATER_LEVEL + 0.95) return null;
        const near = this.world.queryNear(cx, cz, 3.2);
        for (let k = 0; k < near.length; k++) {
          const b = near[k];
          if (!b.isRamp && b.maxY > gy + 0.4) return null;
        }
        return gy;
      };

      const direct = isDrySpot(origX, origZ);
      if (direct !== null) return [origX, direct, origZ];

      for (let rad = 12; rad <= 220; rad += 12) {
        for (let step = 0; step < 16; step++) {
          const ang = (step / 16) * Math.PI * 2;
          const cx = THREE.MathUtils.clamp(origX + Math.cos(ang) * rad, -MAP_HALF + 30, MAP_HALF - 30);
          const cz = THREE.MathUtils.clamp(origZ + Math.sin(ang) * rad, -MAP_HALF + 30, MAP_HALF - 30);
          const gy = isDrySpot(cx, cz);
          if (gy !== null) return [cx, gy, cz];
        }
      }
      return [0, Math.max(WATER_LEVEL + 1.0, groundHeightAt(0, 0)), 0];
    };

    spots.forEach(([rawX, rawZ, type, yaw], idx) => {
      const [x, y, z] = findDryVehicleSpot(rawX, rawZ);
      const { group, chassisGroup, wheels, frontWheelPivots, rotors } = createVehicleModel(type);
      group.position.set(x, y, z);
      group.rotation.y = yaw;
      this.scene.add(group);

      const maxHp = VEHICLE_MAX_HP[type];
      const name =
        type === 'helicopter'
          ? 'Helicóptero UH-60 Águia'
          : type === 'armored_suv'
            ? 'Blindado Tático 6x6'
            : type === 'buggy'
              ? 'Buggy Tático Dunas'
              : type === 'jeep'
                ? 'Jipe Tático 4x4'
                : 'Quadriciclo Recon';

      const vehData: VehicleData = {
        id: `veh_${idx}`,
        type,
        name,
        position: new THREE.Vector3(x, y, z),
        rotationY: yaw,
        speed: 0,
        lateralSpeed: 0,
        steering: 0,
        suspensionOffset: 0,
        suspensionVel: 0,
        chassisRoll: 0,
        chassisPitch: 0,
        hp: maxHp,
        maxHp,
        destroyed: false,
        driverId: null,
        passengerId: null,
        group,
        chassisGroup,
        wheels,
        frontWheelPivots,
        rotors,
        rotorSpeed: 0,
        verticalVel: 0,
        isAirborne: false,
      };
      if (type !== 'helicopter') {
        this.alignGroundVehicleToTerrain(vehData, 0.016, true);
      }
      this.vehicles.push(vehData);
    });
  }

  /**
   * Altura real da superfície sob uma roda ou chassi em (x, z), incluindo a malha triangular
   * do terreno, faixas de asfalto/ciclovias/calçadas/cruzamentos e rampas/pisos baixos.
   */
  private sampleVehicleSurfaceY(x: number, z: number, refY: number): number {
    return this.world.getSupportHeight(x, z, refY + 1.15).y;
  }

  /**
   * Alinha o veículo terrestre às 4 rodas (FL, FR, RL, RR) + centro do chassi e ajusta a
   * altura individual de cada pivô de roda para que nenhum pneu afunde no asfalto, chão ou morros.
   */
  private alignGroundVehicleToTerrain(v: VehicleData, delta: number, instant = false): number {
    const sinY = Math.sin(v.rotationY);
    const cosY = Math.cos(v.rotationY);
    const rightX = cosY;
    const rightZ = -sinY;
    const fwdX = sinY;
    const fwdZ = cosY;

    const halfTrack =
      v.type === 'armored_suv'
        ? 1.3
        : v.type === 'jeep'
          ? 1.14
          : v.type === 'buggy'
            ? 1.07
            : 0.68;
    const halfBase =
      v.type === 'armored_suv'
        ? 1.8
        : v.type === 'jeep'
          ? 1.4
          : v.type === 'buggy'
            ? 1.3
            : 0.82;

    const refY = v.position.y;
    const flX = v.position.x - rightX * halfTrack + fwdX * halfBase;
    const flZ = v.position.z - rightZ * halfTrack + fwdZ * halfBase;
    const frX = v.position.x + rightX * halfTrack + fwdX * halfBase;
    const frZ = v.position.z + rightZ * halfTrack + fwdZ * halfBase;
    const rlX = v.position.x - rightX * halfTrack - fwdX * halfBase;
    const rlZ = v.position.z - rightZ * halfTrack - fwdZ * halfBase;
    const rrX = v.position.x + rightX * halfTrack - fwdX * halfBase;
    const rrZ = v.position.z + rightZ * halfTrack - fwdZ * halfBase;

    const hFL = this.sampleVehicleSurfaceY(flX, flZ, refY);
    const hFR = this.sampleVehicleSurfaceY(frX, frZ, refY);
    const hRL = this.sampleVehicleSurfaceY(rlX, rlZ, refY);
    const hRR = this.sampleVehicleSurfaceY(rrX, rrZ, refY);
    const hCenter = this.sampleVehicleSurfaceY(v.position.x, v.position.z, refY);

    const hFront = (hFL + hFR) * 0.5;
    const hRear = (hRL + hRR) * 0.5;
    const hLeft = (hFL + hRL) * 0.5;
    const hRight = (hFR + hRR) * 0.5;
    const avgWheelY = (hFL + hFR + hRL + hRR) * 0.25;

    // Em cristas convexas de morros, hCenter pode ser mais alto que a média das 4 rodas;
    // em vales côncavos ou subidas de morro, avgWheelY é mais alto que hCenter.
    // Tomamos o maior valor com folga de +0.018m para garantir pneu 100% sobre a superfície.
    const rawGroundY = Math.max(avgWheelY, hCenter - 0.03) + 0.018;
    const targetGroundY = Math.max(WATER_LEVEL - 0.65, rawGroundY);

    // Vetor longitudinal (traseira -> dianteira) e transversal (esquerda -> direita)
    this.tmpVecFwd.set(fwdX * (2 * halfBase), hFront - hRear, fwdZ * (2 * halfBase));
    this.tmpVecRight.set(rightX * (2 * halfTrack), hRight - hLeft, rightZ * (2 * halfTrack));
    this.tmpNormal.crossVectors(this.tmpVecFwd, this.tmpVecRight).normalize();
    if (this.tmpNormal.y < 0) this.tmpNormal.negate();
    if (this.tmpNormal.lengthSq() < 0.001) {
      visualGroundNormalAt(v.position.x, v.position.z, this.tmpNormal);
    }

    this.tmpQuatA.setFromUnitVectors(this.upVec, this.tmpNormal);
    this.tmpQuatB.setFromAxisAngle(this.upVec, v.rotationY);
    this.tmpQuatA.multiply(this.tmpQuatB);

    if (instant) {
      v.group.quaternion.copy(this.tmpQuatA);
    } else {
      v.group.quaternion.slerp(this.tmpQuatA, Math.min(1, delta * 24));
    }

    v.position.y = targetGroundY;
    v.group.position.copy(v.position);

    // Adaptação individual de cada roda ao solo/asfalto/morro no ponto exato de contato
    const slopeFwdPerM = (hFront - hRear) / Math.max(0.2, 2 * halfBase);
    const slopeRightPerM = (hRight - hLeft) / Math.max(0.2, 2 * halfTrack);

    for (let w = 0; w < v.wheels.length; w++) {
      const wheelObj = v.wheels[w];
      const pivot = wheelObj.parent;
      if (!pivot || !pivot.userData || typeof pivot.userData.baseY !== 'number') continue;
      const baseY: number = pivot.userData.baseY;
      const lx: number = pivot.userData.localX ?? pivot.position.x;
      const lz: number = pivot.userData.localZ ?? pivot.position.z;

      const wx = v.position.x + rightX * lx + fwdX * lz;
      const wz = v.position.z + rightZ * lx + fwdZ * lz;
      const wheelGroundY = Math.max(
        WATER_LEVEL - 0.65,
        this.sampleVehicleSurfaceY(wx, wz, refY) + 0.016
      );
      const planeYAtWheel = targetGroundY + lz * slopeFwdPerM + lx * slopeRightPerM;
      const deltaWheelY = THREE.MathUtils.clamp(wheelGroundY - planeYAtWheel, -0.14, 0.32);
      const desiredPivotY = baseY + deltaWheelY;
      pivot.position.y = instant
        ? desiredPivotY
        : THREE.MathUtils.damp(pivot.position.y, desiredPivotY, 28, delta);
    }

    return targetGroundY;
  }

  public applyRemoteVehicleStates(
    states: RemoteVehicleNetState[],
    localPlayerVehicleId: string | null,
    localPlayerId?: string | null
  ): void {
    const now = performance.now();
    for (let i = 0; i < states.length; i++) {
      const st = states[i];
      const v = this.vehicles.find((x) => x.id === st.id);
      if (!v) continue;
      v.driverId = st.driverId;
      v.passengerId = st.passengerId ?? null;
      v.passenger2Id = st.passenger2Id ?? null;
      v.passenger3Id = st.passenger3Id ?? null;
      const localIsDrivingThis =
        v.id === localPlayerVehicleId &&
        Boolean(st.driverId) &&
        (st.driverId === localPlayerId || st.driverId === 'player');
      if (st.destroyed && !v.destroyed) {
        this.damageVehicle(v, v.hp + 10);
      } else if (!localIsDrivingThis && !v.destroyed) {
        // Quem está dirigindo é a autoridade da própria vida: o snapshot antigo do
        // servidor não pode apagar o dano que o veículo acabou de levar.
        v.hp = st.hp;
      }
      // Helicóptero abandonado no ar: o servidor não tem física, então a posição dele
      // fica congelada no snapshot. Sem ignorar esse dado o aparelho "fica voando"
      // para sempre; aqui a autorrotação local desce com ele até o chão.
      const abandonedAirborneHeli =
        v.type === 'helicopter' && !st.driverId && !localIsDrivingThis;
      if (!localIsDrivingThis && !v.destroyed && !abandonedAirborneHeli) {
        this.remoteTargets.set(v.id, {
          x: st.x,
          y: st.y,
          z: st.z,
          rotationY: st.rotationY,
          speed: st.speed,
          lastPacketAt: now,
        });
        this.tmpRemotePos.set(st.x, st.y, st.z);
        const distSq = v.position.distanceToSquared(this.tmpRemotePos);
        if (distSq > 225) {
          v.position.copy(this.tmpRemotePos);
          v.rotationY = st.rotationY;
        } else if (distSq > 0.0025) {
          v.position.lerp(this.tmpRemotePos, 0.38);
          const diffYaw = Math.atan2(Math.sin(st.rotationY - v.rotationY), Math.cos(st.rotationY - v.rotationY));
          v.rotationY += diffYaw * 0.38;
        }
        v.speed = st.speed;
        if (v.type === 'helicopter') {
          // Só a posição: a inclinação (quaternion) é do updateHelicopter. Escrever
          // rotation.y aqui brigava com o quaternion e deixava o aparelho "torto".
          v.group.position.copy(v.position);
        } else if (distSq > 0.0025 || st.driverId) {
          this.alignGroundVehicleToTerrain(v, 0.016, false);
        }
      }
    }
  }

  public damageVehicle(
    veh: VehicleData,
    amount: number,
    onExplosion?: (center: THREE.Vector3, radius: number, damage: number) => void
  ): void {
    if (veh.destroyed) return;
    veh.hp = Math.max(0, veh.hp - amount);
    if (veh.hp <= 0) {
      veh.destroyed = true;
      veh.speed = 0;
      veh.lateralSpeed = 0;
      veh.driverId = null;
      veh.passengerId = null;
      this.wreckBurnTimers.set(veh.id, 55);
      this.particles.spawnExplosion(veh.position, 2.35);

      if (!VehicleSystem.destroyedMat) {
        VehicleSystem.destroyedMat = new THREE.MeshStandardMaterial({
          color: 0x111215,
          roughness: 0.96,
          metalness: 0.22,
        });
      }
      if (!VehicleSystem.destroyedCharMat) {
        VehicleSystem.destroyedCharMat = new THREE.MeshStandardMaterial({
          color: 0x09090b,
          roughness: 0.99,
          metalness: 0.08,
        });
      }
      if (!VehicleSystem.destroyedEmberMat) {
        VehicleSystem.destroyedEmberMat = new THREE.MeshStandardMaterial({
          color: 0x2a0f04,
          emissive: 0xff4500,
          emissiveIntensity: 1.35,
          roughness: 0.85,
          metalness: 0.1,
        });
      }

      // Carboniza toda a lataria, estilhaça vidros e deforma peças da carcaça
      let meshIdx = 0;
      veh.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const std = origMat as THREE.MeshStandardMaterial | undefined;
        // Vidros/faróis transparentes estilhaçam e somem com a explosão
        if (std && (std.transparent || (typeof std.opacity === 'number' && std.opacity < 0.88))) {
          mesh.visible = false;
          return;
        }
        mesh.material = meshIdx % 3 === 0 ? VehicleSystem.destroyedCharMat! : VehicleSystem.destroyedMat!;
        meshIdx++;
      });

      // Suspensão colapsada e chassi torto/amassado
      const tiltDir = (veh.id.charCodeAt(veh.id.length - 1) % 2 === 0) ? 1 : -1;
      veh.chassisGroup.position.y = veh.type === 'helicopter' ? -0.35 : -0.26;
      veh.chassisGroup.rotation.z = tiltDir * (veh.type === 'quad' ? 0.28 : 0.17);
      veh.chassisGroup.rotation.x = veh.type === 'helicopter' ? 0.18 : 0.11;

      // Pneus estourados e rodas empenadas/derretidas
      for (let w = 0; w < veh.wheels.length; w++) {
        const wh = veh.wheels[w];
        wh.position.y -= 0.11;
        wh.rotation.z = (w % 2 === 0 ? 1 : -1) * (0.28 + (w % 3) * 0.12);
        wh.scale.set(0.86, 0.72, 0.86);
      }

      // Rotores quebrados no helicóptero
      if (veh.rotors) {
        if (veh.rotors[0]) {
          veh.rotors[0].rotation.z = 0.34 * tiltDir;
          veh.rotors[0].rotation.x = -0.2;
        }
        if (veh.rotors[1]) {
          veh.rotors[1].rotation.z = 0.45;
        }
      }

      // Núcleo carbonizado em brasa + chapas retorcidas de destroços sobre o capô/cabine
      const emberCore = new THREE.Mesh(
        new THREE.DodecahedronGeometry(veh.type === 'quad' ? 0.36 : 0.62, 0),
        VehicleSystem.destroyedEmberMat!
      );
      emberCore.scale.set(1.3, 0.55, 1.5);
      emberCore.position.set(0, veh.type === 'quad' ? 0.52 : 0.92, veh.type === 'helicopter' ? 0.2 : 0.75);
      veh.chassisGroup.add(emberCore);

      const debrisGeo = new THREE.BoxGeometry(0.95, 0.08, 0.65);
      for (let d = 0; d < 4; d++) {
        const scrap = new THREE.Mesh(
          debrisGeo,
          d % 2 === 0 ? VehicleSystem.destroyedCharMat! : VehicleSystem.destroyedMat!
        );
        const ang = (d / 4) * Math.PI * 2 + 0.5;
        const rad = veh.type === 'quad' ? 0.55 : 1.05;
        scrap.position.set(
          Math.cos(ang) * rad,
          veh.type === 'quad' ? 0.45 : 0.85 + (d % 2) * 0.35,
          Math.sin(ang) * rad
        );
        scrap.rotation.set(0.4 + d * 0.35, ang, -0.35 + d * 0.22);
        veh.chassisGroup.add(scrap);
      }

      // Marca de queimadura / cratera escurecida sob a carcaça
      const scorchMat = new THREE.MeshStandardMaterial({
        color: 0x09090b,
        roughness: 1.0,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const scorchRad = veh.type === 'helicopter' ? 3.8 : veh.type === 'armored_suv' ? 3.1 : veh.type === 'quad' ? 1.8 : 2.6;
      const scorch = new THREE.Mesh(new THREE.CircleGeometry(scorchRad, 14), scorchMat);
      scorch.rotation.x = -Math.PI / 2;
      scorch.position.set(0, 0.06, 0);
      veh.group.add(scorch);

      // Se já estiver no chão, transforma imediatamente em cobertura sólida permanente
      const groundY = Math.max(WATER_LEVEL - 0.4, groundHeightAt(veh.position.x, veh.position.z));
      if (veh.position.y <= groundY + 0.8) {
        this.registerWreckCollider(veh);
      }

      this.onVehicleDestroyed?.(veh);
      onExplosion?.(veh.position, 11, 420);
    }
  }

  private registerWreckCollider(veh: VehicleData): void {
    if (this.wreckColliderAdded.has(veh.id)) return;
    this.wreckColliderAdded.add(veh.id);
    const halfX = veh.type === 'armored_suv' ? 1.35 : veh.type === 'helicopter' ? 1.9 : veh.type === 'quad' ? 0.8 : 1.15;
    const halfZ = veh.type === 'armored_suv' ? 2.5 : veh.type === 'helicopter' ? 3.2 : veh.type === 'quad' ? 1.15 : 2.05;
    const h = veh.type === 'armored_suv' ? 2.0 : veh.type === 'helicopter' ? 2.3 : veh.type === 'quad' ? 1.05 : 1.65;
    const cosY = Math.abs(Math.cos(veh.rotationY));
    const sinY = Math.abs(Math.sin(veh.rotationY));
    const rx = halfX * cosY + halfZ * sinY;
    const rz = halfX * sinY + halfZ * cosY;
    const box: ColliderBox = {
      minX: veh.position.x - rx,
      maxX: veh.position.x + rx,
      minY: veh.position.y - 0.3,
      maxY: veh.position.y + h,
      minZ: veh.position.z - rz,
      maxZ: veh.position.z + rz,
      surface: 'metal',
      vaultable: veh.type === 'quad',
      blocksBullets: true,
    };
    this.world.addCollider(box);
    this.wreckColliders.set(veh.id, box);
  }

  /** Caixa de colisão local (X/Z meia-largura e profundidade, altura) por tipo de veículo. */
  public static getVehicleBox(type: VehicleType): { hx: number; hz: number; h: number } {
    if (type === 'armored_suv') return { hx: 1.35, hz: 2.5, h: 2.0 };
    if (type === 'helicopter') return { hx: 1.9, hz: 3.2, h: 2.3 };
    if (type === 'quad') return { hx: 0.8, hz: 1.15, h: 1.05 };
    if (type === 'buggy') return { hx: 1.2, hz: 1.95, h: 1.55 };
    return { hx: 1.15, hz: 2.05, h: 1.65 };
  }

  /**
   * Empurra um cilindro (jogador) para fora da caixa orientada dos veículos intactos.
   * Mantém o personagem fora do carro em qualquer ângulo de rotação.
   */
  public resolvePlayerCollision(pos: THREE.Vector3, radius: number, height: number): boolean {
    let hit = false;
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.destroyed) continue;
      const box = VehicleSystem.getVehicleBox(v.type);
      const top = v.position.y + box.h;
      if (pos.y + height <= v.position.y + 0.02 || pos.y >= top - 0.02) continue;

      const cosY = Math.cos(v.rotationY);
      const sinY = Math.sin(v.rotationY);
      const dx = pos.x - v.position.x;
      const dz = pos.z - v.position.z;
      const lx = dx * cosY - dz * sinY;
      const lz = dx * sinY + dz * cosY;
      const cx = THREE.MathUtils.clamp(lx, -box.hx, box.hx);
      const cz = THREE.MathUtils.clamp(lz, -box.hz, box.hz);
      const ddx = lx - cx;
      const ddz = lz - cz;
      const dSq = ddx * ddx + ddz * ddz;
      if (dSq >= radius * radius) continue;

      let nx = 0;
      let nz = 0;
      let push = 0;
      if (dSq > 1e-8) {
        const d = Math.sqrt(dSq);
        nx = ddx / d;
        nz = ddz / d;
        push = radius - d;
      } else {
        const pL = lx + box.hx;
        const pR = box.hx - lx;
        const pB = lz + box.hz;
        const pF = box.hz - lz;
        const m = Math.min(pL, pR, pB, pF);
        if (m === pL) { nx = -1; push = pL + radius; }
        else if (m === pR) { nx = 1; push = pR + radius; }
        else if (m === pB) { nz = -1; push = pB + radius; }
        else { nz = 1; push = pF + radius; }
      }
      pos.x += (nx * cosY + nz * sinY) * push;
      pos.z += (-nx * sinY + nz * cosY) * push;
      hit = true;
    }
    return hit;
  }

  /**
   * Testa a bala contra as caixas orientadas dos veículos intactos (inclui tiro colado).
   * Retorna o veículo mais próximo atingido e a distância ao longo do raio.
   */
  public raycastVehicles(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    ignoreVehicleId?: string | null
  ): { vehicle: VehicleData; dist: number } | null {
    let best: VehicleData | null = null;
    let bestDist = maxDist;
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.destroyed || v.id === ignoreVehicleId) continue;
      const box = VehicleSystem.getVehicleBox(v.type);
      const cosY = Math.cos(v.rotationY);
      const sinY = Math.sin(v.rotationY);
      const ox = origin.x - v.position.x;
      const oz = origin.z - v.position.z;
      const oLocalX = ox * cosY - oz * sinY;
      const oLocalZ = ox * sinY + oz * cosY;
      const oLocalY = origin.y - v.position.y;
      const dLocalX = dir.x * cosY - dir.z * sinY;
      const dLocalZ = dir.x * sinY + dir.z * cosY;
      const dLocalY = dir.y;

      const minX = -box.hx;
      const maxX = box.hx;
      const minZ = -box.hz;
      const maxZ = box.hz;
      const minY = -0.05;
      const maxY = box.h;

      let tmin = 0;
      let tmax = bestDist;
      let miss = false;
      // X
      if (Math.abs(dLocalX) < 1e-6) {
        if (oLocalX < minX || oLocalX > maxX) miss = true;
      } else {
        let t1 = (minX - oLocalX) / dLocalX;
        let t2 = (maxX - oLocalX) / dLocalX;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) miss = true;
      }
      // Y
      if (!miss) {
        if (Math.abs(dLocalY) < 1e-6) {
          if (oLocalY < minY || oLocalY > maxY) miss = true;
        } else {
          let t1 = (minY - oLocalY) / dLocalY;
          let t2 = (maxY - oLocalY) / dLocalY;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) miss = true;
        }
      }
      // Z
      if (!miss) {
        if (Math.abs(dLocalZ) < 1e-6) {
          if (oLocalZ < minZ || oLocalZ > maxZ) miss = true;
        } else {
          let t1 = (minZ - oLocalZ) / dLocalZ;
          let t2 = (maxZ - oLocalZ) / dLocalZ;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) miss = true;
        }
      }
      if (!miss && tmin < bestDist) {
        bestDist = tmin;
        best = v;
      }
    }
    return best ? { vehicle: best, dist: bestDist } : null;
  }

  private static destroyedMat: THREE.MeshStandardMaterial | null = null;
  private static destroyedCharMat: THREE.MeshStandardMaterial | null = null;
  private static destroyedEmberMat: THREE.MeshStandardMaterial | null = null;
  private wreckBurnTimers = new Map<string, number>();
  private wreckColliderAdded = new Set<string>();

  /**
   * LOD barato de veículos: cada roda tem 4 malhas (pneu, aro, disco e cubo).
   * Acima de 110m elas ocupam poucos pixels e saem da fila de draw calls —
   * a carroceria (já fundida por material) permanece idêntica.
   */
  public updateVisualLod(viewPos: THREE.Vector3, playerVehicleId: string | null): void {
    const keepSq = 110 * 110;
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.wheels.length === 0) continue;
      const show = v.id === playerVehicleId || v.position.distanceToSquared(viewPos) < keepSq;
      for (let w = 0; w < v.wheels.length; w++) {
        const target = v.wheels[w].parent ?? v.wheels[w];
        if (target.visible !== show) target.visible = show;
      }
    }
  }

  public update(
    delta: number,
    playerVehicleId: string | null,
    input: { throttle: number; steer: number; brake: boolean; ascend?: number; coasting?: boolean },
    onExplosion?: (center: THREE.Vector3, radius: number, damage: number) => void,
    botInputs?: Map<string, { throttle: number; steer: number; brake: boolean; ascend?: number; coasting?: boolean }>
  ): void {
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.destroyed) {
        // Helicópteros explodidos no ar caem em chamas até o chão e viram sucata fixa
        const floorY = Math.max(WATER_LEVEL - 0.4, groundHeightAt(v.position.x, v.position.z));
        if (v.position.y > floorY + 0.12) {
          v.verticalVel = (v.verticalVel ?? 0) - 22 * delta;
          v.position.y = Math.max(floorY, v.position.y + v.verticalVel * delta);
          v.group.position.copy(v.position);
          v.group.rotation.z += delta * 0.7;
          if (v.position.y <= floorY + 0.12) {
            this.particles.spawnExplosion(v.position, 1.8);
            this.registerWreckCollider(v);
          }
        } else {
          this.registerWreckCollider(v);
        }

        // Fumaça preta densa e brasas/chamas subindo da carcaça queimada
        const burnLeft = this.wreckBurnTimers.get(v.id) ?? 0;
        if (burnLeft > 0) {
          this.wreckBurnTimers.set(v.id, Math.max(0, burnLeft - delta));
          if (Math.random() < delta * 5.2) {
            this.tmpSmokePos.set(
              v.position.x + (Math.random() - 0.5) * 1.1,
              v.position.y + 0.95,
              v.position.z + (Math.random() - 0.5) * 1.1
            );
            this.particles.spawnSmokeCloud(this.tmpSmokePos, 0x18181b, 1.35);
          }
          if (burnLeft > 12 && Math.random() < delta * 4.5) {
            this.tmpSmokePos.set(
              v.position.x + (Math.random() - 0.5) * 0.8,
              v.position.y + 0.85,
              v.position.z + (Math.random() - 0.5) * 0.8
            );
            this.particles.spawnSmokeCloud(this.tmpSmokePos, 0xf97316, 0.55);
          }
        } else if (Math.random() < delta * 1.2) {
          // Fumaça residual leve mesmo após o fogo principal apagar
          this.tmpSmokePos.set(
            v.position.x + (Math.random() - 0.5) * 0.8,
            v.position.y + 0.9,
            v.position.z + (Math.random() - 0.5) * 0.8
          );
          this.particles.spawnSmokeCloud(this.tmpSmokePos, 0x27272a, 1.0);
        }
        continue;
      }

      // Descarga do Golem: veículo travado (motor e movimento parados por um instante)
      if ((this.stunUntil.get(v.id) ?? 0) > performance.now()) {
        v.speed = 0;
        v.lateralSpeed = 0;
        continue;
      }

      // Fumaça de veículo avariado continua mesmo com o carro parado
      if (v.hp < v.maxHp * 0.35 && Math.random() < delta * 6) {
        this.tmpSmokePos.set(v.position.x, v.position.y + 1.1, v.position.z);
        this.particles.spawnSmokeCloud(this.tmpSmokePos, 0x27272a, 1.2);
      }

      if (v.type === 'helicopter') {
        const botHeliInput = v.id !== playerVehicleId ? botInputs?.get(v.id) : undefined;
        this.updateHelicopter(v, delta, v.id === playerVehicleId, input, onExplosion, botHeliInput);
        continue;
      }

      const isPlayerDriving = v.id === playerVehicleId;
      const botInput = !isPlayerDriving ? botInputs?.get(v.id) : undefined;

      // Veículo parado e sem motorista: não precisa de física de suspensão, normal de
      // terreno nem colisão por frame (~48 us por veículo, com 42 veículos no mapa isso
      // era 2 ms de CPU por frame em desktop e muito mais no celular). O resultado visual
      // é idêntico — a carroceria já está apoiada na posição de spawn/parada.
      if (
        !isPlayerDriving &&
        !botInput &&
        Math.abs(v.speed) < 0.05 &&
        Math.abs(v.lateralSpeed) < 0.05 &&
        (v.verticalVel ?? 0) === 0
      ) {
        v.speed = 0;
        v.lateralSpeed = 0;
        v.steering = 0;
        continue;
      }
      const maxSpeed =
        v.type === 'buggy'
          ? MOVEMENT_CONFIG.vehicleBuggyMaxSpeed
          : v.type === 'armored_suv'
            ? MOVEMENT_CONFIG.vehicleSuvMaxSpeed
            : v.type === 'jeep'
              ? MOVEMENT_CONFIG.vehicleJeepMaxSpeed
              : MOVEMENT_CONFIG.vehicleQuadMaxSpeed;
      const accel =
        v.type === 'buggy'
          ? MOVEMENT_CONFIG.vehicleBuggyAccel
          : v.type === 'armored_suv'
            ? MOVEMENT_CONFIG.vehicleSuvAccel
            : v.type === 'jeep'
              ? MOVEMENT_CONFIG.vehicleJeepAccel
              : MOVEMENT_CONFIG.vehicleQuadAccel;

      let targetPitch = 0;
      let targetRoll = 0;

      groundNormalAt(v.position.x, v.position.z, this.tmpNormal);
      const slopeForward = -(
        this.tmpNormal.x * Math.sin(v.rotationY) +
        this.tmpNormal.z * Math.cos(v.rotationY)
      );

      if (isPlayerDriving) {
        if (input.coasting) {
          // Ponto morto ("na banguela"): mantém embalo longo e natural
          const steerSteer = input.steer * 0.58;
          v.steering = THREE.MathUtils.damp(v.steering, steerSteer * 0.45, 9, delta);
          v.speed += slopeForward * 10.5 * delta;
          v.speed *= Math.exp(-0.045 * delta);
          if (Math.abs(v.speed) < 0.05 && Math.abs(slopeForward) < 0.02) v.speed = 0;

          const steerStrength =
            v.type === 'buggy'
              ? 2.25
              : v.type === 'armored_suv'
                ? 1.45
                : v.type === 'jeep'
                  ? 1.85
                  : 2.35;
          const speedFactor = THREE.MathUtils.clamp(Math.abs(v.speed) / 4, 0, 1);
          const dirSign = v.speed >= -0.2 ? 1 : -1;
          v.rotationY += steerSteer * steerStrength * speedFactor * dirSign * delta;
          v.lateralSpeed += -steerSteer * Math.abs(v.speed) * 0.3 * delta;
          targetRoll = -steerSteer * speedFactor * MOVEMENT_CONFIG.vehicleRollFactor * 0.7;
        } else {
          v.steering = THREE.MathUtils.damp(v.steering, input.steer * 0.45, 11, delta);

          if (input.throttle !== 0) {
            v.speed += (input.throttle * accel + slopeForward * 7.5) * delta;
            targetPitch = -input.throttle * MOVEMENT_CONFIG.vehiclePitchFactor;
          } else {
            // Banguela longa ao soltar W/S: baixíssima resistência ao rolamento + gravidade em ladeiras
            v.speed += slopeForward * 10.5 * delta;
            v.speed *= Math.exp(-0.055 * delta);
            if (Math.abs(v.speed) < 0.05 && Math.abs(slopeForward) < 0.02) v.speed = 0;
          }
          if (input.brake) {
            v.speed *= Math.exp(-5.8 * delta);
            if (Math.abs(v.speed) > 3) targetPitch = MOVEMENT_CONFIG.vehiclePitchFactor * 1.4;
          }
          v.speed = THREE.MathUtils.clamp(v.speed, -maxSpeed * 0.45, maxSpeed);

          const steerStrength =
            v.type === 'buggy'
              ? 2.25
              : v.type === 'armored_suv'
                ? 1.45
                : v.type === 'jeep'
                  ? 1.85
                  : 2.35;
          const speedFactor = THREE.MathUtils.clamp(Math.abs(v.speed) / 4, 0, 1);
          const dirSign = v.speed >= -0.2 ? 1 : -1;
          const yawDelta = input.steer * steerStrength * speedFactor * dirSign * delta;
          v.rotationY += yawDelta;

          v.lateralSpeed += -input.steer * Math.abs(v.speed) * 0.42 * delta;
          targetRoll = -input.steer * speedFactor * MOVEMENT_CONFIG.vehicleRollFactor;

          if (Math.abs(v.lateralSpeed) > 3.2 && Math.random() < delta * 14) {
            this.tmpSmokePos.set(v.position.x, v.position.y + 0.2, v.position.z);
            this.particles.spawnSmokeCloud(this.tmpSmokePos, 0x9ca3af, 0.9);
          }
        }
      } else if (botInput) {
        // Direção por IA dos bots
        const botMaxSpeed = maxSpeed * 0.82;
        v.steering = THREE.MathUtils.damp(v.steering, botInput.steer * 0.42, 9, delta);
        if (botInput.throttle !== 0) {
          v.speed += botInput.throttle * accel * 0.85 * delta;
          targetPitch = -botInput.throttle * MOVEMENT_CONFIG.vehiclePitchFactor * 0.8;
        } else {
          v.speed *= Math.exp(-0.35 * delta);
        }
        if (botInput.brake) {
          v.speed *= Math.exp(-5.2 * delta);
        }
        v.speed = THREE.MathUtils.clamp(v.speed, -botMaxSpeed * 0.4, botMaxSpeed);

        const steerStrength =
          v.type === 'buggy'
            ? 2.15
            : v.type === 'armored_suv'
              ? 1.45
              : v.type === 'jeep'
                ? 1.85
                : 2.25;
        const speedFactor = THREE.MathUtils.clamp(Math.abs(v.speed) / 3.5, 0, 1);
        const dirSign = v.speed >= -0.2 ? 1 : -1;
        v.rotationY += botInput.steer * steerStrength * speedFactor * dirSign * delta;
        v.lateralSpeed += -botInput.steer * Math.abs(v.speed) * 0.34 * delta;
        targetRoll = -botInput.steer * speedFactor * MOVEMENT_CONFIG.vehicleRollFactor * 0.85;
      } else {
        // Sem motorista (ou jogador/bot trocou para o banco do passageiro para atirar na banguela):
        // mantém o carro deslizando livremente na banguela por longa distância!
        v.steering = THREE.MathUtils.damp(v.steering, 0, 5, delta);
        if (!v.driverId) {
          v.speed += slopeForward * 10.5 * delta;
          const coastDrag = v.passengerId ? 0.032 : 0.075;
          v.speed *= Math.exp(-coastDrag * delta);
          v.speed = THREE.MathUtils.clamp(v.speed, -maxSpeed * 0.5, maxSpeed * 1.05);
          if (Math.abs(v.speed) < 0.04 && Math.abs(slopeForward) < 0.02) v.speed = 0;
        }
      }

      v.lateralSpeed *= Math.exp(-MOVEMENT_CONFIG.vehicleDriftGrip * delta);

      const prevY = v.position.y;
      if (Math.abs(v.speed) > 0.05 || Math.abs(v.lateralSpeed) > 0.05) {
        const fwdX = Math.sin(v.rotationY);
        const fwdZ = Math.cos(v.rotationY);
        const rightX = Math.cos(v.rotationY);
        const rightZ = -Math.sin(v.rotationY);

        const prevX = v.position.x;
        const prevZ = v.position.z;

        v.position.x += (fwdX * v.speed + rightX * v.lateralSpeed) * delta;
        v.position.z += (fwdZ * v.speed + rightZ * v.lateralSpeed) * delta;

        const lim = MAP_HALF - 10;
        v.position.x = THREE.MathUtils.clamp(v.position.x, -lim, lim);
        v.position.z = THREE.MathUtils.clamp(v.position.z, -lim, lim);

        // Colisão precisa por cápsula orientada (eixo dianteiro + traseiro) com checagem vertical
        // para nunca enganchar em beirais, telhados, 2º andar ou ar vazio longe das paredes
        const axleRad =
          v.type === 'armored_suv'
            ? 1.12
            : v.type === 'jeep'
              ? 0.96
              : v.type === 'buggy'
                ? 0.84
                : 0.6;
        const axleOff =
          v.type === 'armored_suv'
            ? 1.45
            : v.type === 'jeep'
              ? 1.2
              : v.type === 'buggy'
                ? 1.05
                : 0.58;
        const vehHeight =
          v.type === 'armored_suv' ? 2.45 : v.type === 'quad' ? 1.4 : 2.0;

        const queryRad = axleOff + axleRad + 0.8;
        const near = this.world.queryNear(v.position.x, v.position.z, queryRad);
        let maxImpactNormalSpeed = 0;
        let hitAny = false;
        let pushNx = 0;
        let pushNz = 0;

        for (let pass = 0; pass < 2; pass++) {
          for (let end = -1; end <= 1; end += 2) {
            const cx = v.position.x + fwdX * (axleOff * end);
            const cz = v.position.z + fwdZ * (axleOff * end);
            for (let c = 0; c < near.length; c++) {
              const b = near[c];
              // Ignora rampas, telhados, meios-fios baixos e lajes/beirais acima do teto do carro
              if (b.isRamp || b.isRoof) continue;
              if (b.maxY <= v.position.y + 0.62 || b.minY >= v.position.y + vehHeight) continue;

              const closestX = THREE.MathUtils.clamp(cx, b.minX, b.maxX);
              const closestZ = THREE.MathUtils.clamp(cz, b.minZ, b.maxZ);
              const dx = cx - closestX;
              const dz = cz - closestZ;
              const dSq = dx * dx + dz * dz;
              if (dSq < axleRad * axleRad) {
                hitAny = true;
                let nx = 0;
                let nz = 0;
                let pen = 0;
                if (dSq > 1e-6) {
                  const d = Math.sqrt(dSq);
                  nx = dx / d;
                  nz = dz / d;
                  pen = axleRad - d;
                } else {
                  const pL = Math.abs(cx - b.minX);
                  const pR = Math.abs(b.maxX - cx);
                  const pF = Math.abs(cz - b.minZ);
                  const pB = Math.abs(b.maxZ - cz);
                  const m = Math.min(pL, pR, pF, pB);
                  if (m === pL) { nx = -1; pen = pL + axleRad; }
                  else if (m === pR) { nx = 1; pen = pR + axleRad; }
                  else if (m === pF) { nz = -1; pen = pF + axleRad; }
                  else { nz = 1; pen = pB + axleRad; }
                }
                v.position.x += nx * pen;
                v.position.z += nz * pen;
                pushNx += nx;
                pushNz += nz;

                const vx = fwdX * v.speed + rightX * v.lateralSpeed;
                const vz = fwdZ * v.speed + rightZ * v.lateralSpeed;
                const vn = -(vx * nx + vz * nz);
                if (vn > maxImpactNormalSpeed) maxImpactNormalSpeed = vn;
              }
            }
          }

          // Colisão precisa contra troncos de árvores próximas (raio fino do tronco, nunca a copa)
          const nearTrees = this.world.queryTreesNear(v.position.x, v.position.z, queryRad + 1.0);
          for (let tIdx = 0; tIdx < nearTrees.length; tIdx++) {
            const tr = nearTrees[tIdx];
            const minD = axleRad + Math.min(0.45, tr.radius * 0.85);
            for (let end = -1; end <= 1; end += 2) {
              const cx = v.position.x + fwdX * (axleOff * end);
              const cz = v.position.z + fwdZ * (axleOff * end);
              const dx = cx - tr.x;
              const dz = cz - tr.z;
              const dSq = dx * dx + dz * dz;
              if (dSq < minD * minD && dSq > 1e-6) {
                const d = Math.sqrt(dSq);
                const nx = dx / d;
                const nz = dz / d;
                const pen = minD - d;
                v.position.x += nx * pen;
                v.position.z += nz * pen;
                pushNx += nx;
                pushNz += nz;
                hitAny = true;
                const vx = fwdX * v.speed + rightX * v.lateralSpeed;
                const vz = fwdZ * v.speed + rightZ * v.lateralSpeed;
                const vn = -(vx * nx + vz * nz);
                if (vn > maxImpactNormalSpeed) maxImpactNormalSpeed = vn;
              }
            }
          }
        }

        if (hitAny) {
          const nLen = Math.hypot(pushNx, pushNz);
          if (nLen > 1e-4) {
            const nx = pushNx / nLen;
            const nz = pushNz / nLen;
            // Deslize tangencial suave ao longo da parede (sem enganchar nem quicar para trás)
            const vx = fwdX * v.speed + rightX * v.lateralSpeed;
            const vz = fwdZ * v.speed + rightZ * v.lateralSpeed;
            const vn = vx * nx + vz * nz;
            if (vn < 0) {
              const slideVx = vx - nx * vn * 1.04;
              const slideVz = vz - nz * vn * 1.04;
              v.speed = (slideVx * fwdX + slideVz * fwdZ) * 0.92;
              v.lateralSpeed = (slideVx * rightX + slideVz * rightZ) * 0.7;
            }
          } else {
            v.position.x = prevX;
            v.position.z = prevZ;
            v.speed *= 0.4;
            v.lateralSpeed = 0;
          }
          if (maxImpactNormalSpeed > 15) {
            this.damageVehicle(v, (maxImpactNormalSpeed - 8) * 6, onExplosion);
            v.suspensionVel -= 1.4;
          } else if (maxImpactNormalSpeed > 5.0) {
            v.suspensionVel -= 0.55;
          }
        }

        const wheelSpin = (v.speed * delta) / 0.45;
        for (let w = 0; w < v.wheels.length; w++) {
          v.wheels[w].rotation.x += wheelSpin;
        }
      }

      for (let fp = 0; fp < v.frontWheelPivots.length; fp++) {
        v.frontWheelPivots[fp].rotation.y = v.steering;
      }

      const groundY = visualGroundHeightAt(v.position.x, v.position.z);
      if (groundY < WATER_LEVEL - 0.55) {
        v.speed *= Math.exp(-3.4 * delta);
        v.lateralSpeed *= Math.exp(-3.0 * delta);
        if (Math.abs(v.speed) > 2.5 && Math.random() < delta * 10) {
          this.tmpSmokePos.set(v.position.x, WATER_LEVEL + 0.08, v.position.z);
          this.particles.spawnSmokeCloud(this.tmpSmokePos, 0xe0f2fe, 0.9);
        }
      }

      const targetGroundY = this.alignGroundVehicleToTerrain(v, delta, false);

      const heightJump = targetGroundY - prevY;
      v.suspensionVel -= heightJump * 14;
      const springForce = -MOVEMENT_CONFIG.vehicleSuspensionSpring * v.suspensionOffset;
      const dampForce = -MOVEMENT_CONFIG.vehicleSuspensionDamping * v.suspensionVel;
      v.suspensionVel += (springForce + dampForce) * delta;
      // Limita a compressão inferior da carroceria (-0.08m) para que o assoalho/para-lamas nunca atravessem as rodas ou o chão
      v.suspensionOffset = THREE.MathUtils.clamp(v.suspensionOffset + v.suspensionVel * delta, -0.08, 0.22);

      v.chassisRoll = THREE.MathUtils.damp(v.chassisRoll, targetRoll, 9, delta);
      v.chassisPitch = THREE.MathUtils.damp(v.chassisPitch, targetPitch, 9, delta);

      v.chassisGroup.position.y = v.suspensionOffset;
      v.chassisGroup.rotation.z = v.chassisRoll;
      v.chassisGroup.rotation.x = v.chassisPitch;
    }
  }

  private updateHelicopter(
    v: VehicleData,
    delta: number,
    isPlayerDriving: boolean,
    input: { throttle: number; steer: number; brake: boolean; ascend?: number; coasting?: boolean },
    onExplosion?: (center: THREE.Vector3, radius: number, damage: number) => void,
    botInput?: { throttle: number; steer: number; brake: boolean; ascend?: number; coasting?: boolean }
  ): void {
    const activeInput = isPlayerDriving ? input : botInput;
    const isLocallyPiloted = isPlayerDriving || Boolean(botInput);
    const ascendInput = isLocallyPiloted && !activeInput?.coasting ? activeInput?.ascend ?? 0 : 0;
    const hasDriver = Boolean(v.driverId);

    // Aceleração/desaceleração realista do rotor principal e rotor de cauda
    const targetRotor = hasDriver ? 1.0 : 0.0;
    const rotorRate = hasDriver ? 1.85 : 0.55;
    v.rotorSpeed = THREE.MathUtils.damp(v.rotorSpeed ?? 0, targetRotor, rotorRate, delta);

    if (v.rotors && v.rotorSpeed > 0.005) {
      if (v.rotors[0]) v.rotors[0].rotation.y += v.rotorSpeed * 26.0 * delta;
      if (v.rotors[1]) v.rotors[1].rotation.x += v.rotorSpeed * 40.0 * delta;
    }

    const support = this.world.getSupportHeight(v.position.x, v.position.z, v.position.y + 0.5);
    const floorY = Math.max(WATER_LEVEL + 0.08, support.y);
    const heightAboveFloor = v.position.y - floorY;
    v.isAirborne = heightAboveFloor > 0.35;

    // Poeira de downwash quando próximo ao solo com rotor ligado
    if (v.rotorSpeed > 0.65 && heightAboveFloor < 10 && Math.random() < delta * 12) {
      this.tmpSmokePos.set(
        v.position.x + (Math.random() - 0.5) * 4.5,
        floorY + 0.25,
        v.position.z + (Math.random() - 0.5) * 4.5
      );
      this.particles.spawnSmokeCloud(this.tmpSmokePos, 0xa8a29e, 1.35);
    }

    let targetPitch = 0;
    let targetRoll = 0;

    if (isLocallyPiloted && activeInput) {
      const hasLift = v.rotorSpeed >= 0.52;
      if (hasLift && ascendInput > 0) {
        v.verticalVel = THREE.MathUtils.damp(
          v.verticalVel ?? 0,
          MOVEMENT_CONFIG.vehicleHeliAscendSpeed * (isPlayerDriving ? 1.0 : 0.9),
          3.8,
          delta
        );
      } else if (ascendInput < 0) {
        v.verticalVel = THREE.MathUtils.damp(
          v.verticalVel ?? 0,
          -MOVEMENT_CONFIG.vehicleHeliDescendSpeed * (isPlayerDriving ? 1.0 : 0.85),
          4.2,
          delta
        );
      } else {
        // Pairar estável no ar com leve amortecimento
        v.verticalVel = THREE.MathUtils.damp(v.verticalVel ?? 0, 0, 5.2, delta);
      }

      if (activeInput.coasting) {
        // Na banguela aérea: mantém voo nivelado e velocidade deslizando suavemente enquanto mira
        v.rotationY += activeInput.steer * (v.isAirborne ? 0.9 : 0.45) * delta;
        targetRoll = v.isAirborne ? -activeInput.steer * 0.18 : 0;
        v.speed *= Math.exp(-0.18 * delta);
      } else {
        // Guinada (Yaw) + inclinação lateral (Bank)
        const turnPower = v.isAirborne ? MOVEMENT_CONFIG.vehicleHeliTurnSpeed : 0.75;
        v.rotationY += activeInput.steer * turnPower * delta;
        targetRoll = v.isAirborne ? -activeInput.steer * 0.34 : 0;

        // Impulso horizontal frente/trás (pitch inclina o nariz para frente ao acelerar)
        const airThrustScale = v.isAirborne ? 1.0 : 0.22;
        if (activeInput.throttle !== 0 && hasLift) {
          v.speed += activeInput.throttle * MOVEMENT_CONFIG.vehicleHeliAccel * airThrustScale * delta;
          targetPitch = activeInput.throttle * 0.24 * airThrustScale;
        } else {
          v.speed *= Math.exp(-0.32 * delta);
        }
        const heliMax = MOVEMENT_CONFIG.vehicleHeliMaxSpeed * (isPlayerDriving ? 1.0 : 0.9);
        v.speed = THREE.MathUtils.clamp(v.speed, -heliMax * 0.48, heliMax);
        v.lateralSpeed += -activeInput.steer * Math.abs(v.speed) * 0.18 * delta;
      }
    } else if (!v.driverId) {
      // Sem piloto: se ainda estiver no ar, pousa suavemente por autorotação
      if (v.isAirborne) {
        v.verticalVel = THREE.MathUtils.damp(v.verticalVel ?? 0, -9.5, 2.2, delta);
      } else {
        v.verticalVel = 0;
      }
      v.speed *= Math.exp(-1.8 * delta);
      if (Math.abs(v.speed) < 0.05) v.speed = 0;
    } else {
      // Piloto remoto via LAN: posição controlada pelo servidor
      v.verticalVel = 0;
      targetPitch = THREE.MathUtils.clamp(v.speed / MOVEMENT_CONFIG.vehicleHeliMaxSpeed, -0.35, 0.35) * 0.22;
    }

    v.lateralSpeed *= Math.exp(-3.4 * delta);

    const prevX = v.position.x;
    const prevZ = v.position.z;
    const fwdX = Math.sin(v.rotationY);
    const fwdZ = Math.cos(v.rotationY);
    const rightX = Math.cos(v.rotationY);
    const rightZ = -Math.sin(v.rotationY);

    if (isLocallyPiloted || !v.driverId) {
      v.position.x += (fwdX * v.speed + rightX * v.lateralSpeed) * delta;
      v.position.z += (fwdZ * v.speed + rightZ * v.lateralSpeed) * delta;
      v.position.y += (v.verticalVel ?? 0) * delta;
    }

    const lim = MAP_HALF - 18;
    v.position.x = THREE.MathUtils.clamp(v.position.x, -lim, lim);
    v.position.z = THREE.MathUtils.clamp(v.position.z, -lim, lim);
    v.position.y = Math.min(MOVEMENT_CONFIG.vehicleHeliMaxAltitude, v.position.y);

    // Colisão horizontal 3D com prédios e torres (permite sobrevoar acima dos telhados!)
    const rad = 2.6;
    const near = this.world.queryNear(v.position.x, v.position.z, rad + 1.5);
    for (let c = 0; c < near.length; c++) {
      const b = near[c];
      if (b.isRamp) continue;
      if (v.position.y >= b.maxY - 0.15 || v.position.y + 3.2 <= b.minY) continue;
      if (
        v.position.x + rad > b.minX &&
        v.position.x - rad < b.maxX &&
        v.position.z + rad > b.minZ &&
        v.position.z - rad < b.maxZ
      ) {
        v.position.x = prevX;
        v.position.z = prevZ;
        if (Math.abs(v.speed) > 20) {
          this.damageVehicle(v, (Math.abs(v.speed) - 14) * 5, onExplosion);
        }
        v.speed = -v.speed * 0.35;
        v.lateralSpeed = 0;
        break;
      }
    }

    // Pouso no solo ou teto de prédio
    const nextSupport = this.world.getSupportHeight(v.position.x, v.position.z, v.position.y + 0.5);
    const nextFloorY = Math.max(WATER_LEVEL + 0.08, nextSupport.y);
    if (v.position.y <= nextFloorY) {
      if ((v.verticalVel ?? 0) < -14) {
        this.damageVehicle(v, (Math.abs(v.verticalVel ?? 0) - 10) * 14, onExplosion);
      }
      v.position.y = nextFloorY;
      v.verticalVel = 0;
      v.isAirborne = false;
    }

    v.chassisRoll = THREE.MathUtils.damp(v.chassisRoll, targetRoll, 7, delta);
    v.chassisPitch = THREE.MathUtils.damp(v.chassisPitch, targetPitch, 7, delta);

    v.chassisGroup.position.y = 0;
    v.chassisGroup.rotation.z = v.chassisRoll;
    v.chassisGroup.rotation.x = v.chassisPitch;

    v.group.position.copy(v.position);
    if (v.isAirborne) {
      this.tmpQuatB.setFromAxisAngle(this.upVec, v.rotationY);
      v.group.quaternion.slerp(this.tmpQuatB, Math.min(1, delta * 10));
    } else {
      groundNormalAt(v.position.x, v.position.z, this.tmpNormal);
      this.tmpQuatA.setFromUnitVectors(this.upVec, this.tmpNormal);
      this.tmpQuatB.setFromAxisAngle(this.upVec, v.rotationY);
      this.tmpQuatA.multiply(this.tmpQuatB);
      v.group.quaternion.slerp(this.tmpQuatA, Math.min(1, delta * 8));
    }
  }
}
