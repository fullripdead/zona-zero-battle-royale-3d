import * as THREE from 'three';
import {
  AMMO_LABELS,
  ATTACHMENT_LABELS,
  CONSUMABLE_LABELS,
  WEAPONS,
} from '../constants';
import { AttachmentType, AmmoType, ConsumableType } from '../types';
import { MapWorld } from './MapBuilder';
import { groundHeightAt } from './Terrain';

export type ShopItemKind = 'weapon' | 'attachment' | 'consumable' | 'ammo';

export interface ShopStockItem {
  /** Id único dentro da loja (usado para comprar). */
  id: string;
  kind: ShopItemKind;
  label: string;
  sub: string;
  /** Id real de arma/acessório/consumível/calibre. */
  payload: string;
  amount: number;
  price: number;
}

export interface ShopPoint {
  id: string;
  name: string;
  x: number;
  z: number;
  /** 10 itens; cada loja tem um estoque diferente das outras. */
  stock: ShopStockItem[];
}

/** Armas vendidas em loja: nada de arma exclusiva de drop aéreo. */
const WEAPON_POOL = Object.keys(WEAPONS).filter((id) => {
  const def = WEAPONS[id];
  if (!def || def.category === 'melee') return false;
  const anyDef = def as unknown as { dropOnly?: boolean; airdropOnly?: boolean; crateOnly?: boolean };
  if (anyDef.dropOnly || anyDef.airdropOnly || anyDef.crateOnly) return false;
  // Armas lendárias ficam só no drop/mundo.
  return (def as unknown as { rarity?: string }).rarity !== 'legendary';
});

const ATTACHMENT_POOL: AttachmentType[] = [
  'optic_reddot',
  'optic_2x',
  'optic_4x',
  'suppressor',
  'extended_mag',
  'grip',
  'laser_tactical',
  'tactical_stock',
];

const CONSUMABLE_POOL: ConsumableType[] = [
  'medkit',
  'bandage',
  'armor_plate',
  'extra_armor_vest',
  'adrenaline',
];

const AMMO_POOL: AmmoType[] = ['556', '762', '9mm', '12g', '50cal', 'rocket', '40mm'];

function pick<T>(pool: T[], index: number): T {
  return pool[index % pool.length];
}

function buildStock(shopIndex: number): ShopStockItem[] {
  const stock: ShopStockItem[] = [];

  // 2 armas
  for (let i = 0; i < 2; i++) {
    const id = pick(WEAPON_POOL, shopIndex * 3 + i);
    const def = WEAPONS[id];
    if (!def) continue;
    stock.push({
      id: `w_${id}`,
      kind: 'weapon',
      label: def.name,
      sub: `Arma · ${def.category.toUpperCase()}`,
      payload: id,
      amount: 1,
      price: def.category === 'launcher' ? 3200 : 900 + ((shopIndex + i * 2) % 5) * 220,
    });
  }

  // 3 acessórios
  for (let i = 0; i < 3; i++) {
    const att = pick(ATTACHMENT_POOL, shopIndex * 2 + i);
    stock.push({
      id: `a_${att}`,
      kind: 'attachment',
      label: ATTACHMENT_LABELS[att] || att,
      sub: 'Acessório de arma',
      payload: att,
      amount: 1,
      price: 260 + ((shopIndex + i) % 4) * 90,
    });
  }

  // 3 cura/placa
  for (let i = 0; i < 3; i++) {
    const cons = pick(CONSUMABLE_POOL, shopIndex + i);
    const isPlate = cons === 'armor_plate' || cons === 'extra_armor_vest';
    stock.push({
      id: `c_${cons}`,
      kind: 'consumable',
      label: CONSUMABLE_LABELS[cons] || cons,
      sub: isPlate ? 'Blindagem' : 'Cura',
      payload: cons,
      amount: cons === 'bandage' ? 3 : 1,
      price: isPlate ? 220 : cons === 'medkit' ? 180 : 90,
    });
  }

  // 2 calibres
  for (let i = 0; i < 2; i++) {
    const ammo = pick(AMMO_POOL, shopIndex * 2 + i);
    stock.push({
      id: `m_${ammo}`,
      kind: 'ammo',
      label: AMMO_LABELS[ammo] || ammo,
      sub: 'Munição',
      payload: ammo,
      amount: ammo === 'rocket' ? 3 : ammo === '40mm' ? 6 : ammo === '50cal' ? 15 : ammo === '12g' ? 24 : 60,
      price: ammo === 'rocket' ? 420 : ammo === '40mm' ? 300 : ammo === '50cal' ? 260 : 140,
    });
  }

  return stock;
}

