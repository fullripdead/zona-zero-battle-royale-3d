import React from 'react';
import { CareerProgression, HudSnapshot } from '../game/types';

interface MatchEndScreenProps {
  hud: HudSnapshot;
  career: CareerProgression;
  onPlayAgain: () => void;
  onReturnLobby: () => void;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const MatchEndScreen: React.FC<MatchEndScreenProps> = ({
  hud,
  career,
  onPlayAgain,
  onReturnLobby,
}) => {
  const isVictory = hud.phase === 'VICTORY';
  const inRoom = Boolean(hud.lanRoomCode);
  const tdm = hud.tdm ?? null;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/82 p-2 sm:p-5">
      <div className="flex max-h-[94dvh] w-full max-w-xl flex-col gap-3.5 overflow-y-auto rounded border border-white/15 bg-[#0E1218] p-4 shadow-2xl sm:gap-5 sm:p-7">
        <div className="border-b border-white/10 pb-3 sm:pb-4">
          <div
            className={`font-display text-xs font-bold tracking-widest ${
              isVictory ? (hud.nukeVictory ? 'text-red-400' : 'text-amber-400') : 'text-red-400'
            }`}
          >
            {isVictory
              ? tdm
                ? 'TEAM DEATHMATCH · EQUIPE AZUL VENCEU'
                : hud.nukeVictory
                  ? 'EXTRAÇÃO CONCLUÍDA · ATAQUE NUCLEAR TÁTICO'
                  : 'ÚLTIMO SOBREVIVENTE'
              : tdm
                ? 'TEAM DEATHMATCH · EQUIPE VERMELHA VENCEU'
                : 'OPERADOR ELIMINADO'}
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold text-white sm:text-4xl">
            {isVictory
              ? tdm
                ? 'VITÓRIA NO TDM'
                : hud.nukeVictory
                  ? 'VITÓRIA NUCLEAR · MAPA DIZIMADO'
                  : 'VITÓRIA DA ZONA ZERO'
              : tdm
                ? `PLACAR ${tdm.allies} × ${tdm.enemies}`
                : `COLOCAÇÃO #${hud.placement} / ${hud.totalPlayers}`}
          </h2>
          {!isVictory && hud.killerName && (
            <p className="mt-1 text-xs text-zinc-400">
              Eliminado por <strong className="text-zinc-200">{hud.killerName}</strong> ({hud.killerWeapon})
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-4 rounded border border-white/10 bg-zinc-950 p-4 font-mono-tabular">
          <div>
            <div className="text-[11px] text-zinc-400">ABATES</div>
            <div className="text-2xl font-bold text-amber-400">{hud.kills}</div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">DANO CAUSADO</div>
            <div className="text-2xl font-bold text-white">{hud.damageDealt}</div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-400">SOBREVIVÊNCIA</div>
            <div className="text-2xl font-bold text-white">{formatTime(hud.survivalTime)}</div>
          </div>
        </div>

        {hud.xpEarned && (
          <div className="space-y-2 rounded border border-white/10 bg-zinc-900/50 p-4 text-xs">
            <div className="flex items-center justify-between font-display font-bold text-white">
              <span>PROGRESSÃO DE XP · NÍVEL {career.level}</span>
              <span className="font-mono-tabular text-amber-400">+{hud.xpEarned.total} XP</span>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono-tabular text-[11px] text-zinc-400">
              <div className="flex justify-between">
                <span>Sobrevivência</span>
                <span className="text-zinc-200">+{hud.xpEarned.survival}</span>
              </div>
              <div className="flex justify-between">
                <span>Abates</span>
                <span className="text-zinc-200">+{hud.xpEarned.kills}</span>
              </div>
              <div className="flex justify-between">
                <span>Dano</span>
                <span className="text-zinc-200">+{hud.xpEarned.damage}</span>
              </div>
              <div className="flex justify-between">
                <span>Bônus Colocação</span>
                <span className="text-zinc-200">+{hud.xpEarned.placementBonus}</span>
              </div>
            </div>
          </div>
        )}

        {inRoom && (
          <p className="rounded border border-sky-400/30 bg-sky-950/40 px-3 py-2 text-[11px] text-sky-200">
            A sala continua aberta. Você fica na lista de espera até os outros jogadores voltarem —
            marque <strong>PRONTO</strong> para o host iniciar a próxima partida.
          </p>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onReturnLobby}
            className="rounded border border-white/15 bg-zinc-900 px-5 py-2.5 text-xs font-semibold text-zinc-200 hover:border-white/40"
          >
            {inRoom ? 'Ficar na sala' : 'Voltar ao Lobby'}
          </button>
          <button
            type="button"
            onClick={onPlayAgain}
            className="rounded bg-amber-500 px-6 py-2.5 font-display text-sm font-bold text-black hover:bg-amber-400"
          >
            {inRoom ? 'PRONTO PARA OUTRA' : 'JOGAR NOVAMENTE'}
          </button>
        </div>
      </div>
    </div>
  );
};
