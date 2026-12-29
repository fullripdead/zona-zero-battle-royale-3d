import React, { useEffect, useMemo, useState } from 'react';
import {
  extractRoomCode,
  isCloudSignalingUrl,
  LanDiscoveredPeer,
  LanTransportMode,
  PUBLIC_ONLINE_SERVER_URL,
} from '../game/net/LanClient';
import {
  BotDifficulty,
  GameMode,
  LanChatMessage,
  LanRoomState,
  LanRoomSummary,
} from '../game/types';

interface LanLobbyPanelProps {
  connected: boolean;
  transport: LanTransportMode;
  localPlayerId: string | null;
  pingMs: number;
  lanUrls: string[];
  lanPeers: LanDiscoveredPeer[];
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
    friendlyFire?: boolean;
    tdm?: boolean;
    tdmTeamSize?: number;
  }) => void;
  onJoinRoom: (code: string, targetHostUrl?: string) => void;
  onLeaveRoom: () => void;
  onToggleReady: () => void;
  onSelectTeam: (teamId: number) => void;
  onSendChat: (text: string) => void;
  onStartMatch: () => void;
}

function formatLanAddress(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return rawUrl.replace(/^https?:\/\//i, '');
  }
}

function getPingColorClass(ms: number): string {
  if (ms <= 45) return 'text-emerald-400';
  if (ms <= 95) return 'text-amber-400';
  return 'text-red-400';
}

function getTransportLabel(transport: LanTransportMode): string {
  switch (transport) {
    case 'local_host':
      return 'HOST LOCAL (ESTA MÁQUINA)';
    case 'p2p_lan':
      return 'P2P LAN DIRETO (UDP)';
    case 'ws':
      return 'WEBSOCKET LAN';
    default:
      return 'HTTP LAN';
  }
}

