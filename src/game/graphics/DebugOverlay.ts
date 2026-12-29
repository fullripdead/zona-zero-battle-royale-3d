import type * as THREE from 'three';

/**
 * Painel de telemetria (F3): FPS, draw calls, triângulos, geometrias, texturas
 * e o preset gráfico atual. Atualiza a 4 Hz para não custar nada no frame.
 */
export class DebugOverlay {
  private el: HTMLDivElement | null = null;
  private acc = 0;
  private visible = false;
  private readonly text: HTMLDivElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.style.cssText = [
      'position:fixed',
      'top:10px',
      'left:10px',
      'z-index:2147483000',
      'padding:8px 10px',
      'background:rgba(8,10,14,0.78)',
      'border:1px solid rgba(148,163,184,0.35)',
      'border-radius:6px',
      'color:#e2e8f0',
      'font:11px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace',
      'white-space:pre',
      'pointer-events:none',
      'display:none',
    ].join(';');
    this.text = document.createElement('div');
    this.el.appendChild(this.text);
    if (document.body) document.body.appendChild(this.el);
  }

  public toggle(): boolean {
    this.visible = !this.visible;
    if (this.el) this.el.style.display = this.visible ? 'block' : 'none';
    return this.visible;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    if (this.el) this.el.style.display = visible ? 'block' : 'none';
  }

  public update(
    dt: number,
    fps: number,
    frameMs: number,
    renderer: THREE.WebGLRenderer,
    qualityLabel: string,
    extraLines: string[] = []
  ): void {
    if (!this.visible) return;
    this.acc += dt;
    if (this.acc < 0.25) return;
    this.acc = 0;
    const info = renderer.info;
    const triangles = Math.round(info.render.triangles / 1000);
    const lines = [
      `FPS        ${fps}`,
      `Frame time ${frameMs.toFixed(1)} ms`,
      `Preset     ${qualityLabel}`,
      `Draw calls ${info.render.calls}`,
      `Triângulos ${triangles}k`,
      `Geometrias ${info.memory.geometries}`,
      `Texturas   ${info.memory.textures}`,
      ...extraLines,
    ];
    this.text.textContent = lines.join('\n');
  }

  public dispose(): void {
    this.el?.remove();
    this.el = null;
  }
}
