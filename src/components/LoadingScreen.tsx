import React from 'react';

interface LoadingScreenProps {
  progress: number;
  label: string;
}

export const LoadingScreen: React.FC<LoadingScreenProps> = ({ progress, label }) => {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#090B0E] px-6 text-zinc-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(245,158,11,0.12),transparent_55%)]" />
      <div className="relative flex w-full max-w-md flex-col items-center gap-6">
        <div className="text-center">
          <div className="text-[10px] font-bold uppercase tracking-[0.42em] text-amber-400/90">
            Zona Zero
          </div>
          <h1 className="mt-2 text-2xl font-bold uppercase tracking-[0.18em] text-zinc-50 sm:text-3xl">
            Battle Royale 3D
          </h1>
          <p className="mt-2 text-xs text-zinc-400">
            Preparando o mapa, texturas e combatentes
          </p>
        </div>

        <div className="w-full">
          <div className="h-2 w-full overflow-hidden rounded-full border border-white/10 bg-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-300 transition-[width] duration-200 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-4 text-[11px] text-zinc-400">
            <span className="truncate">{label}</span>
            <span className="font-mono font-bold text-amber-300">{pct}%</span>
          </div>
        </div>

        <div className="text-center text-[10px] uppercase tracking-widest text-zinc-600">
          Dica: no PC, pressione F3 em jogo para ver draw calls e FPS
        </div>
      </div>
    </div>
  );
};
