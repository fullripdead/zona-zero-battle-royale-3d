import {
  BotDifficulty,
  GameMode,
  KillFeedEntry,
  LanBotNetState,
  LanCreatureNetState,
  LanChatMessage,
  LanRoomState,
  LanRoomSummary,
  RemotePlayerNetState,
} from '../types';
import { RemoteVehicleNetState } from '../systems/VehicleSystem';
import { sanitizePlayerName } from '../systems/ProgressionSystem';
import { isTouchDeviceDetected } from '../mobileHudConfig';
import { LanRoomManager, LiveSocketLike } from '../../server/lanRooms';

export type LanTransportMode = 'local_host' | 'p2p_lan' | 'ws' | 'http';

export interface LanAppearanceSkin {
  primary: number;
  secondary: number;
  accent: number;
}

export interface LanAppearanceCamo {
  color: number;
  metalness: number;
  roughness: number;
}

export interface LanMatchStartPayload {
  roomCode: string;
  seed: number;
  mode: GameMode;
  difficulty: BotDifficulty;
  fillWithBots: boolean;
  /** Friendly Fire da sala online. */
  friendlyFire?: boolean;
  planeAngle: number;
  planeRad: number;
  totalPlayers: number;
  zone: {
    phaseIndex: number;
    state: 'WAITING' | 'SHRINKING';
    timer: number;
    currentCenterX: number;
    currentCenterZ: number;
    currentRadius: number;
    nextCenterX: number;
    nextCenterZ: number;
    nextRadius: number;
  };
  players: RemotePlayerNetState[];
  bots: LanBotNetState[];
  creatures?: LanCreatureNetState[];
  /** TDM online: 1v1 / 2v2 / 4v4 no chão, respawn e placar de 50. */
  tdm?: boolean;
  tdmTeamSize?: number;
  tdmArenaId?: string;
  tdmArenaName?: string;
  tdmArena?: { x: number; y: number; z: number; size: number };
  tdmTarget?: number;
  tdmScore?: [number, number];
}

export interface LanMatchTickPayload {
  ts?: number;
  planeActive: boolean;
  planeProgress: number;
  zone: LanMatchStartPayload['zone'];
  players: RemotePlayerNetState[];
  vehicles: RemoteVehicleNetState[];
  bots?: LanBotNetState[];
  botsFull?: boolean;
  creatures?: LanCreatureNetState[];
  aliveCount: number;
  tdm?: { scores: [number, number]; target: number };
}

export interface LanLobbyHandlers {
  onConnectionChange?: (connected: boolean, playerId: string | null) => void;
  onTransportChange?: (mode: LanTransportMode) => void;
  onPingUpdate?: (pingMs: number) => void;
  onRoomsList?: (rooms: LanRoomSummary[]) => void;
  onRoomState?: (room: LanRoomState | null) => void;
  onChatMessage?: (msg: LanChatMessage) => void;
  onError?: (message: string) => void;
  onMatchStarted?: (payload: LanMatchStartPayload) => void;
}

export interface LanMatchHandlers {
  onMatchTick?: (payload: LanMatchTickPayload) => void;
  onPlayerFired?: (payload: {
    shooterId: string;
    origin: { x: number; y: number; z: number };
    end: { x: number; y: number; z: number };
    weaponCategory: string;
    suppressed: boolean;
  }) => void;
  onPlayerDamaged?: (payload: {
    damage: number;
    attackerId: string;
    attackerName: string;
    attackerX: number;
    attackerZ: number;
    weaponName: string;
    isGas: boolean;
    hp: number;
    armor: number;
    alive: boolean;
    isDowned?: boolean;
    placement: number;
  }) => void;
  onHitConfirmed?: (payload: {
    targetId: string;
    damage: number;
    headshot: boolean;
    killed: boolean;
    creature?: boolean;
  }) => void;
  onLootClaimAck?: (itemId: string) => void;
  onLootClaimed?: (payload: { itemId?: string; containerId?: string; playerId: string }) => void;
  onLootDropped?: (payload: {
    playerId: string;
    item: {
      id: string;
      kind: 'weapon' | 'ammo' | 'consumable' | 'grenade' | 'attachment';
      name: string;
      rarity: 'common' | 'rare' | 'epic' | 'legendary';
      x: number;
      y: number;
      z: number;
      weapon?: {
        uid: string;
        defId: string;
        rarity: 'common' | 'rare' | 'epic' | 'legendary';
        ammoInMag: number;
        attachments: string[];
      };
      ammoType?: string;
      amount?: number;
      consumableType?: string;
      grenadeType?: string;
      attachmentType?: string;
    };
  }) => void;
  onAirdropSpawn?: (payload: { id: string; x: number; z: number; weaponId: string }) => void;
  onBotDied?: (payload: {
    botId: string;
    name: string;
    x: number;
    y?: number;
    z: number;
    weaponId: string;
    cash: number;
    killerName: string;
  }) => void;
  onBossDied?: (payload: {
    bossId: string;
    species: string;
    x: number;
    y: number;
    z: number;
  }) => void;
  /** Monstro abatido dropou Carne com Osso (some do chão em 15 s). */
  onMeatDrop?: (payload: { id: string; x: number; y: number; z: number }) => void;
  /** Outro jogador usou uma habilidade de boss (Pisada, Pele de Aço, Descarga ou Vapor). */
  onAbilityUsed?: (payload: {
    playerId: string;
    ability: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
  }) => void;
  /** Descarga do Golem desligou suas habilidades por um instante. */
  onAbilityDisabled?: (payload: { durationMs: number }) => void;
  /** Pisada Sísmica de outro jogador: você foi arremessado para cima. */
  onPlayerKnockUp?: (payload: { vy: number }) => void;
  onVehicleEntered?: (payload: {
    vehicleId: string;
    seat: 'driver' | 'passenger' | 'passenger2' | 'passenger3';
  }) => void;
  onVehicleDenied?: (vehicleId: string) => void;
  onPlayerRevived?: (payload: { targetId: string; reviverName: string; x?: number; z?: number }) => void;
  onPlayerCarried?: (payload: { targetId: string; carrierId: string }) => void;
  onPlayerDropped?: (payload: { targetId: string }) => void;
  /** Aliado nocauteado colocado no banco de passageiro pelo carregador. */
  onCarryVehicle?: (payload: {
    targetId: string;
    carrierId: string;
    vehicleId: string;
    seat: 'passenger' | 'passenger2' | 'passenger3';
    pauseMs?: number;
  }) => void;
  onMatchPing?: (payload: {
    senderId: string;
    senderName: string;
    teamId: number;
    x: number;
    y: number;
    z: number;
    label: string;
    kind: 'enemy' | 'location';
  }) => void;
  onPlayerGrenade?: (payload: {
    shooterId?: string;
    shooterName?: string;
    grenadeType: 'frag' | 'smoke' | 'flashbang';
    origin: { x: number; y: number; z: number };
    forward: { x: number; y: number; z: number };
  }) => void;
  onKillfeed?: (entry: KillFeedEntry) => void;
  onMatchNuke?: (payload: {
    buyerId: string;
    buyerName: string;
    teamId: number;
    /** IDs (humanos) que embarcam no helicóptero de extração, decidido pelo servidor */
    evacIds?: string[];
    pickupX: number;
    pickupY: number;
    pickupZ: number;
    escapeAngle: number;
  }) => void;
  onMatchEnded?: (payload: { winnerNames: string[]; winnerIds: string[] }) => void;
  /** TDM online: o servidor renasceu o jogador. */
  onPlayerRespawn?: (payload: { x: number; y: number; z: number; hp: number; armor: number }) => void;
  /** Alguém começou uma finalização furtiva contra você (animação de morte na sua tela). */
  onPlayerFinishing?: (payload: {
    targetId: string;
    targetName?: string;
    attackerId: string;
    attackerName: string;
    attackerX: number;
    attackerZ: number;
    weaponName: string;
  }) => void;
  /** O servidor recusou a finalização (distância/ângulo): o atacante pode agir de novo. */
  onPlayerFinishRejected?: () => void;
  /** O atacante cancelou a finalização: a vítima volta a ter controle. */
  onPlayerFinishingCancelled?: (payload: { targetId: string }) => void;
}

export interface LanDiscoveredPeer {
  url: string;
  hostname?: string;
  address: string;
  port: number;
  pingMs?: number;
  roomsCount: number;
  roomNames: string[];
  rooms?: LanRoomSummary[];
}

const LAST_LAN_HOST_STORAGE_KEY = 'zz_last_lan_host_v1';
const RECENT_LAN_HOSTS_STORAGE_KEY = 'zz_recent_lan_hosts_v1';

const RTC_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function isPrivateOrLocalHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === 'localhost' ||
    lower.startsWith('127.') ||
    lower.startsWith('192.168.') ||
    lower.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower) ||
    !lower.includes('.')
  );
}

/** Servidor público (Railway) usado pelo navegador e pelo app instalado. */
export const PUBLIC_ONLINE_SERVER_URL = 'https://zona-zero-battle-royale-3d-production.up.railway.app';

export function isCloudSignalingUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return !isPrivateOrLocalHost(u.hostname);
  } catch {
    return false;
  }
}

