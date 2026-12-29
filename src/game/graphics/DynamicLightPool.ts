import * as THREE from 'three';

/**
 * Pool fixo de PointLights para flashes de tiro, explosões, tracers e lanternas.
 * As luzes são criadas uma vez e nunca removidas (evita recompilar shaders).
 * Decaimento físico (decay = 2) e vida curta. Sombras desligadas.
 */
export class DynamicLightPool {
  private readonly lights: THREE.PointLight[] = [];
  private readonly life: number[] = [];
  private readonly duration: number[] = [];
  private readonly peak: number[] = [];
  private cursor = 0;
  private readonly tmp = new THREE.Color();

  constructor(private readonly scene: THREE.Scene, size = 6, distance = 18) {
    const count = THREE.MathUtils.clamp(Math.floor(size), 0, 6);
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight(0xffffff, 0, distance, 2);
      light.castShadow = false;
      light.shadow.autoUpdate = false;
      light.position.set(0, -1000, 0);
      this.scene.add(light);
      this.lights.push(light);
      this.life.push(0);
      this.duration.push(1);
      this.peak.push(0);
    }
  }

  /** Dispara um flash na posição indicada. Reaproveita a luz mais antiga. */
  public flash(color: number, position: THREE.Vector3, intensity: number, seconds: number): void {
    if (this.lights.length === 0) return;
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.lights.length;
    const light = this.lights[i];
    this.tmp.setHex(color);
    light.color.copy(this.tmp);
    light.position.copy(position);
    light.intensity = intensity;
    this.peak[i] = intensity;
    this.duration[i] = Math.max(0.02, seconds);
    this.life[i] = this.duration[i];
  }

  public update(dt: number): void {
    for (let i = 0; i < this.lights.length; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.life[i] = 0;
        this.lights[i].intensity = 0;
        continue;
      }
      // Curva quadrática: clarão forte no primeiro instante e queda suave.
      const t = this.life[i] / this.duration[i];
      this.lights[i].intensity = this.peak[i] * t * t;
    }
  }

  public get activeCount(): number {
    let n = 0;
    for (let i = 0; i < this.life.length; i++) if (this.life[i] > 0) n++;
    return n;
  }

  public dispose(): void {
    for (const light of this.lights) {
      this.scene.remove(light);
      light.dispose();
    }
    this.lights.length = 0;
    this.life.length = 0;
    this.duration.length = 0;
    this.peak.length = 0;
  }
}