export const LanLobbyPanel: React.FC<LanLobbyPanelProps> = ({
  connected,
  transport,
  localPlayerId,
  pingMs,
  lanUrls,
  lanPeers,
  recentHosts,
  serverUrl,
  isCustomServer,
  rooms,
  currentRoom,
  chatMessages,
  errorMsg,
  scanningLan = false,
  onRefreshRooms,
  onScanWifiLan,
  onConnectServer,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onToggleReady,
  onSelectTeam,
  onSendChat,
  onStartMatch,
}) => {
  const [roomName, setRoomName] = useState('Operação Zona Zero');
  const [mode, setMode] = useState<GameMode>('duos');
  const [tdm, setTdm] = useState(false);
  const [tdmTeamSize, setTdmTeamSize] = useState<1 | 2 | 4>(4);
  const [difficulty, setDifficulty] = useState<BotDifficulty>('normal');
  const [fillWithBots, setFillWithBots] = useState(true);
  const [friendlyFire, setFriendlyFire] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [customHostInput, setCustomHostInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const primaryLanIp = useMemo(() => {
    if (isCustomServer) return formatLanAddress(serverUrl);
    if (lanUrls.length > 0) return formatLanAddress(lanUrls[0]);
    return formatLanAddress(serverUrl);
  }, [isCustomServer, lanUrls, serverUrl]);

  const primaryLanOrigin = useMemo(() => {
    if (isCustomServer) return serverUrl.replace(/\/+$/, '');
    if (lanUrls.length > 0) return lanUrls[0].replace(/\/+$/, '');
    return serverUrl.replace(/\/+$/, '');
  }, [isCustomServer, lanUrls, serverUrl]);

  // Servidor publico (ex.: hospedado no Render): acesso pela internet, sem rede local.
  const isOnlineServer = useMemo(() => isCloudSignalingUrl(serverUrl), [serverUrl]);

  // Une as salas do Host atual + todas as salas descobertas automaticamente via UDP/Multicast/Scan /24
  const allDiscoveredRooms = useMemo(() => {
    const map = new Map<string, LanRoomSummary & { peerPingMs?: number; hostLabel?: string }>();
    for (const r of rooms) {
      map.set(`${serverUrl}_${r.code}`, {
        ...r,
        hostUrl: serverUrl,
        hostAddress: primaryLanIp,
        peerPingMs: pingMs,
        hostLabel: isCustomServer ? primaryLanIp : 'Este Servidor',
      });
    }
    for (const peer of lanPeers) {
      const peerAddr = `${peer.address}:${peer.port}`;
      if (Array.isArray(peer.rooms)) {
        for (const pr of peer.rooms) {
          const key = `${peer.url}_${pr.code}`;
          if (!map.has(key)) {
            map.set(key, {
              ...pr,
              hostUrl: peer.url,
              hostAddress: peerAddr,
              peerPingMs: peer.pingMs,
              hostLabel: peer.hostname ? `${peer.hostname} (${peer.address})` : peerAddr,
            });
          }
        }
      }
    }
    return Array.from(map.values());
  }, [rooms, lanPeers, serverUrl, primaryLanIp, pingMs, isCustomServer]);

  const joinableRooms = useMemo(
    () => allDiscoveredRooms.filter((r) => r.status === 'LOBBY' && r.playerCount < r.maxPlayers),
    [allDiscoveredRooms]
  );

  const copyText = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Atualiza lista de salas e hosts na LAN automaticamente
  useEffect(() => {
    onRefreshRooms();
    if (currentRoom) return;
    const timer = window.setInterval(() => {
      onRefreshRooms();
    }, 2500);
    return () => clearInterval(timer);
  }, [currentRoom, onRefreshRooms]);

  const localMember = currentRoom?.players.find((p) => p.id === localPlayerId);
  const isHost = Boolean(currentRoom && localPlayerId && currentRoom.hostId === localPlayerId);
  const allGuestsReady = Boolean(
    currentRoom && currentRoom.players.every((p) => p.isHost || p.ready)
  );
  const cleanedJoinCode = extractRoomCode(joinCode);

  const handleJoinByCodeOrInput = (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) return;
    if (trimmed.includes('#')) {
      onJoinRoom(trimmed);
      return;
    }
    const code = extractRoomCode(trimmed);
    if (code.length !== 4) return;
    const matchInLan = allDiscoveredRooms.find((r) => r.code === code);
    if (matchInLan && matchInLan.hostUrl) {
      onJoinRoom(code, matchInLan.hostUrl);
    } else {
      onJoinRoom(code);
    }
  };

  if (currentRoom) {
    const directPairingCode = `${primaryLanIp}#${currentRoom.code}`;
    const inviteBase = isOnlineServer
      ? PUBLIC_ONLINE_SERVER_URL
      : typeof window !== 'undefined' && window.location.protocol === 'https:'
        ? window.location.origin
        : primaryLanOrigin;
    const directInviteUrl = `${inviteBase.replace(/\/+$/, '')}/?sala=${currentRoom.code}`;

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-500/40 bg-[#0D1117]/95 p-3.5 sm:p-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-amber-500 px-2 py-0.5 font-mono-tabular text-xs font-black tracking-widest text-black">
                CÓDIGO {currentRoom.code}
              </span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-emerald-400">
                {currentRoom.tdm
                  ? `TDM ${currentRoom.teamSize}v${currentRoom.teamSize}`
                  : currentRoom.mode === 'squad'
                    ? 'SQUAD'
                    : currentRoom.mode === 'duos'
                      ? 'DUOS'
                      : 'SOLO'}{' '}
                ·{' '}
                {currentRoom.difficulty === 'easy'
                  ? 'FÁCIL'
                  : currentRoom.difficulty === 'hard'
                    ? 'DIFÍCIL'
                    : 'NORMAL'}
              </span>
              <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono-tabular text-[11px] font-bold text-sky-300">
                {getTransportLabel(transport)} ·{' '}
                <strong className={getPingColorClass(transport === 'local_host' ? 0 : pingMs)}>
                  {transport === 'local_host' ? 0 : pingMs} ms
                </strong>
              </span>
            </div>
            <h2 className="mt-1 font-display text-xl font-bold text-white sm:text-2xl">
              {currentRoom.name}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {currentRoom.fillWithBots
                ? 'Partida preenchida com Bots táticos + jogadores conectados na LAN'
                : 'Apenas jogadores humanos na sala (sem bots)'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => copyText(directInviteUrl, 'link')}
              className="rounded bg-emerald-500 px-3 py-1.5 font-mono-tabular text-xs font-bold text-black hover:bg-emerald-400"
            >
              {copiedKey === 'link' ? 'Link Copiado!' : 'Copiar Link de Convite'}
            </button>
            <button
              type="button"
              onClick={() => copyText(currentRoom.code, 'code')}
              className="rounded border border-white/15 bg-zinc-900 px-3 py-1.5 font-mono-tabular text-xs font-semibold text-zinc-200 hover:border-amber-500"
            >
              {copiedKey === 'code' ? 'Copiado!' : `Código ${currentRoom.code}`}
            </button>
            <button
              type="button"
              onClick={() => copyText(directPairingCode, 'pair')}
              className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono-tabular text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
            >
              {copiedKey === 'pair' ? 'Copiado!' : `IP#Código`}
            </button>
            <button
              type="button"
              onClick={onLeaveRoom}
              className="rounded border border-red-500/40 bg-red-950/50 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-900/60"
            >
              Sair
            </button>
          </div>
        </div>

        {/* Instrução direta e simples de como amigos entram */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/10 bg-[#0D1117]/95 px-3.5 py-2 text-xs">
          <div className="text-zinc-300">
            {isOnlineServer ? (
              <>
                Amigos de qualquer lugar entram pelo{' '}
                <strong className="text-emerald-400">Link de Convite</strong> ou digitando o código{' '}
                <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono-tabular font-bold text-amber-300">
                  {currentRoom.code}
                </span>{' '}
                no mesmo site.
              </>
            ) : (
              <>
                Amigos no mesmo Wi-Fi veem esta sala automaticamente em{' '}
                <strong className="text-emerald-400">Salas Disponíveis</strong>, ou podem digitar apenas{' '}
                <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono-tabular font-bold text-amber-300">
                  {currentRoom.code}
                </span>{' '}
                (ou <span className="font-mono-tabular text-zinc-200">{directPairingCode}</span>).
              </>
            )}
          </div>
          {lanUrls.length > 1 && (
            <div className="font-mono-tabular text-[11px] text-zinc-500">
              IPs locais: {lanUrls.map(formatLanAddress).join(' · ')}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="rounded border border-red-500/40 bg-red-950/60 px-3 py-2 text-xs text-red-300">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* Lista de Operadores na Sala */}
          <div className="lg:col-span-2 flex flex-col gap-2 rounded border border-white/10 bg-[#0D1117]/95 p-3.5">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="font-display text-sm font-bold tracking-wider text-zinc-200 uppercase">
                Operadores na Sala ({currentRoom.playerCount}/{currentRoom.maxPlayers})
              </span>
              <span className={`font-mono-tabular text-xs font-bold ${getPingColorClass(transport === 'local_host' ? 0 : pingMs)}`}>
                {transport === 'local_host' ? 'Host Local · 0 ms' : `Ping LAN: ${pingMs} ms`}
              </span>
            </div>

            <div className="grid max-h-[240px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {currentRoom.players.map((p) => (
                <div
                  key={p.id}
                  className={`flex items-center justify-between rounded border px-3 py-2 text-xs ${
                    p.id === localPlayerId
                      ? 'border-amber-500/60 bg-amber-500/10'
                      : 'border-white/10 bg-zinc-950/80'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-white">
                      <span>{p.name}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${
                          p.platform === 'mobile'
                            ? 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
                            : 'border border-sky-400/40 bg-sky-500/15 text-sky-300'
                        }`}
                      >
                        {p.platform === 'mobile' ? 'MOBILE' : 'PC'}
                      </span>
                      {p.isHost && (
                        <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold text-black">
                          HOST
                        </span>
                      )}
                      {currentRoom.mode !== 'solo' && (
                        <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1 py-0.5 font-mono-tabular text-[10px] font-bold text-sky-300">
                          EQUIPE {p.teamId + 1}
                        </span>
                      )}
                    </div>
                    <div className={`font-mono-tabular text-[11px] ${getPingColorClass(p.pingMs)}`}>
                      {p.pingMs} ms
                    </div>
                  </div>

                  <span
                    className={`font-mono-tabular text-[11px] font-bold ${
                      p.ready ? 'text-emerald-400' : 'text-zinc-500'
                    }`}
                  >
                    {p.ready ? 'PRONTO' : 'AGUARDANDO'}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
              {!isHost ? (
                <button
                  type="button"
                  onClick={onToggleReady}
                  className={`rounded px-6 py-2.5 font-display text-sm font-bold tracking-wider transition-colors ${
                    localMember?.ready
                      ? 'border border-emerald-500/50 bg-emerald-600/25 text-emerald-300'
                      : 'bg-amber-500 text-black hover:bg-amber-400'
                  }`}
                >
                  {localMember?.ready ? 'PRONTO PARA O SALTO' : 'MARCAR PRONTO'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onStartMatch}
                  className="rounded bg-amber-500 px-8 py-2.5 font-display text-sm font-bold tracking-wider text-black hover:bg-amber-400"
                >
                  {isOnlineServer ? 'INICIAR PARTIDA ONLINE' : 'INICIAR PARTIDA LAN'}
                </button>
              )}
              <span className="text-xs text-zinc-400">
                {isHost
                  ? allGuestsReady
                    ? 'Todos prontos! Pode iniciar a partida.'
                    : 'Você pode iniciar agora ou aguardar os amigos entrarem.'
                  : 'Aguardando o Host iniciar o salto...'}
              </span>
            </div>

            {currentRoom.mode !== 'solo' && (
              <div className="mt-2 border-t border-white/10 pt-3">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
                  <span className="font-display text-xs font-bold tracking-wider text-sky-300 uppercase">
                    Vagas por Equipe
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    Clique numa vaga livre para entrar nela
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {Array.from(
                    {
                      length: currentRoom.tdm
                        ? 2
                        : Math.max(
                            6,
                            Math.ceil(currentRoom.players.length / (currentRoom.teamSize || 2)) + 2
                          ),
                    },
                    (_, teamId) => {
                      const teamSize = currentRoom.teamSize || 2;
                      const members = currentRoom.players.filter((p) => p.teamId === teamId);
                      const mine = localMember ? localMember.teamId === teamId : false;
                      const full = members.length >= teamSize;
                      return (
                        <button
                          key={teamId}
                          type="button"
                          disabled={mine || full}
                          onClick={() => onSelectTeam(teamId)}
                          className={`rounded border px-2 py-1.5 text-left transition-colors ${
                            mine
                              ? 'border-emerald-500/60 bg-emerald-500/15'
                              : full
                                ? 'cursor-not-allowed border-white/5 bg-zinc-950/60 opacity-60'
                                : 'border-sky-500/30 bg-sky-500/5 hover:border-sky-400/70 hover:bg-sky-500/15'
                          }`}
                        >
                          <div className="flex items-center justify-between font-mono-tabular text-[11px] font-bold">
                            <span className={mine ? 'text-emerald-300' : 'text-sky-300'}>
                              EQUIPE {teamId + 1}
                            </span>
                            <span className="text-zinc-400">
                              {members.length}/{teamSize}
                            </span>
                          </div>
                          <div className="truncate text-[10px] text-zinc-300">
                            {members.length > 0
                              ? members.map((m) => m.name).join(' · ')
                              : 'Vaga livre'}
                          </div>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Chat da Sala LAN */}
          <div className="flex flex-col justify-between rounded border border-white/10 bg-[#0D1117]/95 p-3.5">
            <div className="mb-2 border-b border-white/10 pb-2 font-display text-sm font-bold tracking-wider text-zinc-200 uppercase">
              Rádio da Sala
            </div>
            <div className="mb-3 flex h-[190px] flex-col gap-1.5 overflow-y-auto text-xs">
              {chatMessages.length === 0 ? (
                <div className="my-auto text-center text-zinc-500">
                  Combine o ponto de salto com seu esquadrão...
                </div>
              ) : (
                chatMessages.map((m) => (
                  <div key={m.id} className="leading-snug">
                    <span className="font-semibold text-amber-400">{m.senderName}: </span>
                    <span className="text-zinc-200">{m.text}</span>
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!chatInput.trim()) return;
                onSendChat(chatInput);
                setChatInput('');
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                maxLength={120}
                placeholder="Mensagem no rádio..."
                className="min-w-0 flex-1 rounded border border-white/15 bg-zinc-950 px-2.5 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded bg-amber-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-amber-400"
              >
                Enviar
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Barra Compacta de Conexão + Ping em Tempo Real + Busca Automática */}
      <div className="flex flex-col gap-2.5 rounded border border-white/10 bg-[#0D1117]/95 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                connected ? 'bg-emerald-400' : 'bg-amber-500'
              }`}
            />
            <span className="font-display text-sm font-bold tracking-wider text-white uppercase">
              {connected
                ? isOnlineServer
                  ? 'Servidor Online Conectado'
                  : 'LAN Conectada'
                : isOnlineServer
                  ? 'Conectando ao Servidor Online...'
                  : 'Preparando Rede Local...'}
            </span>
            {connected && (
              <>
                <span
                  className={`rounded border border-white/10 bg-zinc-950 px-2 py-0.5 font-mono-tabular text-xs font-bold ${getPingColorClass(
                    pingMs
                  )}`}
                >
                  {pingMs} ms
                </span>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-emerald-300">
                  {isOnlineServer ? 'SERVIDOR ONLINE (INTERNET)' : getTransportLabel(transport)}
                </span>
              </>
            )}
            <span className="font-mono-tabular text-xs text-zinc-400">
              {isOnlineServer ? 'Servidor:' : 'IP:'}{' '}
              <strong className="text-amber-400">{primaryLanIp}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onScanWifiLan && !isOnlineServer && (
              <button
                type="button"
                disabled={scanningLan}
                onClick={onScanWifiLan}
                className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-emerald-400 disabled:opacity-60"
              >
                {scanningLan ? 'Buscando no Wi-Fi...' : 'Buscar Salas no Wi-Fi'}
              </button>
            )}
            {!isOnlineServer && (
              <button
                type="button"
                onClick={() => onConnectServer(PUBLIC_ONLINE_SERVER_URL)}
                className="rounded border border-sky-500/50 bg-sky-500/15 px-2.5 py-1.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25"
              >
                Jogar Online
              </button>
            )}
            <button
              type="button"
              onClick={() => copyText(isOnlineServer ? primaryLanOrigin : primaryLanIp, 'ip')}
              className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 font-mono-tabular text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
            >
              {copiedKey === 'ip' ? 'Copiado!' : isOnlineServer ? 'Copiar Endereço' : 'Copiar IP'}
            </button>
            <button
              type="button"
              onClick={onRefreshRooms}
              className="rounded border border-white/15 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:border-amber-500"
            >
              Atualizar
            </button>
          </div>
        </div>

        {/* Destaque de 1-Clique quando já existe sala aberta detectada */}
        {joinableRooms.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-500/40 bg-emerald-950/35 px-3 py-2">
            <div className="text-xs text-emerald-100">
              <strong className="text-emerald-400">Sala encontrada!</strong> {joinableRooms[0].name}{' '}
              <span className="font-mono-tabular text-amber-300">[{joinableRooms[0].code}]</span> ·{' '}
              {joinableRooms[0].playerCount}/{joinableRooms[0].maxPlayers} jogadores
              {joinableRooms[0].peerPingMs ? ` · ${joinableRooms[0].peerPingMs} ms` : ''}
            </div>
            <button
              type="button"
              onClick={() => onJoinRoom(joinableRooms[0].code, joinableRooms[0].hostUrl)}
              className="rounded bg-amber-500 px-4 py-1.5 font-display text-xs font-bold tracking-wider text-black hover:bg-amber-400"
            >
              ENTRAR RÁPIDO
            </button>
          </div>
        )}

        {/* Conectar por IP ou Hosts Recentes */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const raw = customHostInput.trim();
            if (!raw) return;
            if (raw.includes('#')) {
              onJoinRoom(raw);
            } else {
              onConnectServer(raw);
            }
          }}
          className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2"
        >
          <span className="text-[11px] font-semibold text-zinc-400 uppercase">Host:</span>
          <input
            type="text"
            value={customHostInput}
            onChange={(e) => setCustomHostInput(e.target.value)}
            placeholder={
              isOnlineServer
                ? 'URL do servidor online (ex: https://zona-zero.onrender.com ou https://...onrender.com#A7K2)'
                : 'IP do amigo (ex: 192.168.1.15 ou 192.168.1.15#A7K2)'
            }
            className="min-w-[200px] flex-1 rounded border border-white/15 bg-zinc-950 px-2.5 py-1.5 font-mono-tabular text-xs text-white focus:border-amber-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!customHostInput.trim()}
            className="rounded border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-40"
          >
            Conectar
          </button>
          {isCustomServer && (
            <button
              type="button"
              onClick={() => {
                setCustomHostInput('');
                onConnectServer(null);
              }}
              className="rounded border border-white/15 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-300 hover:border-amber-500"
            >
              Voltar ao Local
            </button>
          )}
        </form>

        {/* Aparelhos encontrados no Wi-Fi + Recentes (1 toque) */}
        {(lanPeers.length > 0 || recentHosts.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
            {lanPeers.map((peer) => (
              <button
                key={peer.url}
                type="button"
                onClick={() => {
                  setCustomHostInput(`${peer.address}:${peer.port}`);
                  onConnectServer(peer.url);
                }}
                className="rounded border border-emerald-500/45 bg-emerald-950/50 px-2.5 py-1 text-left text-[11px] text-emerald-200 hover:border-emerald-400"
              >
                <span className="font-semibold text-white">
                  {peer.hostname ? `${peer.hostname} · ` : ''}
                </span>
                <span className="font-mono-tabular font-bold">{peer.address}</span>
                {peer.pingMs !== undefined && (
                  <span className={`ml-1.5 font-mono-tabular ${getPingColorClass(peer.pingMs)}`}>
                    {peer.pingMs}ms
                  </span>
                )}
                <span className="ml-1.5 text-emerald-400">
                  ({peer.roomsCount} {peer.roomsCount === 1 ? 'sala' : 'salas'})
                </span>
              </button>
            ))}
            {recentHosts
              .filter((url) => !lanPeers.some((p) => p.url === url) && url !== serverUrl)
              .map((url) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => {
                    setCustomHostInput(formatLanAddress(url));
                    onConnectServer(url);
                  }}
                  className="rounded border border-white/15 bg-zinc-900 px-2 py-1 font-mono-tabular text-[11px] text-zinc-300 hover:border-amber-500"
                >
                  Recente: {formatLanAddress(url)}
                </button>
              ))}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="rounded border border-red-500/40 bg-red-950/60 px-3 py-2 text-xs text-red-300">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* Encontrar & Entrar em Sala (Prioridade Visual) */}
        <div className="flex flex-col gap-2.5 rounded border border-white/10 bg-[#0D1117]/95 p-3.5">
          <div className="flex items-center justify-between">
            <span className="font-display text-sm font-bold tracking-wider text-white uppercase">
              Salas Disponíveis ({allDiscoveredRooms.length})
            </span>
            <span className="font-mono-tabular text-[10px] text-emerald-400">
              {scanningLan ? 'ESCANEANDO REDE...' : 'RADAR AUTOMÁTICO'}
            </span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleJoinByCodeOrInput(joinCode);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="DIGITE O CÓDIGO DE 4 DÍGITOS (EX: A7K2)"
              className="min-w-0 flex-1 rounded border border-white/15 bg-zinc-950 px-3 py-2 font-mono-tabular text-xs font-bold tracking-wider text-white focus:border-amber-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={cleanedJoinCode.length < 4 && !joinCode.includes('#')}
              className="rounded bg-amber-500 px-4 py-2 text-xs font-bold text-black hover:bg-amber-400 disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              Entrar
            </button>
          </form>

          <div className="flex max-h-[210px] flex-col gap-2 overflow-y-auto pr-1">
            {allDiscoveredRooms.length === 0 ? (
              <div className="rounded border border-white/5 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
                {scanningLan
                  ? 'Varrendo toda a rede Wi-Fi para encontrar salas abertas...'
                  : isOnlineServer
                    ? 'Nenhuma sala aberta agora. Crie uma sala ao lado ou peça o código de 4 dígitos para um amigo.'
                    : 'Nenhuma sala encontrada ainda. Clique em "Jogar Online" para ver as salas pela internet, crie uma sala ao lado ou clique em "Buscar Salas no Wi-Fi".'}
              </div>
            ) : (
              allDiscoveredRooms.map((r) => (
                <div
                  key={`${r.hostUrl || 'local'}_${r.code}`}
                  className="flex items-center justify-between gap-2 rounded border border-white/10 bg-zinc-950/90 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-white">
                      <span className="truncate">{r.name}</span>
                      <span className="font-mono-tabular text-[11px] font-bold text-amber-400">
                        [{r.code}]
                      </span>
                      {r.peerPingMs !== undefined && (
                        <span
                          className={`font-mono-tabular text-[10px] font-bold ${getPingColorClass(
                            r.peerPingMs
                          )}`}
                        >
                          {r.peerPingMs}ms
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-zinc-400">
                      {r.hostName} ·{' '}
                      {r.tdm
                        ? `TDM ${r.tdmTeamSize || 4}v${r.tdmTeamSize || 4}`
                        : r.mode === 'squad'
                          ? 'Squad'
                          : r.mode === 'duos'
                            ? 'Duos'
                            : 'Solo'}{' '}
                      ·{' '}
                      {r.playerCount}/
                      {r.maxPlayers} · {r.hostLabel || r.hostAddress}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={r.status !== 'LOBBY'}
                    onClick={() => onJoinRoom(r.code, r.hostUrl)}
                    className="shrink-0 rounded bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-black hover:bg-amber-400 disabled:bg-zinc-800 disabled:text-zinc-500"
                  >
                    {r.status === 'LOBBY' ? 'Entrar' : 'Em Jogo'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Criar Sala */}
        <div className="flex flex-col gap-2.5 rounded border border-white/10 bg-[#0D1117]/95 p-3.5">
          <div className="font-display text-sm font-bold tracking-wider text-amber-400 uppercase">
            {isOnlineServer ? 'Criar Nova Sala Online' : 'Criar Nova Sala LAN'}
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-zinc-400">
              Nome da Sala
            </label>
            <input
              type="text"
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              maxLength={28}
              className="w-full rounded border border-white/15 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="mb-1 text-[11px] font-semibold text-zinc-400">Modo</div>
              <div className="grid grid-cols-3 gap-1 rounded bg-zinc-950 p-1">
                {(['solo', 'duos', 'squad'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={tdm}
                    onClick={() => setMode(m)}
                    className={`rounded py-1 text-xs font-semibold disabled:opacity-35 ${
                      mode === m ? 'bg-amber-500 text-black' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {m === 'solo' ? 'Solo' : m === 'duos' ? 'Duos' : 'Squad'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-semibold text-zinc-400">Dificuldade Bots</div>
              <div className="grid grid-cols-3 gap-1 rounded bg-zinc-950 p-1">
                {(
                  [
                    ['easy', 'Fácil'],
                    ['normal', 'Normal'],
                    ['hard', 'Difícil'],
                  ] as const
                ).map(([d, label]) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulty(d)}
                    className={`rounded py-1 text-[11px] font-semibold ${
                      difficulty === d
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

          <label className="flex cursor-pointer items-center gap-2 text-xs text-amber-200">
            <input
              type="checkbox"
              checked={tdm}
              onChange={(e) => setTdm(e.target.checked)}
              className="accent-amber-500"
            />
            Modo TDM (arena, respawn, 50 abates)
          </label>

          {tdm && (
            <div className="grid grid-cols-3 gap-1 rounded bg-zinc-950 p-1">
              {([1, 2, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setTdmTeamSize(n)}
                  className={`rounded py-1 font-display text-[11px] font-bold uppercase ${
                    tdmTeamSize === n ? 'bg-sky-400 text-black' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  TDM {n}v{n}
                </button>
              ))}
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={fillWithBots}
              onChange={(e) => setFillWithBots(e.target.checked)}
              className="accent-amber-500"
            />
            {tdm
              ? `Bots preenchem as vagas livres (até ${tdmTeamSize}v${tdmTeamSize})`
              : 'Preencher vagas restantes com Bots táticos'}
          </label>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={friendlyFire}
              onChange={(e) => setFriendlyFire(e.target.checked)}
              className="accent-amber-500"
            />
            Friendly Fire (dano em aliados do mesmo time)
          </label>

          <p className="text-[11px] text-emerald-300/90">
            {isOnlineServer ? (
              'Ao criar, a sala aparece para todos os jogadores conectados ao servidor online (navegador, APK e PC). Amigos entram pelo código ou pelo Link de Convite.'
            ) : (
              <>
                Ao criar, <strong>sua máquina roda o servidor local (0 ms)</strong> e amigos no mesmo Wi-Fi conectam direto em P2P LAN sem lag de internet.
              </>
            )}
          </p>

          <button
            type="button"
            onClick={() =>
              onCreateRoom({ roomName, mode, difficulty, fillWithBots, friendlyFire, tdm, tdmTeamSize })
            }
            className="mt-1 rounded bg-amber-500 py-2.5 font-display text-sm font-bold tracking-wider text-black hover:bg-amber-400"
          >
            {isOnlineServer ? 'CRIAR SALA ONLINE' : 'CRIAR SALA LOCAL (HOST 0ms)'}
          </button>
        </div>
      </div>
    </div>
  );
};
