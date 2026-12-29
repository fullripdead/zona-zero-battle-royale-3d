import React, { useState } from 'react';
import { SHOP_PRICES, WEAPONS } from '../game/constants';
import { HudSnapshot } from '../game/types';

interface ShopModalProps {
  hud: HudSnapshot;
  onBuyShopItem: (item: 'revive' | 'uav' | 'drop' | 'ammo' | 'nuke') => { ok: boolean; msg: string };
  onBuyStockItem?: (shopId: string, itemId: string) => { ok: boolean; msg: string };
  onClose: () => void;
}

export const ShopModal: React.FC<ShopModalProps> = ({ hud, onBuyShopItem, onBuyStockItem, onClose }) => {
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleBuy = (item: 'revive' | 'uav' | 'drop' | 'ammo' | 'nuke') => {
    const res = onBuyShopItem(item);
    setNotice(res);
    if (res.ok && item === 'nuke') onClose();
  };

  const mates =
    hud.teammates && hud.teammates.length > 0
      ? hud.teammates
      : hud.teammate
        ? [hud.teammate]
        : [];
  const teammateDead =
    hud.mode !== 'solo' && mates.some((m) => !m.alive || m.downed);

  const canBuyBase = hud.phase === 'GROUND';

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/82 p-2 sm:p-4">
      <div className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden border border-white/15 bg-[#0B0F15] shadow-2xl">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-500 via-amber-300 to-transparent" />

        <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#0E131B] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="h-5 w-1 bg-amber-500" />
            <h2 className="font-display text-base font-extrabold tracking-wider text-white uppercase sm:text-lg">
              LOJA TÁTICA
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <div className="border border-emerald-500/50 bg-emerald-950/75 px-3 py-1 font-mono-tabular text-sm font-extrabold text-emerald-300">
              $ {hud.cash.toLocaleString()}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="border border-white/20 bg-[#151C26] px-3.5 py-1.5 font-display text-xs font-bold tracking-wider text-white uppercase hover:border-amber-500"
            >
              FECHAR
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4">
          <div className="flex flex-col gap-3">
            {notice && (
              <div
                className={`border px-3 py-2 text-center text-xs font-bold ${
                  notice.ok
                    ? 'border-emerald-500/50 bg-emerald-950/70 text-emerald-300'
                    : 'border-red-500/50 bg-red-950/70 text-red-300'
                }`}
              >
                {notice.msg}
              </div>
            )}

            {hud.nearbyShop && onBuyStockItem && (
              <div className="border border-amber-500/45 bg-[#12161C] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-extrabold tracking-wider text-amber-300 uppercase">
                    LOJA LOCAL · {hud.nearbyShop.name}
                  </span>
                  <span className="font-mono-tabular text-[10px] font-bold text-zinc-400">
                    {hud.nearbyShop.items.length} ITENS
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {hud.nearbyShop.items.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      disabled={hud.cash < it.price}
                      onClick={() => {
                        const res = onBuyStockItem(hud.nearbyShop!.id, it.id);
                        setNotice(res);
                      }}
                      className="flex items-center justify-between gap-2 border border-white/10 bg-zinc-950 px-2.5 py-2 text-left hover:border-amber-500/60 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-zinc-100">{it.label}</div>
                        <div className="truncate text-[10px] text-zinc-500">{it.sub}</div>
                      </div>
                      <span className="shrink-0 font-mono-tabular text-[11px] font-black text-amber-300">
                        ${it.price}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={!canBuyBase || hud.cash < SHOP_PRICES.ammo}
                onClick={() => handleBuy('ammo')}
                className="flex min-h-[74px] items-center justify-between gap-3 border border-emerald-500/35 bg-[#101720] px-4 py-3 text-left transition-colors hover:border-emerald-400 hover:bg-[#132028] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <div>
                  <div className="font-display text-sm font-extrabold tracking-wide text-emerald-300 uppercase">
                    CAIXA DE MUNIÇÃO
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">Recarrega munição das armas equipadas</div>
                </div>
                <span className="shrink-0 bg-emerald-500 px-3 py-1.5 font-mono-tabular text-xs font-black text-black">
                  ${SHOP_PRICES.ammo.toLocaleString()}
                </span>
              </button>

              <button
                type="button"
                disabled={!canBuyBase || hud.cash < SHOP_PRICES.uav}
                onClick={() => handleBuy('uav')}
                className="flex min-h-[74px] items-center justify-between gap-3 border border-red-500/35 bg-[#101720] px-4 py-3 text-left transition-colors hover:border-red-400 hover:bg-[#1d141b] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <div>
                  <div className="font-display text-sm font-extrabold tracking-wide text-red-300 uppercase">
                    VANT RADAR (35s)
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">Mostra inimigos no mapa</div>
                </div>
                <span className="shrink-0 bg-amber-500 px-3 py-1.5 font-mono-tabular text-xs font-black text-black">
                  ${SHOP_PRICES.uav.toLocaleString()}
                </span>
              </button>

              <button
                type="button"
                disabled={!canBuyBase || hud.cash < SHOP_PRICES.drop}
                onClick={() => handleBuy('drop')}
                className="flex min-h-[74px] items-center justify-between gap-3 border border-amber-500/40 bg-[#101720] px-4 py-3 text-left transition-colors hover:border-amber-400 hover:bg-[#1c1914] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <div>
                  <div className="font-display text-sm font-extrabold tracking-wide text-amber-300 uppercase">
                    DROP ARMAMENTO
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">Arma Lendária + Colete Extra</div>
                </div>
                <span className="shrink-0 bg-amber-500 px-3 py-1.5 font-mono-tabular text-xs font-black text-black">
                  ${SHOP_PRICES.drop.toLocaleString()}
                </span>
              </button>

              <button
                type="button"
                disabled={!canBuyBase || hud.cash < SHOP_PRICES.revive || !teammateDead}
                onClick={() => handleBuy('revive')}
                className="flex min-h-[74px] items-center justify-between gap-3 border border-sky-500/35 bg-[#101720] px-4 py-3 text-left transition-colors hover:border-sky-400 hover:bg-[#121e2b] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <div>
                  <div className="font-display text-sm font-extrabold tracking-wide text-sky-300 uppercase">
                    REVIVER ALIADOS
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    {hud.mode === 'solo'
                      ? 'Apenas Duos ou Squad'
                      : teammateDead
                        ? 'Reimplantar aliado(s) agora'
                        : 'Equipe ativa'}
                  </div>
                </div>
                <span className="shrink-0 bg-sky-400 px-3 py-1.5 font-mono-tabular text-xs font-black text-black">
                  ${SHOP_PRICES.revive.toLocaleString()}
                </span>
              </button>
            </div>

            <button
              type="button"
              disabled={
                !canBuyBase ||
                hud.cash < SHOP_PRICES.nuke ||
                hud.isDowned ||
                Boolean(hud.nukeState?.active)
              }
              onClick={() => handleBuy('nuke')}
              className="flex min-h-[82px] w-full items-center justify-between gap-4 border-2 border-red-500/75 bg-gradient-to-r from-red-950/90 via-[#1f0d10] to-[#12141a] px-4 py-3.5 text-left transition-colors hover:border-amber-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <div>
                <div className="font-display text-base font-black tracking-wider text-red-400 uppercase sm:text-lg">
                  BOMBA NUCLEAR (NUKE)
                </div>
                <div className="mt-0.5 text-xs text-zinc-300">
                  Extração de helicóptero + detonação nuclear + vitória instantânea
                </div>
              </div>
              <span className="shrink-0 bg-red-500 px-4 py-2 font-mono-tabular text-sm font-black text-white shadow">
                ${SHOP_PRICES.nuke.toLocaleString()}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};