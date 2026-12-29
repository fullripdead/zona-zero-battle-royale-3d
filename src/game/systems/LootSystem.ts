import * as THREE from 'three';
import { setSubtreeVisible } from '../graphics/subtreeVisibility';
import {
  AIRDROP_CASH_DROP,
  AMMO_LABELS,
  ATTACHMENT_LABELS,
  CONSUMABLE_LABELS,
  GRENADE_LABELS,
  isOpticAttachment,
  LOOTABLE_WEAPON_IDS,
  LOOTBOX_CASH_DROP,
  OPTIC_ATTACHMENT_LIST,
  OPTICS_CONFIG,
  POIS,
  RARITY_COLORS,
  WEAPONS,
} from '../constants';
import {
  AmmoType,
  AttachmentType,
  ConsumableType,
  GrenadeType,
  LootContainer,
  LootItem,
  PlayerInventory,
  Rarity,
  WeaponCategory,
  WeaponInstance,
} from '../types';
import { createChestModel, createLootItemMesh, createWeaponMesh } from '../world/PropsAndModels';
import { groundHeightAt, WATER_LEVEL } from '../world/Terrain';
import { AudioSystem } from '../audio/AudioSystem';
import { ParticleSystem } from './ParticleSystem';

let uidSeq = 1;
export function nextUid(prefix = 'id'): string {
  return `${prefix}_${uidSeq++}`;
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

// Geometrias e materiais compartilhados para itens no chão (reduz draw-calls/memória)
let sharedRingGeo: THREE.RingGeometry | null = null;
let sharedDiscGeo: THREE.CircleGeometry | null = null;
let sharedChuteGeo: THREE.SphereGeometry | null = null;
let sharedChuteMat: THREE.MeshStandardMaterial | null = null;
const ringMatCache = new Map<Rarity, THREE.MeshBasicMaterial>();
const discMatCache = new Map<Rarity, THREE.MeshBasicMaterial>();

function getSharedRingGeo(): THREE.RingGeometry {
  if (!sharedRingGeo) sharedRingGeo = new THREE.RingGeometry(0.35, 0.48, 16);
  return sharedRingGeo;
}

function getSharedDiscGeo(): THREE.CircleGeometry {
  if (!sharedDiscGeo) sharedDiscGeo = new THREE.CircleGeometry(0.36, 16);
  return sharedDiscGeo;
}

function getSharedChute(): { geo: THREE.SphereGeometry; mat: THREE.MeshStandardMaterial } {
  if (!sharedChuteGeo) {
    sharedChuteGeo = new THREE.SphereGeometry(2.6, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  }
  if (!sharedChuteMat) {
    sharedChuteMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.7,
      side: THREE.DoubleSide,
    });
  }
  return { geo: sharedChuteGeo, mat: sharedChuteMat };
}

function getRingMat(rarity: Rarity): THREE.MeshBasicMaterial {
  let mat = ringMatCache.get(rarity);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      color: RARITY_COLORS[rarity].num,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
    });
    ringMatCache.set(rarity, mat);
  }
  return mat;
}

function getDiscMat(rarity: Rarity): THREE.MeshBasicMaterial {
  let mat = discMatCache.get(rarity);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      color: RARITY_COLORS[rarity].num,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    discMatCache.set(rarity, mat);
  }
  return mat;
}

function opticRarity(att: AttachmentType): Rarity {
  const key = att.replace('optic_', '') as keyof typeof OPTICS_CONFIG;
  return OPTICS_CONFIG[key]?.rarity || 'rare';
}

export function createWeaponInstance(
  defId: string,
  rarity?: Rarity,
  attachments: AttachmentType[] = [],
  customUid?: string
): WeaponInstance {
  const def = WEAPONS[defId] || WEAPONS.m4a1_carbine;
  const r = rarity || def.defaultRarity;
  const hasExt = attachments.includes('extended_mag');
  const magSize = hasExt ? Math.ceil(def.magSize * 1.45) : def.magSize;
  return {
    uid: customUid || nextUid('wpn'),
    defId: def.id,
    rarity: r,
    ammoInMag: magSize,
    attachments: [...attachments],
  };
}

export function createCombatKnifeInstance(): WeaponInstance {
  return {
    uid: 'perm_combat_knife',
    defId: 'combat_knife',
    rarity: 'rare',
    ammoInMag: 0,
    attachments: [],
  };
}

export function createDefaultInventory(): PlayerInventory {
  return {
    weapons: [null, null, createCombatKnifeInstance()],
    activeSlot: 2,
    ammo: {
      '9mm': 0,
      '556': 0,
      '762': 0,
      '12g': 0,
      '50cal': 0,
      rocket: 0,
      '40mm': 0,
    },
    consumables: {
      bandage: 2,
      medkit: 0,
      armor_plate: 2,
      self_revive: 0,
      stim: 1,
      adrenaline: 0,
      repair_kit: 0,
      extra_armor_vest: 0,
      grapple: 0,
      meat_bone: 0,
      boss_speed: 0,
      boss_jump: 0,
      boss_aim: 0,
      boss_dash: 0,
      boss_quake: 0,
      boss_steel: 0,
      boss_pulse: 0,
      boss_steam: 0,
    },
    grenades: {
      frag: 1,
      smoke: 0,
      flashbang: 0,
      molotov: 0,
    },
    activeGrenade: 'frag',
    maxWeight: 100,
  };
}

export function computeInventoryWeight(inv: PlayerInventory): number {
  let w = 0;
  Object.values(inv.ammo).forEach((cnt) => (w += cnt * 0.12));
  w += inv.consumables.bandage * 2;
  w += inv.consumables.medkit * 6;
  w += inv.consumables.armor_plate * 4;
  w += inv.consumables.self_revive * 5;
  w += inv.consumables.stim * 2;
  w += inv.consumables.adrenaline * 3;
  w += inv.consumables.repair_kit * 6;
  w += (inv.consumables.extra_armor_vest || 0) * 6;
  w += (inv.consumables.meat_bone || 0) * 1;
  w +=
    (inv.grenades.frag +
      inv.grenades.smoke +
      inv.grenades.flashbang +
      inv.grenades.molotov) *
    3.5;
  return Math.round(w);
}

/**
 * Gerenciador de Loot no chão, Baús, Airdrops caindo de paraquedas e Caixas de Morte.
 * Suporta seed determinística para que todos os jogadores em LAN tenham os mesmos IDs e itens no mapa,
 * distância de culling para 60 FPS e todas as 6 miras óticas (Red Dot, 2x, 3x, 4x, 6x, 8x).
 */
export class LootSystem {
  public items: LootItem[] = [];
  public containers: LootContainer[] = [];
  public activeAirdropFalls: { container: LootContainer; targetY: number; chute: THREE.Mesh }[] = [];
  public onAirdropFlightNeeded?: (x: number, z: number, executeDrop: () => void) => void;

  private airdropTimer = 65;
  private airdropsSpawned = 0;
  private rng: () => number = Math.random;
  private matchUidSeq = 1;
  // Contadores independentes por prefixo: baús, itens e armas não se atropelam entre si
  // (baús de eliminação criados em runtime não desalinham os IDs sincronizados da LAN)
  private idSeqs = new Map<string, number>();
  private worldHidden = false;
  private lastPlayerPos?: THREE.Vector3;
  // Índices dos baús/caixas: busca por id O(1) e consulta espacial O(células).
  // Antes cada bot varria a lista inteira de caixas (centenas) para achar a sua.
  private containerById = new Map<string, LootContainer>();
  private containerGrid = new Map<number, LootContainer[]>();
  private tmpContainerQuery: LootContainer[] = [];