const SHOP_SPOTS: [string, number, number][] = [
  ['Loja do Pátio', 300, -260],
  ['Mercado do Porto', 680, 420],
  ['Depósito da Montanha', 760, -620],
  ['Loja Central', 260, 120],
  ['Posto Militar', -480, -360],
  ['Galpão Industrial', 480, -360],
  ['Loja da Floresta', -520, 360],
  ['Empório do Campo', 40, 620],
];

export const SHOPS: ShopPoint[] = SHOP_SPOTS.map(([name, x, z], i) => ({
  id: `shop_${i}`,
  name,
  x,
  z,
  stock: buildStock(i),
}));

export function getShopById(id: string): ShopPoint | null {
  return SHOPS.find((s) => s.id === id) || null;
}

/** Quiosques visíveis no mapa com placa luminosa âmbar. */
export function buildShopMarkers(scene: THREE.Scene, world: MapWorld): THREE.Group {
  const root = new THREE.Group();
  root.name = 'shops';
  scene.add(root);
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: 0.78, metalness: 0.18 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1f2630, roughness: 0.65, metalness: 0.35 });
  const awningMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xb45309, emissiveIntensity: 0.9, roughness: 0.55 });
  const counterMat = new THREE.MeshStandardMaterial({ color: 0x6b4f2a, roughness: 0.7, metalness: 0.05 });
  const signMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xf59e0b, emissiveIntensity: 1.35, roughness: 0.4 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
  for (const shop of SHOPS) {
    const y = groundHeightAt(shop.x, shop.z);
    const g = new THREE.Group();
    g.position.set(shop.x, y, shop.z);

    // Plataforma/base
    const base = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.22, 3.2), wallMat);
    base.position.y = 0.11;
    base.receiveShadow = true;
    base.castShadow = true;
    g.add(base);

    // Paredes laterais e fundo (loja aberta na frente)
    const back = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.4, 0.22), wallMat);
    back.position.set(0, 1.31, -1.49);
    back.castShadow = true;
    back.receiveShadow = true;
    g.add(back);
    const left = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.4, 3.2), wallMat);
    left.position.set(-2.09, 1.31, 0);
    left.castShadow = true;
    left.receiveShadow = true;
    g.add(left);
    const right = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.4, 3.2), wallMat);
    right.position.set(2.09, 1.31, 0);
    right.castShadow = true;
    right.receiveShadow = true;
    g.add(right);

    // Telhado
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.2, 3.6), roofMat);
    roof.position.set(0, 2.55, 0);
    roof.castShadow = true;
    roof.receiveShadow = true;
    g.add(roof);

    // Toldo frontal (amarelo)
    const awning = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.12, 1.5), awningMat);
    awning.position.set(0, 2.15, 1.05);
    awning.rotation.x = -0.18;
    awning.castShadow = true;
    g.add(awning);

    // Balcão interno
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.95, 0.7), counterMat);
    counter.position.set(0, 0.59, 0.25);
    counter.castShadow = true;
    counter.receiveShadow = true;
    g.add(counter);

    // Placa luminosa frontal
    const sign = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.5, 0.16), signMat);
    sign.position.set(0, 2.85, 1.35);
    g.add(sign);
    const signBack = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.5, 0.16), signMat);
    signBack.position.set(0, 2.85, -1.35);
    g.add(signBack);

    // Símbolo R$ (dois pequenos planos luminosos)
    const r1 = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), glowMat);
    r1.position.set(-0.55, 2.85, 1.44);
    g.add(r1);
    const r2 = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), glowMat);
    r2.position.set(0.55, 2.85, 1.44);
    g.add(r2);

    root.add(g);
    world.addCollider({
      minX: shop.x - 2.2,
      maxX: shop.x + 2.2,
      minZ: shop.z - 1.6,
      maxZ: shop.z + 1.6,
      minY: y,
      maxY: y + 2.6,
      surface: 'metal',
      vaultable: false,
      blocksBullets: true,
    });
  }
  return root;
}
