import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAP_HALF } from '../constants';
import { ColliderBox, GraphicsQuality, SurfaceType } from '../types';
import { applyTextureQuality, getTextureLimit } from '../assets/TextureQuality';
import {
  createProceduralPBRMaps,
  groundHeightAt,
  insideTdmPad,
  renderedTerrainHeightAt,
  roadElevationOffsetAt,
  surfaceAt,
  visualGroundHeightAt,
  WATER_LEVEL,
} from './Terrain';

/**
 * Gerenciador espacial do mapa: armazena todos os AABBs de colisão (prédios, paredes,
 * rampas, caixotes escaláveis e coberturas) em grade espacial para consultas rápidas O(1)
 * e raycasting de balas / linha de visão dos bots.
 */
export class MapWorld {
  public colliders: ColliderBox[] = [];
  private gridCellSize = 24;
  private grid = new Map<number, ColliderBox[]>();
  /** Só as rampas/escadas utilizáveis: busca de escada dos bots não varre a grade inteira. */
  private stairRamps: ColliderBox[] = [];
  /** Áreas de construções enteráveis (círculos): usadas para impedir bosses de entrar e travar. */
  private buildingAreas: { x: number; z: number; r: number }[] = [];

  public addBuildingArea(x: number, z: number, r: number): void {
    this.buildingAreas.push({ x, z, r });
  }

  public isInsideBuilding(x: number, z: number, margin = 0): boolean {
    for (let i = 0; i < this.buildingAreas.length; i++) {
      const a = this.buildingAreas[i];
      const dx = x - a.x;
      const dz = z - a.z;
      const rad = a.r + margin;
      if (dx * dx + dz * dz < rad * rad) return true;
    }
    return false;
  }

  /** Empurra um ponto para fora da área de qualquer construção (usado se um boss ficar preso dentro). */
  public pushOutsideBuilding(pos: { x: number; z: number }, margin = 0.5): void {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.buildingAreas.length; i++) {
        const a = this.buildingAreas[i];
        const dx = pos.x - a.x;
        const dz = pos.z - a.z;
        const rad = a.r + margin;
        const dSq = dx * dx + dz * dz;
        if (dSq < rad * rad) {
          const d = Math.sqrt(dSq);
          const ux = d > 0.001 ? dx / d : 1;
          const uz = d > 0.001 ? dz / d : 0;
          pos.x = a.x + ux * (rad + 0.05);
          pos.z = a.z + uz * (rad + 0.05);
        }
      }
    }
  }

  /**
   * Waypoint de escada/rampa para um alvo em outro andar (bots e aliados).
   * Escolhe a rampa mais próxima que leva do andar atual para o próximo acima ou abaixo.
   */
  public findStairWaypoint(
    fromX: number,
    fromZ: number,
    fromY: number,
    toY: number,
    maxDist = 28,
    preferredKey?: string
  ): { x: number; y: number; z: number } | null {
    const goingUp = toY > fromY;
    const dy = Math.abs(toY - fromY);
    const ramps = this.stairRamps;
    const rampKey = (b: ColliderBox) => {
      if (!b.stairKey) {
        b.stairKey = `${b.minX.toFixed(2)},${b.maxX.toFixed(2)},${b.minZ.toFixed(2)},${b.maxZ.toFixed(2)}`;
      }
      return b.stairKey;
    };
    // Rampa em uso pelo bot (cache): mantém a mesma rampa durante toda a subida/descida.
    let preferred: ColliderBox | null = null;
    if (preferredKey) {
      for (let i = 0; i < ramps.length; i++) {
        const b = ramps[i];
        if (b.disabled) continue;
        if (rampKey(b) === preferredKey) { preferred = b; break; }
      }
    }
    // Sem rampa em uso: só busca escada quando o alvo está em outro andar.
    if (!preferred && dy < 1.2) {
      this.lastStairRampKey = undefined;
      return null;
    }
    let best: { x: number; y: number; z: number } | null = null;
    let bestKey: string | undefined;
    let bestD = maxDist * maxDist;
    for (let i = 0; i < ramps.length; i++) {
      const b = ramps[i];
      if (b.disabled) continue;
      if (b.isRoof || !b.rampDir) continue;
      // Mesma vizinhança de antes (caixa a até maxDist do ponto), sem varrer a grade inteira.
      if (!preferred) {
        const qx = fromX < b.minX ? b.minX - fromX : fromX > b.maxX ? fromX - b.maxX : 0;
        const qz = fromZ < b.minZ ? b.minZ - fromZ : fromZ > b.maxZ ? fromZ - b.maxZ : 0;
        if (qx * qx + qz * qz > maxDist * maxDist) continue;
      }
      if (preferred && b !== preferred) continue;
      if (preferred) {
        // Já está nesta rampa: só sai quando alcança o patamar (topo ou base).
        if (goingUp ? fromY > b.maxY - 0.12 : fromY < b.minY + 0.12) continue;
      } else if (goingUp) {
        if (b.minY > fromY + 1.8 || b.maxY <= fromY + 1.2) continue;
      } else {
        if (b.maxY < fromY - 1.8 || b.minY >= fromY - 1.2) continue;
      }
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      let bx: number;
      let bz: number;
      let tx: number;
      let tz: number;
      let nx = 0;
      let nz = 0;
      if (b.rampDir === 'z+') {
        bx = cx;
        bz = b.minZ;
        tx = cx;
        tz = b.maxZ;
        nz = 1;
      } else if (b.rampDir === 'z-') {
        bx = cx;
        bz = b.maxZ;
        tx = cx;
        tz = b.minZ;
        nz = -1;
      } else if (b.rampDir === 'x+') {
        bx = b.minX;
        bz = cz;
        tx = b.maxX;
        tz = cz;
        nx = 1;
      } else {
        bx = b.maxX;
        bz = cz;
        tx = b.minX;
        tz = cz;
        nx = -1;
      }
      // Margem ampliada + histerese vertical: evita o bot oscilar entre entrada e
      // saída da rampa (subir/descer infinitamente) quando pisa um pouco fora dos
      // limites da rampa. Se o bot já passou da metade da altura da rampa, trata
      // como "subindo/descendo" e mantém o alvo na saída, mesmo fora dos limites.
      const inBounds =
        fromX >= b.minX - 1.2 &&
        fromX <= b.maxX + 1.2 &&
        fromZ >= b.minZ - 1.2 &&
        fromZ <= b.maxZ + 1.2 &&
        fromY > b.minY - 0.6 &&
        fromY < b.maxY + 0.9;
      const midY = (b.minY + b.maxY) * 0.5;
      const climbed = goingUp ? fromY > midY : fromY < midY;
      const onRamp = inBounds || climbed;
      let px: number;
      let pz: number;
      let py: number;
      if (onRamp) {
        if (goingUp) {
          px = tx - nx * 0.5;
          pz = tz - nz * 0.5;
          py = b.maxY;
        } else {
          px = bx + nx * 0.5;
          pz = bz + nz * 0.5;
          py = b.minY;
        }
      } else if (goingUp) {
        px = bx + nx * 0.8;
        pz = bz + nz * 0.8;
        py = b.minY;
      } else {
        px = tx - nx * 0.8;
        pz = tz - nz * 0.8;
        py = b.maxY;
      }
      const d = (fromX - px) * (fromX - px) + (fromZ - pz) * (fromZ - pz);
      if (d < bestD) {
        bestD = d;
        best = { x: px, y: py, z: pz };
        bestKey = rampKey(b);
      }
    }
    this.lastStairRampKey = best ? bestKey : undefined;
    return best;
  }

  // Cache de matrizes de árvore para colisão rápida de troncos e gancho em grade espacial O(1)
  public treePositions: { x: number; y: number; z: number; radius: number; scale: number }[] = [];
  private treeGrid = new Map<number, { x: number; y: number; z: number; radius: number; scale: number }[]>();
  private tmpTreeChecked = new Set<{ x: number; y: number; z: number; radius: number; scale: number }>();

  public addTree(x: number, y: number, z: number, radius: number, scale = 1): void {
    const entry = { x, y, z, radius, scale };
    this.treePositions.push(entry);
    const k = this.cellKey(Math.floor(x / this.gridCellSize), Math.floor(z / this.gridCellSize));
    let arr = this.treeGrid.get(k);
    if (!arr) {
      arr = [];
      this.treeGrid.set(k, arr);
    }
    arr.push(entry);
  }

  // Buffers reutilizáveis para zero GC nas consultas por frame
  private tmpQueryOut: ColliderBox[] = [];
  private tmpQuerySeen = new Set<ColliderBox>();
  private tmpTreeQueryOut: { x: number; y: number; z: number; radius: number; scale: number }[] = [];
  private tmpRayChecked = new Set<ColliderBox>();
  private tmpHitNormal = new THREE.Vector3(0, 1, 0);
  private tmpHitPoint = new THREE.Vector3();

  public queryTreesNear(
    x: number,
    z: number,
    radius = 4
  ): { x: number; y: number; z: number; radius: number; scale: number }[] {
    const out = this.tmpTreeQueryOut;
    out.length = 0;
    const minCx = Math.floor((x - radius) / this.gridCellSize);
    const maxCx = Math.floor((x + radius) / this.gridCellSize);
    const minCz = Math.floor((z - radius) / this.gridCellSize);
    const maxCz = Math.floor((z + radius) / this.gridCellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const arr = this.treeGrid.get(this.cellKey(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          out.push(arr[i]);
        }
      }
    }
    return out;
  }

  /**
   * Chave numérica da célula da grade: `cx * 8192 + cz`.
   * Antes era uma template string (`"12,-34"`), criada a cada célula de cada consulta —
   * colisão de 150 bots + jogador + veículos gerava milhares de strings por frame só
   * para o GC jogar fora. Com número, o Map usa a chave diretamente (zero alocação).
   * O mapa vai até ±2,4 km e a célula tem 24 m, então o índice fica em ±100: 8192 é folgado.
   */
  private cellKey(cx: number, cz: number): number {
    return cx * 8192 + cz;
  }

  public addCollider(box: ColliderBox): void {
    this.colliders.push(box);
    if (box.isRamp && !box.isRoof && box.rampDir) this.stairRamps.push(box);
    const minCx = Math.floor(box.minX / this.gridCellSize);
    const maxCx = Math.floor(box.maxX / this.gridCellSize);
    const minCz = Math.floor(box.minZ / this.gridCellSize);
    const maxCz = Math.floor(box.maxZ / this.gridCellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const k = this.cellKey(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) {
          arr = [];
          this.grid.set(k, arr);
        }
        arr.push(box);
      }
    }
  }

  /**
   * Snapshot compacto dos colisores sólidos (prédios, casas, muros) para o simulador LAN autoritativo.
   * Formato: [minX, minZ, maxX, maxZ, minY, maxY]
   */
  public getColliderSnapshot(): Array<[number, number, number, number, number, number]> {
    const out: Array<[number, number, number, number, number, number]> = [];
    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (b.disabled) continue;
      if (b.maxY - b.minY < 0.6) continue;
      if (b.cylRadius) {
        // Cilindro no snapshot do servidor: quadrado inscrito (nunca cria canto invisível).
        const ccx = (b.minX + b.maxX) * 0.5;
        const ccz = (b.minZ + b.maxZ) * 0.5;
        const inset = b.cylRadius * 0.72;
        out.push([ccx - inset, ccz - inset, ccx + inset, ccz + inset, b.minY, b.maxY]);
        continue;
      }
      out.push([b.minX, b.minZ, b.maxX, b.maxZ, b.minY, b.maxY]);
    }
    return out;
  }

  /** Liga/desliga todos os colisores de um grupo (ex.: arenas TDM fora do modo TDM). */
  public setCollidersEnabledByTag(tag: string, enabled: boolean): void {
    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (b.tag === tag) b.disabled = !enabled;
    }
  }

  /** Remove um colisor do mapa e da grade espacial (ex.: destroços de veículos ao reiniciar). */
  public removeCollider(box: ColliderBox): void {
    box.disabled = true;
    const idx = this.colliders.indexOf(box);
    if (idx >= 0) this.colliders.splice(idx, 1);
    const rampIdx = this.stairRamps.indexOf(box);
    if (rampIdx >= 0) this.stairRamps.splice(rampIdx, 1);
    const minCx = Math.floor(box.minX / this.gridCellSize);
    const maxCx = Math.floor(box.maxX / this.gridCellSize);
    const minCz = Math.floor(box.minZ / this.gridCellSize);
    const maxCz = Math.floor(box.maxZ / this.gridCellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const arr = this.grid.get(this.cellKey(cx, cz));
        if (!arr) continue;
        const i = arr.indexOf(box);
        if (i >= 0) arr.splice(i, 1);
      }
    }
  }

  /** Última rampa escolhida por findStairWaypoint (cache para bots estáveis). */
  public lastStairRampKey: string | undefined;
  /** Retorna colisores próximos de (x, z) com raio de busca (buffer reutilizado — leia de imediato) */
  public queryNear(x: number, z: number, radius = 4): ColliderBox[] {
    const minCx = Math.floor((x - radius) / this.gridCellSize);
    const maxCx = Math.floor((x + radius) / this.gridCellSize);
    const minCz = Math.floor((z - radius) / this.gridCellSize);
    const maxCz = Math.floor((z + radius) / this.gridCellSize);
    const out = this.tmpQueryOut;
    out.length = 0;
    // Caminho rápido: 95% das consultas (colisão de bot, altura de suporte) cabem em
    // UMA célula. Não há duplicatas dentro de uma célula, então dispensa o Set.
    if (minCx === maxCx && minCz === maxCz) {
      const arr = this.grid.get(this.cellKey(minCx, minCz));
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (!b.disabled) out.push(b);
        }
      }
      return out;
    }
    const seen = this.tmpQuerySeen;
    seen.clear();
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const arr = this.grid.get(this.cellKey(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (b.disabled) continue;
          if (!seen.has(b)) {
            seen.add(b);
            out.push(b);
          }
        }
      }
    }
    return out;
  }

  private supportOutY = 0;
  private supportOutSurface: SurfaceType = 'grass';

  /** Núcleo de getSupportHeight sem alocar objeto (usado centenas de vezes por frame). */
  private computeSupportHeight(x: number, z: number, feetY: number): void {
    let bestY = visualGroundHeightAt(x, z);
    let surface: SurfaceType =
      bestY <= WATER_LEVEL + 0.1
        ? 'water'
        : roadElevationOffsetAt(x, z) > 0
        ? 'concrete'
        : 'grass';

    const nearby = this.queryNear(x, z, 2);
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (b.cylRadius) {
        if (b.maxY <= feetY + 0.6 && b.maxY > bestY) {
          const ccx = (b.minX + b.maxX) * 0.5;
          const ccz = (b.minZ + b.maxZ) * 0.5;
          const ddx = x - ccx;
          const ddz = z - ccz;
          if (ddx * ddx + ddz * ddz <= b.cylRadius * b.cylRadius) {
            bestY = b.maxY;
            surface = b.surface;
          }
        }
        continue;
      }
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        if (b.isRamp && b.rampDir) {
          let t = 0;
          if (b.rampDir === 'z+') t = (z - b.minZ) / Math.max(0.1, b.maxZ - b.minZ);
          else if (b.rampDir === 'z-') t = (b.maxZ - z) / Math.max(0.1, b.maxZ - b.minZ);
          else if (b.rampDir === 'x+') t = (x - b.minX) / Math.max(0.1, b.maxX - b.minX);
          else t = (b.maxX - x) / Math.max(0.1, b.maxX - b.minX);
          const rampY = b.minY + THREE.MathUtils.clamp(t, 0, 1) * (b.maxY - b.minY);
          // Só sobe a rampa/escada quando o pé está perto do piso inclinado (0,5 m).
          // Antes o limite de 1,45 m deixava o jogador "subir" degraus invisíveis
          // ao encostar de lado/por baixo de escadas e telhados.
          if (rampY <= feetY + 0.5 && rampY > bestY) {
            bestY = rampY;
            surface = b.surface;
          }
        } else if (b.maxY <= feetY + 0.6 && b.maxY > bestY) {
          bestY = b.maxY;
          surface = b.surface;
        }
      }
    }
    this.supportOutY = bestY;
    this.supportOutSurface = surface;
  }

  /** Só a altura de suporte (zero alocação por chamada). */
  public getSupportY(x: number, z: number, feetY: number): number {
    this.computeSupportHeight(x, z, feetY);
    return this.supportOutY;
  }

  /** Altura de suporte (solo + asfalto/calçadas + pisos de prédios + rampas) abaixo de y */
  public getSupportHeight(x: number, z: number, feetY: number): { y: number; surface: SurfaceType } {
    this.computeSupportHeight(x, z, feetY);
    return { y: this.supportOutY, surface: this.supportOutSurface };
  }

  /**
   * Resolve colisão horizontal de um cilindro (jogador/bot) contra AABBs + árvores,
   * com subida automática de degraus (step-up) e deslize suave sem travar em quinas.
   */
  public resolveCircleCollisions(
    pos: THREE.Vector3,
    radius: number,
    height: number,
    stepUpHeight = 0.45
  ): { vaultCandidateY: number | null; steppedUp: boolean; blocked: boolean } {
    let vaultCandidateY: number | null = null;
    let steppedUp = false;
    let blocked = false;
    const nearby = this.queryNear(pos.x, pos.z, radius + 2);

    // 2 passadas garantem que quinas de dois blocos adjacentes não prendam o jogador
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < nearby.length; i++) {
        const b = nearby[i];
        // Lajes/pisos finos (≤0,4 m) não devem bloquear movimento horizontal:
        // eram tratados como parede quando o jogador estava em cima/ao lado deles
        // (ex.: subindo escada encostada na laje do andar de cima), jogando o
        // jogador para fora da casa. Piso é suporte vertical, não parede.
        if (!b.isRamp && b.maxY - b.minY <= 0.4 && pos.y >= b.minY - 0.2) continue;
        if (pos.y + height <= b.minY + 0.05 || pos.y >= b.maxY - 0.02) continue;

        if (b.cylRadius) {
          // Cilindro (silo/tanque): colisão circular real, sem cantos invisíveis.
          const ccx = (b.minX + b.maxX) * 0.5;
          const ccz = (b.minZ + b.maxZ) * 0.5;
          const cdx = pos.x - ccx;
          const cdz = pos.z - ccz;
          const cd = Math.hypot(cdx, cdz);
          const minD = b.cylRadius + radius;
          if (cd < minD) {
            blocked = true;
            if (cd > 0.0001) {
              const push = minD - cd;
              pos.x += (cdx / cd) * push;
              pos.z += (cdz / cd) * push;
            } else {
              pos.x = b.maxX + radius;
            }
          }
          continue;
        }

        if (b.isRamp) {
          if (!b.rampDir) continue;
          // Rampa/escada: o piso inclinado só levanta o pé quando está perto (0,42 m).
          // Se estiver mais alto, dá para passar por baixo do vão; só é parede
          // quando o corpo realmente bate na prancha inclinada.
          const rcx = THREE.MathUtils.clamp(pos.x, b.minX, b.maxX);
          const rcz = THREE.MathUtils.clamp(pos.z, b.minZ, b.maxZ);
          let rt = 0;
          if (b.rampDir === 'z+') rt = (rcz - b.minZ) / Math.max(0.1, b.maxZ - b.minZ);
          else if (b.rampDir === 'z-') rt = (b.maxZ - rcz) / Math.max(0.1, b.maxZ - b.minZ);
          else if (b.rampDir === 'x+') rt = (rcx - b.minX) / Math.max(0.1, b.maxX - b.minX);
          else rt = (b.maxX - rcx) / Math.max(0.1, b.maxX - b.minX);
          const rampY = b.minY + THREE.MathUtils.clamp(rt, 0, 1) * (b.maxY - b.minY);
          // Só sobe a rampa quem está DENTRO da área dela. A posição era grampeada
          // (clamp) e quem andava ao lado da escada recebia a altura da prancha a
          // cada frame — era a "escada invisível" encostada nas casas.
          if (pos.x < b.minX || pos.x > b.maxX || pos.z < b.minZ || pos.z > b.maxZ) {
            continue;
          }
          if (rampY <= pos.y + 0.5) {
            if (rampY - pos.y <= 0.42 && rampY > pos.y + 0.01) {
              pos.y = rampY;
              steppedUp = true;
            }
            continue;
          }
          // Cabeça/busto abaixo da prancha: passa por baixo (sem parede invisível).
          if (pos.y + height <= rampY - 0.18) continue;
        }

        const closestX = THREE.MathUtils.clamp(pos.x, b.minX, b.maxX);
        const closestZ = THREE.MathUtils.clamp(pos.z, b.minZ, b.maxZ);
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          const obstacleHeight = b.maxY - pos.y;
          // Degrau baixo: sobe suavemente se o topo estiver dentro de stepUpHeight
          if (obstacleHeight > 0.02 && obstacleHeight <= stepUpHeight) {
            pos.y = b.maxY;
            steppedUp = true;
            continue;
          }

          if (b.vaultable && obstacleHeight <= 1.42 && obstacleHeight > stepUpHeight) {
            vaultCandidateY = b.maxY;
          }

          blocked = true;
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = radius - dist;
            pos.x += (dx / dist) * push;
            pos.z += (dz / dist) * push;
          } else {
            const penL = Math.abs(pos.x - b.minX);
            const penR = Math.abs(b.maxX - pos.x);
            const penF = Math.abs(pos.z - b.minZ);
            const penB = Math.abs(b.maxZ - pos.z);
            const minPen = Math.min(penL, penR, penF, penB);
            if (minPen === penL) pos.x = b.minX - radius;
            else if (minPen === penR) pos.x = b.maxX + radius;
            else if (minPen === penF) pos.z = b.minZ - radius;
            else pos.z = b.maxZ + radius;
          }
        }
      }
    }

    // Troncos de árvores (consulta espacial O(1) nas células próximas)
    const treeSearchR = radius + 1.5;
    const minTcx = Math.floor((pos.x - treeSearchR) / this.gridCellSize);
    const maxTcx = Math.floor((pos.x + treeSearchR) / this.gridCellSize);
    const minTcz = Math.floor((pos.z - treeSearchR) / this.gridCellSize);
    const maxTcz = Math.floor((pos.z + treeSearchR) / this.gridCellSize);
    for (let tcx = minTcx; tcx <= maxTcx; tcx++) {
      for (let tcz = minTcz; tcz <= maxTcz; tcz++) {
        const cellTrees = this.treeGrid.get(this.cellKey(tcx, tcz));
        if (!cellTrees) continue;
        for (let i = 0; i < cellTrees.length; i++) {
          const t = cellTrees[i];
          const dx = pos.x - t.x;
          const dz = pos.z - t.z;
          const minD = radius + t.radius;
          const dSq = dx * dx + dz * dz;
          if (dSq < minD * minD && dSq > 0.00001) {
            const d = Math.sqrt(dSq);
            const push = minD - d;
            pos.x += (dx / d) * push;
            pos.z += (dz / d) * push;
            blocked = true;
          }
        }
      }
    }

    const lim = MAP_HALF - 4;
    pos.x = THREE.MathUtils.clamp(pos.x, -lim, lim);
    pos.z = THREE.MathUtils.clamp(pos.z, -lim, lim);

    return { vaultCandidateY, steppedUp, blocked };
  }

  /**
   * Testa se o centro do corpo está DENTRO de um colisor sólido (penetração real).
   * Usado como rede de segurança anti-tunnelling: se o jogador/bot terminar o frame
   * dentro de uma parede, o movimento do frame é desfeito.
   */
  public isInsideSolid(x: number, y: number, z: number, height: number, margin = 0.06): boolean {
    const nearby = this.queryNear(x, z, 1.2);
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (b.isRamp) continue;
      // Pisos finos não contam como "dentro de sólido" horizontalmente.
      if (b.maxY - b.minY <= 0.4) continue;
      if (y + height <= b.minY + 0.05 || y >= b.maxY - 0.05) continue;
      if (b.cylRadius) {
        const ccx = (b.minX + b.maxX) * 0.5;
        const ccz = (b.minZ + b.maxZ) * 0.5;
        const cr = b.cylRadius - margin;
        if ((x - ccx) * (x - ccx) + (z - ccz) * (z - ccz) < cr * cr) return true;
        continue;
      }
      if (
        x > b.minX + margin &&
        x < b.maxX - margin &&
        z > b.minZ + margin &&
        z < b.maxZ - margin
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Testa se um cilindro (corpo do jogador) cabe em (x, y, z) sem tocar em colliders.
   * Ramps são ignoradas (superfícies caminháveis). Usado para validar o destino do vault.
   */
  public isCylinderFree(
    x: number,
    y: number,
    z: number,
    radius: number,
    height: number
  ): boolean {
    const nearby = this.queryNear(x, z, radius + 2);
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (b.isRamp) continue;
      if (y + height <= b.minY + 0.02 || y >= b.maxY - 0.02) continue;
      if (b.cylRadius) {
        const ccx = (b.minX + b.maxX) * 0.5;
        const ccz = (b.minZ + b.maxZ) * 0.5;
        const cd = Math.hypot(x - ccx, z - ccz);
        if (cd < b.cylRadius + radius) return false;
        continue;
      }
      const cx = THREE.MathUtils.clamp(x, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(z, b.minZ, b.maxZ);
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < radius * radius) return false;
    }
    return true;
  }

  /**
   * Impede a cabeça de entrar por baixo de telhados, marquises, pontes e lajes ao pular.
   * Retorna true quando o pulo bateu em um teto (a velocidade vertical deve zerar).
   */
  public clampCeiling(pos: THREE.Vector3, height: number, radius = 0.3): boolean {
    const headY = pos.y + height;
    const nearby = this.queryNear(pos.x, pos.z, radius + 0.6);
    let clamped = false;
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (b.isRamp || b.cylRadius) continue;
      // Só conta como teto o bloco que começa acima do peito do jogador.
      if (b.minY < pos.y + 0.4 || b.minY > headY + 0.02) continue;
      const cx = THREE.MathUtils.clamp(pos.x, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(pos.z, b.minZ, b.maxZ);
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      if (dx * dx + dz * dz < radius * radius) {
        pos.y = Math.max(0, b.minY - height - 0.01);
        clamped = true;
      }
    }
    return clamped;
  }

  /** Testa se um ponto deslocado (ex: lean lateral) está livre de paredes */
  public isHeadClear(x: number, y: number, z: number, radius = 0.24): boolean {
    const nearby = this.queryNear(x, z, radius + 1.5);
    for (let i = 0; i < nearby.length; i++) {
      const b = nearby[i];
      if (b.isRamp) continue;
      if (y + radius <= b.minY || y - radius >= b.maxY) continue;
      if (b.cylRadius) {
        const ccx = (b.minX + b.maxX) * 0.5;
        const ccz = (b.minZ + b.maxZ) * 0.5;
        if ((x - ccx) * (x - ccx) + (z - ccz) * (z - ccz) < (b.cylRadius + radius) * (b.cylRadius + radius)) return false;
        continue;
      }
      const cx = THREE.MathUtils.clamp(x, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(z, b.minZ, b.maxZ);
      const dSq = (x - cx) * (x - cx) + (z - cz) * (z - cz);
      if (dSq < radius * radius) return false;
    }
    return true;
  }

  /** Testa interseção de um raio contra prédios/coberturas e terreno, retornando normal e superfície */
  public raycastWorld(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number
  ): {
    hit: boolean;
    distance: number;
    point: THREE.Vector3;
    normal: THREE.Vector3;
    surface: SurfaceType;
  } {
    let bestDist = maxDist;
    let hit = false;
    let hitSurface: SurfaceType = 'concrete';
    const hitNormal = this.tmpHitNormal.set(0, 1, 0);

    const checked = this.tmpRayChecked;
    checked.clear();

    // Travessia DDA pela grade 2D: visita só as células que o raio atravessa.
    // Antes o raio era amostrado a cada 16 m com busca de raio 10 m (até 4 células e
    // dezenas de colisores por amostra). Em linha de visão de bots (dezenas de raios
    // por frame), isso custava vários milissegundos.
    const cell = this.gridCellSize;
    let cx = Math.floor(origin.x / cell);
    let cz = Math.floor(origin.z / cell);
    const stepX = dir.x > 1e-8 ? 1 : dir.x < -1e-8 ? -1 : 0;
    const stepZ = dir.z > 1e-8 ? 1 : dir.z < -1e-8 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(cell / dir.x) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(cell / dir.z) : Infinity;
    let tMaxX =
      stepX > 0
        ? ((cx + 1) * cell - origin.x) / dir.x
        : stepX < 0
          ? (cx * cell - origin.x) / dir.x
          : Infinity;
    let tMaxZ =
      stepZ > 0
        ? ((cz + 1) * cell - origin.z) / dir.z
        : stepZ < 0
          ? (cz * cell - origin.z) / dir.z
          : Infinity;
    let tEnter = 0;

    while (tEnter <= bestDist) {
      const boxes = this.grid.get(this.cellKey(cx, cz));
      if (boxes) {
        for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i];
          if (b.disabled || checked.has(b) || b.blocksBullets === false) continue;
          checked.add(b);

          if (b.cylRadius) {
            // Interseção exata com cilindro vertical (silos/tanques).
            const ccx = (b.minX + b.maxX) * 0.5;
            const ccz = (b.minZ + b.maxZ) * 0.5;
            const ccR = b.cylRadius;
            const ox = origin.x - ccx;
            const oz = origin.z - ccz;
            const aa = dir.x * dir.x + dir.z * dir.z;
            let tCyl = -1;
            if (aa > 1e-8) {
              const bb = ox * dir.x + oz * dir.z;
              const cc = ox * ox + oz * oz - ccR * ccR;
              const disc = bb * bb - aa * cc;
              if (disc >= 0) {
                const sq = Math.sqrt(disc);
                const t0 = (-bb - sq) / aa;
                const t1 = (-bb + sq) / aa;
                for (const tc of [t0, t1]) {
                  if (tc < 0 || tc >= bestDist) continue;
                  const hy = origin.y + dir.y * tc;
                  if (hy < b.minY || hy > b.maxY) continue;
                  tCyl = tc;
                  bestDist = tc;
                  hit = true;
                  hitSurface = b.surface;
                  break;
                }
              }
            }
            if (tCyl >= 0) {
              const hx = origin.x + dir.x * tCyl;
              const hz = origin.z + dir.z * tCyl;
              hitNormal.set((hx - ccx) / ccR, 0, (hz - ccz) / ccR);
            }
            continue;
          }

          if (b.isRamp && b.rampDir) {
            // Interseção exata com o plano inclinado (telhados e rampas/escadas): sem hitbox
            // quadrada invisível no ar e sem bala atravessando o vão da escada.
            const rampHit = intersectRaySlopedRoof(origin, dir, b);
            if (rampHit && rampHit.t >= 0 && rampHit.t < bestDist) {
              bestDist = rampHit.t;
              hit = true;
              hitSurface = b.surface;
              hitNormal.set(rampHit.nx, rampHit.ny, rampHit.nz);
            }
            continue;
          }

          const tHit = intersectRayAABB(origin, dir, b);
          if (tHit !== null && tHit >= 0 && tHit < bestDist) {
            bestDist = tHit;
            hit = true;
            hitSurface = b.surface;
            const hx = origin.x + dir.x * tHit;
            const hy = origin.y + dir.y * tHit;
            const hz = origin.z + dir.z * tHit;
            const eps = 0.02;
            if (Math.abs(hx - b.minX) < eps) hitNormal.set(-1, 0, 0);
            else if (Math.abs(hx - b.maxX) < eps) hitNormal.set(1, 0, 0);
            else if (Math.abs(hy - b.minY) < eps) hitNormal.set(0, -1, 0);
            else if (Math.abs(hy - b.maxY) < eps) hitNormal.set(0, 1, 0);
            else if (Math.abs(hz - b.minZ) < eps) hitNormal.set(0, 0, -1);
            else if (Math.abs(hz - b.maxZ) < eps) hitNormal.set(0, 0, 1);
            else hitNormal.copy(dir).negate();
          }
        }
      }
      if (tMaxX === Infinity && tMaxZ === Infinity) break;
      if (tMaxX < tMaxZ) {
        tEnter = tMaxX;
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        tEnter = tMaxZ;
        tMaxZ += tDeltaZ;
        cz += stepZ;
      }
    }

    const stepLen = 3.0;
    for (let d = 1.0; d < bestDist; d += stepLen) {
      const px = origin.x + dir.x * d;
      const py = origin.y + dir.y * d;
      const pz = origin.z + dir.z * d;
      const gh = groundHeightAt(px, pz);
      if (py <= gh) {
        bestDist = d;
        hit = true;
        hitSurface = surfaceAt(px, pz);
        hitNormal.set(0, 1, 0);
        break;
      }
    }

    return {
      hit,
      distance: bestDist,
      point: this.tmpHitPoint.copy(origin).addScaledVector(dir, bestDist),
      normal: hitNormal,
      surface: hitSurface,
    };
  }

  /**
   * Raycast especializado para o Gancho Tático: detecta prédios, paredes, terreno E árvores
   * (tanto tronco quanto copa/galhos, cravando a âncora com precisão no miolo firme da árvore).
   */
  public raycastGrapple(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number
  ): {
    hit: boolean;
    distance: number;
    point: THREE.Vector3;
    normal: THREE.Vector3;
    surface: SurfaceType;
    isTree: boolean;
  } {
    const base = this.raycastWorld(origin, dir, maxDist);
    let bestDist = base.hit ? base.distance : maxDist;
    let hit = base.hit;
    let isTree = false;
    let surface: SurfaceType = base.surface;

    const checkedTrees = this.tmpTreeChecked;
    checkedTrees.clear();
    const steps = Math.ceil(bestDist / 14);

    for (let s = 0; s <= steps; s++) {
      const distAlong = Math.min(bestDist, s * 14);
      const sx = origin.x + dir.x * distAlong;
      const sz = origin.z + dir.z * distAlong;
      const minCx = Math.floor((sx - 10) / this.gridCellSize);
      const maxCx = Math.floor((sx + 10) / this.gridCellSize);
      const minCz = Math.floor((sz - 10) / this.gridCellSize);
      const maxCz = Math.floor((sz + 10) / this.gridCellSize);

      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const trees = this.treeGrid.get(this.cellKey(cx, cz));
          if (!trees) continue;
          for (let i = 0; i < trees.length; i++) {
            const tr = trees[i];
            if (checkedTrees.has(tr)) continue;
            checkedTrees.add(tr);

            // Testa interseção com tronco (generoso) + copa/galhos da árvore
            const trunkTopY = tr.y + 4.8 * tr.scale;
            const crownTopY = tr.y + 10.6 * tr.scale;
            const dx = tr.x - origin.x;
            const dz = tr.z - origin.z;
            const proj = dx * dir.x + dz * dir.z + (tr.y + 4.8 * tr.scale - origin.y) * dir.y;
            if (proj < 2.5 || proj >= bestDist) continue;

            // Ponto mais próximo no raio ao eixo vertical da árvore
            const horizA = dir.x * dir.x + dir.z * dir.z;
            let tAxis = proj;
            if (horizA > 1e-5) {
              tAxis = (dx * dir.x + dz * dir.z) / horizA;
            }
            if (tAxis < 2.8 || tAxis >= bestDist) continue;

            const rx = origin.x + dir.x * tAxis;
            const ry = origin.y + dir.y * tAxis;
            const rz = origin.z + dir.z * tAxis;
            if (ry < tr.y + 0.5 || ry > crownTopY + 0.6) continue;

            const lateralDist = Math.hypot(rx - tr.x, rz - tr.z);
            // Raio de captura: tronco generoso embaixo e copa inteira em cima
            let captureRadius = Math.max(1.05, tr.radius * 2.1);
            if (ry >= tr.y + 2.8 * tr.scale) {
              const crownFrac = THREE.MathUtils.clamp((ry - (tr.y + 2.8 * tr.scale)) / Math.max(0.5, 7.8 * tr.scale), 0, 1);
              captureRadius = Math.max(captureRadius, (2.85 * (1 - crownFrac * 0.55)) * tr.scale);
            }

            if (lateralDist <= captureRadius) {
              // Crava o arpão na superfície sólida do tronco/galho voltada para o jogador
              const anchorY = THREE.MathUtils.clamp(
                ry,
                tr.y + Math.min(2.4, trunkTopY - tr.y),
                tr.y + 7.6 * tr.scale
              );
              const toOrigX = origin.x - tr.x;
              const toOrigZ = origin.z - tr.z;
              const toOrigLen = Math.hypot(toOrigX, toOrigZ) || 1;
              const anchorOff = Math.min(0.65, tr.radius * 0.95);
              const ax = tr.x + (toOrigX / toOrigLen) * anchorOff;
              const az = tr.z + (toOrigZ / toOrigLen) * anchorOff;
              const distToAnchor = Math.hypot(ax - origin.x, anchorY - origin.y, az - origin.z);

              if (distToAnchor >= 3.0 && distToAnchor < bestDist) {
                bestDist = distToAnchor;
                hit = true;
                isTree = true;
                surface = 'wood';
                this.tmpHitPoint.set(ax, anchorY, az);
                this.tmpHitNormal.set(toOrigX / toOrigLen, 0.15, toOrigZ / toOrigLen).normalize();
              }
            }
          }
        }
      }
    }

    return {
      hit,
      distance: bestDist,
      point: this.tmpHitPoint,
      normal: this.tmpHitNormal,
      surface,
      isTree,
    };
  }
}

