import { GameSettings } from './types';

export type MobileHudElementId =
  | 'joystick'
  | 'fireRight'
  | 'fireLeft'
  | 'ads'
  | 'jump'
  | 'crouch'
  | 'prone'
  | 'reload'
  | 'grapple'
  | 'loot'
  | 'vehicle'
  | 'weapons'
  | 'knife'
  | 'finish'
  | 'grenade'
  | 'medkit'
  | 'plate'
  | 'stim'
  | 'ability'
  | 'ping'
  | 'leanLeft'
  | 'leanRight';

export const MOBILE_HUD_MIN_SCALE = 0.25;
export const MOBILE_HUD_MAX_SCALE = 3.5;

export interface MobileHudItemConfig {
  id: MobileHudElementId;
  label: string;
  icon: string; // SVG inline ou nome de ícone
  x: number; // 0..100 (% da largura da tela)
  y: number; // 0..100 (% da altura da tela)
  scale: number; // 0.25..3.50 (25% .. 350% livre)
  opacity: number; // 0.15..1.0
  visible: boolean;
}

export type MobileHudLayout = Record<MobileHudElementId, MobileHudItemConfig>;
export type MobileHudPreset = '2fingers' | '3claw' | '4pro';

const MOBILE_HUD_STORAGE_KEY = 'zonazero_mobile_hud_v1';

