import * as THREE from 'three';

/**
 * "Limbo": grupo que NUNCA é adicionado à cena. Objetos escondidos vão para cá,
 * então o Three.js deixa de percorrer a subárvore inteira a cada frame.
 */
const limbo = new THREE.Group();
limbo.name = '__zz_limbo';

/**
 * Liga/desliga um subgrafo inteiro da cena.
 *
 * No Three.js `visible = false` só evita o desenho: `updateMatrixWorld()` continua
 * descendo por TODOS os filhos a cada frame. Num Battle Royale isso são milhares
 * de nós (149 operadores × ~47 malhas + 607 itens de loot × ~10 malhas) gastando
 * ~6 ms de CPU por frame em desktop — e muito mais em celular, onde esse traversal
 * sozinho derrubava o FPS para ~20.
 *
 * Aqui o objeto é realmente removido do grafo quando fica invisível e devolvido ao
 * pai original quando volta a aparecer. Nenhum custo de traversal, e a matriz é
 * recomposta uma única vez no retorno.
 */
/** Verdadeiro quando o objeto já está estacionado no limbo (fora do grafo da cena). */
export function isSubtreeParked(obj: THREE.Object3D): boolean {
  return obj.parent === limbo;
}

export function setSubtreeVisible(obj: THREE.Object3D, visible: boolean): void {
  if (visible) {
    const home = obj.userData.__zzHome as THREE.Object3D | undefined;
    if (home && obj.parent === limbo) {
      home.add(obj);
      delete obj.userData.__zzHome;
    }
    obj.visible = true;
    obj.updateMatrixWorld(true);
    return;
  }

  obj.visible = false;
  if (obj.parent && obj.parent !== limbo) {
    obj.userData.__zzHome = obj.parent;
    limbo.add(obj);
  }
}
