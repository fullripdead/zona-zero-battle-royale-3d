import React, { useState } from 'react';
import {
  AMMO_LABELS,
  ATTACHMENT_LABELS,
  CONSUMABLE_LABELS,
  GRENADE_LABELS,
  OPTICS_CONFIG,
  RARITY_COLORS,
  SHOP_PRICES,
  WEAPONS,
  isOpticAttachment,
  resolveOpticKind,
} from '../game/constants';
import { computeInventoryWeight } from '../game/systems/LootSystem';
import {
  AmmoType,
  AttachmentType,
  ConsumableType,
  GrenadeType,
  HudSnapshot,
} from '../game/types';

interface InventoryModalProps {
  hud: HudSnapshot;
  onSelectSlot: (slot: 0 | 1 | 2) => void;
  onSwapWeaponSlots: () => { ok: boolean; msg: string };
  onDropWeapon: (slot: 0 | 1) => { ok: boolean; msg: string };
  onTransferAttachment: (fromSlot: 0 | 1, att: AttachmentType) => void;
  onDropAttachment: (slot: 0 | 1, att: AttachmentType) => { ok: boolean; msg: string };
  onUseConsumable: (kind: ConsumableType) => void;
  onDropConsumable: (kind: ConsumableType) => { ok: boolean; msg: string };
  onSelectGrenade: (kind: GrenadeType) => void;
  onDropGrenade: (kind: GrenadeType) => { ok: boolean; msg: string };
  onDropAmmo: (ammoType: AmmoType, amount?: number) => { ok: boolean; msg: string };
  onDropCash?: (amount?: number) => { ok: boolean; msg: string };
  onBuyShopItem: (item: 'revive' | 'uav' | 'drop' | 'ammo' | 'nuke') => { ok: boolean; msg: string };
  /** Compra no estoque da loja física em que o jogador está. */
  onBuyStockItem?: (shopId: string, itemId: string) => { ok: boolean; msg: string };
  onClose: () => void;
}

type DragPayload =
  | { kind: 'weapon'; slot: 0 | 1 }
  | { kind: 'attachment'; slot: 0 | 1; att: AttachmentType }
  | { kind: 'consumable'; cons: ConsumableType }
  | { kind: 'grenade'; gren: GrenadeType }
  | { kind: 'ammo'; ammo: AmmoType; amount: number };