export const DEFAULT_MOBILE_HUD_2FINGERS: MobileHudLayout = {
  joystick: {
    id: 'joystick',
    label: 'Analógico 360°',
    icon: '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="20" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="8" fill="currentColor" opacity="0.3"/></svg>',
    x: 16,
    y: 73,
    scale: 1.0,
    opacity: 0.9,
    visible: true,
  },
  fireRight: {
    id: 'fireRight',
    label: 'Atirar (Mira Livre)',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 L24 30 M16 22 L24 30 L32 22" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: 88,
    y: 88,
    scale: 1.15,
    opacity: 0.95,
    visible: true,
  },
  fireLeft: {
    id: 'fireLeft',
    label: 'Atirar Esq. (Fixo)',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 L24 30 M16 22 L24 30 L32 22" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: 24,
    y: 44,
    scale: 0.95,
    opacity: 0.85,
    visible: true,
  },
  ads: {
    id: 'ads',
    label: 'Mirar (ADS)',
    icon: '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="18" stroke="currentColor" stroke-width="2.5"/><path d="M24 8 V16 M24 32 V40 M8 24 H16 M32 24 H40" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    x: 81,
    y: 36,
    scale: 1.0,
    opacity: 0.92,
    visible: true,
  },
  jump: {
    id: 'jump',
    label: 'Pular / Paraquedas',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 38 V22 L16 30 M24 22 L32 30" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 38 C12 32 18 28 24 28 C30 28 36 32 36 38" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    x: 71,
    y: 68,
    scale: 0.95,
    opacity: 0.9,
    visible: true,
  },
  crouch: {
    id: 'crouch',
    label: 'Agachar / Slide 360°',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M16 28 L24 38 L32 28" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 18 V38" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    x: 81,
    y: 68,
    scale: 0.95,
    opacity: 0.9,
    visible: true,
  },
  prone: {
    id: 'prone',
    label: 'Deitar / Mergulho',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M12 30 L36 30" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M24 18 L24 30" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    x: 91,
    y: 68,
    scale: 0.9,
    opacity: 0.88,
    visible: true,
  },
  reload: {
    id: 'reload',
    label: 'Recarregar',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 14 A14 14 0 0 1 14 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M20 14 L14 20 L14 14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: 91,
    y: 36,
    scale: 0.92,
    opacity: 0.9,
    visible: true,
  },
  grapple: {
    id: 'grapple',
    label: 'Gancho Tático',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 V20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M16 20 L24 28 L32 20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="20" r="4" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
    x: 60,
    y: 50,
    scale: 0.92,
    opacity: 0.9,
    visible: true,
  },
  loot: {
    id: 'loot',
    label: 'Aba de Saque / Interagir',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 18 L24 8 L14 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 8 V38" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M12 38 L36 38" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
    x: 62,
    y: 58,
    scale: 1.05,
    opacity: 0.95,
    visible: true,
  },
  vehicle: {
    id: 'vehicle',
    label: 'Veículo / Trocar Banco',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M8 34 L12 18 L36 18 L40 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="14" cy="34" r="4" stroke="currentColor" stroke-width="2"/><circle cx="34" cy="34" r="4" stroke="currentColor" stroke-width="2"/></svg>',
    x: 50,
    y: 74,
    scale: 1.0,
    opacity: 0.94,
    visible: true,
  },
  weapons: {
    id: 'weapons',
    label: 'Troca de Armas (1 / 2)',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 18 L24 8 L14 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 8 V38" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="24" cy="24" r="6" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
    x: 50,
    y: 90,
    scale: 1.0,
    opacity: 0.92,
    visible: true,
  },
  knife: {
    id: 'knife',
    label: 'Faca de Combate',
    icon: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M17 31.5 33.5 11c1.6-2 4.4-2.4 6.2-.8 1.7 1.6 1.5 4.4-.3 6L23 32.6z" fill="currentColor"/><path d="M12 34l-3 3" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M9 31.5 6 36l5.5 1.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: 71,
    y: 36,
    scale: 1.0,
    opacity: 0.92,
    visible: true,
  },
  finish: {
    id: 'finish',
    label: 'Finalização Furtiva (Caveira)',
    icon: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M24 5C14.6 5 7.5 12 7.5 21.3c0 5.6 2.6 10.6 6.9 13.8V41c0 1.1.9 2 2 2h2.1v-5.3h3.4V43h4.2v-5.3h3.4V43h2.1c1.1 0 2-.9 2-2v-5.9c4.3-3.2 6.9-8.2 6.9-13.8C40.5 12 33.4 5 24 5Z" fill="currentColor"/><ellipse cx="17.2" cy="22" rx="3.4" ry="4.2" fill="#0B0E14"/><ellipse cx="30.8" cy="22" rx="3.4" ry="4.2" fill="#0B0E14"/><path d="M24 26.5l-2.4 4.2h4.8z" fill="#0B0E14"/><path d="M19 34.5h10V37H19z" fill="#0B0E14"/></svg>',
    x: 60,
    y: 36,
    scale: 1.0,
    opacity: 0.94,
    visible: true,
  },
  grenade: {
    id: 'grenade',
    label: 'Granada',
    icon: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><circle cx="22" cy="28" r="11" fill="currentColor"/><path d="M22 17v-3h4v3" stroke="currentColor" stroke-width="2.6"/><path d="M26 14l6-3 3 5-4 2" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M33 16c4 3 5 8 4 13" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
    x: 71,
    y: 52,
    scale: 1.0,
    opacity: 0.92,
    visible: true,
  },
  medkit: {
    id: 'medkit',
    label: 'Kit Médico',
    icon: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><rect x="7" y="14" width="34" height="26" rx="5" fill="currentColor"/><path d="M18 14v-3a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3" stroke="currentColor" stroke-width="3"/><path d="M24 21v12M18 27h12" stroke="#4e545b" stroke-width="4" stroke-linecap="round"/></svg>',
    x: 81,
    y: 52,
    scale: 1.0,
    opacity: 0.92,
    visible: true,
  },
  plate: {
    id: 'plate',
    label: 'Placa de Blindagem',
    icon: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M14 13h20l-2 23a4 4 0 0 1-4 3.6h-8A4 4 0 0 1 16 36z" fill="currentColor"/><path d="M20 13V8.5h8V13" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="24" cy="14" r="2.2" fill="#4e545b"/></svg>',
    x: 91,
    y: 52,
    scale: 1.0,
    opacity: 0.92,
    visible: true,
  },
  stim: {
    id: 'stim',
    label: 'Estimulante',
    icon: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><rect x="20" y="6" width="8" height="10" rx="2" fill="currentColor"/><rect x="14" y="14" width="20" height="28" rx="4" fill="currentColor"/><path d="M24 22v12M18 28h12" stroke="#0B0E14" stroke-width="3" stroke-linecap="round"/></svg>',
    x: 71,
    y: 52,
    scale: 1.0,
    opacity: 0.92,
    visible: true,
  },
  ability: {
    id: 'ability',
    label: 'Habilidade do Boss',
    icon: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><polygon points="24,4 30,18 46,18 33,28 38,44 24,34 10,44 15,28 2,18 18,18" fill="currentColor"/></svg>',
    x: 60,
    y: 52,
    scale: 1.0,
    opacity: 0.94,
    visible: true,
  },
  ping: {
    id: 'ping',
    label: 'Marcar (Ping)',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 L24 30 M16 22 L24 30 L32 22" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="34" r="4" fill="currentColor"/></svg>',
    x: 92,
    y: 22,
    scale: 0.88,
    opacity: 0.86,
    visible: true,
  },
  leanLeft: {
    id: 'leanLeft',
    label: 'Inclinar Esq.',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 14 L14 24 L34 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: 31,
    y: 54,
    scale: 0.85,
    opacity: 0.8,
    visible: false,
  },
  leanRight: {
    id: 'leanRight',
    label: 'Inclinar Dir.',
    icon: '<svg viewBox="0 0 48 48" fill="none"><path d="M14 14 L34 24 L14 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: 38,
    y: 54,
    scale: 0.85,
    opacity: 0.8,
    visible: false,
  },
};