  private containerCellKey(cx: number, cz: number): number {
    return cx * 8192 + cz;
  }

  constructor(
    private scene: THREE.Scene,
    private particles: ParticleSystem,
    private audio?: AudioSystem
  ) {}

  private nextDetId(prefix: string): string {
    const n = (this.idSeqs.get(prefix) ?? 0) + 1;
    this.idSeqs.set(prefix, n);
    this.matchUidSeq++;
    return `${prefix}_${n}`;
  }

  private pickOpticForCategory(category: WeaponCategory, rarity: Rarity): AttachmentType {
    const r = this.rng();
    if (category === 'sniper') {
      if (rarity === 'legendary' || r < 0.45) return 'optic_8x';
      if (r < 0.85) return 'optic_6x';
      return 'optic_4x';
    }
    if (category === 'assault' || category === 'lmg') {
      if (rarity === 'legendary') return r < 0.5 ? 'optic_4x' : 'optic_3x';
      if (rarity === 'epic') return r < 0.4 ? 'optic_4x' : r < 0.75 ? 'optic_3x' : 'optic_2x';
      return r < 0.5 ? 'optic_reddot' : 'optic_2x';
    }
    return r < 0.65 ? 'optic_reddot' : 'optic_2x';
  }

  private pickGroundOptic(tier: 'medium' | 'high' | 'extreme'): AttachmentType {
    const r = this.rng();
    if (tier === 'extreme') {
      if (r < 0.14) return 'optic_8x';
      if (r < 0.34) return 'optic_6x';
      if (r < 0.58) return 'optic_4x';
      if (r < 0.76) return 'optic_3x';
      if (r < 0.90) return 'optic_2x';
      return 'optic_reddot';
    }
    if (tier === 'high') {
      if (r < 0.08) return 'optic_8x';
      if (r < 0.22) return 'optic_6x';
      if (r < 0.44) return 'optic_4x';
      if (r < 0.66) return 'optic_3x';
      if (r < 0.84) return 'optic_2x';
      return 'optic_reddot';
    }
    if (r < 0.05) return 'optic_6x';
    if (r < 0.16) return 'optic_4x';
    if (r < 0.34) return 'optic_3x';
    if (r < 0.62) return 'optic_2x';
    return 'optic_reddot';
  }

  public clearAll(): void {
    for (let i = 0; i < this.items.length; i++) {
      if (this.items[i].mesh) this.scene.remove(this.items[i].mesh!);
    }
    for (let i = 0; i < this.containers.length; i++) {
      this.scene.remove(this.containers[i].mesh);
    }
    this.items = [];
    this.containers = [];
    this.containerById.clear();
    this.containerGrid.clear();
    this.activeAirdropFalls = [];
    this.audio?.updateAirdropDescent(false);
    this.airdropTimer = 65;
    this.airdropsSpawned = 0;
    this.matchUidSeq = 1;
    this.idSeqs.clear();
    this.worldHidden = false;
  }

