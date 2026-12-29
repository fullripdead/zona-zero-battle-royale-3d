import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { FullMapModal } from './components/FullMapModal';
import { GameHUD } from './components/GameHUD';
import { InventoryModal } from './components/InventoryModal';
import { ShopModal } from './components/ShopModal';
import { LobbyScreen } from './components/LobbyScreen';
import { MatchEndScreen } from './components/MatchEndScreen';
import { MobileApkModal } from './components/MobileApkModal';
import { MobileHudEditorModal } from './components/MobileHudEditorModal';
import { MobileTouchControls } from './components/MobileTouchControls';
import { PauseSettingsModal } from './components/PauseSettingsModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { LoadingScreen } from './components/LoadingScreen';
import { preloadGameBoot } from './game/assets/BootLoader';
import {
  DEFAULT_CUSTOM_CAMO,
  DEFAULT_CUSTOM_SKIN,
  GAS_PHASES,
  INITIAL_ZONE_RADIUS,
  getCareerAppearance,
  isTdmMode,
} from './game/constants';
import { TDM_ARENAS } from './game/world/TdmArenas';
import { GameEngine } from './game/GameEngine';
import {
  loadMobileHudLayout,
  MobileHudLayout,
  saveMobileHudLayout,
  shouldShowMobileControls,
} from './game/mobileHudConfig';
import {
  extractRoomCode,
  getRecentLanHosts,
  isCloudSignalingUrl,
  LanClient,
  LanDiscoveredPeer,
  LanTransportMode,
  PUBLIC_ONLINE_SERVER_URL,
  scanWifiLanForPeers,
} from './game/net/LanClient';
import { createDefaultInventory } from './game/systems/LootSystem';
import {
  loadCareer,
  loadSettings,
  sanitizePlayerName,
  saveCareer,
  saveSettings,
} from './game/systems/ProgressionSystem';
import {
  BotDifficulty,
  CareerProgression,
  GameMode,
  GameSettings,
  HudSnapshot,
  LanChatMessage,
  LanRoomState,
  LanRoomSummary,
} from './game/types';

// Servidor público usado automaticamente pelo app instalado (PC/Android) quando há internet.
const DEFAULT_ONLINE_SERVER_URL = PUBLIC_ONLINE_SERVER_URL;

const INITIAL_HUD: HudSnapshot = {
  phase: 'LOBBY',
  mode: 'solo',
  difficulty: 'normal',
  playersAlive: 150,
  totalPlayers: 150,
  kills: 0,
  damageDealt: 0,
  survivalTime: 0,
  health: 100,
  maxHealth: 100,
  armor: 100,
  maxArmor: 150,
  armorPlatesCount: 2,
  isDowned: false,
  bleedoutTimer: 18,
  stance: 'stand',
  isSprinting: false,
  isSliding: false,
  isDiving: false,
  isSupine: false,
  isVaulting: false,
  leanDir: 0,
  isAds: false,
  isThirdPerson: false,
  inVehicle: false,
  vehicleType: null,
  vehicleName: '',
  vehicleHp: 0,
  vehicleMaxHp: 100,
  vehicleSpeedKmh: 0,
  isReloading: false,
  reloadProgress: 0,
  isHealing: false,
  healingLabel: '',
  healingProgress: 0,
  healFlash: 0,
  speedBoostTimer: 0,
  cash: 0,
  uavTimer: 0,
  isInWater: false,
  isSwimming: false,
  grapple: {
    active: false,
    cooldown: 0,
    maxCooldown: 3.6,
    inRange: false,
    targetDistance: 0,
    targetIsTree: false,
  },
  activeWeapon: null,
  inventory: createDefaultInventory(),
  playerPos: { x: 0, y: 0, z: 0, yaw: 0 },
  altitude: 0,
  jumpWithSquad: true,
  zone: {
    phase: 1,
    totalPhases: GAS_PHASES.length,
    state: 'WAITING',
    timer: GAS_PHASES[0].waitSeconds,
    currentCenterX: 0,
    currentCenterZ: 0,
    currentRadius: INITIAL_ZONE_RADIUS,
    nextCenterX: 0,
    nextCenterZ: 0,
    nextRadius: GAS_PHASES[0].targetRadius,
    inGas: false,
    gasDps: GAS_PHASES[0].dps,
  },
  interactionPrompt: null,
  lootMenu: null,
  hitmarker: 'none',
  damageFlash: 0,
  damageDirectionAngle: null,
  flashbangAlpha: 0,
  killfeed: [],
  teammate: null,
  teammates: [],
  reviveProgress: null,
  beingRevivedProgress: null,
  pingPos: null,
  mapDots: [],
  planePos: null,
  fps: 60,
  debug: {
    frameTimeMs: 16.6,
    drawCalls: 0,
    triangles: 0,
    activeParticles: 0,
    visibleBots: 0,
    speedMs: 0,
    grounded: false,
    coyoteActive: false,
    quality: 'high',
    timeOfDay: 'afternoon',
  },
  pointerLocked: false,
  placement: 150,
  killerName: '',
  killerWeapon: '',
  xpEarned: null,
  nukeState: null,
  nukeVictory: false,
};