export function getPresetMobileHudLayout(preset: MobileHudPreset): MobileHudLayout {
  const base: MobileHudLayout = JSON.parse(JSON.stringify(DEFAULT_MOBILE_HUD_2FINGERS));
  if (preset === '3claw') {
    base.fireLeft = { ...base.fireLeft, x: 14, y: 24, scale: 1.25, opacity: 0.95, visible: true };
    base.fireRight = { ...base.fireRight, x: 88, y: 88, scale: 1.05, opacity: 0.9, visible: true };
    base.ads = { ...base.ads, x: 81, y: 36, scale: 1.08, opacity: 0.94, visible: true };
    base.leanLeft = { ...base.leanLeft, x: 26, y: 36, visible: true };
    base.leanRight = { ...base.leanRight, x: 33, y: 36, visible: true };
  } else if (preset === '4pro') {
    base.fireLeft = { ...base.fireLeft, x: 13, y: 22, scale: 1.32, opacity: 0.95, visible: true };
    base.ads = { ...base.ads, x: 81, y: 36, scale: 1.12, opacity: 0.95, visible: true };
    base.jump = { ...base.jump, x: 71, y: 68, scale: 1.05, opacity: 0.92, visible: true };
    base.crouch = { ...base.crouch, x: 81, y: 68, scale: 1.05, opacity: 0.92, visible: true };
    base.fireRight = { ...base.fireRight, x: 88, y: 88, scale: 1.05, opacity: 0.9, visible: true };
    base.leanLeft = { ...base.leanLeft, x: 26, y: 28, visible: true };
    base.leanRight = { ...base.leanRight, x: 33, y: 28, visible: true };
  }
  return base;
}

