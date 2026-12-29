import React, { useEffect, useState } from 'react';
import { POIS } from '../game/constants';
import { SHOPS } from '../game/world/Shops';
import { HudSnapshot } from '../game/types';
import { MinimapCanvas } from './MinimapCanvas';

interface FullMapModalProps {
  hud: HudSnapshot;
  onPing: (x: number, z: number) => void;
  onClose: () => void;
}

export const FullMapModal: React.FC<FullMapModalProps> = ({ hud, onPing, onClose }) => {
  const [vp, setVp] = useState<{ vw: number; vh: number }>(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 1024,
    vh: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  useEffect(() => {
    const onResize = () => setVp({ vw: window.innerWidth, vh: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isSideBySide = vp.vw >= 640;
  const maxW = isSideBySide ? vp.vw - 260 : vp.vw - 44;
  const maxH = vp.vh - 110;
  const mapSize = Math.max(180, Math.min(480, maxW, maxH));

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/80 p-2 sm:p-4">
      <div className="flex max-h-[94dvh] w-full max-w-4xl flex-col gap-3 overflow-y-auto rounded border border-white/15 bg-[#0E1218] p-3 shadow-2xl sm:gap-4 sm:p-5">
        <div className="flex items-center justify-between border-b border-white/10 pb-2 sm:pb-3">
          <div>
            <h2 className="font-display text-base font-bold tracking-wide text-white sm:text-xl">
              MAPA TÁTICO · ZONA ZERO
            </h2>
            <p className="text-[11px] text-zinc-400 sm:text-xs">
              Toque ou clique no mapa para marcar um ponto de destino (Ping)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-white/15 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-amber-500"
          >
            Fechar [M]
          </button>
        </div>

        <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-stretch sm:justify-center sm:gap-5">
          <div className="shrink-0 overflow-hidden rounded border border-white/15">
            <MinimapCanvas hud={hud} size={mapSize} fullMap onMapClick={onPing} />
          </div>

          <div className="flex w-full flex-col justify-between gap-3 text-xs sm:w-56 md:w-64">
            <div className="space-y-2">
              <div className="font-display text-xs font-bold text-amber-400 sm:text-sm">
                PONTOS DE INTERESSE
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-1">
                {POIS.map((poi) => (
                  <div key={poi.id} className="border-b border-white/5 pb-1">
                    <div className="flex items-center justify-between font-semibold text-zinc-100">
                      <span className="truncate">{poi.name}</span>
                      <span
                        className="shrink-0 font-mono-tabular text-[10px]"
                        style={{ color: poi.color }}
                      >
                        {poi.lootTier === 'extreme'
                          ? 'ALTO RISCO'
                          : poi.lootTier === 'high'
                            ? 'LOOT ALTO'
                            : 'MÉDIO'}
                      </span>
                    </div>
                    <div className="truncate text-[10px] text-zinc-400">{poi.subtitle}</div>
                  </div>
                ))}
              </div>

              {!hud.tdm && (
                <>
                  <div className="font-display text-xs font-bold text-amber-400 sm:text-sm">
                    LOJAS ({SHOPS.length})
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-1">
                    {SHOPS.map((shop) => (
                      <div
                        key={shop.id}
                        className="flex items-center justify-between border-b border-white/5 pb-1"
                      >
                        <span className="truncate font-semibold text-zinc-100">{shop.name}</span>
                        <span className="shrink-0 font-mono-tabular text-[10px] text-amber-400">
                          {Math.round(shop.x)}, {Math.round(shop.z)}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="space-y-1 rounded border border-white/10 bg-zinc-900/70 p-2.5 text-[10px] text-zinc-300 sm:text-[11px]">
              <div className="font-semibold text-white">Legenda do Mapa</div>
              <div>Círculo Azul · Borda atual da Zona</div>
              <div>Círculo Tracejado · Próxima Zona Segura</div>
              <div>Ponto Âmbar · Airdrop / Ping Marcado</div>
              <div>Quadrado Cinza · Veículo Disponível</div>
              {!hud.tdm && <div>Quadrado Âmbar "R$" · Loja do Mapa</div>}
              <div>Losango Vermelho · Inimigo (VANT)</div>
              <div>Círculo Roxo com X · Onde o Boss morreu</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
