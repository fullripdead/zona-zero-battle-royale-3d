import React, { useEffect, useRef, useState } from 'react';
import {
  CUSTOM_CAMO_ID,
  CUSTOM_SKIN_ID,
  DEFAULT_CUSTOM_CAMO,
  DEFAULT_CUSTOM_SKIN,
  isTdmMode,
  OPERATOR_SKINS,
  RARITY_COLORS,
  WEAPON_CAMOS,
  WEAPON_IDS,
  WEAPONS,
} from '../game/constants';
import { getRankTitle, xpForLevel } from '../game/systems/ProgressionSystem';
import {
  BotDifficulty,
  CareerProgression,
  GameMode,
  LanChatMessage,
  LanRoomState,
  LanRoomSummary,
  WeaponCategory,
} from '../game/types';
import {
  isCloudSignalingUrl,
  LanDiscoveredPeer,
  LanTransportMode,
} from '../game/net/LanClient';
import { APP_VERSION } from '../version';
import { isTouchDeviceDetected } from '../game/mobileHudConfig';
import { LanLobbyPanel } from './LanLobbyPanel';

interface LobbyScreenProps {
  career: CareerProgression;
  mode: GameMode;
  tdmArenaId: string;
  tdmArenas: Array<{ id: string; name: string; tagline: string }>;
  onChangeTdmArena: (id: string) => void;
  difficulty: BotDifficulty;
  initialTab?: 'deploy' | 'lan' | 'custom' | 'arsenal' | 'controls' | 'tips';
  onChangeMode: (m: GameMode) => void;
  onChangeDifficulty: (d: BotDifficulty) => void;
  onSelectSkin: (skinId: string) => void;
  onSelectCamo: (camoId: string) => void;
  onChangeCustomSkin: (patch: { primary?: string; secondary?: string; accent?: string }) => void;
  onChangeCustomCamo: (patch: { color?: string; metalness?: number; roughness?: number }) => void;
  onChangeName: (name: string) => void;
  onCommitName: () => void;
  onOpenSettings: () => void;
  onOpenMobileApk: () => void;
  onPlay: () => void;
  lan: {
    connected: boolean;
    transport: LanTransportMode;
    playerId: string | null;
    pingMs: number;
    urls: string[];
    peers: LanDiscoveredPeer[];
    recentHosts: string[];
    serverUrl: string;
    isCustomServer: boolean;
    rooms: LanRoomSummary[];
    currentRoom: LanRoomState | null;
    chatMessages: LanChatMessage[];
    errorMsg: string | null;
    scanningLan?: boolean;
    onRefreshRooms: () => void;
    onScanWifiLan?: () => void;
    onConnectServer: (url: string | null) => void;
    onCreateRoom: (opts: {
      roomName: string;
      mode: GameMode;
      difficulty: BotDifficulty;
      fillWithBots: boolean;
      tdm?: boolean;
      tdmTeamSize?: number;
    }) => void;
    onJoinRoom: (code: string, targetHostUrl?: string) => void;
    onLeaveRoom: () => void;
    onToggleReady: () => void;
    onSelectTeam: (teamId: number) => void;
    onSendChat: (text: string) => void;
    onStartMatch: () => void;
  };
}

const CATEGORY_FILTERS: Array<{ id: 'all' | WeaponCategory; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'assault', label: 'Assalto' },
  { id: 'smg', label: 'SMG' },
  { id: 'shotgun', label: 'Escopeta' },
  { id: 'lmg', label: 'LMG' },
  { id: 'sniper', label: 'Sniper' },
  { id: 'launcher', label: 'Explosiva' },
  { id: 'pistol', label: 'Pistola' },
  { id: 'melee', label: 'Faca' },
];

const CATEGORY_LABELS: Record<WeaponCategory, string> = {
  assault: 'Fuzil Assalto',
  smg: 'SMG',
  shotgun: 'Escopeta',
  lmg: 'LMG Pesada',
  sniper: 'Rifle Sniper',
  launcher: 'Lançador Explosivo',
  pistol: 'Pistola',
  melee: 'Corpo a Corpo',
};

