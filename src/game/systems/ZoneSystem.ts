import * as THREE from 'three';
import { GAS_PHASES, INITIAL_ZONE_RADIUS } from '../constants';

/**
 * Controlador da Zona de Gás (Círculo Seguro) em 8 fases (mapa 2.4km x 2.4km).
 * Renderiza uma parede cilíndrica com shader animado de turbilhão tóxico.
 *
 * Correções de renderização:
 * - Removido o clamp de profundidade ("clipPos.z = clipPos.w * 0.999") que empurrava a
 *   parede para o plano distante, causando popping, sumiço atrás do terreno e cintilância.
 * - Parede alta o suficiente para cobrir do subsolo ao céu em qualquer elevação do mapa.
 * - Fade vertical suave + faixa de energia no solo, sem depthWrite e sem z-fighting.
 * - Geometria SEMPRE centrada no centro da zona (nunca no jogador) e escala pelo raio real.
 */
export class ZoneSystem {
  public phaseIndex = 0;
  public state: 'WAITING' | 'SHRINKING' = 'WAITING';
  public timer = GAS_PHASES[0].waitSeconds;

  public currentCenter = new THREE.Vector2(0, 0);
  public currentRadius = INITIAL_ZONE_RADIUS;

  public startCenter = new THREE.Vector2(0, 0);
  public startRadius = INITIAL_ZONE_RADIUS;

  public nextCenter = new THREE.Vector2(0, 0);
  public nextRadius = GAS_PHASES[0].targetRadius;

  private wallMesh: THREE.Mesh;
  private wallMat: THREE.ShaderMaterial;
  private readonly wallHeight = 1500;
  private readonly wallCenterY = 620;

