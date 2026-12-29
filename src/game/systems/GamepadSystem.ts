/**
 * Suporte a controles (joystick) via Gamepad API.
 *
 * Funciona com qualquer controle que reporte o mapeamento padrão (Xbox 360/One/Series,
 * DualShock 3/4, DualSense, Switch Pro, 8BitDo e clones XInput/DirectInput), em USB
 * ou Bluetooth. O navegador/WebView expõe `navigator.getGamepads()` e nós lemos:
 *  - eixo 0/1 → movimento (stick esquerdo)
 *  - eixo 2/3 → mira (stick direito)
 *  - botões 0..17 → ações configuráveis
 *
 * Os vínculos (ação → botão) ficam salvos nas configurações do jogo, então o jogador
 * pode remapear atirar, mirar, correr, agachar, recarregar, etc.
 */

export const GAMEPAD_ACTIONS = [
  'fire',
  'aim',
  'sprint',
  'jump',
  'crouch',
  'reload',
  'interact',
  'swapWeapon',
  'melee',
  'grenade',
  'map',
  'inventory',
  'pause',
] as const;

export type GamepadAction = (typeof GAMEPAD_ACTIONS)[number];

export const GAMEPAD_ACTION_LABELS: Record<GamepadAction, string> = {
  fire: 'Atirar',
  aim: 'Mirar (ADS)',
  sprint: 'Correr',
  jump: 'Pular',
  crouch: 'Agachar / Slide',
  reload: 'Recarregar',
  interact: 'Interagir / Pegar',
  swapWeapon: 'Trocar Arma',
  melee: 'Corpo a Corpo',
  grenade: 'Granada',
  map: 'Mapa',
  inventory: 'Inventário',
  pause: 'Pausa',
};

/** Vínculos padrão (mapeamento "standard" do navegador: Xbox/PlayStation). */
export const DEFAULT_GAMEPAD_BINDINGS: Record<GamepadAction, number> = {
  fire: 7, // RT / R2
  aim: 6, // LT / L2
  sprint: 4, // LB / L1
  jump: 0, // A / ✕
  crouch: 1, // B / ○
  reload: 2, // X / □
  interact: 3, // Y / △
  swapWeapon: 5, // RB / R1
  melee: 11, // R3 (clique do stick direito)
  grenade: 12, // D-Pad ↑
  map: 8, // View / Share
  inventory: 13, // D-Pad ↓
  pause: 9, // Menu / Options
};

/** Setas do D-Pad no mapeamento "standard" (iguais em Xbox e PlayStation). */
export const DPAD_BUTTONS = { up: 12, down: 13, left: 14, right: 15 } as const;

const BUTTON_NAMES: Record<number, string> = {
  0: 'A (Xbox) / ✕ (Play)',
  1: 'B (Xbox) / ○ (Play)',
  2: 'X (Xbox) / □ (Play)',
  3: 'Y (Xbox) / △ (Play)',
  4: 'LB (L1)',
  5: 'RB (R1)',
  6: 'LT (L2)',
  7: 'RT (R2)',
  8: 'View / Share',
  9: 'Menu / Options',
  10: 'L3 (clique esq.)',
  11: 'R3 (clique dir.)',
  12: 'D-Pad ↑',
  13: 'D-Pad ↓',
  14: 'D-Pad ←',
  15: 'D-Pad →',
  16: 'Guide',
  17: 'Touchpad',
};

/** Nome legível do botão físico (mostra as duas nomenclaturas: Xbox e PlayStation). */
export function describeGamepadButton(index: number): string {
  return BUTTON_NAMES[index] ?? `Botão ${index}`;
}

/** Nome curto usado nas linhas de vínculo. */
export function shortGamepadButtonName(index: number): string {
  const full = BUTTON_NAMES[index];
  return full ? full.split(' / ')[0] : `Botão ${index}`;
}

export type GamepadFamily = 'xbox' | 'playstation' | 'generic';

function detectFamily(id: string): GamepadFamily {
  if (/xbox|xinput|microsoft/i.test(id)) return 'xbox';
  if (/dualshock|dualsense|playstation|sony|wireless controller/i.test(id)) return 'playstation';
  return 'generic';
}