const TACTICAL_GEAR_SHOWCASE: Array<{
  title: string;
  tag: string;
  desc: string;
  accent: string;
}> = [
  {
    title: 'Gancho Tático',
    tag: '[T] · Prédios e Árvores',
    desc: 'Dispara garra de 3 pontas até 78m em prédios, telhados, rochas e árvores. Use [Espaço] ou [T] para impulso slingshot.',
    accent: 'text-amber-400',
  },
  {
    title: 'Coquetel Molotov',
    tag: '[X] / [G]',
    desc: 'Estoura no impacto criando zona incendiária de 6.5s contra inimigos e criaturas.',
    accent: 'text-orange-400',
  },
  {
    title: 'Estimulante Tático',
    tag: '[3] Rápido',
    desc: 'Aplica em 1.2s: restaura +35 HP e ativa impulso de velocidade por 4.5s.',
    accent: 'text-emerald-400',
  },
  {
    title: 'Seringa Adrenalina',
    tag: '[3] Avançado',
    desc: 'Aplica em 2.5s: +70 HP, +30 Colete e 6s de velocidade tática ampliada.',
    accent: 'text-sky-400',
  },
  {
    title: 'Kit Reparo Veicular',
    tag: '[6]',
    desc: 'Recupera +220 de integridade em Jipes, Buggies, Blindados 6x6 e Helicópteros.',
    accent: 'text-cyan-400',
  },
  {
    title: 'Laser & Coronha Tática',
    tag: 'Acessórios',
    desc: 'Laser Tático reduz dispersão em hipfire/ADS; Coronha reduz recuo vertical e horizontal.',
    accent: 'text-violet-400',
  },
];

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  career,
  mode,
  tdmArenaId,
  tdmArenas,
  onChangeTdmArena,
  difficulty,
  initialTab = 'deploy',
  onChangeMode,
  onChangeDifficulty,
  onSelectSkin,
  onSelectCamo,
  onChangeCustomSkin,
  onChangeCustomCamo,
  onChangeName,
  onCommitName,
  onOpenSettings,
  onOpenMobileApk,
  onPlay,
  lan,
}) => {
  const [tab, setTab] = useState<'deploy' | 'lan' | 'custom' | 'arsenal' | 'controls' | 'tips'>(initialTab);
  const [weaponFilter, setWeaponFilter] = useState<'all' | WeaponCategory>('all');
  const autoScannedOnLanOpenRef = useRef(false);
  const autoOpenedRoomRef = useRef(false);
  const isOnlineServer = isCloudSignalingUrl(lan.serverUrl);

  // Ao entrar numa sala (inclusive na sala pública automática), abre a aba Multiplayer.
  useEffect(() => {
    if (lan.currentRoom && !autoOpenedRoomRef.current) {
      autoOpenedRoomRef.current = true;
      setTab('lan');
    } else if (!lan.currentRoom) {
      autoOpenedRoomRef.current = false;
    }
  }, [lan.currentRoom]);
  const isPcClient = !isTouchDeviceDetected();

  // Dispara busca automática de salas na rede local ao abrir a aba Multiplayer LAN
  useEffect(() => {
    if (tab === 'lan' && !lan.currentRoom && !autoScannedOnLanOpenRef.current) {
      autoScannedOnLanOpenRef.current = true;
      lan.onScanWifiLan?.();
    } else if (tab !== 'lan') {
      autoScannedOnLanOpenRef.current = false;
    }
  }, [tab, lan]);

  const totalOpenLanRooms =
    lan.rooms.length + lan.peers.reduce((acc, p) => acc + (p.rooms?.length || p.roomsCount || 0), 0);

  const curLevelXp = xpForLevel(career.level);
  const nextLevelXp = xpForLevel(career.level + 1);
  const levelProgress = Math.max(
    0,
    Math.min(1, (career.xp - curLevelXp) / Math.max(1, nextLevelXp - curLevelXp))
  );

  const filteredWeapons = WEAPON_IDS.filter(
    (id) => weaponFilter === 'all' || WEAPONS[id].category === weaponFilter
  );

  const isShowcaseVisibleTab = tab === 'deploy' || tab === 'custom';

  return (
    <div
      style={{
        paddingTop: 'max(0.75rem, var(--safe-top))',
        paddingBottom: 'max(0.65rem, var(--safe-bottom))',
        paddingLeft: 'max(0.85rem, var(--safe-left))',
        paddingRight: 'max(0.85rem, var(--safe-right))',
      }}
      className={`fixed inset-0 z-20 flex h-[100dvh] w-[100dvw] flex-col overflow-y-auto overflow-x-hidden sm:p-5 lg:p-8 ${
        isShowcaseVisibleTab
          ? 'bg-gradient-to-r from-[#090B0E]/96 via-[#090B0E]/76 to-transparent'
          : 'bg-[#090B0E]/92'
      }`}
    >
      {/* Top Command Bar — 3-Zone Modern Warzone Navigation */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-white/12 pb-3 sm:gap-4 sm:pb-3.5">
        {/* Zone 1: Brand + Nav Tabs */}
        <div className="flex min-w-0 flex-wrap items-center gap-4 sm:gap-7">
          <div className="flex items-center gap-2.5">
            <span className="h-6 w-1 bg-amber-500" />
            <div className="flex items-baseline gap-2">
              <span className="font-display text-lg font-extrabold tracking-[0.18em] text-white whitespace-nowrap uppercase sm:text-2xl">
                ZONA ZERO
              </span>
              <span className="font-mono-tabular text-[10px] font-bold tracking-widest text-amber-400 uppercase sm:text-[11px]">
                v{APP_VERSION}
              </span>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold tracking-wider uppercase sm:gap-x-5 sm:text-[13px]">
            {(
              [
                ['deploy', 'Combate'],
                [
                  'lan',
                  `${isOnlineServer ? 'Multiplayer Online' : 'Multiplayer LAN'}${
                    totalOpenLanRooms > 0 ? ` (${totalOpenLanRooms})` : ''
                  }`,
                ],
                ['custom', 'Operador'],
                ['arsenal', `Arsenal (${WEAPON_IDS.length})`],
                ['controls', 'Controles'],
                ['tips', 'Dicas'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`whitespace-nowrap border-b-2 pb-1.5 font-display transition-colors ${
                  tab === key
                    ? 'border-amber-500 text-amber-400'
                    : 'border-transparent text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        {/* Zone 3: Operator Rank + Settings (Clean Warzone Top Bar) */}
        <div className="flex items-center gap-2.5 sm:gap-3.5">
          <div className="hidden text-right text-xs lg:block">
            <div className="font-display font-bold tracking-wide text-zinc-100 uppercase">
              {career.playerName}{' '}
              <span className="font-mono-tabular text-amber-400">LVL {career.level}</span>
            </div>
            <div className="font-mono-tabular text-[10px] tracking-wider text-zinc-400 uppercase">
              {getRankTitle(career.level)} · {career.wins} VITÓRIAS · {career.kills} ABATES
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-1.5 border border-white/20 bg-[#10151E] px-3 py-1.5 font-display text-[11px] font-bold tracking-widest text-zinc-100 uppercase transition-colors hover:border-amber-500 hover:text-amber-300 whitespace-nowrap sm:px-4 sm:py-2 sm:text-xs"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 stroke-current stroke-2" fill="none">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span>Configurações</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`flex flex-1 flex-col justify-center gap-3 py-2.5 sm:gap-4 sm:py-4 ${
          tab === 'deploy'
            ? 'max-w-[540px]'
            : tab === 'custom'
              ? 'max-w-[600px]'
              : 'max-w-5xl'
        }`}
      >
        {tab === 'deploy' && (
          <div className="flex flex-col gap-3 sm:gap-4">
            {/* Hero Title Block — Warzone Briefing */}
            <div>
              <div className="flex items-center gap-2 font-mono-tabular text-[10px] font-bold tracking-[0.22em] text-amber-400 uppercase sm:text-xs">
                <span className="h-[2px] w-4 bg-amber-500" />
                <span>OPERAÇÃO ZONA ZERO · 150 COMBATENTES</span>
              </div>
              <h1 className="mt-1 font-display text-3xl font-extrabold tracking-tight text-white uppercase sm:text-5xl text-balance">
                Domine a Zona.
                <span className="block text-amber-400">Sobreviva ao Gás.</span>
              </h1>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-300 sm:text-sm [@media(max-height:480px)]:hidden">
                Campo aberto de 2.4km com {WEAPON_IDS.length} armas táticas, gancho de rapel, 42
                veículos e combate de alta taxa de quadros.
              </p>
            </div>

            {/* Nick do jogador — vale no HUD, na placa do operador e no multiplayer LAN */}
            <div className="border border-white/12 bg-[#0B0F15]/95 px-2.5 py-2 sm:px-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="deploy-nick"
                  className="shrink-0 font-mono-tabular text-[10px] font-bold tracking-widest text-zinc-400 uppercase"
                >
                  Seu nick
                </label>
                <input
                  id="deploy-nick"
                  type="text"
                  maxLength={18}
                  spellCheck={false}
                  autoComplete="off"
                  value={career.playerName}
                  placeholder="Operador_Zero"
                  onChange={(e) => onChangeName(e.target.value)}
                  onBlur={onCommitName}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onCommitName();
                      (e.currentTarget as HTMLInputElement).blur();
                    }
                  }}
                  className="min-w-0 flex-1 border-b border-white/20 bg-transparent pb-0.5 font-display text-sm font-bold tracking-wide text-white placeholder-zinc-600 focus:border-amber-500 focus:outline-none sm:text-base"
                />
                <span className="shrink-0 font-mono-tabular text-[10px] text-zinc-500">
                  {career.playerName.length}/18
                </span>
              </div>
              <p className="mt-1 text-[10px] leading-tight text-zinc-500 sm:text-[11px]">
                Aparece no seu HUD e para os outros jogadores no multiplayer LAN.
              </p>
            </div>

            {/* Seletores de Modo & Dificuldade — Warzone Tactical Cards */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <div className="relative border border-white/12 bg-[#0B0F15]/95 p-2.5 sm:p-3">
                <div className="absolute inset-x-0 top-0 h-[2px] bg-white/15" />
                <div className="mb-2 font-mono-tabular text-[10px] font-bold tracking-widest text-zinc-400 uppercase">
                  Modo de Operação
                </div>
                <div className="grid grid-cols-3 gap-1 bg-[#070A0F] p-1">
                  <button
                    type="button"
                    onClick={() => onChangeMode('solo')}
                    className={`py-1.5 font-display text-[11px] font-bold tracking-wider uppercase transition-colors sm:text-xs ${
                      mode === 'solo'
                        ? 'bg-amber-500 text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Solo
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMode('duos')}
                    className={`py-1.5 font-display text-[11px] font-bold tracking-wider uppercase transition-colors sm:text-xs ${
                      mode === 'duos'
                        ? 'bg-amber-500 text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Duos
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMode('squad')}
                    className={`py-1.5 font-display text-[11px] font-bold tracking-wider uppercase transition-colors sm:text-xs ${
                      mode === 'squad'
                        ? 'bg-amber-500 text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Squad (4)
                  </button>
                </div>
                {/* TDM: partidas curtas em arena fechada, com respawn */}
                <div className="mt-1 grid grid-cols-3 gap-1 bg-[#070A0F] p-1">
                  {(
                    [
                      ['tdm1', 'TDM 1v1'],
                      ['tdm2', 'TDM 2v2'],
                      ['tdm4', 'TDM 4v4'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onChangeMode(key)}
                      className={`py-1.5 font-display text-[10px] font-bold tracking-wider uppercase transition-colors sm:text-[11px] ${
                        mode === key
                          ? 'bg-sky-400 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {isTdmMode(mode) && (
                  <div className="mt-1.5 space-y-1">
                    <div className="font-mono-tabular text-[9px] tracking-widest text-sky-300/80 uppercase">
                      Mapa do TDM
                    </div>
                    {tdmArenas.map((arena) => (
                      <button
                        key={arena.id}
                        type="button"
                        onClick={() => onChangeTdmArena(arena.id)}
                        className={`flex w-full items-center justify-between border px-2 py-1 text-left transition-colors ${
                          tdmArenaId === arena.id
                            ? 'border-sky-400 bg-sky-500/15'
                            : 'border-white/10 bg-[#070A0F] hover:border-white/25'
                        }`}
                      >
                        <span className="truncate font-display text-[10px] font-bold text-white uppercase">
                          {arena.name}
                        </span>
                        <span
                          className={`ml-1 shrink-0 px-1 font-mono-tabular text-[9px] font-bold ${
                            tdmArenaId === arena.id ? 'text-sky-300' : 'text-zinc-500'
                          }`}
                        >
                          {tdmArenaId === arena.id ? 'SELADO' : ''}
                        </span>
                      </button>
                    ))}
                    <p className="text-[9px] leading-tight text-zinc-500">
                      Arena fechada, sem gás. Primeiro time a chegar no placar vence.
                    </p>
                  </div>
                )}
              </div>

              <div className="relative border border-white/12 bg-[#0B0F15]/95 p-2.5 sm:p-3">
                <div className="absolute inset-x-0 top-0 h-[2px] bg-white/15" />
                <div className="mb-2 font-mono-tabular text-[10px] font-bold tracking-widest text-zinc-400 uppercase">
                  Nível da IA
                </div>
                <div className="grid grid-cols-3 gap-1 bg-[#070A0F] p-1">
                  {(
                    [
                      ['easy', 'Fácil'],
                      ['normal', 'Normal'],
                      ['hard', 'Difícil'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onChangeDifficulty(key)}
                      className={`py-1.5 font-display text-[11px] font-bold tracking-wider uppercase transition-colors sm:text-xs ${
                        difficulty === key
                          ? 'bg-amber-500 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Resumo de Carreira — Telemetria do Operador */}
            <div className="relative border border-white/12 bg-[#0B0F15]/95 p-3 sm:p-4">
              <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-500/80 via-amber-400/30 to-transparent" />
              <div className="mb-2 flex items-center justify-between text-[11px] sm:text-xs">
                <span className="font-display font-bold tracking-widest text-white uppercase">
                  CARREIRA · NÍVEL {career.level}
                </span>
                <span className="font-mono-tabular font-bold text-amber-400">
                  {career.xp} / {nextLevelXp} XP
                </span>
              </div>
              <div className="mb-3 h-1.5 w-full overflow-hidden bg-zinc-800/90">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-amber-300"
                  style={{ width: `${Math.round(levelProgress * 100)}%` }}
                />
              </div>
              <div className="grid grid-cols-4 gap-2 border-t border-white/10 pt-2.5 font-mono-tabular text-[11px] sm:text-xs">
                <div>
                  <div className="text-[9px] tracking-widest text-zinc-500 uppercase">PARTIDAS</div>
                  <div className="text-sm font-bold text-white sm:text-base">{career.matches}</div>
                </div>
                <div>
                  <div className="text-[9px] tracking-widest text-zinc-500 uppercase">VITÓRIAS</div>
                  <div className="text-sm font-bold text-amber-400 sm:text-base">{career.wins}</div>
                </div>
                <div>
                  <div className="text-[9px] tracking-widest text-zinc-500 uppercase">ABATES</div>
                  <div className="text-sm font-bold text-white sm:text-base">{career.kills}</div>
                </div>
                <div>
                  <div className="text-[9px] tracking-widest text-zinc-500 uppercase">DANO</div>
                  <div className="text-sm font-bold text-white sm:text-base">{career.damageDealt}</div>
                </div>
              </div>
            </div>

            {/* CTA Principal Warzone + APK Android (visível APENAS no PC) */}
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={onPlay}
                className="flex items-center gap-3 bg-amber-500 px-7 py-3 font-display text-sm font-extrabold tracking-[0.16em] text-black uppercase shadow-[0_0_24px_rgba(245,158,11,0.28)] transition-colors hover:bg-amber-400 sm:px-9 sm:py-3.5 sm:text-base"
              >
                <span>ENTRAR EM COMBATE</span>
                <span className="font-mono-tabular text-xs font-black">▸</span>
              </button>

              {isPcClient && (
                <button
                  type="button"
                  onClick={onOpenMobileApk}
                  className="flex items-center gap-2 border border-emerald-500/50 bg-[#0D1A15]/90 px-4 py-3 font-display text-xs font-bold tracking-widest text-emerald-300 uppercase transition-colors hover:border-emerald-400 hover:bg-emerald-900/50 sm:py-3.5"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 stroke-current stroke-2" fill="none">
                    <rect x="6" y="2" width="12" height="20" rx="2" />
                    <line x1="12" y1="18" x2="12.01" y2="18" strokeLinecap="round" strokeWidth="2.5" />
                  </svg>
                  <span>BAIXAR APK ANDROID</span>
                </button>
              )}
            </div>
          </div>
        )}

        {tab === 'lan' && (
          <div className="max-h-[72dvh] overflow-y-auto pr-1">
            <LanLobbyPanel
              connected={lan.connected}
              transport={lan.transport}
              localPlayerId={lan.playerId}
              pingMs={lan.pingMs}
              lanUrls={lan.urls}
              lanPeers={lan.peers}
              recentHosts={lan.recentHosts}
              serverUrl={lan.serverUrl}
              isCustomServer={lan.isCustomServer}
              rooms={lan.rooms}
              currentRoom={lan.currentRoom}
              chatMessages={lan.chatMessages}
              errorMsg={lan.errorMsg}
              scanningLan={lan.scanningLan}
              onRefreshRooms={lan.onRefreshRooms}
              onScanWifiLan={lan.onScanWifiLan}
              onConnectServer={lan.onConnectServer}
              onCreateRoom={lan.onCreateRoom}
              onJoinRoom={lan.onJoinRoom}
              onLeaveRoom={lan.onLeaveRoom}
              onToggleReady={lan.onToggleReady}
              onSelectTeam={lan.onSelectTeam}
              onSendChat={lan.onSendChat}
              onStartMatch={lan.onStartMatch}
            />
          </div>
        )}

        {tab === 'custom' && (
          <div className="flex max-h-[72dvh] flex-col gap-3.5 overflow-y-auto rounded border border-white/10 bg-[#0D1117]/95 p-3.5 sm:gap-5 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-2.5">
              <div>
                <h2 className="font-display text-base font-bold text-white sm:text-lg">
                  PERSONALIZAÇÃO DO OPERADOR
                </h2>
                <p className="text-[11px] text-zinc-400 sm:text-xs">
                  Visual atualizado em tempo real no operador 3D (Nível atual: {career.level})
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-zinc-400" htmlFor="op-name">
                  Codinome:
                </label>
                <input
                  id="op-name"
                  type="text"
                  maxLength={18}
                  spellCheck={false}
                  autoComplete="off"
                  value={career.playerName}
                  placeholder="Operador_Zero"
                  onChange={(e) => onChangeName(e.target.value)}
                  onBlur={onCommitName}
                  className="rounded border border-white/15 bg-zinc-950 px-2.5 py-1 text-xs text-white focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-semibold text-amber-400">UNIFORMES DE OPERADOR</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {OPERATOR_SKINS.map((sk) => {
                  const unlocked = career.level >= sk.unlockLevel;
                  const active = career.selectedSkinId === sk.id;
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      disabled={!unlocked}
                      onClick={() => onSelectSkin(sk.id)}
                      className={`flex items-center gap-2.5 rounded border p-2 text-left transition-colors ${
                        active
                          ? 'border-amber-500 bg-amber-500/15'
                          : 'border-white/10 bg-zinc-950 hover:border-white/25'
                      } disabled:opacity-40`}
                    >
                      <span
                        className="h-6 w-6 shrink-0 rounded border border-white/20"
                        style={{ backgroundColor: sk.hexPreview }}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-white">{sk.name}</div>
                        <div className="text-[10px] text-zinc-400">
                          {unlocked ? (active ? 'Equipado' : 'Disponível') : `Nível ${sk.unlockLevel}`}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {career.selectedSkinId === CUSTOM_SKIN_ID && (
              <div className="rounded border border-purple-400/30 bg-purple-500/5 p-2.5">
                <div className="mb-2 text-[11px] font-semibold text-purple-300">
                  CORES DO UNIFORME PERSONALIZADO
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="flex flex-col gap-1 text-[10px] text-zinc-400">
                    Tecido
                    <input
                      type="color"
                      value={career.customSkinPrimary || DEFAULT_CUSTOM_SKIN.primary}
                      onChange={(e) => onChangeCustomSkin({ primary: e.target.value })}
                      className="h-8 w-full cursor-pointer rounded border border-white/15 bg-zinc-950"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] text-zinc-400">
                    Colete
                    <input
                      type="color"
                      value={career.customSkinSecondary || DEFAULT_CUSTOM_SKIN.secondary}
                      onChange={(e) => onChangeCustomSkin({ secondary: e.target.value })}
                      className="h-8 w-full cursor-pointer rounded border border-white/15 bg-zinc-950"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] text-zinc-400">
                    Visor / Detalhe
                    <input
                      type="color"
                      value={career.customSkinAccent || DEFAULT_CUSTOM_SKIN.accent}
                      onChange={(e) => onChangeCustomSkin({ accent: e.target.value })}
                      className="h-8 w-full cursor-pointer rounded border border-white/15 bg-zinc-950"
                    />
                  </label>
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 text-xs font-semibold text-sky-400">CAMUFLAGENS DE ARMA</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {WEAPON_CAMOS.map((cm) => {
                  const unlocked = career.level >= cm.unlockLevel;
                  const active = career.selectedCamoId === cm.id;
                  return (
                    <button
                      key={cm.id}
                      type="button"
                      disabled={!unlocked}
                      onClick={() => onSelectCamo(cm.id)}
                      className={`flex items-center gap-2.5 rounded border p-2 text-left transition-colors ${
                        active
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/10 bg-zinc-950 hover:border-white/25'
                      } disabled:opacity-40`}
                    >
                      <span
                        className="h-6 w-6 shrink-0 rounded border border-white/20"
                        style={{ backgroundColor: cm.hexPreview }}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-white">{cm.name}</div>
                        <div className="text-[10px] text-zinc-400">
                          {unlocked ? (active ? 'Equipado' : 'Disponível') : `Nível ${cm.unlockLevel}`}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {career.selectedCamoId === CUSTOM_CAMO_ID && (
              <div className="rounded border border-sky-400/30 bg-sky-500/5 p-2.5">
                <div className="mb-2 text-[11px] font-semibold text-sky-300">
                  CAMUFLAGEM PERSONALIZADA
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <label className="flex items-center gap-2 text-[10px] text-zinc-400">
                    Cor
                    <input
                      type="color"
                      value={career.customCamoColor || DEFAULT_CUSTOM_CAMO.color}
                      onChange={(e) => onChangeCustomCamo({ color: e.target.value })}
                      className="h-8 w-14 cursor-pointer rounded border border-white/15 bg-zinc-950"
                    />
                  </label>
                  <label className="flex flex-1 items-center gap-2 text-[10px] text-zinc-400">
                    Metálico
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={career.customCamoMetalness ?? DEFAULT_CUSTOM_CAMO.metalness}
                      onChange={(e) => onChangeCustomCamo({ metalness: Number(e.target.value) })}
                      className="flex-1 accent-sky-400"
                    />
                    <span className="w-8 text-right text-zinc-300">
                      {Math.round((career.customCamoMetalness ?? DEFAULT_CUSTOM_CAMO.metalness) * 100)}%
                    </span>
                  </label>
                  <label className="flex flex-1 items-center gap-2 text-[10px] text-zinc-400">
                    Fosco
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={career.customCamoRoughness ?? DEFAULT_CUSTOM_CAMO.roughness}
                      onChange={(e) => onChangeCustomCamo({ roughness: Number(e.target.value) })}
                      className="flex-1 accent-sky-400"
                    />
                    <span className="w-8 text-right text-zinc-300">
                      {Math.round((career.customCamoRoughness ?? DEFAULT_CUSTOM_CAMO.roughness) * 100)}%
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'arsenal' && (
          <div className="flex max-h-[72dvh] flex-col gap-4 overflow-y-auto rounded border border-white/10 bg-[#0D1117]/95 p-3.5 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 pb-2.5">
              <div>
                <h2 className="font-display text-base font-bold text-white sm:text-lg">
                  ARSENAL TÁTICO ({WEAPON_IDS.length} ARMAS)
                </h2>
                <p className="text-[11px] text-zinc-400 sm:text-xs">
                  Recuo individual estilo PUBG, 6 óticas acopláveis e acessórios de precisão
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORY_FILTERS.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setWeaponFilter(cat.id)}
                    className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors sm:px-2.5 sm:text-xs ${
                      weaponFilter === cat.id
                        ? 'border-amber-500 bg-amber-500 text-black'
                        : 'border-white/10 bg-zinc-950 text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {filteredWeapons.map((id) => {
                const w = WEAPONS[id];
                const rarity = RARITY_COLORS[w.defaultRarity];
                return (
                  <div
                    key={id}
                    className="rounded border border-white/10 bg-zinc-950/90 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-display font-bold text-white">{w.name}</span>
                      <span
                        className="shrink-0 font-mono-tabular text-[10px] font-bold uppercase"
                        style={{ color: rarity.hex }}
                      >
                        {CATEGORY_LABELS[w.category]}
                      </span>
                    </div>
                    <div className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
                      Dano {w.damage}
                      {w.pellets ? `×${w.pellets}` : ''} · {w.rpm} RPM · Pente {w.magSize} · {w.range}m
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Equipamentos, Granadas e Acessórios Novos */}
            <div className="border-t border-white/10 pt-3">
              <h3 className="mb-2 font-display text-xs font-bold tracking-wide text-amber-400 sm:text-sm">
                EQUIPAMENTOS TÁTICOS & ITENS DE CAMPO
              </h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {TACTICAL_GEAR_SHOWCASE.map((item) => (
                  <div
                    key={item.title}
                    className="rounded border border-white/10 bg-zinc-950/90 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display font-bold text-white">{item.title}</span>
                      <span className={`font-mono-tabular text-[10px] font-bold ${item.accent}`}>
                        {item.tag}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{item.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'controls' && (
          <div className="max-h-[72dvh] overflow-y-auto rounded border border-white/10 bg-[#0D1117]/95 p-3.5 text-xs sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 pb-2.5">
              <div>
                <h2 className="font-display text-base font-bold text-white sm:text-lg">
                  CONTROLES (PC & MOBILE TOUCH)
                </h2>
                <p className="text-[11px] text-zinc-400 sm:text-xs">
                  Suporte completo a Teclado/Mouse e Tela Touch com Analógico 360° e HUD Personalizada (2, 3 e 4 dedos Claw)
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded bg-amber-500 px-3.5 py-1.5 font-display text-xs font-bold tracking-wider text-black uppercase transition-colors hover:bg-amber-400"
                >
                  CONFIGURAR HUD &amp; CONTROLES
                </button>
                {isPcClient && (
                  <button
                    type="button"
                    onClick={onOpenMobileApk}
                    className="rounded border border-emerald-500/50 bg-emerald-500/15 px-3.5 py-1.5 font-display text-xs font-bold tracking-wider text-emerald-300 uppercase transition-colors hover:bg-emerald-500/25"
                  >
                    BAIXAR APK ANDROID
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {[
                ['WASD / Analógico 360°', 'Mover / Controlar queda livre / Dirigir'],
                ['Shift / Arrastar Analógico ↑', 'Omni-Sprint / Travar corrida automática'],
                ['C / Botão DESLIZAR', 'Agachar · Correndo: Slide 360° fluido'],
                ['Ctrl Esq. / DEITAR', 'Dolphin Dive 360° (Mergulho Tático) / Deitar'],
                ['Q / E (ou ← / → / Botões LEAN)', 'Inclinar atrás de cobertura · mira e personagem inclinam juntos'],
                ['Espaço / Botão PULAR', 'Pular / Vault / Soltar Gancho / Paraquedas'],
                ['T / Botão GANCHO', 'Disparar Gancho Tático (até 56m)'],
                ['Mouse Esq. / 2 Botões FOGO', 'Atirar (Botão Direito mira + atira juntos no touch)'],
                ['Mouse Dir. / Botão MIRA', 'Mirar com ótica ou ferro (ADS)'],
                ['R / Botão RECARGA', 'Recarregar arma ativa'],
                ['F / Botão INTERAGIR', 'Pegar loot / Abrir baú / Reanimar parceiro'],
                ['V (toque único)', 'Finalização furtiva pelas costas do alvo'],
                ['1 / 2 / Barra de Armas', 'Alternar entre Arma 1 e Arma 2'],
                ['G / X / Barra Tática', 'Lançar granada / Trocar tipo de granada'],
                ['3 / 4 / 5 / Barra Cura', 'Estimulante / Placa de Colete / Kit Médico'],
                ['F / B / Pedais Touch', 'Entrar/Sair do Veículo / Trocar para Passageiro (Atirador)'],
                ['Scroll do Mouse', 'Selecionar item/baú no menu flutuante de saque (F para pegar)'],
                ['Botão Meio Mouse / ALERTA', 'Marcar posição ou inimigo para a dupla'],
              ].map(([k, desc]) => (
                <div key={k} className="flex justify-between gap-3 border-b border-white/5 py-1">
                  <span className="shrink-0 font-mono-tabular font-bold text-amber-400">{k}</span>
                  <span className="text-right text-zinc-300">{desc}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'tips' && (
          <div className="max-h-[72dvh] overflow-y-auto rounded border border-white/10 bg-[#0D1117]/95 p-3.5 text-xs sm:p-5">
            <div className="mb-3 border-b border-white/10 pb-2.5">
              <h2 className="font-display text-base font-bold text-white sm:text-lg">DICAS E GUIA DO JOGO</h2>
              <p className="text-[11px] text-zinc-400 sm:text-xs">Tudo o que você precisa saber para sobreviver e vencer.</p>
            </div>
            <div className="space-y-4">
              <section>
                <h3 className="font-display text-sm font-bold text-amber-400">OBJETIVO</h3>
                <p className="text-zinc-300">Sobreviva ao gás, elimine rivais, saqueie baús e veículos, e seja o último operador em pé. O mapa tem 2.4 km x 2.4 km.</p>
              </section>
              <section>
                <h3 className="font-display text-sm font-bold text-amber-400">BOSS (MONSTROS GIGANTES)</h3>
                <p className="text-zinc-300">Bosses são monstros grandes que vagam em regiões fixas: Pé Grande (montanha), Touro Colossal (campo aberto sul) e Golem da Refinaria (refinaria leste). Eles arremessam pedras e atacam de perto. Ao morrer, deixam loot épico (essências de habilidade, dinheiro, itens).</p>
                <p className="text-zinc-300">Eles não sobem em telhados/casas. Se você entrar em uma casa ou subir em telhado, o boss ignora você e busca outro alvo ou patrulha.</p>
              </section>
              <section>
                <h3 className="font-display text-sm font-bold text-amber-400">HABILIDADES DE BOSS (TECLA V)</h3>
                <p className="text-zinc-300">Você obtém habilidades saqueando baús (essências). Use [V] para ativar. Cada uma tem recarga:</p>
                <ul className="list-disc pl-5 text-zinc-300">
                  <li>Velocidade do Guardião: 2x de velocidade por 15s (recarga 30s).</li>
                  <li>Super Pulo do Guardião: 3.5x de pulo por 15s (recarga 20s).</li>
                  <li>Mira Forte do Pé Grande: mira assistida por 15s (recarga 30s).</li>
                  <li>Dash do Pé Grande: avança 20m (recarga 10s).</li>
                  <li>Pisada Sísmica do Touro Colossal: onda de choque que arremessa inimigos ~20m para cima; quem morre na queda conta como sua kill (recarga 25s).</li>
                  <li>Pele de Aço do Touro Colossal: reduz dano por 15s (recarga 25s).</li>
                  <li>Descarga do Golem: dano em área (recarga 25s).</li>
                  <li>Jato de Vapor do Golem: impulso (recarga 25s).</li>
                </ul>
              </section>
              <section>
                <h3 className="font-display text-sm font-bold text-amber-400">GANCHO TÁTICO</h3>
                <p className="text-zinc-300">Item coletável encontrado em baús (25% de chance) e airdrops (60%). Tem 3 usos a cada 30s. Dispara até 78m em prédios, telhados, rochas e árvores. Use [T] para disparar e [Espaço] para impulso slingshot. Se você morrer, o gancho cai no loot.</p>
              </section>
              <section>
                <h3 className="font-display text-sm font-bold text-amber-400">COMO JOGAR</h3>
                <ul className="list-disc pl-5 text-zinc-300">
                  <li>Saqueie baús, airdrops e deathboxes para armas, munição, cura e coletes.</li>
                  <li>Use veículos e helicópteros para atravessar o mapa rápido.</li>
                  <li>O gás fecha o mapa; fique dentro da zona segura.</li>
                  <li>Reanime aliados nocauteados antes do sangramento acabar.</li>
                  <li>Finalização furtiva pelas costas: [B].</li>
                  <li>Granadas: até 5 no total.</li>
                  <li>Lançadores explodem veículos: quad (2 tiros), buggy (3), jipe (4), helicóptero (5), tanque/blindado (6).</li>
                </ul>
              </section>
              <section>
                <h3 className="font-display text-sm font-bold text-amber-400">DICAS RÁPIDAS</h3>
                <ul className="list-disc pl-5 text-zinc-300">
                  <li>Entre em casas para se proteger de boss e de tiros de pedra.</li>
                  <li>Use o gancho para alcançar telhados e fugir.</li>
                  <li>Mantenha coletes e cura sempre na mochila.</li>
                  <li>Evite ficar no gás; ele drena vida rápido.</li>
                  <li>Em multiplayer LAN, comunicação e cobertura são essenciais.</li>
                </ul>
              </section>
            </div>
          </div>
        )}
      </main>

      {/* Footer Discreto */}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-zinc-500 sm:pt-3 sm:text-xs [@media(max-height:430px)]:hidden">
        <span>
          Modos Solo / Duos / Squad / TDM 1v1-4v4 & Multiplayer LAN em Rede Local · Versão{' '}
          {APP_VERSION}
        </span>
        <span>Mapa 2.4km × 2.4km · {WEAPON_IDS.length} Armas · 42 Veículos & Helicópteros</span>
      </footer>
    </div>
  );
};