function intersectRaySlopedRoof(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  b: ColliderBox
): { t: number; nx: number; ny: number; nz: number } | null {
  // Calcula a equação do plano superior do telhado inclinado y = a*x + c (ou z)
  const dxSpan = Math.max(0.1, b.maxX - b.minX);
  const dzSpan = Math.max(0.1, b.maxZ - b.minZ);
  const dySpan = Math.max(0.05, b.maxY - b.minY);
  let nx = 0;
  let ny = 1;
  let nz = 0;
  let dPlane = 0;

  if (b.rampDir === 'x+') {
    const slope = dySpan / dxSpan;
    const invLen = 1 / Math.hypot(slope, 1);
    nx = -slope * invLen;
    ny = invLen;
    dPlane = -(nx * b.minX + ny * b.minY);
  } else if (b.rampDir === 'x-') {
    const slope = dySpan / dxSpan;
    const invLen = 1 / Math.hypot(slope, 1);
    nx = slope * invLen;
    ny = invLen;
    dPlane = -(nx * b.maxX + ny * b.minY);
  } else if (b.rampDir === 'z+') {
    const slope = dySpan / dzSpan;
    const invLen = 1 / Math.hypot(slope, 1);
    nz = -slope * invLen;
    ny = invLen;
    dPlane = -(nz * b.minZ + ny * b.minY);
  } else {
    const slope = dySpan / dzSpan;
    const invLen = 1 / Math.hypot(slope, 1);
    nz = slope * invLen;
    ny = invLen;
    dPlane = -(nz * b.maxZ + ny * b.minY);
  }

  const denom = nx * dir.x + ny * dir.y + nz * dir.z;
  if (Math.abs(denom) < 1e-5) return null;

  // Testa topo do telhado (offset 0) e face inferior (espessura 0.24m)
  let bestT: number | null = null;
  let flipNormal = false;
  for (let face = 0; face < 2; face++) {
    const thicknessOff = face === 0 ? 0 : 0.24 * ny;
    const t = -(nx * origin.x + ny * (origin.y + thicknessOff) + nz * origin.z + dPlane) / denom;
    if (t < 0) continue;
    const hx = origin.x + dir.x * t;
    const hz = origin.z + dir.z * t;
    if (hx >= b.minX - 0.05 && hx <= b.maxX + 0.05 && hz >= b.minZ - 0.05 && hz <= b.maxZ + 0.05) {
      if (bestT === null || t < bestT) {
        bestT = t;
        flipNormal = face === 1;
      }
    }
  }
  if (bestT === null) return null;
  return {
    t: bestT,
    nx: flipNormal ? -nx : nx,
    ny: flipNormal ? -ny : ny,
    nz: flipNormal ? -nz : nz,
  };
}

function intersectRayAABB(origin: THREE.Vector3, dir: THREE.Vector3, b: ColliderBox): number | null {
  let tmin = -Infinity;
  let tmax = Infinity;

  if (Math.abs(dir.x) > 1e-6) {
    const t1 = (b.minX - origin.x) / dir.x;
    const t2 = (b.maxX - origin.x) / dir.x;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));
  } else if (origin.x < b.minX || origin.x > b.maxX) {
    return null;
  }

  if (Math.abs(dir.y) > 1e-6) {
    const t1 = (b.minY - origin.y) / dir.y;
    const t2 = (b.maxY - origin.y) / dir.y;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));
  } else if (origin.y < b.minY || origin.y > b.maxY) {
    return null;
  }

  if (Math.abs(dir.z) > 1e-6) {
    const t1 = (b.minZ - origin.z) / dir.z;
    const t2 = (b.maxZ - origin.z) / dir.z;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));
  } else if (origin.z < b.minZ || origin.z > b.maxZ) {
    return null;
  }

  if (tmax >= Math.max(0, tmin)) {
    return tmin >= 0 ? tmin : tmax;
  }
  return null;
}

export interface MapChunkController {
  updateVisibility: (
    camera: THREE.PerspectiveCamera,
    focusPos: THREE.Vector3,
    frustum: THREE.Frustum,
    maxGroundDist: number,
    isAerial: boolean,
    altitude: number
  ) => void;
}

/**
 * Constrói todos os prédios enteráveis com múltiplos andares, galpões, torres,
 * árvores instanciadas em clusters espaciais, rochas, cobertura tática e estradas
 * usando MeshLambertMaterial leve, mergeGeometries por chunk (240m) e impostors LOD.
 */