export function normalizeLanServerUrl(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  let candidate = trimmed.replace(/\/+$/, '');
  const hasProto = /^https?:\/\//i.test(candidate);
  if (!hasProto) {
    const hostPart = candidate.split('/')[0].split(':')[0];
    candidate = `${isPrivateOrLocalHost(hostPart) || candidate.includes(':') ? 'http' : 'https'}://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    // Porta 0 é inválida para clientes (servidor com PORT=0 anunciava o endereço quebrado).
    if (parsed.port === '0') parsed.port = '3000';
    const hasExplicitPort = /:\d+($|\/)/.test(trimmed);
    if (!parsed.port && !hasExplicitPort && parsed.protocol === 'http:' && isPrivateOrLocalHost(parsed.hostname)) {
      parsed.port = '3000';
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getRecentLanHosts(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_LAN_HOSTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (typeof item === 'string' ? normalizeLanServerUrl(item) : null))
      .filter((v): v is string => Boolean(v))
      .slice(0, 5);
  } catch {
    return [];
  }
}

export function saveRecentLanHost(rawUrl: string): void {
  const norm = normalizeLanServerUrl(rawUrl);
  if (!norm) return;
  try {
    const existing = getRecentLanHosts().filter((u) => u !== norm);
    const next = [norm, ...existing].slice(0, 5);
    localStorage.setItem(RECENT_LAN_HOSTS_STORAGE_KEY, JSON.stringify(next));
    localStorage.setItem(LAST_LAN_HOST_STORAGE_KEY, norm);
  } catch {
    // Ignora falha de armazenamento
  }
}

export function extractRoomCode(input: string): string {
  const raw = (input || '').trim().toUpperCase();
  const qMatch = raw.match(/SALA=([A-Z0-9]{4})/);
  if (qMatch) return qMatch[1];
  const hashMatch = raw.match(/#([A-Z0-9]{4})$/);
  if (hashMatch) return hashMatch[1];
  return raw.replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

function generateLocalRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function buildWsUrl(baseUrl: string): string | null {
  try {
    const u = new URL(baseUrl);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    u.pathname = '/ws/lan';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Socket em memória (0 ms) para o criador da sala se conectar ao seu próprio servidor local LanRoomManager.
 */
class LocalMemorySocket implements LiveSocketLike {
  public readyState = 1;
  public bufferedAmount = 0;
  private listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  private onServerSend: (data: string) => void;

  constructor(onServerSend: (data: string) => void) {
    this.onServerSend = onServerSend;
  }

  public send(data: string): void {
    if (this.readyState !== 1) return;
    this.onServerSend(data);
  }

  public sendUnreliable(data: string): void {
    this.send(data);
  }

  public on(event: string, listener: (...args: unknown[]) => void): void {
    const arr = this.listeners.get(event) || [];
    arr.push(listener);
    this.listeners.set(event, arr);
  }

  public receiveFromClient(payload: Record<string, unknown> | string): void {
    if (this.readyState !== 1) return;
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const arr = this.listeners.get('message');
    if (arr) {
      for (let i = 0; i < arr.length; i++) arr[i](text);
    }
  }

  public close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    const arr = this.listeners.get('close');
    if (arr) {
      for (let i = 0; i < arr.length; i++) arr[i]();
    }
  }
}

/**
 * Socket WebRTC (LAN UDP Direto) que adapta RTCDataChannel (confiável + UDP não-ordenado) para LiveSocketLike.
 */
class WebRtcPeerSocket implements LiveSocketLike {
  public readyState = 1;
  private reliable: RTCDataChannel;
  private fast: RTCDataChannel | null = null;
  private listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  constructor(reliable: RTCDataChannel, fast: RTCDataChannel | null) {
    this.reliable = reliable;
    this.fast = fast;
    this.bindChannel(reliable, true);
    if (fast) this.bindChannel(fast, false);
  }

  public setFastChannel(fast: RTCDataChannel): void {
    this.fast = fast;
    this.bindChannel(fast, false);
  }

  private bindChannel(ch: RTCDataChannel, primary: boolean): void {
    ch.onmessage = (evt) => {
      const arr = this.listeners.get('message');
      if (arr) {
        const text = typeof evt.data === 'string' ? evt.data : String(evt.data);
        for (let i = 0; i < arr.length; i++) arr[i](text);
      }
    };
    if (primary) {
      ch.onclose = () => this.close();
      ch.onerror = () => this.close();
    }
  }

  public get bufferedAmount(): number {
    return (this.fast?.readyState === 'open' ? this.fast.bufferedAmount : 0) + this.reliable.bufferedAmount;
  }

  public send(data: string): void {
    if (this.readyState !== 1 || this.reliable.readyState !== 'open') return;
    try {
      this.reliable.send(data);
    } catch {
      // noop
    }
  }

  public sendUnreliable(data: string): void {
    if (this.readyState !== 1) return;
    if (this.fast && this.fast.readyState === 'open') {
      try {
        this.fast.send(data);
        return;
      } catch {
        // fallback para canal confiável
      }
    }
    this.send(data);
  }

  public on(event: string, listener: (...args: unknown[]) => void): void {
    const arr = this.listeners.get(event) || [];
    arr.push(listener);
    this.listeners.set(event, arr);
  }

  public close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    try {
      this.reliable.close();
    } catch {
      // noop
    }
    try {
      this.fast?.close();
    } catch {
      // noop
    }
    const arr = this.listeners.get('close');
    if (arr) {
      for (let i = 0; i < arr.length; i++) arr[i]();
    }
  }
}

interface HostPeerEntry {
  peerId: string;
  pc: RTCPeerConnection | null;
  reliable: RTCDataChannel | null;
  fast: RTCDataChannel | null;
  socket: LiveSocketLike | null;
  relaySocket: LocalMemorySocket | null;
  fallbackTimer: number | null;
  attached: boolean;
}

/**
 * Descobre o IPv4 local do aparelho através dos candidatos ICE do WebRTC.
 * É o único jeito confiável no APK/WebView, onde a página roda em localhost e não expõe o IP da Wi-Fi.
 */
async function detectLocalLanIPv4(timeoutMs = 1400): Promise<string | null> {
  if (typeof RTCPeerConnection === 'undefined') return null;
  return new Promise((resolve) => {
    let settled = false;
    let pc: RTCPeerConnection | null = null;
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    function finish(ip: string | null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        pc?.close();
      } catch {
        // noop
      }
      resolve(ip);
    }
    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel('zz-lan-ip');
      pc.onicecandidate = (evt) => {
        const text = evt.candidate?.candidate || '';
        const match = /([0-9]{1,3}(?:\.[0-9]{1,3}){3})/.exec(text);
        if (!match) return;
        const ip = match[1];
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip)) finish(ip);
      };
      void pc
        .createOffer()
        .then((offer) => pc?.setLocalDescription(offer))
        .catch(() => finish(null));
    } catch {
      finish(null);
    }
  });
}

/**
 * Scanner Híbrido de Rede Local (Servidor /24 + UDP Multicast + Varredura Inteligente Wi-Fi).
 */
export async function scanWifiLanForPeers(
  currentBaseUrl: string,
  options?: {
    knownLanUrls?: string[];
    onPeerFound?: (peer: LanDiscoveredPeer) => void;
  }
): Promise<LanDiscoveredPeer[]> {
  const foundPeers = new Map<string, LanDiscoveredPeer>();
  const normalizedCurrent = currentBaseUrl.replace(/\/+$/, '');

  const registerPeer = (peer: LanDiscoveredPeer) => {
    const normUrl = peer.url.replace(/\/+$/, '');
    if (normUrl === normalizedCurrent) return;
    const enriched: LanDiscoveredPeer = {
      ...peer,
      url: normUrl,
      rooms: Array.isArray(peer.rooms)
        ? peer.rooms.map((r) => ({
            ...r,
            hostUrl: normUrl,
            hostAddress: `${peer.address}:${peer.port}`,
          }))
        : [],
    };
    foundPeers.set(normUrl, enriched);
    options?.onPeerFound?.(enriched);
  };

  try {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 3200);
    const resp = await fetch(`${normalizedCurrent}/api/lan-scan`, {
      method: 'POST',
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (resp.ok) {
      const data = (await resp.json()) as { peers?: LanDiscoveredPeer[] };
      if (Array.isArray(data.peers)) {
        for (const peer of data.peers) {
          registerPeer(peer);
        }
      }
    }
  } catch {
    // Segue para varredura direta pelo cliente
  }

  const isHttpsPage =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    !isPrivateOrLocalHost(window.location.hostname);
  if (isHttpsPage) {
    return Array.from(foundPeers.values());
  }

  const knownCandidates = new Set<string>();

  for (const recent of getRecentLanHosts()) {
    knownCandidates.add(recent);
  }
  const savedHost = localStorage.getItem(LAST_LAN_HOST_STORAGE_KEY);
  if (savedHost) {
    const norm = normalizeLanServerUrl(savedHost);
    if (norm) knownCandidates.add(norm);
  }

  const ownSubnets = new Set<string>();
  const urlsToInspect = [currentBaseUrl, ...(options?.knownLanUrls || [])];
  for (const raw of urlsToInspect) {
    try {
      const u = new URL(raw);
      if (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) && !u.hostname.startsWith('127.')) {
        const parts = u.hostname.split('.');
        ownSubnets.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
      }
    } catch {
      // Ignora
    }
  }

  // No APK o app roda em localhost: descobre o IP real da Wi-Fi via WebRTC para varrer a sub-rede certa.
  const detectedLanIp = await detectLocalLanIPv4();
  if (detectedLanIp) {
    const parts = detectedLanIp.split('.');
    ownSubnets.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
  }

  const commonSubnets = [
    '192.168.1',
    '192.168.0',
    '192.168.43',
    '192.168.15',
    '192.168.31',
    '192.168.100',
    '10.0.0',
    '10.0.1',
    '192.168.2',
    '172.20.10',
    '192.168.18',
  ];

  // Varredura completa /24 nas redes mais usadas (Wi-Fi doméstica, roteador do celular e hotspot)
  const fullSweepSubnets: string[] = [];
  for (const subnet of ownSubnets) fullSweepSubnets.push(subnet);
  for (const subnet of commonSubnets) {
    if (fullSweepSubnets.includes(subnet)) continue;
    fullSweepSubnets.push(subnet);
    if (fullSweepSubnets.length >= 9) break;
  }
  const partialSubnets = commonSubnets.filter((s) => !fullSweepSubnets.includes(s));

  const hotspotAndDhcpOctets = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    25, 30, 35, 40, 50, 64, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109,
    110, 112, 115, 120, 128, 150, 180, 200, 250,
  ];

  knownCandidates.delete(normalizedCurrent);
  for (const alreadyFound of foundPeers.keys()) {
    knownCandidates.delete(alreadyFound);
  }

  const probeBatch = async (urls: string[], timeoutMs: number) => {
    const batchSize = 48;
    for (let i = 0; i < urls.length; i += batchSize) {
      const batch = urls.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (targetUrl) => {
          if (foundPeers.has(targetUrl)) return;
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
          const startTs = performance.now();
          try {
            const resp = await fetch(`${targetUrl}/api/lan-info`, {
              method: 'GET',
              signal: ctrl.signal,
            });
            if (!resp.ok) return;
            const rtt = Math.max(1, Math.round(performance.now() - startTs));
            const data = (await resp.json()) as {
              hostname?: string;
              port?: number;
              rooms?: LanRoomSummary[];
              peers?: LanDiscoveredPeer[];
            };
            const parsedUrl = new URL(targetUrl);
            const rooms = Array.isArray(data.rooms) ? data.rooms : [];
            registerPeer({
              url: targetUrl,
              hostname: data.hostname,
              address: parsedUrl.hostname,
              port: Number(data.port) || Number(parsedUrl.port) || 3000,
              pingMs: rtt,
              roomsCount: rooms.length,
              roomNames: rooms.map((r) => `${r.name} [${r.code}]`),
              rooms,
            });
            if (Array.isArray(data.peers)) {
              for (const nested of data.peers) {
                if (nested?.url) registerPeer(nested);
              }
            }
          } catch {
            // Host não respondeu na porta 3000
          } finally {
            clearTimeout(timer);
          }
        })
      );
    }
  };

  // 1. Hosts já conhecidos (última conexão / convites recentes) — resposta instantânea
  if (knownCandidates.size > 0) {
    await probeBatch(Array.from(knownCandidates), 700);
  }

  // 2. Varredura completa das sub-redes EM PARALELO (acha o PC host mesmo com IP
  //    dinâmico alto, ex.: 10.0.0.144, em ~1–3s em vez de varrer uma rede por vez)
  if (foundPeers.size === 0) {
    const allOctets: number[] = [];
    for (let octet = 1; octet <= 254; octet++) allOctets.push(octet);
    let sweepAborted = false;
    const sweepSubnet = async (subnet: string) => {
      const urls = allOctets.map((octet) => `http://${subnet}.${octet}:3000`);
      const chunk = 16;
      for (let i = 0; i < urls.length && !sweepAborted; i += chunk) {
        await probeBatch(urls.slice(i, i + chunk), 320);
        if (foundPeers.size > 0) {
          sweepAborted = true;
          return;
        }
      }
    };
    await Promise.all(fullSweepSubnets.map((subnet) => sweepSubnet(subnet)));
  }

  // 3. Demais sub-redes conhecidas (varredura parcial de IPs típicos de DHCP)
  if (foundPeers.size === 0) {
    for (const subnet of partialSubnets) {
      await probeBatch(
        hotspotAndDhcpOctets.map((octet) => `http://${subnet}.${octet}:3000`),
        200
      );
      if (foundPeers.size > 0) break;
    }
  }

  return Array.from(foundPeers.values());
}