export default function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const lanClientRef = useRef<LanClient | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [bootProgress, setBootProgress] = useState(3);
  const [bootLabel, setBootLabel] = useState('Iniciando carregamento...');
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [career, setCareer] = useState<CareerProgression>(() => loadCareer());
  // Espelho sempre atual da carreira: o input do nick confirma no blur, e sem isto
  // o commit usaria o estado do render anterior (nick salvo ficava desatualizado).
  const careerRef = useRef<CareerProgression>(career);
  careerRef.current = career;
  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [mobileHudLayout, setMobileHudLayout] = useState<MobileHudLayout>(() =>
    loadMobileHudLayout()
  );
  const [hudEditorOpen, setHudEditorOpen] = useState(false);
  // Editor de HUD mobile em tela cheia: libera a área inteira para posicionar os botões.
  const openHudEditor = useCallback(() => {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    try {
      if (!document.fullscreenElement) {
        const req = el.requestFullscreen ?? el.webkitRequestFullscreen;
        Promise.resolve(req?.call(el)).catch(() => {});
      }
    } catch {
      // WebView/APK sem permissão de tela cheia: o editor já ocupa 100% da tela.
    }
    setHudEditorOpen(true);
  }, []);
  const closeHudEditor = useCallback(() => {
    setHudEditorOpen(false);
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
    } catch {
      // ignora
    }
  }, []);
  const [apkModalOpen, setApkModalOpen] = useState(false);
  const [mode, setMode] = useState<GameMode>('solo');
  const [tdmArenaId, setTdmArenaId] = useState<string>(TDM_ARENAS[0].id);
  const [difficulty, setDifficulty] = useState<BotDifficulty>('normal');
  const [lobbySettingsOpen, setLobbySettingsOpen] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  // Estado LAN
  const initialQuery = useRef(() => {
    const sp = new URLSearchParams(window.location.search);
    const sala = extractRoomCode(sp.get('sala') || '');
    const host = (sp.get('host') || '').trim();
    return { sala: sala.length === 4 ? sala : null, host: host || null };
  }).current();
  const pendingAutoJoinRef = useRef<string | null>(initialQuery.sala);
  // Verdadeiro quando o jogador saiu da sala de propósito: não entra sozinho de novo.
  const autoJoinCancelledRef = useRef(false);

  const [lanConnected, setLanConnected] = useState(false);
  const [lanTransport, setLanTransport] = useState<LanTransportMode>('ws');
  const [lanPlayerId, setLanPlayerId] = useState<string | null>(null);
  const [lanPingMs, setLanPingMs] = useState(0);
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [lanPeers, setLanPeers] = useState<LanDiscoveredPeer[]>([]);
  const [recentLanHosts, setRecentLanHosts] = useState<string[]>(() => getRecentLanHosts());
  const [lanServerUrl, setLanServerUrl] = useState<string>(() => window.location.origin);
  const [lanIsCustomServer, setLanIsCustomServer] = useState(false);
  const [lanRooms, setLanRooms] = useState<LanRoomSummary[]>([]);
  const [lanCurrentRoom, setLanCurrentRoom] = useState<LanRoomState | null>(null);
  const [lanChat, setLanChat] = useState<LanChatMessage[]>([]);
  const [lanError, setLanError] = useState<string | null>(null);
  const [lanScanning, setLanScanning] = useState(false);

  const lanUrlsRef = useRef<string[]>([]);
  const lanPeersRef = useRef<LanDiscoveredPeer[]>([]);
  const lanRoomsRef = useRef<LanRoomSummary[]>([]);
  lanUrlsRef.current = lanUrls;
  lanPeersRef.current = lanPeers;
  lanRoomsRef.current = lanRooms;

  // Modais controlados por teclas Tab / M / P em sincronia com GameEngine
  const [modalOpen, setModalOpen] = useState<'none' | 'inventory' | 'map' | 'pause' | 'shop'>('none');
  const phaseRef = useRef<HudSnapshot['phase']>('LOBBY');

  const refreshLanDiscovery = useCallback(() => {
    const client = lanClientRef.current;
    if (!client) return;
    client.refreshRooms();
    const base = client.getServerBaseUrl();
    setLanServerUrl(base);
    setLanIsCustomServer(client.isUsingCustomServer());
    setRecentLanHosts(getRecentLanHosts());
    fetch(`${base}/api/lan-info`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { urls?: string[]; peers?: LanDiscoveredPeer[]; rooms?: LanRoomSummary[] } | null) => {
        if (!data) return;
        if (Array.isArray(data.urls)) setLanUrls(data.urls);
        if (Array.isArray(data.peers)) {
          setLanPeers((prev) => {
            const freshByUrl = new Map<string, LanDiscoveredPeer>();
            for (const p of data.peers!) {
              freshByUrl.set(p.url.replace(/\/+$/, ''), p);
            }
            // Mantém peers descobertos recentemente no cliente que ainda não apareceram no UDP do servidor,
            // mas atualiza sempre os dados frescos retornados pelo servidor.
            for (const old of prev) {
              const norm = old.url.replace(/\/+$/, '');
              if (!freshByUrl.has(norm) && old.pingMs !== undefined) {
                freshByUrl.set(norm, old);
              }
            }
            return Array.from(freshByUrl.values());
          });
        }
        if (Array.isArray(data.rooms)) {
          setLanRooms(data.rooms);
        }
      })
      .catch(() => {});
  }, []);

  const handleScanWifiLan = useCallback(async () => {
    const client = lanClientRef.current;
    if (!client || lanScanning) return;
    setLanScanning(true);
    setLanError(null);
    try {
      const discovered = await scanWifiLanForPeers(client.getServerBaseUrl(), {
        knownLanUrls: lanUrlsRef.current,
        onPeerFound: (peer) => {
          setLanPeers((prev) => {
            const merged = new Map<string, LanDiscoveredPeer>();
            for (const p of prev) merged.set(p.url.replace(/\/+$/, ''), p);
            merged.set(peer.url.replace(/\/+$/, ''), peer);
            return Array.from(merged.values());
          });
        },
      });
      setLanPeers(discovered);
      const bestPeerWithRooms = discovered.find((p) => (p.rooms?.length || p.roomsCount) > 0);
      const currentServerHasRooms = lanRoomsRef.current.length > 0;
      // Conecta ao Host encontrado quando ainda não há conexão OU quando o servidor atual
      // (ex.: o próprio localhost do APK) não tem nenhuma sala — era o motivo de não entrar.
      if (discovered.length > 0 && (!client.connected || (!currentServerHasRooms && bestPeerWithRooms))) {
        const withRooms = bestPeerWithRooms || discovered[0];
        if (withRooms && client.connectToServer(withRooms.url)) {
          setLanServerUrl(client.getServerBaseUrl());
          setLanIsCustomServer(client.isUsingCustomServer());
          setRecentLanHosts(getRecentLanHosts());
        }
      } else {
        refreshLanDiscovery();
      }
    } finally {
      setLanScanning(false);
    }
  }, [lanScanning, refreshLanDiscovery]);

  const handleSmartJoinRoom = useCallback(
    async (codeOrInput: string, targetHostUrl?: string) => {
      const client = lanClientRef.current;
      if (!client) return;
      setLanError(null);
      const raw = (codeOrInput || '').trim();
      if (!raw) return;

      // Endereço explícito (IP#CODE) ou host alvo já conhecido
      if (raw.includes('#') || targetHostUrl) {
        client.joinRoom(raw, targetHostUrl);
        setLanServerUrl(client.getServerBaseUrl());
        setLanIsCustomServer(client.isUsingCustomServer());
        setRecentLanHosts(getRecentLanHosts());
        return;
      }

      const code = extractRoomCode(raw);
      if (code.length !== 4) {
        client.joinRoom(raw);
        return;
      }

      // 1. Verifica se a sala está no servidor atual
      if (lanRoomsRef.current.some((r) => r.code === code)) {
        client.joinRoom(code);
        return;
      }

      // 2. Verifica nos peers já descobertos na rede LAN
      for (const peer of lanPeersRef.current) {
        if (peer.rooms?.some((r) => r.code === code)) {
          client.joinRoom(code, peer.url);
          setLanServerUrl(client.getServerBaseUrl());
          setLanIsCustomServer(client.isUsingCustomServer());
          setRecentLanHosts(getRecentLanHosts());
          return;
        }
      }

      // 3. Não encontrou localmente ainda: faz uma busca rápida na LAN para localizar automaticamente o Host dono do código!
      setLanScanning(true);
      try {
        const discovered = await scanWifiLanForPeers(client.getServerBaseUrl(), {
          knownLanUrls: lanUrlsRef.current,
        });
        if (discovered.length > 0) {
          setLanPeers(discovered);
          for (const peer of discovered) {
            if (peer.rooms?.some((r) => r.code === code)) {
              client.joinRoom(code, peer.url);
              setLanServerUrl(client.getServerBaseUrl());
              setLanIsCustomServer(client.isUsingCustomServer());
              setRecentLanHosts(getRecentLanHosts());
              return;
            }
          }
        }
      } finally {
        setLanScanning(false);
      }

      // Tenta entrar no servidor atual como fallback (mostrará mensagem clara caso não exista)
      client.joinRoom(code);
    },
    []
  );

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let cancelled = false;
    let engine: GameEngine | null = null;
    let client: LanClient | null = null;
    let onKey: ((e: KeyboardEvent) => void) | null = null;
    let onlineRetryTimer: number | null = null;

    const boot = async () => {
      try {
        await preloadGameBoot((percent, label) => {
          if (!cancelled) {
            setBootProgress(percent);
            setBootLabel(label);
          }
        });
      } catch (error) {
        console.warn('[Boot] Pré-carregamento falhou; seguindo para o motor:', error);
      }
      if (cancelled) return;

      // Deixa a tela de loading pintar o progresso antes do build síncrono do mundo.
      setBootProgress(96);
      setBootLabel('Construindo mundo, colisores e iluminação...');
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (cancelled || !canvasHostRef.current) return;

      let engineInstance: GameEngine;
      try {
        engineInstance = new GameEngine(
      host,
      (snap) => {
        const phaseChanged = phaseRef.current !== snap.phase;
        phaseRef.current = snap.phase;
        // Atualizações do HUD durante a partida são "transições" do React: podem ser
        // interrompidas, então um re-render pesado do HUD nunca trava o loop 3D.
        if (phaseChanged || snap.phase === 'VICTORY' || snap.phase === 'ELIMINATED') {
          setHud(snap);
        } else {
          startTransition(() => setHud(snap));
        }
        if (snap.modalOpen) setModalOpen(snap.modalOpen);
        if (snap.phase === 'VICTORY' || snap.phase === 'ELIMINATED') {
          setCareer(loadCareer());
          setModalOpen('none');
        }
      },
      (lost) => setContextLost(lost)
      );
      } catch (error) {
        console.error('[Boot] Falha ao criar o motor do jogo:', error);
        if (!cancelled) setBootError('Não foi possível iniciar o motor 3D. Recarregue a página.');
        return;
      }
      engine = engineInstance;
      engineRef.current = engineInstance;
      engineInstance.audio.startMenuMusic();
      // Hook de perfilamento: disponível apenas no servidor de desenvolvimento.
      if (import.meta.env.DEV) {
        (window as unknown as Record<string, unknown>).__zz = engineInstance;
      }

      // Cliente WebSocket LAN
      const lan = new LanClient();
      client = lan;
      lanClientRef.current = lan;
      if (import.meta.env.DEV) {
        (window as unknown as Record<string, unknown>).__zzLan = lan;
      }
      lan.setLobbyHandlers({
      onConnectionChange: (conn, pid) => {
        setLanConnected(conn);
        setLanPlayerId(pid);
        if (conn) {
          setLanError(null);
          if (pendingAutoJoinRef.current) {
            const code = pendingAutoJoinRef.current;
            pendingAutoJoinRef.current = null;
            lan.joinRoom(code);
          } else if (
            !autoJoinCancelledRef.current &&
            !initialQuery.host &&
            isCloudSignalingUrl(lan.getServerBaseUrl())
          ) {
            // Plug and play: no servidor online, entra na sala pública sozinho.
            lan.autoJoinPublicRoom();
          }
        }
      },
      onTransportChange: (mode) => setLanTransport(mode),
      onPingUpdate: (ms) => setLanPingMs(ms),
      onRoomsList: (list) => setLanRooms(list),
      onRoomState: (rm) => {
        setLanCurrentRoom(rm);
        setLanError(null);
        if (!rm) setLanChat([]);
      },
      onChatMessage: (msg) => {
        setLanChat((prev) => [...prev.slice(-39), msg]);
      },
      onError: (msg) => {
        setLanError(msg);
      },
      onMatchStarted: (payload) => {
        setModalOpen('none');
        setLanError(null);
                  engineRef.current?.startLanMatch(lan, payload);
      },
    });
    const initialCareer = loadCareer();
    if (initialQuery.host) {
      pendingAutoJoinRef.current = null;
      lan.connectToServer(initialQuery.host, initialQuery.sala || undefined);
      setLanServerUrl(lan.getServerBaseUrl());
      setLanIsCustomServer(lan.isUsingCustomServer());
    } else {
      // App instalado (PC/Android) rodando em localhost: se houver internet, usa o servidor
      // público sozinho. Sem internet, fica no servidor local (LAN offline).
      const localShell =
        !import.meta.env.DEV &&
        !isCloudSignalingUrl(window.location.origin) &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false;
      const pingOnlineServer = async (timeoutMs: number): Promise<boolean> => {
        try {
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
          const resp = await fetch(`${DEFAULT_ONLINE_SERVER_URL}/api/ping`, {
            signal: ctrl.signal,
            cache: 'no-store',
          });
          clearTimeout(timer);
          return resp.ok;
        } catch {
          return false;
        }
      };

      const switchToOnlineServer = (): void => {
        if (!lan.setServerBase(DEFAULT_ONLINE_SERVER_URL)) return;
        lan.connectToServer(DEFAULT_ONLINE_SERVER_URL);
        setLanServerUrl(lan.getServerBaseUrl());
        setLanIsCustomServer(lan.isUsingCustomServer());
        setLanError(null);
      };

      if (localShell) {
        // Primeira tentativa rápida para o jogo abrir sem espera.
        let online = false;
        if (!cancelled) online = await pingOnlineServer(2500);
        if (online && !cancelled) {
          lan.setServerBase(DEFAULT_ONLINE_SERVER_URL);
          setLanServerUrl(lan.getServerBaseUrl());
          setLanIsCustomServer(lan.isUsingCustomServer());
        } else if (!cancelled) {
          // Rede lenta ou servidor acordando: abre no servidor local e continua tentando
          // em segundo plano. Quando o servidor responder, entra na sala pública sozinho.
          let attempts = 0;
          const retryOnline = async (): Promise<void> => {
            onlineRetryTimer = null;
            if (cancelled || lanClientRef.current !== lan) return;
            if (autoJoinCancelledRef.current) return;
            if (lan.getServerBaseUrl() !== window.location.origin) return;
            if (phaseRef.current !== 'LOBBY') return;
            attempts++;
            const onlineOk =
              (typeof navigator === 'undefined' || navigator.onLine !== false) &&
              (await pingOnlineServer(6000));
            if (cancelled || lanClientRef.current !== lan) return;
            if (autoJoinCancelledRef.current || lan.getServerBaseUrl() !== window.location.origin) return;
            if (phaseRef.current !== 'LOBBY') return;
            if (onlineOk) {
              switchToOnlineServer();
              return;
            }
            if (attempts < 20) {
              onlineRetryTimer = window.setTimeout(() => void retryOnline(), 4000);
            }
          };
          onlineRetryTimer = window.setTimeout(() => void retryOnline(), 3000);
        }
      }
      const initialLook = getCareerAppearance(initialCareer);
      lan.connect(
        initialCareer.playerName,
        initialLook.skinId,
        initialLook.camoId,
        initialLook.customSkin,
        initialLook.customCamo
      );
    }
    refreshLanDiscovery();

    onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'F3') {
        e.preventDefault();
        setSettings((prev) => {
          const next = { ...prev, debugPanel: !prev.debugPanel };
          saveSettings(next);
          engineRef.current?.applySettings(next);
          return next;
        });
        return;
      }

      const ph = phaseRef.current;
      const active = ph === 'PLANE' || ph === 'SKYDIVE' || ph === 'PARACHUTE' || ph === 'GROUND';
      if (!active) return;

      if (e.code === 'Tab') {
        e.preventDefault();
        setModalOpen((prev) => (prev === 'inventory' ? 'none' : 'inventory'));
      } else if (e.code === 'KeyM') {
        setModalOpen((prev) => (prev === 'map' ? 'none' : 'map'));
      } else if (e.code === 'KeyP') {
        setModalOpen((prev) => (prev === 'pause' ? 'none' : 'pause'));
      }
    };
    window.addEventListener('keydown', onKey);

      setBootProgress(100);
      setBootLabel('Pronto!');
      setBooted(true);
    };
    void boot();

    return () => {
      cancelled = true;
      if (onlineRetryTimer !== null) window.clearTimeout(onlineRetryTimer);
      if (onKey) window.removeEventListener('keydown', onKey);
      client?.disconnect();
      engine?.dispose();
      engineRef.current = null;
      lanClientRef.current = null;
    };
  }, []);

  const handleUpdateSettings = (next: GameSettings) => {
    setSettings(next);
    saveSettings(next);
    engineRef.current?.applySettings(next);
  };

  const handleProfileImported = () => {
    const nextSettings = loadSettings();
    setSettings(nextSettings);
    engineRef.current?.applySettings(nextSettings);
    const nextCareer = loadCareer();
    setCareer(nextCareer);
    engineRef.current?.setLobbyAppearance(nextCareer.selectedSkinId, nextCareer.selectedCamoId);
    setMobileHudLayout(loadMobileHudLayout());
  };

  const handleUpdateCareer = (next: CareerProgression) => {
    setCareer(next);
    saveCareer(next);
    engineRef.current?.setLobbyAppearance(next.selectedSkinId, next.selectedCamoId);
    const look = getCareerAppearance(next);
    lanClientRef.current?.sendHello(
      next.playerName,
      look.skinId,
      look.camoId,
      look.customSkin,
      look.customCamo
    );
  };

  const handleChangeCustomSkin = (patch: { primary?: string; secondary?: string; accent?: string }) => {
    const base = careerRef.current;
    handleUpdateCareer({
      ...base,
      customSkinPrimary: patch.primary ?? base.customSkinPrimary ?? DEFAULT_CUSTOM_SKIN.primary,
      customSkinSecondary: patch.secondary ?? base.customSkinSecondary ?? DEFAULT_CUSTOM_SKIN.secondary,
      customSkinAccent: patch.accent ?? base.customSkinAccent ?? DEFAULT_CUSTOM_SKIN.accent,
    });
  };

  const handleChangeCustomCamo = (patch: { color?: string; metalness?: number; roughness?: number }) => {
    const base = careerRef.current;
    handleUpdateCareer({
      ...base,
      customCamoColor: patch.color ?? base.customCamoColor ?? DEFAULT_CUSTOM_CAMO.color,
      customCamoMetalness: patch.metalness ?? base.customCamoMetalness ?? DEFAULT_CUSTOM_CAMO.metalness,
      customCamoRoughness: patch.roughness ?? base.customCamoRoughness ?? DEFAULT_CUSTOM_CAMO.roughness,
    });
  };

  // Digitação do nick: guarda o texto cru (até 18) para não atrapalhar o usuário.
  const handleChangeName = (name: string) => {
    const next = { ...careerRef.current, playerName: name.slice(0, 18) };
    careerRef.current = next;
    setCareer(next);
    // Persiste já na digitação (o save normaliza espaços), para o nick nunca se perder.
    saveCareer(next);
    engineRef.current?.setLobbyPlayerName(next.playerName);
  };

  // Confirmação do nick (blur/Enter): valida, salva e avisa o servidor LAN.
  const handleCommitName = () => {
    const base = careerRef.current;
    const next = { ...base, playerName: sanitizePlayerName(base.playerName) };
    careerRef.current = next;
    setCareer(next);
    saveCareer(next);
    engineRef.current?.setLobbyPlayerName(next.playerName);
    const look = getCareerAppearance(next);
    lanClientRef.current?.sendHello(
      next.playerName,
      look.skinId,
      look.camoId,
      look.customSkin,
      look.customCamo
    );
  };

  const handlePlay = () => {
    // Garante que o nick entrou no servidor online antes de entrar em combate.
    const base = careerRef.current;
    const name = sanitizePlayerName(base.playerName);
    if (name !== base.playerName) {
      const next = { ...base, playerName: name };
      careerRef.current = next;
      setCareer(next);
      saveCareer(next);
    }
    const look = getCareerAppearance(base);
    lanClientRef.current?.sendHello(name, look.skinId, look.camoId, look.customSkin, look.customCamo);
    setModalOpen('none');
    if (isTdmMode(mode)) {
      engineRef.current?.startTdmMatch(mode, tdmArenaId, difficulty);
    } else {
      engineRef.current?.startMatch(mode, difficulty);
    }
  };

  const closeModals = () => {
    setModalOpen('none');
    engineRef.current?.setModals({ inventoryOpen: false, mapOpen: false, paused: false, shopOpen: false });
  };

  const inActiveMatch =
    hud.phase === 'PLANE' ||
    hud.phase === 'SKYDIVE' ||
    hud.phase === 'PARACHUTE' ||
    hud.phase === 'GROUND';

  const isMobileTouchActive = shouldShowMobileControls(settings);

  return (
    <div className="relative h-[100dvh] w-[100dvw] overflow-hidden bg-[#090B0E]">
      {/* Container isolado para o WebGL Canvas */}
      <div ref={canvasHostRef} className="h-full w-full" />

      {!booted && !bootError && <LoadingScreen progress={bootProgress} label={bootLabel} />}
      {!booted && bootError && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#090B0E] p-6 text-center text-sm text-zinc-200">
          <div>
            <p className="font-semibold text-red-300">{bootError}</p>
            <button
              type="button"
              className="mt-3 rounded border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-zinc-100 hover:bg-white/20"
              onClick={() => window.location.reload()}
            >
              Recarregar
            </button>
          </div>
        </div>
      )}

      {!booted && !bootError && <LoadingScreen progress={bootProgress} label={bootLabel} />}
      {!booted && bootError && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#090B0E] p-6 text-center text-sm text-zinc-200">
          <div>
            <p className="font-semibold text-red-300">{bootError}</p>
            <button
              type="button"
              className="mt-3 rounded border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-zinc-100 hover:bg-white/20"
              onClick={() => window.location.reload()}
            >
              Recarregar
            </button>
          </div>
        </div>
      )}

      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 text-sm text-zinc-200">
          Contexto WebGL restaurando...
        </div>
      )}

      {hud.phase === 'KILLCAM' && (
        <div className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex flex-col items-center gap-1">
          <div className="rounded-md border border-red-500/50 bg-black/80 px-4 py-1.5 text-center text-[11px] font-semibold uppercase tracking-[0.18em] text-red-200">
            Eliminado por {hud.killCam?.killerName || 'desconhecido'}
          </div>
          <div className="rounded bg-black/60 px-3 py-1 text-[10px] font-medium uppercase tracking-widest text-zinc-300">
            {hud.killCam?.weaponName || 'Câmera de morte'}
          </div>
        </div>
      )}

      {hud.phase === 'SPECTATING' && (
        <div className="pointer-events-none fixed inset-x-0 top-14 z-40 flex flex-col items-center gap-1">
          <div className="rounded-md border border-sky-400/40 bg-slate-950/80 px-4 py-1.5 text-center text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-200">
            Espectando: {hud.spectating?.targetName || 'aliado'}
          </div>
          <div className="rounded bg-slate-950/60 px-3 py-1 text-[10px] font-medium uppercase tracking-widest text-zinc-300">
            {hud.spectating && hud.spectating.targetsAlive > 0
              ? hud.lanConnected
                ? 'Aguarde ser reanimado pelo aliado'
                : `Seu aliado compra seu retorno com R$ ${(hud.spectating.reviveCost ?? 1500).toLocaleString()} (ele tem R$ ${(hud.spectating.allyCash ?? 0).toLocaleString()})`
              : 'Sem aliados vivos'}
          </div>
          <div className="pointer-events-auto mt-2 flex flex-wrap items-center justify-center gap-2">
            {hud.lanConnected && (
              <>
                <button
                  className="rounded border border-white/20 bg-black/70 px-3 py-1 text-[10px] font-semibold uppercase tracking-widest text-zinc-200 hover:bg-black/90"
                  onClick={() => {
                    engineRef.current?.returnToLobby();
                  }}
                >
                  Ficar na sala
                </button>
                <button
                  className="rounded border border-amber-400/40 bg-amber-900/60 px-3 py-1 text-[10px] font-semibold uppercase tracking-widest text-amber-200 hover:bg-amber-900/80"
                  onClick={() => {
                    if (hud.lanRoomCode) lanClientRef.current?.toggleReady(true);
                    engineRef.current?.returnToLobby();
                  }}
                >
                  Pronto pra outra
                </button>
              </>
            )}
            <button
              className="rounded border border-white/20 bg-black/70 px-3 py-1 text-[10px] font-semibold uppercase tracking-widest text-zinc-200 hover:bg-black/90"
              onClick={() => {
                lanClientRef.current?.leaveRoom();
                engineRef.current?.returnToLobby();
              }}
            >
              Sair da partida
            </button>
          </div>
        </div>
      )}

      {hud.phase === 'LOBBY' && (
        <LobbyScreen
          career={career}
          mode={mode}
          tdmArenaId={tdmArenaId}
          tdmArenas={TDM_ARENAS.map((a) => ({ id: a.id, name: a.name, tagline: a.tagline }))}
          onChangeTdmArena={setTdmArenaId}
          difficulty={difficulty}
          initialTab={
            lanCurrentRoom || initialQuery.sala || initialQuery.host ? 'lan' : 'deploy'
          }
          onChangeMode={setMode}
          onChangeDifficulty={setDifficulty}
          onSelectSkin={(skinId) => handleUpdateCareer({ ...careerRef.current, selectedSkinId: skinId })}
          onSelectCamo={(camoId) => handleUpdateCareer({ ...careerRef.current, selectedCamoId: camoId })}
          onChangeCustomSkin={handleChangeCustomSkin}
          onChangeCustomCamo={handleChangeCustomCamo}
          onChangeName={handleChangeName}
          onCommitName={handleCommitName}
          onOpenSettings={() => {
            engineRef.current?.audio.startMenuMusic();
            setLobbySettingsOpen(true);
          }}
          onOpenMobileApk={() => setApkModalOpen(true)}
          onPlay={handlePlay}
          lan={{
            connected: lanConnected,
            transport: lanTransport,
            playerId: lanPlayerId,
            pingMs: lanPingMs,
            urls: lanUrls,
            peers: lanPeers,
            recentHosts: recentLanHosts,
            serverUrl: lanServerUrl,
            isCustomServer: lanIsCustomServer,
            rooms: lanRooms,
            currentRoom: lanCurrentRoom,
            chatMessages: lanChat,
            errorMsg: lanError,
            scanningLan: lanScanning,
            onRefreshRooms: refreshLanDiscovery,
            onScanWifiLan: handleScanWifiLan,
            onConnectServer: (url) => {
              setLanError(null);
              if (url && isCloudSignalingUrl(url)) autoJoinCancelledRef.current = false;
              if (lanClientRef.current?.connectToServer(url)) {
                setLanServerUrl(lanClientRef.current.getServerBaseUrl());
                setLanIsCustomServer(lanClientRef.current.isUsingCustomServer());
                setRecentLanHosts(getRecentLanHosts());
                setTimeout(refreshLanDiscovery, 250);
              }
            },
            onCreateRoom: (opts) => lanClientRef.current?.createRoom(opts),
            onJoinRoom: (code, targetHostUrl) => void handleSmartJoinRoom(code, targetHostUrl),
            onLeaveRoom: () => {
              autoJoinCancelledRef.current = true;
              lanClientRef.current?.leaveRoom();
            },
            onToggleReady: () => lanClientRef.current?.toggleReady(),
            onSelectTeam: (teamId) => lanClientRef.current?.setTeam(teamId),
            onSendChat: (text) => lanClientRef.current?.sendChat(text),
            onStartMatch: () => lanClientRef.current?.startRoomMatch(),
          }}
        />
      )}

      {hud.phase === 'LOBBY' && lobbySettingsOpen && (
        <PauseSettingsModal
          settings={settings}
          inMatch={false}
          onUpdateSettings={handleUpdateSettings}
          onProfileImported={handleProfileImported}
          onOpenHudEditor={() => {
            setLobbySettingsOpen(false);
            openHudEditor();
          }}
          onClose={() => setLobbySettingsOpen(false)}
        />
      )}

      {inActiveMatch && (
        <GameHUD
          hud={hud}
          showFps={settings.showFps}
          debugPanel={settings.debugPanel}
          mobileTouchActive={isMobileTouchActive}
          onLootPick={(entryId) => engineRef.current?.lootFromUi(entryId)}
          onToggleJumpWithSquad={() => engineRef.current?.toggleJumpWithSquad()}
          onSelectJumpSquadMate={(id) => engineRef.current?.setSquadJumpTarget(id)}
          onRequestPointerLock={() => engineRef.current?.requestPointerLock()}
          onOpenPause={() => {
            setModalOpen('pause');
            engineRef.current?.setModals({ paused: true });
          }}
        />
      )}

      {inActiveMatch &&
        isMobileTouchActive &&
        modalOpen === 'none' &&
        !hudEditorOpen &&
        !apkModalOpen && (
          <MobileTouchControls
            hud={hud}
            layout={mobileHudLayout}
            settings={settings}
            handlers={{
              onMove: (x, y, sprinting) => engineRef.current?.setMobileMove(x, y, sprinting),
              onLookDelta: (dx, dy) => engineRef.current?.applyTouchLook(dx, dy),
              onGyroDelta: (dx, dy, invertX, invertY) => engineRef.current?.addGyroDelta?.(dx, dy, invertX, invertY),
              onFireChange: (firing) => engineRef.current?.setMobileFire(firing),
              onToggleAds: () => engineRef.current?.toggleMobileAds(),
              onSetAds: (ads) => engineRef.current?.setMobileAds(ads),
              onJump: () => engineRef.current?.triggerMobileJump(),
              onCrouchSlide: () => engineRef.current?.triggerMobileCrouchSlide(),
              onProneDive: () => engineRef.current?.triggerMobileProneDive(),
              onCarryAlly: () => engineRef.current?.triggerMobileCarryAlly(),
              onReload: () => engineRef.current?.triggerMobileReload(),
              onGrapple: () => engineRef.current?.triggerMobileGrapple(),
              onFinishMove: () => engineRef.current?.triggerMobileFinishing(),
              onInteract: () => engineRef.current?.triggerMobileInteract(),
              onToggleJumpWithSquad: () => engineRef.current?.toggleJumpWithSquad(),
              onSelectJumpSquadMate: (id) => engineRef.current?.setSquadJumpTarget(id),
              onLootPick: (entryId) => engineRef.current?.lootFromUi(entryId),
              onVehicleEnterExit: () => engineRef.current?.triggerMobileVehicleEnterExit(),
              onVehicleSwitchSeat: () => engineRef.current?.triggerMobileVehicleSwitchSeat(),
              onPing: () => engineRef.current?.triggerMobilePing(),
              onThrowGrenade: () => engineRef.current?.triggerMobileThrowGrenade(),
              onCycleGrenade: () => engineRef.current?.triggerMobileCycleGrenade(),
              onSelectWeapon: (s) => engineRef.current?.selectWeaponSlot(s),
              onQuickHeal: (k) => engineRef.current?.triggerMobileQuickHeal(k),
              onBossAbility: () => engineRef.current?.triggerMobileBossAbility(),
              onOpenInventory: () => {
                setModalOpen('inventory');
                engineRef.current?.setModals({ inventoryOpen: true });
              },
              onOpenMap: () => {
                setModalOpen('map');
                engineRef.current?.setModals({ mapOpen: true });
              },
              onOpenPause: () => {
                setModalOpen('pause');
                engineRef.current?.setModals({ paused: true });
              },
              onOpenHudEditor: openHudEditor,
              onLean: (dir) => engineRef.current?.triggerMobileLean(dir),
              onVehicleControl: (patch) => engineRef.current?.setMobileVehicleControls(patch),
            }}
          />
        )}

      {inActiveMatch && modalOpen === 'map' && (
        <FullMapModal
          hud={hud}
          onPing={(x, z) => engineRef.current?.setMapPing(x, z)}
          onClose={closeModals}
        />
      )}

      {inActiveMatch && modalOpen === 'inventory' && (
        <InventoryModal
          hud={hud}
          onSelectSlot={(s) => engineRef.current?.selectWeaponSlot(s)}
          onSwapWeaponSlots={() =>
            engineRef.current?.swapWeaponSlots() ?? { ok: false, msg: 'Motor indisponível.' }
          }
          onDropWeapon={(slot) =>
            engineRef.current?.dropWeaponFromSlot(slot) ?? { ok: false, msg: 'Motor indisponível.' }
          }
          onTransferAttachment={(slot, att) => engineRef.current?.transferAttachment(slot, att)}
          onDropAttachment={(slot, att) =>
            engineRef.current?.dropAttachmentFromSlot(slot, att) ?? {
              ok: false,
              msg: 'Motor indisponível.',
            }
          }
          onUseConsumable={(c) => engineRef.current?.useConsumableFromUI(c)}
          onDropConsumable={(c) =>
            engineRef.current?.dropConsumableFromInventory(c, 1) ?? {
              ok: false,
              msg: 'Motor indisponível.',
            }
          }
          onSelectGrenade={(g) => engineRef.current?.selectGrenadeType(g)}
          onDropGrenade={(g) =>
            engineRef.current?.dropGrenadeFromInventory(g, 1) ?? {
              ok: false,
              msg: 'Motor indisponível.',
            }
          }
          onDropAmmo={(a, amt) =>
            engineRef.current?.dropAmmoFromInventory(a, amt) ?? {
              ok: false,
              msg: 'Motor indisponível.',
            }
          }
          onDropCash={(amt) =>
            engineRef.current?.dropCashFromInventory(amt) ?? {
              ok: false,
              msg: 'Motor indisponível.',
            }
          }
          onBuyShopItem={(item) =>
            engineRef.current?.buyFromShop(item) ?? { ok: false, msg: 'Motor indisponível.' }
          }
          onBuyStockItem={(shopId, itemId) =>
            engineRef.current?.buyShopStockItem(shopId, itemId) ?? {
              ok: false,
              msg: 'Motor indisponível.',
            }
          }
          onClose={closeModals}
        />
      )}

      {inActiveMatch && modalOpen === 'shop' && (
        <ShopModal
          hud={hud}
          onBuyShopItem={(item) =>
            engineRef.current?.buyFromShop(item) ?? { ok: false, msg: 'Motor indisponível.' }
          }
          onBuyStockItem={(shopId, itemId) =>
            engineRef.current?.buyShopStockItem(shopId, itemId) ?? {
              ok: false,
              msg: 'Motor indisponível.',
            }
          }
          onClose={closeModals}
        />
      )}

      {inActiveMatch && modalOpen === 'pause' && (
        <PauseSettingsModal
          settings={settings}
          inMatch
          onUpdateSettings={handleUpdateSettings}
          onProfileImported={handleProfileImported}
          onOpenHudEditor={openHudEditor}
          onClose={closeModals}
          onLeaveMatch={() => {
            setModalOpen('none');
            if (hud.lanRoomCode) lanClientRef.current?.leaveRoom();
            engineRef.current?.returnToLobby();
          }}
        />
      )}

      {hudEditorOpen && (
        <MobileHudEditorModal
          layout={mobileHudLayout}
          autoSprint={settings.mobileAutoSprint !== false}
          onToggleAutoSprint={() =>
            handleUpdateSettings({
              ...settings,
              mobileAutoSprint: settings.mobileAutoSprint === false,
            })
          }
          onSave={(next) => {
            setMobileHudLayout(next);
            saveMobileHudLayout(next);
            closeHudEditor();
          }}
          onClose={closeHudEditor}
        />
      )}

      {apkModalOpen && <MobileApkModal onClose={() => setApkModalOpen(false)} />}

      {(hud.phase === 'VICTORY' || hud.phase === 'ELIMINATED') && !hud.nukeState?.active && (
        <MatchEndScreen
          hud={hud}
          career={career}
          onPlayAgain={() => {
            if (hud.lanRoomCode) {
              // A sala continua aberta: entra na lista de espera já marcado como pronto
              lanClientRef.current?.toggleReady(true);
              engineRef.current?.returnToLobby();
            } else {
              handlePlay();
            }
          }}
          onReturnLobby={() => {
            // Online: fica na sala LAN e NÃO entra em combate. Sai do estado de
            // pronto para o host não iniciar outra partida com você dentro.
            if (hud.lanRoomCode) lanClientRef.current?.toggleReady(false);
            engineRef.current?.returnToLobby();
          }}
        />
      )}
      <OfflineIndicator />
    </div>
  );
}
