import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ATTACHMENT_LABELS,
  BOSS_ABILITY_CONFIG,
  GRENADE_LABELS,
  RARITY_COLORS,
} from '../game/constants';
import { HudSnapshot, SoundIndicator } from '../game/types';
import { MinimapCanvas } from './MinimapCanvas';

interface GameHUDProps {
  hud: HudSnapshot;
  showFps: boolean;
  debugPanel: boolean;
  mobileTouchActive?: boolean;
  onRequestPointerLock: () => void;
  onOpenPause: () => void;
  /** Aba flutuante de saque: toque/clique pega o item direto */
  onLootPick?: (entryId: string) => void;
  /** "Cair junto com o amigo": escolhido no avião (duos/squad) */
  onToggleJumpWithSquad?: () => void;
  /** Escolhe com quem cair (id do aliado) ou null para o automático / voar livre */
  onSelectJumpSquadMate?: (id: string | null) => void;
}

function getCompassHeading(yaw: number): string {
  // yaw=0 olha para -Z (Norte)
  const deg = (((-yaw * 180) / Math.PI) % 360 + 360) % 360;
  const rounded = Math.round(deg);
  if (rounded >= 337 || rounded < 23) return `N · ${rounded}°`;
  if (rounded < 68) return `NE · ${rounded}°`;
  if (rounded < 113) return `L · ${rounded}°`;
  if (rounded < 158) return `SE · ${rounded}°`;
  if (rounded < 203) return `S · ${rounded}°`;
  if (rounded < 248) return `SO · ${rounded}°`;
  if (rounded < 293) return `O · ${rounded}°`;
  return `NO · ${rounded}°`;
}

/**
 * Marcas direcionais de som ao redor da mira: laranja = tiros, azul = passos.
 * O ângulo já vem relativo à câmera (0 = frente) e cada marca aponta para a origem.
 */
