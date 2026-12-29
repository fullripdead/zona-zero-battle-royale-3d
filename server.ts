// @ts-nocheck
/**
 * Servidor LAN do Zona Zero (Electron/PC). Reconstruído do bundle anterior:
 * serve o jogo em dist/, hospeda as salas via WebSocket (/ws/lan) e faz o
 * discovery UDP dos hosts da rede local.
 */
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import net from 'node:net';
import dgram from 'node:dgram';
import { WebSocketServer } from 'ws';
import { LanRoomManager } from './src/server/lanRooms';

const pathImport = path;
const osImport = os;
const httpImport = http;
const fsImport = fs;
const netImport = net;
const dgramImport = dgram;
const expressImport = express;

var PORT = Number(process.env.PORT || 3e3);
var activePort = PORT;
var IS_PROD = process.env.NODE_ENV === "production";
var LAN_DISCOVERY_PORT = 41234;
var LAN_MULTICAST_ADDR = "239.255.77.77";
// Hospedagem em nuvem (Render, Fly, Railway, Koyeb...): sem descoberta UDP na rede local.
var IS_CLOUD_HOST = Boolean(
  process.env.RENDER ||
  process.env.RENDER_EXTERNAL_URL ||
  process.env.FLY_APP_NAME ||
  process.env.RAILWAY_ENVIRONMENT ||
  process.env.RAILWAY_ENVIRONMENT_NAME ||
  process.env.RAILWAY_PUBLIC_DOMAIN ||
  process.env.RAILWAY_STATIC_URL ||
  process.env.KOYEB_APP ||
  process.env.PUBLIC_URL
);
var RAILWAY_URL = process.env.RAILWAY_PUBLIC_DOMAIN
  ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
  : process.env.RAILWAY_STATIC_URL || "";