  /**
   * Remove do mundo apenas os itens largados por jogadores (morte, troca, inventário).
   * Usado no fim da partida/lobby para que nada vaze para a partida seguinte.
   */
  public removeDroppedItems(): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (!it.id.startsWith('drop_')) continue;
      if (it.mesh) this.scene.remove(it.mesh);
      this.items.splice(i, 1);
    }
  }

  public setWorldVisible(visible: boolean): void {
    this.worldHidden = !visible;
    for (let i = 0; i < this.containers.length; i++) {
      this.containers[i].mesh.visible = visible;
    }
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (!it.pickedUp && it.mesh) {
        it.mesh.visible = visible;
      }
    }
  }

  /**
   * Mapa próprio do TDM: limpa o loot do mapa grande e espalha só itens dentro
   * da arena. Nada de baús, veículos ou gás do Battle Royale.\n   */
  public populateArena(centerX: number, centerZ: number, half: number, seed?: number): void {
    this.clearAll();
    this.rng = seed !== undefined ? mulberry32(seed) : Math.random;
    for (let i = 0; i < 16; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = 5 + this.rng() * Math.max(4, half - 9);
      const x = centerX + Math.cos(a) * r;
      const z = centerZ + Math.sin(a) * r;
      const y = groundHeightAt(x, z);
      if (y < WATER_LEVEL + 0.3) continue;
      if (i % 4 === 0) {
        this.spawnContainer('chest', this.rarityForTier('high'), new THREE.Vector3(x, y, z));
      } else {
        this.spawnRandomGroundItem(new THREE.Vector3(x, y, z));
      }
    }
  }

  public populateWorld(spawnSpots: THREE.Vector3[], seed?: number): void {
    this.clearAll();
    this.rng = seed !== undefined ? mulberry32(seed) : Math.random;

    // 1. Baús e armas dentro dos prédios / galpões
    spawnSpots.forEach((spot, idx) => {
      if (idx % 2 === 0) {
        const tier = this.rarityForPos(spot.x, spot.z);
        this.spawnContainer('chest', tier, spot.clone());
      } else {
        this.spawnRandomGroundItem(spot.clone());
      }
    });

    // 2. Loot abundante nas 9 regiões (POIs) do mapa 2.4km
    POIS.forEach((poi) => {
      const count = poi.lootTier === 'extreme' ? 28 : poi.lootTier === 'high' ? 20 : 16;
      for (let i = 0; i < count; i++) {
        const a = this.rng() * Math.PI * 2;
        const r = 8 + this.rng() * poi.radius * 0.92;
        const x = poi.x + Math.cos(a) * r;
        const z = poi.z + Math.sin(a) * r;
        const y = groundHeightAt(x, z);
        if (y < WATER_LEVEL + 0.3) continue;
        if (i % 4 === 0) {
          this.spawnContainer('chest', this.rarityForTier(poi.lootTier), new THREE.Vector3(x, y, z));
        } else {
          this.spawnRandomGroundItem(new THREE.Vector3(x, y, z), poi.lootTier, i % 2 === 0);
        }
      }
    });

    // 3. Armas, miras e suprimentos extras pelas estradas, pontes e campos abertos (2.4km)
    for (let i = 0; i < 140; i++) {
      const x = (this.rng() - 0.5) * 2120;
      const z = (this.rng() - 0.5) * 2120;
      const y = groundHeightAt(x, z);
      if (y < WATER_LEVEL + 0.35) continue;
      this.spawnRandomGroundItem(new THREE.Vector3(x, y, z), 'medium', i % 2 === 0);
    }

    // Volta para Math.random após a geração determinística inicial
    this.rng = Math.random;
  }

  private rarityForPos(x: number, z: number): Rarity {
    for (const poi of POIS) {
      if (Math.hypot(x - poi.x, z - poi.z) < poi.radius) {
        return this.rarityForTier(poi.lootTier);
      }
    }
    return this.rng() < 0.75 ? 'common' : 'rare';
  }

  private rarityForTier(tier: 'medium' | 'high' | 'extreme'): Rarity {
    const r = this.rng();
    if (tier === 'extreme') {
      if (r < 0.16) return 'legendary';
      if (r < 0.45) return 'epic';
      if (r < 0.82) return 'rare';
      return 'common';
    }
    if (tier === 'high') {
      if (r < 0.08) return 'legendary';
      if (r < 0.3) return 'epic';
      if (r < 0.68) return 'rare';
      return 'common';
    }
    if (r < 0.12) return 'epic';
    if (r < 0.45) return 'rare';
    return 'common';
  }

  public spawnContainer(
    type: 'chest' | 'airdrop' | 'deathbox',
    rarity: Rarity,
    pos: THREE.Vector3,
    customItems?: Omit<LootItem, 'id' | 'position' | 'pickedUp' | 'mesh'>[],
    customId?: string
  ): LootContainer {
    const mesh = createChestModel(type, rarity);
    mesh.position.copy(pos);
    this.scene.add(mesh);

    const items = customItems || this.generateContainerLoot(type, rarity);
    const container: LootContainer = {
      id: customId || this.nextDetId('cnt'),
      type,
      rarity,
      position: pos.clone(),
      opened: false,
      items,
      mesh,
      flareTimer: type === 'airdrop' ? 40 : 0,
    };
    this.containers.push(container);
    this.containerById.set(container.id, container);
    {
      const cellSize = 32;
      const key = this.containerCellKey(
        Math.floor(pos.x / cellSize),
        Math.floor(pos.z / cellSize)
      );
      let list = this.containerGrid.get(key);
      if (!list) {
        list = [];
        this.containerGrid.set(key, list);
      }
      list.push(container);
    }
    return container;
  }

  /** Busca um baú/caixa pelo id sem varrer a lista inteira. */
  public getContainerById(id: string): LootContainer | undefined {
    return this.containerById.get(id);
  }

  /** Baús/caixas dentro do raio (buffer reutilizado — leia de imediato). */
  public queryContainersNear(x: number, z: number, radius: number): LootContainer[] {
    const out = this.tmpContainerQuery;
    out.length = 0;
    const cellSize = 32;
    const minCx = Math.floor((x - radius) / cellSize);
    const maxCx = Math.floor((x + radius) / cellSize);
    const minCz = Math.floor((z - radius) / cellSize);
    const maxCz = Math.floor((z + radius) / cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const list = this.containerGrid.get(this.containerCellKey(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (c.opened) continue;
          const dx = c.position.x - x;
          const dz = c.position.z - z;
          if (dx * dx + dz * dz <= radius * radius) out.push(c);
        }
      }
    }
    return out;
  }

  private generateContainerLoot(
    type: 'chest' | 'airdrop' | 'deathbox',
    rarity: Rarity,
    includeCash = true
  ): Omit<LootItem, 'id' | 'position' | 'pickedUp' | 'mesh'>[] {
    const list: Omit<LootItem, 'id' | 'position' | 'pickedUp' | 'mesh'>[] = [];
    // Melhores armas do jogo reservadas exclusivamente para Airdrops (com raridade lendária e kit full)
    const airdropPool = [
      'barrett_m82',
      'awm_arctic',
      'hdr_anti_materiel',
      'rocket_launcher',
      'grenade_launcher',
      'scar_h',
      'm4a1_carbine',
      'kilo_141',
      'fennec_45',
      'raal_mg',
      'mg42_buzzsaw',
      'bruen_mk9',
    ];
    const wpnId =
      type === 'airdrop'
        ? airdropPool[Math.floor(this.rng() * airdropPool.length)]
        : LOOTABLE_WEAPON_IDS[Math.floor(this.rng() * LOOTABLE_WEAPON_IDS.length)];

    const def = WEAPONS[wpnId];
    const effectiveRarity: Rarity = type === 'airdrop' ? 'legendary' : rarity;
    const atts: AttachmentType[] = [];
    const isLauncherWpn = def.category === 'launcher';
    if (isLauncherWpn) {
      // Lançadores explosivos não usam acessórios
    } else if (type === 'airdrop') {
      const dropOptic: AttachmentType =
        def.category === 'sniper'
          ? 'optic_8x'
          : def.category === 'smg'
            ? 'optic_2x'
            : 'optic_3x';
      atts.push(dropOptic, 'suppressor', 'extended_mag', 'grip', 'tactical_stock');
    } else if (rarity === 'epic' || rarity === 'legendary') {
      atts.push(this.pickOpticForCategory(def.category, rarity));
      if (this.rng() < 0.55) atts.push('suppressor');
      if (this.rng() < 0.65) atts.push('extended_mag');
      if (this.rng() < 0.5) atts.push('grip');
      if (this.rng() < 0.4) atts.push('laser_tactical');
      if (this.rng() < 0.45) atts.push('tactical_stock');
    } else if (rarity === 'rare' && this.rng() < 0.6) {
      atts.push(this.pickOpticForCategory(def.category, rarity));
    }

    const wpn = createWeaponInstance(wpnId, effectiveRarity, atts, this.nextDetId('wpn'));

    list.push({
      kind: 'weapon',
      name: def.name,
      rarity: effectiveRarity,
      weapon: wpn,
    });
    list.push({
      kind: 'ammo',
      name: AMMO_LABELS[def.ammoType],
      rarity: 'common',
      ammoType: def.ammoType,
      amount:
        type === 'airdrop'
          ? def.category === 'launcher'
            ? def.ammoType === 'rocket'
              ? 6
              : 18
            : def.category === 'sniper'
              ? 25
              : def.category === 'shotgun'
                ? 24
                : 120
          : def.category === 'launcher'
            ? def.ammoType === 'rocket'
              ? 2
              : 6
            : def.category === 'sniper'
              ? 15
              : def.category === 'shotgun'
                ? 16
                : 60,
    });

    // Chance extra de vir uma mira ou acessório tático solto dentro do baú
    if (type === 'chest' && this.rng() < 0.62) {
      if (this.rng() < 0.65) {
        const extraOptic = this.pickGroundOptic(
          rarity === 'legendary' ? 'extreme' : rarity === 'epic' ? 'high' : 'medium'
        );
        list.push({
          kind: 'attachment',
          name: ATTACHMENT_LABELS[extraOptic],
          rarity: opticRarity(extraOptic),
          attachmentType: extraOptic,
        });
      } else {
        const tacAtts: AttachmentType[] = [
          'suppressor',
          'extended_mag',
          'grip',
          'laser_tactical',
          'tactical_stock',
        ];
        const att = tacAtts[Math.floor(this.rng() * tacAtts.length)];
        list.push({
          kind: 'attachment',
          name: ATTACHMENT_LABELS[att],
          rarity: 'rare',
          attachmentType: att,
        });
      }
    } else if (type === 'airdrop') {
      const extraOptic = this.rng() < 0.5 ? 'optic_8x' : 'optic_6x';
      list.push({
        kind: 'attachment',
        name: ATTACHMENT_LABELS[extraOptic],
        rarity: opticRarity(extraOptic),
        attachmentType: extraOptic,
      });
    }

    const chestConsRoll = this.rng();
    const chestCons: ConsumableType =
      type === 'airdrop'
        ? 'adrenaline'
        : chestConsRoll < 0.45
          ? 'armor_plate'
          : chestConsRoll < 0.7
            ? 'stim'
            : chestConsRoll < 0.88
              ? 'medkit'
              : 'repair_kit';
    list.push({
      kind: 'consumable',
      name: CONSUMABLE_LABELS[chestCons],
      rarity: type === 'airdrop' || chestCons === 'adrenaline' ? 'epic' : 'rare',
      consumableType: chestCons,
      amount: chestCons === 'armor_plate' ? 2 : 1,
    });
    // Gancho Tático como coletável em baús/caixas.
    if (this.rng() < (type === 'airdrop' ? 0.6 : 0.25)) {
      list.push({
        kind: 'consumable',
        name: CONSUMABLE_LABELS.grapple,
        rarity: type === 'airdrop' ? 'legendary' : 'epic',
        consumableType: 'grapple',
        amount: 1,
      });
    }
    if (type === 'airdrop') {
      list.push({
        kind: 'consumable',
        name: CONSUMABLE_LABELS.extra_armor_vest,
        rarity: 'legendary',
        consumableType: 'extra_armor_vest',
        amount: 1,
      });
      list.push({
        kind: 'consumable',
        name: CONSUMABLE_LABELS.medkit,
        rarity: 'epic',
        consumableType: 'medkit',
        amount: 2,
      });
      list.push({
        kind: 'consumable',
        name: CONSUMABLE_LABELS.self_revive,
        rarity: 'legendary',
        consumableType: 'self_revive',
        amount: 1,
      });
    } else if (this.rng() < 0.6) {
      const gTypes: GrenadeType[] = ['frag', 'smoke', 'flashbang', 'molotov'];
      const gt = gTypes[Math.floor(this.rng() * gTypes.length)];
      list.push({
        kind: 'grenade',
        name: GRENADE_LABELS[gt],
        rarity: 'rare',
        grenadeType: gt,
        amount: 1,
      });
    }

    if (includeCash && (type === 'chest' || type === 'airdrop')) {
      const cashAmt = type === 'airdrop' ? AIRDROP_CASH_DROP : LOOTBOX_CASH_DROP;
      list.push({
        kind: 'cash',
        name: `R$ ${cashAmt}`,
        rarity: 'legendary',
        amount: cashAmt,
      });
    }

    return list;
  }

  public spawnRandomGroundItem(
    pos: THREE.Vector3,
    tier: 'medium' | 'high' | 'extreme' = 'medium',
    forceWeapon = false
  ): void {
    const roll = forceWeapon ? 0.1 : this.rng();
    const rarity = this.rarityForTier(tier);

    if (roll < 0.42) {
      const wId = LOOTABLE_WEAPON_IDS[Math.floor(this.rng() * LOOTABLE_WEAPON_IDS.length)];
      const wpn = createWeaponInstance(wId, rarity, [], this.nextDetId('wpn'));
      this.spawnWorldItem({
        kind: 'weapon',
        name: WEAPONS[wId].name,
        rarity,
        weapon: wpn,
        position: pos,
      });
    } else if (roll < 0.62) {
      const aTypes: AmmoType[] = ['9mm', '556', '762', '12g', '50cal', 'rocket', '40mm'];
      const at = aTypes[Math.floor(this.rng() * aTypes.length)];
      this.spawnWorldItem({
        kind: 'ammo',
        name: AMMO_LABELS[at],
        rarity: 'common',
        ammoType: at,
        amount: at === 'rocket' ? 3 : at === '40mm' ? 6 : at === '50cal' ? 10 : at === '12g' ? 12 : 30,
        position: pos,
      });
    } else if (roll < 0.80) {
      const cRoll = this.rng();
      const ct: ConsumableType =
        cRoll < 0.30
          ? 'armor_plate'
          : cRoll < 0.55
            ? 'bandage'
            : cRoll < 0.72
              ? 'stim'
              : cRoll < 0.85
                ? 'medkit'
                : cRoll < 0.93
                  ? 'adrenaline'
                  : 'repair_kit';
      this.spawnWorldItem({
        kind: 'consumable',
        name: CONSUMABLE_LABELS[ct],
        rarity: ct === 'adrenaline' ? 'epic' : ct === 'medkit' || ct === 'repair_kit' || ct === 'stim' ? 'rare' : 'common',
        consumableType: ct,
        amount: ct === 'bandage' ? 2 : 1,
        position: pos,
      });
    } else if (roll < 0.94) {
      // Miras (Red Dot, 2x, 3x, 4x, 6x, 8x) + acessórios táticos
      const isOptic = this.rng() < 0.58;
      const att: AttachmentType = isOptic
        ? this.pickGroundOptic(tier)
        : (['suppressor', 'extended_mag', 'grip', 'laser_tactical', 'tactical_stock'] as AttachmentType[])[
            Math.floor(this.rng() * 5)
          ];
      this.spawnWorldItem({
        kind: 'attachment',
        name: ATTACHMENT_LABELS[att],
        rarity: isOptic ? opticRarity(att) : 'rare',
        attachmentType: att,
        position: pos,
      });
    } else {
      const gTypes: GrenadeType[] = ['frag', 'smoke', 'flashbang', 'molotov'];
      const gt = gTypes[Math.floor(this.rng() * gTypes.length)];
      this.spawnWorldItem({
        kind: 'grenade',
        name: GRENADE_LABELS[gt],
        rarity: gt === 'molotov' ? 'epic' : 'rare',
        grenadeType: gt,
        amount: 1,
        position: pos,
      });
    }
  }

  public spawnWorldItem(spec: Omit<LootItem, 'id' | 'pickedUp' | 'mesh'>, customId?: string): LootItem {
    // Nunca permite que a faca tática (corpo a corpo permanente) apareça como item coletável no chão
    if (
      spec.kind === 'weapon' &&
      spec.weapon &&
      (spec.weapon.defId === 'combat_knife' || WEAPONS[spec.weapon.defId]?.category === 'melee')
    ) {
      const fallbackId = 'm4a1_carbine';
      spec = {
        ...spec,
        name: WEAPONS[fallbackId].name,
        weapon: createWeaponInstance(fallbackId, spec.rarity, [], this.nextDetId('wpn')),
      };
    }
    const id = customId || this.nextDetId('loot');
    if (customId) {
      const existing = this.items.find((x) => x.id === customId);
      if (existing) return existing;
    }
    const g = new THREE.Group();
    g.position.copy(spec.position);
    g.visible = !this.worldHidden;

    const ring = new THREE.Mesh(getSharedRingGeo(), getRingMat(spec.rarity));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.045;
    g.add(ring);

    if (spec.kind === 'weapon' && spec.weapon) {
      const wMesh = createWeaponMesh(spec.weapon.defId, spec.weapon.attachments);
      wMesh.position.y = 0.32;
      wMesh.rotation.z = Math.PI / 2;
      wMesh.userData.baseY = 0.32;
      g.add(wMesh);
    } else {
      const itemMesh = createLootItemMesh({
        kind: spec.kind as 'ammo' | 'consumable' | 'grenade' | 'attachment' | 'cash',
        ammoType: spec.ammoType,
        consumableType: spec.consumableType,
        grenadeType: spec.grenadeType,
        attachmentType: spec.attachmentType,
      });
      itemMesh.position.y = 0.16;
      itemMesh.scale.setScalar(1.08);
      itemMesh.userData.baseY = 0.16;
      g.add(itemMesh);
    }

    const disc = new THREE.Mesh(getSharedDiscGeo(), getDiscMat(spec.rarity));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.035;
    g.add(disc);

    this.scene.add(g);
    const item: LootItem = { ...spec, position: spec.position.clone(), id, pickedUp: false, mesh: g };
    this.items.push(item);
    return item;
  }

  /** Abre baú / airdrop / deathbox e espalha os itens ao redor */
  public openContainer(container: LootContainer): void {
    if (container.opened) return;
    container.opened = true;
    // A abertura é animada individualmente em update() pela tampa (userData.lid) deste baú.

    container.items.forEach((it, i) => {
      const ang = (i / Math.max(1, container.items.length)) * Math.PI * 2;
      const sx = container.position.x + Math.cos(ang) * 1.4;
      const sz = container.position.z + Math.sin(ang) * 1.4;
      const pos = new THREE.Vector3(
        sx,
        Math.max(container.position.y + 0.08, groundHeightAt(sx, sz) + 0.04),
        sz
      );
      this.spawnWorldItem({ ...it, position: pos }, `${container.id}_sub_${i}`);
    });
  }

  /**
   * Bot saqueia um baú/caixa de morte diretamente: o conteúdo é consumido na hora
   * (nada é espalhado no chão) e o dinheiro vai para o "bolso" acumulado do bot.
   */
  public botLootContainer(container: LootContainer): {
    cash: number;
    weaponDefId?: string;
    weaponRarity?: Rarity;
    armorPlates: number;
    bandages: number;
  } {
    const result = {
      cash: 0,
      weaponDefId: undefined as string | undefined,
      weaponRarity: undefined as Rarity | undefined,
      armorPlates: 0,
      bandages: 0,
    };
    if (container.opened) return result;
    container.opened = true;
    const rarityRank: Record<Rarity, number> = {
      common: 0,
      rare: 1,
      epic: 2,
      legendary: 3,
    };
    let bestRank = -1;
    for (let i = 0; i < container.items.length; i++) {
      const it = container.items[i];
      if (it.kind === 'cash') {
        result.cash += it.amount ?? 0;
      } else if (it.kind === 'weapon' && it.weapon) {
        const rank = rarityRank[it.rarity] ?? 0;
        if (rank > bestRank) {
          bestRank = rank;
          result.weaponDefId = it.weapon.defId;
          result.weaponRarity = it.rarity;
        }
      } else if (it.kind === 'consumable') {
        const amt = it.amount ?? 1;
        if (it.consumableType === 'armor_plate' || it.consumableType === 'extra_armor_vest') {
          result.armorPlates += amt;
        } else if (
          it.consumableType === 'bandage' ||
          it.consumableType === 'medkit' ||
          it.consumableType === 'stim' ||
          it.consumableType === 'adrenaline'
        ) {
          result.bandages += amt;
        }
      }
    }
    container.items = [];
    return result;
  }

  public openContainerById(containerId: string): void {
    const c = this.containers.find((x) => x.id === containerId);
    if (c && !c.opened) this.openContainer(c);
  }

  public claimItemById(itemId: string): void {
    const it = this.items.find((x) => x.id === itemId);
    if (it && !it.pickedUp) this.consumeItem(it);
  }

  /** Dispara um Airdrop dentro da zona segura */
  public spawnAirdrop(zoneCenter: THREE.Vector2, zoneRadius: number): void {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * Math.max(25, Math.min(780, zoneRadius * 0.55));
    const x = zoneCenter.x + Math.cos(a) * r;
    const z = zoneCenter.y + Math.sin(a) * r;

    const executeDrop = () => {
      const targetY = Math.max(WATER_LEVEL + 0.5, groundHeightAt(x, z));
      const startPos = new THREE.Vector3(x, targetY + 125, z);
      const container = this.spawnContainer('airdrop', 'legendary', startPos);

      const chuteAsset = getSharedChute();
      const chute = new THREE.Mesh(chuteAsset.geo, chuteAsset.mat);
      chute.position.y = 3.2;
      container.mesh.add(chute);

      this.activeAirdropFalls.push({ container, targetY, chute });
      this.audio?.playAirdropIncoming(startPos, this.lastPlayerPos);
    };

    if (this.onAirdropFlightNeeded) {
      this.onAirdropFlightNeeded(x, z, executeDrop);
    } else {
      executeDrop();
    }
  }

  /** Dispara um Airdrop comprado na Loja Tática exatamente na localização do jogador (sem dinheiro) */
  public spawnPurchasedAirdrop(x: number, z: number): void {
    const executeDrop = () => {
      const targetY = Math.max(WATER_LEVEL + 0.5, groundHeightAt(x, z));
      const startPos = new THREE.Vector3(x, targetY + 125, z);
      const items = this.generateContainerLoot('airdrop', 'legendary', false);
      const container = this.spawnContainer('airdrop', 'legendary', startPos, items);

      const chuteAsset = getSharedChute();
      const chute = new THREE.Mesh(chuteAsset.geo, chuteAsset.mat);
      chute.position.y = 3.2;
      container.mesh.add(chute);

      this.activeAirdropFalls.push({ container, targetY, chute });
      this.audio?.playAirdropIncoming(startPos, this.lastPlayerPos);
    };

    if (this.onAirdropFlightNeeded) {
      this.onAirdropFlightNeeded(x, z, executeDrop);
    } else {
      executeDrop();
    }
  }

  public spawnAirdropFromServer(id: string, x: number, z: number, weaponId: string): void {
    if (this.containers.some((c) => c.id === id)) return;
    const executeDrop = () => {
      const targetY = Math.max(WATER_LEVEL + 0.5, groundHeightAt(x, z));
      const def = WEAPONS[weaponId] || WEAPONS.hdr_anti_materiel;
      const optic: AttachmentType =
        def.category === 'sniper' ? 'optic_8x' : def.category === 'smg' ? 'optic_2x' : 'optic_3x';
      const wpn = createWeaponInstance(
        def.id,
        'legendary',
        [optic, 'suppressor', 'extended_mag', 'grip', 'tactical_stock'],
        `${id}_wpn`
      );
      const items: Omit<LootItem, 'id' | 'position' | 'pickedUp' | 'mesh'>[] = [
        { kind: 'weapon', name: def.name, rarity: 'legendary', weapon: wpn },
        {
          kind: 'ammo',
          name: AMMO_LABELS[def.ammoType],
          rarity: 'common',
          ammoType: def.ammoType,
          amount: def.category === 'launcher' ? (def.ammoType === 'rocket' ? 6 : 18) : def.category === 'sniper' ? 25 : 120,
        },
        {
          kind: 'consumable',
          name: CONSUMABLE_LABELS.extra_armor_vest,
          rarity: 'legendary',
          consumableType: 'extra_armor_vest',
          amount: 1,
        },
        { kind: 'consumable', name: CONSUMABLE_LABELS.medkit, rarity: 'epic', consumableType: 'medkit', amount: 2 },
        { kind: 'consumable', name: CONSUMABLE_LABELS.self_revive, rarity: 'legendary', consumableType: 'self_revive', amount: 1 },
        { kind: 'cash', name: `R$ ${AIRDROP_CASH_DROP}`, rarity: 'legendary', amount: AIRDROP_CASH_DROP },
      ];
      const startPos = new THREE.Vector3(x, targetY + 125, z);
      const container = this.spawnContainer('airdrop', 'legendary', startPos, items, id);
      const chuteAsset = getSharedChute();
      const chute = new THREE.Mesh(chuteAsset.geo, chuteAsset.mat);
      chute.position.y = 3.2;
      container.mesh.add(chute);
      this.activeAirdropFalls.push({ container, targetY, chute });
      this.audio?.playAirdropIncoming(startPos, this.lastPlayerPos);
    };

    if (this.onAirdropFlightNeeded) {
      this.onAirdropFlightNeeded(x, z, executeDrop);
    } else {
      executeDrop();
    }
  }

  /** Tenta pegar um item para o inventário do jogador (com troca inteligente de armas e miras óticas) */
  public tryPickupItem(
    item: LootItem,
    inv: PlayerInventory,
    dropOffset = true,
    localDropId = false
  ): { ok: boolean; msg: string; cashAdded?: number; weaponPicked?: boolean; droppedItem?: LootItem; buff?: 'speed' | 'jump' | 'aim' | 'dash' | 'quake' | 'steel' | 'pulse' | 'steam' } {
    if (item.pickedUp) return { ok: false, msg: '' };

    if (item.kind === 'cash') {
      const cashAmt = item.amount || LOOTBOX_CASH_DROP;
      this.consumeItem(item);
      return { ok: true, msg: `+R$ ${cashAmt}`, cashAdded: cashAmt };
    }

    if (item.kind === 'weapon' && item.weapon) {
      // Slot 3 (índice 2) é a Faca Tática permanente e nunca pode ser trocada!
      const emptyIdx = inv.weapons[0] === null ? 0 : inv.weapons[1] === null ? 1 : -1;
      let droppedWeaponItem: LootItem | undefined;
      if (emptyIdx !== -1) {
        inv.weapons[emptyIdx] = item.weapon;
        inv.activeSlot = emptyIdx as 0 | 1;
      } else {
        const replaceSlot: 0 | 1 = inv.activeSlot === 1 ? 1 : 0;
        const old = inv.weapons[replaceSlot];
        inv.weapons[replaceSlot] = item.weapon;
        inv.activeSlot = replaceSlot;
        if (old && dropOffset) {
          const dropPos = item.position.clone();
          const minGroundY = Math.max(WATER_LEVEL + 0.05, groundHeightAt(dropPos.x, dropPos.z) + 0.04);
          if (dropPos.y < minGroundY) dropPos.y = minGroundY;
          const preservedOld: WeaponInstance = {
            ...old,
            attachments: [...old.attachments],
          };
          const oldDef = WEAPONS[preservedOld.defId];
          const customDropId = localDropId ? `drop_${Date.now()}_${this.nextDetId('drop')}` : undefined;
          const dropped = this.spawnWorldItem(
            {
              kind: 'weapon',
              name: oldDef ? oldDef.name : preservedOld.defId,
              rarity: preservedOld.rarity,
              weapon: preservedOld,
              position: dropPos,
              dropProtectedUntilMs: performance.now() + 12000,
            },
            customDropId
          );
          if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
          droppedWeaponItem = dropped;
        }
      }
      this.consumeItem(item);
      return { ok: true, msg: `Equipado: ${item.name}`, weaponPicked: true, droppedItem: droppedWeaponItem };
    }

    if (computeInventoryWeight(inv) >= inv.maxWeight) {
      return { ok: false, msg: 'Mochila cheia!' };
    }

    if (item.kind === 'ammo' && item.ammoType && item.amount) {
      inv.ammo[item.ammoType] += item.amount;
      this.consumeItem(item);
      return { ok: true, msg: `+${item.amount} ${item.name}` };
    }

    if (item.kind === 'consumable' && item.consumableType) {
      const bossAbilityKeys: ConsumableType[] = ['boss_speed', 'boss_jump', 'boss_aim', 'boss_dash', 'boss_quake', 'boss_steel', 'boss_pulse', 'boss_steam'];
      if (bossAbilityKeys.includes(item.consumableType)) {
        const otherBossActive = bossAbilityKeys
          .filter((k) => k !== item.consumableType)
          .some((k) => (inv.consumables[k] || 0) > 0);
        if (otherBossActive) {
          return { ok: false, msg: 'Já possui uma habilidade. Descarte-a primeiro!' };
        }
        this.consumeItem(item);
        const bossBuffByKey: Record<string, import('../types').BossBuff> = {
          boss_speed: 'speed',
          boss_jump: 'jump',
          boss_aim: 'aim',
          boss_dash: 'dash',
          boss_quake: 'quake',
          boss_steel: 'steel',
          boss_pulse: 'pulse',
          boss_steam: 'steam',
        };
        const bossMsgByKey: Record<string, string> = {
          boss_speed: 'Velocidade do Guardião obtida!',
          boss_jump: 'Super Pulo do Guardião obtido!',
          boss_aim: 'Mira Forte do Pé Grande obtida!',
          boss_dash: 'Dash do Pé Grande obtido!',
          boss_quake: 'Pisada Sísmica do Touro Colossal obtida!',
          boss_steel: 'Pele de Aço do Touro Colossal obtida!',
          boss_pulse: 'Descarga do Golem obtida!',
          boss_steam: 'Jato de Vapor do Golem obtido!',
        };
        const buff = bossBuffByKey[item.consumableType];
        const msg = bossMsgByKey[item.consumableType];
        return { ok: true, msg, buff };
      }
      if (item.consumableType === 'grapple') {
        this.consumeItem(item);
        return { ok: true, msg: 'Gancho Tático obtido!' };
      }
      const amt = item.amount || 1;
      inv.consumables[item.consumableType] += amt;
      this.consumeItem(item);
      return { ok: true, msg: `+${amt} ${item.name}` };
    }

    if (item.kind === 'grenade' && item.grenadeType) {
      const amt = item.amount || 1;
      const total =
        inv.grenades.frag +
        inv.grenades.smoke +
        inv.grenades.flashbang +
        inv.grenades.molotov;
      const space = 5 - total;
      if (space <= 0) {
        return { ok: false, msg: 'Mochila de granadas cheia (máx. 5)' };
      }
      const pick = Math.min(amt, space);
      inv.grenades[item.grenadeType] += pick;
      if (pick >= amt) {
        this.consumeItem(item);
      } else {
        item.amount = amt - pick;
      }
      return { ok: true, msg: `+${pick} ${item.name}` };
    }

    if (item.kind === 'attachment' && item.attachmentType) {
      let activeWpn = inv.weapons[inv.activeSlot];
      if (!activeWpn || WEAPONS[activeWpn.defId]?.category === 'melee') {
        // Se estiver com a faca na mão, tenta acoplar na arma primária/secundária disponível
        activeWpn = inv.weapons[0] || inv.weapons[1];
      }
      if (!activeWpn || WEAPONS[activeWpn.defId]?.category === 'melee') {
        return { ok: false, msg: 'Sem arma de fogo equipada!' };
      }

      if (isOpticAttachment(item.attachmentType)) {
        if (activeWpn.attachments.includes(item.attachmentType)) {
          return { ok: false, msg: 'Mira já instalada!' };
        }
        const prevOptic = activeWpn.attachments.find((a) => isOpticAttachment(a));
        let droppedOpticItem: LootItem | undefined;
        if (prevOptic) {
          activeWpn.attachments = activeWpn.attachments.filter((a) => !isOpticAttachment(a));
          if (dropOffset) {
            const dropPos = item.position.clone();
            const minGroundY = Math.max(WATER_LEVEL + 0.05, groundHeightAt(dropPos.x, dropPos.z) + 0.04);
            if (dropPos.y < minGroundY) dropPos.y = minGroundY;
            const customDropId = localDropId ? `drop_${Date.now()}_${this.nextDetId('drop')}` : undefined;
            const dropped = this.spawnWorldItem(
              {
                kind: 'attachment',
                name: ATTACHMENT_LABELS[prevOptic],
                rarity: opticRarity(prevOptic),
                attachmentType: prevOptic,
                position: dropPos,
                dropProtectedUntilMs: performance.now() + 12000,
              },
              customDropId
            );
            if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
            droppedOpticItem = dropped;
          }
        }
        activeWpn.attachments.push(item.attachmentType);
        this.consumeItem(item);
        return {
          ok: true,
          msg: prevOptic
            ? `Mira trocada: ${item.name}`
            : `Acoplada: ${item.name}`,
          droppedItem: droppedOpticItem,
        };
      }

      if (!activeWpn.attachments.includes(item.attachmentType)) {
        activeWpn.attachments.push(item.attachmentType);
        this.consumeItem(item);
        return { ok: true, msg: `Acoplado: ${item.name}` };
      }
      return { ok: false, msg: 'Acessório já instalado!' };
    }

    return { ok: false, msg: '' };
  }

  /** Transfere mira/acessório entre Slot 1 e Slot 2 na Mochila Tática */
  public transferAttachment(
    inv: PlayerInventory,
    fromSlot: 0 | 1,
    att: AttachmentType
  ): { ok: boolean; msg: string } {
    const toSlot: 0 | 1 = fromSlot === 0 ? 1 : 0;
    const src = inv.weapons[fromSlot];
    const dst = inv.weapons[toSlot];
    if (!src || !dst) return { ok: false, msg: 'Precisa de duas armas equipadas' };
    if (!src.attachments.includes(att)) return { ok: false, msg: 'Acessório não encontrado' };

    if (isOpticAttachment(att)) {
      if (dst.attachments.includes(att)) return { ok: false, msg: 'Arma destino já possui essa mira' };
      const dstPrevOptic = dst.attachments.find((a) => isOpticAttachment(a));
      src.attachments = src.attachments.filter((a) => a !== att);
      if (dstPrevOptic) {
        dst.attachments = dst.attachments.filter((a) => a !== dstPrevOptic);
        src.attachments.push(dstPrevOptic);
      }
      dst.attachments.push(att);
      return { ok: true, msg: `Mira transferida para Slot ${toSlot + 1}` };
    }

    if (dst.attachments.includes(att)) return { ok: false, msg: 'Arma destino já possui o acessório' };
    src.attachments = src.attachments.filter((a) => a !== att);
    dst.attachments.push(att);
    return { ok: true, msg: `Transferido para Slot ${toSlot + 1}` };
  }

  /** Troca as armas entre Slot 1 e Slot 2 na Mochila Tática */
  public swapWeaponSlots(inv: PlayerInventory): { ok: boolean; msg: string } {
    const w0 = inv.weapons[0];
    const w1 = inv.weapons[1];
    if (!w0 && !w1) return { ok: false, msg: 'Nenhuma arma equipada' };
    inv.weapons[0] = w1;
    inv.weapons[1] = w0;
    if (inv.activeSlot === 0) {
      inv.activeSlot = 1;
    } else if (inv.activeSlot === 1) {
      inv.activeSlot = 0;
    }
    return { ok: true, msg: 'Slots 1 e 2 reorganizados' };
  }

  /** Joga uma arma de fogo do Slot 1 ou Slot 2 no chão */
  public dropWeaponSlot(
    inv: PlayerInventory,
    slot: 0 | 1,
    dropPos: THREE.Vector3
  ): { ok: boolean; msg: string; droppedItem?: LootItem } {
    const wpn = inv.weapons[slot];
    if (!wpn || wpn.defId === 'combat_knife' || WEAPONS[wpn.defId]?.category === 'melee') {
      return { ok: false, msg: 'Não é possível descartar este slot' };
    }
    const def = WEAPONS[wpn.defId];
    inv.weapons[slot] = null;
    if (inv.activeSlot === slot) {
      const otherSlot: 0 | 1 = slot === 0 ? 1 : 0;
      inv.activeSlot = inv.weapons[otherSlot] ? otherSlot : 2;
    }
    const customDropId = `drop_${Date.now()}_${this.nextDetId('drop')}`;
    const dropped = this.spawnWorldItem(
      {
        kind: 'weapon',
        name: def ? def.name : wpn.defId,
        rarity: wpn.rarity,
        weapon: { ...wpn, attachments: [...wpn.attachments] },
        position: dropPos.clone(),
        dropProtectedUntilMs: performance.now() + 12000,
      },
      customDropId
    );
    if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
    return { ok: true, msg: `Descartado: ${def ? def.name : wpn.defId}`, droppedItem: dropped };
  }

  /** Joga uma mira ou acessório de uma arma equipada no chão */
  public dropAttachment(
    inv: PlayerInventory,
    slot: 0 | 1,
    att: AttachmentType,
    dropPos: THREE.Vector3
  ): { ok: boolean; msg: string; droppedItem?: LootItem } {
    const wpn = inv.weapons[slot];
    if (!wpn || !wpn.attachments.includes(att)) {
      return { ok: false, msg: 'Acessório não encontrado' };
    }
    wpn.attachments = wpn.attachments.filter((a) => a !== att);
    const label = ATTACHMENT_LABELS[att] || att;
    const customDropId = `drop_${Date.now()}_${this.nextDetId('drop')}`;
    const dropped = this.spawnWorldItem(
      {
        kind: 'attachment',
        name: label,
        rarity: isOpticAttachment(att) ? opticRarity(att) : 'rare',
        attachmentType: att,
        position: dropPos.clone(),
        dropProtectedUntilMs: performance.now() + 12000,
      },
      customDropId
    );
    if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
    return { ok: true, msg: `Descartado: ${label}`, droppedItem: dropped };
  }

  /** Joga consumível da mochila no chão */
  public dropConsumable(
    inv: PlayerInventory,
    kind: ConsumableType,
    amount: number,
    dropPos: THREE.Vector3
  ): { ok: boolean; msg: string; droppedItem?: LootItem } {
    const current = inv.consumables[kind] || 0;
    if (current <= 0) return { ok: false, msg: 'Item esgotado' };
    const dropAmt = Math.max(1, Math.min(current, amount));
    inv.consumables[kind] = current - dropAmt;
    const rarity: Rarity =
      kind === 'extra_armor_vest' || kind === 'self_revive'
        ? 'legendary'
        : kind === 'adrenaline'
          ? 'epic'
          : kind === 'medkit' || kind === 'repair_kit' || kind === 'stim'
            ? 'rare'
            : 'common';
    const customDropId = `drop_${Date.now()}_${this.nextDetId('drop')}`;
    const dropped = this.spawnWorldItem(
      {
        kind: 'consumable',
        name: CONSUMABLE_LABELS[kind],
        rarity,
        consumableType: kind,
        amount: dropAmt,
        position: dropPos.clone(),
        dropProtectedUntilMs: performance.now() + 12000,
      },
      customDropId
    );
    if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
    return { ok: true, msg: `Descartado: ${dropAmt}x ${CONSUMABLE_LABELS[kind]}`, droppedItem: dropped };
  }

  /** Joga granada da mochila no chão */
  public dropGrenade(
    inv: PlayerInventory,
    kind: GrenadeType,
    amount: number,
    dropPos: THREE.Vector3
  ): { ok: boolean; msg: string; droppedItem?: LootItem } {
    const current = inv.grenades[kind] || 0;
    if (current <= 0) return { ok: false, msg: 'Sem granadas deste tipo' };
    const dropAmt = Math.max(1, Math.min(current, amount));
    inv.grenades[kind] = current - dropAmt;
    const customDropId = `drop_${Date.now()}_${this.nextDetId('drop')}`;
    const dropped = this.spawnWorldItem(
      {
        kind: 'grenade',
        name: GRENADE_LABELS[kind],
        rarity: kind === 'molotov' ? 'epic' : 'rare',
        grenadeType: kind,
        amount: dropAmt,
        position: dropPos.clone(),
        dropProtectedUntilMs: performance.now() + 12000,
      },
      customDropId
    );
    if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
    return { ok: true, msg: `Descartado: ${dropAmt}x ${GRENADE_LABELS[kind]}`, droppedItem: dropped };
  }

  /** Joga munição da mochila no chão */
  public dropAmmo(
    inv: PlayerInventory,
    ammoType: AmmoType,
    amount: number,
    dropPos: THREE.Vector3
  ): { ok: boolean; msg: string; droppedItem?: LootItem } {
    const current = inv.ammo[ammoType] || 0;
    if (current <= 0) return { ok: false, msg: 'Sem munição deste calibre' };
    const dropAmt = Math.max(1, Math.min(current, amount));
    inv.ammo[ammoType] = current - dropAmt;
    const customDropId = `drop_${Date.now()}_${this.nextDetId('drop')}`;
    const dropped = this.spawnWorldItem(
      {
        kind: 'ammo',
        name: AMMO_LABELS[ammoType],
        rarity: 'common',
        ammoType,
        amount: dropAmt,
        position: dropPos.clone(),
        dropProtectedUntilMs: performance.now() + 12000,
      },
      customDropId
    );
    if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
    return { ok: true, msg: `Descartado: ${dropAmt} ${AMMO_LABELS[ammoType]}`, droppedItem: dropped };
  }

  /** Joga dinheiro do jogador no chão (vira um item de saque). */
  public dropCash(
    cash: number,
    amount: number,
    dropPos: THREE.Vector3
  ): { ok: boolean; msg: string; droppedItem?: LootItem; droppedAmount?: number } {
    const current = Math.max(0, Math.floor(cash));
    if (current <= 0) return { ok: false, msg: 'Sem dinheiro para dropar' };
    const dropAmt = Math.max(1, Math.min(current, Math.floor(amount)));
    const customDropId = `drop_${Date.now()}_${this.nextDetId('drop')}`;
    const dropped = this.spawnWorldItem(
      {
        kind: 'cash',
        name: `R$ ${dropAmt.toLocaleString('pt-BR')}`,
        rarity: dropAmt >= 2000 ? 'legendary' : dropAmt >= 1000 ? 'epic' : dropAmt >= 400 ? 'rare' : 'common',
        amount: dropAmt,
        position: dropPos.clone(),
        dropProtectedUntilMs: performance.now() + 12000,
      },
      customDropId
    );
    if (dropped.mesh) dropped.mesh.visible = !this.worldHidden;
    return {
      ok: true,
      msg: `Descartado: R$ ${dropAmt.toLocaleString('pt-BR')}`,
      droppedItem: dropped,
      droppedAmount: dropAmt,
    };
  }

  public consumeItem(item: LootItem): void {
    item.pickedUp = true;
    if (item.mesh) {
      this.scene.remove(item.mesh);
    }
  }

  public update(
    delta: number,
    elapsed: number,
    zoneCenter: THREE.Vector2,
    zoneRadius: number,
    autoAirdrops = true,
    playerPos?: THREE.Vector3
  ): void {
    if (this.worldHidden) return;
    this.lastPlayerPos = playerPos;
    // Itens temporários (ex.: Carne com Osso) somem do chão ao expirar.
    const nowMs = performance.now();
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (it.pickedUp || it.expiresAtMs === undefined) continue;
      if (nowMs >= it.expiresAtMs) {
        if (it.mesh) this.scene.remove(it.mesh);
        this.items.splice(i, 1);
      }
    }
    if (autoAirdrops) {
      this.airdropTimer -= delta;
      if (this.airdropTimer <= 0 && zoneRadius > 90 && this.airdropsSpawned < 5) {
        this.airdropTimer = 95;
        this.airdropsSpawned++;
        this.spawnAirdrop(zoneCenter, zoneRadius);
      }
    }

    let nearestDropPos: THREE.Vector3 | undefined;
    let nearestDropDistSq = Infinity;
    for (let i = this.activeAirdropFalls.length - 1; i >= 0; i--) {
      const af = this.activeAirdropFalls[i];
      af.container.position.y -= 13 * delta;
      af.container.mesh.position.copy(af.container.position);
      if (Math.random() < delta * 6) {
        this.particles.spawnSmokeCloud(af.container.position, 0xef4444, 1.4);
      }
      if (af.container.position.y <= af.targetY) {
        af.container.position.y = af.targetY;
        af.container.mesh.position.y = af.targetY;
        af.container.mesh.remove(af.chute);
        this.particles.spawnSmokeCloud(af.container.position, 0xef4444, 15);
        this.audio?.playAirdropLanded(af.container.position, playerPos);
        this.activeAirdropFalls.splice(i, 1);
      } else if (playerPos) {
        const dSq = af.container.position.distanceToSquared(playerPos);
        if (dSq < nearestDropDistSq) {
          nearestDropDistSq = dSq;
          nearestDropPos = af.container.position;
        }
      } else if (!nearestDropPos) {
        nearestDropPos = af.container.position;
      }
    }
    this.audio?.updateAirdropDescent(Boolean(nearestDropPos), nearestDropPos, playerPos, delta);

    // Distance culling em baús (airdrops continuam visíveis de longe)
    if (playerPos) {
      const cCullSq = 72 * 72;
      for (let i = 0; i < this.containers.length; i++) {
        const c = this.containers[i];
        if (c.type === 'airdrop') {
          c.mesh.visible = true;
          continue;
        }
        const dx = c.position.x - playerPos.x;
        const dz = c.position.z - playerPos.z;
        c.mesh.visible = dx * dx + dz * dz < cCullSq;
        // Animação de tampa individual (só roda enquanto o baú está na tela e aberto)
        const lid = c.mesh.userData.lid as THREE.Object3D | undefined;
        if (lid) {
          const target = c.opened ? -1.95 : 0;
          if (Math.abs(lid.rotation.x - target) > 0.002) {
            const step = c.opened ? Math.min(1, delta * 8) : 1;
            lid.rotation.x += (target - lid.rotation.x) * step;
          }
        }
      }
    }

    // Distance culling + rotação apenas nos itens dentro de 40m (ganho alto de FPS)
    const cullDistSq = 44 * 44;
    const spinDistSq = 30 * 30;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.pickedUp || !it.mesh) continue;
      let dSq = 0;
      if (playerPos) {
        const dx = it.position.x - playerPos.x;
        const dz = it.position.z - playerPos.z;
        dSq = dx * dx + dz * dz;
        const vis = dSq < cullDistSq;
        if (it.mesh.visible !== vis) setSubtreeVisible(it.mesh, vis);
        if (!vis) continue;
      }
      if (dSq < spinDistSq && it.mesh.children[1]) {
        const obj = it.mesh.children[1];
        obj.rotation.y = elapsed * 1.45 + i;
        const baseY = typeof obj.userData.baseY === 'number' ? obj.userData.baseY : 0.22;
        obj.position.y = baseY + Math.sin(elapsed * 2.5 + i) * 0.045;
      }
    }
  }
}

void OPTIC_ATTACHMENT_LIST;

