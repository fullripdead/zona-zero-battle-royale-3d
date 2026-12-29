import * as THREE from 'three';

/** Libera textura uma única vez (set evita dispose duplicado em materiais compartilhados). */
export function disposeTexture(texture: THREE.Texture | null | undefined, seen?: Set<THREE.Texture>): void {
  if (!texture) return;
  if (seen) {
    if (seen.has(texture)) return;
    seen.add(texture);
  }
  texture.dispose();
}

function disposeMaterial(material: THREE.Material, seenTextures: Set<THREE.Texture>): void {
  const record = material as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (!value) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && (item as THREE.Texture).isTexture) {
          disposeTexture(item as THREE.Texture, seenTextures);
        }
      }
    } else if ((value as THREE.Texture).isTexture) {
      disposeTexture(value as THREE.Texture, seenTextures);
    }
  }
  material.dispose();
}

/**
 * Percorre um objeto 3D e libera geometrias, materiais, texturas e esqueletos.
 * Remove também o objeto da cena para não deixar referências penduradas.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh & { skeleton?: THREE.Skeleton };
    if (mesh.geometry && !geometries.has(mesh.geometry)) {
      geometries.add(mesh.geometry);
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m) materials.add(m);
      }
    } else if (mat) {
      materials.add(mat);
    }
    if (mesh.skeleton) skeletons.add(mesh.skeleton);
  });

  for (const geo of geometries) geo.dispose();
  for (const mat of materials) disposeMaterial(mat, textures);
  for (const skeleton of skeletons) {
    const skel = skeleton as THREE.Skeleton & { dispose?: () => void };
    skel.dispose?.();
  }
  root.removeFromParent();
  root.clear?.();
}