var PUBLIC_URL = String(process.env.RENDER_EXTERNAL_URL || RAILWAY_URL || process.env.PUBLIC_URL || "").replace(/\/+$/, "");
// APK publicado na aba Releases do GitHub (usado quando o arquivo nao esta na pasta local).
var APK_RELEASE_URL = "https://github.com/fullripdead/zona-zero-battle-royale-3d/releases/download/v8.4.45/ZonaZero_v8.4.45_Android.apk";
function compareApkNamesDesc(a, b) {
  const pa = (a.match(/v([\d.]+)/) || ["", "0"])[1].split(".").map(Number);
  const pb = (b.match(/v([\d.]+)/) || ["", "0"])[1].split(".").map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pb[i] || 0) - (pa[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}
var SERVER_INSTANCE_ID = `srv_${Math.random().toString(36).slice(2, 10)}`;
var SERVER_HOSTNAME = osImport.hostname().slice(0, 28) || "Host-LAN";
function scoreLanInterface(ifaceName, ip) {
  const lower = ifaceName.toLowerCase();
  let score = 0;
  if (ip.startsWith("192.168.")) score += 100;
  else if (ip.startsWith("10.")) score += 85;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 45;
  else if (ip.startsWith("169.254.")) score -= 120;
  else score += 20;
  if (/(wi-?fi|wlan|airport|wireless|wlp|en0)/.test(lower)) score += 40;
  else if (/(ethernet|eth\d|enp|eno)/.test(lower)) score += 30;
  if (/(vethernet|wsl|docker|br-|vmnet|vbox|virtual|hyper-v|tun|tap|tailscale|zerotier|hamachi)/.test(lower)) {
    score -= 90;
  }
  return score;
}
function getLanIpv4Addresses() {
  const ifaces = osImport.networkInterfaces();
  const scored = [];
  for (const name of Object.keys(ifaces)) {
    const entries = ifaces[name] || [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.family === "IPv4" && !entry.internal) {
        scored.push({ ip: entry.address, score: scoreLanInterface(name, entry.address) });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = /* @__PURE__ */ new Set();
  const ips = [];
  for (const item of scored) {
    if (!seen.has(item.ip)) {
      seen.add(item.ip);
      ips.push(item.ip);
    }
  }
  return ips;
}
function computeBroadcastAddress(ip, netmask) {
  const ipParts = ip.split(".").map(Number);
  const maskParts = netmask.split(".").map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return null;
  const bcast = ipParts.map((octet, i) => (octet | ~maskParts[i] & 255) & 255);
  return bcast.join(".");
}
function getLanBroadcastTargets() {
  const targets = /* @__PURE__ */ new Set(["255.255.255.255", LAN_MULTICAST_ADDR]);
  const ifaces = osImport.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    const entries = ifaces[name] || [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.family === "IPv4" && !entry.internal && entry.netmask) {
        const bcast = computeBroadcastAddress(entry.address, entry.netmask);
        if (bcast) targets.add(bcast);
      }
    }
  }
  return Array.from(targets);
}
function startLanUdpDiscovery(lanManager, peers) {
  let udpSocket = null;
  const buildBeaconBuffer = () => {
    const rooms = lanManager.getRoomSummaries();
    return Buffer.from(
      JSON.stringify({
        magic: "ZONA_ZERO_LAN_V1",
        kind: "BEACON",
        id: SERVER_INSTANCE_ID,
        hostname: SERVER_HOSTNAME,
        port: activePort,
        roomsCount: rooms.length,
        roomNames: rooms.map((r) => `${r.name} [${r.code}]`),
        rooms
      })
    );
  };
  const broadcastBeacon = (directTarget) => {
    if (!udpSocket) return;
    const msg = buildBeaconBuffer();
    if (directTarget) {
      try {
        udpSocket.send(msg, 0, msg.length, LAN_DISCOVERY_PORT, directTarget);
      } catch {
      }
      return;
    }
    const targets = getLanBroadcastTargets();
    for (let i = 0; i < targets.length; i++) {
      try {
        udpSocket.send(msg, 0, msg.length, LAN_DISCOVERY_PORT, targets[i]);
      } catch {
      }
    }
  };
  const sendProbe = () => {
    if (!udpSocket) return;
    const probeMsg = Buffer.from(
      JSON.stringify({
        magic: "ZONA_ZERO_LAN_V1",
        kind: "PROBE",
        id: SERVER_INSTANCE_ID,
        port: activePort
      })
    );
    const targets = getLanBroadcastTargets();
    for (let i = 0; i < targets.length; i++) {
      try {
        udpSocket.send(probeMsg, 0, probeMsg.length, LAN_DISCOVERY_PORT, targets[i]);
      } catch {
      }
    }
  };
  try {
    const udp = dgramImport.createSocket({ type: "udp4", reuseAddr: true });
    udpSocket = udp;
    udp.on("error", () => {
      try {
        udp.close();
      } catch {
      }
      udpSocket = null;
    });
    udp.on("message", (buf, rinfo) => {
      try {
        const parsed = JSON.parse(buf.toString("utf8"));
        if (parsed.magic !== "ZONA_ZERO_LAN_V1" || !parsed.id || parsed.id === SERVER_INSTANCE_ID) {
          return;
        }
        if (parsed.kind === "PROBE") {
          broadcastBeacon(rinfo.address);
          return;
        }
        const peerPort = Number(parsed.port) || activePort;
        const roomsList = Array.isArray(parsed.rooms) ? parsed.rooms.slice(0, 12) : [];
        const existing = peers.get(parsed.id);
        peers.set(parsed.id, {
          id: parsed.id,
          hostname: typeof parsed.hostname === "string" ? parsed.hostname.slice(0, 28) : existing?.hostname,
          address: rinfo.address,
          port: peerPort,
          url: `http://${rinfo.address}:${peerPort}`,
          pingMs: existing?.pingMs,
          roomsCount: roomsList.length || Number(parsed.roomsCount) || 0,
          roomNames: Array.isArray(parsed.roomNames) ? parsed.roomNames.slice(0, 6) : roomsList.map((r) => `${r.name} [${r.code}]`),
          rooms: roomsList,
          lastSeen: Date.now()
        });
      } catch {
      }
    });
    udp.bind(LAN_DISCOVERY_PORT, () => {
      try {
        udp.setBroadcast(true);
      } catch {
      }
      try {
        udp.addMembership(LAN_MULTICAST_ADDR);
        udp.setMulticastTTL(2);
        udp.setMulticastLoopback(false);
      } catch {
      }
      sendProbe();
      broadcastBeacon();
      const timer = setInterval(() => {
        const now = Date.now();
        for (const [id, peer] of peers.entries()) {
          if (now - peer.lastSeen > 1e4) peers.delete(id);
        }
        broadcastBeacon();
      }, 1200);
      timer.unref();
    });
  } catch {
  }
  return {
    triggerBeacon: () => broadcastBeacon(),
    sendProbe
  };
}
function tcpPortCheck(host, port, timeoutMs = 175) {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = new netImport.Socket();
    let settled = false;
    const finish = (rtt) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
      }
      resolve(rtt);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(Math.max(1, Date.now() - start)));
    sock.once("timeout", () => finish(null));
    sock.once("error", () => finish(null));
    try {
      sock.connect(port, host);
    } catch {
      finish(null);
    }
  });
}
function fetchLanPeerInfo(host, port, timeoutMs = 650) {
  return new Promise((resolve) => {
    const start = Date.now();
    const req = httpImport.get(
      {
        hostname: host,
        port,
        path: "/api/lan-info",
        timeout: timeoutMs
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
          if (body.length > 65536) req.destroy();
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(body);
            resolve({ ...parsed, pingMs: Math.max(1, Date.now() - start) });
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}
var activeLanScanPromise = null;
async function scanLocalSubnetsOnServer(peers, discovery) {
  if (activeLanScanPromise) return activeLanScanPromise;
  activeLanScanPromise = (async () => {
    discovery.sendProbe();
    const localIps = getLanIpv4Addresses();
    const localIpSet = new Set(localIps);
    const subnets = /* @__PURE__ */ new Set();
    for (const ip of localIps) {
      if (ip.startsWith("192.168.") || ip.startsWith("10.") || /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) {
        const parts = ip.split(".");
        if (parts.length === 4) {
          subnets.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
        }
      }
      if (subnets.size >= 2) break;
    }
    const hostsToCheck = [];
    for (const subnet of subnets) {
      for (let octet = 1; octet <= 254; octet++) {
        const ip = `${subnet}.${octet}`;
        if (!localIpSet.has(ip)) {
          hostsToCheck.push(ip);
        }
      }
    }
    for (const peer of peers.values()) {
      if (!localIpSet.has(peer.address) && !hostsToCheck.includes(peer.address)) {
        hostsToCheck.unshift(peer.address);
      }
    }
    const openHosts = [];
    const batchSize = 48;
    for (let i = 0; i < hostsToCheck.length; i += batchSize) {
      const batch = hostsToCheck.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (ip) => {
          const rtt = await tcpPortCheck(ip, activePort, 175);
          return rtt !== null ? { ip, tcpRtt: rtt } : null;
        })
      );
      for (const r of results) {
        if (r) openHosts.push(r);
      }
    }
    await Promise.all(
      openHosts.map(async ({ ip, tcpRtt }) => {
        const info = await fetchLanPeerInfo(ip, activePort, 650);
        if (!info || !info.instanceId || info.instanceId === SERVER_INSTANCE_ID) return;
        const roomsList = Array.isArray(info.rooms) ? info.rooms.slice(0, 12) : [];
        const peerPort = Number(info.port) || activePort;
        peers.set(info.instanceId, {
          id: info.instanceId,
          hostname: info.hostname,
          address: ip,
          port: peerPort,
          url: `http://${ip}:${peerPort}`,
          pingMs: Math.min(tcpRtt, info.pingMs),
          roomsCount: roomsList.length,
          roomNames: roomsList.map((r) => `${r.name} [${r.code}]`),
          rooms: roomsList,
          lastSeen: Date.now()
        });
      })
    );
    const now = Date.now();
    return Array.from(peers.values()).filter((p) => now - p.lastSeen < 12e3);
  })();
  try {
    return await activeLanScanPromise;
  } finally {
    activeLanScanPromise = null;
  }
}
async function bootstrap() {
  const app = (0, expressImport)();
  app.disable("x-powered-by");
  app.use(expressImport.json({ limit: "1mb" }));
  const server = httpImport.createServer(app);
  server.on("connection", (socket) => {
    socket.setNoDelay(true);
  });
  const lanManager = new LanRoomManager();
  const lanPeers = /* @__PURE__ */ new Map();
  const discovery = IS_CLOUD_HOST
    ? { triggerBeacon: () => {}, sendProbe: () => {} }
    : startLanUdpDiscovery(lanManager, lanPeers);
  lanManager.setOnRoomsChanged(() => discovery.triggerBeacon());
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  server.on("upgrade", (req, socket, head) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
    } catch {
      pathname = "";
    }
    if (pathname !== "/ws/lan") {
      return;
    }
    if ("setNoDelay" in socket && typeof socket.setNoDelay === "function") {
      socket.setNoDelay(true);
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      lanManager.attachWebSocket(ws);
    });
  });
  app.use("/api", (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.get("/api/ping", (_req, res) => {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("ok");
  });
  app.post("/api/lan/sync", (req, res) => {
    try {
      const result = lanManager.handleDirectSync(req.body || {});
      res.json(result);
    } catch {
      res.status(400).json({ error: "Falha ao processar pacote LAN" });
    }
  });
  app.post("/api/lan-scan", async (_req, res) => {
    // Na nuvem nao existe rede local para varrer: responde na hora com as salas atuais.
    if (IS_CLOUD_HOST) {
      res.json({
        instanceId: SERVER_INSTANCE_ID,
        hostname: SERVER_HOSTNAME,
        peers: [],
        rooms: lanManager.getRoomSummaries()
      });
      return;
    }
    try {
      const found = await scanLocalSubnetsOnServer(lanPeers, discovery);
      res.json({
        instanceId: SERVER_INSTANCE_ID,
        hostname: SERVER_HOSTNAME,
        peers: found.map((p) => ({
          url: p.url,
          hostname: p.hostname,
          address: p.address,
          port: p.port,
          pingMs: p.pingMs,
          roomsCount: p.roomsCount,
          roomNames: p.roomNames,
          rooms: p.rooms || []
        })),
        rooms: lanManager.getRoomSummaries()
      });
    } catch {
      res.json({ peers: [], rooms: lanManager.getRoomSummaries() });
    }
  });
  app.get("/api/lan-info", (_req, res) => {
    const ips = getLanIpv4Addresses();
    const urls = ips.map((ip) => `http://${ip}:${activePort}`);
    const now = Date.now();
    const peers = Array.from(lanPeers.values()).filter((p) => now - p.lastSeen < 12e3).map((p) => ({
      url: p.url,
      hostname: p.hostname,
      address: p.address,
      port: p.port,
      pingMs: p.pingMs,
      roomsCount: p.roomsCount,
      roomNames: p.roomNames,
      rooms: p.rooms || []
    }));
    res.json({
      instanceId: SERVER_INSTANCE_ID,
      hostname: SERVER_HOSTNAME,
      port: activePort,
      wsPath: "/ws/lan",
      hosted: IS_CLOUD_HOST,
      publicUrl: PUBLIC_URL || null,
      addresses: ips,
      urls,
      peers,
      rooms: lanManager.getRoomSummaries()
    });
  });
  app.get("/api/download-apk", (_req, res) => {
    const resourcesPath = process.resourcesPath;
    const distDir = process.env.STATIC_DIST_DIR ? pathImport.resolve(process.env.STATIC_DIST_DIR) : null;
    const dirs = [
      pathImport.resolve(process.cwd()),
      pathImport.resolve(process.cwd(), "public"),
      pathImport.resolve(process.cwd(), "dist"),
      distDir,
      distDir ? pathImport.join(distDir, "..", "public") : null,
      resourcesPath ? pathImport.join(resourcesPath, "app", "public") : null,
      resourcesPath ? pathImport.join(resourcesPath, "app", "dist") : null
    ].filter((p) => Boolean(p));
    // Sempre entrega o APK mais recente que existir na pasta (nunca mais um nome fixo antigo).
    let apkPath = null;
    let fileName = null;
    for (const dir of dirs) {
      let names = [];
      try {
        names = fsImport.readdirSync(dir).filter((n) => /^ZonaZero_v[\d.]+_Android\.apk$/i.test(n));
      } catch {
        continue;
      }
      if (names.length === 0) continue;
      names.sort(compareApkNamesDesc);
      apkPath = pathImport.join(dir, names[0]);
      fileName = names[0];
      break;
    }
    if (!apkPath || !fileName) {
      res.redirect(302, APK_RELEASE_URL);
      return;
    }
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.download(apkPath, fileName, (err) => {
      if (err && !res.headersSent) {
        res.status(500).send("Falha ao enviar o APK.");
      }
    });
  });
  app.get("/api/download-apk-script", (req, res) => {
    const osType = String(req.query.os || "win");
    const fileName = osType === "sh" ? "gerar_apk_android.sh" : "GERAR_APK_ANDROID.bat";
    const filePath = pathImport.resolve(process.cwd(), fileName);
    res.download(filePath, fileName, (err) => {
      if (err && !res.headersSent) {
        res.status(404).send("Script n\xE3o encontrado.");
      }
    });
  });
  app.get("/api/download-pc-script", (_req, res) => {
    const fileName = "INSTALAR_WINDOWS.bat";
    const filePath = pathImport.resolve(process.cwd(), fileName);
    res.download(filePath, fileName, (err) => {
      if (err && !res.headersSent) {
        res.status(404).send("Script n\xE3o encontrado.");
      }
    });
  });
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true
      },
      appType: "spa"
    });
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const result = await vite.transformRequest("/@vite/client");
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          "const createWebSocketModuleRunnerTransport = (options) => {",
          "const createWebSocketModuleRunnerTransport = () => ({ async connect() {}, async disconnect() {}, send() {} }); const __unusedCreateWsTransport = (options) => {"
        );
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = process.env.STATIC_DIST_DIR || pathImport.resolve(process.cwd(), "dist");
    app.use(
      expressImport.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("manifest.webmanifest")) {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
          } else if (filePath.endsWith("sw.js")) {
            res.setHeader("Service-Worker-Allowed", "/");
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          } else if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-store");
          }
        }
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(pathImport.join(distDir, "index.html"));
    });
  }
  server.listen(PORT, "0.0.0.0", () => {
    const addr = server.address();
    if (addr && typeof addr === "object") activePort = addr.port;
    const urls = getLanIpv4Addresses().map((ip) => `http://${ip}:${activePort}`);
    if (IS_CLOUD_HOST) {
      console.log(`[ZONA ZERO ONLINE] Servidor online ativo na porta ${activePort}${PUBLIC_URL ? ` (${PUBLIC_URL})` : ""}`);
    } else {
      console.log(`[ZONA ZERO LAN DIRETA] Servidor LAN ativo na porta ${activePort} (UDP Discovery ${LAN_DISCOVERY_PORT})`);
    }
    if (urls.length > 0) {
      console.log(`[ZONA ZERO LAN DIRETA] IPs na rede local: ${urls.join(", ")}`);
    }
  });
}
bootstrap().catch((err) => {
  console.error("[ZONA ZERO LAN] Falha ao iniciar servidor:", err);
  process.exit(1);
});
