import * as THREE from 'three';

/**
 * Modelo 3D detalhado da Bomba Nuclear Tática (ogiva ogival + faixas de perigo + aletas estabilizadoras + propulsor).
 */
export function createNuclearBombModel(): {
  group: THREE.Group;
  thrusterFlame: THREE.Mesh;
  dispose: () => void;
} {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.72,
    roughness: 0.28,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xb45309,
    emissiveIntensity: 0.35,
    metalness: 0.35,
    roughness: 0.45,
  });
  const finMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.65,
    roughness: 0.35,
  });
  const tipMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0x991b1b,
    emissiveIntensity: 0.55,
    metalness: 0.5,
    roughness: 0.3,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.92,
  });

  // Corpo principal (apontando para baixo -Y)
  const bodyGeo = new THREE.CylinderGeometry(0.75, 0.78, 4.4, 16);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);

  // Ogiva frontal (-Y)
  const noseGeo = new THREE.ConeGeometry(0.78, 2.2, 16);
  noseGeo.rotateX(Math.PI);
  const nose = new THREE.Mesh(noseGeo, tipMat);
  nose.position.y = -3.3;
  group.add(nose);

  // Faixas amarelas de alerta nuclear
  const bandGeo = new THREE.CylinderGeometry(0.81, 0.81, 0.34, 16);
  const band1 = new THREE.Mesh(bandGeo, hazardMat);
  band1.position.y = -1.35;
  const band2 = new THREE.Mesh(bandGeo, hazardMat);
  band2.position.y = 0.85;
  group.add(band1, band2);

  // 4 aletas estabilizadoras na cauda (+Y)
  const finGeo = new THREE.BoxGeometry(0.12, 1.55, 1.3);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(finGeo, finMat);
    const angle = (i * Math.PI) / 2;
    fin.position.set(Math.sin(angle) * 0.85, 1.55, Math.cos(angle) * 0.85);
    fin.rotation.y = angle;
    group.add(fin);
  }

  // Chama do propulsor traseiro (+Y) + rastro luminoso de queda
  const flameGeo = new THREE.ConeGeometry(0.75, 4.8, 12);
  const thrusterFlame = new THREE.Mesh(flameGeo, flameMat);
  thrusterFlame.position.y = 4.55;
  group.add(thrusterFlame);

  const trailGeo = new THREE.CylinderGeometry(0.18, 0.85, 22, 10, 1, true);
  const trailMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const trail = new THREE.Mesh(trailGeo, trailMat);
  trail.position.y = 14.5;
  group.add(trail);

  const warheadLight = new THREE.PointLight(0xfb923c, 12, 160, 1.2);
  warheadLight.position.y = 2.0;
  group.add(warheadLight);

  const dispose = () => {
    bodyGeo.dispose();
    noseGeo.dispose();
    bandGeo.dispose();
    finGeo.dispose();
    flameGeo.dispose();
    trailGeo.dispose();
    bodyMat.dispose();
    hazardMat.dispose();
    finMat.dispose();
    tipMat.dispose();
    flameMat.dispose();
    trailMat.dispose();
  };

  return { group, thrusterFlame, dispose };
}

export interface NukeBlastController {
  group: THREE.Group;
  update: (blastElapsed: number) => void;
  dispose: () => void;
}

/**
 * Efeito 3D completo de explosão nuclear: bola de fogo incandescente, onda de choque expansiva
 * varrendo o terreno, haste de fogo ascendente e cogumelo nuclear gigantesco.
 */