/**
 * Cliente Multiplayer LAN de Ultra-Baixa Latência:
 * - Quem cria a sala roda o servidor autoritativo LOCALMENTE na própria máquina (`local_host`, 0 ms).
 * - Quem entra na sala fecha conexão WebRTC UDP P2P direta pela rede Wi-Fi/LAN (`p2p_lan`, ~2–15 ms),
 *   sem passar o tráfego da partida por servidores da internet!
 * - Mantém fallback automático para WebSocket/Relay caso algum roteador bloqueie P2P.
 */
export class LanClient {
  private ws: WebSocket | null = null;
  private wsConnectTimer: number | null = null;
  private wsPingTimer: number | null = null;
  private wsReconnectTimer: number | null = null;
  private wsFailures = 0;

  private syncTimer: number | null = null;
  private httpPingTimer: number | null = null;
  private syncInFlight = false;
  private pendingImmediateFlush = false;
  private closedByUser = false;
  private customServerBaseUrl: string | null = null;
  private sessionId: string | null = null;
  private signalingPlayerId: string | null = null;
  private signalingTransport: 'ws' | 'http' = 'ws';
  /** Código de sala aguardando confirmação: reenviado até o servidor responder. */
  private pendingJoinCode: string | null = null;
  private pendingJoinTimer: number | null = null;
  private pendingJoinTries = 0;
  private outbox: Array<Record<string, unknown>> = [];
  private inMatch = false;
  private consecutiveFailures = 0;
  private hasMeasuredPing = false;

  // ==================== SERVIDOR LOCAL (HOST NA MÁQUINA DO CRIADOR) ====================
  private localHost: LanRoomManager | null = null;
  private localHostSelfSocket: LocalMemorySocket | null = null;
  private localHostCode: string | null = null;
  private hostPeers = new Map<string, HostPeerEntry>();

  // ==================== CONEXÃO P2P DIRETA (CONVIDADO -> HOST LOCAL) ====================
  private guestPc: RTCPeerConnection | null = null;
  private guestReliable: RTCDataChannel | null = null;
  private guestFast: RTCDataChannel | null = null;
  private guestHostId: string | null = null;
  private guestRoomCode: string | null = null;
  private guestUseRelay = false;
  private guestFallbackTimer: number | null = null;
  private p2pPingTimer: number | null = null;
  private guestJoinedP2p = false;

  public connected = false;
  public playerId: string | null = null;
  public pingMs = 0;
  public transport: LanTransportMode = 'ws';

  private playerName = 'Operador';
  private skinId = 'ghost_recon';
  private camoId = 'factory_matte';
  private customSkin: LanAppearanceSkin | null = null;
  private customCamo: LanAppearanceCamo | null = null;
  private lobbyHandlers: LanLobbyHandlers = {};
  private matchHandlers: LanMatchHandlers = {};

  constructor() {
    const saved = localStorage.getItem(LAST_LAN_HOST_STORAGE_KEY);
    const isCapacitorShell =
      typeof window !== 'undefined' &&
      (window.location.protocol === 'capacitor:' ||
        (window.location.hostname === 'localhost' && !window.location.port));
    if (isCapacitorShell && saved) {
      this.customServerBaseUrl = normalizeLanServerUrl(saved);
    }
  }

  public setLobbyHandlers(h: LanLobbyHandlers): void {
    this.lobbyHandlers = h;
  }

  public setMatchHandlers(h: LanMatchHandlers): void {
    this.matchHandlers = h;
  }

  public getServerBaseUrl(): string {
    return this.customServerBaseUrl || window.location.origin;
  }

  public isUsingCustomServer(): boolean {
    return Boolean(this.customServerBaseUrl);
  }

  /** Define o servidor usado nas conexões, sem reconectar na hora. */
  public setServerBase(rawUrl: string | null): boolean {
    let nextBase: string | null = null;
    if (rawUrl && rawUrl.trim()) {
      nextBase = normalizeLanServerUrl(rawUrl);
      if (!nextBase) {
        this.lobbyHandlers.onError?.('IP LAN inválido. Exemplo: 192.168.1.15 ou 192.168.1.15:3000');
        return false;
      }
      saveRecentLanHost(nextBase);
    } else {
      localStorage.removeItem(LAST_LAN_HOST_STORAGE_KEY);
    }
    this.customServerBaseUrl = nextBase;
    return true;
  }