export function buildMapGeometry(
  scene: THREE.Scene,
  maxAnisotropy: number,
  graphicsQuality: GraphicsQuality
): {
  world: MapWorld;
  spawnSpots: THREE.Vector3[];
  windUniforms: { uTime: { value: number }; uWindStrength: { value: number } };
  mapGroup: THREE.Group;
  mapController: MapChunkController;
} {
  const world = new MapWorld();
  const spawnSpots: THREE.Vector3[] = [];
  const windUniforms = { uTime: { value: 0 }, uWindStrength: { value: 1.0 } };
  const mapGroup = new THREE.Group();
  scene.add(mapGroup);

  const lowQuality = graphicsQuality === 'potato' || graphicsQuality === 'low';
  const clampedAniso = Math.min(4, Math.max(1, maxAnisotropy));

  const concreteMaps = createProceduralPBRMaps('concrete', 1, lowQuality);
  concreteMaps.map.repeat.set(2, 2);
  const metalMaps = createProceduralPBRMaps('metal', 1, lowQuality);
  metalMaps.map.repeat.set(2, 2);
  const woodMaps = createProceduralPBRMaps('wood', 1, lowQuality);
  woodMaps.map.repeat.set(2, 2);
  const brickMaps = createProceduralPBRMaps('brick', 1, lowQuality);
  brickMaps.map.repeat.set(2, 2);
  const stuccoMaps = createProceduralPBRMaps('stucco', 1, lowQuality);
  stuccoMaps.map.repeat.set(2, 2);
  const roofTileMaps = createProceduralPBRMaps('roof_tile', 1, lowQuality);
  roofTileMaps.map.repeat.set(2, 2);
  const windowFacadeMaps = createProceduralPBRMaps('window_facade', 1, lowQuality);
  windowFacadeMaps.map.repeat.set(2, 1);

  // Materiais arquitetônicos: PBR (MeshStandard + normal/roughness) nas qualidades média/alta,
  // Lambert leve no low-end. Muito mais realista sem perder performance.
  const makeArchMat = (
    color: number,
    maps: { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture },
    roughness = 0.82,
    metalness = 0.03,
    envIntensity = 0.55
  ): THREE.Material => {
    if (lowQuality) {
      return new THREE.MeshLambertMaterial({ color, map: maps.map });
    }
    return new THREE.MeshStandardMaterial({
      color,
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughnessMap: maps.roughnessMap,
      roughness,
      metalness,
      envMapIntensity: envIntensity,
    });
  };

  const wallMat = makeArchMat(0xb5bcc7, concreteMaps, 0.86, 0.02);
  const darkWallMat = makeArchMat(0x586273, concreteMaps, 0.8, 0.05);
  const towerGlassMat = makeArchMat(0x94bddf, windowFacadeMaps, 0.22, 0.65, 1.1);
  const trimLightMat = makeArchMat(0xdbe0e8, stuccoMaps, 0.8, 0.02);
  const floorMat = makeArchMat(0x747b86, concreteMaps, 0.9, 0.02);
  const metalMat = makeArchMat(0x5b6778, metalMaps, 0.38, 0.78, 0.9);
  const containerBlue = makeArchMat(0x2557d6, metalMaps, 0.48, 0.55, 0.8);
  const containerRed = makeArchMat(0xa32222, metalMaps, 0.5, 0.5, 0.8);
  const containerYellow = makeArchMat(0xc25e0e, metalMaps, 0.5, 0.5, 0.8);
  const woodMat = makeArchMat(0x8d633d, woodMaps, 0.8, 0.02);

  // Materiais arquitetônicos variados para casas e sobrados
  const housePlasterMat = makeArchMat(0xe6dfd3, stuccoMaps, 0.85, 0.02);
  const houseBrickMat = makeArchMat(0xc57b66, brickMaps, 0.84, 0.03);
  const houseSageMat = makeArchMat(0x9cb39d, stuccoMaps, 0.85, 0.02);
  const houseBlueMat = makeArchMat(0x87a0bc, stuccoMaps, 0.85, 0.02);
  const houseSandMat = makeArchMat(0xdcc294, stuccoMaps, 0.85, 0.02);
  const roofTileMat = makeArchMat(0xbc5635, roofTileMaps, 0.7, 0.05);
  const roofSlateMat = makeArchMat(0x3b495e, roofTileMaps, 0.62, 0.08);

  // Registra pegadas de prédios e casas (evita árvores dentro + gera impostors de baixa qualidade para visão aérea!)
  const buildingFootprints: { x: number; z: number; r: number }[] = [];
  const addFootprint = (x: number, z: number, r: number) => {
    buildingFootprints.push({ x, z, r });
    world.addBuildingArea(x, z, r);
  };
  const isInsideFootprint = (x: number, z: number, extraMargin = 0): boolean => {
    for (let i = 0; i < buildingFootprints.length; i++) {
      const fp = buildingFootprints[i];
      const rad = fp.r + extraMargin;
      const dx = x - fp.x;
      const dz = z - fp.z;
      if (dx * dx + dz * dz < rad * rad) return true;
    }
    return false;
  };

  // Cache de geometrias + acumuladores para mergeGeometries por chunk espacial
  const boxGeoCache = new Map<string, THREE.BoxGeometry>();
  const getBoxGeo = (w: number, h: number, d: number) => {
    const key = `${w.toFixed(2)}_${h.toFixed(2)}_${d.toFixed(2)}`;
    let geo = boxGeoCache.get(key);
    if (!geo) {
      geo = new THREE.BoxGeometry(w, h, d);
      boxGeoCache.set(key, geo);
    }
    return geo;
  };

  const mergeBuckets = new Map<
    string,
    { mat: THREE.Material; castShadow: boolean; chunkX: number; chunkZ: number; geos: THREE.BufferGeometry[] }
  >();
  const matIds = new WeakMap<THREE.Material, number>();
  let nextMatId = 1;
  const getMatId = (mat: THREE.Material) => {
    let id = matIds.get(mat);
    if (!id) {
      id = nextMatId++;
      matIds.set(mat, id);
    }
    return id;
  };

  // Chunks espaciais de 480m: metade dos grupos do mapa (≈4x menos draw calls) mantendo
  // o frustum culling por bloco de cidade. Triângulos continuam baratos na GPU.
  const CHUNK_SIZE = 480;
  const pushMergedGeo = (
    baseGeo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    castShadow: boolean,
    rotX = 0,
    rotZ = 0
  ) => {
    const g = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo.clone();
    if (rotX !== 0) g.rotateX(rotX);
    if (rotZ !== 0) g.rotateZ(rotZ);
    g.translate(x, y, z);
    const effCast = lowQuality ? false : castShadow;
    const chunkX = Math.floor(x / CHUNK_SIZE);
    const chunkZ = Math.floor(z / CHUNK_SIZE);
    const key = `${getMatId(mat)}_${effCast ? 1 : 0}_${chunkX}_${chunkZ}`;
    let bucket = mergeBuckets.get(key);
    if (!bucket) {
      bucket = { mat, castShadow: effCast, chunkX, chunkZ, geos: [] };
      mergeBuckets.set(key, bucket);
    }
    bucket.geos.push(g);
  };

  /** Detalhe arquitetônico puramente visual (sem collider, sem sombra, zero peso de física) */
  const addDecorBox = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material
  ) => {
    pushMergedGeo(getBoxGeo(w, h, d), mat, x, y + h / 2, z, false);
  };

  const addBoxMesh = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    surface: SurfaceType,
    opts?: { vaultable?: boolean; castShadow?: boolean }
  ) => {
    pushMergedGeo(getBoxGeo(w, h, d), mat, x, y + h / 2, z, opts?.castShadow ?? true);

    world.addCollider({
      minX: x - w / 2,
      maxX: x + w / 2,
      minY: y,
      maxY: y + h,
      minZ: z - d / 2,
      maxZ: z + d / 2,
      surface,
      vaultable: opts?.vaultable,
      blocksBullets: true,
    });
  };

  /** Registra colisores inclinados de duas águas (esquerda e direita) para telhados de casas/vilas/cabanas */
  const addPitchedRoofColliders = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    roofBaseY: number,
    ridgeTopY: number,
    overhangX: number,
    overhangZ: number,
    surface: SurfaceType
  ) => {
    const halfW = width * 0.5 + overhangX;
    const halfD = depth * 0.5 + overhangZ;
    // Água esquerda (sobe no sentido +X até a cumeeira central)
    world.addCollider({
      minX: cx - halfW,
      maxX: cx + 0.08,
      minY: roofBaseY,
      maxY: ridgeTopY,
      minZ: cz - halfD,
      maxZ: cz + halfD,
      surface,
      isRamp: true,
      rampDir: 'x+',
      isRoof: true,
      blocksBullets: true,
    });
    // Água direita (sobe no sentido -X até a cumeeira central)
    world.addCollider({
      minX: cx - 0.08,
      maxX: cx + halfW,
      minY: roofBaseY,
      maxY: ridgeTopY,
      minZ: cz - halfD,
      maxZ: cz + halfD,
      surface,
      isRamp: true,
      rampDir: 'x-',
      isRoof: true,
      blocksBullets: true,
    });
  };

  /** Amostra todo o perímetro da construção para nunca nascer na água nem flutuar em morros/declives */
  const sampleFootprint = (cx: number, cz: number, width: number, depth: number, frontExtra = 0) => {
    const hw = width * 0.5;
    const hd = depth * 0.5;
    const pts: [number, number][] = [
      [cx, cz],
      [cx - hw, cz - hd],
      [cx + hw, cz - hd],
      [cx - hw, cz + hd + frontExtra],
      [cx + hw, cz + hd + frontExtra],
      [cx, cz - hd],
      [cx, cz + hd + frontExtra],
      [cx - hw, cz],
      [cx + hw, cz],
    ];
    let minY = Infinity;
    let maxY = -Infinity;
    let centerY = groundHeightAt(cx, cz);
    for (let i = 0; i < pts.length; i++) {
      const h = groundHeightAt(pts[i][0], pts[i][1]);
      if (i === 0) centerY = h;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
    }
    return { centerY, minY, maxY, span: maxY - minY };
  };

  /**
   * Prédio Enterável Multi-Andares com portas largas, escada interna (rampa) e cobertura no terraço.
   */
  const buildEnterableBuilding = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    floors: number,
    mat: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width, depth);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.34);
    const floorH = 3.8;
    const wallT = 0.45;
    const doorW = 3.2;
    addFootprint(cx, cz, Math.max(width, depth) * 0.72);

    // Fundação sólida estendida abaixo do ponto mais baixo do terreno até o piso térreo
    const fndBottom = fp.minY - 2.6;
    const fndH = baseY + 0.22 - fndBottom;
    addBoxMesh(cx, fndBottom, cz, width + 0.3, fndH, depth + 0.3, floorMat, 'concrete', { castShadow: false });

    for (let f = 0; f < floors; f++) {
      const fy = baseY + f * floorH + 0.2;

      const halfW = width / 2;
      const halfD = depth / 2;
      const segW = (width - doorW) / 2;

      if (f === 0) {
        // Paredes Norte e Sul com portas centrais e verga superior
        addBoxMesh(cx - halfW + segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx, fy + 2.8, cz - halfD + wallT / 2, doorW, floorH - 2.8, wallT, mat, 'concrete');

        addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx, fy + 2.8, cz + halfD - wallT / 2, doorW, floorH - 2.8, wallT, mat, 'concrete');
      } else {
        // Andares superiores com parapeito/janelas abertas
        addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, 1.15, wallT, mat, 'concrete', { vaultable: true });
        addBoxMesh(cx, fy, cz + halfD - wallT / 2, width, 1.15, wallT, mat, 'concrete', { vaultable: true });
      }

      // Paredes Leste e Oeste
      addBoxMesh(cx - halfW + wallT / 2, fy, cz, wallT, floorH, depth - wallT * 2, mat, 'concrete');
      addBoxMesh(cx + halfW - wallT / 2, fy, cz, wallT, floorH, depth - wallT * 2, mat, 'concrete');

      // Laje do próximo andar (sem buracos no final ou atrás da escada)
      const nextY = fy + floorH;
      const stairW = 2.6;
      // Laje 0,4 m mais curta: não avança sobre a escada e não bate na cabeça de quem sobe.
      const slabW = width - stairW - 1.0;
      const mainSlabCenterX = cx + (width - slabW) / 2 - wallT;
      addBoxMesh(
        mainSlabCenterX,
        nextY - 0.25,
        cz,
        slabW,
        0.25,
        depth - wallT * 2,
        floorMat,
        'concrete',
        { castShadow: f === floors - 1 }
      );

      // Escada / Rampa subindo para o próximo andar (ou terraço)
      const rampLen = depth * 0.58;
      const rampGeo = getBoxGeo(stairW, 0.22, Math.hypot(rampLen, floorH));
      const rx = cx - halfW + wallT + stairW / 2 + 0.15;
      const rz = cz;
      pushMergedGeo(rampGeo, woodMat, rx, fy + floorH / 2, rz, false, -Math.atan2(floorH, rampLen));

      // Patamares sólidos no topo (+Z) e fundo (-Z) do vão da escada fechando qualquer buraco no piso
      const stripMinX = cx - halfW + wallT;
      const stripMaxX = mainSlabCenterX - slabW / 2 + 0.14;
      const stripW = Math.max(stairW + 0.2, stripMaxX - stripMinX);
      const stripCX = (stripMinX + stripMaxX) * 0.5;
      const topZStart = rz + rampLen / 2 - 0.14;
      const topZEnd = cz + halfD - wallT;
      if (topZEnd > topZStart + 0.08) {
        addBoxMesh(
          stripCX,
          nextY - 0.25,
          (topZStart + topZEnd) * 0.5,
          stripW,
          0.25,
          topZEnd - topZStart,
          floorMat,
          'concrete',
          { castShadow: f === floors - 1 }
        );
      }
      const backZStart = cz - halfD + wallT;
      const backZEnd = rz - rampLen / 2 + 0.06;
      if (backZEnd > backZStart + 0.08) {
        addBoxMesh(
          stripCX,
          nextY - 0.25,
          (backZStart + backZEnd) * 0.5,
          stripW,
          0.25,
          backZEnd - backZStart,
          floorMat,
          'concrete',
          { castShadow: f === floors - 1 }
        );
      }

      world.addCollider({
        minX: rx - stairW / 2,
        maxX: rx + stairW / 2,
        minY: fy,
        maxY: fy + floorH,
        minZ: rz - rampLen / 2,
        maxZ: rz + rampLen / 2,
        surface: 'wood',
        isRamp: true,
        rampDir: 'z+',
        blocksBullets: true,
      });

      spawnSpots.push(new THREE.Vector3(cx + 1.5, fy + 0.15, cz));
      spawnSpots.push(new THREE.Vector3(cx - 1.2, fy + 0.15, cz + 2.2));
    }

    // Parapeito no terraço
    const roofY = baseY + floors * floorH + 0.2;
    addBoxMesh(cx, roofY, cz - depth / 2 + 0.25, width, 1.05, 0.35, mat, 'concrete', { vaultable: true });
    addBoxMesh(cx, roofY, cz + depth / 2 - 0.25, width, 1.05, 0.35, mat, 'concrete', { vaultable: true });
    spawnSpots.push(new THREE.Vector3(cx + 1.2, roofY + 0.15, cz));
  };

  /**
   * Prédio Comercial/Residencial Alto (3 a 6 Andares — Arranha-Céus Urbanos):
   * Pilares de canto, marquise de hall, cornijas por andar, painéis envidraçados, varandas externas,
   * escadaria alternada até o 6º andar e cobertura tática com heliponto e unidades de HVAC.
   */
  const buildTowerBuilding = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    floors: number,
    mat: THREE.Material,
    trimMat: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width, depth);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.34);
    const floorH = 3.7;
    const wallT = 0.42;
    const halfW = width / 2;
    const halfD = depth / 2;
    const isHighRise = floors >= 5;
    addFootprint(cx, cz, Math.max(width, depth) * 0.78);

    const fndBottom = fp.minY - 2.6;
    addBoxMesh(cx, fndBottom, cz, width + 0.6, baseY + 0.22 - fndBottom, depth + 0.6, floorMat, 'concrete', {
      castShadow: false,
    });

    // Pilares arquitetônicos de canto percorrendo toda a altura do prédio
    const totalH = floors * floorH;
    const colS = isHighRise ? 0.85 : 0.62;
    [
      [cx - halfW + 0.1, cz - halfD + 0.1],
      [cx + halfW - 0.1, cz - halfD + 0.1],
      [cx - halfW + 0.1, cz + halfD - 0.1],
      [cx + halfW - 0.1, cz + halfD - 0.1],
    ].forEach(([px, pz]) => {
      addDecorBox(px, baseY + 0.2, pz, colS, totalH + 1.1, colS, trimMat);
    });

    // Marquise moderna na entrada frontal (+Z) e traseira (-Z)
    addDecorBox(cx, baseY + 3.25, cz + halfD + 1.15, 5.4, 0.28, 2.3, trimMat);
    addDecorBox(cx - 2.4, baseY + 0.2, cz + halfD + 2.0, 0.22, 3.05, 0.22, metalMat);
    addDecorBox(cx + 2.4, baseY + 0.2, cz + halfD + 2.0, 0.22, 3.05, 0.22, metalMat);
    addDecorBox(cx, baseY + 3.25, cz - halfD - 1.05, 4.8, 0.26, 2.1, trimMat);

    for (let f = 0; f < floors; f++) {
      const fy = baseY + f * floorH + 0.2;
      if (f === 0) {
        const segW = (width - 3.8) / 2;
        addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx - halfW + segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, mat, 'concrete');
        addBoxMesh(cx - halfW + wallT / 2, fy, cz, wallT, floorH, depth - wallT * 2, mat, 'concrete');
        addBoxMesh(cx + halfW - wallT / 2, fy, cz, wallT, floorH, depth - wallT * 2, mat, 'concrete');
        // Faixa envidraçada decorativa lateral do lobby
        addDecorBox(cx - halfW - 0.06, fy + 1.0, cz, 0.14, 1.9, depth * 0.62, towerGlassMat);
        addDecorBox(cx + halfW + 0.06, fy + 1.0, cz, 0.14, 1.9, depth * 0.62, towerGlassMat);
      } else {
        // Andares superiores: parapeito jogável + montantes de janela + faixa superior envidraçada/cornija
        addBoxMesh(cx, fy, cz + halfD - wallT / 2, width, 1.08, wallT, mat, 'concrete', { vaultable: true });
        addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, 1.08, wallT, mat, 'concrete', { vaultable: true });
        addBoxMesh(cx - halfW + wallT / 2, fy, cz, wallT, 1.08, depth - wallT * 2, mat, 'concrete', { vaultable: true });
        addBoxMesh(cx + halfW - wallT / 2, fy, cz, wallT, 1.08, depth - wallT * 2, mat, 'concrete', { vaultable: true });

        // Cornija / faixa horizontal saliente separando os andares (dá leitura arquitetônica real de longe)
        addDecorBox(cx, fy - 0.16, cz + halfD + 0.12, width + 0.55, 0.28, 0.34, trimLightMat);
        addDecorBox(cx, fy - 0.16, cz - halfD - 0.12, width + 0.55, 0.28, 0.34, trimLightMat);
        addDecorBox(cx - halfW - 0.12, fy - 0.16, cz, 0.34, 0.28, depth + 0.55, trimLightMat);
        addDecorBox(cx + halfW + 0.12, fy - 0.16, cz, 0.34, 0.28, depth + 0.55, trimLightMat);

        // Verga superior + painéis laterais envidraçados com montantes (janelas centrais livres para atirar!)
        addBoxMesh(cx, fy + floorH - 0.62, cz + halfD - wallT / 2, width, 0.62, wallT, trimMat, 'concrete', {
          castShadow: false,
        });
        addBoxMesh(cx, fy + floorH - 0.62, cz - halfD + wallT / 2, width, 0.62, wallT, trimMat, 'concrete', {
          castShadow: false,
        });
        addBoxMesh(cx - halfW + wallT / 2, fy + floorH - 0.62, cz, wallT, 0.62, depth - wallT * 2, trimMat, 'concrete', {
          castShadow: false,
        });
        addBoxMesh(cx + halfW - wallT / 2, fy + floorH - 0.62, cz, wallT, 0.62, depth - wallT * 2, trimMat, 'concrete', {
          castShadow: false,
        });

        // Painéis laterais envidraçados (visual de fachada moderna sem fechar a janela central)
        const sideGlassW = Math.max(2.0, width * 0.24);
        addDecorBox(cx - halfW + sideGlassW * 0.5 + 0.45, fy + 1.08, cz + halfD + 0.04, sideGlassW, floorH - 1.7, 0.14, towerGlassMat);
        addDecorBox(cx + halfW - sideGlassW * 0.5 - 0.45, fy + 1.08, cz + halfD + 0.04, sideGlassW, floorH - 1.7, 0.14, towerGlassMat);
        addDecorBox(cx - halfW + sideGlassW * 0.5 + 0.45, fy + 1.08, cz - halfD - 0.04, sideGlassW, floorH - 1.7, 0.14, towerGlassMat);
        addDecorBox(cx + halfW - sideGlassW * 0.5 - 0.45, fy + 1.08, cz - halfD - 0.04, sideGlassW, floorH - 1.7, 0.14, towerGlassMat);

        // Sacadas externas em andares pares nos prédios altos (estilo moderno)
        if (isHighRise && f % 2 === 0) {
          addDecorBox(cx, fy - 0.14, cz + halfD + 0.72, width * 0.46, 0.22, 1.35, trimLightMat);
          addDecorBox(cx, fy + 0.08, cz + halfD + 1.32, width * 0.46, 0.92, 0.14, towerGlassMat);
          addDecorBox(cx, fy - 0.14, cz - halfD - 0.72, width * 0.46, 0.22, 1.35, trimLightMat);
          addDecorBox(cx, fy + 0.08, cz - halfD - 1.32, width * 0.46, 0.92, 0.14, towerGlassMat);
        }
      }

      const nextY = fy + floorH;
      const stairW = 2.6;
      const slabW = width - stairW - 1.0;
      const stairLeft = f % 2 === 0;
      const mainSlabCX = cx + (stairLeft ? (width - slabW) / 2 - wallT : -(width - slabW) / 2 + wallT);
      addBoxMesh(
        mainSlabCX,
        nextY - 0.25,
        cz,
        slabW,
        0.25,
        depth - wallT * 2,
        floorMat,
        'concrete',
        { castShadow: f === floors - 1 }
      );

      const rampLen = depth * 0.58;
      const rampGeo = getBoxGeo(stairW, 0.22, Math.hypot(rampLen, floorH));
      const rx = stairLeft ? cx - halfW + wallT + stairW / 2 + 0.15 : cx + halfW - wallT - stairW / 2 - 0.15;
      pushMergedGeo(
        rampGeo,
        woodMat,
        rx,
        fy + floorH / 2,
        cz,
        false,
        stairLeft ? -Math.atan2(floorH, rampLen) : Math.atan2(floorH, rampLen)
      );

      // Fecha completamente os patamares do topo e do fundo da escada alternada (zero buracos!)
      const tStripMinX = stairLeft ? cx - halfW + wallT : mainSlabCX + slabW / 2 - 0.14;
      const tStripMaxX = stairLeft ? mainSlabCX - slabW / 2 + 0.14 : cx + halfW - wallT;
      const tStripW = Math.max(stairW + 0.2, tStripMaxX - tStripMinX);
      const tStripCX = (tStripMinX + tStripMaxX) * 0.5;
      const posZStart = cz + rampLen / 2 - (stairLeft ? 0.14 : -0.06);
      const posZEnd = cz + halfD - wallT;
      if (posZEnd > posZStart + 0.08) {
        addBoxMesh(
          tStripCX,
          nextY - 0.25,
          (posZStart + posZEnd) * 0.5,
          tStripW,
          0.25,
          posZEnd - posZStart,
          floorMat,
          'concrete',
          { castShadow: f === floors - 1 }
        );
      }
      const negZStart = cz - halfD + wallT;
      const negZEnd = cz - rampLen / 2 + (stairLeft ? 0.06 : 0.14);
      if (negZEnd > negZStart + 0.08) {
        addBoxMesh(
          tStripCX,
          nextY - 0.25,
          (negZStart + negZEnd) * 0.5,
          tStripW,
          0.25,
          negZEnd - negZStart,
          floorMat,
          'concrete',
          { castShadow: f === floors - 1 }
        );
      }

      world.addCollider({
        minX: rx - stairW / 2,
        maxX: rx + stairW / 2,
        minY: fy,
        maxY: fy + floorH,
        minZ: cz - rampLen / 2,
        maxZ: cz + rampLen / 2,
        surface: 'wood',
        isRamp: true,
        rampDir: stairLeft ? 'z+' : 'z-',
        blocksBullets: true,
      });

      // Spawn loot em andares estratégicos (térreo, meio, topo) para não inflar excessivamente
      if (f === 0 || f === Math.floor(floors / 2) || f === floors - 1) {
        spawnSpots.push(new THREE.Vector3(cx + (stairLeft ? 1.8 : -1.8), fy + 0.15, cz));
      }
    }

    // Terraço completo com parapeito, casamata técnica, condensadores de HVAC e marcação de heliponto em prédios 5-6 andares
    const roofY = baseY + floors * floorH + 0.2;
    addBoxMesh(cx, roofY, cz - halfD + 0.25, width, 1.15, 0.36, trimMat, 'concrete', { vaultable: true });
    addBoxMesh(cx, roofY, cz + halfD - 0.25, width, 1.15, 0.36, trimMat, 'concrete', { vaultable: true });
    addBoxMesh(cx - halfW + 0.25, roofY, cz, 0.36, 1.15, depth - 0.72, trimMat, 'concrete', { vaultable: true });
    addBoxMesh(cx + halfW - 0.25, roofY, cz, 0.36, 1.15, depth - 0.72, trimMat, 'concrete', { vaultable: true });
    // Casamata de cobertura + HVAC
    addBoxMesh(cx + halfW * 0.35, roofY, cz - halfD * 0.28, 3.4, 2.35, 3.4, trimMat, 'metal', { castShadow: false });
    addDecorBox(cx - halfW * 0.35, roofY, cz - halfD * 0.32, 2.1, 1.1, 1.4, metalMat);
    addDecorBox(cx - halfW * 0.35, roofY, cz - halfD * 0.12, 1.6, 0.9, 1.2, metalMat);
    if (isHighRise) {
      // Marcação tática "H" de heliponto no topo dos prédios de 6 andares
      addDecorBox(cx - 1.5, roofY + 0.02, cz + 1.6, 0.48, 0.06, 4.2, containerYellow);
      addDecorBox(cx + 1.5, roofY + 0.02, cz + 1.6, 0.48, 0.06, 4.2, containerYellow);
      addDecorBox(cx, roofY + 0.02, cz + 1.6, 3.0, 0.06, 0.48, containerYellow);
      // Antena de comunicações no teto
      addDecorBox(cx + halfW * 0.35, roofY + 2.35, cz - halfD * 0.28, 0.22, 4.6, 0.22, metalMat);
    }
    spawnSpots.push(new THREE.Vector3(cx - 1.5, roofY + 0.15, cz + 1.5));
  };

  /**
   * Casa Residencial Clássica Enterável com telhado duas águas, varanda frontal, paredes corrigidas e fundação profunda.
   */
  const buildHouse = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    floors: 1 | 2,
    wallMaterial: THREE.Material,
    roofMaterial: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width + 0.5, depth + 0.5, 2.4);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.32);
    const floorH = 3.5;
    const wallT = 0.36;
    const doorW = 2.6;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, Math.max(width, depth) * 0.8 + 2.5);

    // Fundação sólida do ponto mais baixo até baseY + 0.2 (elimina qualquer vão ou flutuação em morros)
    const fndBottom = fp.minY - 2.6;
    const fndH = baseY + 0.22 - fndBottom;
    addBoxMesh(cx, fndBottom, cz, width + 0.4, fndH, depth + 0.4, floorMat, 'concrete', { castShadow: false });
    addBoxMesh(cx, fndBottom, cz + halfD + 1.15, width * 0.65, fndH, 2.3, woodMat, 'wood', { castShadow: false });
    // Degrau de acesso caso a frente esteja mais baixa que a laje
    if (baseY - fp.minY > 0.35) {
      addBoxMesh(cx, fp.minY - 0.3, cz + halfD + 2.6, 2.8, baseY - fp.minY + 0.35, 1.0, floorMat, 'concrete', {
        castShadow: false,
        vaultable: true,
      });
    }

    // Pilares e cobertura da varanda
    addBoxMesh(cx - width * 0.28, baseY + 0.2, cz + halfD + 2.05, 0.26, floorH - 0.4, 0.26, woodMat, 'wood', {
      castShadow: false,
    });
    addBoxMesh(cx + width * 0.28, baseY + 0.2, cz + halfD + 2.05, 0.26, floorH - 0.4, 0.26, woodMat, 'wood', {
      castShadow: false,
    });
    addBoxMesh(cx, baseY + floorH - 0.25, cz + halfD + 1.15, width * 0.68, 0.24, 2.4, roofMaterial, 'wood');

    for (let f = 0; f < floors; f++) {
      const fy = baseY + f * floorH + 0.2;
      const segW = Math.max(1.4, (width - doorW) / 2);

      // Frente (Sul) e Fundos (Norte)
      if (f === 0) {
        addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx, fy + 2.55, cz + halfD - wallT / 2, doorW, floorH - 2.55, wallT, wallMaterial, 'concrete');

        addBoxMesh(cx - halfW + segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx, fy + 2.55, cz - halfD + wallT / 2, doorW, floorH - 2.55, wallT, wallMaterial, 'concrete');
      } else {
        addBoxMesh(cx, fy, cz + halfD - wallT / 2, width, 1.08, wallT, wallMaterial, 'concrete', { vaultable: true });
        addBoxMesh(cx, fy + 2.65, cz + halfD - wallT / 2, width, floorH - 2.65, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, 1.08, wallT, wallMaterial, 'concrete', { vaultable: true });
        addBoxMesh(cx, fy + 2.65, cz - halfD + wallT / 2, width, floorH - 2.65, wallT, wallMaterial, 'concrete');
      }

      // Paredes Leste e Oeste corretamente posicionadas em cx ± halfW (corrigido bug que deixava paredes flutuando em x ≈ 0)
      const sideSegD = Math.max(1.2, (depth - 2.4) / 2);
      [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
        addBoxMesh(wx, fy, cz - halfD + sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'concrete');
        addBoxMesh(wx, fy, cz + halfD - sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'concrete');
        addBoxMesh(wx, fy, cz, wallT, 1.08, 2.4, wallMaterial, 'concrete', { vaultable: true });
        addBoxMesh(wx, fy + 2.65, cz, wallT, floorH - 2.65, 2.4, wallMaterial, 'concrete');
      });

      // Divisória interna criando cômodos
      addBoxMesh(cx + 0.6, fy, cz - halfD * 0.25, width * 0.42, floorH, 0.26, wallMaterial, 'wood', {
        castShadow: false,
      });

      const nextY = fy + floorH;
      if (floors === 2 && f === 0) {
        const stairW = 2.2;
        // Laje sem cobrir a escada (antes raspava a cabeça de quem subia).
        const slabW = width - stairW - 0.9;
        const mainSlabCX = cx + (width - slabW) / 2 - wallT;
        addBoxMesh(
          mainSlabCX,
          nextY - 0.22,
          cz,
          slabW,
          0.22,
          depth - wallT * 2,
          woodMat,
          'wood',
          { castShadow: false }
        );
        const rampLen = depth * 0.55;
        const rampGeo = getBoxGeo(stairW, 0.2, Math.hypot(rampLen, floorH));
        const rx = cx - halfW + wallT + stairW / 2 + 0.12;
        pushMergedGeo(rampGeo, woodMat, rx, fy + floorH / 2, cz, false, -Math.atan2(floorH, rampLen));

        // Patamares sólidos fechando o buraco no topo e atrás da escada da casa
        const hStripMinX = cx - halfW + wallT;
        const hStripMaxX = mainSlabCX - slabW / 2 + 0.14;
        const hStripW = Math.max(stairW + 0.2, hStripMaxX - hStripMinX);
        const hStripCX = (hStripMinX + hStripMaxX) * 0.5;
        const hTopStart = cz + rampLen / 2 - 0.14;
        const hTopEnd = cz + halfD - wallT;
        if (hTopEnd > hTopStart + 0.08) {
          addBoxMesh(hStripCX, nextY - 0.22, (hTopStart + hTopEnd) * 0.5, hStripW, 0.22, hTopEnd - hTopStart, woodMat, 'wood', {
            castShadow: false,
          });
        }
        const hBackStart = cz - halfD + wallT;
        const hBackEnd = cz - rampLen / 2 + 0.06;
        if (hBackEnd > hBackStart + 0.08) {
          addBoxMesh(hStripCX, nextY - 0.22, (hBackStart + hBackEnd) * 0.5, hStripW, 0.22, hBackEnd - hBackStart, woodMat, 'wood', {
            castShadow: false,
          });
        }

        world.addCollider({
          minX: rx - stairW / 2,
          maxX: rx + stairW / 2,
          minY: fy,
          maxY: fy + floorH,
          minZ: cz - rampLen / 2,
          maxZ: cz + rampLen / 2,
          surface: 'wood',
          isRamp: true,
          rampDir: 'z+',
          blocksBullets: true,
        });
      } else {
        addBoxMesh(cx, nextY - 0.2, cz, width, 0.24, depth, woodMat, 'wood', { castShadow: false });
      }

      spawnSpots.push(new THREE.Vector3(cx + 1.4, fy + 0.15, cz + 1.2));
      spawnSpots.push(new THREE.Vector3(cx - 1.4, fy + 0.15, cz - 1.5));
    }

    // Telhado inclinado de duas águas com empenas triangulares/frontões, beiral, chaminé, molduras e colisão completa
    const roofBaseY = baseY + floors * floorH + 0.2;
    const slopeAngle = 0.42;
    const slopeHalfW = (width * 0.5 + 0.68) / Math.cos(slopeAngle);
    const roofRise = Math.tan(slopeAngle) * (width * 0.25 + 0.3);
    const ridgeTopY = roofBaseY + roofRise * 1.88 + 0.14;
    const panelGeo = getBoxGeo(slopeHalfW, 0.24, depth + 1.3);
    pushMergedGeo(panelGeo, roofMaterial, cx - width * 0.25 - 0.15, roofBaseY + roofRise, cz, true, 0, slopeAngle);
    pushMergedGeo(panelGeo, roofMaterial, cx + width * 0.25 + 0.15, roofBaseY + roofRise, cz, true, 0, -slopeAngle);
    addPitchedRoofColliders(cx, cz, width, depth, roofBaseY + 0.06, ridgeTopY, 0.68, 0.65, 'wood');
    addBoxMesh(cx, roofBaseY + roofRise * 1.68, cz, 0.52, 0.36, depth + 1.35, roofMaterial, 'wood', { castShadow: false });

    // Detalhes arquitetônicos (rodapé de pedra, molduras de porta/janela, guarda-corpo na varanda e chaminé)
    addDecorBox(cx, baseY + 0.15, cz + halfD + 0.04, width + 0.22, 0.42, 0.12, floorMat);
    addDecorBox(cx, baseY + 2.75, cz + halfD + 0.08, doorW + 0.4, 0.22, 0.16, trimLightMat);
    addDecorBox(cx - halfW - 0.08, baseY + 1.24, cz, 0.16, 0.16, 2.7, trimLightMat);
    addDecorBox(cx + halfW + 0.08, baseY + 1.24, cz, 0.16, 0.16, 2.7, trimLightMat);
    // Guarda-corpo lateral da varanda frontal
    addDecorBox(cx - width * 0.28, baseY + 0.95, cz + halfD + 1.05, 0.14, 0.12, 2.0, trimLightMat);
    addDecorBox(cx + width * 0.28, baseY + 0.95, cz + halfD + 1.05, 0.14, 0.12, 2.0, trimLightMat);
    // Chaminé sólida no telhado
    addBoxMesh(cx + halfW * 0.42, roofBaseY + roofRise * 0.85, cz - halfD * 0.35, 0.95, 2.2, 0.95, houseBrickMat, 'concrete', { castShadow: false });
  };

  /**
   * Villa Mediterrânea / Residencial de 2 Andares:
   * Varanda superior envolvente com guarda-corpo, pórtico de entrada com colunas,
   * telhado cerâmico amplo, cornijas e molduras de janela.
   */
  const buildVillaHouse = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    wallMaterial: THREE.Material,
    roofMaterial: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width + 1.2, depth + 1.2, 2.6);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.32);
    const floorH = 3.55;
    const wallT = 0.38;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, Math.max(width, depth) * 0.85 + 2.6);

    const fndBottom = fp.minY - 2.6;
    const fndH = baseY + 0.22 - fndBottom;
    addBoxMesh(cx, fndBottom, cz, width + 0.6, fndH, depth + 0.6, floorMat, 'concrete', { castShadow: false });
    // Pórtico frontal com degraus
    addBoxMesh(cx, fndBottom, cz + halfD + 1.35, width * 0.78, fndH, 2.7, floorMat, 'concrete', { castShadow: false });
    [cx - width * 0.32, cx - 1.7, cx + 1.7, cx + width * 0.32].forEach((px) => {
      addDecorBox(px, baseY + 0.2, cz + halfD + 2.45, 0.34, floorH - 0.2, 0.34, trimLightMat);
    });

    for (let f = 0; f < 2; f++) {
      const fy = baseY + f * floorH + 0.2;
      const doorW = 2.8;
      const segW = Math.max(1.4, (width - doorW) / 2);

      if (f === 0) {
        addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx, fy + 2.6, cz + halfD - wallT / 2, doorW, floorH - 2.6, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx - halfW + segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx, fy + 2.6, cz - halfD + wallT / 2, doorW, floorH - 2.6, wallT, wallMaterial, 'concrete');
      } else {
        // 2º andar com sacada frontal jogável e amplas janelas
        addBoxMesh(cx, fy - 0.2, cz + halfD + 1.35, width * 0.84, 0.26, 2.75, floorMat, 'concrete', { castShadow: false });
        addBoxMesh(cx, fy, cz + halfD + 2.55, width * 0.84, 0.98, 0.24, trimLightMat, 'concrete', { vaultable: true, castShadow: false });
        addBoxMesh(cx - width * 0.41, fy, cz + halfD + 1.35, 0.24, 0.98, 2.5, trimLightMat, 'concrete', { vaultable: true, castShadow: false });
        addBoxMesh(cx + width * 0.41, fy, cz + halfD + 1.35, 0.24, 0.98, 2.5, trimLightMat, 'concrete', { vaultable: true, castShadow: false });

        addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx, fy + 2.65, cz + halfD - wallT / 2, doorW, floorH - 2.65, wallT, wallMaterial, 'concrete');
        addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, 1.05, wallT, wallMaterial, 'concrete', { vaultable: true });
        addBoxMesh(cx, fy + 2.7, cz - halfD + wallT / 2, width, floorH - 2.7, wallT, wallMaterial, 'concrete');
      }

      const sideSegD = Math.max(1.2, (depth - 2.8) / 2);
      [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
        addBoxMesh(wx, fy, cz - halfD + sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'concrete');
        addBoxMesh(wx, fy, cz + halfD - sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'concrete');
        addBoxMesh(wx, fy, cz, wallT, 1.05, 2.8, wallMaterial, 'concrete', { vaultable: true });
        addBoxMesh(wx, fy + 2.65, cz, wallT, floorH - 2.65, 2.8, wallMaterial, 'concrete');
      });

      // Friso horizontal entre os dois andares
      addDecorBox(cx, fy + floorH - 0.14, cz + halfD + 0.08, width + 0.4, 0.26, 0.22, trimLightMat);
      addDecorBox(cx, fy + floorH - 0.14, cz - halfD - 0.08, width + 0.4, 0.26, 0.22, trimLightMat);

      const nextY = fy + floorH;
      if (f === 0) {
        const stairW = 2.2;
        const slabW = width - stairW - 0.9;
        const vSlabCX = cx + (width - slabW) / 2 - wallT;
        addBoxMesh(vSlabCX, nextY - 0.22, cz, slabW, 0.22, depth - wallT * 2, floorMat, 'concrete', {
          castShadow: false,
        });
        const rampLen = depth * 0.56;
        const rampGeo = getBoxGeo(stairW, 0.2, Math.hypot(rampLen, floorH));
        const rx = cx - halfW + wallT + stairW / 2 + 0.12;
        pushMergedGeo(rampGeo, woodMat, rx, fy + floorH / 2, cz, false, -Math.atan2(floorH, rampLen));

        // Patamares sólidos no topo e fundo da escada da Villa (elimina buraco no 2º andar)
        const vStripMinX = cx - halfW + wallT;
        const vStripMaxX = vSlabCX - slabW / 2 + 0.14;
        const vStripW = Math.max(stairW + 0.2, vStripMaxX - vStripMinX);
        const vStripCX = (vStripMinX + vStripMaxX) * 0.5;
        const vTopStart = cz + rampLen / 2 - 0.14;
        const vTopEnd = cz + halfD - wallT;
        if (vTopEnd > vTopStart + 0.08) {
          addBoxMesh(vStripCX, nextY - 0.22, (vTopStart + vTopEnd) * 0.5, vStripW, 0.22, vTopEnd - vTopStart, floorMat, 'concrete', {
            castShadow: false,
          });
        }
        const vBackStart = cz - halfD + wallT;
        const vBackEnd = cz - rampLen / 2 + 0.06;
        if (vBackEnd > vBackStart + 0.08) {
          addBoxMesh(vStripCX, nextY - 0.22, (vBackStart + vBackEnd) * 0.5, vStripW, 0.22, vBackEnd - vBackStart, floorMat, 'concrete', {
            castShadow: false,
          });
        }

        world.addCollider({
          minX: rx - stairW / 2,
          maxX: rx + stairW / 2,
          minY: fy,
          maxY: fy + floorH,
          minZ: cz - rampLen / 2,
          maxZ: cz + rampLen / 2,
          surface: 'wood',
          isRamp: true,
          rampDir: 'z+',
          blocksBullets: true,
        });
      } else {
        addBoxMesh(cx, nextY - 0.22, cz, width + 0.4, 0.24, depth + 0.4, floorMat, 'concrete', { castShadow: false });
      }
      spawnSpots.push(new THREE.Vector3(cx + 1.4, fy + 0.15, cz));
    }

    // Telhado cerâmico amplo com beiral pronunciado, chaminé e colisão inclinada completa
    const roofBaseY = baseY + 2 * floorH + 0.2;
    const slopeAngle = 0.36;
    const slopeHalfW = (width * 0.5 + 0.95) / Math.cos(slopeAngle);
    const roofRise = Math.tan(slopeAngle) * (width * 0.25 + 0.45);
    const ridgeTopY = roofBaseY + roofRise * 1.84 + 0.16;
    const panelGeo = getBoxGeo(slopeHalfW, 0.26, depth + 1.8);
    pushMergedGeo(panelGeo, roofMaterial, cx - width * 0.25 - 0.2, roofBaseY + roofRise, cz, true, 0, slopeAngle);
    pushMergedGeo(panelGeo, roofMaterial, cx + width * 0.25 + 0.2, roofBaseY + roofRise, cz, true, 0, -slopeAngle);
    addPitchedRoofColliders(cx, cz, width, depth, roofBaseY + 0.06, ridgeTopY, 0.95, 0.9, 'concrete');
    addBoxMesh(cx, roofBaseY + roofRise * 1.62, cz, 0.55, 0.36, depth + 1.85, roofMaterial, 'concrete', { castShadow: false });
    addBoxMesh(cx - halfW * 0.35, roofBaseY + roofRise * 0.9, cz - halfD * 0.3, 1.0, 2.3, 1.0, houseBrickMat, 'concrete', { castShadow: false });
  };

  /**
   * Sobrados Geminados Urbanos (2 unidades lado a lado com fachadas de cores distintas, toldos comerciais e terraço).
   */
  const buildTownhouseRow = (
    cx: number,
    cz: number,
    matLeft: THREE.Material,
    matRight: THREE.Material
  ) => {
    const totalW = 17.0;
    const depth = 11.0;
    const fp = sampleFootprint(cx, cz, totalW + 0.8, depth + 0.8, 1.6);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.32);
    const floorH = 3.5;
    const wallT = 0.36;
    const halfW = totalW / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, 12.5);

    const fndBottom = fp.minY - 2.6;
    addBoxMesh(cx, fndBottom, cz, totalW + 0.5, baseY + 0.22 - fndBottom, depth + 0.5, floorMat, 'concrete', {
      castShadow: false,
    });

    const unitW = totalW / 2;
    [
      { ux: cx - unitW / 2, uMat: matLeft, awningMat: containerRed },
      { ux: cx + unitW / 2, uMat: matRight, awningMat: containerBlue },
    ].forEach(({ ux, uMat, awningMat }, idx) => {
      const uhw = unitW / 2;
      const fy0 = baseY + 0.2;
      const fy1 = fy0 + floorH;
      const doorW = 2.4;
      const segW = (unitW - doorW) / 2;

      // Térreo
      addBoxMesh(ux - uhw + segW / 2, fy0, cz + halfD - wallT / 2, segW, floorH, wallT, uMat, 'concrete');
      addBoxMesh(ux + uhw - segW / 2, fy0, cz + halfD - wallT / 2, segW, floorH, wallT, uMat, 'concrete');
      addBoxMesh(ux, fy0 + 2.55, cz + halfD - wallT / 2, doorW, floorH - 2.55, wallT, uMat, 'concrete');
      addBoxMesh(ux - uhw + segW / 2, fy0, cz - halfD + wallT / 2, segW, floorH, wallT, uMat, 'concrete');
      addBoxMesh(ux + uhw - segW / 2, fy0, cz - halfD + wallT / 2, segW, floorH, wallT, uMat, 'concrete');
      addBoxMesh(ux, fy0 + 2.55, cz - halfD + wallT / 2, doorW, floorH - 2.55, wallT, uMat, 'concrete');

      // Toldo colorido sobre a entrada frontal
      addDecorBox(ux, fy0 + 2.75, cz + halfD + 0.72, doorW + 1.4, 0.22, 1.45, awningMat);

      // 2º Andar com parapeito + janela panorâmica
      addBoxMesh(ux, fy1, cz + halfD - wallT / 2, unitW, 1.05, wallT, uMat, 'concrete', { vaultable: true });
      addBoxMesh(ux, fy1 + 2.65, cz + halfD - wallT / 2, unitW, floorH - 2.65, wallT, uMat, 'concrete');
      addBoxMesh(ux, fy1, cz - halfD + wallT / 2, unitW, 1.05, wallT, uMat, 'concrete', { vaultable: true });
      addBoxMesh(ux, fy1 + 2.65, cz - halfD + wallT / 2, unitW, floorH - 2.65, wallT, uMat, 'concrete');
      // Moldura branca de janela e platibanda
      addDecorBox(ux, fy1 + 1.05, cz + halfD + 0.06, unitW - 0.5, 0.16, 0.16, trimLightMat);
      addDecorBox(ux, fy1 + floorH - 0.12, cz + halfD + 0.12, unitW + 0.1, 0.28, 0.26, trimLightMat);

      // Paredes externas laterais + divisória central com passagem
      if (idx === 0) {
        addBoxMesh(cx - halfW + wallT / 2, fy0, cz, wallT, floorH * 2, depth - wallT * 2, uMat, 'concrete');
      } else {
        addBoxMesh(cx + halfW - wallT / 2, fy0, cz, wallT, floorH * 2, depth - wallT * 2, uMat, 'concrete');
      }

      // Laje do 2º andar + escada interna + patamares sólidos sem buraco
      const stairW = 2.0;
      const slabW = unitW - stairW - 0.5;
      const uSlabCX = ux + (idx === 0 ? 0.9 : -0.9);
      addBoxMesh(uSlabCX, fy1 - 0.22, cz, slabW, 0.22, depth - wallT * 2, floorMat, 'concrete', {
        castShadow: false,
      });
      const rampLen = depth * 0.54;
      const rampGeo = getBoxGeo(stairW, 0.2, Math.hypot(rampLen, floorH));
      const rx = idx === 0 ? cx - halfW + wallT + stairW / 2 + 0.15 : cx + halfW - wallT - stairW / 2 - 0.15;
      pushMergedGeo(rampGeo, woodMat, rx, fy0 + floorH / 2, cz, false, -Math.atan2(floorH, rampLen));

      const thMinX = idx === 0 ? cx - halfW + wallT : uSlabCX + slabW / 2 - 0.14;
      const thMaxX = idx === 0 ? uSlabCX - slabW / 2 + 0.14 : cx + halfW - wallT;
      const thW = Math.max(stairW + 0.2, thMaxX - thMinX);
      const thCX = (thMinX + thMaxX) * 0.5;
      const thTopStart = cz + rampLen / 2 - 0.14;
      const thTopEnd = cz + halfD - wallT;
      if (thTopEnd > thTopStart + 0.08) {
        addBoxMesh(thCX, fy1 - 0.22, (thTopStart + thTopEnd) * 0.5, thW, 0.22, thTopEnd - thTopStart, floorMat, 'concrete', {
          castShadow: false,
        });
      }
      const thBackStart = cz - halfD + wallT;
      const thBackEnd = cz - rampLen / 2 + 0.06;
      if (thBackEnd > thBackStart + 0.08) {
        addBoxMesh(thCX, fy1 - 0.22, (thBackStart + thBackEnd) * 0.5, thW, 0.22, thBackEnd - thBackStart, floorMat, 'concrete', {
          castShadow: false,
        });
      }

      world.addCollider({
        minX: rx - stairW / 2,
        maxX: rx + stairW / 2,
        minY: fy0,
        maxY: fy1,
        minZ: cz - rampLen / 2,
        maxZ: cz + rampLen / 2,
        surface: 'wood',
        isRamp: true,
        rampDir: 'z+',
        blocksBullets: true,
      });

      const roofY = fy1 + floorH;
      addBoxMesh(ux, roofY - 0.24, cz, unitW, 0.26, depth, floorMat, 'concrete', { castShadow: false });
      addBoxMesh(ux, roofY, cz + halfD - 0.22, unitW, 0.95, 0.3, uMat, 'concrete', { vaultable: true, castShadow: false });
      addBoxMesh(ux, roofY, cz - halfD + 0.22, unitW, 0.95, 0.3, uMat, 'concrete', { vaultable: true, castShadow: false });
      spawnSpots.push(new THREE.Vector3(ux, fy0 + 0.15, cz));
    });
    // Parede divisória central com vão central aberto para cruzar entre os sobrados
    addBoxMesh(cx, baseY + 0.2, cz - halfD * 0.58, wallT, floorH * 2, depth * 0.36, wallMat, 'concrete', {
      castShadow: false,
    });
    addBoxMesh(cx, baseY + 0.2, cz + halfD * 0.58, wallT, floorH * 2, depth * 0.36, wallMat, 'concrete', {
      castShadow: false,
    });
  };

  /**
   * Casa Moderna em "L" com pátio murado frontal, deck de cobertura acessível e fachada de vidro/madeira.
   */
  const buildLShapeHouse = (
    cx: number,
    cz: number,
    wallMaterial: THREE.Material,
    accentMat: THREE.Material
  ) => {
    const mainW = 14.0;
    const mainD = 7.5;
    const wingW = 6.5;
    const wingD = 6.5;
    const fp = sampleFootprint(cx, cz, mainW + 1.0, mainD + wingD + 1.0, 1.0);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.32);
    const floorH = 3.55;
    const wallT = 0.36;
    const fy = baseY + 0.2;
    addFootprint(cx, cz, 11.5);

    const fndBottom = fp.minY - 2.6;
    const fndH = baseY + 0.22 - fndBottom;
    addBoxMesh(cx, fndBottom, cz - 2.6, mainW + 0.4, fndH, mainD + 0.4, floorMat, 'concrete', { castShadow: false });
    addBoxMesh(cx - 3.75, fndBottom, cz + 4.0, wingW + 0.4, fndH, wingD + 0.4, floorMat, 'concrete', { castShadow: false });

    // Corpo principal traseiro (alongado em X)
    const mz = cz - 2.6;
    addBoxMesh(cx, fy, mz - mainD / 2 + wallT / 2, mainW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx - mainW / 2 + wallT / 2, fy, mz, wallT, floorH, mainD, wallMaterial, 'concrete');
    addBoxMesh(cx + mainW / 2 - wallT / 2, fy, mz, wallT, floorH, mainD, wallMaterial, 'concrete');
    // Frente direita do corpo principal aberta para o pátio
    addBoxMesh(cx + 4.4, fy, mz + mainD / 2 - wallT / 2, 5.2, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx + 0.6, fy + 2.65, mz + mainD / 2 - wallT / 2, 2.8, floorH - 2.65, wallT, accentMat, 'concrete');

    // Ala frontal esquerda (forma o "L")
    const wx = cx - 3.75;
    const wz = cz + 4.0;
    addBoxMesh(wx - wingW / 2 + wallT / 2, fy, wz, wallT, floorH, wingD, wallMaterial, 'concrete');
    addBoxMesh(wx + wingW / 2 - wallT / 2, fy, wz, wallT, 1.05, wingD, accentMat, 'concrete', { vaultable: true });
    addBoxMesh(wx + wingW / 2 - wallT / 2, fy + 2.7, wz, wallT, floorH - 2.7, wingD, accentMat, 'concrete');
    addBoxMesh(wx, fy, wz + wingD / 2 - wallT / 2, wingW, 1.08, wallT, wallMaterial, 'concrete', { vaultable: true });
    addBoxMesh(wx, fy + 2.7, wz + wingD / 2 - wallT / 2, wingW, floorH - 2.7, wallT, accentMat, 'concrete');

    // Mureta baixa fechando o pátio externo (cobertura tática!)
    addBoxMesh(cx + 3.8, fy, wz + wingD / 2 - 0.25, 6.2, 1.15, 0.35, accentMat, 'concrete', { vaultable: true, castShadow: false });
    addBoxMesh(cx + mainW / 2 - 0.25, fy, wz, 0.35, 1.15, wingD, accentMat, 'concrete', { vaultable: true, castShadow: false });

    // Teto plano com beiral + parapeito de terraço + detalhe em madeira
    const roofY = fy + floorH;
    addBoxMesh(cx, roofY - 0.26, mz, mainW + 0.9, 0.28, mainD + 0.9, floorMat, 'concrete');
    addBoxMesh(wx, roofY - 0.26, wz, wingW + 0.9, 0.28, wingD + 0.9, floorMat, 'concrete');
    addDecorBox(cx, roofY - 0.32, mz + mainD / 2 + 0.45, mainW + 0.9, 0.34, 0.2, woodMat);
    addBoxMesh(cx, roofY, mz - mainD / 2 - 0.1, mainW + 0.4, 0.92, 0.28, accentMat, 'concrete', { vaultable: true, castShadow: false });
    addBoxMesh(wx, roofY, wz + wingD / 2 + 0.1, wingW + 0.4, 0.92, 0.28, accentMat, 'concrete', { vaultable: true, castShadow: false });

    // Rampa externa atrás para subir na laje em L + patamar nivelado sem buraco
    const rampW = 2.0;
    const rampLen = 5.4;
    const rx = cx + mainW / 2 + rampW * 0.5 + 0.25;
    const rampGeo = getBoxGeo(rampW, 0.2, Math.hypot(rampLen, floorH));
    pushMergedGeo(rampGeo, floorMat, rx, fy + floorH * 0.5, mz, false, -Math.atan2(floorH, rampLen));
    addBoxMesh(rx - 0.2, roofY - 0.26, mz + rampLen / 2 + 0.72, rampW + 0.65, 0.28, 1.72, floorMat, 'concrete', {
      castShadow: false,
    });
    world.addCollider({
      minX: rx - rampW / 2,
      maxX: rx + rampW / 2,
      minY: fy,
      maxY: roofY,
      minZ: mz - rampLen / 2,
      maxZ: mz + rampLen / 2,
      surface: 'concrete',
      isRamp: true,
      rampDir: 'z+',
      blocksBullets: true,
    });

    spawnSpots.push(new THREE.Vector3(cx + 2.0, fy + 0.15, mz));
    spawnSpots.push(new THREE.Vector3(wx, roofY + 0.15, wz));
  };

  /**
   * Casa Moderna Contemporânea: laje plana com terraço jogável, escada externa, garagem aberta lateral e beiral amplo.
   */
  const buildModernHouse = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    wallMaterial: THREE.Material,
    accentMat: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width + 4.4, depth + 1.0, 1.5);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.32);
    const floorH = 3.6;
    const wallT = 0.36;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, Math.max(width + 4.5, depth) * 0.78);

    // Fundação única cobrindo casa + garagem lateral
    const fndBottom = fp.minY - 2.6;
    const fndH = baseY + 0.22 - fndBottom;
    addBoxMesh(cx + 1.8, fndBottom, cz, width + 4.2, fndH, depth + 0.5, floorMat, 'concrete', { castShadow: false });

    const fy = baseY + 0.2;
    const doorW = 2.8;
    const segW = Math.max(1.3, (width - doorW) / 2);

    // Paredes principais (frente/fundo com portas largas)
    addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx, fy + 2.6, cz + halfD - wallT / 2, doorW, floorH - 2.6, wallT, accentMat, 'concrete');

    addBoxMesh(cx - halfW + segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx + halfW - segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx, fy + 2.6, cz - halfD + wallT / 2, doorW, floorH - 2.6, wallT, accentMat, 'concrete');

    // Janelão panorâmico lateral Oeste e Leste
    const sideSegD = Math.max(1.2, (depth - 3.2) / 2);
    [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
      addBoxMesh(wx, fy, cz - halfD + sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'concrete');
      addBoxMesh(wx, fy, cz + halfD - sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'concrete');
      addBoxMesh(wx, fy, cz, wallT, 1.0, 3.2, accentMat, 'concrete', { vaultable: true });
    });

    // Divisória interna
    addBoxMesh(cx - 0.5, fy, cz + 0.4, wallMaterial ? width * 0.44 : 4, floorH, 0.25, accentMat, 'concrete', {
      castShadow: false,
    });

    // Garagem aberta lateral (+X) com pilares e teto em balanço
    const garX = cx + halfW + 1.9;
    addBoxMesh(garX + 1.7, fy, cz + halfD - 0.35, 0.35, floorH, 0.35, accentMat, 'metal', { castShadow: false });
    addBoxMesh(garX + 1.7, fy, cz - halfD + 0.35, 0.35, floorH, 0.35, accentMat, 'metal', { castShadow: false });
    addBoxMesh(garX, fy + floorH - 0.26, cz, 4.0, 0.28, depth + 0.5, accentMat, 'concrete');

    // Laje de teto / Terraço moderno sobre a casa + muretas de cobertura (passagem aberta no topo da escada)
    const roofY = fy + floorH;
    addBoxMesh(cx, roofY - 0.28, cz, width + 0.8, 0.3, depth + 0.8, floorMat, 'concrete');
    addBoxMesh(cx, roofY, cz + halfD + 0.15, width + 0.4, 0.95, 0.3, accentMat, 'concrete', { vaultable: true });
    addBoxMesh(cx, roofY, cz - halfD - 0.15, width + 0.4, 0.95, 0.3, accentMat, 'concrete', { vaultable: true });
    addBoxMesh(cx - halfW - 0.15, roofY, cz - depth * 0.14, 0.3, 0.95, depth * 0.72, accentMat, 'concrete', { vaultable: true });

    // Rampa lateral Oeste externa para subir no terraço + patamar nivelado conectado à laje
    const rampW = 2.0;
    const rampLen = depth * 0.72;
    const rx = cx - halfW - rampW * 0.5 - 0.2;
    const rampGeo = getBoxGeo(rampW, 0.22, Math.hypot(rampLen, floorH));
    pushMergedGeo(rampGeo, floorMat, rx, fy + floorH * 0.5, cz, false, -Math.atan2(floorH, rampLen));
    const modTopStart = cz + rampLen / 2 - 0.14;
    const modTopEnd = cz + halfD + 0.4;
    if (modTopEnd > modTopStart + 0.08) {
      addBoxMesh(rx + 0.2, roofY - 0.28, (modTopStart + modTopEnd) * 0.5, rampW + 0.65, 0.3, modTopEnd - modTopStart, floorMat, 'concrete', {
        castShadow: false,
      });
    }
    world.addCollider({
      minX: rx - rampW / 2,
      maxX: rx + rampW / 2,
      minY: fy,
      maxY: roofY,
      minZ: cz - rampLen / 2,
      maxZ: cz + rampLen / 2,
      surface: 'concrete',
      isRamp: true,
      rampDir: 'z+',
      blocksBullets: true,
    });

    spawnSpots.push(new THREE.Vector3(cx, fy + 0.15, cz));
    spawnSpots.push(new THREE.Vector3(cx + 0.5, roofY + 0.15, cz));
  };

  /**
   * Chalé / Cabana Rústica com chaminé de pedra, deck frontal e telhado acentuado.
   */
  const buildCabinHouse = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    wallMaterial: THREE.Material,
    roofMaterial: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width + 0.5, depth + 0.5, 2.2);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.32);
    const floorH = 3.2;
    const wallT = 0.34;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, Math.max(width, depth) * 0.8 + 2.0);

    const fndBottom = fp.minY - 2.6;
    const fndH = baseY + 0.22 - fndBottom;
    addBoxMesh(cx, fndBottom, cz, width + 0.4, fndH, depth + 0.4, woodMat, 'wood', { castShadow: false });
    addBoxMesh(cx, fndBottom, cz + halfD + 1.0, width + 0.4, fndH, 2.0, woodMat, 'wood', { castShadow: false });

    const fy = baseY + 0.2;
    const doorW = 2.4;
    const segW = Math.max(1.2, (width - doorW) / 2);

    addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'wood');
    addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'wood');
    addBoxMesh(cx, fy + 2.4, cz + halfD - wallT / 2, doorW, floorH - 2.4, wallT, wallMaterial, 'wood');
    addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, floorH, wallT, wallMaterial, 'wood');

    const sideSegD = Math.max(1.1, (depth - 2.0) / 2);
    [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
      addBoxMesh(wx, fy, cz - halfD + sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'wood');
      addBoxMesh(wx, fy, cz + halfD - sideSegD / 2, wallT, floorH, sideSegD, wallMaterial, 'wood');
      addBoxMesh(wx, fy, cz, wallT, 1.05, 2.0, wallMaterial, 'wood', { vaultable: true });
      addBoxMesh(wx, fy + 2.4, cz, wallT, floorH - 2.4, 2.0, wallMaterial, 'wood');
    });

    // Chaminé externa lateral de pedra
    addBoxMesh(cx + halfW + 0.45, fndBottom, cz - 1.2, 1.1, fndH + floorH + 2.4, 1.3, wallMat, 'concrete');
    addBoxMesh(cx, fy + floorH - 0.2, cz, width, 0.22, depth, woodMat, 'wood', { castShadow: false });

    const roofBaseY = fy + floorH;
    const slopeAngle = 0.5;
    const slopeHalfW = (width * 0.5 + 0.75) / Math.cos(slopeAngle);
    const roofRise = Math.tan(slopeAngle) * (width * 0.25 + 0.35);
    const ridgeTopY = roofBaseY + roofRise * 1.9 + 0.14;
    const panelGeo = getBoxGeo(slopeHalfW, 0.24, depth + 1.8);
    pushMergedGeo(panelGeo, roofMaterial, cx - width * 0.25 - 0.15, roofBaseY + roofRise, cz, true, 0, slopeAngle);
    pushMergedGeo(panelGeo, roofMaterial, cx + width * 0.25 + 0.15, roofBaseY + roofRise, cz, true, 0, -slopeAngle);
    addPitchedRoofColliders(cx, cz, width, depth, roofBaseY + 0.05, ridgeTopY, 0.75, 0.9, 'wood');
    addBoxMesh(cx, roofBaseY + roofRise * 1.72, cz, 0.45, 0.32, depth + 1.82, roofMaterial, 'wood', { castShadow: false });

    spawnSpots.push(new THREE.Vector3(cx, fy + 0.15, cz));
  };

  /**
   * Galpão Comercial / Armazém com mezanino interno, vigas e cobertura ampla.
   */
  const buildWarehouseBuilding = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    mat: THREE.Material,
    accentMat: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width, depth);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.34);
    const floorH = 5.4;
    const wallT = 0.4;
    const doorW = 4.2;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, Math.max(width, depth) * 0.76);

    const fndBottom = fp.minY - 2.6;
    addBoxMesh(cx, fndBottom, cz, width + 0.5, baseY + 0.22 - fndBottom, depth + 0.5, floorMat, 'concrete', {
      castShadow: false,
    });

    const fy = baseY + 0.2;
    const segW = Math.max(1.5, (width - doorW) / 2);
    // Portões largos Norte e Sul
    addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, mat, 'metal');
    addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, mat, 'metal');
    addBoxMesh(cx, fy + 3.4, cz + halfD - wallT / 2, doorW, floorH - 3.4, wallT, accentMat, 'metal');

    addBoxMesh(cx - halfW + segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, mat, 'metal');
    addBoxMesh(cx + halfW - segW / 2, fy, cz - halfD + wallT / 2, segW, floorH, wallT, mat, 'metal');
    addBoxMesh(cx, fy + 3.4, cz - halfD + wallT / 2, doorW, floorH - 3.4, wallT, accentMat, 'metal');

    addBoxMesh(cx - halfW + wallT / 2, fy, cz, wallT, floorH, depth - wallT * 2, mat, 'metal');
    addBoxMesh(cx + halfW - wallT / 2, fy, cz, wallT, floorH, depth - wallT * 2, mat, 'metal');
    // Teto plano de galpão
    addBoxMesh(cx, fy + floorH - 0.3, cz, width + 0.6, 0.32, depth + 0.6, accentMat, 'metal');

    // Mezanino nos fundos + rampa lateral + patamar contínuo sem buraco no topo da rampa
    const mezH = 2.9;
    const mezD = depth * 0.36;
    addBoxMesh(cx + 1.0, fy + mezH - 0.2, cz - halfD + mezD * 0.5 + 0.4, width - 3.2, 0.22, mezD, woodMat, 'wood', {
      castShadow: false,
    });
    const rampLen = depth * 0.42;
    const rampGeo = getBoxGeo(2.0, 0.2, Math.hypot(rampLen, mezH));
    const rx = cx - halfW + wallT + 1.25;
    pushMergedGeo(rampGeo, woodMat, rx, fy + mezH * 0.5, cz + 0.6, false, Math.atan2(mezH, rampLen));
    const whTopMinZ = cz - halfD + wallT;
    const whTopMaxZ = cz + 0.6 - rampLen / 2 + 0.16;
    if (whTopMaxZ > whTopMinZ + 0.08) {
      const whMinX = cx - halfW + wallT;
      const whMaxX = cx + 1.0 - (width - 3.2) / 2 + 0.2;
      addBoxMesh(
        (whMinX + whMaxX) * 0.5,
        fy + mezH - 0.2,
        (whTopMinZ + whTopMaxZ) * 0.5,
        Math.max(2.3, whMaxX - whMinX),
        0.22,
        whTopMaxZ - whTopMinZ,
        woodMat,
        'wood',
        { castShadow: false }
      );
    }
    world.addCollider({
      minX: rx - 1.0,
      maxX: rx + 1.0,
      minY: fy,
      maxY: fy + mezH,
      minZ: cz + 0.6 - rampLen / 2,
      maxZ: cz + 0.6 + rampLen / 2,
      surface: 'wood',
      isRamp: true,
      rampDir: 'z-',
      blocksBullets: true,
    });

    // Caixotes internos
    addBoxMesh(cx + 2.4, fy, cz + 1.6, 2.0, 1.15, 2.0, woodMat, 'wood', { vaultable: true, castShadow: false });
    spawnSpots.push(new THREE.Vector3(cx, fy + 0.15, cz));
    spawnSpots.push(new THREE.Vector3(cx + 1.2, fy + mezH + 0.08, cz - halfD + mezD * 0.5));
  };

  /**
   * Loja de esquina de 2 andares: vitrine panorâmica no térreo, toldo listrado, sacada corrida,
   * cobertura plana com platibanda, letreiro iluminado e interior mobiliado.
   */
  const buildShopHouse = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    wallMaterial: THREE.Material,
    roofMaterial: THREE.Material,
    awningMaterial: THREE.Material,
    glassMaterial: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width + 3.0, depth + 1.4, 2.2);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.3);
    const floorH = 3.3;
    const wallT = 0.36;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, Math.max(width, depth) * 0.8 + 2.8);

    const fndBottom = fp.minY - 2.6;
    addBoxMesh(cx, fndBottom, cz, width + 0.5, baseY + 0.22 - fndBottom, depth + 0.5, floorMat, 'concrete', {
      castShadow: false,
    });
    addBoxMesh(cx, fp.minY - 0.25, cz + halfD + 1.25, width * 0.9, baseY - fp.minY + 0.3, 2.2, floorMat, 'concrete', {
      castShadow: false,
      vaultable: true,
    });

    const fy = baseY + 0.2;
    const doorW = 2.4;
    const sideWinW = Math.max(1.5, width * 0.26);

    // Térreo: pilares laterais + vitrines de vidro entre eles e porta central aberta
    addBoxMesh(cx - halfW + 0.85, fy, cz + halfD - wallT / 2, 1.7, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx + halfW - 0.85, fy, cz + halfD - wallT / 2, 1.7, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx, fy + 2.62, cz + halfD - wallT / 2, doorW, floorH - 2.62, wallT, wallMaterial, 'concrete');
    [-1, 1].forEach((s) => {
      const winX = cx + s * (doorW / 2 + sideWinW / 2 + 0.22);
      addDecorBox(winX, fy + 0.62, cz + halfD - wallT, sideWinW, floorH - 1.32, 0.06, glassMaterial);
      addDecorBox(winX, fy + 0.44, cz + halfD - wallT / 2 - 0.02, sideWinW + 0.2, 0.16, 0.14, trimLightMat);
    });
    addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, floorH, wallT, wallMaterial, 'concrete');
    [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
      addBoxMesh(wx, fy, cz, wallT, floorH, depth, wallMaterial, 'concrete');
    });

    // Toldo listrado inclinado sobre a fachada (duas cores alternadas)
    const awningY = fy + 2.48;
    for (let a = 0; a < 6; a++) {
      const segW = (width + 0.9) / 6;
      const ax = cx - (width + 0.9) / 2 + segW * (a + 0.5);
      pushMergedGeo(
        getBoxGeo(segW, 0.1, 1.5),
        a % 2 === 0 ? awningMaterial : trimLightMat,
        ax,
        awningY - 0.16,
        cz + halfD + 0.6,
        true,
        0.26,
        0
      );
    }

    // Sacada corrida do pavimento superior com guarda-corpo metálico
    const upperY = fy + floorH;
    addBoxMesh(cx, upperY - 0.24, cz + halfD + 0.55, width + 0.5, 0.24, 1.5, roofMaterial, 'wood', {
      castShadow: false,
    });
    addDecorBox(cx, upperY + 0.62, cz + halfD + 1.24, width + 0.4, 0.1, 0.12, metalMat);
    for (let p = -2; p <= 2; p++) {
      addDecorBox(cx + (p * width) / 4.6, upperY + 0.31, cz + halfD + 1.24, 0.08, 0.62, 0.08, metalMat);
    }

    // Pavimento superior: janelas rasgadas e parede cega
    const uy = upperY;
    addBoxMesh(cx - halfW + 1.15, uy, cz + halfD - wallT / 2, 2.1, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx + halfW - 1.15, uy, cz + halfD - wallT / 2, 2.1, floorH, wallT, wallMaterial, 'concrete');
    const upWinW = Math.max(1.6, width * 0.3);
    [-1, 1].forEach((s) => {
      addDecorBox(cx + s * width * 0.24, uy + 0.6, cz + halfD - wallT, upWinW, 1.5, 0.06, glassMaterial);
      addDecorBox(cx + s * width * 0.24, uy + 1.35, cz + halfD - wallT / 2 - 0.02, upWinW + 0.24, 0.14, 0.14, trimLightMat);
    });
    addBoxMesh(cx, uy + 2.55, cz + halfD - wallT / 2, width, floorH - 2.55, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx, uy, cz - halfD + wallT / 2, width, floorH, wallT, wallMaterial, 'concrete');
    [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
      addBoxMesh(wx, uy, cz, wallT, floorH, depth, wallMaterial, 'concrete');
    });
    // Divisória interna + balcão e prateleiras da loja
    addBoxMesh(cx - halfW * 0.3, fy, cz - halfD * 0.18, wallT, floorH, depth * 0.5, wallMaterial, 'wood', {
      castShadow: false,
    });
    addDecorBox(cx + 1.2, fy, cz + 1.1, 3.4, 1.0, 0.7, woodMat);
    addDecorBox(cx - 2.2, fy, cz - halfD + 1.0, 2.6, 1.9, 0.5, woodMat);

    // Cobertura plana com platibanda, letreiro e ar-condicionado
    const roofY = uy + floorH;
    addBoxMesh(cx, roofY - 0.28, cz, width + 0.6, 0.3, depth + 0.6, floorMat, 'concrete');
    addBoxMesh(cx, roofY, cz + halfD + 0.15, width + 0.4, 0.85, 0.28, wallMaterial, 'concrete', { vaultable: true });
    addBoxMesh(cx, roofY, cz - halfD - 0.15, width + 0.4, 0.85, 0.28, wallMaterial, 'concrete', { vaultable: true });
    addBoxMesh(cx - halfW - 0.15, roofY, cz, 0.28, 0.85, depth + 0.4, wallMaterial, 'concrete', { vaultable: true });
    addBoxMesh(cx + halfW + 0.15, roofY, cz, 0.28, 0.85, depth + 0.4, wallMaterial, 'concrete', { vaultable: true });
    addDecorBox(cx, roofY + 2.05, cz + halfD + 0.02, width * 0.66, 0.85, 0.18, awningMaterial);
    addDecorBox(cx + halfW * 0.45, roofY + 0.42, cz - halfD * 0.4, 1.6, 0.85, 1.1, metalMat);

    spawnSpots.push(new THREE.Vector3(cx, fy + 0.15, cz + 1.2));
    spawnSpots.push(new THREE.Vector3(cx + halfW * 0.3, uy + 0.15, cz + halfD * 0.4));
    spawnSpots.push(new THREE.Vector3(cx, roofY + 0.15, cz));
  };

  /**
   * Casa térrea com pátio murado: muro baixo com portão, pergolado de madeira,
   * horta elevada, caixa d'água sobre o telhado e alpendre frontal.
   */
  const buildCourtyardHouse = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    wallMaterial: THREE.Material,
    roofMaterial: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width + 2.6, depth + 9.0, 4.0);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.3);
    const floorH = 3.2;
    const wallT = 0.36;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz + 2.4, Math.max(width, depth) * 0.72 + 4.2);

    const fndBottom = fp.minY - 2.6;
    addBoxMesh(cx, fndBottom, cz, width + 0.5, baseY + 0.22 - fndBottom, depth + 0.5, floorMat, 'concrete', {
      castShadow: false,
    });
    addBoxMesh(cx, fp.minY - 0.24, cz + halfD + 2.6, width * 0.9, baseY - fp.minY + 0.3, 5.2, floorMat, 'sand', {
      castShadow: false,
    });

    const fy = baseY + 0.2;
    const doorW = 2.2;
    const segW = Math.max(1.2, (width - doorW) / 2);
    addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx, fy + 2.45, cz + halfD - wallT / 2, doorW, floorH - 2.45, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, floorH, wallT, wallMaterial, 'concrete');
    [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
      addBoxMesh(wx, fy, cz - halfD * 0.15, wallT, floorH, depth * 0.72, wallMaterial, 'concrete');
      addBoxMesh(wx, fy + 1.0, cz + halfD * 0.42, wallT, 0.9, depth * 0.16, wallMaterial, 'concrete', {
        vaultable: true,
      });
    });
    addBoxMesh(cx, fy + floorH - 0.22, cz, width, 0.24, depth, woodMat, 'wood', { castShadow: false });

    // Alpendre com pergolado de ripas
    const porchZ = cz + halfD + 1.6;
    addBoxMesh(cx, fp.minY - 0.2, porchZ, width * 0.92, 0.24, 3.0, floorMat, 'wood', {
      castShadow: false,
      vaultable: true,
    });
    [cx - halfW + 0.45, cx + halfW - 0.45].forEach((px) => {
      addBoxMesh(px, fy, porchZ + 1.2, 0.24, floorH - 0.5, 0.24, woodMat, 'wood', { castShadow: false });
    });
    addBoxMesh(cx, fy + floorH - 0.3, porchZ + 0.3, width * 0.96, 0.2, 3.1, roofMaterial, 'wood');
    for (let s = 0; s < 7; s++) {
      addDecorBox(cx - width * 0.42 + (s * width * 0.84) / 6, fy + floorH - 0.5, porchZ + 0.3, 0.12, 0.14, 3.0, woodMat);
    }

    // Telhado de duas águas
    const roofBaseY = fy + floorH;
    const slopeAngle = 0.42;
    const slopeHalfW = (width * 0.5 + 0.66) / Math.cos(slopeAngle);
    const roofRise = Math.tan(slopeAngle) * (width * 0.25 + 0.3);
    const ridgeTopY = roofBaseY + roofRise * 1.88 + 0.12;
    const panelGeo = getBoxGeo(slopeHalfW, 0.24, depth + 1.2);
    pushMergedGeo(panelGeo, roofMaterial, cx - width * 0.25 - 0.14, roofBaseY + roofRise, cz, true, 0, slopeAngle);
    pushMergedGeo(panelGeo, roofMaterial, cx + width * 0.25 + 0.14, roofBaseY + roofRise, cz, true, 0, -slopeAngle);
    addPitchedRoofColliders(cx, cz, width, depth, roofBaseY + 0.06, ridgeTopY, 0.66, 0.6, 'wood');

    // Caixa d'água elevada sobre o telhado
    const tankY = roofBaseY + roofRise * 1.9;
    [cx - 0.9, cx + 0.9].forEach((lx) => {
      [cz - halfD * 0.45, cz + halfD * 0.45].forEach((lz) => {
        addDecorBox(lx, tankY, lz, 0.12, 1.0, 0.12, metalMat);
      });
    });
    addDecorBox(cx, tankY + 1.0, cz, 1.9, 1.1, 1.6, metalMat);

    // Pátio murado à frente, com portão e horta elevada
    const yardFrontZ = cz + halfD + 5.6;
    addBoxMesh(cx - halfW, fp.minY - 0.15, yardFrontZ, width + 0.2, 1.35, 0.34, wallMaterial, 'concrete', {
      vaultable: true,
    });
    addBoxMesh(cx + halfW * 0.62, fp.minY - 0.15, yardFrontZ, width * 0.7, 1.35, 0.34, wallMaterial, 'concrete', {
      vaultable: true,
    });
    [cx - halfW - 0.15, cx + halfW + 0.15].forEach((wx) => {
      addBoxMesh(wx, fp.minY - 0.15, cz + halfD + 2.9, 0.32, 1.35, 5.4, wallMaterial, 'concrete', {
        vaultable: true,
      });
    });
    addDecorBox(cx - halfW + 0.55, fp.minY + 0.55, cz + halfD + 3.6, 2.2, 0.55, 1.0, woodMat);
    for (let g = 0; g < 4; g++) {
      addDecorBox(cx - halfW + 0.1 + (g * width * 0.8) / 3.4, fp.minY + 0.72, cz + halfD + 3.6, 0.34, 0.34, 0.9, houseSageMat);
    }

    spawnSpots.push(new THREE.Vector3(cx, fy + 0.15, cz));
    spawnSpots.push(new THREE.Vector3(cx + 1.4, fy + 0.15, cz - halfD * 0.4));
  };

  /**
   * Sobrado geminado: duas unidades com telhado único, escada externa lateral,
   * varanda no pavimento superior e detalhes de madeira nos frontões.
   */
  const buildTwinHouse = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    wallMaterial: THREE.Material,
    roofMaterial: THREE.Material,
    trimMaterial: THREE.Material
  ) => {
    const fp = sampleFootprint(cx, cz, width + 3.4, depth + 0.6, 1.4);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;

    const baseY = Math.max(fp.centerY, fp.maxY - 0.32);
    const floorH = 3.4;
    const wallT = 0.36;
    const halfW = width / 2;
    const halfD = depth / 2;
    addFootprint(cx, cz, Math.max(width + 3.2, depth) * 0.8);

    const fndBottom = fp.minY - 2.6;
    addBoxMesh(cx + 1.2, fndBottom, cz, width + 3.2, baseY + 0.22 - fndBottom, depth + 0.4, floorMat, 'concrete', {
      castShadow: false,
    });

    const fy = baseY + 0.2;
    const doorW = 2.0;
    const doorOffsets = [-width * 0.24, width * 0.24];
    const segW = Math.max(1.0, (width - doorW * 2) / 3.2);
    // Fachada do térreo: duas portas e três panos de parede
    addBoxMesh(cx - halfW + segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    addBoxMesh(cx + halfW - segW / 2, fy, cz + halfD - wallT / 2, segW, floorH, wallT, wallMaterial, 'concrete');
    doorOffsets.forEach((dx) => {
      addBoxMesh(cx + dx, fy + 2.4, cz + halfD - wallT / 2, doorW, floorH - 2.4, wallT, wallMaterial, 'concrete');
      addDecorBox(cx + dx, fy + 2.5, cz + halfD - 0.02, doorW + 0.3, 0.16, 0.14, trimMaterial);
    });
    addBoxMesh(cx, fy, cz - halfD + wallT / 2, width, floorH, wallT, wallMaterial, 'concrete');
    [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
      addBoxMesh(wx, fy, cz, wallT, floorH, depth, wallMaterial, 'concrete');
    });
    addBoxMesh(cx, fy + floorH - 0.24, cz, width, 0.24, depth, woodMat, 'wood', { castShadow: false });

    // Pavimento superior com varanda central e guarda-corpo
    const uy = fy + floorH;
    addBoxMesh(cx, uy + 2.5, cz + halfD - wallT / 2, width, floorH - 2.5, wallT, wallMaterial, 'concrete');
    [-1, 1].forEach((s) => {
      addBoxMesh(cx + s * width * 0.28, uy, cz + halfD - wallT / 2, width * 0.3, floorH, wallT, wallMaterial, 'concrete');
    });
    addBoxMesh(cx, uy, cz - halfD + wallT / 2, width, floorH, wallT, wallMaterial, 'concrete');
    [cx - halfW + wallT / 2, cx + halfW - wallT / 2].forEach((wx) => {
      addBoxMesh(wx, uy, cz, wallT, floorH, depth, wallMaterial, 'concrete');
    });
    addBoxMesh(cx, uy - 0.22, cz + halfD + 0.7, width * 0.96, 0.22, 1.4, woodMat, 'wood', { castShadow: false });
    addDecorBox(cx, uy + 0.62, cz + halfD + 1.36, width * 0.94, 0.1, 0.12, metalMat);
    for (let p = -2; p <= 2; p++) {
      addDecorBox(cx + (p * width) / 4.8, uy + 0.31, cz + halfD + 1.36, 0.08, 0.62, 0.08, metalMat);
    }

    // Escada externa lateral para a varanda
    const stairW = 1.5;
    const stairLen = 3.6;
    const sx = cx + halfW + 0.95;
    const stairGeo = getBoxGeo(stairW, 0.2, Math.hypot(stairLen, floorH));
    pushMergedGeo(stairGeo, woodMat, sx, fy + floorH * 0.5, cz + halfD - stairLen * 0.5, false, -Math.atan2(floorH, stairLen), 0);
    addBoxMesh(sx, fy, cz + halfD + 0.4, stairW + 0.2, 0.22, 1.0, woodMat, 'wood', { castShadow: false });
    world.addCollider({
      minX: sx - stairW / 2,
      maxX: sx + stairW / 2,
      minY: fy,
      maxY: uy,
      minZ: cz + halfD - stairLen,
      maxZ: cz + halfD,
      surface: 'wood',
      isRamp: true,
      rampDir: 'z+',
      blocksBullets: true,
    });

    // Telhado único de duas águas
    const roofBaseY = uy + floorH;
    const slopeAngle = 0.4;
    const slopeHalfW = (width * 0.5 + 0.7) / Math.cos(slopeAngle);
    const roofRise = Math.tan(slopeAngle) * (width * 0.25 + 0.3);
    const ridgeTopY = roofBaseY + roofRise * 1.88 + 0.12;
    const panelGeo = getBoxGeo(slopeHalfW, 0.24, depth + 1.4);
    pushMergedGeo(panelGeo, roofMaterial, cx - width * 0.25 - 0.15, roofBaseY + roofRise, cz, true, 0, slopeAngle);
    pushMergedGeo(panelGeo, roofMaterial, cx + width * 0.25 + 0.15, roofBaseY + roofRise, cz, true, 0, -slopeAngle);
    addPitchedRoofColliders(cx, cz, width, depth, roofBaseY + 0.06, ridgeTopY, 0.7, 0.68, 'wood');
    addDecorBox(cx, roofBaseY + roofRise * 1.7, cz + halfD + 0.05, width + 0.5, 0.28, 0.3, trimMaterial);

    spawnSpots.push(new THREE.Vector3(cx - width * 0.24, fy + 0.15, cz));
    spawnSpots.push(new THREE.Vector3(cx + width * 0.24, fy + 0.15, cz));
    spawnSpots.push(new THREE.Vector3(cx, uy + 0.15, cz));
  };

  // === 1. CIDADE CENTRAL (Alta Densidade Urbana: Torres 4-6 Andares, Sobrados, Casas & Galpões) ===
  const cityBuildings: [number, number, number, number, number][] = [
    // Miolo central ao redor da praça (respeitando avenidas |x| >= 22, |z| >= 22)
    [-38, -38, 18, 16, 6],
    [38, -38, 20, 16, 6],
    [-40, 38, 16, 18, 5],
    [40, 40, 18, 18, 6],
    [-70, -40, 16, 15, 5],
    [70, -40, 16, 15, 6],
    [-70, 42, 16, 15, 4],
    [70, 42, 16, 16, 5],
    [-40, -72, 16, 14, 5],
    [40, -72, 16, 14, 4],
    [-40, 74, 15, 15, 6],
    [40, 74, 16, 15, 5],
    [-74, -74, 15, 15, 4],
    [74, -74, 15, 15, 5],
    [-74, 76, 15, 15, 4],
    [74, 76, 15, 15, 5],
    // Quadrantes intermediários (fora do anel viário ±116)
    [-94, -36, 14, 14, 4],
    [94, 36, 14, 14, 5],
    [-94, 38, 14, 14, 3],
    [94, -38, 14, 14, 4],
    [-36, -94, 15, 13, 5],
    [36, 94, 15, 13, 4],
    [36, -94, 15, 13, 4],
    [-36, 94, 15, 13, 3],
    // Cinturão externo além do anel viário (±138..±170)
    [-142, 65, 15, 15, 4],
    [142, -68, 16, 15, 5],
    [-68, -142, 16, 14, 4],
    [72, 142, 15, 16, 5],
    [-142, -40, 15, 14, 3],
    [142, 40, 15, 15, 4],
    [-38, -144, 16, 14, 4],
    [38, 144, 16, 15, 4],
    [-144, -144, 16, 15, 6],
    [144, 144, 17, 15, 5],
    [-144, 144, 15, 15, 4],
    [144, -144, 16, 14, 5],
  ];
  cityBuildings.forEach(([bx, bz, w, d, fl], idx) => {
    if (fl >= 4 || idx % 5 === 0) {
      buildTowerBuilding(
        bx,
        bz,
        w,
        d,
        fl,
        idx % 3 === 0 ? wallMat : idx % 3 === 1 ? darkWallMat : houseBrickMat,
        idx % 2 === 0 ? metalMat : darkWallMat
      );
    } else if (idx % 6 === 3) {
      buildWarehouseBuilding(bx, bz, w, d, darkWallMat, metalMat);
    } else {
      buildEnterableBuilding(bx, bz, w, d, fl, idx % 2 === 0 ? wallMat : darkWallMat);
    }
  });
  const citySuburbs: [number, number, 1 | 2, boolean][] = [
    [-178, 92, 2, true],
    [176, -98, 2, false],
    [-96, 176, 2, true],
    [98, -176, 2, false],
    [-182, -74, 2, false],
    [182, 74, 2, true],
    [-178, -36, 2, true],
    [178, 36, 2, false],
    [-38, 180, 2, false],
    [38, -180, 2, true],
    [-184, 134, 2, true],
    [184, -134, 2, false],
    [-136, 184, 1, false],
    [136, -184, 2, true],
  ];
  citySuburbs.forEach(([hx, hz, fl, alt], idx) => {
    if (idx % 5 === 0) {
      buildVillaHouse(hx, hz, 13, 11, alt ? houseSandMat : housePlasterMat, roofTileMat);
    } else if (idx % 5 === 1) {
      buildTownhouseRow(hx, hz, houseSageMat, houseBrickMat);
    } else if (idx % 5 === 2) {
      buildLShapeHouse(hx, hz, alt ? housePlasterMat : houseBlueMat, darkWallMat);
    } else if (idx % 5 === 3) {
      buildWarehouseBuilding(hx, hz, 15, 13, alt ? wallMat : darkWallMat, metalMat);
    } else {
      const variant = alt ? idx % 3 : (idx + 1) % 3;
      if (variant === 0) {
        buildCourtyardHouse(hx, hz, 13, 11, alt ? housePlasterMat : houseBrickMat, alt ? roofTileMat : roofSlateMat);
      } else if (variant === 1) {
        buildTwinHouse(hx, hz, 14, 11, alt ? houseSandMat : housePlasterMat, alt ? roofSlateMat : roofTileMat, trimLightMat);
      } else {
        buildHouse(hx, hz, 12, 10, fl, alt ? housePlasterMat : houseBrickMat, alt ? roofTileMat : roofSlateMat);
      }
    }
  });

  // === 1B. METRÓPOLE NORTE (210, -460): Cidade Densa com Prédios 4-6 Andares, Sobrados, Casas e Galpões ===
  buildTowerBuilding(190, -465, 18, 16, 6, darkWallMat, metalMat);
  buildTowerBuilding(232, -460, 17, 16, 6, wallMat, darkWallMat);
  buildTowerBuilding(210, -415, 16, 15, 5, houseBrickMat, metalMat);
  buildTowerBuilding(168, -420, 15, 14, 5, wallMat, metalMat);
  buildTowerBuilding(150, -465, 15, 14, 4, darkWallMat, metalMat);
  buildTowerBuilding(254, -462, 16, 14, 5, houseBrickMat, darkWallMat);
  buildTownhouseRow(255, -420, houseBlueMat, houseSandMat);
  buildTownhouseRow(165, -508, houseBrickMat, housePlasterMat);
  buildTownhouseRow(214, -372, housePlasterMat, houseSageMat);
  buildVillaHouse(215, -514, 13, 11, houseSandMat, roofTileMat);
  buildVillaHouse(126, -420, 13, 11, housePlasterMat, roofSlateMat);
  buildLShapeHouse(265, -504, housePlasterMat, darkWallMat);
  buildModernHouse(132, -465, 12, 10, houseSageMat, darkWallMat);
  buildModernHouse(168, -374, 12, 10, houseBlueMat, darkWallMat);
  buildShopHouse(264, -378, 13, 11, houseBrickMat, roofTileMat, containerRed, towerGlassMat);
  buildHouse(126, -508, 12, 10, 2, houseSandMat, roofSlateMat);
  buildWarehouseBuilding(292, -462, 16, 14, metalMat, darkWallMat);
  buildWarehouseBuilding(294, -416, 15, 13, darkWallMat, containerBlue);

  // === 1C. BAIRRO HORIZONTE (-320, 310): Cidade Sudoeste Densa com Torres, Condomínios e Galpões ===
  buildTowerBuilding(-320, 305, 18, 17, 6, wallMat, darkWallMat);
  buildTowerBuilding(-276, 302, 16, 16, 6, darkWallMat, metalMat);
  buildTowerBuilding(-362, 296, 16, 15, 5, houseBrickMat, darkWallMat);
  buildTowerBuilding(-318, 258, 16, 14, 5, darkWallMat, metalMat);
  buildTowerBuilding(-276, 218, 15, 14, 4, wallMat, metalMat);
  buildTowerBuilding(-362, 218, 15, 14, 4, houseBrickMat, darkWallMat);
  buildVillaHouse(-272, 255, 13, 11, housePlasterMat, roofTileMat);
  buildVillaHouse(-368, 348, 13, 11, houseSandMat, roofSlateMat);
  buildVillaHouse(-320, 396, 13, 11, housePlasterMat, roofTileMat);
  buildTownhouseRow(-320, 355, houseSageMat, houseBlueMat);
  buildTownhouseRow(-234, 258, houseBrickMat, houseSandMat);
  buildLShapeHouse(-265, 354, housePlasterMat, darkWallMat);
  buildModernHouse(-375, 252, 12, 10, houseBlueMat, darkWallMat);
  buildModernHouse(-268, 396, 12, 10, houseSageMat, darkWallMat);
    buildCourtyardHouse(-232, 305, 13, 11, houseBrickMat, roofTileMat);
    buildTwinHouse(-404, 304, 14, 11, houseSageMat, roofSlateMat, trimLightMat);
    buildHouse(-406, 352, 12, 10, 2, housePlasterMat, roofTileMat);
  buildWarehouseBuilding(-408, 254, 16, 14, darkWallMat, metalMat);
  buildWarehouseBuilding(-230, 354, 15, 13, wallMat, metalMat);

  // === 1D. PORTO NOVO (780, 560): Cidade Costeira Densa com Torres, Sobrados e Armazéns Portuários ===
  buildTowerBuilding(775, 555, 18, 16, 6, darkWallMat, metalMat);
  buildTowerBuilding(818, 558, 17, 15, 6, wallMat, darkWallMat);
  buildTowerBuilding(778, 510, 16, 14, 5, houseBlueMat, metalMat);
  buildTowerBuilding(822, 472, 15, 14, 4, darkWallMat, metalMat);
  buildWarehouseBuilding(734, 552, 16, 14, metalMat, containerBlue);
  buildWarehouseBuilding(732, 464, 16, 14, darkWallMat, containerRed);
  buildWarehouseBuilding(862, 556, 16, 14, metalMat, containerYellow);
  buildTownhouseRow(822, 512, houseSandMat, houseBrickMat);
  buildTownhouseRow(778, 468, housePlasterMat, houseBlueMat);
  buildVillaHouse(738, 602, 13, 11, housePlasterMat, roofTileMat);
  buildLShapeHouse(785, 608, houseSageMat, darkWallMat);
  buildModernHouse(830, 604, 12, 10, houseBlueMat, darkWallMat);
    buildShopHouse(734, 506, 13, 11, houseBrickMat, roofSlateMat, containerYellow, towerGlassMat);
    buildCourtyardHouse(866, 510, 13, 11, houseSandMat, roofTileMat);
    buildTwinHouse(782, 648, 14, 11, housePlasterMat, roofSlateMat, trimLightMat);

  // === 1E. DISTRITO AURORA (760, -680): Cidade Nordeste Densa com Torres, Condomínios e Galpões ===
  buildTowerBuilding(758, -682, 18, 16, 6, wallMat, metalMat);
  buildTowerBuilding(800, -678, 16, 16, 6, darkWallMat, metalMat);
  buildTowerBuilding(756, -636, 15, 14, 5, houseBrickMat, darkWallMat);
  buildTowerBuilding(842, -678, 15, 14, 4, wallMat, darkWallMat);
  buildTownhouseRow(716, -682, housePlasterMat, houseSageMat);
  buildTownhouseRow(716, -728, houseSandMat, houseBrickMat);
  buildVillaHouse(802, -634, 13, 11, houseSandMat, roofTileMat);
  buildVillaHouse(758, -592, 13, 11, housePlasterMat, roofSlateMat);
  buildLShapeHouse(758, -730, houseBlueMat, darkWallMat);
  buildModernHouse(716, -636, 12, 10, housePlasterMat, darkWallMat);
  buildModernHouse(844, -634, 12, 10, houseSageMat, darkWallMat);
  buildShopHouse(804, -726, 13, 11, houseBrickMat, roofSlateMat, containerBlue, towerGlassMat);
  buildWarehouseBuilding(844, -726, 16, 14, darkWallMat, metalMat);
  buildWarehouseBuilding(676, -678, 15, 13, metalMat, darkWallMat);

  // === 2. BASE MILITAR (-580, -480): Hangares, Torre de Comando, Armazém & Quartéis ===
  const buildHangar = (hx: number, hz: number) => {
    const fp = sampleFootprint(hx, hz, 24, 30);
    if (fp.minY < WATER_LEVEL + 0.18 || fp.centerY < WATER_LEVEL + 0.45) return;
    const by = Math.max(fp.centerY, fp.maxY - 0.34);
    addFootprint(hx, hz, 20);
    const fndBottom = fp.minY - 2.4;
    addBoxMesh(hx, fndBottom, hz, 24.4, by + 0.2 - fndBottom, 30.4, floorMat, 'concrete', { castShadow: false });
    addBoxMesh(hx - 11.5, by, hz, 0.8, 7.5, 30, metalMat, 'metal');
    addBoxMesh(hx + 11.5, by, hz, 0.8, 7.5, 30, metalMat, 'metal');
    addBoxMesh(hx, by + 7.5, hz, 24, 0.6, 30, metalMat, 'metal');
    addBoxMesh(hx - 4, by + 0.2, hz - 5, 2.2, 1.15, 2.2, woodMat, 'wood', { vaultable: true, castShadow: false });
    addBoxMesh(hx + 4, by + 0.2, hz + 6, 2.4, 1.15, 2.4, metalMat, 'metal', { vaultable: true, castShadow: false });
    spawnSpots.push(new THREE.Vector3(hx, by + 0.25, hz));
    spawnSpots.push(new THREE.Vector3(hx + 3, by + 0.25, hz - 7));
  };
  buildHangar(-605, -490);
  buildHangar(-555, -490);
  buildHangar(-580, -545);
  buildTowerBuilding(-580, -430, 18, 15, 3, darkWallMat, metalMat);
  buildEnterableBuilding(-635, -445, 14, 14, 2, wallMat);
  buildWarehouseBuilding(-525, -445, 16, 14, darkWallMat, metalMat);
  buildEnterableBuilding(-632, -555, 15, 13, 2, wallMat);
  buildTwinHouse(-520, -555, 14, 11, housePlasterMat, roofSlateMat, trimLightMat);

  // Torre de Radar Militar
  const radarY = groundHeightAt(-655, -505);
  addFootprint(-655, -505, 8);
  addBoxMesh(-655, radarY - 1.5, -505, 6, 14.5, 6, metalMat, 'metal');
  const dish = new THREE.Mesh(new THREE.ConeGeometry(4.8, 2.4, 12, 1, true), wallMat);
  dish.position.set(-655, radarY + 15.5, -505);
  dish.rotation.x = Math.PI / 3;
  scene.add(dish);

  // === 3. FÁBRICA INDUSTRIAL (560, -420): Galpões, Silos, Armazéns & Casas ===
  buildHangar(545, -440);
  buildHangar(595, -440);
  buildWarehouseBuilding(560, -375, 18, 16, metalMat, darkWallMat);
  buildEnterableBuilding(625, -395, 15, 14, 2, darkWallMat);
  buildTowerBuilding(502, -455, 16, 14, 3, wallMat, metalMat);
  buildModernHouse(625, -455, 12, 10, houseBrickMat, darkWallMat);
  buildHouse(555, -505, 11, 10, 1, housePlasterMat, roofTileMat);
  const siloGeo = new THREE.CylinderGeometry(3.6, 3.6, 14, 14);
      [505, 517, 529, 541].forEach((sx) => {
    const sy = groundHeightAt(sx, -385);
    addFootprint(sx, -385, 6);
    pushMergedGeo(siloGeo, metalMat, sx, sy + 6.5, -385, true);
    world.addCollider({
      minX: sx - 3.6, maxX: sx + 3.6, minY: sy - 0.5, maxY: sy + 13.5, minZ: -388.6, maxZ: -381.4,
      surface: 'metal', blocksBullets: true, cylRadius: 3.6,
    });
  });

  // === 4. REFINARIA LESTE (820, 40) ===
  buildHangar(815, 20);
  buildWarehouseBuilding(855, 72, 16, 14, metalMat, containerYellow);
  buildEnterableBuilding(862, -26, 15, 14, 2, darkWallMat);
  buildModernHouse(768, -28, 12, 10, housePlasterMat, darkWallMat);
  buildHouse(825, 108, 12, 10, 2, houseBrickMat, roofTileMat);
  const tankGeo = new THREE.CylinderGeometry(4.2, 4.2, 9, 14);
      [775, 789, 803].forEach((tx) => {
    const ty = groundHeightAt(tx, 70);
    addFootprint(tx, 70, 6);
    pushMergedGeo(tankGeo, containerYellow, tx, ty + 4.2, 70, true);
    world.addCollider({
      minX: tx - 4.2, maxX: tx + 4.2, minY: ty - 0.5, maxY: ty + 8.7, minZ: 65.8, maxZ: 74.2,
      surface: 'metal', blocksBullets: true, cylRadius: 4.2,
    });
  });

  // === 5. VILA OESTE (-820, -30): Povoado Denso com 6 Estilos de Casas, Sobrados, Torres & Galpões ===
  buildVillaHouse(-820, -55, 13, 11, houseSandMat, roofTileMat);
  buildModernHouse(-855, -10, 12, 10, houseBrickMat, darkWallMat);
  buildTownhouseRow(-782, -12, houseSageMat, housePlasterMat);
  buildCabinHouse(-822, 35, 12, 10, woodMat, roofSlateMat);
  buildLShapeHouse(-868, -56, houseBlueMat, darkWallMat);
  buildModernHouse(-776, -64, 12, 10, housePlasterMat, darkWallMat);
  buildHouse(-864, 42, 12, 10, 2, houseSageMat, roofSlateMat);
  buildCabinHouse(-778, 44, 11, 10, woodMat, roofTileMat);
  buildTowerBuilding(-820, -108, 16, 14, 5, darkWallMat, metalMat);
  buildTowerBuilding(-776, -108, 15, 14, 4, wallMat, metalMat);
  buildWarehouseBuilding(-822, 88, 15, 13, wallMat, metalMat);
  buildWarehouseBuilding(-872, 88, 15, 13, darkWallMat, metalMat);
  buildTownhouseRow(-868, -104, houseSandMat, houseBrickMat);
  buildVillaHouse(-736, -34, 13, 11, housePlasterMat, roofTileMat);
  buildHouse(-738, 44, 12, 10, 2, houseBlueMat, roofSlateMat);

  // Contêineres espalhados
  const containerSpecs: [number, number, number, number][] = [
    [520, -415, 0, 0], [575, -478, 1, 1], [612, -460, 2, 0],
    [-535, -455, 0, 1], [-625, -525, 2, 0], [18, -18, 1, 1], [-18, 18, 0, 0],
    [840, -15, 1, 0], [790, -10, 0, 1], [-795, -60, 2, 0],
  ];
  const containerMats = [containerBlue, containerRed, containerYellow];
  containerSpecs.forEach(([cx, cz, mIdx, rot]) => {
    const cy = groundHeightAt(cx, cz);
    if (cy < WATER_LEVEL + 0.35) return;
    const w = rot === 0 ? 6.2 : 2.6;
    const d = rot === 0 ? 2.6 : 6.2;
    addFootprint(cx, cz, 5);
    addBoxMesh(cx, cy - 0.25, cz, w, 2.95, d, containerMats[mIdx], 'metal');
    spawnSpots.push(new THREE.Vector3(cx + w * 0.65, groundHeightAt(cx + w * 0.65, cz) + 0.15, cz));
  });

  // === 6. PICO DA MONTANHA (-40, -780): Postos Avançados & Chalés ===
  buildTowerBuilding(-40, -780, 15, 15, 2, darkWallMat, metalMat);
  buildEnterableBuilding(-82, -742, 13, 12, 1, wallMat);
  buildCabinHouse(12, -748, 12, 10, woodMat, roofSlateMat);
  buildHouse(-88, -792, 11, 10, 1, housePlasterMat, roofSlateMat);

  // === 7. CAMPO ABERTO SUL (20, 740): Fazendas, Celeiros e Vilarejo ===
  buildWarehouseBuilding(-30, 740, 16, 14, woodMat, roofTileMat);
  buildEnterableBuilding(58, 722, 14, 13, 2, woodMat);
  buildModernHouse(14, 792, 13, 11, housePlasterMat, darkWallMat);
  buildHouse(-74, 718, 12, 10, 2, houseBrickMat, roofTileMat);
  buildCabinHouse(74, 772, 12, 10, woodMat, roofSlateMat);
  buildHouse(-36, 822, 11, 10, 1, housePlasterMat, roofTileMat);
  buildHouse(102, 708, 12, 10, 2, houseBrickMat, roofSlateMat);

  // === 8. LAGO ESMERALDA (520, 440): Doca na Margem Seca & Condomínio de Cabanas fora da Água ===
  const dockY = WATER_LEVEL + 0.55;
  addBoxMesh(336, WATER_LEVEL - 2.5, 440, 26, dockY - (WATER_LEVEL - 2.5), 4.8, woodMat, 'wood', {
    castShadow: false,
  });
  spawnSpots.push(new THREE.Vector3(334, dockY + 0.15, 440));
  buildCabinHouse(286, 440, 12, 10, woodMat, roofSlateMat);
  buildModernHouse(312, 345, 13, 11, housePlasterMat, darkWallMat);
  buildCabinHouse(315, 535, 12, 10, woodMat, roofTileMat);
  buildHouse(362, 260, 12, 10, 2, houseBrickMat, roofSlateMat);
  buildCabinHouse(445, 222, 11, 10, woodMat, roofSlateMat);
  buildHouse(525, 212, 12, 10, 2, housePlasterMat, roofTileMat);
  buildEnterableBuilding(368, 615, 14, 12, 2, wallMat);

  // === 8B. QUATRO VILAS / POVOADOS ESTRATÉGICOS NAS ESTRADAS ===
  // Vila Norte
  buildModernHouse(-34, -365, 12, 10, housePlasterMat, darkWallMat);
  buildVillaHouse(36, -372, 13, 11, houseSandMat, roofTileMat);
  buildCabinHouse(-36, -412, 11, 10, woodMat, roofTileMat);
  buildTownhouseRow(38, -420, houseBlueMat, houseBrickMat);
  buildWarehouseBuilding(-38, -458, 14, 12, darkWallMat, metalMat);

  // Vila Sul
  buildLShapeHouse(-38, 345, housePlasterMat, darkWallMat);
  buildModernHouse(34, 355, 12, 10, houseSageMat, darkWallMat);
  buildVillaHouse(-36, 396, 13, 11, houseSandMat, roofTileMat);
  buildCabinHouse(36, 404, 11, 10, woodMat, roofSlateMat);
  buildHouse(-36, 444, 12, 10, 1, houseBrickMat, roofTileMat);

  // Bairro Leste
  buildModernHouse(345, -34, 12, 10, housePlasterMat, darkWallMat);
  buildVillaHouse(355, 36, 13, 11, houseSageMat, roofSlateMat);
  buildCabinHouse(392, -36, 11, 10, woodMat, roofTileMat);
  buildTownhouseRow(406, 36, houseBrickMat, houseSandMat);
  buildWarehouseBuilding(446, -38, 14, 12, wallMat, metalMat);

  // Entroncamento Oeste
  buildHouse(-345, 34, 12, 10, 1, houseBlueMat, roofTileMat);
  buildLShapeHouse(-358, -36, housePlasterMat, darkWallMat);
  buildVillaHouse(-394, 36, 13, 11, houseSandMat, roofTileMat);
  buildCabinHouse(-404, -36, 11, 10, woodMat, roofSlateMat);
  buildHouse(-446, 36, 12, 10, 1, houseBrickMat, roofTileMat);

  // === 8C. POVOADOS E POSTOS AVANÇADOS NOS MORROS ===
  // Morro Noroeste (-310, -290)
  buildTowerBuilding(-310, -290, 14, 14, 2, darkWallMat, metalMat);
  buildCabinHouse(-284, -278, 11, 9, woodMat, roofSlateMat);
  buildModernHouse(-334, -308, 12, 10, housePlasterMat, darkWallMat);

  // Morro Norte-Leste (320, -680)
  buildCabinHouse(320, -680, 12, 10, woodMat, roofTileMat);
  buildHouse(296, -662, 11, 9, 2, houseBrickMat, roofSlateMat);

  // Morro Leste (780, -320)
  buildTowerBuilding(780, -320, 14, 13, 2, wallMat, metalMat);
  buildModernHouse(754, -304, 12, 10, housePlasterMat, roofSlateMat);

  // Morro Sudoeste (-410, 680)
  buildHouse(-410, 680, 12, 10, 2, housePlasterMat, roofTileMat);
  buildCabinHouse(-384, 696, 11, 9, woodMat, roofSlateMat);
  buildWarehouseBuilding(-436, 662, 14, 12, woodMat, metalMat);

  // Morro Sudeste (430, 790)
  buildModernHouse(430, 790, 13, 10, houseBrickMat, darkWallMat);
  buildCabinHouse(456, 774, 11, 9, woodMat, roofSlateMat);

  // Colina Militar Sul (-720, -250)
  buildTowerBuilding(-720, -250, 13, 13, 2, darkWallMat, metalMat);
  buildHouse(-696, -236, 11, 9, 1, housePlasterMat, roofSlateMat);

  // Colina Central Leste (280, -250)
  buildModernHouse(280, -250, 12, 10, housePlasterMat, roofSlateMat);
  buildCabinHouse(306, -264, 11, 9, woodMat, roofTileMat);

  // === 8D. CASAS, FAZENDAS E GALPÕES ESPALHADOS POR TODO O MAPA ===
  const scatteredCompounds: [number, number, 'warehouse' | 'house' | 'villa' | 'modern' | 'cabin' | 'lshape'][] = [
    // Corredor Norte & Noroeste
    [-195, -245, 'warehouse'], [-165, -260, 'house'], [-445, -185, 'warehouse'], [-415, -200, 'modern'],
    [-255, -535, 'warehouse'], [-222, -550, 'house'], [-425, -625, 'cabin'], [-392, -640, 'warehouse'],
    [-145, -620, 'house'], [145, -645, 'warehouse'], [180, -660, 'villa'], [395, -545, 'warehouse'],
    [430, -560, 'modern'], [455, -245, 'warehouse'], [425, -225, 'house'], [635, -210, 'warehouse'],
    [668, -228, 'lshape'], [565, -755, 'warehouse'], [530, -772, 'cabin'], [-790, -340, 'warehouse'],
    [-825, -360, 'house'], [-890, -610, 'cabin'], [-855, -628, 'warehouse'],
    // Corredor Sul, Sudoeste & Sudeste
    [-185, 225, 'warehouse'], [-155, 245, 'villa'], [185, 215, 'warehouse'], [218, 232, 'modern'],
    [165, 495, 'warehouse'], [198, 512, 'house'], [-175, 545, 'warehouse'], [-142, 560, 'lshape'],
    [-585, 195, 'warehouse'], [-618, 212, 'house'], [-765, 295, 'warehouse'], [-798, 312, 'cabin'],
    [-645, 595, 'warehouse'], [-612, 610, 'modern'], [-245, 765, 'warehouse'], [-212, 782, 'house'],
    [235, 760, 'warehouse'], [268, 776, 'villa'], [575, 715, 'warehouse'], [608, 730, 'modern'],
    [915, 260, 'warehouse'], [885, 276, 'house'], [910, -210, 'warehouse'], [880, -195, 'cabin'],
    // Beira das avenidas em trechos longos (sempre com folga |x| >= 32, |z| >= 32)
    [42, -575, 'warehouse'], [-42, -585, 'house'], [44, 565, 'warehouse'], [-44, 575, 'modern'],
    [575, 42, 'warehouse'], [585, -42, 'house'], [-575, -42, 'warehouse'], [-585, 42, 'villa'],
  ];
  scatteredCompounds.forEach(([sx, sz, kind], idx) => {
    if (Math.abs(sx) < 28 || Math.abs(sz) < 28) return;
    if (isInsideFootprint(sx, sz, 15)) return;
    const hMat =
      idx % 4 === 0
        ? housePlasterMat
        : idx % 4 === 1
          ? houseBrickMat
          : idx % 4 === 2
            ? houseSandMat
            : houseSageMat;
    const rMat = idx % 2 === 0 ? roofTileMat : roofSlateMat;
    if (kind === 'warehouse') {
      buildWarehouseBuilding(sx, sz, 15, 13, idx % 2 === 0 ? metalMat : darkWallMat, idx % 3 === 0 ? containerBlue : metalMat);
    } else if (kind === 'villa') {
      buildVillaHouse(sx, sz, 13, 11, hMat, rMat);
    } else if (kind === 'modern') {
      buildModernHouse(sx, sz, 12, 10, hMat, darkWallMat);
    } else if (kind === 'lshape') {
      buildLShapeHouse(sx, sz, hMat, darkWallMat);
    } else if (kind === 'cabin') {
      buildCabinHouse(sx, sz, 12, 10, woodMat, rMat);
    } else {
      buildHouse(sx, sz, 12, 10, idx % 2 === 0 ? 2 : 1, hMat, rMat);
    }
  });

  // === 9. COBERTURAS BAIXAS ESCALÁVEIS (Vaultable) fora das avenidas e ciclovias ===
  for (let i = 0; i < 150; i++) {
    const angle = i * 2.399;
    const dist = 35 + ((i * 97) % 940);
    const cx = Math.cos(angle) * dist;
    const cz = Math.sin(angle) * dist;
    if (Math.abs(cx) < 20 || Math.abs(cz) < 20) continue;
    if (insideTdmPad(cx, cz, 4)) continue;
    if (isInsideFootprint(cx, cz, 3.2)) continue;
    const cy = groundHeightAt(cx, cz);
    if (cy < WATER_LEVEL + 0.45) continue;
    const isCrate = i % 2 === 0;
    addBoxMesh(
      cx,
      cy - 0.15,
      cz,
      isCrate ? 2.1 : 4.2,
      1.25,
      isCrate ? 2.1 : 0.75,
      isCrate ? woodMat : wallMat,
      isCrate ? 'wood' : 'concrete',
      { vaultable: true, castShadow: false }
    );
  }

  // Finaliza merge de toda geometria estática em chunks espaciais (240m) com suporte a LOD impostor aéreo
  interface BuildingChunkEntry {
    cx: number;
    cz: number;
    sphere: THREE.Sphere;
    meshes: THREE.Mesh[];
    impostorMesh: THREE.Mesh | null;
  }
  const chunkMap = new Map<string, BuildingChunkEntry>();
  const getOrCreateChunk = (chunkX: number, chunkZ: number): BuildingChunkEntry => {
    const cKey = `${chunkX}_${chunkZ}`;
    let entry = chunkMap.get(cKey);
    if (!entry) {
      const cx = (chunkX + 0.5) * CHUNK_SIZE;
      const cz = (chunkZ + 0.5) * CHUNK_SIZE;
      entry = {
        cx,
        cz,
        sphere: new THREE.Sphere(new THREE.Vector3(cx, 16, cz), CHUNK_SIZE * 0.85),
        meshes: [],
        impostorMesh: null,
      };
      chunkMap.set(cKey, entry);
    }
    return entry;
  };

  for (const bucket of mergeBuckets.values()) {
    if (bucket.geos.length === 0) continue;
    const merged = mergeGeometries(bucket.geos, false);
    for (let i = 0; i < bucket.geos.length; i++) bucket.geos[i].dispose();
    if (!merged) continue;
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const batchMesh = new THREE.Mesh(merged, bucket.mat);
    batchMesh.castShadow = bucket.castShadow;
    batchMesh.receiveShadow = !lowQuality;
    batchMesh.frustumCulled = true;
    mapGroup.add(batchMesh);
    getOrCreateChunk(bucket.chunkX, bucket.chunkZ).meshes.push(batchMesh);
  }
  for (const g of boxGeoCache.values()) g.dispose();
  siloGeo.dispose();
  tankGeo.dispose();

  // Impostors ultra-low-poly de prédios (1 caixa por prédio, 1 único draw call por chunk de 240m para visão do avião/helicóptero!)
  const impostorMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const impostorBuckets = new Map<string, { chunkX: number; chunkZ: number; geos: THREE.BufferGeometry[] }>();
  const baseImpBox = new THREE.BoxGeometry(1, 1, 1);
  const baseImpNonIdx = baseImpBox.toNonIndexed();
  baseImpBox.dispose();
  const impColor = new THREE.Color();

  for (let i = 0; i < buildingFootprints.length; i++) {
    const fp = buildingFootprints[i];
    const distDowntown = Math.hypot(fp.x, fp.z);
    const w = Math.max(5, fp.r * 1.18);
    const d = Math.max(5, fp.r * 1.12);
    const h =
      distDowntown < 185
        ? Math.min(28, Math.max(10, fp.r * 1.1))
        : fp.r > 13
          ? 12
          : fp.r > 9
            ? 8.5
            : 5.5;
    const by = groundHeightAt(fp.x, fp.z);

    const g = baseImpNonIdx.clone();
    g.scale(w, h, d);
    g.translate(fp.x, by + h * 0.5 - 0.5, fp.z);

    // Cor por vértice: fachada + TELHADO separado. Sem telhado o impostor era uma
    // caixa de cor única e a cidade vista do avião virava um monte de blocos chapados.
    // Face +Y do BoxGeometry non-indexed = vértices 8..11.
    let facadeHex: number;
    let roofHex: number;
    if (distDowntown < 190) {
      facadeHex = i % 2 === 0 ? 0x9aa4b2 : 0x64748b;
      roofHex = i % 2 === 0 ? 0x5a6472 : 0x4a5260;
    } else if (fp.r > 13) {
      facadeHex = 0x636e7d;
      roofHex = 0x4d5561;
    } else {
      facadeHex = i % 3 === 0 ? 0xc6b9a5 : i % 3 === 1 ? 0xb8684a : 0x8ea095;
      roofHex = i % 3 === 0 ? 0x9c4b33 : i % 3 === 1 ? 0x8a4730 : 0x6d7f74;
    }
    const vCount = g.attributes.position.count;
    const cols = new Float32Array(vCount * 3);
    for (let v = 0; v < vCount; v++) {
      const isRoof = v >= 8 && v < 12;
      const isUnder = v >= 12 && v < 16;
      impColor.setHex(isRoof ? roofHex : isUnder ? 0x3b3f47 : facadeHex);
      cols[v * 3] = impColor.r;
      cols[v * 3 + 1] = impColor.g;
      cols[v * 3 + 2] = impColor.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));

    const chunkX = Math.floor(fp.x / CHUNK_SIZE);
    const chunkZ = Math.floor(fp.z / CHUNK_SIZE);
    const cKey = `${chunkX}_${chunkZ}`;
    let b = impostorBuckets.get(cKey);
    if (!b) {
      b = { chunkX, chunkZ, geos: [] };
      impostorBuckets.set(cKey, b);
    }
    b.geos.push(g);
  }
  baseImpNonIdx.dispose();

  for (const b of impostorBuckets.values()) {
    if (b.geos.length === 0) continue;
    const merged = mergeGeometries(b.geos, false);
    for (let i = 0; i < b.geos.length; i++) b.geos[i].dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const impMesh = new THREE.Mesh(merged, impostorMat);
    impMesh.castShadow = false;
    impMesh.receiveShadow = false;
    impMesh.frustumCulled = true;
    impMesh.visible = false;
    mapGroup.add(impMesh);
    getOrCreateChunk(b.chunkX, b.chunkZ).impostorMesh = impMesh;
  }

  const buildingChunks = Array.from(chunkMap.values());

  // === 10. FLORESTA & VEGETAÇÃO INSTANCIADA EM CLUSTERS ESPACIAIS 4x4 (FRUSTUM + LOD) ===
  const CLUSTER_SIDE = 4;
  const CLUSTER_EXTENT = 2400;
  const CLUSTER_CELL = CLUSTER_EXTENT / CLUSTER_SIDE;
  const CLUSTER_RADIUS = CLUSTER_CELL * 0.78;
  const getClusterIdx = (x: number, z: number): number => {
    const gx = Math.max(0, Math.min(CLUSTER_SIDE - 1, Math.floor((x + CLUSTER_EXTENT * 0.5) / CLUSTER_CELL)));
    const gz = Math.max(0, Math.min(CLUSTER_SIDE - 1, Math.floor((z + CLUSTER_EXTENT * 0.5) / CLUSTER_CELL)));
    return gx * CLUSTER_SIDE + gz;
  };
  const getClusterCenter = (idx: number): { cx: number; cz: number } => {
    const gx = Math.floor(idx / CLUSTER_SIDE);
    const gz = idx % CLUSTER_SIDE;
    return {
      cx: -CLUSTER_EXTENT * 0.5 + (gx + 0.5) * CLUSTER_CELL,
      cz: -CLUSTER_EXTENT * 0.5 + (gz + 0.5) * CLUSTER_CELL,
    };
  };

  const treeCount =
    graphicsQuality === 'potato'
      ? 220
      : graphicsQuality === 'low'
        ? 320
        : graphicsQuality === 'medium'
          ? 560
          : graphicsQuality === 'high'
            ? 820
            : 1050;
  const trunkGeo = new THREE.CylinderGeometry(0.26, 0.46, 4.6, 7);
  trunkGeo.translate(0, 2.3, 0);
  const trunkMat = lowQuality
    ? new THREE.MeshLambertMaterial({ color: 0x533d27 })
    : new THREE.MeshStandardMaterial({
        color: 0x5b432b,
        roughness: 0.95,
        metalness: 0.02,
        flatShading: true,
      });

  const crown1Geo = new THREE.ConeGeometry(2.6, 5.2, 7);
  crown1Geo.translate(0, 5.9, 0);
  const crownMat = lowQuality
    ? new THREE.MeshLambertMaterial({ color: 0x326231 })
    : new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.88,
        metalness: 0.0,
        flatShading: true,
      });
  crownMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hFact = max(0.0, (position.y - 3.2) * 0.16);
        vec4 instOffset = vec4(0.0);
        #ifdef USE_INSTANCING
          instOffset = instanceMatrix[3];
        #endif
        float sway = sin(uTime * 1.9 + instOffset.x * 0.15 + instOffset.z * 0.12) * 0.24 * hFact * uWindStrength;
        transformed.x += sway;
        transformed.z += sway * 0.65;`
      );
  };

  const crown2Geo = new THREE.ConeGeometry(1.95, 4.2, 7);
  crown2Geo.translate(0, 8.5, 0);
  // Terceira copa (topo): silhueta de conífera bem mais rica e realista
  const crown3Geo = new THREE.ConeGeometry(1.22, 3.2, 7);
  crown3Geo.translate(0, 10.7, 0);
  // Saia inferior larga: pinheiro com 4 camadas, silhueta bem mais cheia
  const crown4Geo = new THREE.ConeGeometry(3.2, 3.1, 9);
  crown4Geo.translate(0, 4.35, 0);

  // Copa de folhosa: torrões irregulares que quebram a floresta monocromática de coníferas
  const broadParts: THREE.BufferGeometry[] = [];
  const addBlob = (r: number, bx: number, by: number, bz: number) => {
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.translate(bx, by, bz);
    broadParts.push(g);
  };
  addBlob(2.9, 0, 6.6, 0);
  addBlob(2.15, 1.75, 7.9, 0.85);
  addBlob(1.95, -1.6, 8.2, -0.7);
  addBlob(1.6, 0.2, 9.5, 0.3);
  const broadGeo = mergeGeometries(broadParts, false) ?? broadParts[0];
  for (let i = 1; i < broadParts.length; i++) broadParts[i].dispose();

  const dummy = new THREE.Object3D();
  const colorVar = new THREE.Color();

  interface TreeSample {
    mat: THREE.Matrix4;
    r: number;
    g: number;
    b: number;
    type: number; // 0 = conífera, 1 = folhosa
  }
  const treeBuckets: TreeSample[][] = Array.from({ length: CLUSTER_SIDE * CLUSTER_SIDE }, () => []);
  let placedTrees = 0;

  for (let i = 0; i < treeCount * 3 && placedTrees < treeCount; i++) {
    const inForestBias = i < treeCount * 1.05;
    let tx: number;
    let tz: number;
    if (inForestBias) {
      const a = Math.random() * Math.PI * 2;
      const r = 18 + Math.random() * 270;
      tx = -620 + Math.cos(a) * r;
      tz = 420 + Math.sin(a) * r;
    } else {
      tx = (Math.random() - 0.5) * 2180;
      tz = (Math.random() - 0.5) * 2180;
    }

    if (Math.hypot(tx, tz) < 195) continue;
    if (insideTdmPad(tx, tz, 5)) continue;
    if (isInsideFootprint(tx, tz, 4)) continue;
    if (Math.hypot(tx + 580, tz + 480) < 175) continue;
    if (Math.hypot(tx - 560, tz + 420) < 170) continue;
    if (Math.hypot(tx - 820, tz - 40) < 155) continue;
    if (Math.hypot(tx + 820, tz + 30) < 155) continue;
    if (Math.hypot(tx - 210, tz + 460) < 155) continue;
    if (Math.hypot(tx + 320, tz - 310) < 165) continue;
    if (Math.hypot(tx - 780, tz - 560) < 150) continue;
    if (Math.hypot(tx - 760, tz + 680) < 145) continue;
    if (Math.abs(tx) < 20 || Math.abs(tz) < 20) continue;
    const ty = groundHeightAt(tx, tz);
    if (ty < WATER_LEVEL + 0.6 || ty > 28) continue;

    const scale = 0.85 + Math.random() * 0.52;
    dummy.position.set(tx, ty - 0.15, tz);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();

    const gShift = 0.8 + Math.random() * 0.4;
    const isBroadleaf = Math.random() < 0.36;
    treeBuckets[getClusterIdx(tx, tz)].push({
      mat: dummy.matrix.clone(),
      r: (isBroadleaf ? 0.24 : 0.17) * gShift,
      g: (isBroadleaf ? 0.42 : 0.35) * gShift,
      b: (isBroadleaf ? 0.17 : 0.15) * gShift,
      type: isBroadleaf ? 1 : 0,
    });

    world.addTree(tx, ty - 0.15, tz, 0.48 * scale, scale);
    placedTrees++;
  }

  interface TreeClusterEntry {
    cx: number;
    cz: number;
    sphere: THREE.Sphere;
    trunkInst: THREE.InstancedMesh;
    crown1Inst: THREE.InstancedMesh;
    crown2Inst: THREE.InstancedMesh;
    crown3Inst: THREE.InstancedMesh;
    crown4Inst: THREE.InstancedMesh;
    broadInst: THREE.InstancedMesh;
  }
  const treeClusters: TreeClusterEntry[] = [];

  for (let c = 0; c < treeBuckets.length; c++) {
    const items = treeBuckets[c];
    if (items.length === 0) continue;
    const { cx, cz } = getClusterCenter(c);
    const conifers = items.filter((it) => it.type === 0);
    const broadleaves = items.filter((it) => it.type === 1);
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, items.length);
    const crown1Inst = new THREE.InstancedMesh(crown1Geo, crownMat, Math.max(1, conifers.length));
    const crown2Inst = new THREE.InstancedMesh(crown2Geo, crownMat, Math.max(1, conifers.length));
    const crown3Inst = new THREE.InstancedMesh(crown3Geo, crownMat, Math.max(1, conifers.length));
    const crown4Inst = new THREE.InstancedMesh(crown4Geo, crownMat, Math.max(1, conifers.length));
    const broadInst = new THREE.InstancedMesh(broadGeo, crownMat, Math.max(1, broadleaves.length));
    crown1Inst.count = conifers.length;
    crown2Inst.count = conifers.length;
    crown3Inst.count = conifers.length;
    crown4Inst.count = conifers.length;
    broadInst.count = broadleaves.length;

    [trunkInst, crown1Inst, crown2Inst, crown3Inst, crown4Inst, broadInst].forEach((m) => {
      m.castShadow = !lowQuality;
      m.receiveShadow = !lowQuality;
      m.frustumCulled = true;
    });

    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      trunkInst.setMatrixAt(k, it.mat);
      // Variação sutil de casca por árvore (multiplica a cor base do material)
      const bark = 0.86 + ((k * 37) % 7) * 0.035;
      trunkInst.setColorAt(k, colorVar.setRGB(bark, bark * 0.96, bark * 0.92));
    }
    for (let k = 0; k < conifers.length; k++) {
      const it = conifers[k];
      crown1Inst.setMatrixAt(k, it.mat);
      crown2Inst.setMatrixAt(k, it.mat);
      crown3Inst.setMatrixAt(k, it.mat);
      crown4Inst.setMatrixAt(k, it.mat);
      colorVar.setRGB(it.r * 0.92, it.g * 0.92, it.b * 0.92);
      crown1Inst.setColorAt(k, colorVar);
      colorVar.setRGB(it.r, it.g, it.b);
      crown2Inst.setColorAt(k, colorVar);
      colorVar.setRGB(it.r * 1.1, it.g * 1.08, it.b * 0.96);
      crown3Inst.setColorAt(k, colorVar);
      colorVar.setRGB(it.r * 1.16, it.g * 1.12, it.b * 0.9);
      crown4Inst.setColorAt(k, colorVar);
    }
    for (let k = 0; k < broadleaves.length; k++) {
      const it = broadleaves[k];
      broadInst.setMatrixAt(k, it.mat);
      broadInst.setColorAt(k, colorVar.setRGB(it.r, it.g * 1.05, it.b * 0.95));
    }
    [trunkInst, crown1Inst, crown2Inst, crown3Inst, crown4Inst, broadInst].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    });
    mapGroup.add(trunkInst, crown1Inst, crown2Inst, crown3Inst, crown4Inst, broadInst);

    treeClusters.push({
      cx,
      cz,
      sphere: new THREE.Sphere(new THREE.Vector3(cx, 12, cz), CLUSTER_RADIUS),
      trunkInst,
      crown1Inst,
      crown2Inst,
      crown3Inst,
      crown4Inst,
      broadInst,
    });
  }

  // === 11. ROCHAS INSTANCIADAS EM CLUSTERS ESPACIAIS 4x4 ===
  const rockCount =
    graphicsQuality === 'potato'
      ? 110
      : graphicsQuality === 'low'
        ? 160
        : graphicsQuality === 'ultra'
          ? 380
          : 300;
  const rockGeo = new THREE.DodecahedronGeometry(1.4, 0);
  const rockMat = new THREE.MeshLambertMaterial({ color: 0x7a7a84 });

  interface RockSample {
    mat: THREE.Matrix4;
    r: number;
    g: number;
    b: number;
  }
  const rockBuckets: RockSample[][] = Array.from({ length: CLUSTER_SIDE * CLUSTER_SIDE }, () => []);
  let placedRocks = 0;

  for (let i = 0; i < rockCount * 2 && placedRocks < rockCount; i++) {
    const rx = (Math.random() - 0.5) * 2150;
    const rz = (Math.random() - 0.5) * 2150;
    if (Math.hypot(rx, rz) < 185) continue;
    if (Math.abs(rx) < 20 || Math.abs(rz) < 20) continue;
    if (insideTdmPad(rx, rz, 4)) continue;
    if (isInsideFootprint(rx, rz, 3.5)) continue;
    const ry = groundHeightAt(rx, rz);
    if (ry < WATER_LEVEL + 0.3) continue;

    const s = 0.8 + Math.random() * 1.5;
    dummy.position.set(rx, ry + s * 0.28, rz);
    dummy.rotation.set(Math.random(), Math.random(), Math.random());
    dummy.scale.set(s * 1.2, s * 0.85, s);
    dummy.updateMatrix();

    const v = 0.78 + Math.random() * 0.35;
    rockBuckets[getClusterIdx(rx, rz)].push({
      mat: dummy.matrix.clone(),
      r: 0.46 * v,
      g: 0.46 * v,
      b: 0.48 * v,
    });

    world.addCollider({
      minX: rx - s * 1.1,
      maxX: rx + s * 1.1,
      minY: ry - 0.5,
      maxY: ry + s * 1.35,
      minZ: rz - s * 0.95,
      maxZ: rz + s * 0.95,
      surface: 'rock',
      vaultable: s < 1.1,
      blocksBullets: true,
    });
    placedRocks++;
  }

  interface SimpleClusterEntry {
    cx: number;
    cz: number;
    sphere: THREE.Sphere;
    mesh: THREE.InstancedMesh;
  }
  const rockClusters: SimpleClusterEntry[] = [];
  for (let c = 0; c < rockBuckets.length; c++) {
    const items = rockBuckets[c];
    if (items.length === 0) continue;
    const { cx, cz } = getClusterCenter(c);
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, items.length);
    rockInst.castShadow = !lowQuality;
    rockInst.receiveShadow = !lowQuality;
    rockInst.frustumCulled = true;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      rockInst.setMatrixAt(k, it.mat);
      rockInst.setColorAt(k, colorVar.setRGB(it.r, it.g, it.b));
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    rockInst.computeBoundingSphere();
    mapGroup.add(rockInst);
    rockClusters.push({
      cx,
      cz,
      sphere: new THREE.Sphere(new THREE.Vector3(cx, 10, cz), CLUSTER_RADIUS),
      mesh: rockInst,
    });
  }

  // === 12. AVENIDAS ASFALTADAS, CICLOVIAS, CALÇADAS E CRUZAMENTOS 100% COLADOS AO TERRENO ===
  const roadSurfaceY = (rx: number, rz: number): number =>
    Math.max(groundHeightAt(rx, rz), renderedTerrainHeightAt(rx, rz));

  // Teto de textura do perfil (512/1024/2048) aplicado às texturas procedurais de rua.
  const texLimit = getTextureLimit();
  const texRes = Math.min(texLimit, lowQuality ? 256 : 512);
  const texScale = texRes / 512;

  // 12A. Textura procedural de Avenida (max 512x512, 256x256 no low, mipmaps + aniso 1..4)
  const roadCanvas = document.createElement('canvas');
  roadCanvas.width = texRes;
  roadCanvas.height = texRes;
  const rCtx = roadCanvas.getContext('2d');
  if (rCtx) {
    rCtx.fillStyle = '#262a31';
    rCtx.fillRect(0, 0, texRes, texRes);
    const img = rCtx.getImageData(0, 0, texRes, texRes);
    const d = img.data;
    for (let y = 0; y < texRes; y++) {
      for (let x = 0; x < texRes; x++) {
        const idx = (y * texRes + x) * 4;
        const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const g1 = n - Math.floor(n);
        const n2 = Math.sin((x >> 1) * 41.3 + (y >> 1) * 19.7) * 19234.71;
        const g2 = n2 - Math.floor(n2);
        const u = x / texRes;
        const track1 = Math.exp(-Math.pow((u - 0.14) / 0.045, 2)) + Math.exp(-Math.pow((u - 0.36) / 0.045, 2));
        const track2 = Math.exp(-Math.pow((u - 0.64) / 0.045, 2)) + Math.exp(-Math.pow((u - 0.86) / 0.045, 2));
        const tireWear = (track1 + track2) * 8;
        const base = 36 + g1 * 18 + g2 * 9 - tireWear;
        d[idx] = Math.max(20, Math.min(255, base));
        d[idx + 1] = Math.max(21, Math.min(255, base + 1));
        d[idx + 2] = Math.max(24, Math.min(255, base + 4));
        d[idx + 3] = 255;
      }
    }
    rCtx.putImageData(img, 0, 0);
    rCtx.save();
    rCtx.scale(texScale, texScale);
    rCtx.fillStyle = 'rgba(241, 245, 249, 0.90)';
    rCtx.fillRect(10, 0, 7, 512);
    rCtx.fillRect(495, 0, 7, 512);
    rCtx.fillStyle = 'rgba(241, 245, 249, 0.86)';
    rCtx.fillRect(128, 48, 6, 200);
    rCtx.fillRect(378, 48, 6, 200);
    rCtx.fillStyle = 'rgba(250, 204, 21, 0.94)';
    rCtx.fillRect(245, 0, 7, 512);
    rCtx.fillRect(260, 0, 7, 512);
    rCtx.restore();
  }
  const roadTex = new THREE.CanvasTexture(roadCanvas);
  roadTex.colorSpace = THREE.SRGBColorSpace;
  roadTex.wrapS = THREE.RepeatWrapping;
  roadTex.wrapT = THREE.RepeatWrapping;
  applyTextureQuality(roadTex, clampedAniso);

  const roadMat = new THREE.MeshLambertMaterial({
    map: roadTex,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // 12B. Textura procedural de Ciclovia
  const bikeW = Math.min(texLimit, lowQuality ? 128 : 256);
  const bikeH = Math.min(texLimit, lowQuality ? 256 : 512);
  const bikeCanvas = document.createElement('canvas');
  bikeCanvas.width = bikeW;
  bikeCanvas.height = bikeH;
  const bCtx = bikeCanvas.getContext('2d');
  if (bCtx) {
    bCtx.fillStyle = '#9e2f2f';
    bCtx.fillRect(0, 0, bikeW, bikeH);
    const bImg = bCtx.getImageData(0, 0, bikeW, bikeH);
    const bd = bImg.data;
    for (let y = 0; y < bikeH; y++) {
      for (let x = 0; x < bikeW; x++) {
        const idx = (y * bikeW + x) * 4;
        const n = Math.sin(x * 15.7 + y * 63.1) * 43758.5453;
        const g = (n - Math.floor(n)) * 22 - 11;
        bd[idx] = Math.max(0, Math.min(255, 166 + g));
        bd[idx + 1] = Math.max(0, Math.min(255, 49 + g * 0.6));
        bd[idx + 2] = Math.max(0, Math.min(255, 49 + g * 0.6));
        bd[idx + 3] = 255;
      }
    }
    bCtx.putImageData(bImg, 0, 0);
    bCtx.save();
    bCtx.scale(bikeW / 256, bikeH / 512);
    bCtx.fillStyle = 'rgba(248, 250, 252, 0.92)';
    bCtx.fillRect(6, 0, 10, 512);
    bCtx.fillRect(240, 0, 10, 512);
    bCtx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
    bCtx.fillStyle = 'rgba(248, 250, 252, 0.92)';
    bCtx.lineWidth = 8;
    bCtx.lineCap = 'round';
    bCtx.lineJoin = 'round';
    bCtx.beginPath();
    bCtx.moveTo(128, 92);
    bCtx.lineTo(166, 134);
    bCtx.lineTo(143, 134);
    bCtx.lineTo(143, 170);
    bCtx.lineTo(113, 170);
    bCtx.lineTo(113, 134);
    bCtx.lineTo(90, 134);
    bCtx.closePath();
    bCtx.fill();
    bCtx.beginPath();
    bCtx.arc(92, 268, 26, 0, Math.PI * 2);
    bCtx.stroke();
    bCtx.beginPath();
    bCtx.arc(164, 268, 26, 0, Math.PI * 2);
    bCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(92, 268);
    bCtx.lineTo(118, 224);
    bCtx.lineTo(154, 224);
    bCtx.lineTo(164, 268);
    bCtx.moveTo(118, 224);
    bCtx.lineTo(130, 268);
    bCtx.lineTo(92, 268);
    bCtx.moveTo(109, 214);
    bCtx.lineTo(129, 214);
    bCtx.moveTo(148, 208);
    bCtx.lineTo(168, 208);
    bCtx.stroke();
    bCtx.restore();
  }
  const bikeTex = new THREE.CanvasTexture(bikeCanvas);
  bikeTex.colorSpace = THREE.SRGBColorSpace;
  bikeTex.wrapS = THREE.RepeatWrapping;
  bikeTex.wrapT = THREE.RepeatWrapping;
  applyTextureQuality(bikeTex, clampedAniso);

  const bikeLaneMat = new THREE.MeshLambertMaterial({
    map: bikeTex,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  // 12C. Calçada + meio-fio de concreto
  const swSize = Math.min(texLimit, lowQuality ? 128 : 256);
  const sidewalkCanvas = document.createElement('canvas');
  sidewalkCanvas.width = swSize;
  sidewalkCanvas.height = swSize;
  const sCtx = sidewalkCanvas.getContext('2d');
  if (sCtx) {
    sCtx.fillStyle = '#9ca3af';
    sCtx.fillRect(0, 0, swSize, swSize);
    const sImg = sCtx.getImageData(0, 0, swSize, swSize);
    const sd = sImg.data;
    for (let y = 0; y < swSize; y++) {
      for (let x = 0; x < swSize; x++) {
        const idx = (y * swSize + x) * 4;
        const n = Math.sin(x * 19.1 + y * 53.7) * 43758.5453;
        const g = (n - Math.floor(n)) * 18 - 9;
        sd[idx] = Math.max(0, Math.min(255, 154 + g));
        sd[idx + 1] = Math.max(0, Math.min(255, 159 + g));
        sd[idx + 2] = Math.max(0, Math.min(255, 166 + g));
        sd[idx + 3] = 255;
      }
    }
    sCtx.putImageData(sImg, 0, 0);
    sCtx.save();
    sCtx.scale(swSize / 256, swSize / 256);
    sCtx.fillStyle = 'rgba(55, 65, 81, 0.45)';
    sCtx.fillRect(0, 0, 256, 4);
    sCtx.fillRect(0, 128, 256, 3);
    sCtx.fillRect(128, 0, 3, 256);
    sCtx.fillStyle = 'rgba(229, 231, 235, 0.55)';
    sCtx.fillRect(0, 0, 10, 256);
    sCtx.fillRect(246, 0, 10, 256);
    sCtx.restore();
  }
  const sidewalkTex = new THREE.CanvasTexture(sidewalkCanvas);
  sidewalkTex.colorSpace = THREE.SRGBColorSpace;
  sidewalkTex.wrapS = THREE.RepeatWrapping;
  sidewalkTex.wrapT = THREE.RepeatWrapping;
  applyTextureQuality(sidewalkTex, clampedAniso);

  const sidewalkMat = new THREE.MeshLambertMaterial({
    map: sidewalkTex,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // 12D. Textura de Cruzamento Urbano com 4 Faixas de Pedestre
  const crossCanvas = document.createElement('canvas');
  crossCanvas.width = texRes;
  crossCanvas.height = texRes;
  const cCtx = crossCanvas.getContext('2d');
  if (cCtx) {
    cCtx.fillStyle = '#272b33';
    cCtx.fillRect(0, 0, texRes, texRes);
    const cImg = cCtx.getImageData(0, 0, texRes, texRes);
    const cd = cImg.data;
    for (let y = 0; y < texRes; y++) {
      for (let x = 0; x < texRes; x++) {
        const idx = (y * texRes + x) * 4;
        const n = Math.sin(x * 13.3 + y * 71.9) * 43758.5453;
        const g = (n - Math.floor(n)) * 18;
        cd[idx] = 36 + g;
        cd[idx + 1] = 37 + g;
        cd[idx + 2] = 41 + g;
        cd[idx + 3] = 255;
      }
    }
    cCtx.putImageData(cImg, 0, 0);
    cCtx.save();
    cCtx.scale(texScale, texScale);
    cCtx.fillStyle = 'rgba(241, 245, 249, 0.92)';
    for (let b = 96; b <= 402; b += 34) {
      cCtx.fillRect(b, 20, 18, 52);
      cCtx.fillRect(b, 440, 18, 52);
      cCtx.fillRect(20, b, 52, 18);
      cCtx.fillRect(440, b, 52, 18);
    }
    cCtx.fillStyle = 'rgba(241, 245, 249, 0.85)';
    cCtx.fillRect(92, 8, 328, 7);
    cCtx.fillRect(92, 497, 328, 7);
    cCtx.fillRect(8, 92, 7, 328);
    cCtx.fillRect(497, 92, 7, 328);
    cCtx.restore();
  }
  const crossTex = new THREE.CanvasTexture(crossCanvas);
  crossTex.colorSpace = THREE.SRGBColorSpace;
  applyTextureQuality(crossTex, clampedAniso);

  const intersectionMat = new THREE.MeshLambertMaterial({
    map: crossTex,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  // Helper de faixa viária em malha otimizada com UVs em metros reais e saia lateral embutida
  const buildTerrainStrip = (
    alongZ: boolean,
    centerOffset: number,
    width: number,
    len: number,
    yLift: number,
    mat: THREE.Material,
    tileLenMeters: number,
    opts?: { flipV?: boolean; skirtDrop?: number; shiftAlong?: number }
  ) => {
    const segs = Math.max(24, Math.round(len / (lowQuality ? 10 : 7.5)));
    const hasSkirt = Boolean(opts?.skirtDrop && opts.skirtDrop > 0);
    const cols = hasSkirt ? 6 : 4;
    const shiftAlong = opts?.shiftAlong ?? 0;
    const flipV = opts?.flipV ?? false;
    const skirtDrop = opts?.skirtDrop ?? 0;

    const vertCount = (segs + 1) * (cols + 1);
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    const halfL = len * 0.5;

    for (let r = 0; r <= segs; r++) {
      const tAlong = r / segs;
      const along = -halfL + tAlong * len + shiftAlong;
      const vCoord = (along / tileLenMeters) * (flipV ? -1 : 1);

      for (let c = 0; c <= cols; c++) {
        let acrossNorm: number;
        let isSkirtVert = false;
        if (hasSkirt) {
          if (c === 0) {
            acrossNorm = 0;
            isSkirtVert = true;
          } else if (c === cols) {
            acrossNorm = 1;
            isSkirtVert = true;
          } else {
            acrossNorm = (c - 1) / (cols - 2);
          }
        } else {
          acrossNorm = c / cols;
        }

        const across = (acrossNorm - 0.5) * width;
        const rx = alongZ ? centerOffset + across : along;
        const rz = alongZ ? along : centerOffset + across;
        const baseY = roadSurfaceY(rx, rz) + yLift;
        const vy = isSkirtVert ? baseY - skirtDrop : baseY;

        const vi = r * (cols + 1) + c;
        positions[vi * 3] = rx;
        positions[vi * 3 + 1] = vy;
        positions[vi * 3 + 2] = rz;
        uvs[vi * 2] = acrossNorm;
        uvs[vi * 2 + 1] = vCoord;
      }
    }

    for (let r = 0; r < segs; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c;
        const b = (r + 1) * (cols + 1) + c;
        const d = r * (cols + 1) + (c + 1);
        const e = (r + 1) * (cols + 1) + (c + 1);
        if (alongZ) {
          indices.push(a, b, d, b, e, d);
        } else {
          indices.push(a, d, b, b, d, e);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = !lowQuality;
    mesh.frustumCulled = true;
    mapGroup.add(mesh);
  };

  // Helper de cruzamento conformado ao relevo (mesclado em 1 único draw call!)
  const intersectionGeos: THREE.BufferGeometry[] = [];
  const buildIntersectionPatch = (cx: number, cz: number, size: number, yLift: number) => {
    const geo = new THREE.PlaneGeometry(size, size, 6, 6);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const rx = pos.getX(i) + cx;
      const rz = pos.getZ(i) + cz;
      pos.setX(i, rx);
      pos.setZ(i, rz);
      pos.setY(i, roadSurfaceY(rx, rz) + yLift);
    }
    geo.computeVertexNormals();
    const nonIdx = geo.toNonIndexed();
    geo.dispose();
    intersectionGeos.push(nonIdx);
  };

  // Avenidas principais N-S e L-O
  buildTerrainStrip(true, 0, 13.0, 1820, 0.14, roadMat, 13.0, { skirtDrop: 0.65 });
  buildTerrainStrip(false, 0, 13.0, 1820, 0.155, roadMat, 13.0, { skirtDrop: 0.65 });

  // Ciclovias dedicadas de 2.3m
  [-7.65, 7.65].forEach((offset) => {
    buildTerrainStrip(true, offset, 2.3, 1820, 0.165, bikeLaneMat, 24.0, {
      flipV: offset > 0,
      skirtDrop: 0.55,
    });
    buildTerrainStrip(false, offset, 2.3, 1820, 0.175, bikeLaneMat, 24.0, {
      flipV: offset < 0,
      skirtDrop: 0.55,
    });
  });

  // Calçadas urbanas
  [-9.9, 9.9].forEach((offset) => {
    buildTerrainStrip(true, offset, 2.2, 1820, 0.21, sidewalkMat, 4.4, { skirtDrop: 0.72 });
    buildTerrainStrip(false, offset, 2.2, 1820, 0.22, sidewalkMat, 4.4, { skirtDrop: 0.72 });
  });

  // Anel viário secundário na Cidade Central
  [-116, 116].forEach((ringOff) => {
    buildTerrainStrip(true, ringOff, 9.4, 246, 0.145, roadMat, 12.0, { skirtDrop: 0.55 });
    buildTerrainStrip(false, ringOff, 9.4, 246, 0.158, roadMat, 12.0, { skirtDrop: 0.55 });
    buildTerrainStrip(true, ringOff + (ringOff > 0 ? 5.8 : -5.8), 2.0, 246, 0.168, bikeLaneMat, 22.0, {
      flipV: ringOff > 0,
      skirtDrop: 0.5,
    });
    buildTerrainStrip(false, ringOff + (ringOff > 0 ? 5.8 : -5.8), 2.0, 246, 0.178, bikeLaneMat, 22.0, {
      flipV: ringOff < 0,
      skirtDrop: 0.5,
    });
  });

  // Cruzamentos urbanos mesclados em 1 único draw call
  buildIntersectionPatch(0, 0, 21.0, 0.195);
  [-116, 116].forEach((r) => {
    buildIntersectionPatch(0, r, 17.5, 0.195);
    buildIntersectionPatch(r, 0, 17.5, 0.195);
    buildIntersectionPatch(r, r, 15.0, 0.195);
    buildIntersectionPatch(r, -r, 15.0, 0.195);
  });
  [-320, 320].forEach((r) => {
    buildIntersectionPatch(0, r, 16.5, 0.192);
    buildIntersectionPatch(r, 0, 16.5, 0.192);
  });
  if (intersectionGeos.length > 0) {
    const mergedCross = mergeGeometries(intersectionGeos, false);
    for (let i = 0; i < intersectionGeos.length; i++) intersectionGeos[i].dispose();
    if (mergedCross) {
      mergedCross.computeBoundingSphere();
      const crossMesh = new THREE.Mesh(mergedCross, intersectionMat);
      crossMesh.receiveShadow = !lowQuality;
      crossMesh.frustumCulled = true;
      mapGroup.add(crossMesh);
    }
  }

  // Balizadores flexíveis refletivos instanciados (ocultos em altitude alta)
  const bollardGeo = new THREE.CylinderGeometry(0.055, 0.072, 0.72, 5);
  bollardGeo.translate(0, 0.28, 0);
  const bollardMat = new THREE.MeshLambertMaterial({
    color: 0xf97316,
    emissive: 0x7c2d12,
    emissiveIntensity: 0.25,
  });
  const bollardCount = lowQuality ? 140 : 300;
  const bollardInst = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardCount);
  let bolIdx = 0;
  const bolStep = lowQuality ? 48 : 26;
  for (let p = -840; p <= 840 && bolIdx < bollardCount - 4; p += bolStep) {
    if (Math.abs(p) < 20 || Math.abs(Math.abs(p) - 116) < 16 || Math.abs(Math.abs(p) - 320) < 15) continue;
    for (const side of [-6.48, 6.48]) {
      dummy.position.set(side, roadSurfaceY(side, p) + 0.06, p);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardInst.setMatrixAt(bolIdx++, dummy.matrix);

      dummy.position.set(p, roadSurfaceY(p, side) + 0.07, side);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollardInst.setMatrixAt(bolIdx++, dummy.matrix);
    }
  }
  bollardInst.count = bolIdx;
  bollardInst.instanceMatrix.needsUpdate = true;
  bollardInst.computeBoundingSphere();
  bollardInst.frustumCulled = true;
  mapGroup.add(bollardInst);

  // === 13. TUFOS DE VEGETAÇÃO RASTEIRA INSTANCIADOS EM CLUSTERS 4x4 ===
  const tuftClusters: SimpleClusterEntry[] = [];
  const tuftCount =
    lowQuality ? 0 : graphicsQuality === 'medium' ? 760 : graphicsQuality === 'high' ? 1500 : 2100;
  if (tuftCount > 0) {
    // Tufo de 4 lâminas finas inclinadas: bem mais orgânico que o cone único anterior
    const bladeParts: THREE.BufferGeometry[] = [];
    for (let b = 0; b < 4; b++) {
      const blade = new THREE.ConeGeometry(0.115, 0.74 + (b % 2) * 0.24, 3);
      blade.translate(0, 0.37 + (b % 2) * 0.12, 0);
      blade.rotateZ((b - 1.5) * 0.28);
      blade.rotateY((b * Math.PI) / 2);
      blade.translate(b % 2 === 0 ? 0.15 : -0.15, 0, b < 2 ? 0.13 : -0.13);
      bladeParts.push(blade);
    }
    const tuftGeo = mergeGeometries(bladeParts, false) ?? bladeParts[0];
    for (let b = 1; b < bladeParts.length; b++) bladeParts[b].dispose();
    const tuftMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    tuftMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windUniforms.uTime;
      shader.uniforms.uWindStrength = windUniforms.uWindStrength;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uWindStrength;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float tip = max(0.0, position.y);
          vec4 instOff = vec4(0.0);
          #ifdef USE_INSTANCING
            instOff = instanceMatrix[3];
          #endif
          float gust = sin(uTime * 2.7 + instOff.x * 0.22 + instOff.z * 0.19) * 0.16 * tip * uWindStrength;
          transformed.x += gust;
          transformed.z += gust * 0.5;`
        );
    };

    const tuftBuckets: RockSample[][] = Array.from({ length: CLUSTER_SIDE * CLUSTER_SIDE }, () => []);
    let placedTufts = 0;
    for (let i = 0; i < tuftCount * 2 && placedTufts < tuftCount; i++) {
      const gx = (Math.random() - 0.5) * 1950;
      const gz = (Math.random() - 0.5) * 1950;
      if (Math.abs(gx) < 12 || Math.abs(gz) < 12) continue;
      if (Math.hypot(gx, gz) < 185) continue;
      if (insideTdmPad(gx, gz, 2)) continue;
      if (isInsideFootprint(gx, gz, 2)) continue;
      const gy = groundHeightAt(gx, gz);
      if (gy < WATER_LEVEL + 0.5 || gy > 19) continue;
      const s = 0.75 + Math.random() * 0.95;
      dummy.position.set(gx, gy - 0.04, gz);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.7 + Math.random() * 0.6), s);
      dummy.updateMatrix();
      const shade = 0.78 + Math.random() * 0.42;
      tuftBuckets[getClusterIdx(gx, gz)].push({
        mat: dummy.matrix.clone(),
        r: 0.27 * shade,
        g: 0.44 * shade,
        b: 0.19 * shade,
      });
      placedTufts++;
    }

    for (let c = 0; c < tuftBuckets.length; c++) {
      const items = tuftBuckets[c];
      if (items.length === 0) continue;
      const { cx, cz } = getClusterCenter(c);
      const tuftInst = new THREE.InstancedMesh(tuftGeo, tuftMat, items.length);
      tuftInst.receiveShadow = false;
      tuftInst.frustumCulled = true;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        tuftInst.setMatrixAt(k, it.mat);
        tuftInst.setColorAt(k, colorVar.setRGB(it.r, it.g, it.b));
      }
      tuftInst.instanceMatrix.needsUpdate = true;
      if (tuftInst.instanceColor) tuftInst.instanceColor.needsUpdate = true;
      tuftInst.computeBoundingSphere();
      mapGroup.add(tuftInst);
      tuftClusters.push({
        cx,
        cz,
        sphere: new THREE.Sphere(new THREE.Vector3(cx, 6, cz), CLUSTER_RADIUS),
        mesh: tuftInst,
      });
    }
  }

  // === 13B. ARBUSTOS / SUB-BOSQUE INSTANCIADOS (vegetação de médio porte) ===
  const bushClusters: SimpleClusterEntry[] = [];
  const bushCount = lowQuality ? 0 : graphicsQuality === 'medium' ? 260 : graphicsQuality === 'high' ? 430 : 580;
  if (bushCount > 0) {
    const bushParts: THREE.BufferGeometry[] = [];
    const addBushBlob = (r: number, bx: number, by: number, bz: number) => {
      const g = new THREE.IcosahedronGeometry(r, 0);
      g.translate(bx, by, bz);
      bushParts.push(g);
    };
    addBushBlob(0.74, 0, 0.62, 0);
    addBushBlob(0.52, 0.56, 0.46, 0.22);
    addBushBlob(0.48, -0.5, 0.5, -0.26);
    addBushBlob(0.42, 0.08, 0.98, -0.34);
    const bushGeo = mergeGeometries(bushParts, false) ?? bushParts[0];
    for (let b = 1; b < bushParts.length; b++) bushParts[b].dispose();
    const bushMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    bushMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windUniforms.uTime;
      shader.uniforms.uWindStrength = windUniforms.uWindStrength;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uWindStrength;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float bushTip = max(0.0, position.y - 0.25);
          vec4 bushOff = vec4(0.0);
          #ifdef USE_INSTANCING
            bushOff = instanceMatrix[3];
          #endif
          float bushSway = sin(uTime * 1.55 + bushOff.x * 0.17 + bushOff.z * 0.14) * 0.09 * bushTip * uWindStrength;
          transformed.x += bushSway;
          transformed.z += bushSway * 0.62;`
        );
    };

    const bushBuckets: RockSample[][] = Array.from({ length: CLUSTER_SIDE * CLUSTER_SIDE }, () => []);
    let placedBushes = 0;
    for (let i = 0; i < bushCount * 3 && placedBushes < bushCount; i++) {
      const bx = (Math.random() - 0.5) * 1980;
      const bz = (Math.random() - 0.5) * 1980;
      if (Math.hypot(bx, bz) < 165) continue;
      if (Math.abs(bx) < 14 || Math.abs(bz) < 14) continue;
      if (insideTdmPad(bx, bz, 2)) continue;
      if (isInsideFootprint(bx, bz, 2.4)) continue;
      const by = groundHeightAt(bx, bz);
      if (by < WATER_LEVEL + 0.45 || by > 22) continue;
      const s = 0.7 + Math.random() * 0.85;
      dummy.position.set(bx, by - 0.08, bz);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.scale.set(s * (0.9 + Math.random() * 0.3), s * (0.85 + Math.random() * 0.4), s);
      dummy.updateMatrix();
      const shade = 0.72 + Math.random() * 0.5;
      bushBuckets[getClusterIdx(bx, bz)].push({
        mat: dummy.matrix.clone(),
        r: 0.2 * shade,
        g: 0.34 * shade,
        b: 0.15 * shade,
      });
      placedBushes++;
    }

    for (let c = 0; c < bushBuckets.length; c++) {
      const items = bushBuckets[c];
      if (items.length === 0) continue;
      const { cx, cz } = getClusterCenter(c);
      const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, items.length);
      bushInst.castShadow = !lowQuality;
      bushInst.receiveShadow = !lowQuality;
      bushInst.frustumCulled = true;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        bushInst.setMatrixAt(k, it.mat);
        bushInst.setColorAt(k, colorVar.setRGB(it.r, it.g, it.b));
      }
      bushInst.instanceMatrix.needsUpdate = true;
      if (bushInst.instanceColor) bushInst.instanceColor.needsUpdate = true;
      bushInst.computeBoundingSphere();
      mapGroup.add(bushInst);
      bushClusters.push({
        cx,
        cz,
        sphere: new THREE.Sphere(new THREE.Vector3(cx, 1.2, cz), CLUSTER_RADIUS),
        mesh: bushInst,
      });
    }
  }

  // Congela matrizes estáticas do mapa inteiro para economizar CPU em dispositivos fracos
  mapGroup.traverse((obj) => {
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
  });

  // Controlador espacial de visibilidade (LOD + Frustum Culling + Distância Aérea vs Chão)
  const chunkHalfDiag = CHUNK_SIZE * 0.82;
  const mapController: MapChunkController = {
    updateVisibility: (_camera, focusPos, frustum, maxGroundDist, isAerial, altitude) => {
      const fx = focusPos.x;
      const fz = focusPos.z;

      // 1. Chunks de Prédios e Estruturas (480m):
      // - No ar (Avião/Paraquedas/Helicóptero): detalhe total abaixo (<= 1100m no PC,
      //   760m no celular) e impostor low-poly no resto da ilha. Antes eram 560m: a
      //   cidade virava blocos chapados logo depois da metade da tela do avião.
      // - No chão: APENAS chunks dentro do raio de visão E no frustum da câmera!
      const aerialDetailSq = (lowQuality ? 760 : 1100) * (lowQuality ? 760 : 1100);
      const groundChunkCull = maxGroundDist + chunkHalfDiag;
      const groundChunkCullSq = groundChunkCull * groundChunkCull;

      for (let i = 0; i < buildingChunks.length; i++) {
        const bc = buildingChunks[i];
        const inFrustum = frustum.intersectsSphere(bc.sphere);
        if (!inFrustum) {
          for (let m = 0; m < bc.meshes.length; m++) bc.meshes[m].visible = false;
          if (bc.impostorMesh) bc.impostorMesh.visible = false;
          continue;
        }
        const dx = bc.cx - fx;
        const dz = bc.cz - fz;
        const distSq = dx * dx + dz * dz;

        if (isAerial) {
          const showDetail = distSq <= aerialDetailSq;
          for (let m = 0; m < bc.meshes.length; m++) bc.meshes[m].visible = showDetail;
          if (bc.impostorMesh) bc.impostorMesh.visible = !showDetail;
        } else {
          const inRange = distSq <= groundChunkCullSq;
          for (let m = 0; m < bc.meshes.length; m++) bc.meshes[m].visible = inRange;
          if (bc.impostorMesh) bc.impostorMesh.visible = false;
        }
      }

      // 2. Clusters 4x4 de Árvores:
      // - No ar: floresta inteira visível no frustum; perto a árvore aparece inteira
      //   (tronco + 4 copas), longe só o cone de silhueta (crown1Inst).
      //   O gate antigo exigia altitude < 140m, mas o avião voa a 165m: do avião TODA
      //   a floresta era desenhada sem tronco e sem as copas de cima (parecia toco).
      // - No chão: só clusters no frustum e dentro do raio; médio/longe (> 380m) oculta tronco e copa superior!
      const clusterCull = maxGroundDist + CLUSTER_RADIUS;
      const clusterCullSq = clusterCull * clusterCull;
      const aerialTreeDetail = lowQuality ? 560 : 900;
      const aerialTreeDetailSq = aerialTreeDetail * aerialTreeDetail;
      const groundTreeDetailSq = 420 * 420;

      for (let i = 0; i < treeClusters.length; i++) {
        const tc = treeClusters[i];
        if (!frustum.intersectsSphere(tc.sphere)) {
          tc.trunkInst.visible = false;
          tc.crown1Inst.visible = false;
          tc.crown2Inst.visible = false;
          tc.crown3Inst.visible = false;
          tc.crown4Inst.visible = false;
          tc.broadInst.visible = false;
          continue;
        }
        const dx = tc.cx - fx;
        const dz = tc.cz - fz;
        const distSq = dx * dx + dz * dz;

        if (isAerial) {
          const nearDetail = distSq <= aerialTreeDetailSq;
          tc.crown1Inst.visible = true;
          tc.broadInst.visible = true;
          tc.trunkInst.visible = nearDetail;
          tc.crown2Inst.visible = nearDetail;
          tc.crown3Inst.visible = nearDetail;
          tc.crown4Inst.visible = nearDetail;
        } else {
          const inRange = distSq <= clusterCullSq;
          if (!inRange) {
            tc.trunkInst.visible = false;
            tc.crown1Inst.visible = false;
            tc.crown2Inst.visible = false;
            tc.crown3Inst.visible = false;
            tc.crown4Inst.visible = false;
            tc.broadInst.visible = false;
          } else {
            const nearDetail = distSq <= groundTreeDetailSq;
            tc.crown1Inst.visible = true;
            tc.broadInst.visible = true;
            tc.trunkInst.visible = nearDetail;
            tc.crown2Inst.visible = nearDetail;
            tc.crown3Inst.visible = nearDetail;
            tc.crown4Inst.visible = nearDetail;
          }
        }
      }

      // 3. Clusters 4x4 de Rochas (ocultas em altitude elevada no ar para economizar draw calls)
      const hideSmallGroundClutter = isAerial && altitude > 65;
      for (let i = 0; i < rockClusters.length; i++) {
        const rc = rockClusters[i];
        if (hideSmallGroundClutter || !frustum.intersectsSphere(rc.sphere)) {
          rc.mesh.visible = false;
          continue;
        }
        const dx = rc.cx - fx;
        const dz = rc.cz - fz;
        const distSq = dx * dx + dz * dz;
        rc.mesh.visible = isAerial ? distSq <= 760 * 760 : distSq <= clusterCullSq;
      }

      // 4. Detalhes rasteiros (Tufos de grama e Balizadores): só visíveis no chão/baixa altitude
      const showDetailClutter = !isAerial && altitude < 30 && maxGroundDist >= 420;
      bollardInst.visible = showDetailClutter;
      const tuftCullSq = Math.min(460, maxGroundDist) + CLUSTER_RADIUS;
      const tuftCullSq2 = tuftCullSq * tuftCullSq;
      for (let i = 0; i < tuftClusters.length; i++) {
        const gc = tuftClusters[i];
        if (!showDetailClutter || !frustum.intersectsSphere(gc.sphere)) {
          gc.mesh.visible = false;
          continue;
        }
        const dx = gc.cx - fx;
        const dz = gc.cz - fz;
        gc.mesh.visible = dx * dx + dz * dz <= tuftCullSq2;
      }

      // 5. Arbustos do sub-bosque (ocultos no ar e além do alcance de detalhe)
      const bushCull = Math.min(520, maxGroundDist) + CLUSTER_RADIUS;
      const bushCullSq = bushCull * bushCull;
      for (let i = 0; i < bushClusters.length; i++) {
        const bc = bushClusters[i];
        if (hideSmallGroundClutter || !frustum.intersectsSphere(bc.sphere)) {
          bc.mesh.visible = false;
          continue;
        }
        const dx = bc.cx - fx;
        const dz = bc.cz - fz;
        bc.mesh.visible = dx * dx + dz * dz <= bushCullSq;
      }
    },
  };

  // Congela a matriz de todos os meshes estáticos do mapa (prédios mesclados por chunk,
  // impostores, árvores/rochas/grama instanciadas e estradas). Nada aqui se move depois
  // do build, então o Three.js não precisa recalcular matrixWorld de milhares de objetos
  // a cada frame (matrixAutoUpdate = false).
  mapGroup.updateMatrixWorld(true);
  mapGroup.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.matrixAutoUpdate = false;
    }
  });

  return { world, spawnSpots, windUniforms, mapGroup, mapController };
}
