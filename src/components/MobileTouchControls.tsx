import React, { useEffect, useRef, useState } from 'react';
import { RARITY_COLORS, WEAPONS } from '../game/constants';
import { MobileHudLayout } from '../game/mobileHudConfig';
import { GameSettings, HudSnapshot } from '../game/types';

/** Ícones dos botões circulares do HUD (traço claro sobre anel duplo, estilo da referência tática) */
const ROUND_ICONS = {
  knife:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M17 31.5 33.5 11c1.6-2 4.4-2.4 6.2-.8 1.7 1.6 1.5 4.4-.3 6L23 32.6z" fill="currentColor"/><path d="M12 34l-3 3" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M9 31.5 6 36l5.5 1.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  skull:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M24 5C14.6 5 7.5 12 7.5 21.3c0 5.6 2.6 10.6 6.9 13.8V41c0 1.1.9 2 2 2h2.1v-5.3h3.4V43h4.2v-5.3h3.4V43h2.1c1.1 0 2-.9 2-2v-5.9c4.3-3.2 6.9-8.2 6.9-13.8C40.5 12 33.4 5 24 5Z" fill="currentColor"/><ellipse cx="17.2" cy="22" rx="3.4" ry="4.2" fill="#0B0E14"/><ellipse cx="30.8" cy="22" rx="3.4" ry="4.2" fill="#0B0E14"/><path d="M24 26.5l-2.4 4.2h4.8z" fill="#0B0E14"/><path d="M19 34.5h10V37H19z" fill="#0B0E14"/></svg>',
  ads:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><circle cx="24" cy="24" r="15" stroke="currentColor" stroke-width="2.6"/><circle cx="24" cy="24" r="4" fill="currentColor"/><path d="M24 3v9M24 36v9M3 24h9M36 24h9" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
  reload:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M12 21h24l-4 10H16z" fill="currentColor"/><path d="M38 22a14 14 0 0 0-12-13" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M27 5l6 4-5 4" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 26a14 14 0 0 0 12 13" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M21 43l-6-4 5-4" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  grenade:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><circle cx="22" cy="28" r="11" fill="currentColor"/><path d="M22 17v-3h4v3" stroke="currentColor" stroke-width="2.6"/><path d="M26 14l6-3 3 5-4 2" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M33 16c4 3 5 8 4 13" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
  medkit:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><rect x="7" y="14" width="34" height="26" rx="5" fill="currentColor"/><path d="M18 14v-3a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3" stroke="currentColor" stroke-width="3"/><path d="M24 21v12M18 27h12" stroke="#4e545b" stroke-width="4" stroke-linecap="round"/></svg>',
  plate:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M14 13h20l-2 23a4 4 0 0 1-4 3.6h-8A4 4 0 0 1 16 36z" fill="currentColor"/><path d="M20 13V8.5h8V13" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="24" cy="14" r="2.2" fill="#4e545b"/></svg>',
  jump:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><circle cx="20" cy="13" r="4.4" fill="currentColor"/><path d="M17 19l-3 7 4 3-2 8" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 21l7 2 3 7" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M36 26V13M31 18l5-5 5 5" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  crouch:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><circle cx="20" cy="12" r="4" fill="currentColor"/><path d="M22 17l2 7 6 4" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 24l-5 4-2 9" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 28l-4 6" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M20 21h12" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M32 21l4 2" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>',
  prone:
    '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><circle cx="17" cy="19" r="4" fill="currentColor"/><path d="M22 22h11l5 1" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M23 22l-4 4" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M30 23l14-2" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
};


const EMPTY_LOOT_ENTRIES: NonNullable<HudSnapshot['lootMenu']>['entries'] = [];

/** Posição salva (em % da tela) de um botão do HUD mobile. */
function loadHudButtonPos(key: string, fallback: { x: number; y: number }) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const p = JSON.parse(raw) as { x?: number; y?: number };
      if (typeof p.x === 'number' && typeof p.y === 'number') return { x: p.x, y: p.y };
    }
  } catch {
    // ignora armazenamento indisponível
  }
  return fallback;
}

/**
 * Botão do HUD mobile que pode ser arrastado para qualquer canto da tela.
 * A posição fica salva no aparelho; um toque curto abre o painel.
 */
const DraggableHudButton: React.FC<{
  storageKey: string;
  initial: { x: number; y: number };
  uiScale: number;
  className: string;
  label: string;
  onAction: () => void;
}> = ({ storageKey, initial, uiScale, className, label, onAction }) => {
  const [pos, setPos] = useState(() => loadHudButtonPos(storageKey, initial));
  const posRef = useRef(pos);
  const dragRef = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  const viewW = () => (typeof window !== 'undefined' ? window.innerWidth : 800);
  const viewH = () => (typeof window !== 'undefined' ? window.innerHeight : 420);

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        dragRef.current = {
          dx: e.clientX - (posRef.current.x / 100) * viewW(),
          dy: e.clientY - (posRef.current.y / 100) * viewH(),
          moved: false,
        };
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag) return;
        const nx = e.clientX - drag.dx;
        const ny = e.clientY - drag.dy;
        if (
          Math.hypot(nx - (posRef.current.x / 100) * viewW(), ny - (posRef.current.y / 100) * viewH()) >
          6
        ) {
          drag.moved = true;
        }
        const next = {
          x: Math.max(6, Math.min(94, (nx / viewW()) * 100)),
          y: Math.max(6, Math.min(94, (ny / viewH()) * 100)),
        };
        posRef.current = next;
        setPos(next);
      }}
      onPointerUp={() => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag) return;
        try {
          localStorage.setItem(storageKey, JSON.stringify(posRef.current));
        } catch {
          // ignora armazenamento indisponível
        }
        if (!drag.moved) {
          try {
            navigator.vibrate?.(10);
          } catch {
            // ignora vibração indisponível
          }
          onAction();
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      style={{
        left: `${pos.x}%`,
        top: `${pos.y}%`,
        transform: `translate(-50%, -50%) scale(${uiScale})`,
      }}
      className={`pointer-events-auto fixed z-30 flex min-h-[36px] items-center px-2.5 py-1 font-display text-[10px] font-bold tracking-wider uppercase shadow active:scale-95 ${className}`}
    >
      {label}
    </button>
  );
};

export interface MobileTouchHandlers {
  onMove: (x: number, y: number, sprinting: boolean) => void;
  onLookDelta: (dx: number, dy: number) => void;
  onGyroDelta: (dx: number, dy: number, invertX: boolean, invertY: boolean) => void;
  onFireChange: (firing: boolean) => void;
  onToggleAds: () => void;
  onSetAds: (ads: boolean) => void;
  onJump: () => void;
  onCrouchSlide: () => void;
  onProneDive: () => void;
  onReload: () => void;
  onGrapple: () => void;
  onFinishMove: () => void;
  onInteract: () => void;
  onVehicleEnterExit: () => void;
  onVehicleSwitchSeat: () => void;
  onSelectWeapon: (slot: 0 | 1 | 2) => void;
  onQuickHeal: (kind: 'plate' | 'med' | 'stim') => void;
  onBossAbility?: () => void;
  onThrowGrenade: () => void;
  onCycleGrenade: () => void;
  onPing: () => void;
  onLean: (dir: -1 | 0 | 1) => void;
  onVehicleControl: (patch: {
    throttle?: number;
    steer?: number;
    brake?: boolean;
    ascend?: number;
  }) => void;
  onOpenInventory: () => void;
  onOpenMap: () => void;
  onOpenHudEditor: () => void;
  onOpenPause: () => void;
  /** Carregar/soltar aliado nocauteado no ombro. */
  onCarryAlly?: () => void;
  /** No avião: liga/desliga "cair junto com o time" */
  onToggleJumpWithSquad?: () => void;
  /** Escolhe com quem cair (id do aliado) ou null para automático/voar livre */
  onSelectJumpSquadMate?: (id: string | null) => void;
  /** Aba interativa de saque: tocar no item pega direto */
  onLootPick?: (entryId: string) => void;
}

interface MobileTouchControlsProps {
  hud: HudSnapshot;
  layout: MobileHudLayout;
  settings: GameSettings;
  handlers: MobileTouchHandlers;
}