  public connectToServer(rawUrl: string | null, autoJoinCode?: string): boolean {
    // Preserva um Entrar em andamento quando o app troca de Host/transporte sozinho.
    const pendingJoin =
      autoJoinCode && autoJoinCode.length === 4 ? autoJoinCode : this.pendingJoinCode;
    if (!this.setServerBase(rawUrl)) return false;
    this.disconnect(false);
    this.sessionId = null;
    this.signalingPlayerId = null;
    this.playerId = null;
    this.pingMs = 0;
    this.hasMeasuredPing = false;
    this.inMatch = false;
    this.wsFailures = 0;
    this.outbox = [];
    this.lobbyHandlers.onRoomState?.(null);
    this.lobbyHandlers.onRoomsList?.([]);
    this.connect(this.playerName, this.skinId, this.camoId, this.customSkin, this.customCamo);
    if (pendingJoin) {
      this.beginJoinRetry(pendingJoin);
    }
    return true;
  }

  public connect(
    playerName: string,
    skinId: string,
    camoId?: string,
    customSkin?: LanAppearanceSkin | null,
    customCamo?: LanAppearanceCamo | null
  ): void {
    this.playerName = sanitizePlayerName(playerName);
    this.applyAppearance(skinId, camoId, customSkin, customCamo);
    this.closedByUser = false;
    this.consecutiveFailures = 0;
    this.wsFailures = 0;
    this.hasMeasuredPing = false;
    this.startWebSocket();
  }

