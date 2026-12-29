import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getPresetMobileHudLayout,
  MOBILE_HUD_MAX_SCALE,
  MOBILE_HUD_MIN_SCALE,
  MobileHudElementId,
  MobileHudLayout,
  MobileHudPreset,
} from '../game/mobileHudConfig';

interface MobileHudEditorModalProps {
  layout: MobileHudLayout;
  /** Corrida automática ao empurrar o analógico (acesso rápido dentro do editor). */
  autoSprint?: boolean;
  onToggleAutoSprint?: () => void;
  onSave: (next: MobileHudLayout) => void;
  onClose: () => void;
}

const ELEMENT_SHORT_ICONS: Record<MobileHudElementId, string> = {
  joystick: 'ANALÓGICO 360°',
  fireRight: 'ATIRAR DIR.',
  fireLeft: 'ATIRAR ESQ.',
  ads: 'MIRA (ADS)',
  jump: 'PULAR',
  crouch: 'SLIDE / AGACHAR',
  prone: 'DEITAR / DIVE',
  reload: 'RECARGA',
  grapple: 'GANCHO',
  loot: 'ABA DE SAQUE',
  vehicle: 'VEÍCULO / BANCO',
  weapons: 'ARMAS 1 · 2',
  knife: 'FACA',
  finish: 'FINALIZAR (CAVEIRA)',
  grenade: 'GRANADA',
  medkit: 'KIT MÉDICO',
  plate: 'PLACA',
  stim: 'ESTIMULANTE',
  ability: 'HABILIDADE BOSS',
  ping: 'MARCAR PING',
  leanLeft: 'LEAN ESQ.',
  leanRight: 'LEAN DIR.',
};

/** Tamanho real de cada controle no jogo (o fantasma do editor usa o mesmo). */
const BASE_SPEC: Record<MobileHudElementId, { w: number; h: number; round: boolean }> = {
  joystick: { w: 144, h: 144, round: true },
  fireRight: { w: 80, h: 80, round: true },
  fireLeft: { w: 64, h: 64, round: true },
  ads: { w: 56, h: 56, round: true },
  jump: { w: 56, h: 56, round: true },
  crouch: { w: 56, h: 56, round: true },
  prone: { w: 56, h: 56, round: true },
  reload: { w: 56, h: 56, round: true },
  knife: { w: 56, h: 56, round: true },
  finish: { w: 56, h: 56, round: true },
  grenade: { w: 56, h: 56, round: true },
  medkit: { w: 56, h: 56, round: true },
  plate: { w: 56, h: 56, round: true },
  stim: { w: 56, h: 56, round: true },
  ability: { w: 56, h: 56, round: true },
  grapple: { w: 52, h: 52, round: true },
  ping: { w: 44, h: 44, round: true },
  leanLeft: { w: 44, h: 44, round: true },
  leanRight: { w: 44, h: 44, round: true },
  vehicle: { w: 180, h: 40, round: false },
  weapons: { w: 288, h: 48, round: false },
  loot: { w: 240, h: 64, round: false },
};

const clampScale = (v: number) =>
  Math.round(Math.max(MOBILE_HUD_MIN_SCALE, Math.min(MOBILE_HUD_MAX_SCALE, v)) * 100) / 100;