export const MobileTouchControls: React.FC<MobileTouchControlsProps> = ({
  hud,
  layout,
  settings,
  handlers,
}) => {
  const [joyKnob, setJoyKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [floatingJoyPos, setFloatingJoyPos] = useState<{ x: number; y: number } | null>(null);
  const [sprintLocked, setSprintLocked] = useState(false);
  const [firingRight, setFiringRight] = useState(false);
  const [firingLeft, setFiringLeft] = useState(false);
  const [holdingAds, setHoldingAds] = useState(false);
  // Botão de pausa (engrenagem) arrastável: posição salva no aparelho.
  const [pausePos, setPausePos] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = localStorage.getItem('zonazero_pause_btn_pos');
      if (raw) {
        const p = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof p.x === 'number' && typeof p.y === 'number') return { x: p.x, y: p.y };
      }
    } catch {
      // ignora armazenamento indisponível
    }
    return { x: 94, y: 34 };
  });
  const pauseDragRef = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);

  const joyZoneRef = useRef<HTMLDivElement | null>(null);
  const joyTouchIdRef = useRef<number | null>(null);
  const joyOriginRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const lookTouchIdRef = useRef<number | null>(null);
  const lookPrevRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const fireRightTouchIdRef = useRef<number | null>(null);
  const fireRightPrevRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const adsTouchIdRef = useRef<number | null>(null);
  const adsPrevRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const lastTouchActionMsRef = useRef<number>(0);
  const grenadeHoldTimerRef = useRef<number | null>(null);
  const grenadeLongPressRef = useRef(false);

  const vehPedalRef = useRef<{ throttle: number; steer: number; brake: boolean; ascend: number }>({
    throttle: 0,
    steer: 0,
    brake: false,
    ascend: 0,
  });

  const [vp, setVp] = useState<{ vw: number; vh: number }>(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 800,
    vh: typeof window !== 'undefined' ? window.innerHeight : 420,
  }));

  const adsMode = settings.mobileAdsMode ?? 'toggle';
  const quickScopeFire = Boolean(settings.mobileQuickScopeFire);
  const joystickMode = settings.mobileJoystickMode ?? 'floating';
  const autoSprintEnabled = settings.mobileAutoSprint !== false;
  const joystickDeadzone = Math.max(0, Math.min(0.45, settings.mobileJoystickDeadzone ?? 0.12));
  const vibrationEnabled = settings.mobileVibration !== false;
  // Giroscópio (motion aim)
  const gyroSupported = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  const gyroEnabled = settings.mobileGyroEnabled !== false && gyroSupported;
  // Padrão: giroscópio ativo durante toda a partida (antes só valia em ADS, o que
  // fazia o sensor parecer "morto"). A opção "só na mira" continua nos ajustes.
  const gyroScopeOnly = settings.mobileGyroScopeEnabled === true;
  const gyroInvertX = settings.mobileGyroInvertX === true;
  const gyroInvertY = settings.mobileGyroInvertY === true;
  const gyroSensitivity = settings.mobileGyroSensitivity ?? 1.0;
  // Sensibilidade do giroscópio por mira: só entra ao mirar com aquela mira (ADS)
  const gyroOpticKind = hud.activeWeapon?.opticKind;
  const gyroOpticValue = gyroOpticKind
    ? settings.mobileGyroOpticSensitivity?.[gyroOpticKind]
    : undefined;
  const gyroAdsProgress = Math.max(0, Math.min(1, hud.activeWeapon?.adsProgress ?? 0));
  const gyroOpticMult =
    gyroOpticValue == null ? 1 : 1 + (gyroOpticValue - 1) * gyroAdsProgress;
  const gyroMasterMult = Math.max(0.2, Math.min(5, settings.aimSensitivityMaster ?? 1.0));
  const gyroTotalSens = gyroSensitivity * gyroMasterMult * gyroOpticMult;
  const gyroTotalSensRef = useRef(gyroTotalSens);
  gyroTotalSensRef.current = gyroTotalSens;
  const gyroPrevRef = useRef({ alpha: 0, beta: 0, gamma: 0, has: false });
  const gyroAdsRef = useRef(false);
  gyroAdsRef.current = Boolean(hud.isAds);
  // iOS (Safari/WKWebView) e alguns Android só entregam o sensor após permissão explícita
  // pedida dentro de um gesto do usuário.
  const [gyroPermission, setGyroPermission] = useState<'pedir' | 'pronto' | 'negado'>(() => {
    const DOE = typeof window !== 'undefined' ? (window as any).DeviceOrientationEvent : undefined;
    return typeof DOE?.requestPermission === 'function' ? 'pedir' : 'pronto';
  });
  const requestGyroPermission = async () => {
    const DOE = (window as any)?.DeviceOrientationEvent;
    try {
      if (typeof DOE?.requestPermission === 'function') {
        const res = await DOE.requestPermission();
        setGyroPermission(res === 'granted' ? 'pronto' : 'negado');
      } else {
        setGyroPermission('pronto');
      }
    } catch {
      setGyroPermission('negado');
    }
  };

  const haptic = (ms = 10) => {
    if (vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(ms);
      } catch {
        // Ignora dispositivos sem suporte a vibração
      }
    }
  };

  /** Evita disparo duplo (onTouchStart + onClick sintético no Android/iOS) */
  const runTouchAction = (e: React.TouchEvent, fn: () => void, vibrateMs = 0) => {
    e.stopPropagation();
    lastTouchActionMsRef.current = performance.now();
    if (vibrateMs > 0) haptic(vibrateMs);
    fn();
  };

  const runMouseClickAction = (fn: () => void) => {
    if (performance.now() - lastTouchActionMsRef.current < 420) return;
    fn();
  };

  useEffect(() => {
    const onResize = () => {
      setVp({ vw: window.innerWidth, vh: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      handlers.onMove(0, 0, false);
      handlers.onFireChange(false);
    };
  }, []);

  // Giroscópio: aplica o DELTA real da orientação a cada evento.
  // Antes era usado o ângulo absoluto por frame, então a mira girava sozinha quando o
  // aparelho estava inclinado, ou simplesmente não mexia.
  useEffect(() => {
    if (!gyroEnabled || gyroPermission !== 'pronto') return;
    gyroPrevRef.current.has = false;

    const DEG = Math.PI / 180;
    const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
    const screenAngle = () => {
      const so = (window.screen as any)?.orientation;
      if (so && typeof so.angle === 'number') return so.angle as number;
      return typeof (window as any).orientation === 'number' ? (window as any).orientation : 0;
    };

    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha == null && e.beta == null && e.gamma == null) return;
      if (gyroScopeOnly && !gyroAdsRef.current) {
        gyroPrevRef.current.has = false;
        return;
      }
      const alpha = e.alpha ?? 0;
      const beta = e.beta ?? 0;
      const gamma = e.gamma ?? 0;
      const prev = gyroPrevRef.current;
      if (!prev.has) {
        prev.alpha = alpha;
        prev.beta = beta;
        prev.gamma = gamma;
        prev.has = true;
        return;
      }
      const dAlpha = wrapDeg(alpha - prev.alpha);
      const dBeta = wrapDeg(beta - prev.beta);
      const dGamma = wrapDeg(gamma - prev.gamma);
      prev.alpha = alpha;
      prev.beta = beta;
      prev.gamma = gamma;

      // Descarta saltos (troca de orientação da tela, recalibração do sensor)
      if (Math.abs(dAlpha) > 30 || Math.abs(dBeta) > 30 || Math.abs(dGamma) > 30) return;

      // Yaw = bússola (alpha) em qualquer orientação; pitch = eixo vertical da tela.
      const angle = screenAngle();
      let pitchDeg = dBeta;
      if (angle === 90) pitchDeg = dGamma;
      else if (angle === 270) pitchDeg = -dGamma;
      else if (angle === 180) pitchDeg = -dBeta;

      const sens = gyroTotalSensRef.current * 0.85;
      const yaw = -dAlpha * DEG * sens;
      const pitch = -pitchDeg * DEG * sens;
      if (Math.abs(yaw) < 1e-5 && Math.abs(pitch) < 1e-5) return;
      handlers.onGyroDelta?.(yaw, pitch, gyroInvertX, gyroInvertY);
    };

    // Android/Chrome expõe o evento absoluto (bússola); escuta só um dos dois
    // para não duplicar o delta.
    const eventName =
      typeof (window as any).ondeviceorientationabsolute !== 'undefined'
        ? 'deviceorientationabsolute'
        : 'deviceorientation';
    window.addEventListener(eventName, onOrientation as EventListener, true);
    return () => window.removeEventListener(eventName, onOrientation as EventListener, true);
  }, [gyroEnabled, gyroPermission, gyroScopeOnly, gyroInvertX, gyroInvertY]);

  // Desligar a opção de corrida automática solta a trava na hora (sem ficar correndo).
  useEffect(() => {
    if (!autoSprintEnabled && sprintLocked) {
      setSprintLocked(false);
      setJoyKnob({ x: 0, y: 0 });
      handlers.onMove(0, 0, false);
    }
  }, [autoSprintEnabled, sprintLocked]);

  // No iOS/WebView o sensor só é liberado dentro de um gesto. Tenta automaticamente no
  // primeiro toque, sem botão no HUD: a opção de giroscópio ligada é a única chave.
  useEffect(() => {
    if (!gyroEnabled || gyroPermission !== 'pedir') return;
    const ask = () => {
      void requestGyroPermission();
    };
    window.addEventListener('touchstart', ask, { once: true, passive: true });
    window.addEventListener('pointerdown', ask, { once: true });
    return () => {
      window.removeEventListener('touchstart', ask);
      window.removeEventListener('pointerdown', ask);
    };
  }, [gyroEnabled, gyroPermission]);

  if (hud.nukeState?.active) return null;

  // Escala automática para qualquer resolução (celulares 360p, 480p, 720p, 1080p e tablets).
  // A posição é porcentagem da TELA INTEIRA: o botão cai exatamente no canto onde o
  // jogador soltou no editor, sem margem artificial de letterbox.
  const hudSafeWidth = vp.vw;
  const hudOffsetX = 0;
  const hudX = (pct: number) => hudOffsetX + (pct / 100) * hudSafeWidth;

  const uiScale = Math.max(0.58, Math.min(1.05, Math.min(hudSafeWidth / 880, vp.vh / 460)));

  const isGround = hud.phase === 'GROUND';
  const isDriver = Boolean(hud.inVehicle && hud.inVehicleSeat === 'driver');
  const canShootNow = isGround && !hud.isDowned && (!hud.inVehicle || hud.inVehicleSeat !== 'driver');

  // === Touch Look na tela (área livre) + suporte a Analógico Flutuante no quadrante inferior esquerdo ===
  const JOY_RADIUS = Math.max(28, 52 * uiScale * layout.joystick.scale);

  const updateJoystickFromPoint = (clientX: number, clientY: number) => {
    const dx = clientX - joyOriginRef.current.x;
    const dy = clientY - joyOriginRef.current.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(JOY_RADIUS, dist);
    const angle = Math.atan2(dy, dx);
    const effScale = Math.max(0.35, uiScale * layout.joystick.scale);
    const kx = dist > 1 ? (Math.cos(angle) * clampedDist) / effScale : 0;
    const ky = dist > 1 ? (Math.sin(angle) * clampedDist) / effScale : 0;
    setJoyKnob({ x: kx, y: ky });

    const rawMag = clampedDist / Math.max(1, JOY_RADIUS);
    if (rawMag < joystickDeadzone) {
      if (!sprintLocked) {
        handlers.onMove(0, 0, false);
      }
      return;
    }

    const rescaledMag = (rawMag - joystickDeadzone) / Math.max(0.05, 1 - joystickDeadzone);
    const normX = Math.cos(angle) * rescaledMag;
    const normY = -Math.sin(angle) * rescaledMag;

    // Arrastar bem para cima trava o Auto-Sprint (se habilitado)
    const wantsLock =
      autoSprintEnabled && dy < -JOY_RADIUS * 1.28 && Math.abs(dx) < JOY_RADIUS * 0.72;
    if (wantsLock && !sprintLocked) {
      setSprintLocked(true);
      haptic(12);
    } else if (normY < 0.2 && sprintLocked) {
      setSprintLocked(false);
    }

    // Analógico no fim do curso = corrida sempre. A opção "corrida automática" só
    // controla o TRAVAMENTO (continuar correndo depois de soltar o dedo).
    const isSprinting = Boolean(sprintLocked || wantsLock || rescaledMag > 0.8);
    handlers.onMove(normX, normY, isSprinting);
  };

  const handleLookTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (
        t.identifier === joyTouchIdRef.current ||
        t.identifier === fireRightTouchIdRef.current ||
        t.identifier === adsTouchIdRef.current
      ) {
        continue;
      }

      // Modo Analógico Flutuante: tocar na área esquerda inferior cria o analógico direto sob o polegar!
      if (
        joystickMode === 'floating' &&
        layout.joystick.visible &&
        joyTouchIdRef.current === null &&
        t.clientX < vp.vw * 0.42 &&
        t.clientY > vp.vh * 0.34
      ) {
        joyTouchIdRef.current = t.identifier;
        joyOriginRef.current = { x: t.clientX, y: t.clientY };
        setFloatingJoyPos({ x: t.clientX, y: t.clientY });
        updateJoystickFromPoint(t.clientX, t.clientY);
        continue;
      }

      if (lookTouchIdRef.current === null) {
        lookTouchIdRef.current = t.identifier;
        lookPrevRef.current = { x: t.clientX, y: t.clientY };
      }
    }
  };

  const handleLookTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === joyTouchIdRef.current) {
        updateJoystickFromPoint(t.clientX, t.clientY);
      } else if (t.identifier === lookTouchIdRef.current) {
        const dx = t.clientX - lookPrevRef.current.x;
        const dy = t.clientY - lookPrevRef.current.y;
        lookPrevRef.current = { x: t.clientX, y: t.clientY };
        handlers.onLookDelta(dx, dy);
      }
    }
  };

  const handleLookTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const id = e.changedTouches[i].identifier;
      if (id === lookTouchIdRef.current) {
        lookTouchIdRef.current = null;
      }
      if (id === joyTouchIdRef.current) {
        joyTouchIdRef.current = null;
        setFloatingJoyPos(null);
        if (sprintLocked && autoSprintEnabled) {
          setJoyKnob({ x: 0, y: -46 });
          handlers.onMove(0, 1, true);
        } else {
          setJoyKnob({ x: 0, y: 0 });
          handlers.onMove(0, 0, false);
        }
      }
    }
  };

  const handleJoyTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (joyTouchIdRef.current !== null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    joyTouchIdRef.current = t.identifier;
    if (joystickMode === 'floating') {
      joyOriginRef.current = { x: t.clientX, y: t.clientY };
      setFloatingJoyPos({ x: t.clientX, y: t.clientY });
    } else {
      const rect = e.currentTarget.getBoundingClientRect();
      joyOriginRef.current = {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    }
    updateJoystickFromPoint(t.clientX, t.clientY);
  };

  const handleJoyTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (joyTouchIdRef.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === joyTouchIdRef.current) {
        updateJoystickFromPoint(t.clientX, t.clientY);
        break;
      }
    }
  };

  const handleJoyTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (joyTouchIdRef.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joyTouchIdRef.current) {
        joyTouchIdRef.current = null;
        setFloatingJoyPos(null);
        if (sprintLocked && autoSprintEnabled) {
          setJoyKnob({ x: 0, y: -46 });
          handlers.onMove(0, 1, true);
        } else {
          setJoyKnob({ x: 0, y: 0 });
          handlers.onMove(0, 0, false);
        }
        break;
      }
    }
  };

  // === Botão de Tiro Direito (Atira + Mira Livre + Quick-Scope opcional) ===
  const handleFireRightStart = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const t = e.changedTouches[0];
    if (!t) return;
    fireRightTouchIdRef.current = t.identifier;
    fireRightPrevRef.current = { x: t.clientX, y: t.clientY };
    setFiringRight(true);
    haptic(12);
    if (quickScopeFire && hud.activeWeapon?.category !== 'melee') {
      handlers.onSetAds(true);
    }
    handlers.onFireChange(true);
  };

  const handleFireRightMove = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (fireRightTouchIdRef.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === fireRightTouchIdRef.current) {
        const dx = t.clientX - fireRightPrevRef.current.x;
        const dy = t.clientY - fireRightPrevRef.current.y;
        fireRightPrevRef.current = { x: t.clientX, y: t.clientY };
        handlers.onLookDelta(dx, dy);
        break;
      }
    }
  };

  const handleFireRightEnd = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === fireRightTouchIdRef.current) {
        fireRightTouchIdRef.current = null;
        setFiringRight(false);
        if (!firingLeft) handlers.onFireChange(false);
        if (quickScopeFire && !holdingAds) {
          handlers.onSetAds(false);
        }
        break;
      }
    }
  };

  // === Botão de Mira (ADS): Segurar p/ Mirar e Soltar p/ Fechar OU Alternar ao Tocar ===
  const handleAdsTouchStart = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    lastTouchActionMsRef.current = performance.now();
    const t = e.changedTouches[0];
    haptic(8);
    if (adsMode === 'hold') {
      if (t) {
        adsTouchIdRef.current = t.identifier;
        adsPrevRef.current = { x: t.clientX, y: t.clientY };
      }
      setHoldingAds(true);
      handlers.onSetAds(true);
    } else {
      handlers.onToggleAds();
    }
  };

  const handleAdsTouchMove = (e: React.TouchEvent<HTMLButtonElement>) => {
    if (adsMode !== 'hold' || adsTouchIdRef.current === null) return;
    e.stopPropagation();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === adsTouchIdRef.current) {
        const dx = t.clientX - adsPrevRef.current.x;
        const dy = t.clientY - adsPrevRef.current.y;
        adsPrevRef.current = { x: t.clientX, y: t.clientY };
        handlers.onLookDelta(dx, dy);
        break;
      }
    }
  };

  const handleAdsTouchEnd = (e: React.TouchEvent<HTMLButtonElement>) => {
    if (adsMode !== 'hold') return;
    e.stopPropagation();
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (adsTouchIdRef.current === null || e.changedTouches[i].identifier === adsTouchIdRef.current) {
        adsTouchIdRef.current = null;
        setHoldingAds(false);
        handlers.onSetAds(false);
        break;
      }
    }
  };

  const updateVehPedal = (patch: Partial<typeof vehPedalRef.current>) => {
    vehPedalRef.current = { ...vehPedalRef.current, ...patch };
    handlers.onVehicleControl(vehPedalRef.current);
  };

  const hasInteraction = Boolean(hud.interactionPrompt);
  const nearVehiclePrompt = Boolean(
    hud.interactionPrompt && /Entrar|Pilotar|Veículo|Carro|Jipe|Buggy|Quad|Blindado|Helicóptero/i.test(hud.interactionPrompt)
  );
  const lootEntries = hud.lootMenu?.entries ?? EMPTY_LOOT_ENTRIES;

  return (
    <div className="zz-hud pointer-events-none fixed inset-0 z-20 overflow-hidden select-none touch-none">
      {/* Camada de Toque para Girar Câmera 360° (e Analógico Flutuante) */}
      <div
        onTouchStart={handleLookTouchStart}
        onTouchMove={handleLookTouchMove}
        onTouchEnd={handleLookTouchEnd}
        onTouchCancel={handleLookTouchEnd}
        className="pointer-events-auto absolute inset-0 z-0"
      />

      {/* Botões arrastáveis do HUD mobile: Loja/Mochila e Mapa. O HUD só é editado nas configurações. */}
      <DraggableHudButton
        storageKey="zonazero_inv_btn_pos"
        initial={{ x: 78, y: 8 }}
        uiScale={uiScale}
        label="LOJA / MOCHILA"
        onAction={handlers.onOpenInventory}
        className="border border-amber-500/60 bg-[#0B0E14]/94 text-amber-300"
      />
      <DraggableHudButton
        storageKey="zonazero_map_btn_pos"
        initial={{ x: 93, y: 8 }}
        uiScale={uiScale}
        label="MAPA"
        onAction={handlers.onOpenMap}
        className="border border-white/20 bg-[#0B0E14]/94 text-zinc-200"
      />

      {/* Pausa: engrenagem arrastável, fora da barra, para não cobrir os botões personalizados */}
      <button
        type="button"
        aria-label="Pausar / Configurações"
        onPointerDown={(e) => {
          e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          const cx = (pausePos.x / 100) * vp.vw;
          const cy = (pausePos.y / 100) * vp.vh;
          pauseDragRef.current = { dx: e.clientX - cx, dy: e.clientY - cy, moved: false };
        }}
        onPointerMove={(e) => {
          const drag = pauseDragRef.current;
          if (!drag) return;
          const nx = e.clientX - drag.dx;
          const ny = e.clientY - drag.dy;
          if (Math.hypot(nx - (pausePos.x / 100) * vp.vw, ny - (pausePos.y / 100) * vp.vh) > 6) {
            drag.moved = true;
          }
          setPausePos({
            x: Math.max(6, Math.min(94, (nx / vp.vw) * 100)),
            y: Math.max(6, Math.min(94, (ny / vp.vh) * 100)),
          });
        }}
        onPointerUp={() => {
          const drag = pauseDragRef.current;
          pauseDragRef.current = null;
          if (!drag) return;
          try {
            localStorage.setItem('zonazero_pause_btn_pos', JSON.stringify(pausePos));
          } catch {
            // ignora armazenamento indisponível
          }
          if (!drag.moved) {
            haptic(10);
            handlers.onOpenPause();
          }
        }}
        onPointerCancel={() => {
          pauseDragRef.current = null;
        }}
        style={{
          left: `${pausePos.x}%`,
          top: `${pausePos.y}%`,
          transform: 'translate(-50%, -50%)',
        }}
        className="pointer-events-auto fixed z-30 flex h-11 w-11 items-center justify-center rounded-full border border-amber-400/60 bg-[#0B0E14]/92 text-amber-300 shadow-lg active:scale-95"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="3.2" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" />
        </svg>
      </button>

      {/* OMBRO: botão dedicado para colocar o aliado no ombro e para soltá-lo.
          Fica sempre no HUD (duos/squad) e só habilita perto de um aliado caído. */}
      {hud.canCarryAlly && isGround && !hud.inVehicle && !hud.isDowned && (
        <button
          type="button"
          disabled={!hud.carryingAlly && !(hud.interactionPrompt ?? '').includes('Reanimar')}
          onTouchStart={(e) => runTouchAction(e, () => handlers.onCarryAlly?.(), 10)}
          onClick={() => runMouseClickAction(() => handlers.onCarryAlly?.())}
          style={{ right: '18%', bottom: '30%' }}
          className={`pointer-events-auto fixed z-30 flex min-h-[40px] min-w-[64px] flex-col items-center justify-center border px-3 py-1 font-display text-[10px] font-extrabold tracking-wider uppercase shadow active:scale-95 disabled:opacity-35 ${
            hud.carryingAlly
              ? 'border-amber-400/70 bg-[#1F1405]/92 text-amber-300'
              : 'border-emerald-400/60 bg-[#0B1A14]/92 text-emerald-300'
          }`}
          title={hud.carryingAlly ? 'Soltar o aliado do ombro' : 'Colocar o aliado no ombro'}
        >
          {hud.carryingAlly ? 'SOLTAR' : 'OMBRO'}
        </button>
      )}

      {/* 1. ANALÓGICO VIRTUAL 360° + TRAVA DE CORRIDA */}
      {layout.joystick.visible && (
        <div
          ref={joyZoneRef}
          onTouchStart={handleJoyTouchStart}
          onTouchMove={handleJoyTouchMove}
          onTouchEnd={handleJoyTouchEnd}
          onTouchCancel={handleJoyTouchEnd}
          style={{
            left: floatingJoyPos ? `${floatingJoyPos.x}px` : `${hudX(layout.joystick.x)}px`,
            top: floatingJoyPos ? `${floatingJoyPos.y}px` : `${layout.joystick.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.joystick.scale * uiScale})`,
            opacity: layout.joystick.opacity,
          }}
          className="pointer-events-auto absolute z-20 flex h-36 w-36 items-center justify-center rounded-full"
        >
          {/* Indicador de Auto-Sprint no topo do Analógico */}
          {autoSprintEnabled && (
            <div
              onTouchStart={(e) => {
                e.stopPropagation();
                lastTouchActionMsRef.current = performance.now();
                const next = !sprintLocked;
                setSprintLocked(next);
                haptic(10);
                if (next) {
                  setJoyKnob({ x: 0, y: -46 });
                  handlers.onMove(0, 1, true);
                } else {
                  setJoyKnob({ x: 0, y: 0 });
                  handlers.onMove(0, 0, false);
                }
              }}
              onClick={() =>
                runMouseClickAction(() => {
                  const next = !sprintLocked;
                  setSprintLocked(next);
                  if (next) {
                    setJoyKnob({ x: 0, y: -46 });
                    handlers.onMove(0, 1, true);
                  } else {
                    setJoyKnob({ x: 0, y: 0 });
                    handlers.onMove(0, 0, false);
                  }
                })
              }
              className={`absolute -top-6 flex items-center gap-1 border px-2.5 py-0.5 font-display text-[9px] font-bold tracking-wider uppercase transition-colors ${
                sprintLocked
                  ? 'border-amber-400 bg-amber-500 text-black shadow-[0_0_12px_rgba(245,158,11,0.7)]'
                  : 'border-white/20 bg-[#0B0E14]/90 text-zinc-300'
              }`}
            >
              <span>{sprintLocked ? 'CORRIDA TRAVADA' : 'SPRINT ↑'}</span>
            </div>
          )}

          {/* Anel Externo do Analógico (sem backdrop-blur para FPS máximo no mobile) */}
          <div className="relative flex h-28 w-28 items-center justify-center rounded-full border-2 border-white/25 bg-[#0B0E14]/72 shadow-[inset_0_0_18px_rgba(0,0,0,0.7)]">
            <div className="h-2 w-2 rounded-full bg-white/25" />
            <span className="absolute top-1.5 text-[9px] font-bold text-amber-400/80">▲</span>
            <span className="absolute bottom-1.5 text-[9px] font-bold text-white/35">▼</span>
            <span className="absolute left-2 text-[9px] font-bold text-white/35">◀</span>
            <span className="absolute right-2 text-[9px] font-bold text-white/35">▶</span>

            {/* Polegar Móvel (Thumbstick) */}
            <div
              style={{
                transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)`,
              }}
              className={`flex h-12 w-12 items-center justify-center rounded-full border-2 shadow-lg transition-transform duration-75 ${
                sprintLocked || Math.hypot(joyKnob.x, joyKnob.y) > 38
                  ? 'border-amber-300 bg-amber-500/90 text-black'
                  : 'border-white/60 bg-zinc-200/85 text-zinc-900'
              }`}
            >
              <div className="h-4 w-4 rounded-full bg-current opacity-60" />
            </div>
          </div>
        </div>
      )}

      {/* 2. BOTÃO DE TIRO DIREITO (MIRA + FOGO SIMULTÂNEO) */}
      {layout.fireRight.visible && canShootNow && (
        <button
          type="button"
          onTouchStart={handleFireRightStart}
          onTouchMove={handleFireRightMove}
          onTouchEnd={handleFireRightEnd}
          onTouchCancel={handleFireRightEnd}
          onMouseDown={() => {
            if (performance.now() - lastTouchActionMsRef.current < 420) return;
            setFiringRight(true);
            if (quickScopeFire && hud.activeWeapon?.category !== 'melee') handlers.onSetAds(true);
            handlers.onFireChange(true);
          }}
          onMouseUp={() => {
            if (performance.now() - lastTouchActionMsRef.current < 420) return;
            setFiringRight(false);
            if (!firingLeft) handlers.onFireChange(false);
            if (quickScopeFire && !holdingAds) handlers.onSetAds(false);
          }}
          style={{
            left: `${hudX(layout.fireRight.x)}px`,
            top: `${layout.fireRight.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.fireRight.scale * uiScale * (firingRight ? 0.93 : 1)})`,
            opacity: layout.fireRight.opacity,
          }}
          className={`pointer-events-auto absolute z-20 flex h-20 w-20 flex-col items-center justify-center rounded-full border-2 shadow-xl transition-transform ${
            firingRight
              ? 'border-amber-300 bg-red-500 text-white shadow-[0_0_24px_rgba(239,68,68,0.8)]'
              : 'border-red-400/80 bg-red-600/75 text-white'
          }`}
        >
          <div dangerouslySetInnerHTML={{ __html: layout.fireRight.icon }} className="h-8 w-8 stroke-current stroke-2" />
          <span className="font-display text-[9px] font-extrabold tracking-wider">
            {hud.activeWeapon?.category === 'melee'
              ? 'CORTAR'
              : quickScopeFire
                ? 'MIRAR+TIRO'
                : 'ATIRAR'}
          </span>
        </button>
      )}

      {/* 3. BOTÃO DE TIRO ESQUERDO (FIXO / CLAW) */}
      {layout.fireLeft.visible && canShootNow && (
        <button
          type="button"
          onTouchStart={(e) => {
            e.stopPropagation();
            lastTouchActionMsRef.current = performance.now();
            setFiringLeft(true);
            haptic(12);
            handlers.onFireChange(true);
          }}
          onTouchEnd={(e) => {
            e.stopPropagation();
            setFiringLeft(false);
            if (!firingRight) handlers.onFireChange(false);
          }}
          onTouchCancel={(e) => {
            e.stopPropagation();
            setFiringLeft(false);
            if (!firingRight) handlers.onFireChange(false);
          }}
          onMouseDown={() => {
            if (performance.now() - lastTouchActionMsRef.current < 420) return;
            setFiringLeft(true);
            handlers.onFireChange(true);
          }}
          onMouseUp={() => {
            if (performance.now() - lastTouchActionMsRef.current < 420) return;
            setFiringLeft(false);
            if (!firingRight) handlers.onFireChange(false);
          }}
          style={{
            left: `${hudX(layout.fireLeft.x)}px`,
            top: `${layout.fireLeft.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.fireLeft.scale * uiScale * (firingLeft ? 0.92 : 1)})`,
            opacity: layout.fireLeft.opacity,
          }}
          className={`pointer-events-auto absolute z-20 flex h-16 w-16 flex-col items-center justify-center rounded-full border-2 shadow-lg transition-transform ${
            firingLeft
              ? 'border-amber-300 bg-red-500 text-white'
              : 'border-red-400/75 bg-red-600/65 text-white'
          }`}
        >
          <div dangerouslySetInnerHTML={{ __html: layout.fireLeft.icon }} className="h-6 w-6 stroke-current stroke-2" />
          <span className="font-display text-[8px] font-bold">FOGO</span>
        </button>
      )}

      {/* 4. BOTÃO DE MIRA (ADS / LUNETA): Suporta SEGURAR (abre ao segurar, fecha ao soltar) ou ALTERNAR */}
      {layout.ads.visible && canShootNow && hud.activeWeapon?.category !== 'melee' && (
        <button
          type="button"
          onTouchStart={handleAdsTouchStart}
          onTouchMove={handleAdsTouchMove}
          onTouchEnd={handleAdsTouchEnd}
          onTouchCancel={handleAdsTouchEnd}
          onMouseDown={() => {
            if (performance.now() - lastTouchActionMsRef.current < 420) return;
            if (adsMode === 'hold') {
              setHoldingAds(true);
              handlers.onSetAds(true);
            } else {
              handlers.onToggleAds();
            }
          }}
          onMouseUp={() => {
            if (performance.now() - lastTouchActionMsRef.current < 420) return;
            if (adsMode === 'hold') {
              setHoldingAds(false);
              handlers.onSetAds(false);
            }
          }}
          onMouseLeave={() => {
            if (adsMode === 'hold' && holdingAds) {
              setHoldingAds(false);
              handlers.onSetAds(false);
            }
          }}
          style={{
            left: `${hudX(layout.ads.x)}px`,
            top: `${layout.ads.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.ads.scale * uiScale * (hud.isAds ? 0.94 : 1)})`,
            opacity: layout.ads.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          data-active={hud.isAds ? 'true' : undefined}
          title={adsMode === 'hold' ? 'Segurar para mirar' : 'Mirar'}
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.ads }} />
        </button>
      )}

      {/* 5. BOTÃO PULAR / SALTAR DO AVIÃO / ABRIR PARAQUEDAS */}
      {layout.jump.visible && !hud.inVehicle && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, handlers.onJump, 8)}
          onClick={() => runMouseClickAction(handlers.onJump)}
          style={{
            left: `${hudX(layout.jump.x)}px`,
            top: `${layout.jump.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.jump.scale * uiScale})`,
            opacity: layout.jump.opacity,
          }}
          className={`zz-round pointer-events-auto absolute z-20 flex items-center justify-center ${
            hud.phase === 'PLANE' || hud.phase === 'SKYDIVE' ? 'h-20 w-20' : 'h-14 w-14'
          }`}
          data-active={hud.phase === 'PLANE' || hud.phase === 'SKYDIVE' ? 'true' : undefined}
          title={hud.phase === 'PLANE' ? 'Saltar do avião' : hud.phase === 'SKYDIVE' ? 'Abrir paraquedas' : 'Pular'}
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.jump }} />
        </button>
      )}

      {/* 5.1 CAIR JUNTO COM O TIME (Duos/Squad): decisão tomada ainda no avião */}
      {hud.phase === 'PLANE' && hud.mode !== 'solo' && (
        <div
          style={{ transform: `scale(${uiScale})`, transformOrigin: 'bottom center' }}
          className="pointer-events-none fixed bottom-24 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5"
        >
          <button
            type="button"
            onTouchStart={(e) =>
              runTouchAction(e, () => handlers.onToggleJumpWithSquad?.(), 8)
            }
            onClick={() => runMouseClickAction(() => handlers.onToggleJumpWithSquad?.())}
            className={`pointer-events-auto flex items-center gap-2 border px-3 py-2 font-display text-[10px] font-extrabold tracking-wider shadow-lg active:scale-95 ${
              hud.jumpWithSquad
                ? 'border-emerald-400 bg-emerald-500/95 text-black'
                : 'border-white/30 bg-[#0B0E14]/92 text-zinc-300'
            }`}
            title="O time salta junto com você ou cada um no próprio ponto"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                hud.jumpWithSquad ? 'bg-black/70' : 'bg-zinc-500'
              }`}
            />
            {hud.jumpWithSquad ? 'CAIR JUNTO: SIM' : 'CAIR SOZINHO'}
          </button>

          {hud.jumpWithSquad && (hud.squadJumpChoices?.length ?? 0) > 0 && (
            <div className="pointer-events-auto flex max-w-[92vw] flex-wrap items-center justify-center gap-1 border border-white/25 bg-[#0B0E14]/92 px-1.5 py-1">
              <span className="px-0.5 font-display text-[9px] font-extrabold tracking-widest text-white/60">
                CAIR COM
              </span>
              <button
                type="button"
                onTouchStart={(e) =>
                  runTouchAction(e, () => handlers.onSelectJumpSquadMate?.(null), 8)
                }
                onClick={() => runMouseClickAction(() => handlers.onSelectJumpSquadMate?.(null))}
                className={`px-1.5 py-0.5 font-display text-[9px] font-extrabold tracking-wider active:scale-95 ${
                  hud.squadJumpTargetId
                    ? 'bg-white/10 text-zinc-300'
                    : 'bg-emerald-500 text-black'
                }`}
                title="Automático: salta atrás do primeiro aliado que pular"
              >
                AUTO
              </button>
              {(hud.squadJumpChoices ?? []).map((mate) => (
                <button
                  key={mate.id}
                  type="button"
                  onTouchStart={(e) =>
                    runTouchAction(e, () => handlers.onSelectJumpSquadMate?.(mate.id), 8)
                  }
                  onClick={() => runMouseClickAction(() => handlers.onSelectJumpSquadMate?.(mate.id))}
                  className={`max-w-[86px] truncate px-1.5 py-0.5 font-display text-[9px] font-extrabold tracking-wider active:scale-95 ${
                    hud.squadJumpTargetId === mate.id
                      ? 'bg-emerald-500 text-black'
                      : 'bg-white/10 text-zinc-300'
                  }`}
                  title={
                    mate.isHuman
                      ? `Cair junto com ${mate.name} (jogador)`
                      : `Cair junto com ${mate.name}`
                  }
                >
                  {mate.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {(hud.phase === 'SKYDIVE' || hud.phase === 'PARACHUTE') && hud.squadJumpFollowingName && (
        <button
          type="button"
          onTouchStart={(e) =>
            runTouchAction(e, () => handlers.onSelectJumpSquadMate?.(null), 8)
          }
          onClick={() => runMouseClickAction(() => handlers.onSelectJumpSquadMate?.(null))}
          style={{ transform: `scale(${uiScale})`, transformOrigin: 'bottom center' }}
          className="pointer-events-auto fixed bottom-24 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 border border-emerald-400 bg-emerald-500/95 px-3 py-2 font-display text-[10px] font-extrabold tracking-wider text-black shadow-lg active:scale-95"
          title="Soltar o velame e voar livre até o pouso"
        >
          SEGUINDO {hud.squadJumpFollowingName} · SOLTAR
        </button>
      )}

      {/* 6. BOTÃO AGACHAR / SLIDE 360° */}
      {layout.crouch.visible && isGround && !hud.inVehicle && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, handlers.onCrouchSlide, 8)}
          onClick={() => runMouseClickAction(handlers.onCrouchSlide)}
          style={{
            left: `${hudX(layout.crouch.x)}px`,
            top: `${layout.crouch.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.crouch.scale * uiScale})`,
            opacity: layout.crouch.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          data-active={hud.isSliding || hud.stance === 'crouch' ? 'true' : undefined}
          title={hud.isSprinting ? 'Slide' : 'Agachar'}
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.crouch }} />
        </button>
      )}

      {/* 7. BOTÃO DEITAR / DOLPHIN DIVE */}
      {layout.prone.visible && isGround && !hud.inVehicle && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, handlers.onProneDive, 8)}
          onClick={() => runMouseClickAction(handlers.onProneDive)}
          style={{
            left: `${hudX(layout.prone.x)}px`,
            top: `${layout.prone.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.prone.scale * uiScale})`,
            opacity: layout.prone.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          data-active={hud.stance === 'prone' || hud.isDiving ? 'true' : undefined}
          title={hud.isSprinting ? 'Dolphin dive' : 'Deitar'}
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.prone }} />
        </button>
      )}

      {/* 8. BOTÃO RECARREGAR */}
      {layout.reload.visible && canShootNow && hud.activeWeapon && hud.activeWeapon.category !== 'melee' && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, handlers.onReload, 8)}
          onClick={() => runMouseClickAction(handlers.onReload)}
          style={{
            left: `${hudX(layout.reload.x)}px`,
            top: `${layout.reload.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.reload.scale * uiScale})`,
            opacity: layout.reload.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          data-active={hud.isReloading ? 'true' : undefined}
          title={`Recarregar (${hud.activeWeapon.ammoInMag}/${hud.activeWeapon.magSize})`}
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.reload }} />
        </button>
      )}

      {/* FAÇA DE COMBATE */}
      {layout.knife.visible && isGround && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, () => handlers.onSelectWeapon(2), 8)}
          onClick={() => runMouseClickAction(() => handlers.onSelectWeapon(2))}
          style={{
            left: `${hudX(layout.knife.x)}px`,
            top: `${layout.knife.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.knife.scale * uiScale})`,
            opacity: layout.knife.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          data-active={hud.inventory.activeSlot === 2 ? 'true' : undefined}
          title="Faca"
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.knife }} />
        </button>
      )}

      {/* BOTÃO DE FINALIZAÇÃO FURTIVA (CAVEIRA): toque único */}
      {layout.finish.visible && isGround && !hud.inVehicle && !hud.isDowned && (
        <button
          type="button"
          onTouchStart={(e) => {
            e.stopPropagation();
            runTouchAction(e, handlers.onFinishMove, 18);
          }}
          onClick={() => runMouseClickAction(handlers.onFinishMove)}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            left: `${hudX(layout.finish.x)}px`,
            top: `${layout.finish.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.finish.scale * uiScale})`,
            opacity: layout.finish.opacity,
          }}
          className="pointer-events-auto absolute z-20 flex h-14 w-14 flex-col items-center justify-center overflow-hidden rounded-full border-2 border-red-400/80 bg-[#0B0E14]/92 text-red-200 shadow-[0_0_14px_rgba(239,68,68,0.35)] active:scale-90"
          title="Toque para finalizar pelas costas do alvo"
        >
          <span className="relative block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.skull }} />
          <span className="relative font-display text-[7px] font-bold leading-none">FINALIZAR</span>
        </button>
      )}

      {/* GRANADA (toque lança · segure para trocar o tipo) */}
      {layout.grenade.visible && isGround && !hud.inVehicle && (
        <button
          type="button"
          onTouchStart={(e) => {
            e.stopPropagation();
            lastTouchActionMsRef.current = performance.now();
            haptic(10);
            grenadeLongPressRef.current = false;
            if (grenadeHoldTimerRef.current !== null) window.clearTimeout(grenadeHoldTimerRef.current);
            grenadeHoldTimerRef.current = window.setTimeout(() => {
              grenadeHoldTimerRef.current = null;
              grenadeLongPressRef.current = true;
              handlers.onCycleGrenade();
            }, 480);
          }}
          onTouchEnd={(e) => {
            e.stopPropagation();
            if (grenadeHoldTimerRef.current !== null) {
              window.clearTimeout(grenadeHoldTimerRef.current);
              grenadeHoldTimerRef.current = null;
            }
            if (!grenadeLongPressRef.current) handlers.onThrowGrenade();
            grenadeLongPressRef.current = false;
          }}
          onTouchCancel={(e) => {
            e.stopPropagation();
            if (grenadeHoldTimerRef.current !== null) {
              window.clearTimeout(grenadeHoldTimerRef.current);
              grenadeHoldTimerRef.current = null;
            }
            grenadeLongPressRef.current = false;
          }}
          onClick={() => runMouseClickAction(handlers.onThrowGrenade)}
          style={{
            left: `${hudX(layout.grenade.x)}px`,
            top: `${layout.grenade.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.grenade.scale * uiScale})`,
            opacity: layout.grenade.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          data-active={hud.inventory.grenades[hud.inventory.activeGrenade] <= 0 ? 'false' : undefined}
          title="Granada: toque para lançar, segure para trocar"
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.grenade }} />
        </button>
      )}

      {/* KIT MÉDICO */}
      {layout.medkit.visible && isGround && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, () => handlers.onQuickHeal('med'), 8)}
          onClick={() => runMouseClickAction(() => handlers.onQuickHeal('med'))}
          style={{
            left: `${hudX(layout.medkit.x)}px`,
            top: `${layout.medkit.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.medkit.scale * uiScale})`,
            opacity: layout.medkit.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          title="Kit médico"
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.medkit }} />
        </button>
      )}

      {/* PLACA DE BLINDAGEM */}
      {layout.plate.visible && isGround && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, () => handlers.onQuickHeal('plate'), 8)}
          onClick={() => runMouseClickAction(() => handlers.onQuickHeal('plate'))}
          style={{
            left: `${hudX(layout.plate.x)}px`,
            top: `${layout.plate.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.plate.scale * uiScale})`,
            opacity: layout.plate.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          title="Placa de blindagem"
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: ROUND_ICONS.plate }} />
        </button>
      )}

      {/* ESTIMULANTE */}
      {layout.stim.visible && isGround && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, () => handlers.onQuickHeal('stim'), 8)}
          onClick={() => runMouseClickAction(() => handlers.onQuickHeal('stim'))}
          style={{
            left: `${hudX(layout.stim.x)}px`,
            top: `${layout.stim.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.stim.scale * uiScale})`,
            opacity: layout.stim.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          title="Estimulante"
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: layout.stim.icon }} />
        </button>
      )}

      {/* HABILIDADE DO BOSS */}
      {layout.ability.visible && isGround && !hud.inVehicle && !hud.isDowned && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, () => handlers.onBossAbility?.(), 8)}
          onClick={() => runMouseClickAction(() => handlers.onBossAbility?.())}
          style={{
            left: `${hudX(layout.ability.x)}px`,
            top: `${layout.ability.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.ability.scale * uiScale})`,
            opacity: layout.ability.opacity,
          }}
          className="zz-round pointer-events-auto absolute z-20 flex h-14 w-14 items-center justify-center"
          title="Habilidade do Boss"
        >
          <span className="block h-8 w-8" dangerouslySetInnerHTML={{ __html: layout.ability.icon }} />
        </button>
      )}

      {/* 9. BOTÃO GANCHO TÁTICO */}
      {layout.grapple.visible && isGround && !hud.inVehicle && hud.grapple.hasGrapple && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, handlers.onGrapple, 10)}
          onClick={() => runMouseClickAction(handlers.onGrapple)}
          style={{
            left: `${hudX(layout.grapple.x)}px`,
            top: `${layout.grapple.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.grapple.scale * uiScale})`,
            opacity: layout.grapple.opacity,
          }}
          className={`pointer-events-auto absolute z-20 flex h-13 w-13 flex-col items-center justify-center rounded-full border-2 shadow-lg active:scale-90 ${
            hud.grapple.active
              ? 'border-amber-300 bg-amber-500 text-black'
              : hud.grapple.cooldown > 0
                ? 'border-white/15 bg-zinc-900/80 text-zinc-500'
                : hud.grapple.inRange
                  ? 'border-emerald-400 bg-emerald-500/30 text-emerald-200 shadow-[0_0_14px_rgba(16,185,129,0.5)]'
                  : 'border-white/30 bg-[#0B0E14]/88 text-zinc-200'
          }`}
        >
          <div dangerouslySetInnerHTML={{ __html: layout.grapple.icon }} className="h-5 w-5 stroke-current stroke-2" />
          <span className="font-display text-[8px] font-bold">
            {hud.grapple.active ? 'SOLTAR' : hud.grapple.targetIsTree ? 'ÁRVORE' : 'GANCHO'}
          </span>
          <span className="font-mono-tabular text-[7px]">
            {hud.grapple.active
              ? 'IMPULSO'
              : !hud.grapple.hasGrapple
                ? 'SEM'
                : hud.grapple.cooldown > 0
                  ? `${Math.ceil(hud.grapple.cooldown)}s`
                  : (hud.grapple.charges ?? 0) <= 0
                    ? `REC ${Math.ceil(hud.grapple.rechargeTimer ?? 0)}s`
                    : hud.grapple.inRange
                      ? `${hud.grapple.targetDistance}m`
                      : 'PRONTO'}
          </span>
        </button>
      )}

      {/* 10. BOTÃO DE MARCAÇÃO TÁTICA (PING) */}
      {layout.ping.visible && isGround && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, handlers.onPing, 8)}
          onClick={() => runMouseClickAction(handlers.onPing)}
          style={{
            left: `${hudX(layout.ping.x)}px`,
            top: `${layout.ping.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.ping.scale * uiScale})`,
            opacity: layout.ping.opacity,
          }}
          className="pointer-events-auto absolute z-20 flex h-11 w-11 flex-col items-center justify-center rounded-full border border-amber-400/60 bg-[#0B0E14]/88 text-amber-300 shadow active:scale-90"
        >
          <div dangerouslySetInnerHTML={{ __html: layout.ping.icon }} className="h-5 w-5 stroke-current stroke-2" />
          <span className="font-display text-[7px] font-bold">MARCAR</span>
        </button>
      )}

      {/* 11. BOTÕES DE INCLINAR (LEAN ESQ / DIR) */}
      {layout.leanLeft.visible && isGround && !hud.inVehicle && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, () => handlers.onLean(hud.leanDir < 0 ? 0 : -1), 6)}
          onClick={() => runMouseClickAction(() => handlers.onLean(hud.leanDir < 0 ? 0 : -1))}
          style={{
            left: `${hudX(layout.leanLeft.x)}px`,
            top: `${layout.leanLeft.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.leanLeft.scale * uiScale})`,
            opacity: layout.leanLeft.opacity,
          }}
          className={`pointer-events-auto absolute z-20 flex h-11 w-11 items-center justify-center rounded-full border font-display text-[10px] font-bold ${
            hud.leanDir < 0
              ? 'border-amber-400 bg-amber-500 text-black'
              : 'border-white/25 bg-[#0B0E14]/85 text-zinc-200'
          }`}
        >
          <div dangerouslySetInnerHTML={{ __html: layout.leanLeft.icon }} className="h-5 w-5 stroke-current stroke-2" />
          <span className="font-display text-[7px] font-bold">INCLINAR</span>
        </button>
      )}

      {layout.leanRight.visible && isGround && !hud.inVehicle && (
        <button
          type="button"
          onTouchStart={(e) => runTouchAction(e, () => handlers.onLean(hud.leanDir > 0 ? 0 : 1), 6)}
          onClick={() => runMouseClickAction(() => handlers.onLean(hud.leanDir > 0 ? 0 : 1))}
          style={{
            left: `${hudX(layout.leanRight.x)}px`,
            top: `${layout.leanRight.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.leanRight.scale * uiScale})`,
            opacity: layout.leanRight.opacity,
          }}
          className={`pointer-events-auto absolute z-20 flex h-11 w-11 items-center justify-center rounded-full border font-display text-[10px] font-bold ${
            hud.leanDir > 0
              ? 'border-amber-400 bg-amber-500 text-black'
              : 'border-white/25 bg-[#0B0E14]/85 text-zinc-200'
          }`}
        >
          <div dangerouslySetInnerHTML={{ __html: layout.leanRight.icon }} className="h-5 w-5 stroke-current stroke-2" />
          <span className="font-display text-[7px] font-bold">INCLINAR</span>
        </button>
      )}

      {/* 12. ABA INTERATIVA DE SAQUE (personalizável no HUD).
          Substitui o antigo botão "PEGAR/INTERAGIR": com loot por perto lista os itens
          (toque pega) e, sem loot, a mesma aba executa a ação de interagir. */}
      {layout.loot.visible &&
        isGround &&
        !hud.inVehicle &&
        (lootEntries.length > 0 || (hasInteraction && !nearVehiclePrompt && !hud.nearVehicle)) && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              left: `${hudX(layout.loot.x)}px`,
              top: `${layout.loot.y}%`,
              transform: `translate(-50%, -50%) scale(${layout.loot.scale * uiScale})`,
              opacity: layout.loot.opacity,
            }}
            className="pointer-events-auto absolute z-30 w-60 overflow-hidden rounded-md border border-white/15 bg-[#070A10]/95 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.04] px-2.5 py-1">
              <span className="font-display text-[10px] font-extrabold tracking-[0.18em] text-amber-400">
                {lootEntries.length > 0 ? 'SAQUE' : 'INTERAGIR'}
              </span>
              <span className="font-mono-tabular text-[9px] text-zinc-400">
                {lootEntries.length > 0 ? 'TOQUE = PEGAR' : 'TOQUE = AÇÃO'}
              </span>
            </div>
            {lootEntries.length > 0 ? (
              <div className="flex max-h-[38vh] flex-col overflow-y-auto py-0.5">
                {lootEntries.map((entry, idx) => {
                  const active = idx === hud.lootMenu!.selected;
                  const color = RARITY_COLORS[entry.rarity]?.hex || '#A1A1AA';
                  return (
                    <button
                      type="button"
                      key={entry.id}
                      onClick={() => handlers.onLootPick?.(entry.id)}
                      className={`flex w-full items-center gap-2 px-2 py-2.5 text-left text-[11px] transition-colors ${
                        active ? 'bg-amber-500/15 text-white' : 'text-zinc-300 active:bg-white/10'
                      }`}
                    >
                      <span
                        className={`h-3.5 w-[3px] shrink-0 rounded-sm ${active ? 'bg-amber-400' : 'bg-transparent'}`}
                      />
                      <span
                        className="h-2 w-2 shrink-0 rounded-sm"
                        style={{ backgroundColor: color }}
                      />
                      <span
                        className="min-w-0 flex-1 truncate font-semibold"
                        style={{ color: active ? '#fff' : color }}
                      >
                        {entry.label}
                      </span>
                      <span className="shrink-0 font-mono-tabular text-[9px] text-zinc-500">
                        {entry.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                onTouchStart={(e) => runTouchAction(e, handlers.onInteract, 10)}
                onClick={() => runMouseClickAction(handlers.onInteract)}
                className="flex w-full items-center gap-2 px-3 py-3 text-left active:bg-white/10"
              >
                <span
                  className="block h-5 w-5 shrink-0 text-amber-300"
                  dangerouslySetInnerHTML={{ __html: layout.loot.icon }}
                />
                <span className="min-w-0 flex-1 truncate font-display text-[11px] font-bold text-white">
                  {hud.interactionPrompt?.replace(/\[[EFVG]\]\s*/i, '')}
                </span>
                <span className="shrink-0 font-mono-tabular text-[10px] font-bold text-amber-300">
                  PEGAR
                </span>
              </button>
            )}
          </div>
        )}

      {/* 13. CONTROLES DE VEÍCULO */}
      {layout.vehicle.visible && isGround && (nearVehiclePrompt || hud.inVehicle) && (
        <div
          style={{
            left: `${hudX(layout.vehicle.x)}px`,
            top: `${layout.vehicle.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.vehicle.scale * uiScale})`,
            opacity: layout.vehicle.opacity,
          }}
          className="pointer-events-auto absolute z-30 flex items-center gap-2"
        >
          {!hud.inVehicle ? (
            <button
              type="button"
              onTouchStart={(e) => runTouchAction(e, handlers.onVehicleEnterExit, 10)}
              onClick={() => runMouseClickAction(handlers.onVehicleEnterExit)}
              className="zz-pill border-2 border-sky-400 bg-sky-500/95 px-4 py-2 font-display text-xs font-extrabold text-black shadow-lg active:scale-95"
            >
              ENTRAR NO VEÍCULO
            </button>
          ) : (
            <>
              <button
                type="button"
                onTouchStart={(e) => runTouchAction(e, handlers.onVehicleSwitchSeat, 8)}
                onClick={() => runMouseClickAction(handlers.onVehicleSwitchSeat)}
                className={`zz-pill border-2 px-3 py-1.5 font-display text-xs font-extrabold shadow-lg active:scale-95 ${
                  hud.inVehicleSeat !== 'driver'
                    ? 'border-sky-400 bg-sky-500/95 text-black'
                    : 'border-emerald-400 bg-emerald-500/95 text-black'
                }`}
              >
                {hud.inVehicleSeat !== 'driver' ? 'DIRIGIR' : 'TROCAR BANCO (ATIRAR)'}
              </button>

              <button
                type="button"
                onTouchStart={(e) => runTouchAction(e, handlers.onVehicleEnterExit, 10)}
                onClick={() => runMouseClickAction(handlers.onVehicleEnterExit)}
                className="zz-pill border-2 border-red-400 bg-red-600/90 px-3 py-1.5 font-display text-xs font-extrabold text-white shadow-lg active:scale-95"
              >
                SAIR
              </button>
            </>
          )}
        </div>
      )}

      {/* PEDAIS DEDICADOS DO MOTORISTA NO VEÍCULO */}
      {isGround && isDriver && (
        <div
          style={{
            transform: `scale(${uiScale})`,
            transformOrigin: 'bottom right',
          }}
          className="pointer-events-auto fixed bottom-16 right-3 z-20 flex items-end gap-2 sm:bottom-20 sm:right-5"
        >
          {hud.vehicleType === 'helicopter' && (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onTouchStart={(e) => {
                  e.stopPropagation();
                  updateVehPedal({ ascend: 1 });
                }}
                onTouchEnd={(e) => {
                  e.stopPropagation();
                  updateVehPedal({ ascend: 0 });
                }}
                className="zz-pill flex h-14 w-14 items-center justify-center border border-sky-400/60 bg-sky-950/90 font-display text-xs font-bold text-sky-200 active:scale-95"
              >
                SUBIR ▲
              </button>
              <button
                type="button"
                onTouchStart={(e) => {
                  e.stopPropagation();
                  updateVehPedal({ ascend: -1 });
                }}
                onTouchEnd={(e) => {
                  e.stopPropagation();
                  updateVehPedal({ ascend: 0 });
                }}
                className="zz-pill flex h-14 w-14 items-center justify-center border border-white/25 bg-[#0B0E14]/90 font-display text-xs font-bold text-zinc-200 active:scale-95"
              >
                DESCER ▼
              </button>
            </div>
          )}

          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              updateVehPedal({ throttle: -1, brake: true });
            }}
            onTouchEnd={(e) => {
              e.stopPropagation();
              updateVehPedal({ throttle: 0, brake: false });
            }}
            className="zz-pill flex h-16 w-14 flex-col items-center justify-center border-2 border-red-400/70 bg-red-950/85 font-display text-xs font-bold text-red-200 shadow-lg active:scale-95"
          >
            <span>FREIO</span>
            <span className="text-[9px]">RÉ</span>
          </button>

          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              updateVehPedal({ throttle: 1, brake: false });
            }}
            onTouchEnd={(e) => {
              e.stopPropagation();
              updateVehPedal({ throttle: 0 });
            }}
            className="zz-pill flex h-24 w-16 flex-col items-center justify-center border-2 border-emerald-400 bg-emerald-600/85 font-display text-xs font-extrabold text-white shadow-lg active:scale-95"
          >
            <span>ACELERAR</span>
            <span className="mt-1 font-mono-tabular text-[10px]">{hud.vehicleSpeedKmh} km/h</span>
          </button>
        </div>
      )}

      {/* 14. BARRA RÁPIDA DE TROCA DE ARMAS */}
      {layout.weapons.visible && isGround && (
        <div
          style={{
            left: `${hudX(layout.weapons.x)}px`,
            top: `${layout.weapons.y}%`,
            transform: `translate(-50%, -50%) scale(${layout.weapons.scale * uiScale})`,
            opacity: layout.weapons.opacity,
          }}
          className="pointer-events-auto absolute z-20 flex items-center gap-1.5"
        >
          {([0, 1, 2] as const).map((slot) => {
            const inst = hud.inventory.weapons[slot];
            const active = hud.inventory.activeSlot === slot;
            const def = inst ? WEAPONS[inst.defId] : null;
            const isKnife = slot === 2;
            const rarityHex = isKnife
              ? '#10b981'
              : inst
                ? RARITY_COLORS[inst.rarity].hex
                : '#52525b';
            return (
              <button
                key={slot}
                type="button"
                onTouchStart={(e) => runTouchAction(e, () => handlers.onSelectWeapon(slot), 8)}
                onClick={() => runMouseClickAction(() => handlers.onSelectWeapon(slot))}
                style={{
                  borderColor: active ? '#f59e0b' : rarityHex,
                }}
                className={`zz-pill flex h-12 ${
                  isKnife ? 'min-w-[78px]' : 'min-w-[96px]'
                } flex-col justify-between border-2 px-2 py-1 text-left shadow-lg transition-transform active:scale-95 ${
                  active ? 'bg-[#141A24]/95 ring-1 ring-amber-400/50' : 'bg-[#0B0E14]/88'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-display text-[10px] font-bold text-white">
                    {def ? def.name : `SLOT ${slot + 1}`}
                  </span>
                  <span className="font-mono-tabular text-[9px] font-bold text-amber-400">
                    #{slot + 1}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono-tabular text-[9px] text-zinc-300">
                  <span style={{ color: rarityHex }}>
                    {isKnife ? 'FIXA' : inst ? RARITY_COLORS[inst.rarity].label : 'Vazio'}
                  </span>
                  {inst && def && (
                    <span className="font-bold text-white">
                      {isKnife ? '∞' : `${inst.ammoInMag}/${hud.inventory.ammo[def.ammoType]}`}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

    </div>
  );
};