  constructor(scene: THREE.Scene) {
    this.nextCenter.set((Math.random() - 0.5) * 320, (Math.random() - 0.5) * 320);

    // Cilindro aberto com 128 segmentos: curvas limpas mesmo com raio grande
    const geo = new THREE.CylinderGeometry(1, 1, this.wallHeight, 128, 1, true);
    this.wallMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0x2f7bff) },
        uIntensity: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorldPos = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;

        // Ruído barato por senoides cruzadas (sem texturas, 1 pass)
        float band(float a, float b, float t) {
          return sin(a + t) * cos(b - t * 0.73);
        }

        void main() {
          float h = vUv.y;                       // 0 = base, 1 = topo
          float ang = vUv.x;
          float t = uTime;

          // Turbilhão tóxico: 3 camadas de bandas verticais subindo
          float swirl = band(ang * 78.0, h * 34.0, t * 1.6) * 0.5
                      + band(ang * 31.0, h * 92.0, t * 0.9) * 0.32
                      + band(ang * 140.0, h * 16.0, t * 2.4) * 0.18;
          float scan = 0.5 + 0.5 * sin(h * 130.0 - t * 4.2);
          float pulse = 0.5 + 0.5 * sin(t * 2.1 + ang * 12.0);

          // Faixa de energia colada no chão (marca a borda com clareza)
          float groundBand = smoothstep(0.075, 0.0, h);
          float baseGlow = smoothstep(0.28, 0.0, h);

          // Fades suaves: nada de corte duro no topo nem no solo
          float topFade = smoothstep(0.94, 0.42, h);
          float bottomFade = smoothstep(0.0, 0.012, h);

          float alpha = (0.2 + 0.32 * baseGlow + 0.075 * swirl + 0.045 * scan * pulse) * topFade * bottomFade;
          alpha += groundBand * (0.3 + 0.18 * pulse);
          alpha = clamp(alpha * uIntensity, 0.0, 0.62);

          vec3 col = mix(uColor, vec3(0.36, 0.88, 1.0), clamp(swirl * 0.5 + 0.55 + baseGlow * 0.3, 0.0, 1.0));
          col = mix(col, vec3(0.75, 0.97, 1.0), groundBand * 0.65);
          col += vec3(0.05, 0.16, 0.3) * scan * 0.35;

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.wallMesh = new THREE.Mesh(geo, this.wallMat);
    this.wallMesh.frustumCulled = false;
    this.wallMesh.renderOrder = 25;
    this.wallMesh.visible = false;
    this.wallMesh.matrixAutoUpdate = true;
    this.wallMesh.position.set(this.currentCenter.x, this.wallCenterY, this.currentCenter.y);
    this.wallMesh.scale.set(this.currentRadius, 1, this.currentRadius);
    scene.add(this.wallMesh);
  }

  public setVisible(visible: boolean): void {
    this.wallMesh.visible = visible;
  }

  public reset(): void {
    this.phaseIndex = 0;
    this.state = 'WAITING';
    this.timer = GAS_PHASES[0].waitSeconds;
    this.currentCenter.set(0, 0);
    this.currentRadius = INITIAL_ZONE_RADIUS;
    this.startCenter.set(0, 0);
    this.startRadius = INITIAL_ZONE_RADIUS;
    this.nextCenter.set((Math.random() - 0.5) * 320, (Math.random() - 0.5) * 320);
    this.nextRadius = GAS_PHASES[0].targetRadius;
    this.wallMesh.visible = true;
    this.syncTransform();
  }

  public applyRemoteState(
    z: {
      phaseIndex: number;
      state: 'WAITING' | 'SHRINKING';
      timer: number;
      currentCenterX: number;
      currentCenterZ: number;
      currentRadius: number;
      nextCenterX: number;
      nextCenterZ: number;
      nextRadius: number;
    },
    elapsed: number
  ): void {
    this.phaseIndex = z.phaseIndex;
    this.state = z.state;
    this.timer = z.timer;
    this.currentCenter.set(z.currentCenterX, z.currentCenterZ);
    this.currentRadius = z.currentRadius;
    this.nextCenter.set(z.nextCenterX, z.nextCenterZ);
    this.nextRadius = z.nextRadius;
    this.wallMat.uniforms.uTime.value = elapsed;
    this.syncTransform();
  }

  public getCurrentDps(): number {
    const cfg = GAS_PHASES[Math.min(this.phaseIndex, GAS_PHASES.length - 1)];
    return cfg.dps;
  }

  public isOutsideZone(x: number, z: number): boolean {
    const dx = x - this.currentCenter.x;
    const dz = z - this.currentCenter.y;
    return dx * dx + dz * dz > this.currentRadius * this.currentRadius;
  }

  private syncTransform(): void {
    const r = Math.max(1, this.currentRadius);
    this.wallMesh.position.set(this.currentCenter.x, this.wallCenterY, this.currentCenter.y);
    this.wallMesh.scale.set(r, 1, r);
  }

  public update(delta: number, elapsed: number): void {
    const cfg = GAS_PHASES[Math.min(this.phaseIndex, GAS_PHASES.length - 1)];
    this.timer -= delta;
    this.wallMat.uniforms.uTime.value = elapsed;

    // Intensifica o brilho enquanto a zona fecha (feedback visual de perigo)
    this.wallMat.uniforms.uIntensity.value = this.state === 'SHRINKING' ? 1.25 : 1.0;

    if (this.state === 'WAITING') {
      if (this.timer <= 0) {
        this.state = 'SHRINKING';
        this.timer = cfg.shrinkSeconds;
        this.startCenter.copy(this.currentCenter);
        this.startRadius = this.currentRadius;
      }
    } else {
      const progress = THREE.MathUtils.clamp(1 - this.timer / cfg.shrinkSeconds, 0, 1);
      this.currentCenter.lerpVectors(this.startCenter, this.nextCenter, progress);
      this.currentRadius = THREE.MathUtils.lerp(this.startRadius, this.nextRadius, progress);

      if (this.timer <= 0) {
        this.currentCenter.copy(this.nextCenter);
        this.currentRadius = this.nextRadius;

        if (this.phaseIndex < GAS_PHASES.length - 1) {
          this.phaseIndex++;
          const nextCfg = GAS_PHASES[this.phaseIndex];
          this.state = 'WAITING';
          this.timer = nextCfg.waitSeconds;

          const angle = Math.random() * Math.PI * 2;
          const maxOffset = Math.max(0, this.currentRadius - nextCfg.targetRadius) * 0.65;
          const offset = Math.random() * maxOffset;
          this.nextCenter.set(
            this.currentCenter.x + Math.cos(angle) * offset,
            this.currentCenter.y + Math.sin(angle) * offset
          );
          this.nextRadius = nextCfg.targetRadius;
        } else {
          this.state = 'WAITING';
          this.timer = 999;
        }
      }
    }

    this.syncTransform();
  }
}
