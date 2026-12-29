package com.zonazero.battleroyale3d;

import android.app.Activity;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private WebView webView;
    private ServerSocket httpServer;
    private DatagramSocket udpSocket;
    private volatile boolean running = true;
    private int localHttpPort = 0;
    private final String instanceId = "android_" + UUID.randomUUID().toString().substring(0, 8);
    private final AtomicInteger sessionSeq = new AtomicInteger(1);

    private static class PeerRecord {
        String id;
        String address;
        int port;
        int roomsCount;
        JSONArray roomNames;
        JSONArray rooms;
        long lastSeen;
    }

    private static class SignalingSession {
        String id;
        String name = "Operador";
        String skinId = "ghost_recon";
        String platform = "mobile";
        String roomCode = null;
        long lastSeen = System.currentTimeMillis();
        final List<JSONObject> outbox = new CopyOnWriteArrayList<JSONObject>();
    }

    private static class SignalingRoom {
        String code;
        String name;
        String hostId;
        String hostName;
        String mode = "duos";
        String difficulty = "normal";
        boolean fillWithBots = true;
        boolean p2pHost = true;
        String status = "LOBBY";
        final List<String> memberIds = new CopyOnWriteArrayList<String>();
    }

    private final Map<String, PeerRecord> discoveredPeers = new ConcurrentHashMap<String, PeerRecord>();
    private final Map<String, SignalingSession> lanSessions = new ConcurrentHashMap<String, SignalingSession>();
    private final Map<String, SignalingRoom> lanRooms = new ConcurrentHashMap<String, SignalingRoom>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(
            WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        );
        hideSystemBars();

        startEmbeddedAssetServer();
        startUdpDiscoveryAndBeacon();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#090B0E"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        // Sem cache HTTP: apos atualizar o APK o WebView sempre usa os arquivos novos.
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return false;
            }
        });

        setContentView(webView);

        if (localHttpPort > 0) {
            webView.loadUrl("http://127.0.0.1:" + localHttpPort + "/index.html");
        } else {
            webView.loadUrl("file:///android_asset/public/index.html");
        }
    }

    private void hideSystemBars() {
        View decorView = getWindow().getDecorView();
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            flags |= View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        }
        decorView.setSystemUiVisibility(flags);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        }
    }

    private JSONArray buildLocalRoomSummaries() {
        JSONArray arr = new JSONArray();
        for (SignalingRoom r : lanRooms.values()) {
            try {
                JSONObject o = new JSONObject();
                o.put("code", r.code);
                o.put("name", r.name);
                o.put("hostName", r.hostName);
                o.put("mode", r.mode);
                o.put("difficulty", r.difficulty);
                o.put("fillWithBots", r.fillWithBots);
                o.put("playerCount", Math.max(1, r.memberIds.size()));
                o.put("maxPlayers", 24);
                o.put("status", r.status);
                o.put("p2pHost", r.p2pHost);
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        return arr;
    }

    private byte[] buildBeaconBytes() {
        try {
            JSONObject beacon = new JSONObject();
            beacon.put("magic", "ZONA_ZERO_LAN_V1");
            beacon.put("id", instanceId);
            beacon.put("hostname", Build.MODEL != null ? Build.MODEL : "Android");
            beacon.put("port", localHttpPort > 0 ? localHttpPort : 3000);
            JSONArray rooms = buildLocalRoomSummaries();
            JSONArray names = new JSONArray();
            for (int i = 0; i < rooms.length(); i++) {
                JSONObject r = rooms.optJSONObject(i);
                if (r != null) {
                    names.put(r.optString("name") + " [" + r.optString("code") + "]");
                }
            }
            beacon.put("rooms", rooms);
            beacon.put("roomsCount", rooms.length());
            beacon.put("roomNames", names);
            return beacon.toString().getBytes(StandardCharsets.UTF_8);
        } catch (Exception e) {
            return new byte[0];
        }
    }

    private void broadcastUdpBeacon() {
        if (udpSocket == null || udpSocket.isClosed()) return;
        byte[] payload = buildBeaconBytes();
        if (payload.length == 0) return;
        try {
            DatagramPacket globalPkt = new DatagramPacket(
                payload,
                payload.length,
                InetAddress.getByName("255.255.255.255"),
                41234
            );
            udpSocket.send(globalPkt);
        } catch (Exception ignored) {
        }
        try {
            Enumeration<NetworkInterface> nifs = NetworkInterface.getNetworkInterfaces();
            while (nifs != null && nifs.hasMoreElements()) {
                NetworkInterface nif = nifs.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InterfaceAddress ia : nif.getInterfaceAddresses()) {
                    InetAddress bcast = ia.getBroadcast();
                    if (bcast != null) {
                        try {
                            DatagramPacket pkt = new DatagramPacket(payload, payload.length, bcast, 41234);
                            udpSocket.send(pkt);
                        } catch (Exception ignored) {
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void startUdpDiscoveryAndBeacon() {
        Thread udpThread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    udpSocket = new DatagramSocket(null);
                    udpSocket.setReuseAddress(true);
                    udpSocket.setBroadcast(true);
                    udpSocket.bind(new InetSocketAddress(41234));
                    byte[] buf = new byte[8192];
                    while (running) {
                        DatagramPacket packet = new DatagramPacket(buf, buf.length);
                        udpSocket.receive(packet);
                        String raw = new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.UTF_8);
                        JSONObject json = new JSONObject(raw);
                        String magic = json.optString("magic", "");
                        if ("ZONA_ZERO_LAN_PROBE".equals(magic)) {
                            byte[] reply = buildBeaconBytes();
                            if (reply.length > 0) {
                                try {
                                    DatagramPacket resp = new DatagramPacket(reply, reply.length, packet.getAddress(), packet.getPort());
                                    udpSocket.send(resp);
                                } catch (Exception ignored) {
                                }
                            }
                            continue;
                        }
                        if (!"ZONA_ZERO_LAN_V1".equals(magic)) {
                            continue;
                        }
                        String id = json.optString("id", "");
                        if (id.isEmpty() || instanceId.equals(id)) continue;
                        PeerRecord rec = new PeerRecord();
                        rec.id = id;
                        rec.address = packet.getAddress().getHostAddress();
                        rec.port = json.optInt("port", 3000);
                        rec.rooms = json.optJSONArray("rooms");
                        if (rec.rooms == null) rec.rooms = new JSONArray();
                        rec.roomsCount = rec.rooms.length() > 0 ? rec.rooms.length() : json.optInt("roomsCount", 0);
                        rec.roomNames = json.optJSONArray("roomNames");
                        if (rec.roomNames == null) rec.roomNames = new JSONArray();
                        rec.lastSeen = System.currentTimeMillis();
                        discoveredPeers.put(id, rec);
                    }
                } catch (Exception ignored) {
                }
            }
        });
        udpThread.setDaemon(true);
        udpThread.start();

        Thread beaconThread = new Thread(new Runnable() {
            @Override
            public void run() {
                while (running) {
                    try {
                        broadcastUdpBeacon();
                        pruneInactiveSessions();
                        Thread.sleep(2400);
                    } catch (Exception ignored) {
                    }
                }
            }
        });
        beaconThread.setDaemon(true);
        beaconThread.start();
    }

    private void pruneInactiveSessions() {
        long now = System.currentTimeMillis();
        Iterator<Map.Entry<String, SignalingSession>> it = lanSessions.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, SignalingSession> entry = it.next();
            if (now - entry.getValue().lastSeen > 18000) {
                leaveRoomSession(entry.getValue());
                it.remove();
            }
        }
    }

    private void leaveRoomSession(SignalingSession sess) {
        if (sess.roomCode == null) return;
        SignalingRoom room = lanRooms.get(sess.roomCode);
        sess.roomCode = null;
        if (room == null) return;
        room.memberIds.remove(sess.id);
        if (sess.id.equals(room.hostId)) {
            lanRooms.remove(room.code);
        } else {
            SignalingSession host = lanSessions.get(room.hostId);
            if (host != null) {
                try {
                    JSONObject left = new JSONObject();
                    left.put("type", "rtc:peer_left");
                    left.put("peerId", sess.id);
                    left.put("roomCode", room.code);
                    host.outbox.add(left);
                } catch (Exception ignored) {
                }
            }
        }
    }

    private JSONObject handleLanSyncPost(String bodyText) {
        JSONObject resp = new JSONObject();
        try {
            JSONObject req = (bodyText != null && !bodyText.trim().isEmpty()) ? new JSONObject(bodyText) : new JSONObject();
            String reqId = req.optString("sessionId", "").trim();
            SignalingSession sess = !reqId.isEmpty() ? lanSessions.get(reqId) : null;
            long now = System.currentTimeMillis();
            if (sess == null) {
                sess = new SignalingSession();
                sess.id = "ap_" + sessionSeq.getAndIncrement() + "_" + UUID.randomUUID().toString().substring(0, 4);
                sess.name = req.optString("playerName", "Operador");
                sess.skinId = req.optString("skinId", "ghost_recon");
                sess.platform = req.optString("platform", "mobile");
                sess.lastSeen = now;
                lanSessions.put(sess.id, sess);
                JSONObject welcome = new JSONObject();
                welcome.put("type", "welcome");
                welcome.put("playerId", sess.id);
                welcome.put("sessionId", sess.id);
                welcome.put("rooms", buildLocalRoomSummaries());
                sess.outbox.add(welcome);
            } else {
                sess.lastSeen = now;
            }

            JSONArray packets = req.optJSONArray("packets");
            if (packets != null) {
                for (int i = 0; i < packets.length(); i++) {
                    JSONObject pkt = packets.optJSONObject(i);
                    if (pkt == null) continue;
                    processSignalingPacket(sess, pkt);
                }
            }

            JSONArray flushed = new JSONArray();
            while (!sess.outbox.isEmpty()) {
                flushed.put(sess.outbox.remove(0));
            }
            resp.put("sessionId", sess.id);
            resp.put("playerId", sess.id);
            resp.put("packets", flushed);
        } catch (Exception ignored) {
        }
        return resp;
    }

    /** Sala serializada para o convidado abrir a tela da sala imediatamente ao tocar em Entrar. */
    private JSONObject buildRoomStateJson(SignalingRoom r) {
        JSONObject o = new JSONObject();
        try {
            o.put("code", r.code);
            o.put("name", r.name);
            o.put("hostId", r.hostId);
            SignalingSession host = lanSessions.get(r.hostId);
            o.put("hostName", host != null ? host.name : r.hostName);
            o.put("mode", r.mode);
            o.put("difficulty", r.difficulty);
            o.put("fillWithBots", r.fillWithBots);
            o.put("playerCount", Math.max(1, r.memberIds.size()));
            o.put("maxPlayers", 24);
            o.put("status", r.status);
            JSONArray players = new JSONArray();
            for (String id : r.memberIds) {
                SignalingSession s = lanSessions.get(id);
                JSONObject p = new JSONObject();
                p.put("id", id);
                p.put("name", s != null ? s.name : "Operador");
                p.put("skinId", s != null ? s.skinId : "ghost_recon");
                p.put("ready", id.equals(r.hostId));
                p.put("isHost", id.equals(r.hostId));
                p.put("pingMs", 1);
                p.put("teamId", id.equals(r.hostId) ? 0 : 1);
                p.put("platform", s != null ? s.platform : "mobile");
                players.put(p);
            }
            o.put("players", players);
        } catch (Exception ignored) {
        }
        return o;
    }

    private void processSignalingPacket(SignalingSession sess, JSONObject msg) {
        try {
            String type = msg.optString("type", "");
            if ("hello".equals(type)) {
                String n = msg.optString("playerName", "").trim();
                if (!n.isEmpty()) sess.name = n;
                sess.skinId = msg.optString("skinId", sess.skinId);
                sess.platform = msg.optString("platform", sess.platform);
                JSONObject list = new JSONObject();
                list.put("type", "rooms:list");
                list.put("rooms", buildLocalRoomSummaries());
                sess.outbox.add(list);
                return;
            }
            if ("rooms:list".equals(type)) {
                JSONObject list = new JSONObject();
                list.put("type", "rooms:list");
                list.put("rooms", buildLocalRoomSummaries());
                sess.outbox.add(list);
                return;
            }
            if ("session:disconnect".equals(type)) {
                leaveRoomSession(sess);
                lanSessions.remove(sess.id);
                return;
            }
            if ("room:leave".equals(type)) {
                leaveRoomSession(sess);
                return;
            }
            if ("room:create".equals(type)) {
                leaveRoomSession(sess);
                String forced = msg.optString("forcedCode", "").trim().toUpperCase();
                String code = forced.length() == 4 ? forced : UUID.randomUUID().toString().substring(0, 4).toUpperCase();
                SignalingRoom room = new SignalingRoom();
                room.code = code;
                room.name = msg.optString("roomName", "Sala " + code);
                room.hostId = sess.id;
                room.hostName = sess.name;
                String rawMode = msg.optString("mode");
                room.mode = "squad".equals(rawMode) ? "squad" : "duos".equals(rawMode) ? "duos" : "solo";
                room.difficulty = msg.optString("difficulty", "normal");
                room.fillWithBots = msg.optBoolean("fillWithBots", true);
                room.p2pHost = true;
                room.memberIds.add(sess.id);
                lanRooms.put(code, room);
                sess.roomCode = code;
                JSONObject ack = new JSONObject();
                ack.put("type", "room:p2p_registered");
                ack.put("code", code);
                ack.put("hostId", sess.id);
                sess.outbox.add(ack);
                broadcastUdpBeacon();
                return;
            }
            if ("room:p2p_sync".equals(type)) {
                if (sess.roomCode != null) {
                    SignalingRoom r = lanRooms.get(sess.roomCode);
                    if (r != null && sess.id.equals(r.hostId)) {
                        String st = msg.optString("status", "");
                        if ("LOBBY".equals(st) || "IN_MATCH".equals(st)) {
                            r.status = st;
                        }
                    }
                }
                return;
            }
            if ("room:join".equals(type)) {
                String code = msg.optString("code", "").trim().toUpperCase();
                SignalingRoom room = lanRooms.get(code);
                if (room == null) {
                    JSONObject err = new JSONObject();
                    err.put("type", "error");
                    err.put("message", "Sala \"" + code + "\" não encontrada neste aparelho.");
                    sess.outbox.add(err);
                    return;
                }
                leaveRoomSession(sess);
                room.memberIds.add(sess.id);
                sess.roomCode = code;
                SignalingSession host = lanSessions.get(room.hostId);
                if (host != null) {
                    JSONObject joined = new JSONObject();
                    joined.put("type", "rtc:peer_joined");
                    joined.put("peerId", sess.id);
                    joined.put("playerName", sess.name);
                    joined.put("skinId", sess.skinId);
                    joined.put("platform", sess.platform);
                    joined.put("roomCode", code);
                    host.outbox.add(joined);
                }
                JSONObject info = new JSONObject();
                info.put("type", "rtc:host_info");
                info.put("hostId", room.hostId);
                info.put("roomCode", code);
                sess.outbox.add(info);
                JSONObject roomState = new JSONObject();
                roomState.put("type", "room:state");
                roomState.put("room", buildRoomStateJson(room));
                sess.outbox.add(roomState);
                return;
            }
            if ("rtc:offer".equals(type) || "rtc:answer".equals(type) || "rtc:ice".equals(type) || "rtc:relay".equals(type)) {
                String targetId = msg.optString("targetId", "");
                SignalingSession target = lanSessions.get(targetId);
                if (target != null) {
                    JSONObject fwd = new JSONObject(msg.toString());
                    fwd.put("fromId", sess.id);
                    target.outbox.add(fwd);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private List<String> getLocalWifiIpv4() {
        List<String> list = new ArrayList<String>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface nif = interfaces.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String ip = addr.getHostAddress();
                        if (ip != null && !ip.startsWith("169.254.")) {
                            list.add(ip);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    private void startEmbeddedAssetServer() {
        // Escuta em 0.0.0.0:3000 para outros celulares/PCs no mesmo Wi-Fi conectarem direto nesta máquina!
        try {
            httpServer = new ServerSocket();
            httpServer.setReuseAddress(true);
            httpServer.bind(new InetSocketAddress("0.0.0.0", 3000), 48);
            localHttpPort = httpServer.getLocalPort();
        } catch (Exception e1) {
            try {
                httpServer = new ServerSocket(0, 48, InetAddress.getByName("0.0.0.0"));
                localHttpPort = httpServer.getLocalPort();
            } catch (Exception e2) {
                localHttpPort = 0;
                return;
            }
        }

        Thread serverThread = new Thread(new Runnable() {
            @Override
            public void run() {
                while (running && httpServer != null && !httpServer.isClosed()) {
                    try {
                        final Socket client = httpServer.accept();
                        Thread worker = new Thread(new Runnable() {
                            @Override
                            public void run() {
                                handleHttpClient(client);
                            }
                        });
                        worker.setDaemon(true);
                        worker.start();
                    } catch (Exception ignored) {
                    }
                }
            }
        });
        serverThread.setDaemon(true);
        serverThread.start();
    }

    private static String readHeaderBlock(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int b;
        int state = 0;
        while ((b = in.read()) != -1) {
            bos.write(b);
            if (bos.size() > 32768) break;
            if ((state == 0 && b == '\r') || (state == 2 && b == '\r')) state++;
            else if ((state == 1 && b == '\n') || (state == 3 && b == '\n')) {
                state++;
                if (state == 4) break;
            } else {
                state = (b == '\r') ? 1 : 0;
            }
        }
        return new String(bos.toByteArray(), StandardCharsets.UTF_8);
    }

    private void handleHttpClient(Socket client) {
        try {
            client.setSoTimeout(5000);
            InputStream in = client.getInputStream();
            OutputStream out = client.getOutputStream();

            String headerBlock = readHeaderBlock(in);
            if (headerBlock == null || headerBlock.isEmpty()) {
                client.close();
                return;
            }

            String[] headerLines = headerBlock.split("\r\n");
            if (headerLines.length == 0) {
                client.close();
                return;
            }
            String[] parts = headerLines[0].split(" ");
            String method = parts.length > 0 ? parts[0] : "GET";
            String rawPath = parts.length > 1 ? parts[1] : "/";
            int qIdx = rawPath.indexOf('?');
            String path = qIdx >= 0 ? rawPath.substring(0, qIdx) : rawPath;

            int contentLength = 0;
            for (int i = 1; i < headerLines.length; i++) {
                String lower = headerLines[i].toLowerCase();
                if (lower.startsWith("content-length:")) {
                    try {
                        contentLength = Integer.parseInt(headerLines[i].substring(15).trim());
                    } catch (Exception ignored) {
                    }
                }
            }

            String requestBody = "";
            if (contentLength > 0 && contentLength < 262144) {
                byte[] bodyBuf = new byte[contentLength];
                int readTotal = 0;
                while (readTotal < contentLength) {
                    int n = in.read(bodyBuf, readTotal, contentLength - readTotal);
                    if (n <= 0) break;
                    readTotal += n;
                }
                requestBody = new String(bodyBuf, 0, readTotal, StandardCharsets.UTF_8);
            }

            if ("OPTIONS".equalsIgnoreCase(method)) {
                String resp = "HTTP/1.1 204 No Content\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
                    + "Access-Control-Allow-Headers: Content-Type\r\n"
                    + "Access-Control-Allow-Private-Network: true\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.UTF_8));
                out.flush();
                client.close();
                return;
            }

            if ("/api/ping".equals(path)) {
                byte[] body = "ok".getBytes(StandardCharsets.UTF_8);
                String headers = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: text/plain\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Content-Length: " + body.length + "\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(headers.getBytes(StandardCharsets.UTF_8));
                out.write(body);
                out.flush();
                client.close();
                return;
            }

            if ("/api/lan/sync".equals(path)) {
                JSONObject syncResp = handleLanSyncPost(requestBody);
                byte[] body = syncResp.toString().getBytes(StandardCharsets.UTF_8);
                String headers = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: application/json; charset=utf-8\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Content-Length: " + body.length + "\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(headers.getBytes(StandardCharsets.UTF_8));
                out.write(body);
                out.flush();
                client.close();
                return;
            }

            if ("/api/lan-info".equals(path) || "/api/lan-scan".equals(path)) {
                if ("/api/lan-scan".equals(path)) {
                    broadcastUdpBeacon();
                }
                JSONObject info = new JSONObject();
                int activePort = localHttpPort > 0 ? localHttpPort : 3000;
                info.put("port", activePort);
                info.put("hostname", Build.MODEL != null ? Build.MODEL : "Android");
                List<String> ips = getLocalWifiIpv4();
                JSONArray addrArr = new JSONArray();
                JSONArray urlArr = new JSONArray();
                for (String ip : ips) {
                    addrArr.put(ip);
                    urlArr.put("http://" + ip + ":" + activePort);
                }
                info.put("addresses", addrArr);
                info.put("urls", urlArr);

                long now = System.currentTimeMillis();
                JSONArray peersArr = new JSONArray();
                JSONArray allRoomsArr = buildLocalRoomSummaries();
                Iterator<Map.Entry<String, PeerRecord>> it = discoveredPeers.entrySet().iterator();
                while (it.hasNext()) {
                    Map.Entry<String, PeerRecord> entry = it.next();
                    PeerRecord p = entry.getValue();
                    if (now - p.lastSeen > 9000) {
                        it.remove();
                        continue;
                    }
                    String peerUrl = "http://" + p.address + ":" + p.port;
                    JSONObject peerObj = new JSONObject();
                    peerObj.put("url", peerUrl);
                    peerObj.put("address", p.address);
                    peerObj.put("port", p.port);
                    peerObj.put("roomsCount", p.roomsCount);
                    peerObj.put("roomNames", p.roomNames);

                    JSONArray decoratedRooms = new JSONArray();
                    if (p.rooms != null) {
                        for (int i = 0; i < p.rooms.length(); i++) {
                            JSONObject r = p.rooms.optJSONObject(i);
                            if (r != null) {
                                JSONObject copy = new JSONObject(r.toString());
                                copy.put("hostUrl", peerUrl);
                                copy.put("hostAddress", p.address + ":" + p.port);
                                decoratedRooms.put(copy);
                                allRoomsArr.put(copy);
                            }
                        }
                    }
                    peerObj.put("rooms", decoratedRooms);
                    peersArr.put(peerObj);
                }
                info.put("peers", peersArr);
                info.put("rooms", allRoomsArr);

                byte[] body = info.toString().getBytes(StandardCharsets.UTF_8);
                String headers = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: application/json; charset=utf-8\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Content-Length: " + body.length + "\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(headers.getBytes(StandardCharsets.UTF_8));
                out.write(body);
                out.flush();
                client.close();
                return;
            }

            if ("/".equals(path) || path.isEmpty()) {
                path = "/index.html";
            }
            String assetPath = "public" + path;
            AssetManager am = getAssets();
            InputStream assetStream = null;
            try {
                assetStream = am.open(assetPath);
            } catch (IOException e) {
                assetPath = "public/index.html";
                assetStream = am.open(assetPath);
            }

            byte[] data = readAllBytes(assetStream);
            assetStream.close();

            String mime = guessMimeType(assetPath);
            String headers = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Cache-Control: no-store\r\n"
                + "Content-Length: " + data.length + "\r\n"
                + "Connection: close\r\n\r\n";
            out.write(headers.getBytes(StandardCharsets.UTF_8));
            out.write(data);
            out.flush();
        } catch (Exception ignored) {
        } finally {
            try {
                client.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int r;
        while ((r = in.read(buf)) != -1) {
            bos.write(buf, 0, r);
        }
        return bos.toByteArray();
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    @Override
    protected void onDestroy() {
        running = false;
        if (udpSocket != null) {
            try {
                udpSocket.close();
            } catch (Exception ignored) {
            }
        }
        if (httpServer != null) {
            try {
                httpServer.close();
            } catch (Exception ignored) {
            }
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