/** Curva radial com zona morta: sem "pulo" ao sair do centro e com controle fino. */
function shapeStick(x: number, y: number, deadzone: number, expo: number): { x: number; y: number } {
  const mag = Math.min(1, Math.hypot(x, y));
  if (mag <= deadzone) return { x: 0, y: 0 };
  const norm = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const shaped = Math.pow(norm, expo);
  const inv = 1 / mag;
  return { x: x * inv * shaped, y: y * inv * shaped };
}

const CAPTURE_THRESHOLD = 0.5;

/**
 * Leitura do controle a cada frame. Guarda bordas de pressionamento (para ações de
 * toque único: pular, agachar, recarregar...) e o estado contínuo (atirar, mirar, correr).
 */
export class GamepadSystem {
  public connected = false;
  public id = '';
  public family: GamepadFamily = 'generic';
  public moveX = 0;
  public moveY = 0;
  public lookX = 0;
  public lookY = 0;
  /** Houve alguma entrada (stick/botão/trigger) no último poll. */
  public activity = false;

  private prevDown: boolean[] = [];
  private down: boolean[] = [];
  private bindings: Record<string, number> = { ...DEFAULT_GAMEPAD_BINDINGS };

  /** Aplica os vínculos salvos pelo jogador por cima dos padrões. */
  public setBindings(bindings?: Record<string, number> | null): void {
    this.bindings = { ...DEFAULT_GAMEPAD_BINDINGS, ...(bindings || {}) };
  }

  public binding(action: GamepadAction): number {
    const raw = this.bindings[action];
    return Number.isInteger(raw) ? raw : DEFAULT_GAMEPAD_BINDINGS[action];
  }

  public held(action: GamepadAction): boolean {
    const btn = this.binding(action);
    return this.down[btn] === true;
  }

  public justPressed(action: GamepadAction): boolean {
    const btn = this.binding(action);
    return this.down[btn] === true && this.prevDown[btn] !== true;
  }

  /** Borda de pressionamento por índice físico (D-Pad fixo, independente dos vínculos). */
  public justPressedButton(index: number): boolean {
    return this.down[index] === true && this.prevDown[index] !== true;
  }

  /** Lê o primeiro controle conectado. Sem controle, zera tudo. */
  public poll(deadzone = 0.16): void {
    this.activity = false;
    this.prevDown = this.down;
    const pads =
      typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
        ? navigator.getGamepads()
        : null;

    let pad: Gamepad | null = null;
    if (pads) {
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (p && p.connected) {
          pad = p;
          break;
        }
      }
    }

    if (!pad) {
      this.connected = false;
      this.id = '';
      this.family = 'generic';
      this.moveX = 0;
      this.moveY = 0;
      this.lookX = 0;
      this.lookY = 0;
      this.down = [];
      return;
    }

    this.connected = true;
    this.id = pad.id || 'Controle';
    this.family = detectFamily(this.id);

    const dz = Math.min(0.4, Math.max(0.02, deadzone));
    // Mapeamento standard: eixo 1/3 são invertidos (para baixo = positivo).
    const move = shapeStick(pad.axes[0] ?? 0, pad.axes[1] ?? 0, dz, 1.5);
    const look = shapeStick(pad.axes[2] ?? 0, pad.axes[3] ?? 0, Math.max(0.06, dz * 0.6), 1.7);
    this.moveX = move.x;
    this.moveY = -move.y;
    this.lookX = look.x;
    this.lookY = look.y;

    const buttons = pad.buttons || [];
    const next: boolean[] = [];
    for (let i = 0; i < buttons.length; i++) {
      const b = buttons[i];
      next[i] = Boolean(b && (b.pressed || b.value > CAPTURE_THRESHOLD));
    }
    this.down = next;

    if (Math.abs(this.moveX) > 0.02 || Math.abs(this.moveY) > 0.02 || Math.abs(this.lookX) > 0.02 || Math.abs(this.lookY) > 0.02) {
      this.activity = true;
    } else {
      for (let i = 0; i < next.length; i++) {
        if (next[i]) {
          this.activity = true;
          break;
        }
      }
    }
  }
}