const SoundDirectionIndicators: React.FC<{
  indicators: SoundIndicator[];
  ringRadius: number;
  compact: boolean;
}> = ({ indicators, ringRadius, compact }) => {
  return (
    <>
      {indicators.map((ind) => {
        const isShot = ind.kind === 'gunshot';
        const deg = (ind.angle * 180) / Math.PI;
        const px = Math.sin(ind.angle) * ringRadius;
        const py = -Math.cos(ind.angle) * ringRadius;
        const labelR = ringRadius + (compact ? 12 : 16);
        const lx = Math.sin(ind.angle) * labelR;
        const ly = -Math.cos(ind.angle) * labelR;
        return (
          <React.Fragment key={`${ind.kind}-${ind.id}`}>
            <div
              className="absolute left-1/2 top-1/2"
              style={{
                transform: `translate3d(${px}px, ${py}px, 0)`,
                opacity: ind.strength,
              }}
            >
              <div
                className="flex flex-col items-center"
                style={{
                  transform: `translate(-50%, -50%) rotate(${deg}deg)`,
                  width: isShot ? (compact ? 26 : 32) : compact ? 14 : 18,
                }}
              >
                {isShot ? (
                  <>
                    <div
                      className="h-[3px] w-full rounded-full bg-amber-400"
                      style={{ boxShadow: '0 0 7px rgba(251,191,36,0.9)' }}
                    />
                    <div className="mt-[2px] h-[2px] w-2/3 rounded-full bg-amber-300/70" />
                  </>
                ) : (
                  <>
                    <div className="h-[2px] w-full rounded-full bg-sky-300/90" />
                    <div className="mt-[2px] h-[2px] w-2/3 rounded-full bg-sky-300/60" />
                  </>
                )}
              </div>
            </div>
            {isShot && ind.distance >= 8 && (
              <div
                className="absolute left-1/2 top-1/2 whitespace-nowrap font-mono-tabular text-[9px] font-bold text-amber-200/90"
                style={{
                  transform: `translate3d(${lx}px, ${ly}px, 0) translate(-50%, -50%)`,
                  opacity: ind.strength * 0.9,
                  textShadow: '0 1px 2px rgba(0,0,0,0.9)',
                }}
              >
                {ind.distance}m
              </div>
            )}
          </React.Fragment>
        );
      })}
    </>
  );
};

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  showFps,
  debugPanel,
  mobileTouchActive = false,
  onRequestPointerLock,
  onOpenPause,
  onLootPick,
  onToggleJumpWithSquad,
  onSelectJumpSquadMate,
}) => {
  const [vp, setVp] = useState<{ vw: number; vh: number }>(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 1280,
    vh: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  useEffect(() => {
    const onResize = () => {
      setVp({ vw: window.innerWidth, vh: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Barra vermelha de sangramento: guarda o tempo máximo observado ao entrar caído.
  const bleedoutMaxRef = useRef(0);
  if (hud.isDowned) {
    if (hud.bleedoutTimer > bleedoutMaxRef.current) bleedoutMaxRef.current = hud.bleedoutTimer;
  } else {
    bleedoutMaxRef.current = 0;
  }
  const bleedoutRatio =
    hud.isDowned && bleedoutMaxRef.current > 0
      ? Math.max(0, Math.min(1, hud.bleedoutTimer / bleedoutMaxRef.current))
      : 0;

  const isCompact = vp.vw < 1024 || vp.vh < 640 || mobileTouchActive;
  const isShort = vp.vh < 460 || vp.vw < 480;
  const minimapSize = isShort ? 82 : isCompact ? 106 : 168;
  // Raio do anel de sons: acompanha a tela para não sair da área visível no celular
  const soundRingRadius = Math.max(
    54,
    Math.min(isCompact ? 92 : 128, Math.min(vp.vw, vp.vh) * 0.19)
  );

  const nukeActive = Boolean(hud.nukeState?.active);
  const activeOptic = hud.activeWeapon?.opticKind ?? 'iron';
  const showScope = Boolean(
    !nukeActive &&
      hud.activeWeapon?.isSniperScope &&
      hud.phase === 'GROUND' &&
      (!hud.inVehicle || hud.inVehicleSeat !== 'driver')
  );
  const adsAlpha = Math.max(0.25, Math.min(1, hud.activeWeapon?.adsProgress ?? (hud.isAds ? 1 : 0)));

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden select-none">
      {/* Vinheta de Dano */}
      {hud.damageFlash > 0.02 && (
        <div
          className="fixed inset-0 transition-opacity duration-75"
          style={{
            opacity: hud.damageFlash * 0.65,
            background:
              'radial-gradient(circle at center, transparent 48%, rgba(220, 38, 38, 0.8) 100%)',
          }}
        />
      )}

      {/* Vinheta da Zona Azul */}
      {hud.zone.inGas && (
        <div
          className="fixed inset-0"
          style={{
            background:
              'radial-gradient(circle at center, transparent 52%, rgba(37, 99, 235, 0.45) 100%)',
          }}
        />
      )}

      {/* Vinheta de Baixa Vida (< 32 HP) */}
      {hud.phase === 'GROUND' && hud.health < 32 && (
        <div
          className="fixed inset-0"
          style={{
            opacity: Math.min(0.6, ((32 - hud.health) / 32) * 0.55),
            background:
              'radial-gradient(circle at center, transparent 48%, rgba(127, 29, 29, 0.85) 100%)',
          }}
        />
      )}

      {/* Pulso de Cura Concluída */}
      {hud.healFlash > 0.02 && (
        <div
          className="fixed inset-0"
          style={{
            opacity: hud.healFlash * 0.45,
            background:
              'radial-gradient(circle at center, transparent 54%, rgba(16, 185, 129, 0.65) 100%)',
          }}
        />
      )}

      {/* Flashbang branco */}
      {hud.flashbangAlpha > 0.01 && (
        <div
          className="fixed inset-0 bg-white"
          style={{ opacity: hud.flashbangAlpha }}
        />
      )}

      {/* Lunetas Óticas Completas (3x Prisma, 4x ACOG, 6x Sniper, 8x Longa) — Vidro limpo e retículo leve/transparente */}
      {showScope && hud.activeWeapon && (
        <div
          className="fixed inset-0 flex items-center justify-center"
          style={{
            background:
              activeOptic === '3x'
                ? 'radial-gradient(circle at center, transparent 36vmin, rgba(4,6,12,0.62) 39vmin, rgba(2,4,8,0.78) 100%)'
                : activeOptic === '4x'
                  ? 'radial-gradient(circle at center, transparent 37vmin, rgba(3,5,10,0.72) 39.5vmin, rgba(0,0,0,0.84) 100%)'
                  : 'radial-gradient(circle at center, transparent 37vmin, rgba(2,4,8,0.82) 39.5vmin, rgba(0,0,0,0.9) 100%)',
          }}
        >
          <div
            className="relative rounded-full border-[4px] border-zinc-900/95 shadow-[inset_0_0_24px_rgba(0,0,0,0.45)]"
            style={{
              height: activeOptic === '8x' ? 'min(76dvh, 76dvw)' : 'min(78dvh, 78dvw)',
              width: activeOptic === '8x' ? 'min(76dvh, 76dvw)' : 'min(78dvh, 78dvw)',
              background:
                activeOptic === '3x'
                  ? 'radial-gradient(circle at center, transparent 72%, rgba(16, 185, 129, 0.05) 94%, rgba(0,0,0,0.22) 100%)'
                  : activeOptic === '4x'
                    ? 'radial-gradient(circle at center, transparent 74%, rgba(245, 158, 11, 0.05) 94%, rgba(0,0,0,0.26) 100%)'
                    : 'radial-gradient(circle at center, transparent 75%, rgba(56, 189, 248, 0.05) 94%, rgba(0,0,0,0.32) 100%)',
            }}
          >
            {/* Retículo 3x Prisma */}
            {activeOptic === '3x' && (
              <svg viewBox="0 0 400 400" className="h-full w-full" shapeRendering="geometricPrecision">
                <line x1="22" y1="200" x2="156" y2="200" stroke="rgba(15,23,42,0.65)" strokeWidth="2.2" />
                <line x1="22" y1="200" x2="156" y2="200" stroke="rgba(226,232,240,0.38)" strokeWidth="0.9" />
                <line x1="244" y1="200" x2="378" y2="200" stroke="rgba(15,23,42,0.65)" strokeWidth="2.2" />
                <line x1="244" y1="200" x2="378" y2="200" stroke="rgba(226,232,240,0.38)" strokeWidth="0.9" />
                <line x1="200" y1="248" x2="200" y2="378" stroke="rgba(15,23,42,0.65)" strokeWidth="2.4" />
                <line x1="200" y1="248" x2="200" y2="378" stroke="rgba(226,232,240,0.38)" strokeWidth="0.9" />
                <circle
                  cx="200"
                  cy="200"
                  r="26"
                  fill="none"
                  stroke="rgba(52,211,153,0.72)"
                  strokeWidth="1.5"
                  strokeDasharray="14 8"
                />
                <polygon
                  points="200,194 194,205 206,205"
                  fill="none"
                  stroke="rgba(52,211,153,0.88)"
                  strokeWidth="1.6"
                />
                <circle cx="200" cy="200" r="1.6" fill="#a7f3d0" opacity="0.95" />
                <line x1="195" y1="220" x2="205" y2="220" stroke="rgba(52,211,153,0.68)" strokeWidth="1.2" />
                <line x1="196" y1="236" x2="204" y2="236" stroke="rgba(52,211,153,0.6)" strokeWidth="1.1" />
              </svg>
            )}

            {/* Retículo 4x ACOG (Chevron transparente + BDC nítido) */}
            {activeOptic === '4x' && (
              <svg viewBox="0 0 400 400" className="h-full w-full" shapeRendering="geometricPrecision">
                <line x1="20" y1="200" x2="174" y2="200" stroke="rgba(10,14,20,0.7)" strokeWidth="2" />
                <line x1="20" y1="200" x2="174" y2="200" stroke="rgba(241,245,249,0.35)" strokeWidth="0.8" />
                <line x1="226" y1="200" x2="380" y2="200" stroke="rgba(10,14,20,0.7)" strokeWidth="2" />
                <line x1="226" y1="200" x2="380" y2="200" stroke="rgba(241,245,249,0.35)" strokeWidth="0.8" />
                <line x1="200" y1="222" x2="200" y2="378" stroke="rgba(10,14,20,0.72)" strokeWidth="2.2" />
                <line x1="200" y1="222" x2="200" y2="378" stroke="rgba(241,245,249,0.35)" strokeWidth="0.8" />
                <line x1="154" y1="196" x2="154" y2="204" stroke="rgba(248,250,252,0.55)" strokeWidth="1.2" />
                <line x1="246" y1="196" x2="246" y2="204" stroke="rgba(248,250,252,0.55)" strokeWidth="1.2" />
                <polyline
                  points="193,207 200,198 207,207"
                  fill="none"
                  stroke="rgba(251,113,133,0.9)"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="200" cy="200" r="1.4" fill="#ffe4e6" opacity="0.95" />
                <line x1="193" y1="224" x2="207" y2="224" stroke="rgba(248,250,252,0.65)" strokeWidth="1.3" />
                <line x1="195" y1="246" x2="205" y2="246" stroke="rgba(248,250,252,0.6)" strokeWidth="1.2" />
                <line x1="194" y1="272" x2="206" y2="272" stroke="rgba(248,250,252,0.55)" strokeWidth="1.2" />
                <line x1="195" y1="302" x2="205" y2="302" stroke="rgba(248,250,252,0.5)" strokeWidth="1.1" />
                <text x="212" y="227" fill="rgba(226,232,240,0.75)" fontSize="9" fontFamily="monospace">2</text>
                <text x="210" y="249" fill="rgba(226,232,240,0.72)" fontSize="9" fontFamily="monospace">3</text>
                <text x="211" y="275" fill="rgba(226,232,240,0.68)" fontSize="9" fontFamily="monospace">4</text>
                <text x="210" y="305" fill="rgba(226,232,240,0.64)" fontSize="9" fontFamily="monospace">6</text>
              </svg>
            )}

            {/* Retículo 6x Sniper (Fio fino de alto contraste + centro aberto transparente) */}
            {activeOptic === '6x' && (
              <svg viewBox="0 0 400 400" className="h-full w-full" shapeRendering="geometricPrecision">
                <line x1="12" y1="200" x2="108" y2="200" stroke="rgba(10,14,20,0.75)" strokeWidth="2.6" />
                <line x1="108" y1="200" x2="191" y2="200" stroke="rgba(10,14,20,0.68)" strokeWidth="1.1" />
                <line x1="108" y1="200" x2="191" y2="200" stroke="rgba(248,250,252,0.34)" strokeWidth="0.55" />
                <line x1="209" y1="200" x2="292" y2="200" stroke="rgba(10,14,20,0.68)" strokeWidth="1.1" />
                <line x1="209" y1="200" x2="292" y2="200" stroke="rgba(248,250,252,0.34)" strokeWidth="0.55" />
                <line x1="292" y1="200" x2="388" y2="200" stroke="rgba(10,14,20,0.75)" strokeWidth="2.6" />

                <line x1="200" y1="12" x2="200" y2="108" stroke="rgba(10,14,20,0.75)" strokeWidth="2.6" />
                <line x1="200" y1="108" x2="200" y2="191" stroke="rgba(10,14,20,0.68)" strokeWidth="1.1" />
                <line x1="200" y1="108" x2="200" y2="191" stroke="rgba(248,250,252,0.34)" strokeWidth="0.55" />
                <line x1="200" y1="209" x2="200" y2="292" stroke="rgba(10,14,20,0.68)" strokeWidth="1.1" />
                <line x1="200" y1="209" x2="200" y2="292" stroke="rgba(248,250,252,0.34)" strokeWidth="0.55" />
                <line x1="200" y1="292" x2="200" y2="388" stroke="rgba(10,14,20,0.75)" strokeWidth="2.6" />

                {[126, 150, 174, 226, 250, 274].map((p) => (
                  <g key={`6x-${p}`}>
                    <circle cx={p} cy="200" r="1.6" fill="rgba(226,232,240,0.7)" stroke="rgba(10,14,20,0.75)" strokeWidth="0.6" />
                    <circle cx="200" cy={p} r="1.6" fill="rgba(226,232,240,0.7)" stroke="rgba(10,14,20,0.75)" strokeWidth="0.6" />
                  </g>
                ))}
                <circle cx="200" cy="200" r="7" fill="none" stroke="rgba(248,113,113,0.52)" strokeWidth="1" />
                <circle cx="200" cy="200" r="1.6" fill="#ff4d4d" opacity="0.92" />
              </svg>
            )}

            {/* Retículo 8x Longa Distância (Fio ultrafino + árvore balística translúcida) */}
            {activeOptic === '8x' && (
              <svg viewBox="0 0 400 400" className="h-full w-full" shapeRendering="geometricPrecision">
                <circle
                  cx="200"
                  cy="200"
                  r="176"
                  fill="none"
                  stroke="rgba(148,163,184,0.16)"
                  strokeWidth="1"
                />
                <line x1="10" y1="200" x2="96" y2="200" stroke="rgba(10,14,20,0.78)" strokeWidth="2.8" />
                <line x1="96" y1="200" x2="194" y2="200" stroke="rgba(10,14,20,0.68)" strokeWidth="1" />
                <line x1="96" y1="200" x2="194" y2="200" stroke="rgba(248,250,252,0.34)" strokeWidth="0.5" />
                <line x1="206" y1="200" x2="304" y2="200" stroke="rgba(10,14,20,0.68)" strokeWidth="1" />
                <line x1="206" y1="200" x2="304" y2="200" stroke="rgba(248,250,252,0.34)" strokeWidth="0.5" />
                <line x1="304" y1="200" x2="390" y2="200" stroke="rgba(10,14,20,0.78)" strokeWidth="2.8" />

                <line x1="200" y1="10" x2="200" y2="96" stroke="rgba(10,14,20,0.78)" strokeWidth="2.8" />
                <line x1="200" y1="96" x2="200" y2="194" stroke="rgba(10,14,20,0.68)" strokeWidth="1" />
                <line x1="200" y1="96" x2="200" y2="194" stroke="rgba(248,250,252,0.34)" strokeWidth="0.5" />
                <line x1="200" y1="206" x2="200" y2="304" stroke="rgba(10,14,20,0.68)" strokeWidth="1" />
                <line x1="200" y1="206" x2="200" y2="304" stroke="rgba(248,250,252,0.34)" strokeWidth="0.5" />
                <line x1="200" y1="304" x2="200" y2="390" stroke="rgba(10,14,20,0.78)" strokeWidth="2.8" />

                {[114, 134, 154, 174, 226, 246, 266, 286].map((p) => (
                  <g key={`8x-${p}`}>
                    <line x1={p} y1="196.5" x2={p} y2="203.5" stroke="rgba(248,250,252,0.52)" strokeWidth="1" />
                    <line x1="196.5" y1={p} x2="203.5" y2={p} stroke="rgba(248,250,252,0.52)" strokeWidth="1" />
                  </g>
                ))}
                {[
                  { y: 226, w: 18 },
                  { y: 246, w: 28 },
                  { y: 266, w: 38 },
                  { y: 286, w: 48 },
                ].map((row) => (
                  <g key={`tree-${row.y}`}>
                    <line
                      x1={200 - row.w}
                      y1={row.y}
                      x2={200 + row.w}
                      y2={row.y}
                      stroke="rgba(226,232,240,0.36)"
                      strokeWidth="0.9"
                    />
                    <circle cx={200 - row.w * 0.5} cy={row.y} r="1.15" fill="rgba(226,232,240,0.55)" />
                    <circle cx={200 + row.w * 0.5} cy={row.y} r="1.15" fill="rgba(226,232,240,0.55)" />
                  </g>
                ))}
                <line x1="196" y1="200" x2="204" y2="200" stroke="rgba(248,113,113,0.85)" strokeWidth="1.2" />
                <line x1="200" y1="196" x2="200" y2="204" stroke="rgba(248,113,113,0.85)" strokeWidth="1.2" />
                <circle cx="200" cy="200" r="1.35" fill="#fecaca" opacity="0.95" />
              </svg>
            )}

            {/* Indicador Ótico + Prender Respiração dentro da Luneta */}
            <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1">
              <div className="rounded border border-white/15 bg-[#0B0E14]/90 px-2.5 py-0.5 font-mono-tabular text-[11px] font-bold text-amber-300">
                {hud.activeWeapon.opticLabel}
              </div>
              {(activeOptic === '4x' || activeOptic === '6x' || activeOptic === '8x') && (
                <div
                  className={`rounded border px-2.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                    hud.activeWeapon.isHoldingBreath
                      ? 'border-sky-400/60 bg-sky-950/90 text-sky-300'
                      : 'border-white/10 bg-[#0B0E14]/85 text-zinc-300'
                  }`}
                >
                  {hud.activeWeapon.isHoldingBreath
                    ? 'RESPIRAÇÃO ESTABILIZADA'
                    : '[SHIFT] Prender Respiração'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Nomes das Cidades/POIs projetados sobre o mapa estilo Warzone no avião e no salto */}
      {!nukeActive &&
        (hud.phase === 'PLANE' || hud.phase === 'SKYDIVE' || hud.phase === 'PARACHUTE') &&
        hud.planePoiLabels &&
        hud.planePoiLabels.length > 0 && (
          <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
            {hud.planePoiLabels.map((poi) => (
              <div
                key={poi.id}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-full will-change-transform"
                style={{
                  left: `${poi.xPct}%`,
                  top: `${poi.yPct}%`,
                  opacity: poi.opacity,
                  transform: `translate(-50%, -100%) scale(${(poi.scale * (isShort ? 0.78 : isCompact ? 0.88 : 1)).toFixed(3)})`,
                }}
              >
                <div className="flex flex-col items-center">
                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                    <span
                      className="font-display text-[13px] font-extrabold tracking-[0.14em] uppercase text-white sm:text-[15px]"
                      style={{
                        textShadow:
                          '0 2px 6px rgba(0,0,0,0.98), 0 0 12px rgba(0,0,0,0.85), 0 1px 1px rgba(0,0,0,1)',
                      }}
                    >
                      {poi.name}
                    </span>
                    <span
                      className="font-mono-tabular text-[10px] font-bold text-zinc-200"
                      style={{
                        textShadow: '0 1px 4px rgba(0,0,0,0.98)',
                      }}
                    >
                      {poi.distance}m
                    </span>
                  </div>
                  <div
                    className="mt-0.5 h-[2px] w-14 shadow-[0_1px_4px_rgba(0,0,0,0.9)]"
                    style={{
                      background: `linear-gradient(90deg, transparent 0%, ${poi.color} 22%, ${poi.color} 78%, transparent 100%)`,
                    }}
                  />
                  {!isShort && poi.lootTier === 'extreme' && (
                    <span
                      className="mt-0.5 font-mono-tabular text-[8px] font-bold tracking-[0.18em] uppercase text-amber-300"
                      style={{ textShadow: '0 1px 4px rgba(0,0,0,0.98)' }}
                    >
                      ALTO RISCO
                    </span>
                  )}
                  <div
                    className="mt-0.5 h-3.5 w-[1px] opacity-80"
                    style={{
                      background: `linear-gradient(180deg, ${poi.color} 0%, rgba(255,255,255,0.2) 100%)`,
                    }}
                  />
                  <div
                    className="h-1.5 w-1.5 rotate-45 border border-black/80 shadow"
                    style={{ backgroundColor: poi.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

      {/* Marcação Tática 3D projetada na tela (Botão do Meio do Mouse) */}
      {!nukeActive && hud.pingPos && typeof hud.pingPos.screenX === 'number' && typeof hud.pingPos.screenY === 'number' && (
        <div
          className="pointer-events-none fixed z-20 -translate-x-1/2 -translate-y-1/2 transition-transform duration-75"
          style={{
            left: `${hud.pingPos.screenX * 100}%`,
            top: `${hud.pingPos.screenY * 100}%`,
          }}
        >
          <div className="flex flex-col items-center gap-0.5">
            <div
              className={`flex h-6 w-6 rotate-45 items-center justify-center rounded-sm border-2 shadow-lg ${
                hud.pingPos.kind === 'enemy'
                  ? 'border-red-300 bg-red-600/90 text-white'
                  : 'border-amber-200 bg-amber-500/90 text-zinc-950'
              }`}
            >
              <span className="-rotate-45 font-mono-tabular text-[10px] font-extrabold">!</span>
            </div>
            <div
              className={`mt-1 whitespace-nowrap rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-bold shadow ${
                hud.pingPos.kind === 'enemy'
                  ? 'border-red-400/70 bg-red-950/90 text-red-200'
                  : 'border-amber-400/70 bg-[#0B0E14]/90 text-amber-300'
              }`}
            >
              {hud.pingPos.label || 'POSIÇÃO MARCADA'} · {hud.pingPos.distance ?? 0}m
            </div>
          </div>
        </div>
      )}

      {/* Indicador 3D de Posição e Nickname dos Aliados na Tela (Duos & Squad) */}
      {!nukeActive &&
        (hud.teammates && hud.teammates.length > 0
          ? hud.teammates
          : hud.teammate
            ? [hud.teammate]
            : []
        ).map((mate) => {
          if (
            !mate.alive ||
            typeof mate.screenX !== 'number' ||
            typeof mate.screenY !== 'number'
          ) {
            return null;
          }
          return (
            <div
              key={mate.id}
              className="pointer-events-none fixed z-20 -translate-x-1/2 -translate-y-full transition-transform duration-75"
              style={{
                left: `${mate.screenX * 100}%`,
                top: `${mate.screenY * 100}%`,
              }}
            >
              <div className="flex flex-col items-center gap-0.5">
                <div
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-bold shadow-md ${
                    mate.downed
                      ? 'border-red-400 bg-red-950/95 text-red-200'
                      : 'border-sky-400/70 bg-[#0B0E14]/90 text-sky-300'
                  }`}
                >
                  <span>{mate.name}</span>
                  <span className="font-mono-tabular text-[10px] text-zinc-300">
                    {mate.distance ?? 0}m
                  </span>
                </div>
                {mate.downed ? (
                  <div className="whitespace-nowrap rounded bg-red-600 px-2 py-0.5 font-display text-[10px] font-extrabold tracking-wide text-white shadow">
                    NOCAUTEADO · [F] REANIMAR (5s)
                    {typeof mate.bleedoutTimer === 'number' ? ` · ${mate.bleedoutTimer}s` : ''}
                  </div>
                ) : (
                  <div className="h-1 w-16 overflow-hidden rounded-full bg-zinc-900/90 ring-1 ring-sky-400/40">
                    <div
                      className="h-full bg-sky-400"
                      style={{ width: `${Math.max(0, Math.min(100, mate.hp))}%` }}
                    />
                  </div>
                )}
                <div
                  className={`h-2 w-2 rotate-45 ${mate.downed ? 'bg-red-500' : 'bg-sky-400'}`}
                />
              </div>
            </div>
          );
        })}

      {/* Mira Dinâmica Central (no veículo aparece exclusivamente no assento do passageiro) */}
      {!nukeActive &&
        !showScope &&
        hud.phase === 'GROUND' &&
        (!hud.inVehicle || hud.inVehicleSeat !== 'driver') && (
        <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          {hud.isAds ? (
            activeOptic === 'reddot' ? (
              <div
                className="relative flex items-center justify-center"
                style={{ opacity: adsAlpha }}
              >
                <svg viewBox="0 0 64 64" className="h-14 w-14" shapeRendering="geometricPrecision">
                  <circle
                    cx="32"
                    cy="32"
                    r="18"
                    fill="none"
                    stroke="rgba(0,0,0,0.35)"
                    strokeWidth="2.1"
                    strokeDasharray="10 18"
                  />
                  <circle
                    cx="32"
                    cy="32"
                    r="18"
                    fill="none"
                    stroke="rgba(255,72,72,0.72)"
                    strokeWidth="1.2"
                    strokeDasharray="10 18"
                  />
                  <line x1="32" y1="10" x2="32" y2="17" stroke="rgba(255,95,95,0.62)" strokeWidth="1.15" />
                  <line x1="32" y1="47" x2="32" y2="54" stroke="rgba(255,95,95,0.62)" strokeWidth="1.15" />
                  <line x1="10" y1="32" x2="17" y2="32" stroke="rgba(255,95,95,0.62)" strokeWidth="1.15" />
                  <line x1="47" y1="32" x2="54" y2="32" stroke="rgba(255,95,95,0.62)" strokeWidth="1.15" />
                  <circle cx="32" cy="32" r="2.3" fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth="0.9" />
                  <circle cx="32" cy="32" r="1.5" fill="#ff3b3b" opacity="0.92" />
                  <circle cx="32" cy="32" r="0.65" fill="#fff1f2" opacity="0.95" />
                </svg>
              </div>
            ) : activeOptic === '2x' ? (
              <div
                className="relative flex items-center justify-center"
                style={{ opacity: adsAlpha }}
              >
                <svg viewBox="0 0 80 80" className="h-20 w-20" shapeRendering="geometricPrecision">
                  <path
                    d="M21 40 A19 19 0 1 1 59 40"
                    fill="none"
                    stroke="rgba(0,0,0,0.38)"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M21 40 A19 19 0 1 1 59 40"
                    fill="none"
                    stroke="rgba(52,211,153,0.78)"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                  />
                  <line x1="13" y1="40" x2="26" y2="40" stroke="rgba(226,232,240,0.58)" strokeWidth="1.1" />
                  <line x1="54" y1="40" x2="67" y2="40" stroke="rgba(226,232,240,0.58)" strokeWidth="1.1" />
                  <polyline
                    points="35.5,43.5 40,38.5 44.5,43.5"
                    fill="none"
                    stroke="rgba(251,191,36,0.88)"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle cx="40" cy="40" r="1.25" fill="#fef3c7" opacity="0.95" />
                  <line x1="38" y1="49" x2="42" y2="49" stroke="rgba(52,211,153,0.68)" strokeWidth="1.1" />
                  <line x1="38.5" y1="56" x2="41.5" y2="56" stroke="rgba(52,211,153,0.56)" strokeWidth="1" />
                </svg>
              </div>
            ) : (
              <div
                className="relative flex items-center justify-center"
                style={{ opacity: adsAlpha * 0.92 }}
              >
                <svg viewBox="0 0 36 36" className="h-9 w-9" shapeRendering="geometricPrecision">
                  <line x1="18" y1="3" x2="18" y2="9.5" stroke="rgba(0,0,0,0.45)" strokeWidth="1.9" />
                  <line x1="18" y1="3" x2="18" y2="9.5" stroke="rgba(248,250,252,0.72)" strokeWidth="1" />
                  <line x1="18" y1="26.5" x2="18" y2="33" stroke="rgba(0,0,0,0.45)" strokeWidth="1.9" />
                  <line x1="18" y1="26.5" x2="18" y2="33" stroke="rgba(248,250,252,0.72)" strokeWidth="1" />
                  <line x1="3" y1="18" x2="9.5" y2="18" stroke="rgba(0,0,0,0.45)" strokeWidth="1.9" />
                  <line x1="3" y1="18" x2="9.5" y2="18" stroke="rgba(248,250,252,0.72)" strokeWidth="1" />
                  <line x1="26.5" y1="18" x2="33" y2="18" stroke="rgba(0,0,0,0.45)" strokeWidth="1.9" />
                  <line x1="26.5" y1="18" x2="33" y2="18" stroke="rgba(248,250,252,0.72)" strokeWidth="1" />
                  <circle cx="18" cy="18" r="1.45" fill="none" stroke="rgba(0,0,0,0.5)" strokeWidth="0.75" />
                  <circle cx="18" cy="18" r="0.85" fill="#67e8f9" opacity="0.95" />
                </svg>
              </div>
            )
          ) : (
            (() => {
              const bloomPx = Math.round((hud.activeWeapon?.crosshairBloom ?? 0) * 14);
              const stanceGap = hud.stance === 'prone' ? 6 : hud.stance === 'crouch' ? 8 : 10;
              const gap = stanceGap + (hud.isSprinting ? 6 : 0) + bloomPx;
              return (
                <div
                  className={`relative flex items-center justify-center ${
                    hud.isSprinting ? 'opacity-55' : 'opacity-92'
                  }`}
                >
                  <span className="h-[2.5px] w-[2.5px] rounded-full bg-white/95 ring-1 ring-black/70" />
                  <span
                    className="absolute h-[5px] w-[1.5px] bg-white/90 shadow-[0_0_1px_rgba(0,0,0,0.95)]"
                    style={{ transform: `translateY(-${gap}px)` }}
                  />
                  <span
                    className="absolute h-[5px] w-[1.5px] bg-white/90 shadow-[0_0_1px_rgba(0,0,0,0.95)]"
                    style={{ transform: `translateY(${gap}px)` }}
                  />
                  <span
                    className="absolute h-[1.5px] w-[5px] bg-white/90 shadow-[0_0_1px_rgba(0,0,0,0.95)]"
                    style={{ transform: `translateX(-${gap}px)` }}
                  />
                  <span
                    className="absolute h-[1.5px] w-[5px] bg-white/90 shadow-[0_0_1px_rgba(0,0,0,0.95)]"
                    style={{ transform: `translateX(${gap}px)` }}
                  />
                </div>
              );
            })()
          )}

          {hud.grapple.active ? (
            <div className="pointer-events-none absolute left-1/2 top-8 -translate-x-1/2 whitespace-nowrap rounded border border-amber-400/70 bg-[#0B0E14]/92 px-2.5 py-0.5 font-mono-tabular text-[10px] font-bold tracking-wider text-amber-300 shadow">
              [ESPAÇO / T] IMPULSO
            </div>
          ) : (
            hud.grapple.hasGrapple &&
            hud.grapple.inRange &&
            hud.grapple.cooldown <= 0 && (
              <div
                className={`pointer-events-none absolute left-1/2 top-8 -translate-x-1/2 whitespace-nowrap rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-bold tracking-wider ${
                  hud.grapple.targetIsTree
                    ? 'border-emerald-400/70 bg-emerald-950/90 text-emerald-300'
                    : 'border-amber-500/50 bg-[#0B0E14]/90 text-amber-300'
                }`}
              >
                {hud.grapple.targetIsTree
                  ? `[T] GANCHO · ÁRVORE (${hud.grapple.targetDistance}m)`
                  : `[T] GANCHO (${hud.grapple.targetDistance}m)`}
              </div>
            )
          )}
        </div>
      )}

      {/* Hitmarker Central (no veículo visível no assento do passageiro) */}
      {hud.phase === 'GROUND' &&
        (!hud.inVehicle || hud.inVehicleSeat !== 'driver') &&
        hud.hitmarker !== 'none' && (
        <div
          className={`fixed left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 ${
            hud.hitmarker === 'kill'
              ? 'text-red-500'
              : hud.hitmarker === 'headshot'
                ? 'text-amber-400'
                : 'text-white'
          }`}
        >
          <svg viewBox="0 0 24 24" className="h-full w-full stroke-current stroke-[2.5]">
            <line x1="4" y1="4" x2="9" y2="9" />
            <line x1="20" y1="4" x2="15" y2="9" />
            <line x1="4" y1="20" x2="9" y2="15" />
            <line x1="20" y1="20" x2="15" y2="15" />
          </svg>
        </div>
      )}

      {/* Indicadores direcionais de tiros e passos inimigos próximos */}
      {hud.phase === 'GROUND' &&
        hud.soundIndicators &&
        hud.soundIndicators.length > 0 && (
          <div className="pointer-events-none fixed inset-0">
            <SoundDirectionIndicators
              indicators={hud.soundIndicators}
              ringRadius={soundRingRadius}
              compact={isCompact}
            />
          </div>
        )}

      {/* TOP-LEFT: Minimapa + Fase da Zona + Parceiro de Duos */}
      <div
        className="fixed left-2 top-2 flex flex-col gap-1 sm:left-3 sm:top-3"
        style={{ width: minimapSize }}
      >
        <div className="overflow-hidden rounded border border-white/15 bg-[#0B0E14]/92 shadow-lg">
          <MinimapCanvas hud={hud} size={minimapSize} />
        </div>
        {!hud.tdm && (
          <>
            <div className="flex items-center justify-between rounded border border-white/10 bg-[#0B0E14]/90 px-1.5 py-0.5 text-[10px] sm:px-2 sm:py-1 sm:text-xs">
              <span className="font-display font-semibold text-zinc-200">
                Z{hud.zone.phase}/{hud.zone.totalPhases}
              </span>
              <span
                className={`font-mono-tabular font-bold ${
                  hud.zone.state === 'SHRINKING' ? 'text-sky-400' : 'text-amber-400'
                }`}
              >
                {hud.zone.state === 'SHRINKING' ? 'FECHANDO' : 'EM'} {hud.zone.timer}s
              </span>
            </div>
          </>
        )}
        {!hud.tdm && hud.zone.inGas && (
          <div className="rounded border border-blue-500/60 bg-blue-950/90 px-1.5 py-0.5 text-center font-display text-[10px] font-bold text-sky-300 sm:text-xs">
            GÁS · -{hud.zone.gasDps} HP/s
          </div>
        )}
        {hud.uavTimer > 0 && (
          <div className="rounded border border-red-500/60 bg-red-950/90 px-1.5 py-0.5 text-center font-mono-tabular text-[10px] font-bold text-red-300 sm:text-xs">
            VANT · {hud.uavTimer}s
          </div>
        )}

        {/* Parceiros de Duos / Squad integrados na coluna esquerda */}
        {(hud.teammates && hud.teammates.length > 0
          ? hud.teammates
          : hud.teammate
            ? [hud.teammate]
            : []
        ).map((mate) => (
          <div
            key={mate.id}
            className={`flex flex-col gap-0.5 rounded border px-1.5 py-1 text-[10px] shadow-lg sm:px-2.5 sm:py-1 sm:text-xs ${
              !mate.alive
                ? 'border-red-500/50 bg-red-950/85'
                : mate.downed
                  ? 'border-amber-500/70 bg-amber-950/90'
                  : 'border-sky-500/40 bg-[#0B0E14]/92'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="truncate font-display font-bold text-sky-300">{mate.name}</span>
              <span className="shrink-0 font-mono-tabular text-[9px] font-bold text-zinc-200 sm:text-[10px]">
                {mate.alive ? (mate.downed ? 'CAÍDO' : `${mate.hp}HP`) : 'MORTO'}
              </span>
            </div>
            {mate.alive && (
              <div className="h-1 w-full overflow-hidden rounded-sm bg-zinc-800">
                <div
                  className={`h-full transition-all duration-100 ${
                    mate.downed ? 'bg-amber-400' : 'bg-sky-400'
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, mate.hp))}%` }}
                />
              </div>
            )}
            <div className="flex items-center justify-between font-mono-tabular text-[9px] text-zinc-400">
              <span>{mate.distance ?? 0}m</span>
              <span className="truncate">
                {mate.alive ? (mate.inVehicle ? 'No Carro' : 'Ativo') : 'Loja'}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* TOP-CENTER: Bússola + Vivos + Abates + Saldo + Ping LAN (Estilo Warzone) */}
      <div className="fixed left-1/2 top-2 flex max-w-[66dvw] -translate-x-1/2 flex-col items-center gap-1 sm:top-3">
        <div
          className={`relative flex flex-wrap items-center justify-center border border-white/15 bg-[#0A0E14]/92 shadow-lg ${
            isCompact ? 'gap-2 px-2.5 py-1 text-[10px]' : 'gap-3.5 px-5 py-1.5 text-xs'
          }`}
        >
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-amber-500/80 to-transparent" />
          <span className="font-mono-tabular font-extrabold tracking-widest text-amber-400">
            {getCompassHeading(hud.playerPos.yaw)}
          </span>
          <span className="text-white/15">|</span>
          <span className="font-mono-tabular text-zinc-300">
            VIVOS <strong className="ml-0.5 text-white">{hud.playersAlive}</strong>
          </span>
          <span className="text-white/15">|</span>
          <span className="font-mono-tabular text-zinc-300">
            ABATES <strong className="ml-0.5 text-amber-400">{hud.kills}</strong>
          </span>
          <span className="text-white/15">|</span>
          <span className="font-mono-tabular font-bold text-emerald-400">
            $ {hud.cash.toLocaleString()}
          </span>
          {showFps && (
            <>
              <span className="text-white/15">|</span>
              <span
                className={`font-mono-tabular font-semibold ${
                  hud.fps >= 50 ? 'text-emerald-300' : hud.fps >= 30 ? 'text-amber-300' : 'text-red-400'
                }`}
              >
                {hud.fps} FPS
              </span>
            </>
          )}
          {hud.lanRoomCode && (
            <>
              <span className="text-white/15">|</span>
              <span
                className={`font-mono-tabular font-bold ${
                  (hud.lanPingMs ?? 0) <= 50
                    ? 'text-emerald-400'
                    : (hud.lanPingMs ?? 0) <= 110
                      ? 'text-amber-300'
                      : 'text-red-400'
                }`}
              >
                LAN {hud.lanRoomCode} · {hud.lanPingMs ?? 0}ms
              </span>
            </>
          )}
        </div>

        {hud.tdm && (
          <div
            className={`flex items-center border border-white/15 bg-[#0A0E14]/95 shadow-lg ${
              isCompact ? 'gap-2 px-2 py-1 text-[10px]' : 'gap-3 px-3 py-1 text-[11px]'
            }`}
          >
            <span className="font-mono-tabular font-extrabold tracking-wider text-sky-300">
              AZUL {hud.tdm.allies}
            </span>
            <span className="font-mono-tabular text-zinc-500">/</span>
            <span className="font-mono-tabular font-extrabold tracking-wider text-red-400">
              {hud.tdm.enemies} VERMELHO
            </span>
            <span className="text-white/15">|</span>
            <span className="font-mono-tabular text-zinc-400">
              META <strong className="text-white">{hud.tdm.targetScore}</strong>
            </span>
            {!isCompact && (
              <>
                <span className="text-white/15">|</span>
                <span className="max-w-[140px] truncate font-display text-[10px] font-bold tracking-wider text-zinc-300 uppercase">
                  {hud.tdm.arenaName}
                </span>
              </>
            )}
          </div>
        )}

        {hud.phase === 'PLANE' && hud.mode !== 'solo' && !mobileTouchActive && (
          <div className="pointer-events-auto flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleJumpWithSquad?.()}
              className={`flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono-tabular font-bold tracking-wide shadow-lg transition-colors ${
                isCompact ? 'text-[10px]' : 'text-[11px]'
              } ${
                hud.jumpWithSquad
                  ? 'border-emerald-500/70 bg-emerald-950/90 text-emerald-300'
                  : 'border-white/25 bg-[#0B0E14]/90 text-zinc-400'
              }`}
              title="SIM: você salta automaticamente quando o aliado escolhido saltar e desce atrás dele até o pouso. Desligado: cada um escolhe o próprio ponto."
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  hud.jumpWithSquad ? 'bg-emerald-400' : 'bg-zinc-500'
                }`}
              />
              {isCompact
                ? hud.jumpWithSquad
                  ? 'CAIR JUNTO: SIM'
                  : 'CAIR SOZINHO'
                : hud.jumpWithSquad
                  ? 'CAIR JUNTO · SIM'
                  : 'CAIR SOZINHO · TIME NO PONTO DELE'}
            </button>

            {hud.jumpWithSquad && (hud.squadJumpChoices?.length ?? 0) > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1 rounded border border-white/15 bg-[#0B0E14]/90 px-1.5 py-1 shadow-lg">
                <span className="px-1 font-mono-tabular text-[9px] font-bold tracking-widest text-white/50">
                  CAIR COM
                </span>
                <button
                  type="button"
                  onClick={() => onSelectJumpSquadMate?.(null)}
                  className={`rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold tracking-wide transition-colors ${
                    hud.squadJumpTargetId
                      ? 'bg-white/5 text-zinc-400 hover:bg-white/10'
                      : 'bg-emerald-500 text-black'
                  }`}
                  title="Automático: salta atrás do primeiro aliado que pular"
                >
                  QUALQUER UM
                </button>
                {(hud.squadJumpChoices ?? []).map((mate) => (
                  <button
                    key={mate.id}
                    type="button"
                    onClick={() => onSelectJumpSquadMate?.(mate.id)}
                    className={`max-w-[150px] truncate rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold tracking-wide transition-colors ${
                      hud.squadJumpTargetId === mate.id
                        ? 'bg-emerald-500 text-black'
                        : 'bg-white/5 text-zinc-300 hover:bg-white/10'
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

        {(hud.phase === 'SKYDIVE' || hud.phase === 'PARACHUTE') &&
          hud.squadJumpFollowingName &&
          !mobileTouchActive && (
            <button
              type="button"
              onClick={() => onSelectJumpSquadMate?.(null)}
              className="pointer-events-auto rounded border border-emerald-500/60 bg-emerald-950/90 px-2.5 py-1 font-mono-tabular text-[10px] font-bold tracking-wide text-emerald-300 shadow-lg"
              title="Soltar o velame e voar livre até o pouso"
            >
              SEGUINDO {hud.squadJumpFollowingName} · SOLTAR
            </button>
          )}

        {(hud.phase === 'PLANE' || hud.phase === 'SKYDIVE' || hud.phase === 'PARACHUTE') && (
          <div className="rounded border border-amber-500/40 bg-[#0B0E14]/90 px-2.5 py-0.5 text-center font-mono-tabular text-[10px] text-amber-300 sm:px-4 sm:py-1 sm:text-xs">
            {hud.phase === 'PLANE'
              ? isCompact
                ? 'AVIÃO C-130 · Toque em SALTAR'
                : 'NO AVIÃO C-130 · [Espaço] Saltar · [F] Cair junto · Escolha o aliado ao lado · Mouse para orbitar'
              : hud.phase === 'SKYDIVE'
                ? isCompact
                  ? `ALT: ${hud.altitude}m · QUEDA LIVRE`
                  : `ALTITUDE: ${hud.altitude}m · QUEDA LIVRE · [W] Mergulho · [S] Planar · [Espaço] Paraquedas`
                : isCompact
                  ? `ALT: ${hud.altitude}m · PARAQUEDAS`
                  : `ALTITUDE: ${hud.altitude}m · PARAQUEDAS · [A/D] Direção · [W] Mergulho · [S] Frear/Pouso`}
          </div>
        )}

        {hud.nukeState?.active && (
          <div className="flex flex-col items-center gap-0.5 rounded border border-red-500/70 bg-red-950/92 px-3 py-1.5 text-center shadow-lg sm:px-6 sm:py-2">
            <span className="font-display text-xs font-bold tracking-widest text-amber-300 sm:text-sm">
              {hud.nukeState.stage === 'EXFIL_APPROACH'
                ? 'HELICÓPTERO DE EXTRAÇÃO A CAMINHO'
                : hud.nukeState.stage === 'BOARDED'
                  ? 'EQUIPE A BORDO · DECOLAGEM DE EMERGÊNCIA'
                  : hud.nukeState.stage === 'BOMB_FALLING'
                    ? `BOMBA NUCLEAR · IMPACTO EM ${hud.nukeState.timer.toFixed(1)}s`
                    : 'DETONAÇÃO NUCLEAR · MAPA DESTRUÍDO'}
            </span>
            <span className="font-mono-tabular text-[10px] text-red-200 sm:text-[11px]">
              {hud.nukeState.isAlly
                ? `Nuke ativada por ${hud.nukeState.buyerName} · Evacuação segura`
                : `ALERTA MÁXIMO · Nuke lançada por ${hud.nukeState.buyerName}`}
            </span>
          </div>
        )}

        {!nukeActive && hud.phase === 'GROUND' && (hud.isInWater || hud.isSwimming) && (
          <div className="rounded border border-cyan-400/50 bg-cyan-950/90 px-2.5 py-0.5 font-mono-tabular text-[10px] font-bold text-cyan-200 sm:px-4 sm:py-1 sm:text-xs">
            {hud.isSwimming ? 'NADANDO · PISTOLA OU FACA' : 'NA ÁGUA · PISTOLA OU FACA'}
          </div>
        )}
      </div>

      {/* TOP-RIGHT: Killfeed + Botão Pausa (no mobile fica na camada z-30 dos controles touch) */}
      <div className="fixed right-2 top-2 flex flex-col items-end gap-1.5 sm:right-3 sm:top-3">
        {!mobileTouchActive && (
          <button
            type="button"
            onClick={onOpenPause}
            className="pointer-events-auto border border-white/20 bg-[#0A0E14]/92 px-3 py-1 font-display text-[10px] font-bold tracking-widest text-zinc-200 uppercase transition-colors hover:border-amber-500 hover:text-amber-300 sm:px-3.5 sm:text-xs"
          >
            {isCompact ? 'PAUSA' : '[P] Menu / Config'}
          </button>
        )}

        <div className={`flex flex-col items-end gap-1 ${mobileTouchActive ? 'mt-10' : ''}`}>
          {hud.killfeed.slice(0, isShort ? 2 : 4).map((kf) => (
            <div
              key={kf.id}
              className="flex items-center gap-1.5 border-l-2 border-amber-500/70 bg-[#0A0E14]/90 px-2.5 py-0.5 text-[10px] sm:text-[11px]"
            >
              <span className={kf.killerIsPlayer ? 'font-bold text-amber-400' : 'text-zinc-200'}>
                {kf.killerName}
              </span>
              <span className="font-mono-tabular text-[10px] text-zinc-500">[{kf.weaponName}]</span>
              {kf.headshot && <span className="font-mono-tabular font-bold text-red-400">HS</span>}
              <span className={kf.victimIsPlayer ? 'font-bold text-red-400' : 'text-zinc-300'}>
                {kf.victimName}
              </span>
            </div>
          ))}
        </div>

        {debugPanel && (
          <div className="mt-1 w-48 rounded border border-white/15 bg-[#0B0E14]/92 px-2.5 py-1.5 font-mono-tabular text-[10px] text-zinc-300 sm:w-56 sm:text-[11px]">
            <div className="mb-1 flex justify-between border-b border-white/10 pb-0.5 font-bold text-amber-400">
              <span>TELEMETRIA [F3]</span>
              <span>{hud.debug.quality.toUpperCase()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">FPS / Frame</span>
              <span>
                {hud.fps} / {hud.debug.frameTimeMs}ms
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="shrink-0 text-zinc-400">GPU</span>
              <span className="truncate text-right" title={hud.gpuName || ''}>
                {hud.gpuName || '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Draw Calls</span>
              <span>{hud.debug.drawCalls}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Triângulos</span>
              <span>{hud.debug.triangles.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Velocidade</span>
              <span>{hud.debug.speedMs.toFixed(1)} m/s</span>
            </div>
          </div>
        )}
      </div>

      {/* Prompt Central de Interação / Aviso de Mouse Travado */}
      <div
        className={`fixed left-1/2 flex -translate-x-1/2 flex-col items-center gap-1.5 ${
          isShort ? 'bottom-16' : isCompact ? 'bottom-20' : 'bottom-28'
        }`}
      >
        {!nukeActive && !mobileTouchActive && !hud.pointerLocked && hud.phase !== 'LOBBY' && (
          <button
            type="button"
            onClick={onRequestPointerLock}
            className="pointer-events-auto rounded border border-amber-500 bg-amber-500/20 px-3 py-1 font-display text-[11px] font-bold tracking-wide text-amber-300 hover:bg-amber-500/30 sm:px-4 sm:py-1.5 sm:text-xs"
          >
            CLIQUE NA TELA PARA TRAVAR A MIRA DO MOUSE
          </button>
        )}

        {hud.isReloading && (
          <div className="w-40 rounded border border-white/15 bg-[#0B0E14]/92 px-2.5 py-1 sm:w-48 sm:px-3 sm:py-1.5">
            <div className="mb-0.5 flex justify-between text-[10px] font-medium text-amber-300 sm:text-[11px]">
              <span>RECARREGANDO</span>
              <span className="font-mono-tabular">{Math.round(hud.reloadProgress * 100)}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-zinc-800">
              <div
                className="h-full bg-amber-500"
                style={{ width: `${Math.min(100, hud.reloadProgress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {hud.isHealing && (
          <div className="w-44 rounded border border-emerald-500/40 bg-[#0B0E14]/92 px-2.5 py-1 sm:w-52 sm:px-3 sm:py-1.5">
            <div className="mb-0.5 flex justify-between text-[10px] font-medium text-emerald-300 sm:text-[11px]">
              <span className="truncate">USANDO {hud.healingLabel.toUpperCase()}</span>
              <span className="font-mono-tabular">{Math.round(hud.healingProgress * 100)}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-zinc-800">
              <div
                className="h-full bg-emerald-500"
                style={{ width: `${Math.min(100, hud.healingProgress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {hud.reviveProgress && (
          <div className="w-56 rounded border border-sky-400/70 bg-[#0B0E14]/95 px-3 py-1.5 shadow-lg sm:w-64">
            <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-bold text-sky-300 sm:text-[11px]">
              <span className="truncate">
                REANIMANDO {hud.reviveProgress.targetName.toUpperCase()}
              </span>
              <span className="shrink-0 font-mono-tabular">
                {hud.reviveProgress.remainingSec.toFixed(1)}s ·{' '}
                {Math.round(hud.reviveProgress.progress * 100)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded bg-zinc-800">
              <div
                className="h-full bg-sky-400 transition-all duration-75"
                style={{ width: `${Math.min(100, hud.reviveProgress.progress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {hud.beingRevivedProgress && (
          <div className="w-56 rounded border border-emerald-400/70 bg-[#0B0E14]/95 px-3 py-1.5 shadow-lg sm:w-64">
            <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-bold text-emerald-300 sm:text-[11px]">
              <span className="truncate">
                {hud.beingRevivedProgress.reviverName.toUpperCase()} REANIMANDO VOCÊ
              </span>
              <span className="shrink-0 font-mono-tabular">
                {hud.beingRevivedProgress.remainingSec.toFixed(1)}s ·{' '}
                {Math.round(hud.beingRevivedProgress.progress * 100)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded bg-zinc-800">
              <div
                className="h-full bg-emerald-400 transition-all duration-75"
                style={{ width: `${Math.min(100, hud.beingRevivedProgress.progress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {hud.interactionPrompt && !mobileTouchActive && (
          <div className="rounded border border-amber-500/50 bg-[#0B0E14]/92 px-3 py-1 font-display text-xs font-semibold tracking-wide text-white sm:px-4 sm:py-1.5 sm:text-sm">
            {hud.interactionPrompt}
          </div>
        )}

        {/* ABA FLUTUANTE DE SAQUE: toque/clique pega · scroll ou D-Pad escolhe.
            No celular a aba é desenhada pelo MobileTouchControls, na posição
            personalizada do HUD (por isso não duplicamos aqui). */}
        {hud.lootMenu &&
          hud.lootMenu.entries.length > 0 &&
          !hud.nearVehicle &&
          !mobileTouchActive &&
          typeof document !== 'undefined' &&
          createPortal(
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-auto fixed z-40 overflow-hidden rounded-md border border-white/15 bg-[#070A10]/94 shadow-2xl backdrop-blur-sm ${
              mobileTouchActive
                ? 'bottom-24 left-1/2 max-h-[42vh] w-60 -translate-x-1/2 overflow-y-auto'
                : 'left-1/2 top-1/2 w-60 -translate-y-1/2 translate-x-14 sm:w-72 sm:translate-x-20'
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.04] px-2.5 py-1">
              <span className="font-display text-[10px] font-extrabold tracking-[0.18em] text-amber-400">
                SAQUE
              </span>
              <span className="font-mono-tabular text-[9px] text-zinc-400">
                {mobileTouchActive ? (
                  'TOQUE = PEGAR'
                ) : hud.gamepadActive ? (
                  <>
                    ↑↓ ESCOLHE · <span className="font-bold text-amber-300">Y</span> PEGA
                  </>
                ) : (
                  <>
                    SCROLL · <span className="font-bold text-amber-300">F</span>
                  </>
                )}
              </span>
            </div>
            <div className="flex flex-col py-0.5">
              {hud.lootMenu.entries.map((entry, idx) => {
                const active = idx === hud.lootMenu!.selected;
                const color = RARITY_COLORS[entry.rarity]?.hex || '#A1A1AA';
                return (
                  <button
                    type="button"
                    key={entry.id}
                    onClick={() => onLootPick?.(entry.id)}
                    className={`flex w-full items-center gap-2 px-2 text-left text-[11px] transition-colors ${
                      mobileTouchActive ? 'py-2.5' : 'py-1'
                    } ${active ? 'bg-amber-500/15 text-white' : 'text-zinc-300 active:bg-white/10'}`}
                  >
                    <span
                      className={`h-3.5 w-[3px] shrink-0 rounded-sm ${active ? 'bg-amber-400' : 'bg-transparent'}`}
                    />
                    <span
                      className="h-2 w-2 shrink-0 rounded-sm"
                      style={{ backgroundColor: color }}
                    />
                    <span className="min-w-0 flex-1 truncate font-semibold" style={{ color: active ? '#fff' : color }}>
                      {entry.label}
                    </span>
                    <span className="shrink-0 font-mono-tabular text-[9px] text-zinc-500">
                      {entry.sub}
                    </span>
                  </button>
                );
              })}
            </div>
            {hud.lootMenu.entries.length > 1 && (
              <div className="border-t border-white/10 px-2.5 py-0.5 text-center font-mono-tabular text-[9px] text-zinc-500">
                {hud.lootMenu.selected + 1}/{hud.lootMenu.entries.length} ·{' '}
                {mobileTouchActive
                  ? 'toque no item'
                  : hud.gamepadActive
                    ? 'D-Pad ↑↓ escolhe'
                    : 'use o scroll do mouse'}
              </div>
            )}
          </div>,
          document.body
        )}
      </div>

      {/* BOTTOM-LEFT: Cartão do Operador Warzone (Colete em Placas + Barra de Vida + Postura) */}
      <div
        className={`fixed bottom-2 left-2 flex flex-col border border-white/15 border-l-2 border-l-amber-500 bg-[#0A0E14]/92 shadow-xl sm:bottom-3 sm:left-3 ${
          isCompact ? 'w-44 gap-1 p-1.5 sm:w-52' : 'w-72 gap-2 p-3'
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-1">
          <span className="truncate font-display text-[11px] font-extrabold tracking-widest text-white uppercase sm:text-xs">
            {hud.playerName || 'Operador'}
          </span>
          {!isCompact && (
            <span className="font-mono-tabular text-[10px] text-amber-400/80">
              [MEIO] MARCAR
            </span>
          )}
        </div>

        {hud.isDowned && (
          <div className="rounded bg-red-950/90 px-2 py-0.5 text-center font-display text-[10px] font-bold text-red-300 sm:text-xs">
            <div>NOCAUTEADO ({Math.ceil(hud.bleedoutTimer)}s)</div>
            <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-sm bg-red-900/80">
              <div
                className="h-full bg-red-500 transition-[width] duration-100"
                style={{ width: `${bleedoutRatio * 100}%` }}
              />
            </div>
          </div>
        )}

        {/* Placas de Colete dinâmicas */}
        <div className="flex items-center gap-1">
          {Array.from({ length: Math.max(3, Math.ceil(hud.maxArmor / 50)) }).map((_, idx) => {
            const plateFill = Math.max(0, Math.min(50, hud.armor - idx * 50)) / 50;
            const isExtra = idx >= 3;
            return (
              <div key={idx} className="h-2 flex-1 overflow-hidden rounded-sm bg-zinc-800">
                <div
                  className={`h-full transition-all duration-100 ${isExtra ? 'bg-amber-400' : 'bg-sky-400'}`}
                  style={{ width: `${plateFill * 100}%` }}
                />
              </div>
            );
          })}
          <span className="ml-1 font-mono-tabular text-[10px] font-bold text-sky-400 sm:text-xs">
            {hud.armor}
          </span>
        </div>

        {/* Barra de Vida (100) */}
        <div className="flex items-center gap-1.5">
          <div className="h-2.5 flex-1 overflow-hidden rounded-sm bg-zinc-800 sm:h-3">
            <div
              className={`h-full transition-all duration-100 ${
                hud.health < 30 ? 'bg-red-500' : 'bg-zinc-100'
              }`}
              style={{ width: `${Math.max(0, Math.min(100, hud.health))}%` }}
            />
          </div>
          <span className="w-7 text-right font-mono-tabular text-xs font-bold text-white sm:text-sm">
            {hud.health}
          </span>
        </div>

        {hud.speedBoostTimer > 0 && (
          <div className="flex items-center justify-between rounded border border-emerald-400/50 bg-emerald-950/85 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-emerald-300">
            <span>ADRENALINA</span>
            <span>{hud.speedBoostTimer.toFixed(1)}s</span>
          </div>
        )}

        {hud.bossAbility && (
          <div className="flex flex-col gap-0.5 rounded border border-amber-500/50 bg-amber-950/85 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-amber-300">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">{hud.bossAbility.name.toUpperCase()}</span>
              <span>
                {hud.bossAbility.activeRemaining > 0
                  ? `${hud.bossAbility.activeRemaining.toFixed(1)}s`
                  : hud.bossAbility.ready
                    ? 'PRONTO [V]'
                    : `${hud.bossAbility.cooldownRemaining.toFixed(1)}s`}
              </span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded bg-zinc-800">
              <div
                className="h-full bg-amber-400"
                style={{
                  width: `${(() => {
                    const cfg = BOSS_ABILITY_CONFIG[hud.bossAbility!.kind] as any;
                    if (hud.bossAbility!.activeRemaining > 0) {
                      const dur = cfg.durationSec ?? hud.bossAbility!.activeRemaining;
                      return Math.max(0, Math.min(100, (hud.bossAbility!.activeRemaining / Math.max(0.1, dur)) * 100));
                    }
                    if (hud.bossAbility!.ready) return 100;
                    const cd = (cfg.cooldownMs ?? 1000) / 1000;
                    return Math.max(0, Math.min(100, (1 - hud.bossAbility!.cooldownRemaining / Math.max(0.1, cd)) * 100));
                  })()}%`,
                }}
              />
            </div>
          </div>
        )}

        {!isShort && (
          <div className="flex flex-wrap items-center justify-between gap-1 border-t border-white/10 pt-1 text-[10px] text-zinc-400">
            <span className="truncate">
              {hud.isSwimming
                ? 'Nadando'
                : hud.isInWater
                  ? 'Na Água'
                  : hud.isVaulting
                    ? 'Escalando'
                    : hud.isDiving
                      ? 'Mergulho'
                      : hud.isSliding
                        ? 'Slide 360°'
                        : hud.stance === 'stand'
                          ? hud.isSprinting
                            ? 'Sprint'
                            : 'Em Pé'
                          : hud.stance === 'crouch'
                            ? 'Agachado'
                            : 'Deitado'}
              {hud.inVehicle ? ' · 3ªP Veículo' : ''}
            </span>
            {!isCompact && (
              <span className="font-mono-tabular text-zinc-300">
                [H]Stim:{hud.inventory.consumables.stim + hud.inventory.consumables.adrenaline} [4]Pl:{hud.armorPlatesCount} [5]Med:{hud.inventory.consumables.bandage + hud.inventory.consumables.medkit}
              </span>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM-RIGHT: Veículo OU Arma Atual Estilo Warzone */}
      {(!mobileTouchActive || hud.inVehicle) && (
        <div
          className={`fixed bottom-2 right-2 flex flex-col border border-white/15 border-r-2 border-r-amber-500 bg-[#0A0E14]/92 shadow-xl sm:bottom-3 sm:right-3 ${
            isCompact ? 'w-48 gap-1 p-1.5 sm:w-60' : 'w-80 gap-2 p-3'
          }`}
        >
          {hud.inVehicle ? (
            <>
              <div className="flex items-center justify-between gap-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-display text-xs font-bold text-amber-400 sm:text-sm">
                    {hud.vehicleName}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-1 py-0.5 font-mono-tabular text-[9px] font-bold ${
                      hud.inVehicleSeat !== 'driver'
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                        : 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {hud.inVehicleSeat !== 'driver' ? 'ATIRADOR' : 'PILOTO'}
                  </span>
                </div>
                <span className="shrink-0 font-mono-tabular text-xs font-bold text-white sm:text-base">
                  {hud.vehicleSpeedKmh} km/h
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded bg-zinc-800">
                <div
                  className="h-full bg-amber-500"
                  style={{ width: `${(hud.vehicleHp / Math.max(1, hud.vehicleMaxHp)) * 100}%` }}
                />
              </div>
              {hud.activeWeapon && (
                <div className="flex items-center justify-between rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px]">
                  <span className="truncate font-semibold text-zinc-200">{hud.activeWeapon.name}</span>
                  <span className="font-mono-tabular font-bold text-white">
                    {hud.activeWeapon.category === 'melee'
                      ? '∞'
                      : `${hud.activeWeapon.ammoInMag}/${hud.activeWeapon.reserveAmmo}`}
                  </span>
                </div>
              )}
              {!isCompact && (
                <div className="flex justify-between text-[10px] text-zinc-400">
                  <span>HP: {hud.vehicleHp}/{hud.vehicleMaxHp}</span>
                  <span>[B] Trocar Assento · [F] Sair</span>
                </div>
              )}
            </>
          ) : hud.activeWeapon ? (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="truncate font-display text-xs font-bold sm:text-base"
                      style={{ color: RARITY_COLORS[hud.activeWeapon.rarity].hex }}
                    >
                      {hud.activeWeapon.name}
                    </span>
                    <span
                      className={`shrink-0 rounded border px-1 py-0.5 font-mono-tabular text-[9px] font-bold ${
                        hud.activeWeapon.category === 'melee'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      {hud.activeWeapon.category === 'melee' ? 'FIXA' : hud.activeWeapon.opticLabel}
                    </span>
                  </div>
                  {!isShort && (
                    <div className="truncate text-[10px] text-zinc-400">
                      {hud.activeWeapon.category === 'melee'
                        ? 'Corpo a Corpo · Arma 3 Permanente'
                        : `${RARITY_COLORS[hud.activeWeapon.rarity].label}${
                            hud.activeWeapon.attachments.length > 0
                              ? ` · ${hud.activeWeapon.attachments.map((a) => ATTACHMENT_LABELS[a]).join(', ')}`
                              : ''
                          }`}
                    </div>
                  )}
                </div>
                <div className="shrink-0 text-right font-mono-tabular">
                  {hud.activeWeapon.category === 'melee' ? (
                    <span className="text-lg font-bold text-emerald-300 sm:text-2xl">∞</span>
                  ) : (
                    <>
                      <span className="text-lg font-bold text-white sm:text-2xl">
                        {hud.activeWeapon.ammoInMag}
                      </span>
                      <span className="ml-0.5 text-xs text-zinc-400">
                        /{hud.activeWeapon.reserveAmmo}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {!isShort && (
                <div className="flex items-center justify-between border-t border-white/10 pt-1 text-[10px] text-zinc-400">
                  <span>
                    Slot [{hud.inventory.activeSlot + 1}/3]
                    {hud.inventory.activeSlot !== 2 ? ' · [3] Faca' : ' · Faca Fixa'}
                  </span>
                  <span className="font-mono-tabular text-zinc-200">
                    {GRENADE_LABELS[hud.inventory.activeGrenade]}:{' '}
                    {hud.inventory.grenades[hud.inventory.activeGrenade]}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-0.5">
              <span className="font-display text-xs font-bold text-amber-400">
                DESARMADO · PROCURE ARMAS
              </span>
            </div>
          )}

          {!isCompact && (
            <>
              <div className="flex items-center justify-between border-t border-white/10 pt-1 font-mono-tabular text-[10px]">
                <span
                  className={
                    hud.grapple.active
                      ? 'font-bold text-amber-300'
                      : hud.grapple.cooldown > 0
                        ? 'text-zinc-400'
                        : hud.grapple.inRange
                          ? 'font-bold text-emerald-400'
                          : 'text-zinc-300'
                  }
                >
                  {hud.grapple.hasGrapple && (
                    <>
                      [T] Gancho:{' '}
                      {hud.grapple.active
                        ? `Ativo ${hud.grapple.charges ?? 0}/${hud.grapple.maxCharges ?? 3}`
                        : hud.grapple.cooldown > 0
                          ? `${Math.ceil(hud.grapple.cooldown)}s`
                          : (hud.grapple.charges ?? 0) <= 0
                            ? `Recarga ${Math.ceil(hud.grapple.rechargeTimer ?? 0)}s`
                            : `Pronto ${hud.grapple.charges ?? 0}/${hud.grapple.maxCharges ?? 3}`}
                    </>
                  )}
                </span>
                <span className="text-zinc-300">
                  [6] Reparo:{hud.inventory.consumables.repair_kit}
                </span>
                                  <span className="text-zinc-400">[B] Finalizar · [V] Habilidade · [X] Granada · [Q/E] Inclinar</span>
              </div>

              <div className="flex items-center justify-between text-[10px] text-zinc-500">
                <span>[Ctrl] Mergulho · [C] Slide 360°</span>
                <span>[Tab] Mochila · [M] Mapa</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