export function createNukeBlastEffect(origin: THREE.Vector3): NukeBlastController {
  const group = new THREE.Group();
  group.position.copy(origin);

  const fireballGeo = new THREE.SphereGeometry(1, 28, 20);
  const fireballMat = new THREE.MeshBasicMaterial({
    color: 0xfff3c4,
    transparent: true,
    opacity: 0.98,
  });
  const fireball = new THREE.Mesh(fireballGeo, fireballMat);
  fireball.position.y = 6;
  group.add(fireball);

  const outerGlowGeo = new THREE.SphereGeometry(1, 24, 16);
  const outerGlowMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });
  const outerGlow = new THREE.Mesh(outerGlowGeo, outerGlowMat);
  outerGlow.position.y = 8;
  group.add(outerGlow);

  const shockGeo = new THREE.RingGeometry(0.86, 1.0, 56);
  shockGeo.rotateX(-Math.PI / 2);
  const shockMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const shockwave = new THREE.Mesh(shockGeo, shockMat);
  shockwave.position.y = 1.4;
  group.add(shockwave);

  const dustRingGeo = new THREE.TorusGeometry(1, 0.16, 12, 48);
  dustRingGeo.rotateX(Math.PI / 2);
  const dustRingMat = new THREE.MeshBasicMaterial({
    color: 0x78350f,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const dustRing = new THREE.Mesh(dustRingGeo, dustRingMat);
  dustRing.position.y = 4;
  group.add(dustRing);

  // Coluna / haste do cogumelo nuclear
  const stemGeo = new THREE.CylinderGeometry(0.55, 1.15, 1, 20);
  stemGeo.translate(0, 0.5, 0);
  const stemMat = new THREE.MeshBasicMaterial({
    color: 0xea580c,
    transparent: true,
    opacity: 0.88,
  });
  const stem = new THREE.Mesh(stemGeo, stemMat);
  group.add(stem);

  // Copa do cogumelo nuclear
  const capGroup = new THREE.Group();
  const capGeo = new THREE.SphereGeometry(1, 26, 16);
  const capMat = new THREE.MeshBasicMaterial({
    color: 0xd97706,
    transparent: true,
    opacity: 0.92,
  });
  const cap = new THREE.Mesh(capGeo, capMat);
  cap.scale.set(1.35, 0.68, 1.35);
  capGroup.add(cap);

  const collarGeo = new THREE.TorusGeometry(1.05, 0.34, 14, 36);
  collarGeo.rotateX(Math.PI / 2);
  const collarMat = new THREE.MeshBasicMaterial({
    color: 0x451a03,
    transparent: true,
    opacity: 0.78,
  });
  const collar = new THREE.Mesh(collarGeo, collarMat);
  collar.position.y = -0.22;
  capGroup.add(collar);
  group.add(capGroup);

  const coreLight = new THREE.PointLight(0xffedd5, 18, 950, 1.1);
  coreLight.position.y = 45;
  group.add(coreLight);

  const fireColorStart = new THREE.Color(0xfffbeb);
  const fireColorMid = new THREE.Color(0xf97316);
  const fireColorEnd = new THREE.Color(0x7c2d12);
  const capColorHot = new THREE.Color(0xf59e0b);
  const capColorSmoke = new THREE.Color(0x451a03);

  const update = (t: number) => {
    const fireballT = THREE.MathUtils.clamp(t / 1.5, 0, 1);
    const fbRadius = THREE.MathUtils.lerp(4, 72, Math.pow(fireballT, 0.48));
    fireball.scale.setScalar(fbRadius);
    fireball.position.y = Math.min(88, 6 + t * 22);
    if (t < 0.65) {
      fireballMat.color.lerpColors(fireColorStart, fireColorMid, t / 0.65);
    } else {
      fireballMat.color.lerpColors(fireColorMid, fireColorEnd, THREE.MathUtils.clamp((t - 0.65) / 2.2, 0, 1));
    }
    fireballMat.opacity = Math.max(0.28, 0.98 - t * 0.16);

    outerGlow.scale.setScalar(fbRadius * 1.48);
    outerGlow.position.y = fireball.position.y;
    outerGlowMat.opacity = Math.max(0.12, 0.56 - t * 0.11);

    // Onda de choque varrendo todo o mapa
    const shockT = THREE.MathUtils.clamp(t / 2.5, 0, 1);
    const shockRad = THREE.MathUtils.lerp(4, 780, Math.pow(shockT, 0.62));
    shockwave.scale.setScalar(shockRad);
    shockMat.opacity = Math.max(0, (1 - shockT) * 0.92);

    const dustRad = THREE.MathUtils.lerp(6, 520, Math.pow(THREE.MathUtils.clamp(t / 3.1, 0, 1), 0.66));
    dustRing.scale.set(dustRad, dustRad, 1 + t * 2.2);
    dustRingMat.opacity = Math.max(0.1, 0.72 - t * 0.14);

    // Coluna e cogumelo nuclear subindo até ~220m
    const riseT = THREE.MathUtils.clamp(t / 3.4, 0, 1);
    const stemHeight = THREE.MathUtils.lerp(12, 215, Math.pow(riseT, 0.72));
    const stemWidth = THREE.MathUtils.lerp(8, 28, riseT);
    stem.scale.set(stemWidth, stemHeight, stemWidth);
    stemMat.color.lerpColors(fireColorMid, capColorSmoke, THREE.MathUtils.clamp((t - 0.5) / 2.6, 0, 1));

    capGroup.position.y = stemHeight;
    const capRadius = THREE.MathUtils.lerp(12, 92, Math.pow(riseT, 0.68));
    capGroup.scale.setScalar(capRadius);
    capGroup.rotation.y += 0.012;
    capMat.color.lerpColors(capColorHot, capColorSmoke, THREE.MathUtils.clamp((t - 0.6) / 2.6, 0, 1));

    coreLight.position.y = stemHeight * 0.75;
    coreLight.intensity = Math.max(2, 22 - t * 4.5);
  };

  const dispose = () => {
    fireballGeo.dispose();
    fireballMat.dispose();
    outerGlowGeo.dispose();
    outerGlowMat.dispose();
    shockGeo.dispose();
    shockMat.dispose();
    dustRingGeo.dispose();
    dustRingMat.dispose();
    stemGeo.dispose();
    stemMat.dispose();
    capGeo.dispose();
    capMat.dispose();
    collarGeo.dispose();
    collarMat.dispose();
  };

  return { group, update, dispose };
}