const ICON_FALLBACK: Record<MobileHudElementId, string> = {
  joystick: '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="20" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="8" fill="currentColor" opacity="0.3"/></svg>',
  fireRight: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 L24 30 M16 22 L24 30 L32 22" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  fireLeft: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 L24 30 M16 22 L24 30 L32 22" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  ads: '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="18" stroke="currentColor" stroke-width="2.5"/><path d="M24 8 V16 M24 32 V40 M8 24 H16 M32 24 H40" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  jump: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 38 V22 L16 30 M24 22 L32 30" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 38 C12 32 18 28 24 28 C30 28 36 32 36 38" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  crouch: '<svg viewBox="0 0 48 48" fill="none"><path d="M16 28 L24 38 L32 28" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 18 V38" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  prone: '<svg viewBox="0 0 48 48" fill="none"><path d="M12 30 L36 30" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M24 18 L24 30" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  reload: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 14 A14 14 0 0 1 14 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M20 14 L14 20 L14 14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  grapple: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 V20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M16 20 L24 28 L32 20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="20" r="4" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
  loot: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 18 L24 8 L14 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 8 V38" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M12 38 L36 38" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
  vehicle: '<svg viewBox="0 0 48 48" fill="none"><path d="M8 34 L12 18 L36 18 L40 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="14" cy="34" r="4" stroke="currentColor" stroke-width="2"/><circle cx="34" cy="34" r="4" stroke="currentColor" stroke-width="2"/></svg>',
  weapons: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 18 L24 8 L14 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 8 V38" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="24" cy="24" r="6" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
  knife: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M17 31.5 33.5 11c1.6-2 4.4-2.4 6.2-.8 1.7 1.6 1.5 4.4-.3 6L23 32.6z" fill="currentColor"/><path d="M12 34l-3 3" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M9 31.5 6 36l5.5 1.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  finish: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M24 5C14.6 5 7.5 12 7.5 21.3c0 5.6 2.6 10.6 6.9 13.8V41c0 1.1.9 2 2 2h2.1v-5.3h3.4V43h4.2v-5.3h3.4V43h2.1c1.1 0 2-.9 2-2v-5.9c4.3-3.2 6.9-8.2 6.9-13.8C40.5 12 33.4 5 24 5Z" fill="currentColor"/><ellipse cx="17.2" cy="22" rx="3.4" ry="4.2" fill="#0B0E14"/><ellipse cx="30.8" cy="22" rx="3.4" ry="4.2" fill="#0B0E14"/><path d="M24 26.5l-2.4 4.2h4.8z" fill="#0B0E14"/><path d="M19 34.5h10V37H19z" fill="#0B0E14"/></svg>',
  grenade: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><circle cx="22" cy="28" r="11" fill="currentColor"/><path d="M22 17v-3h4v3" stroke="currentColor" stroke-width="2.6"/><path d="M26 14l6-3 3 5-4 2" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M33 16c4 3 5 8 4 13" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
  medkit: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><rect x="7" y="14" width="34" height="26" rx="5" fill="currentColor"/><path d="M18 14v-3a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3" stroke="currentColor" stroke-width="3"/><path d="M24 21v12M18 27h12" stroke="#4e545b" stroke-width="4" stroke-linecap="round"/></svg>',
  plate: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><path d="M14 13h20l-2 23a4 4 0 0 1-4 3.6h-8A4 4 0 0 1 16 36z" fill="currentColor"/><path d="M20 13V8.5h8V13" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="24" cy="14" r="2.2" fill="#4e545b"/></svg>',
  stim: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><rect x="20" y="6" width="8" height="10" rx="2" fill="currentColor"/><rect x="14" y="14" width="20" height="28" rx="4" fill="currentColor"/><path d="M24 22v12M18 28h12" stroke="#0B0E14" stroke-width="3" stroke-linecap="round"/></svg>',
  ability: '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none"><polygon points="24,4 30,18 46,18 33,28 38,44 24,34 10,44 15,28 2,18 18,18" fill="currentColor"/></svg>',
  ping: '<svg viewBox="0 0 48 48" fill="none"><path d="M24 8 L24 30 M16 22 L24 30 L32 22" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="34" r="4" fill="currentColor"/></svg>',
  leanLeft: '<svg viewBox="0 0 48 48" fill="none"><path d="M34 14 L14 24 L34 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  leanRight: '<svg viewBox="0 0 48 48" fill="none"><path d="M14 14 L34 24 L14 34" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

export function loadMobileHudLayout(): MobileHudLayout {
  try {
    const raw = localStorage.getItem(MOBILE_HUD_STORAGE_KEY);
    if (!raw) return getPresetMobileHudLayout('2fingers');
    const parsed = JSON.parse(raw) as Partial<MobileHudLayout>;
    const merged = getPresetMobileHudLayout('2fingers');
    for (const key of Object.keys(merged) as MobileHudElementId[]) {
      if (parsed[key]) {
        merged[key] = {
          ...merged[key],
          ...parsed[key],
          id: key,
          label: merged[key].label,
          icon: merged[key].icon || ICON_FALLBACK[key],
          x: Math.max(3, Math.min(97, Number(parsed[key]!.x) || merged[key].x)),
          y: Math.max(4, Math.min(96, Number(parsed[key]!.y) || merged[key].y)),
          scale: Math.max(
            MOBILE_HUD_MIN_SCALE,
            Math.min(MOBILE_HUD_MAX_SCALE, Number(parsed[key]!.scale) || merged[key].scale)
          ),
          opacity: Math.max(0.15, Math.min(1.0, Number(parsed[key]!.opacity) || merged[key].opacity)),
          visible: parsed[key]!.visible ?? merged[key].visible,
        };
      }
    }
    return merged;
  } catch {
    return getPresetMobileHudLayout('2fingers');
  }
}

export function saveMobileHudLayout(layout: MobileHudLayout): void {
  try {
    localStorage.setItem(MOBILE_HUD_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Ignora falha de quota
  }
}

/** Detecta se o dispositivo atual é celular/tablet ou se o modo touch foi ativado manualmente */
export function isTouchDeviceDetected(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  if (/android|iphone|ipad|ipod|mobile|tablet/.test(ua)) return true;
  if ((navigator.maxTouchPoints ?? 0) > 0 && window.innerWidth <= 1024) return true;
  if (window.matchMedia?.('(pointer: coarse)').matches) return true;
  return false;
}

export function shouldShowMobileControls(settings: GameSettings): boolean {
  const mode = settings.touchControlsMode ?? 'auto';
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return isTouchDeviceDetected();
}