export const MobileHudEditorModal: React.FC<MobileHudEditorModalProps> = ({
  layout,
  autoSprint = true,
  onToggleAutoSprint,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<MobileHudLayout>(() => JSON.parse(JSON.stringify(layout)));
  const [selectedId, setSelectedId] = useState<MobileHudElementId>('fireRight');
  // Painel recolhido por padrão: no celular a barra superior não pode roubar a tela.
  const [panelMinimized, setPanelMinimized] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [vp, setVp] = useState<{ vw: number; vh: number }>(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 800,
    vh: typeof window !== 'undefined' ? window.innerHeight : 420,
  }));

  useEffect(() => {
    const onResize = () =>
      setVp({
        vw: window.innerWidth,
        vh: window.innerHeight,
      });
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Tela cheia real no celular: sem barra do navegador sobra mais área para arrastar o HUD.
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    onChange();
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    try {
      if (!document.fullscreenElement) {
        const req = el.requestFullscreen ?? el.webkitRequestFullscreen;
        Promise.resolve(req?.call(el)).catch(() => {});
      }
    } catch {
      // WebView sem suporte: o editor segue em tela inteira pelo layout.
    }
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else {
        const req = el.requestFullscreen ?? el.webkitRequestFullscreen;
        Promise.resolve(req?.call(el)).catch(() => {});
      }
    } catch {
      // ignora
    }
  }, []);

  // Mesmo mapeamento do jogo: porcentagem da tela inteira, então o fantasma do
  // editor e o botão em partida caem no mesmo pixel (inclusive no canto da tela).
  const hudSafeWidth = vp.vw;
  const hudOffsetX = 0;

  const uiScale = Math.max(0.58, Math.min(1.05, Math.min(hudSafeWidth / 880, vp.vh / 460)));

  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<{
    id: MobileHudElementId;
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const selectedItem = draft[selectedId];

  const updateSelected = (patch: Partial<MobileHudLayout[MobileHudElementId]>) => {
    setDraft((prev) => ({
      ...prev,
      [selectedId]: {
        ...prev[selectedId],
        ...patch,
      },
    }));
  };

  const nudgeSelected = (dx: number, dy: number) => {
    updateSelected({
      x: Math.round(Math.max(3, Math.min(97, selectedItem.x + dx)) * 2) / 2,
      y: Math.round(Math.max(4, Math.min(96, selectedItem.y + dy)) * 2) / 2,
    });
  };

  const scaleAllButtons = (delta: number) => {
    setDraft((prev) => {
      const next: MobileHudLayout = { ...prev };
      for (const k of Object.keys(next) as MobileHudElementId[]) {
        next[k] = {
          ...next[k],
          scale: clampScale(next[k].scale + delta),
        };
      }
      return next;
    });
  };

  const applyPreset = (preset: MobileHudPreset) => {
    setDraft(getPresetMobileHudLayout(preset));
  };

  const handlePointerDown = (id: MobileHudElementId, e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    setSelectedId(id);
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const curX = hudOffsetX + (draft[id].x / 100) * hudSafeWidth;
    const curY = (draft[id].y / 100) * rect.height;
    draggingRef.current = {
      id,
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left - curX,
      offsetY: e.clientY - rect.top - curY,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignora caso não suportado
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const rawX = ((e.clientX - rect.left - drag.offsetX - hudOffsetX) / Math.max(1, hudSafeWidth)) * 100;
    const rawY = ((e.clientY - rect.top - drag.offsetY) / Math.max(1, rect.height)) * 100;
    const clampedX = Math.round(Math.max(3, Math.min(97, rawX)) * 2) / 2;
    const clampedY = Math.round(Math.max(4, Math.min(96, rawY)) * 2) / 2;
    setDraft((prev) => ({
      ...prev,
      [drag.id]: {
        ...prev[drag.id],
        x: clampedX,
        y: clampedY,
      },
    }));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current && draggingRef.current.pointerId === e.pointerId) {
      draggingRef.current = null;
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#070A0F]/96 select-none touch-none">
      {/* Área de posicionamento: TELA INTEIRA, mesmo sistema de coordenadas do jogo.
          O fantasma de cada botão tem o tamanho real, então ele cai exatamente onde
          você solta — inclusive colado no canto. */}
      <div
        ref={stageRef}
        className="absolute inset-0 overflow-hidden"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      >
        <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-amber-500/20" />
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-amber-500/20" />

        {(Object.keys(draft) as MobileHudElementId[]).map((id) => {
          const item = draft[id];
          const isSelected = id === selectedId;
          const spec = BASE_SPEC[id];

          return (
            <div
              key={id}
              onPointerDown={(e) => handlePointerDown(id, e)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{
                left: `${hudOffsetX + (item.x / 100) * hudSafeWidth}px`,
                top: `${item.y}%`,
                width: `${spec.w}px`,
                height: `${spec.h}px`,
                transform: `translate(-50%, -50%) scale(${item.scale * uiScale})`,
                opacity: item.visible ? item.opacity : 0.25,
                zIndex: isSelected ? 30 : 10,
              }}
              className={`absolute flex cursor-grab flex-col items-center justify-center text-center active:cursor-grabbing ${
                spec.round ? 'rounded-full' : 'rounded-md'
              } ${
                isSelected
                  ? 'border-2 border-amber-400 bg-amber-500/25 shadow-[0_0_24px_rgba(245,158,11,0.5)]'
                  : id === 'loot'
                    ? 'border-2 border-amber-500/70 bg-[#070A10]/85'
                    : 'border border-white/30 bg-zinc-900/80'
              }`}
            >
              <span className="px-1 font-display text-[10px] font-bold leading-tight text-white">
                {ELEMENT_SHORT_ICONS[id]}
              </span>
              <span className="font-mono-tabular text-[8px] font-bold text-amber-300/90">
                {Math.round(item.scale * 100)}%
              </span>
              {!item.visible && (
                <span className="text-[8px] font-bold text-red-400">(OCULTO)</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Barra superior COMPACTA e flutuante (não consome altura da área do HUD) */}
      <div className="absolute inset-x-0 top-0 z-40 border-b border-white/15 bg-[#0C1118]/96 px-2 py-1 shadow-xl">
        <div className="flex items-center gap-1 overflow-x-auto">
          <span className="h-3 w-1 shrink-0 bg-amber-500" />
          <span className="shrink-0 font-display text-[10px] font-bold tracking-widest text-white uppercase">
            HUD MOBILE
          </span>

          <button
            type="button"
            onClick={() => setPanelMinimized((v) => !v)}
            className="shrink-0 border border-sky-500/40 bg-sky-500/10 px-2 py-1 font-display text-[10px] font-bold text-sky-300 uppercase"
          >
            {panelMinimized ? 'Ajustes' : 'Recolher'}
          </button>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={toggleFullscreen}
              className="border border-emerald-500/50 bg-emerald-500/15 px-2 py-1 font-display text-[10px] font-bold tracking-wider text-emerald-300 uppercase"
            >
              {isFullscreen ? 'Normal' : 'Tela Cheia'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="border border-white/15 bg-[#131922] px-2 py-1 font-display text-[10px] font-bold tracking-wider text-zinc-300 uppercase"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className="bg-amber-500 px-2.5 py-1 font-display text-[10px] font-extrabold tracking-widest text-black uppercase"
            >
              SALVAR
            </button>
          </div>
        </div>

        {!panelMinimized && (
          <div className="mt-1 max-h-[46vh] space-y-1.5 overflow-y-auto rounded border border-amber-500/45 bg-[#0C1118]/98 p-2 text-[10px]">
            {/* Presets, escala global e corrida automática */}
            <div className="flex flex-wrap items-center gap-1">
              {onToggleAutoSprint && (
                <button
                  type="button"
                  onClick={onToggleAutoSprint}
                  className={`border px-2 py-1 font-display text-[10px] font-bold tracking-wide uppercase ${
                    autoSprint
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-red-500/60 bg-red-950/50 text-red-300'
                  }`}
                  title="Liga/desliga a corrida automática (travar ao empurrar o analógico)"
                >
                  Corrida Auto: {autoSprint ? 'ON' : 'OFF'}
                </button>
              )}
              {(
                [
                  ['2fingers', '2 Dedos'],
                  ['3claw', '3 Dedos'],
                  ['4pro', '4 Dedos Pro'],
                ] as const
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="border border-white/15 bg-[#131922] px-2 py-1 font-display text-[10px] font-bold tracking-wide text-zinc-200 uppercase hover:border-amber-500"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => scaleAllButtons(-0.1)}
                className="border border-white/15 bg-[#131922] px-2 py-1 font-mono-tabular text-[10px] font-bold text-zinc-300 hover:border-amber-500"
              >
                Todos -10%
              </button>
              <button
                type="button"
                onClick={() => scaleAllButtons(0.1)}
                className="border border-white/15 bg-[#131922] px-2 py-1 font-mono-tabular text-[10px] font-bold text-zinc-300 hover:border-amber-500"
              >
                Todos +10%
              </button>
            </div>

            {/* Ajuste do botão selecionado */}
            <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-1.5">
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value as MobileHudElementId)}
                className="max-w-[42vw] border border-white/15 bg-[#131922] px-2 py-1 font-display text-[11px] font-bold text-amber-400 focus:border-amber-500 focus:outline-none"
              >
                {(Object.keys(draft) as MobileHudElementId[]).map((id) => (
                  <option key={id} value={id}>
                    {draft[id].label}
                  </option>
                ))}
              </select>
              <span className="font-mono-tabular text-[10px] text-zinc-400">
                X:{selectedItem.x}% Y:{selectedItem.y}%
              </span>

              <div className="flex items-center gap-1">
                <span className="font-semibold text-zinc-300">Tamanho:</span>
                <button
                  type="button"
                  onClick={() => updateSelected({ scale: clampScale(selectedItem.scale - 0.05) })}
                  className="flex h-6 w-6 items-center justify-center border border-white/20 bg-zinc-900 font-bold text-white"
                >
                  −
                </button>
                <input
                  type="range"
                  min={MOBILE_HUD_MIN_SCALE}
                  max={MOBILE_HUD_MAX_SCALE}
                  step="0.05"
                  value={selectedItem.scale}
                  onChange={(e) => updateSelected({ scale: clampScale(parseFloat(e.target.value)) })}
                  className="w-24 accent-amber-500"
                />
                <button
                  type="button"
                  onClick={() => updateSelected({ scale: clampScale(selectedItem.scale + 0.05) })}
                  className="flex h-6 w-6 items-center justify-center border border-white/20 bg-zinc-900 font-bold text-white"
                >
                  +
                </button>
                <span className="w-10 text-right font-mono-tabular font-bold text-amber-400">
                  {Math.round(selectedItem.scale * 100)}%
                </span>
              </div>

              <label className="flex items-center gap-1.5">
                <span className="font-semibold text-zinc-300">Opac:</span>
                <input
                  type="range"
                  min="0.15"
                  max="1.00"
                  step="0.05"
                  value={selectedItem.opacity}
                  onChange={(e) => updateSelected({ opacity: parseFloat(e.target.value) })}
                  className="w-16 accent-amber-500"
                />
                <span className="w-8 font-mono-tabular font-bold text-amber-400">
                  {Math.round(selectedItem.opacity * 100)}%
                </span>
              </label>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => nudgeSelected(-1, 0)}
                  className="h-6 w-6 border border-white/15 bg-zinc-900 text-[10px] font-bold text-zinc-200"
                  title="Mover Esquerda"
                >
                  ◀
                </button>
                <button
                  type="button"
                  onClick={() => nudgeSelected(0, -1)}
                  className="h-6 w-6 border border-white/15 bg-zinc-900 text-[10px] font-bold text-zinc-200"
                  title="Mover Cima"
                >
                  ▲
                </button>
                <button
                  type="button"
                  onClick={() => nudgeSelected(0, 1)}
                  className="h-6 w-6 border border-white/15 bg-zinc-900 text-[10px] font-bold text-zinc-200"
                  title="Mover Baixo"
                >
                  ▼
                </button>
                <button
                  type="button"
                  onClick={() => nudgeSelected(1, 0)}
                  className="h-6 w-6 border border-white/15 bg-zinc-900 text-[10px] font-bold text-zinc-200"
                  title="Mover Direita"
                >
                  ▶
                </button>
              </div>

              {selectedId !== 'joystick' && selectedId !== 'fireRight' && (
                <button
                  type="button"
                  onClick={() => updateSelected({ visible: !selectedItem.visible })}
                  className={`border px-2.5 py-1 font-display text-[10px] font-bold tracking-wider uppercase ${
                    selectedItem.visible
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-red-500/60 bg-red-950/60 text-red-300'
                  }`}
                >
                  {selectedItem.visible ? 'Visível' : 'Oculto'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