export const InventoryModal: React.FC<InventoryModalProps> = ({
  hud,
  onSelectSlot,
  onSwapWeaponSlots,
  onDropWeapon,
  onTransferAttachment,
  onDropAttachment,
  onUseConsumable,
  onDropConsumable,
  onSelectGrenade,
  onDropGrenade,
  onDropAmmo,
  onDropCash,
  onBuyShopItem,
  onBuyStockItem,
  onClose,
}) => {
  const { inventory } = hud;
  const weight = computeInventoryWeight(inventory);
  const bothSlotsFilled = Boolean(inventory.weapons[0] && inventory.weapons[1]);
  const hasAnyPrimaryWeapon = Boolean(inventory.weapons[0] || inventory.weapons[1]);
  const [activeTab, setActiveTab] = useState<'shop' | 'bag'>('shop');
  const [shopNotice, setShopNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [bagNotice, setBagNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [cashDropInput, setCashDropInput] = useState<string>('');
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [hoverTarget, setHoverTarget] = useState<'slot0' | 'slot1' | 'trash' | null>(null);

  const handleBuy = (item: 'revive' | 'uav' | 'drop' | 'ammo' | 'nuke') => {
    const res = onBuyShopItem(item);
    setShopNotice(res);
    if (res.ok && item === 'nuke') {
      onClose();
    }
  };

  const showBagFeedback = (res: { ok: boolean; msg: string }) => {
    if (res.msg) setBagNotice(res);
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
  const canDropItems = hud.phase === 'GROUND';

  const handleDropOnWeaponSlot = (targetSlot: 0 | 1) => {
    setHoverTarget(null);
    if (!dragPayload) return;
    if (dragPayload.kind === 'weapon') {
      if (dragPayload.slot !== targetSlot) {
        showBagFeedback(onSwapWeaponSlots());
      }
    } else if (dragPayload.kind === 'attachment') {
      if (dragPayload.slot !== targetSlot) {
        onTransferAttachment(dragPayload.slot, dragPayload.att);
        showBagFeedback({
          ok: true,
          msg: `${ATTACHMENT_LABELS[dragPayload.att]} movido para Slot ${targetSlot + 1}`,
        });
      }
    }
    setDragPayload(null);
  };

  const handleDropToTrash = () => {
    setHoverTarget(null);
    if (!dragPayload) return;
    if (!canDropItems) {
      showBagFeedback({ ok: false, msg: 'Só é possível jogar itens no chão após pousar.' });
      setDragPayload(null);
      return;
    }
    if (dragPayload.kind === 'weapon') {
      showBagFeedback(onDropWeapon(dragPayload.slot));
    } else if (dragPayload.kind === 'attachment') {
      showBagFeedback(onDropAttachment(dragPayload.slot, dragPayload.att));
    } else if (dragPayload.kind === 'consumable') {
      showBagFeedback(onDropConsumable(dragPayload.cons));
    } else if (dragPayload.kind === 'grenade') {
      showBagFeedback(onDropGrenade(dragPayload.gren));
    } else if (dragPayload.kind === 'ammo') {
      showBagFeedback(onDropAmmo(dragPayload.ammo, dragPayload.amount));
    }
    setDragPayload(null);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/82 p-2 sm:p-4">
      <div className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden border border-white/15 bg-[#0B0F15] shadow-2xl">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-500 via-amber-300 to-transparent" />

        {/* Cabeçalho Limpo: Saldo + Fechar */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#0E131B] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="h-5 w-1 bg-amber-500" />
            <h2 className="font-display text-base font-extrabold tracking-wider text-white uppercase sm:text-lg">
              {activeTab === 'shop' ? 'LOJA TÁTICA' : 'MOCHILA & ARMAS'}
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

        {/* 2 Abas Grandes e Claras */}
        <div className="grid grid-cols-2 border-b border-white/10 bg-[#0D1118]">
          <button
            type="button"
            onClick={() => setActiveTab('shop')}
            className={`border-b-2 py-3 font-display text-xs font-extrabold tracking-widest uppercase transition-colors sm:text-sm ${
              activeTab === 'shop'
                ? 'border-amber-500 bg-amber-500/12 text-amber-400'
                : 'border-transparent text-zinc-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            ESTAÇÃO DE COMPRA
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('bag')}
            className={`border-b-2 py-3 font-display text-xs font-extrabold tracking-widest uppercase transition-colors sm:text-sm ${
              activeTab === 'bag'
                ? 'border-amber-500 bg-amber-500/12 text-amber-400'
                : 'border-transparent text-zinc-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            MOCHILA ({weight}/{inventory.maxWeight}kg)
          </button>
        </div>

        {/* Conteúdo */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4">
          {activeTab === 'shop' ? (
            <div className="flex flex-col gap-3">
              {shopNotice && (
                <div
                  className={`border px-3 py-2 text-center text-xs font-bold ${
                    shopNotice.ok
                      ? 'border-emerald-500/50 bg-emerald-950/70 text-emerald-300'
                      : 'border-red-500/50 bg-red-950/70 text-red-300'
                  }`}
                >
                  {shopNotice.msg}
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
                          setShopNotice(res);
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

              {/* 4 Itens Principais em Grade 2x2 */}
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
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      Recarrega todas as munições
                    </div>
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
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      Mostra inimigos no mapa
                    </div>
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
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      Arma Lendária + Colete Extra
                    </div>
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

              {/* BOMBA NUCLEAR (NUKE) */}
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
          ) : (
            <div className="flex flex-col gap-3">
              {bagNotice && (
                <div
                  className={`border px-3 py-1.5 text-center text-xs font-bold ${
                    bagNotice.ok
                      ? 'border-emerald-500/45 bg-emerald-950/60 text-emerald-300'
                      : 'border-red-500/45 bg-red-950/60 text-red-300'
                  }`}
                >
                  {bagNotice.msg}
                </div>
              )}

              {/* Cabeçalho da seção de armas com botão de troca rápida */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  Arraste armas/miras entre os slots ou use os botões para mover e jogar no chão
                </span>
                {hasAnyPrimaryWeapon && (
                  <button
                    type="button"
                    onClick={() => showBagFeedback(onSwapWeaponSlots())}
                    className="border border-sky-500/45 bg-sky-950/50 px-2.5 py-1 font-display text-[11px] font-bold tracking-wider text-sky-300 uppercase hover:border-sky-400 hover:bg-sky-900/50"
                  >
                    ⇄ Trocar Slot 1 ↔ Slot 2
                  </button>
                )}
              </div>

              {/* Slots de Armas */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {([0, 1, 2] as const).map((slot) => {
                  const wpn = inventory.weapons[slot];
                  const def = wpn ? WEAPONS[wpn.defId] : null;
                  const active = inventory.activeSlot === slot;
                  const isKnifeSlot = slot === 2;
                  const opticSpec =
                    wpn && def && !isKnifeSlot
                      ? OPTICS_CONFIG[resolveOpticKind(wpn.attachments, def.category, def.id)]
                      : null;
                  const slotDropKey = slot === 0 ? 'slot0' : slot === 1 ? 'slot1' : null;
                  const isDropHighlighted = slotDropKey && hoverTarget === slotDropKey;
                  const otherSlotLabel = slot === 0 ? 'Slot 2' : 'Slot 1';

                  return (
                    <div
                      key={slot}
                      role="button"
                      tabIndex={0}
                      draggable={!isKnifeSlot && Boolean(wpn)}
                      onDragStart={() => {
                        if (!isKnifeSlot && wpn) {
                          setDragPayload({ kind: 'weapon', slot: slot as 0 | 1 });
                        }
                      }}
                      onDragEnd={() => {
                        setDragPayload(null);
                        setHoverTarget(null);
                      }}
                      onDragOver={(e) => {
                        if (!isKnifeSlot && dragPayload && (dragPayload.kind === 'weapon' || dragPayload.kind === 'attachment')) {
                          e.preventDefault();
                          if (slotDropKey) setHoverTarget(slotDropKey);
                        }
                      }}
                      onDragLeave={() => {
                        if (slotDropKey && hoverTarget === slotDropKey) setHoverTarget(null);
                      }}
                      onDrop={(e) => {
                        if (!isKnifeSlot) {
                          e.preventDefault();
                          handleDropOnWeaponSlot(slot as 0 | 1);
                        }
                      }}
                      onClick={() => onSelectSlot(slot)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectSlot(slot);
                        }
                      }}
                      className={`flex cursor-pointer flex-col items-start border p-3 text-left transition-colors ${
                        isDropHighlighted
                          ? 'border-sky-400 bg-sky-500/20'
                          : active
                            ? 'border-amber-500 bg-amber-500/12'
                            : 'border-white/10 bg-[#11161F] hover:border-white/25'
                      }`}
                    >
                      <div className="mb-1 flex w-full items-center justify-between text-[10px] font-bold text-zinc-400">
                        <span>{isKnifeSlot ? 'SLOT 3 · FACA' : `SLOT ${slot + 1}`}</span>
                        {opticSpec && (
                          <span className="text-amber-300">{opticSpec.shortLabel}</span>
                        )}
                        {wpn && !isKnifeSlot && (
                          <span style={{ color: RARITY_COLORS[wpn.rarity].hex }}>
                            {RARITY_COLORS[wpn.rarity].label}
                          </span>
                        )}
                      </div>
                      {wpn && def ? (
                        <>
                          <div className="font-display text-sm font-bold text-white">{def.name}</div>
                          <div className="mt-0.5 font-mono-tabular text-[11px] text-zinc-400">
                            {isKnifeSlot
                              ? `Dano ${def.damage} · ∞`
                              : `Dano ${def.damage} · Pente ${wpn.ammoInMag}`}
                          </div>

                          {!isKnifeSlot && wpn.attachments.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {wpn.attachments.map((att) => (
                                <div
                                  key={att}
                                  draggable
                                  onDragStart={(e) => {
                                    e.stopPropagation();
                                    setDragPayload({
                                      kind: 'attachment',
                                      slot: slot as 0 | 1,
                                      att,
                                    });
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  className={`flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-medium ${
                                    isOpticAttachment(att)
                                      ? 'border-amber-500/45 bg-amber-950/60 text-amber-200'
                                      : 'border-white/15 bg-zinc-950 text-zinc-200'
                                  }`}
                                >
                                  <span>{ATTACHMENT_LABELS[att]}</span>
                                  {bothSlotsFilled && (
                                    <button
                                      type="button"
                                      title={`Mover para ${otherSlotLabel}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onTransferAttachment(slot as 0 | 1, att);
                                        showBagFeedback({
                                          ok: true,
                                          msg: `${ATTACHMENT_LABELS[att]} movido para ${otherSlotLabel}`,
                                        });
                                      }}
                                      className="rounded bg-sky-500/20 px-1 font-bold text-sky-300 hover:bg-sky-500/40"
                                    >
                                      ⇄
                                    </button>
                                  )}
                                  {canDropItems && (
                                    <button
                                      type="button"
                                      title="Jogar acessório no chão"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        showBagFeedback(onDropAttachment(slot as 0 | 1, att));
                                      }}
                                      className="rounded bg-red-500/20 px-1 font-bold text-red-300 hover:bg-red-500/45"
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {!isKnifeSlot && (
                            <div className="mt-2.5 flex w-full flex-wrap gap-1.5 border-t border-white/10 pt-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  showBagFeedback(onSwapWeaponSlots());
                                }}
                                className="flex-1 border border-sky-500/40 bg-sky-950/50 px-2 py-1 text-center font-mono-tabular text-[10px] font-bold text-sky-300 hover:bg-sky-900/60"
                              >
                                ⇄ {otherSlotLabel}
                              </button>
                              {canDropItems && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    showBagFeedback(onDropWeapon(slot as 0 | 1));
                                  }}
                                  className="border border-red-500/45 bg-red-950/60 px-2 py-1 font-mono-tabular text-[10px] font-bold text-red-300 hover:bg-red-900/70"
                                >
                                  Jogar Fora
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="py-2 text-xs text-zinc-500">
                          {isDropHighlighted ? 'Soltar aqui para mover' : 'Slot Vazio'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Zona de Descarte por Arraste (visível ao arrastar qualquer item) */}
              {dragPayload && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setHoverTarget('trash');
                  }}
                  onDragLeave={() => {
                    if (hoverTarget === 'trash') setHoverTarget(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropToTrash();
                  }}
                  className={`border-2 border-dashed px-3 py-2.5 text-center font-display text-xs font-extrabold tracking-widest uppercase transition-colors ${
                    hoverTarget === 'trash'
                      ? 'border-red-400 bg-red-600/30 text-white'
                      : 'border-red-500/60 bg-red-950/40 text-red-300'
                  }`}
                >
                  SOLTE AQUI PARA JOGAR FORA NO CHÃO
                </div>
              )}

              {/* Dinheiro: dropar valor escolhido ou tudo no chão */}
              {canDropItems && hud.cash > 0 && onDropCash && (
                <div className="border border-white/10 bg-[#10151E] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="font-display text-xs font-bold tracking-wider text-emerald-400 uppercase">
                      DINHEIRO NO CHÃO
                    </span>
                    <span className="font-mono-tabular text-[11px] font-bold text-emerald-300">
                      $ {hud.cash.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={hud.cash}
                      value={cashDropInput}
                      onChange={(e) => setCashDropInput(e.target.value)}
                      placeholder="Valor"
                      className="w-28 border border-white/15 bg-zinc-950 px-2 py-1.5 font-mono-tabular text-xs text-white outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const wanted = Math.floor(Number(cashDropInput));
                        const amt = Number.isFinite(wanted) && wanted > 0 ? wanted : hud.cash;
                        showBagFeedback(onDropCash(amt));
                      }}
                      className="border border-red-500/45 bg-red-950/60 px-2.5 py-1.5 font-mono-tabular text-[11px] font-bold text-red-300 hover:bg-red-900/70"
                    >
                      DROPAR VALOR
                    </button>
                    <button
                      type="button"
                      onClick={() => showBagFeedback(onDropCash(hud.cash))}
                      className="border border-red-500/45 bg-red-950/60 px-2.5 py-1.5 font-mono-tabular text-[11px] font-bold text-red-300 hover:bg-red-900/70"
                    >
                      DROPAR TUDO
                    </button>
                  </div>
                </div>
              )}

              {/* Cura Rápida + Granadas + Munições com opção de Jogar Fora */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="border border-white/10 bg-[#10151E] p-3">
                  <div className="mb-2 font-display text-xs font-bold tracking-wider text-emerald-400 uppercase">
                    CURA / COLETE (CLIQUE P/ USAR)
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {(Object.keys(inventory.consumables) as ConsumableType[]).map((c) => {
                      const count = inventory.consumables[c];
                      return (
                        <div
                          key={c}
                          draggable={count > 0}
                          onDragStart={() => {
                            if (count > 0) setDragPayload({ kind: 'consumable', cons: c });
                          }}
                          onDragEnd={() => {
                            setDragPayload(null);
                            setHoverTarget(null);
                          }}
                          className={`flex items-center justify-between gap-1 border border-white/10 bg-zinc-950 text-xs ${
                            count <= 0 ? 'opacity-40' : 'hover:border-emerald-500/60'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={count <= 0}
                            onClick={() => {
                              onUseConsumable(c);
                              onClose();
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between px-2 py-2 text-left"
                          >
                            <span className="truncate text-zinc-200">{CONSUMABLE_LABELS[c]}</span>
                            <span className="ml-1 font-mono-tabular font-bold text-emerald-400">
                              x{count}
                            </span>
                          </button>
                          {canDropItems && count > 0 && (
                            <button
                              type="button"
                              title="Jogar 1 no chão"
                              onClick={() => showBagFeedback(onDropConsumable(c))}
                              className="shrink-0 self-stretch border-l border-white/10 bg-red-950/45 px-2 font-mono-tabular text-[10px] font-bold text-red-300 hover:bg-red-900/70"
                            >
                              Jogar
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-2.5">
                  <div className="border border-white/10 bg-[#10151E] p-3">
                    <div className="mb-2 font-display text-xs font-bold tracking-wider text-sky-400 uppercase">
                      GRANADAS
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(Object.keys(inventory.grenades) as GrenadeType[]).map((g) => {
                        const count = inventory.grenades[g];
                        return (
                          <div
                            key={g}
                            draggable={count > 0}
                            onDragStart={() => {
                              if (count > 0) setDragPayload({ kind: 'grenade', gren: g });
                            }}
                            onDragEnd={() => {
                              setDragPayload(null);
                              setHoverTarget(null);
                            }}
                            className={`flex items-center justify-between border text-xs ${
                              inventory.activeGrenade === g
                                ? 'border-sky-400 bg-sky-500/15 text-white'
                                : 'border-white/10 bg-zinc-950 text-zinc-300'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSelectGrenade(g)}
                              className="flex min-w-0 flex-1 items-center justify-between px-2 py-1.5 text-left"
                            >
                              <span className="truncate">{GRENADE_LABELS[g]}</span>
                              <span className="ml-1 font-mono-tabular font-bold text-sky-400">
                                x{count}
                              </span>
                            </button>
                            {canDropItems && count > 0 && (
                              <button
                                type="button"
                                title="Jogar 1 granada no chão"
                                onClick={() => showBagFeedback(onDropGrenade(g))}
                                className="shrink-0 self-stretch border-l border-white/10 bg-red-950/45 px-1.5 font-mono-tabular text-[10px] font-bold text-red-300 hover:bg-red-900/70"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="border border-white/10 bg-[#10151E] p-3">
                    <div className="mb-1.5 font-display text-xs font-bold tracking-wider text-amber-400 uppercase">
                      MUNIÇÕES (CLIQUE PARA JOGAR FORA)
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {(Object.keys(inventory.ammo) as AmmoType[]).map((ammo) => {
                        const qty = inventory.ammo[ammo];
                        const stackAmt =
                          ammo === 'rocket' ? 3 : ammo === '40mm' ? 6 : ammo === '50cal' ? 10 : ammo === '12g' ? 12 : 30;
                        const dropAmt = Math.min(qty, stackAmt);
                        return (
                          <div
                            key={ammo}
                            draggable={qty > 0}
                            onDragStart={() => {
                              if (qty > 0) {
                                setDragPayload({ kind: 'ammo', ammo, amount: dropAmt });
                              }
                            }}
                            onDragEnd={() => {
                              setDragPayload(null);
                              setHoverTarget(null);
                            }}
                            className="flex items-center border border-white/10 bg-zinc-950 font-mono-tabular text-[11px] text-zinc-200"
                          >
                            <span className="px-2 py-1">
                              {AMMO_LABELS[ammo]}: <strong className="text-amber-300">{qty}</strong>
                            </span>
                            {canDropItems && qty > 0 && (
                              <button
                                type="button"
                                title={`Jogar ${dropAmt} no chão`}
                                onClick={() => showBagFeedback(onDropAmmo(ammo, dropAmt))}
                                className="border-l border-white/10 bg-red-950/45 px-1.5 py-1 text-[10px] font-bold text-red-300 hover:bg-red-900/70"
                              >
                                -{dropAmt}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