  public disconnect(sendLeavePacket = true): void {
    this.closedByUser = true;
    this.teardownLocalHost(sendLeavePacket);
    this.teardownGuestP2p(sendLeavePacket);
    this.stopWebSocket(sendLeavePacket);
    this.stopSyncLoop();
    if (sendLeavePacket && this.signalingTransport === 'http' && this.sessionId) {
      const base = this.getServerBaseUrl();
      fetch(`${base}/api/lan/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionId,
          packets: [{ type: 'session:disconnect' }],
        }),
        keepalive: true,
      }).catch(() => {});
    }
    this.connected = false;
    this.sessionId = null;
  }

  /**
   * Envia pacote pelo canal ativo da sala:
   * - Se somos Host Local -> entrega direto em memória (0 ms) ao LanRoomManager local!
   * - Se somos Convidado P2P LAN -> envia direto via UDP WebRTC (zz_fast/zz_reliable) para a máquina do Host!
   * - Caso contrário -> envia pelo transporte de sinalização (WebSocket/HTTP).
   */
  public send(payload: Record<string, unknown>, immediate = false): void {
    const type = String(payload.type || '');

    // 1. Host Local na própria máquina (0 ms real)
    if (this.localHost && this.localHostSelfSocket && this.localHostSelfSocket.readyState === 1) {
      this.localHostSelfSocket.receiveFromClient(payload);
      return;
    }

    // 2. Convidado conectado diretamente ao Host via WebRTC LAN UDP
    if (this.guestReliable && this.guestReliable.readyState === 'open') {
      const text = JSON.stringify(payload);
      try {
        if ((type === 'player:state' || type === 'ping:client') && this.guestFast && this.guestFast.readyState === 'open') {
          this.guestFast.send(text);
        } else {
          this.guestReliable.send(text);
        }
        return;
      } catch {
        // Fallback se o canal fechar no meio
      }
    }

    // 3. Convidado em modo Relay fallback (quando firewall bloqueou WebRTC)
    if (this.guestUseRelay && this.guestHostId) {
      this.sendSignaling(
        {
          type: 'rtc:relay',
          targetId: this.guestHostId,
          payload,
        },
        immediate
      );
      return;
    }

    this.sendSignaling(payload, immediate);
  }

  private sendSignaling(payload: Record<string, unknown>, immediate = false): void {
    const type = String(payload.type || '');
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(payload));
        return;
      } catch {
        // Cai para fila
      }
    }

    if (type === 'player:state' || type === 'room:join') {
      for (let i = this.outbox.length - 1; i >= 0; i--) {
        if (this.outbox[i].type === type) {
          this.outbox.splice(i, 1);
        }
      }
    }
    this.outbox.push(payload);
    if (this.outbox.length > 100) {
      this.outbox.splice(0, this.outbox.length - 100);
    }

    if (
      this.signalingTransport === 'http' &&
      (immediate ||
        type === 'room:create' ||
        type === 'room:join' ||
        type === 'room:leave' ||
        type === 'room:ready' ||
        type === 'room:start' ||
        type === 'room:chat' ||
        type === 'rtc:offer' ||
        type === 'rtc:answer' ||
        type === 'rtc:ice' ||
        type === 'rtc:relay' ||
        type === 'player:fire' ||
        type === 'player:hit' ||
        type === 'player:finish' ||
        type === 'player:finish:cancel' ||
        type === 'player:grenade' ||
        type === 'loot:claim' ||
        type === 'loot:drop' ||
        type === 'vehicle:enter' ||
        type === 'vehicle:switchSeat' ||
        type === 'player:revive' ||
        type === 'player:carry' ||
        type === 'player:carry:drop' ||
        type === 'match:ping' ||
        type === 'match:nuke')
    ) {
      this.triggerImmediateSync();
    }
  }

  private applyAppearance(
    skinId: string,
    camoId?: string,
    customSkin?: LanAppearanceSkin | null,
    customCamo?: LanAppearanceCamo | null
  ): void {
    this.skinId = skinId || 'ghost_recon';
    if (camoId) this.camoId = camoId;
    this.customSkin = customSkin || null;
    this.customCamo = customCamo || null;
  }

  private buildAppearancePacket(): Record<string, unknown> {
    return {
      skinId: this.skinId,
      camoId: this.camoId,
      customSkin: this.customSkin,
      customCamo: this.customCamo,
    };
  }

  private buildHelloPacket(): Record<string, unknown> {
    return {
      type: 'hello',
      playerName: this.playerName,
      ...this.buildAppearancePacket(),
      platform: isTouchDeviceDetected() ? 'mobile' : 'pc',
    };
  }

  public sendHello(
    playerName: string,
    skinId: string,
    camoId?: string,
    customSkin?: LanAppearanceSkin | null,
    customCamo?: LanAppearanceCamo | null
  ): void {
    // Nick sempre válido (1–18 chars) para o servidor e os outros jogadores reconhecerem.
    this.playerName = sanitizePlayerName(playerName);
    this.applyAppearance(skinId, camoId, customSkin, customCamo);
    const helloPkt = this.buildHelloPacket();
    this.sendSignaling(helloPkt, true);
    if (this.localHost || this.guestReliable?.readyState === 'open' || this.guestUseRelay) {
      this.send(helloPkt, true);
    }
  }

  public refreshRooms(): void {
    this.sendSignaling({ type: 'rooms:list' }, true);
  }

  /**
   * Cria a sala rodando o servidor autoritativo LOCALMENTE nesta máquina (0 ms para o Host,
   * e conexão direta P2P UDP LAN para todos os amigos que entrarem pelo código ou lista).
   */
  public createRoom(opts: {
    roomName: string;
    mode: GameMode;
    difficulty: BotDifficulty;
    fillWithBots: boolean;
    friendlyFire?: boolean;
    tdm?: boolean;
    tdmTeamSize?: number;
  }): void {
    this.teardownGuestP2p(false);
    this.teardownLocalHost(false);

    // No servidor online a sala é criada no próprio servidor: aparece na lista para
    // todos (navegador, APK e PC) e aceita jogadores sem depender de WebRTC.
    if (isCloudSignalingUrl(this.getServerBaseUrl())) {
      this.sendSignaling({ type: 'room:create', ...opts }, true);
      return;
    }

    const code = generateLocalRoomCode();
    const hostMgr = new LanRoomManager();
    this.localHost = hostMgr;
    this.localHostCode = code;

    const selfSock = new LocalMemorySocket((rawData) => {
      try {
        const parsed = JSON.parse(rawData) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') return;
        this.routeLocalRoomMessage(parsed);
      } catch {
        // noop
      }
    });
    this.localHostSelfSocket = selfSock;
    hostMgr.attachWebSocket(selfSock);

    // Atualiza transporte e ping instantâneo (0 ms real, rodando na máquina local!)
    this.transport = 'local_host';
    this.pingMs = 0;
    this.connected = true;
    this.lobbyHandlers.onTransportChange?.('local_host');
    this.lobbyHandlers.onPingUpdate?.(0);

    // Entra e cria a sala no servidor local em memória
    selfSock.receiveFromClient(this.buildHelloPacket());
    selfSock.receiveFromClient({
      type: 'room:create',
      forcedCode: code,
      ...opts,
    });

    // Registra a sala no diretório de sinalização para amigos descobrirem e abrirem WebRTC LAN direto
    this.sendSignaling(
      {
        type: 'room:create',
        forcedCode: code,
        p2pHost: true,
        ...opts,
      },
      true
    );
  }

  /**
   * Envia ao simulador autoritativo o snapshot de colisores do mapa,
   * para que bots e animais nunca atravessem casas/prédios nem atirem através de paredes.
   * No servidor online (nuvem) o mapa vai pelo WebSocket; no host local vai direto na memória.
   */
  public provideWorldColliders(
    boxes: Array<[number, number, number, number, number, number]>
  ): void {
    if (!Array.isArray(boxes) || boxes.length === 0) return;
    if (this.localHost) {
      this.localHost.setWorldColliders(boxes);
      return;
    }
    if (!isCloudSignalingUrl(this.getServerBaseUrl())) return;
    // Arredonda para 0,1 m: o pacote fica bem menor e a colisão continua precisa.
    const round1 = (v: number): number => Math.round(v * 10) / 10;
    const compact = boxes.map(
      (b) =>
        [round1(b[0]), round1(b[1]), round1(b[2]), round1(b[3]), round1(b[4]), round1(b[5])] as [
          number,
          number,
          number,
          number,
          number,
          number,
        ]
    );
    this.sendSignaling({ type: 'world:colliders', boxes: compact }, true);
  }

  public joinRoom(codeOrInput: string, targetHostUrl?: string): void {
    this.teardownLocalHost(true);
    this.teardownGuestP2p(false);

    const raw = (codeOrInput || '').trim();
    if (raw.includes('#')) {
      const [hostPart, codePart] = raw.split('#');
      const code = extractRoomCode(codePart || '');
      if (hostPart && code.length === 4) {
        this.connectToServer(hostPart, code);
        return;
      }
    }
    const code = extractRoomCode(raw);
    if (targetHostUrl) {
      const normalizedTarget = normalizeLanServerUrl(targetHostUrl);
      const currentBase = this.getServerBaseUrl().replace(/\/+$/, '');
      if (normalizedTarget && normalizedTarget !== currentBase) {
        this.connectToServer(normalizedTarget, code);
        return;
      }
    }
    // O join precisa sobreviver à troca de transporte (WS → HTTP no APK):
    // fica pendente e é reenviado até o servidor confirmar com room:state.
    this.beginJoinRetry(code);
  }

  private beginJoinRetry(code: string): void {
    this.clearPendingJoin(true);
    if (!code || code.length !== 4) return;
    this.pendingJoinCode = code;
    const attempt = () => {
      // Não aborta em closedByUser: trocar de servidor/transporte marca essa flag por
      // um instante e encerrava o Entrar para sempre (o jogador ficava preso no lobby).
      if (!this.pendingJoinCode) return;
      this.pendingJoinTries++;
      this.sendSignaling({ type: 'room:join', code: this.pendingJoinCode }, true);
      if (this.pendingJoinTries < 40) {
        this.pendingJoinTimer = window.setTimeout(attempt, 500);
      }
    };
    attempt();
  }

  /** Limpa o join pendente. `keepCode` mantém o código para reenvio imediato. */
  private clearPendingJoin(keepCode = false): void {
    if (this.pendingJoinTimer !== null) {
      clearTimeout(this.pendingJoinTimer);
      this.pendingJoinTimer = null;
    }
    this.pendingJoinTries = 0;
    if (!keepCode) this.pendingJoinCode = null;
  }

  public leaveRoom(): void {
    this.clearPendingJoin();
    this.inMatch = false;
    if (this.localHost) {
      this.teardownLocalHost(true);
    } else if (this.guestHostId || this.guestPc || this.guestUseRelay) {
      this.teardownGuestP2p(true);
    } else {
      this.sendSignaling({ type: 'room:leave' }, true);
    }
    this.restoreSignalingIdentity();
    this.lobbyHandlers.onRoomState?.(null);
  }

  public toggleReady(ready?: boolean): void {
    this.send({ type: 'room:ready', ready }, true);
  }

  /** Escolhe a vaga/equipe na sala LAN (duos/squad). */
  public setTeam(teamId: number): void {
    this.send({ type: 'room:team', teamId }, true);
  }

  public sendChat(text: string): void {
    this.send({ type: 'room:chat', text }, true);
  }

  public startRoomMatch(): void {
    if (this.localHost) {
      this.sendSignaling({ type: 'room:p2p_sync', status: 'IN_MATCH' }, true);
    }
    this.send({ type: 'room:start' }, true);
  }

  private restoreSignalingIdentity(): void {
    if (this.signalingPlayerId) {
      this.playerId = this.signalingPlayerId;
      this.lobbyHandlers.onConnectionChange?.(this.connected, this.playerId);
    }
    this.transport = this.signalingTransport;
    this.lobbyHandlers.onTransportChange?.(this.transport);
  }

  // ==================== HOST LOCAL: GERENCIAMENTO DE CONVIDADOS WEBRTC LAN ====================

  private teardownLocalHost(notifySignaling: boolean): void {
    if (notifySignaling && this.localHostCode) {
      this.sendSignaling({ type: 'room:leave' }, true);
    }
    for (const entry of this.hostPeers.values()) {
      this.disposeHostPeer(entry);
    }
    this.hostPeers.clear();
    if (this.localHostSelfSocket) {
      this.localHostSelfSocket.close();
      this.localHostSelfSocket = null;
    }
    if (this.localHost) {
      this.localHost.dispose();
      this.localHost = null;
    }
    this.localHostCode = null;
  }

  private disposeHostPeer(entry: HostPeerEntry): void {
    if (entry.fallbackTimer !== null) {
      clearTimeout(entry.fallbackTimer);
      entry.fallbackTimer = null;
    }
    try {
      entry.socket?.close?.();
    } catch {
      // noop
    }
    try {
      entry.relaySocket?.close();
    } catch {
      // noop
    }
    try {
      entry.reliable?.close();
    } catch {
      // noop
    }
    try {
      entry.fast?.close();
    } catch {
      // noop
    }
    try {
      entry.pc?.close();
    } catch {
      // noop
    }
  }

  private handleHostPeerJoined(peerId: string): void {
    if (!this.localHost || !peerId) return;
    const prev = this.hostPeers.get(peerId);
    if (prev) this.disposeHostPeer(prev);

    const entry: HostPeerEntry = {
      peerId,
      pc: null,
      reliable: null,
      fast: null,
      socket: null,
      relaySocket: null,
      fallbackTimer: null,
      attached: false,
    };
    this.hostPeers.set(peerId, entry);

    const attachRelayFallback = () => {
      if (!this.localHost || entry.attached || !this.hostPeers.has(peerId)) return;
      entry.attached = true;
      const relaySock = new LocalMemorySocket((rawData) => {
        try {
          this.sendSignaling({
            type: 'rtc:relay',
            targetId: peerId,
            payload: JSON.parse(rawData),
          });
        } catch {
          // noop
        }
      });
      entry.relaySocket = relaySock;
      entry.socket = relaySock;
      this.localHost.attachWebSocket(relaySock);
    };

    if (typeof RTCPeerConnection === 'undefined') {
      attachRelayFallback();
      return;
    }

    try {
      const pc = new RTCPeerConnection(RTC_ICE_CONFIG);
      entry.pc = pc;

      const reliable = pc.createDataChannel('zz_reliable', { ordered: true });
      const fast = pc.createDataChannel('zz_fast', { ordered: false, maxRetransmits: 0 });
      entry.reliable = reliable;
      entry.fast = fast;

      pc.onicecandidate = (evt) => {
        if (evt.candidate) {
          this.sendSignaling({
            type: 'rtc:ice',
            targetId: peerId,
            candidate: evt.candidate.toJSON ? evt.candidate.toJSON() : evt.candidate,
          });
        }
      };

      reliable.onopen = () => {
        if (!this.localHost || !this.hostPeers.has(peerId)) return;
        if (entry.fallbackTimer !== null) {
          clearTimeout(entry.fallbackTimer);
          entry.fallbackTimer = null;
        }
        if (entry.attached) return;
        entry.attached = true;
        const rtcSock = new WebRtcPeerSocket(reliable, fast);
        entry.socket = rtcSock;
        this.localHost.attachWebSocket(rtcSock);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          if (!entry.attached) {
            attachRelayFallback();
          }
        }
      };

      // Se o P2P direto não fechar em 3.5s (ex: firewall corporativo), ativa ponte Relay automaticamente
      entry.fallbackTimer = window.setTimeout(() => {
        if (!entry.attached) {
          attachRelayFallback();
        }
      }, 3500);

      void pc
        .createOffer()
        .then((offer) => pc.setLocalDescription(offer).then(() => offer))
        .then((offer) => {
          this.sendSignaling(
            {
              type: 'rtc:offer',
              targetId: peerId,
              sdp: offer,
            },
            true
          );
        })
        .catch(() => {
          attachRelayFallback();
        });
    } catch {
      attachRelayFallback();
    }
  }

  private handleHostPeerLeft(peerId: string): void {
    const entry = this.hostPeers.get(peerId);
    if (!entry) return;
    this.hostPeers.delete(peerId);
    this.disposeHostPeer(entry);
  }

  private handleHostAnswer(fromId: string, sdp: RTCSessionDescriptionInit): void {
    const entry = this.hostPeers.get(fromId);
    if (!entry?.pc) return;
    void entry.pc.setRemoteDescription(new RTCSessionDescription(sdp)).catch(() => {});
  }

  private handleHostIce(fromId: string, candidate: RTCIceCandidateInit): void {
    const entry = this.hostPeers.get(fromId);
    if (!entry?.pc) return;
    void entry.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }

  // ==================== CONVIDADO: CONEXÃO WEBRTC LAN UDP DIRETA COM HOST ====================

  private teardownGuestP2p(notifySignaling: boolean): void {
    if (this.guestFallbackTimer !== null) {
      clearTimeout(this.guestFallbackTimer);
      this.guestFallbackTimer = null;
    }
    if (this.p2pPingTimer !== null) {
      clearInterval(this.p2pPingTimer);
      this.p2pPingTimer = null;
    }
    if (notifySignaling) {
      if (this.guestReliable?.readyState === 'open') {
        try {
          this.guestReliable.send(JSON.stringify({ type: 'room:leave' }));
        } catch {
          // noop
        }
      }
      this.sendSignaling({ type: 'room:leave' }, true);
    }
    try {
      this.guestReliable?.close();
    } catch {
      // noop
    }
    try {
      this.guestFast?.close();
    } catch {
      // noop
    }
    try {
      this.guestPc?.close();
    } catch {
      // noop
    }
    this.guestReliable = null;
    this.guestFast = null;
    this.guestPc = null;
    this.guestHostId = null;
    this.guestRoomCode = null;
    this.guestUseRelay = false;
    this.guestJoinedP2p = false;
  }

  private handleGuestHostInfo(hostId: string, roomCode: string): void {
    this.teardownGuestP2p(false);
    this.guestHostId = hostId;
    this.guestRoomCode = roomCode;
    this.guestJoinedP2p = false;

    // Se em 3.8s o WebRTC direto não abrir, cai automaticamente para ponte Relay transparente
    this.guestFallbackTimer = window.setTimeout(() => {
      if (!this.guestJoinedP2p && this.guestHostId === hostId) {
        this.activateGuestRelay();
      }
    }, 3800);
  }

  private activateGuestRelay(): void {
    if (this.guestJoinedP2p || !this.guestHostId || !this.guestRoomCode) return;
    this.guestUseRelay = true;
    this.guestJoinedP2p = true;
    this.send(this.buildHelloPacket(), true);
    this.send({ type: 'room:join', code: this.guestRoomCode }, true);
  }

  private handleGuestOffer(fromId: string, sdp: RTCSessionDescriptionInit): void {
    if (typeof RTCPeerConnection === 'undefined') {
      this.activateGuestRelay();
      return;
    }
    if (this.guestHostId && this.guestHostId !== fromId) return;
    this.guestHostId = fromId;

    try {
      const pc = new RTCPeerConnection(RTC_ICE_CONFIG);
      this.guestPc = pc;

      pc.onicecandidate = (evt) => {
        if (evt.candidate) {
          this.sendSignaling({
            type: 'rtc:ice',
            targetId: fromId,
            candidate: evt.candidate.toJSON ? evt.candidate.toJSON() : evt.candidate,
          });
        }
      };

      pc.ondatachannel = (evt) => {
        const ch = evt.channel;
        if (ch.label === 'zz_fast') {
          this.guestFast = ch;
          ch.onmessage = (m) => this.handleGuestChannelData(m.data);
          return;
        }
        this.guestReliable = ch;
        ch.onmessage = (m) => this.handleGuestChannelData(m.data);
        ch.onopen = () => {
          if (this.guestFallbackTimer !== null) {
            clearTimeout(this.guestFallbackTimer);
            this.guestFallbackTimer = null;
          }
          this.guestUseRelay = false;
          this.guestJoinedP2p = true;
          this.transport = 'p2p_lan';
          this.hasMeasuredPing = false;
          this.lobbyHandlers.onTransportChange?.('p2p_lan');

          // Autentica e entra na sala diretamente no servidor local do Host!
          this.send(this.buildHelloPacket(), true);
          if (this.guestRoomCode) {
            this.send({ type: 'room:join', code: this.guestRoomCode }, true);
          }

          // Ping real direto P2P LAN via canal UDP rápido
          if (this.p2pPingTimer !== null) clearInterval(this.p2pPingTimer);
          this.sendP2pPing();
          this.p2pPingTimer = window.setInterval(() => this.sendP2pPing(), 1200);
        };
        ch.onclose = () => {
          if (this.guestReliable === ch) {
            this.guestReliable = null;
            if (this.p2pPingTimer !== null) {
              clearInterval(this.p2pPingTimer);
              this.p2pPingTimer = null;
            }
            this.guestHostId = null;
            this.guestRoomCode = null;
            this.guestJoinedP2p = false;
            this.guestUseRelay = false;
            this.inMatch = false;
            this.restoreSignalingIdentity();
            if (!this.closedByUser && !this.localHost) {
              this.lobbyHandlers.onRoomState?.(null);
              this.lobbyHandlers.onError?.('Conexão com o Host da sala caiu. Entre novamente na sala.');
            }
          }
        };
      };

      void pc
        .setRemoteDescription(new RTCSessionDescription(sdp))
        .then(() => pc.createAnswer())
        .then((answer) => pc.setLocalDescription(answer).then(() => answer))
        .then((answer) => {
          this.sendSignaling(
            {
              type: 'rtc:answer',
              targetId: fromId,
              sdp: answer,
            },
            true
          );
        })
        .catch(() => {
          this.activateGuestRelay();
        });
    } catch {
      this.activateGuestRelay();
    }
  }

  private handleGuestIce(fromId: string, candidate: RTCIceCandidateInit): void {
    if (!this.guestPc || (this.guestHostId && this.guestHostId !== fromId)) return;
    void this.guestPc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }

  private handleGuestChannelData(raw: unknown): void {
    try {
      const parsed = JSON.parse(typeof raw === 'string' ? raw : String(raw)) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        this.routeLocalRoomMessage(parsed);
      }
    } catch {
      // noop
    }
  }

  private sendP2pPing(): void {
    const ch =
      this.guestFast && this.guestFast.readyState === 'open'
        ? this.guestFast
        : this.guestReliable && this.guestReliable.readyState === 'open'
          ? this.guestReliable
          : null;
    if (!ch) return;
    try {
      ch.send(
        JSON.stringify({
          type: 'ping:client',
          ts: performance.now(),
          lastRttMs: this.pingMs,
        })
      );
    } catch {
      // noop
    }
  }

  // ==================== TRANSPORTE WEBSOCKET DIRETO (SINALIZAÇÃO / SERVIDOR LAN) ====================

  private startWebSocket(): void {
    if (this.closedByUser) return;
    this.stopWebSocket(false);
    this.stopSyncLoop();

    const wsUrl = buildWsUrl(this.getServerBaseUrl());
    if (!wsUrl || typeof WebSocket === 'undefined') {
      this.activateHttpFallback();
      return;
    }

    let opened = false;
    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      this.wsConnectTimer = window.setTimeout(() => {
        if (!opened && this.ws === ws) {
          try {
            ws.close();
          } catch {
            // noop
          }
          this.handleWsFailure();
        }
      }, 6000);

      ws.onopen = () => {
        if (this.ws !== ws || this.closedByUser) {
          ws.close();
          return;
        }
        opened = true;
        if (this.wsConnectTimer !== null) {
          clearTimeout(this.wsConnectTimer);
          this.wsConnectTimer = null;
        }
        this.wsFailures = 0;
        this.consecutiveFailures = 0;
        this.signalingTransport = 'ws';
        if (!this.localHost && !this.guestReliable) {
          this.transport = 'ws';
          this.lobbyHandlers.onTransportChange?.('ws');
        }

        ws.send(JSON.stringify(this.buildHelloPacket()));

        if (this.outbox.length > 0) {
          const queued = this.outbox.splice(0, this.outbox.length);
          for (let i = 0; i < queued.length; i++) {
            try {
              ws.send(JSON.stringify(queued[i]));
            } catch {
              // noop
            }
          }
        }

        this.sendWsPing();
        this.wsPingTimer = window.setInterval(() => this.sendWsPing(), 1800);
      };

      ws.onmessage = (evt) => {
        if (this.ws !== ws) return;
        try {
          const parsed = JSON.parse(String(evt.data)) as Record<string, unknown>;
          if (parsed && typeof parsed === 'object') {
            this.routeSignalingMessage(parsed);
          }
        } catch {
          // Ignora frame inválido
        }
      };

      ws.onerror = () => {
        // Tratado no onclose
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (this.wsConnectTimer !== null) {
          clearTimeout(this.wsConnectTimer);
          this.wsConnectTimer = null;
        }
        if (this.wsPingTimer !== null) {
          clearInterval(this.wsPingTimer);
          this.wsPingTimer = null;
        }
        if (this.closedByUser) return;

        if (this.connected && !this.localHost && !this.guestReliable) {
          this.connected = false;
          this.lobbyHandlers.onConnectionChange?.(false, this.playerId);
        }

        if (opened) {
          this.wsReconnectTimer = window.setTimeout(() => {
            if (!this.closedByUser) this.startWebSocket();
          }, 900);
        } else {
          this.handleWsFailure();
        }
      };
    } catch {
      this.handleWsFailure();
    }
  }

  private handleWsFailure(): void {
    if (this.closedByUser) return;
    this.wsFailures++;
    if (this.wsFailures >= 2) {
      this.activateHttpFallback();
    } else {
      this.wsReconnectTimer = window.setTimeout(() => {
        if (!this.closedByUser) this.startWebSocket();
      }, 650);
    }
  }

  private stopWebSocket(sendDisconnect: boolean): void {
    if (this.wsConnectTimer !== null) {
      clearTimeout(this.wsConnectTimer);
      this.wsConnectTimer = null;
    }
    if (this.wsPingTimer !== null) {
      clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
    if (this.wsReconnectTimer !== null) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      if (sendDisconnect && sock.readyState === WebSocket.OPEN) {
        try {
          sock.send(JSON.stringify({ type: 'session:disconnect' }));
        } catch {
          // noop
        }
      }
      try {
        sock.close();
      } catch {
        // noop
      }
    }
  }

  private sendWsPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    // Se estamos rodando em Host Local (0 ms) ou P2P LAN direto, não sobrescrevemos o ping com RTT da nuvem
    try {
      this.ws.send(
        JSON.stringify({
          type: 'ping:client',
          ts: performance.now(),
          lastRttMs: this.localHost ? 0 : this.pingMs,
        })
      );
    } catch {
      // noop
    }
  }

  private recordPingSample(sampleMs: number, fromDirectP2p = false): void {
    if (this.localHost) {
      this.pingMs = 0;
      this.lobbyHandlers.onPingUpdate?.(0);
      return;
    }
    if (!fromDirectP2p && this.transport === 'p2p_lan') {
      // Ignora pings do servidor de sinalização enquanto o P2P LAN direto está ativo
      return;
    }
    const clamped = Math.max(1, Math.min(999, Math.round(sampleMs)));
    if (!this.hasMeasuredPing) {
      this.pingMs = clamped;
      this.hasMeasuredPing = true;
    } else {
      this.pingMs = Math.max(1, Math.round(this.pingMs * 0.65 + clamped * 0.35));
    }
    this.lobbyHandlers.onPingUpdate?.(this.pingMs);
  }

  // ==================== FALLBACK HTTP /api/lan/sync ====================

  private activateHttpFallback(): void {
    if (this.closedByUser) return;
    this.stopWebSocket(false);
    this.signalingTransport = 'http';
    if (!this.localHost && !this.guestReliable) {
      this.transport = 'http';
      this.lobbyHandlers.onTransportChange?.('http');
    }
    this.sendSignaling(this.buildHelloPacket(), true);
    this.startSyncLoop();
  }

  private startSyncLoop(): void {
    this.stopSyncLoop();
    const step = () => {
      if (this.closedByUser || this.signalingTransport !== 'http') return;
      void this.performSync().finally(() => {
        if (this.closedByUser || this.signalingTransport !== 'http') return;
        const intervalMs = this.inMatch && !this.localHost && !this.guestReliable ? 33 : 280;
        this.syncTimer = window.setTimeout(step, intervalMs);
      });
    };
    step();

    const measureHttpPing = async () => {
      if (this.closedByUser || this.signalingTransport !== 'http') return;
      if (this.localHost || this.transport === 'p2p_lan') return;
      const base = this.getServerBaseUrl();
      const t0 = performance.now();
      try {
        const resp = await fetch(`${base}/api/ping`, { method: 'GET' });
        if (resp.ok) {
          this.recordPingSample(performance.now() - t0, false);
        }
      } catch {
        // noop
      }
    };
    void measureHttpPing();
    this.httpPingTimer = window.setInterval(() => void measureHttpPing(), 2500);
  }

  private stopSyncLoop(): void {
    if (this.syncTimer !== null) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.httpPingTimer !== null) {
      clearInterval(this.httpPingTimer);
      this.httpPingTimer = null;
    }
  }

  private triggerImmediateSync(): void {
    if (this.closedByUser || this.signalingTransport !== 'http') return;
    if (this.syncInFlight) {
      this.pendingImmediateFlush = true;
      return;
    }
    if (this.syncTimer !== null) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    void this.performSync().finally(() => {
      if (!this.closedByUser && this.signalingTransport === 'http' && this.syncTimer === null) {
        const intervalMs = this.inMatch && !this.localHost && !this.guestReliable ? 33 : 280;
        this.syncTimer = window.setTimeout(() => this.startSyncLoop(), intervalMs);
      }
    });
  }

  private async performSync(): Promise<void> {
    if (this.syncInFlight || this.closedByUser || this.signalingTransport !== 'http') return;
    this.syncInFlight = true;

    const batch = this.outbox.splice(0, this.outbox.length);
    const base = this.getServerBaseUrl();
    const startTs = performance.now();
    const ctrl = new AbortController();
    const timeoutId = window.setTimeout(() => ctrl.abort(), 3200);

    try {
      const resp = await fetch(`${base}/api/lan/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionId,
          playerName: this.playerName,
          ...this.buildAppearancePacket(),
          platform: isTouchDeviceDetected() ? 'mobile' : 'pc',
          rttMs: this.localHost ? 0 : this.pingMs,
          packets: batch,
        }),
        signal: ctrl.signal,
      });

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const data = (await resp.json()) as {
        sessionId?: string;
        playerId?: string;
        packets?: Array<Record<string, unknown>>;
      };

      if (!this.hasMeasuredPing && !this.localHost && this.transport !== 'p2p_lan') {
        this.recordPingSample(performance.now() - startTs, false);
      }

      const wasConnected = this.connected;
      if (data.sessionId) this.sessionId = data.sessionId;
      if (data.playerId) {
        this.signalingPlayerId = data.playerId;
        if (!this.localHost && !this.guestReliable && !this.guestUseRelay) {
          this.playerId = data.playerId;
        }
      }
      this.connected = true;
      this.consecutiveFailures = 0;

      if (!wasConnected) {
        this.lobbyHandlers.onConnectionChange?.(true, this.playerId);
      }

      if (Array.isArray(data.packets)) {
        for (let i = 0; i < data.packets.length; i++) {
          this.routeSignalingMessage(data.packets[i]);
        }
      }
    } catch {
      // Falha momentânea de rede não pode engolir o "entrar na sala": devolve os
      // pacotes críticos à fila para a próxima sincronização (estado é descartável).
      const critical = batch.filter(
        (p) => p.type !== 'player:state' && p.type !== 'ping:client'
      );
      if (critical.length > 0) this.outbox.unshift(...critical);
      this.consecutiveFailures++;
      if (this.consecutiveFailures >= 3 && !this.localHost && !this.guestReliable) {
        if (this.connected) {
          this.connected = false;
          this.lobbyHandlers.onConnectionChange?.(false, this.playerId);
        }
        if (this.customServerBaseUrl && this.consecutiveFailures === 3) {
          this.lobbyHandlers.onError?.(
            isCloudSignalingUrl(this.customServerBaseUrl)
              ? 'Sem conexão com o servidor online. Verifique sua internet.'
              : `Sem resposta do Host LAN em ${this.customServerBaseUrl}. Verifique se ambos os aparelhos estão no mesmo Wi-Fi.`
          );
        }
      }
    } finally {
      clearTimeout(timeoutId);
      this.syncInFlight = false;
      if (this.pendingImmediateFlush && !this.closedByUser && this.signalingTransport === 'http') {
        this.pendingImmediateFlush = false;
        queueMicrotask(() => this.triggerImmediateSync());
      }
    }
  }

  // ==================== ROTEAMENTO DE MENSAGENS ====================

  private routeSignalingMessage(msg: Record<string, unknown>): void {
    const type = String(msg.type || '');

    // 1. Eventos WebRTC / P2P de descoberta e sinalização
    if (type === 'rtc:peer_joined') {
      this.handleHostPeerJoined(String(msg.peerId || ''));
      return;
    }
    if (type === 'rtc:peer_left') {
      this.handleHostPeerLeft(String(msg.peerId || ''));
      return;
    }
    if (type === 'rtc:host_info') {
      this.handleGuestHostInfo(String(msg.hostId || ''), String(msg.roomCode || ''));
      return;
    }
    if (type === 'rtc:offer') {
      this.handleGuestOffer(String(msg.fromId || ''), msg.sdp as RTCSessionDescriptionInit);
      return;
    }
    if (type === 'rtc:answer') {
      this.handleHostAnswer(String(msg.fromId || ''), msg.sdp as RTCSessionDescriptionInit);
      return;
    }
    if (type === 'rtc:ice') {
      const fromId = String(msg.fromId || '');
      const cand = msg.candidate as RTCIceCandidateInit;
      if (this.localHost) {
        this.handleHostIce(fromId, cand);
      } else {
        this.handleGuestIce(fromId, cand);
      }
      return;
    }
    if (type === 'rtc:relay') {
      const fromId = String(msg.fromId || '');
      const inner = msg.payload as Record<string, unknown>;
      if (!inner || typeof inner !== 'object') return;
      if (this.localHost) {
        const entry = this.hostPeers.get(fromId);
        if (entry?.relaySocket) {
          entry.relaySocket.receiveFromClient(inner);
        }
      } else if (this.guestUseRelay && fromId === this.guestHostId) {
        this.routeLocalRoomMessage(inner);
      }
      return;
    }
    if (type === 'room:p2p_registered') {
      return;
    }

    if (type === 'welcome') {
      const sid = String(msg.playerId || '');
      this.signalingPlayerId = sid;
      if (typeof msg.sessionId === 'string') this.sessionId = msg.sessionId;
      this.connected = true;
      if (!this.localHost && !this.guestReliable && !this.guestUseRelay) {
        this.playerId = sid;
      }
      this.lobbyHandlers.onConnectionChange?.(true, this.playerId);
      if (Array.isArray(msg.rooms)) {
        this.lobbyHandlers.onRoomsList?.(msg.rooms as LanRoomSummary[]);
      }
      return;
    }

    if (type === 'ping:server') {
      const sent = Number(msg.ts);
      if (Number.isFinite(sent)) {
        this.recordPingSample(performance.now() - sent, false);
      }
      return;
    }

    if (type === 'rooms:list') {
      this.lobbyHandlers.onRoomsList?.((msg.rooms as LanRoomSummary[]) || []);
      return;
    }

    // Se estamos numa sala local/P2P, evita que mensagens duplicadas da sinalização sobrescrevam o estado local
    if (this.localHost || this.guestReliable || this.guestUseRelay) {
      if (type === 'error') {
        this.lobbyHandlers.onError?.(String(msg.message || 'Erro na Rede LAN'));
      }
      return;
    }

    this.routeGameMessage(msg, false);
  }

  private routeLocalRoomMessage(msg: Record<string, unknown>): void {
    const type = String(msg.type || '');
    if (type === 'welcome') {
      this.playerId = String(msg.playerId || '');
      this.connected = true;
      this.lobbyHandlers.onConnectionChange?.(true, this.playerId);
      return;
    }
    if (type === 'ping:server') {
      const sent = Number(msg.ts);
      if (Number.isFinite(sent)) {
        this.recordPingSample(performance.now() - sent, true);
      }
      return;
    }
    if (type === 'rooms:list') {
      return;
    }
    if (type === 'match:ended' && this.localHost) {
      this.sendSignaling({ type: 'room:p2p_sync', status: 'LOBBY' }, true);
    }
    this.routeGameMessage(msg, true);
  }

  private routeGameMessage(msg: Record<string, unknown>, _fromLocalOrP2p: boolean): void {
    const type = String(msg.type || '');
    switch (type) {
      case 'room:state': {
        const room = (msg.room as LanRoomState) || null;
        if (room) {
          const joined =
            Boolean(this.playerId) && Array.isArray(room.players)
              ? room.players.some((p) => p.id === this.playerId)
              : false;
          if (!joined && this.pendingJoinCode) {
            // Estado de uma sala em que ainda não entramos: não encerra a tentativa
            // de Entrar (era o que deixava o jogador preso no lobby).
            break;
          }
          this.clearPendingJoin();
        }
        if (room && room.status === 'LOBBY') {
          this.inMatch = false;
        }
        this.lobbyHandlers.onRoomState?.(room);
        break;
      }
      case 'chat:message':
        if (msg.message) {
          this.lobbyHandlers.onChatMessage?.(msg.message as LanChatMessage);
        }
        break;
      case 'error': {
        const message = String(msg.message || 'Erro na Rede LAN');
        // Sala ainda não registrada (host acabou de criar): mantém o reenvio automático.
        const retryable = message.includes('não encontrada') && this.pendingJoinTries < 40;
        if (!retryable) this.clearPendingJoin();
        this.lobbyHandlers.onError?.(message);
        break;
      }
      case 'match:started':
        this.inMatch = true;
        this.lobbyHandlers.onMatchStarted?.(msg as unknown as LanMatchStartPayload);
        break;
      case 'match:tick':
        this.inMatch = true;
        this.matchHandlers.onMatchTick?.(msg as unknown as LanMatchTickPayload);
        break;
      case 'player:fired':
        this.matchHandlers.onPlayerFired?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onPlayerFired']>>[0]
        );
        break;
      case 'player:damaged':
        this.matchHandlers.onPlayerDamaged?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onPlayerDamaged']>>[0]
        );
        break;
      case 'player:finishing':
        this.matchHandlers.onPlayerFinishing?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onPlayerFinishing']>>[0]
        );
        break;
      case 'player:finish:rejected':
        this.matchHandlers.onPlayerFinishRejected?.();
        break;
      case 'player:finishing:cancelled':
        this.matchHandlers.onPlayerFinishingCancelled?.(
          msg as unknown as Parameters<
            NonNullable<LanMatchHandlers['onPlayerFinishingCancelled']>
          >[0]
        );
        break;
      case 'hit:confirmed':
        this.matchHandlers.onHitConfirmed?.({
          targetId: String(msg.targetId || ''),
          damage: Number(msg.damage) || 0,
          headshot: Boolean(msg.headshot),
          killed: Boolean(msg.killed),
          creature: Boolean(msg.creature),
        });
        break;
      case 'loot:claimAck':
        this.matchHandlers.onLootClaimAck?.(String(msg.itemId || ''));
        break;
      case 'loot:claimed':
        this.matchHandlers.onLootClaimed?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onLootClaimed']>>[0]
        );
        break;
      case 'loot:dropped':
        this.matchHandlers.onLootDropped?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onLootDropped']>>[0]
        );
        break;
      case 'airdrop:spawn':
        this.matchHandlers.onAirdropSpawn?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onAirdropSpawn']>>[0]
        );
        break;
      case 'bot:died':
        this.matchHandlers.onBotDied?.({
          botId: String(msg.botId || ''),
          name: String(msg.name || 'Operador'),
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          z: Number(msg.z) || 0,
          weaponId: String(msg.weaponId || ''),
          cash: Number(msg.cash) || 0,
          killerName: String(msg.killerName || ''),
        });
        break;
      case 'boss:died':
        this.matchHandlers.onBossDied?.({
          bossId: String(msg.bossId || ''),
          species: String(msg.species || ''),
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          z: Number(msg.z) || 0,
        });
        break;
      case 'meat:drop':
        this.matchHandlers.onMeatDrop?.({
          id: String(msg.id || ''),
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          z: Number(msg.z) || 0,
        });
        break;
      case 'vehicle:entered': {
        const seatRaw = String(msg.seat || '');
        const seat =
          seatRaw === 'passenger2' || seatRaw === 'passenger3' || seatRaw === 'passenger'
            ? (seatRaw as 'passenger' | 'passenger2' | 'passenger3')
            : 'driver';
        this.matchHandlers.onVehicleEntered?.({
          vehicleId: String(msg.vehicleId || ''),
          seat,
        });
        break;
      }
      case 'vehicle:denied':
        this.matchHandlers.onVehicleDenied?.(String(msg.vehicleId || ''));
        break;
      case 'player:respawn':
        this.matchHandlers.onPlayerRespawn?.({
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          z: Number(msg.z) || 0,
          hp: Number(msg.hp) || 100,
          armor: Number(msg.armor) || 0,
        });
        break;
      case 'player:revived':
        this.matchHandlers.onPlayerRevived?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onPlayerRevived']>>[0]
        );
        break;
      case 'player:carried':
        this.matchHandlers.onPlayerCarried?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onPlayerCarried']>>[0]
        );
        break;
      case 'player:dropped':
        this.matchHandlers.onPlayerDropped?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onPlayerDropped']>>[0]
        );
        break;
      case 'player:carry:vehicle': {
        const seatRaw = String(msg.seat || 'passenger');
        const seat =
          seatRaw === 'passenger2' || seatRaw === 'passenger3'
            ? (seatRaw as 'passenger2' | 'passenger3')
            : 'passenger';
        this.matchHandlers.onCarryVehicle?.({
          targetId: String(msg.targetId || ''),
          carrierId: String(msg.carrierId || ''),
          vehicleId: String(msg.vehicleId || ''),
          seat,
          pauseMs: Number(msg.pauseMs) || 20000,
        });
        break;
      }
      case 'match:ping':
        this.matchHandlers.onMatchPing?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onMatchPing']>>[0]
        );
        break;
      case 'player:grenade':
        this.matchHandlers.onPlayerGrenade?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onPlayerGrenade']>>[0]
        );
        break;
      case 'ability:used':
        this.matchHandlers.onAbilityUsed?.({
          playerId: String(msg.playerId || ''),
          ability: String(msg.ability || ''),
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          z: Number(msg.z) || 0,
          yaw: Number(msg.yaw) || 0,
        });
        break;
      case 'player:ability:disabled':
        this.matchHandlers.onAbilityDisabled?.({
          durationMs: Number(msg.durationMs) || 4000,
        });
        break;
      case 'player:knockup':
        this.matchHandlers.onPlayerKnockUp?.({ vy: Number(msg.vy) || 29.5 });
        break;
      case 'killfeed:add':
        if (msg.entry) {
          this.matchHandlers.onKillfeed?.(msg.entry as KillFeedEntry);
        }
        break;
      case 'match:nuke':
        this.matchHandlers.onMatchNuke?.(
          msg as unknown as Parameters<NonNullable<LanMatchHandlers['onMatchNuke']>>[0]
        );
        break;
      case 'match:ended':
        this.inMatch = false;
        this.matchHandlers.onMatchEnded?.(
          msg as unknown as { winnerNames: string[]; winnerIds: string[] }
        );
        break;
    }
  }
}
