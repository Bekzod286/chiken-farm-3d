// Unified Single-Port Production HTTP + Static dist/ + WebSocket (/ws) Server.
// Serves GET /health, dist/ SPA assets, and 20 Hz authoritative multiplayer on ONE port.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import {
  PROTAGONIST_NAME,
  createMultiplayerWorldState,
  type ClanId,
  type InputSnapshot,
  type WorldState,
} from '../src/core/state';
import {
  applyPlayerAction,
  handoffClanToAI,
  resolvePvpOffer,
  stepMultiplayerTick,
} from '../src/sim/multiplayerSim';
import type {
  ClientMessage,
  LobbyState,
  NetWorldSnapshot,
  RoomSlot,
  ServerMessage,
} from '../src/net/protocol';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const CLAN_ORDER: ClanId[] = ['ALPINE_SUN', 'BROOK_VALLEY', 'PINE_RIDGE', 'MATTERHORN_CREST'];
const BOT_LABELS: Record<ClanId, string> = {
  ALPINE_SUN: 'ИИ: Пошкон',
  BROOK_VALLEY: 'ИИ: Альпийские Клювы',
  PINE_RIDGE: 'ИИ: Горные Тени',
  MATTERHORN_CREST: 'ИИ: Железный Гребень',
};

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

interface ClientConn {
  id: string;
  ws: WebSocket;
  name: string;
  roomCode: string | null;
  clanId: ClanId | null;
  alive: boolean;
}

interface Room {
  code: string;
  hostId: string;
  started: boolean;
  slots: RoomSlot[];
  clients: Map<string, ClientConn>;
  inputs: Map<ClanId, InputSnapshot>;
  state: WorldState | null;
  interval: ReturnType<typeof setInterval> | null;
  chatSeq: number;
  lastActivityAt: number;
}

const rooms = new Map<string, Room>();
const allClients = new Set<ClientConn>();
let nextPlayerSeq = 1;

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'ALPS';
  if (!rooms.has(code)) return code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function emptyInput(): InputSnapshot {
  return {
    moveForward: 0,
    moveRight: 0,
    cameraYaw: 0,
    cameraMode: 'ACTION',
    dashHeld: false,
    jumpPressed: false,
    interactPressed: false,
    attackPressed: false,
    buildCampPressed: false,
    submitPressed: false,
    bribePressed: false,
    skipHatchPressed: false,
    cycleTimeOfDayPressed: false,
    orderPressed: null,
  };
}

function makeLobbyPayload(room: Room): LobbyState {
  return {
    code: room.code,
    started: room.started,
    hostId: room.hostId,
    slots: room.slots,
  };
}

function broadcastLobby(room: Room): void {
  const msg: ServerMessage = { type: 'LOBBY_UPDATE', lobby: makeLobbyPayload(room) };
  for (const c of room.clients.values()) send(c.ws, msg);
}

function destroyRoom(room: Room): void {
  if (room.interval) {
    clearInterval(room.interval);
    room.interval = null;
  }
  room.state = null;
  room.inputs.clear();
  room.clients.clear();
  rooms.delete(room.code);
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

function buildSnapshotFor(state: WorldState, viewerClan: ClanId): NetWorldSnapshot {
  const viewerMeta = state.clanMeta[viewerClan];
  const clansView = { ...state.clans };
  for (const cid of CLAN_ORDER) {
    clansView[cid] = {
      ...state.clans[cid],
      relation: state.relations[viewerClan][cid],
    };
  }
  const alliesCount = CLAN_ORDER.filter(
    (cid) => cid !== viewerClan && state.relations[viewerClan][cid] === 'ALLIANCE' && !state.clans[cid].capturedBy,
  ).length;
  const capturedCount = CLAN_ORDER.filter(
    (cid) => cid !== viewerClan && state.clans[cid].capturedBy === viewerClan,
  ).length;

  const compactChickens = state.chickens.map((c) => ({
    ...c,
    x: r2(c.x),
    y: r2(c.y),
    z: r2(c.z),
    vx: r2(c.vx),
    vy: r2(c.vy),
    vz: r2(c.vz),
    yaw: r2(c.yaw),
    animTime: r2(c.animTime),
    hp: Math.round(c.hp),
    stamina: Math.round(c.stamina),
    hunger: Math.round(c.hunger),
    loyalty: Math.round(c.loyalty),
    trust: Math.round(c.trust),
  }));

  return {
    elapsed: r2(state.elapsed),
    timeOfDay: Math.round(state.timeOfDay * 10000) / 10000,
    localClanId: viewerClan,
    localPlayerId: viewerMeta.leaderId,
    humanClans: [...state.humanClans],
    chickens: compactChickens,
    harvestedIds: state.resources.filter((r) => r.harvested).map((r) => r.id),
    extraResources: state.resources.filter((r) => r.id.startsWith('ev-')),
    worldEvent: state.worldEvent,
    camps: state.camps,
    clans: clansView,
    clanMeta: state.clanMeta,
    relations: state.relations,
    pendingOffers: state.pendingOffers.filter((o) => o.toClan === viewerClan || o.fromClan === viewerClan),
    victory: {
      ...state.victory,
      military: capturedCount,
      diplomaticAllies: alliesCount,
      authority: Math.round(viewerMeta.authority),
      goldSeeds: viewerMeta.inventory.goldSeeds,
      citadelLevel: state.clans[viewerClan].citadelLevel,
    },
    events: state.events,
    toasts: state.toasts,
  };
}

function startRoomSimulation(room: Room): void {
  room.started = true;
  room.lastActivityAt = Date.now();
  room.state = createMultiplayerWorldState(room.slots);

  for (const c of room.clients.values()) {
    if (!c.clanId) continue;
    const snap = buildSnapshotFor(room.state, c.clanId);
    send(c.ws, {
      type: 'MATCH_START',
      clanId: c.clanId,
      leaderId: room.state.clanMeta[c.clanId].leaderId,
      roomCode: room.code,
      snapshot: snap,
    });
  }

  let lastTick = Date.now();
  room.interval = setInterval(() => {
    if (!room.state) return;
    if (room.clients.size === 0) {
      destroyRoom(room);
      return;
    }

    const now = Date.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;

    stepMultiplayerTick(room.state, room.inputs, dt);

    for (const inp of room.inputs.values()) {
      inp.jumpPressed = false;
      inp.dashBurstPressed = false;
      inp.interactPressed = false;
      inp.attackPressed = false;
      inp.buildCampPressed = false;
      inp.submitPressed = false;
      inp.bribePressed = false;
      inp.cycleTimeOfDayPressed = false;
      inp.orderPressed = null;
    }

    for (const c of room.clients.values()) {
      if (!c.clanId) continue;
      send(c.ws, {
        type: 'STATE_SNAPSHOT',
        snapshot: buildSnapshotFor(room.state, c.clanId),
      });
    }
  }, 80);
}

// ---------- Single-Port HTTP Server (Health Check + Static dist/ SPA) ----------
const hasDist = fs.existsSync(DIST_DIR) && fs.existsSync(path.join(DIST_DIR, 'index.html'));

const httpServer = http.createServer((req, res) => {
  const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const pathname = decodeURIComponent(reqUrl.pathname);

  if (pathname === '/health') {
    let playersInRooms = 0;
    for (const r of rooms.values()) playersInRooms += r.clients.size;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(
      JSON.stringify({
        status: 'ok',
        rooms: rooms.size,
        players: playersInRooms,
        connections: allClients.size,
        uptimeSec: Math.round(process.uptime()),
      }),
    );
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain' });
    res.end('Method Not Allowed');
    return;
  }

  if (!hasDist) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('dist/ not built yet. Run npm run build:all first.');
    return;
  }

  // Safe static resolution preventing path traversal
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = path.resolve(DIST_DIR, requested);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback for clean browser navigation routes
    filePath = path.join(DIST_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const isImmutableAsset = pathname.startsWith('/assets/');
  const cacheControl = isImmutableAsset
    ? 'public, max-age=31536000, immutable'
    : ext === '.mp4' || ext === '.webm' || ext === '.m4a' || ext === '.mp3' || ext === '.ogg'
      ? 'public, max-age=86400'
      : 'no-cache';

  const rangeHeader = req.headers.range;
  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const parts = rangeHeader.slice('bytes='.length).split('-');
    let start: number;
    let end: number;
    if (parts[0] === '') {
      const suffix = parseInt(parts[1], 10);
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = parseInt(parts[0], 10);
      end = parts[1] ? parseInt(parts[1], 10) : total - 1;
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end >= total || start > end) {
      res.writeHead(416, {
        'Content-Range': `bytes */${total}`,
        'Accept-Ranges': 'bytes',
      });
      res.end();
      return;
    }

    res.writeHead(206, {
      'Content-Type': mime,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Cache-Control': cacheControl,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    'Cache-Control': cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
});

// ---------- WebSocket Server mounted on /ws on the EXACT same HTTP port ----------
const wss = new WebSocketServer({ server: httpServer, path: '/ws', perMessageDeflate: false });

// Heartbeat sweep to terminate dead/ghost connections and free rooms automatically
const heartbeatTimer = setInterval(() => {
  for (const c of allClients) {
    if (!c.alive) {
      c.ws.terminate();
      continue;
    }
    c.alive = false;
    try {
      c.ws.ping();
    } catch {
      c.ws.terminate();
    }
  }
}, 25000);

// Idle unstarted lobby cleanup (prevents leaking empty/abandoned lobbies)
const sweepTimer = setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.clients.size === 0 || (!room.started && now - room.lastActivityAt > 30 * 60 * 1000)) {
      destroyRoom(room);
    }
  }
}, 60000);

wss.on('connection', (ws) => {
  const client: ClientConn = {
    id: `p-${nextPlayerSeq++}`,
    ws,
    name: PROTAGONIST_NAME,
    roomCode: null,
    clanId: null,
    alive: true,
  };
  allClients.add(client);
  send(ws, { type: 'WELCOME', playerId: client.id });

  ws.on('pong', () => {
    client.alive = true;
  });

  ws.on('error', () => {
    // Prevent unhandled socket errors when clients abruptly drop connections
  });

  ws.on('message', (raw) => {
    client.alive = true;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      return;
    }

    if (msg.type === 'CREATE_ROOM') {
      const code = makeRoomCode();
      client.name = (msg.name || PROTAGONIST_NAME).trim().slice(0, 22) || PROTAGONIST_NAME;
      client.roomCode = code;
      client.clanId = 'ALPINE_SUN';

      const slots: RoomSlot[] = CLAN_ORDER.map((cid, idx) => ({
        clanId: cid,
        playerId: idx === 0 ? client.id : null,
        name: idx === 0 ? client.name : BOT_LABELS[cid],
        ready: idx === 0,
        isHost: idx === 0,
        isBot: idx !== 0,
      }));

      const room: Room = {
        code,
        hostId: client.id,
        started: false,
        slots,
        clients: new Map([[client.id, client]]),
        inputs: new Map(),
        state: null,
        interval: null,
        chatSeq: 1,
        lastActivityAt: Date.now(),
      };
      rooms.set(code, room);
      broadcastLobby(room);
      return;
    }

    if (msg.type === 'JOIN_ROOM') {
      const code = (msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        send(ws, { type: 'ERROR', message: `Комната «${code}» не найдена.` });
        return;
      }
      if (room.started) {
        send(ws, { type: 'ERROR', message: 'Матч уже идёт.' });
        return;
      }
      const freeSlot = room.slots.find((s) => s.playerId === null);
      if (!freeSlot) {
        send(ws, { type: 'ERROR', message: 'Комната заполнена (4/4).' });
        return;
      }

      client.name = (msg.name || `Вожак ${room.clients.size + 1}`).trim().slice(0, 22) || `Вожак ${room.clients.size + 1}`;
      client.roomCode = code;
      client.clanId = freeSlot.clanId;
      freeSlot.playerId = client.id;
      freeSlot.name = client.name;
      freeSlot.isBot = false;
      freeSlot.ready = false;
      room.lastActivityAt = Date.now();
      room.clients.set(client.id, client);
      broadcastLobby(room);
      return;
    }

    if (!client.roomCode) return;
    const room = rooms.get(client.roomCode);
    if (!room) return;
    room.lastActivityAt = Date.now();

    if (msg.type === 'UPDATE_PLAYER' && !room.started) {
      const curSlot = room.slots.find((s) => s.playerId === client.id);
      if (!curSlot) return;

      if (msg.name !== undefined) {
        client.name = msg.name.trim().slice(0, 22) || client.name;
        curSlot.name = client.name;
      }
      if (msg.ready !== undefined) {
        curSlot.ready = msg.ready;
      }
      if (msg.clanId && msg.clanId !== curSlot.clanId) {
        const target = room.slots.find((s) => s.clanId === msg.clanId);
        if (target && target.playerId === null) {
          target.playerId = client.id;
          target.name = client.name;
          target.isBot = false;
          target.ready = curSlot.ready;
          target.isHost = curSlot.isHost;

          curSlot.playerId = null;
          curSlot.name = BOT_LABELS[curSlot.clanId];
          curSlot.isBot = true;
          curSlot.ready = false;
          curSlot.isHost = false;
          client.clanId = target.clanId;
        }
      }
      broadcastLobby(room);
      return;
    }

    if (msg.type === 'START_MATCH' && !room.started && client.id === room.hostId) {
      startRoomSimulation(room);
      return;
    }

    if (msg.type === 'INPUT' && room.started && client.clanId) {
      const prev = room.inputs.get(client.clanId) ?? emptyInput();
      const next = msg.input;
      room.inputs.set(client.clanId, {
        ...next,
        jumpPressed: prev.jumpPressed || next.jumpPressed,
        dashBurstPressed: !!prev.dashBurstPressed || !!next.dashBurstPressed,
        interactPressed: prev.interactPressed || next.interactPressed,
        attackPressed: prev.attackPressed || next.attackPressed,
        buildCampPressed: prev.buildCampPressed || next.buildCampPressed,
        submitPressed: prev.submitPressed || next.submitPressed,
        bribePressed: prev.bribePressed || next.bribePressed,
        cycleTimeOfDayPressed: prev.cycleTimeOfDayPressed || next.cycleTimeOfDayPressed,
        orderPressed: next.orderPressed ?? prev.orderPressed,
      });
      return;
    }

    if (msg.type === 'PING') {
      send(ws, { type: 'PONG', ts: msg.ts });
      return;
    }

    if (msg.type === 'ACTION' && room.started && room.state && client.clanId) {
      const { createdOffer } = applyPlayerAction(room.state, client.clanId, msg.action);
      if (createdOffer) {
        const targetConn = [...room.clients.values()].find((c) => c.clanId === createdOffer.toClan);
        if (targetConn) {
          send(targetConn.ws, { type: 'OFFER_RECEIVED', offer: createdOffer });
        }
      }
      return;
    }

    if (msg.type === 'RESPOND_OFFER' && room.started && room.state && client.clanId) {
      const res = resolvePvpOffer(room.state, client.clanId, msg.offerId, msg.accept);
      for (const c of room.clients.values()) {
        send(c.ws, {
          type: 'OFFER_RESOLVED',
          offerId: msg.offerId,
          accepted: msg.accept,
          summary: res.summary,
        });
      }
      return;
    }

    if (msg.type === 'CHAT' && client.clanId) {
      const text = (msg.text || '').trim().slice(0, 160);
      if (!text) return;
      const chatMsg = {
        id: room.chatSeq++,
        sender: client.name,
        clanId: client.clanId,
        text,
        ts: Date.now(),
      };
      for (const c of room.clients.values()) {
        send(c.ws, { type: 'CHAT_BROADCAST', message: chatMsg });
      }
    }
  });

  ws.on('close', () => {
    allClients.delete(client);
    if (!client.roomCode) return;
    const room = rooms.get(client.roomCode);
    if (!room) return;
    room.clients.delete(client.id);

    if (room.clients.size === 0) {
      destroyRoom(room);
      return;
    }

    if (!room.started) {
      const slot = room.slots.find((s) => s.playerId === client.id);
      if (slot) {
        slot.playerId = null;
        slot.name = BOT_LABELS[slot.clanId];
        slot.isBot = true;
        slot.ready = false;
        slot.isHost = false;
      }
      if (room.hostId === client.id) {
        const nextHost = [...room.clients.values()][0];
        room.hostId = nextHost.id;
        const hs = room.slots.find((s) => s.playerId === nextHost.id);
        if (hs) hs.isHost = true;
      }
      broadcastLobby(room);
    } else if (room.state && client.clanId) {
      handoffClanToAI(room.state, client.clanId, client.name);
      room.inputs.delete(client.clanId);
    }
  });
});

httpServer.listen(PORT, HOST, () => {
  console.log(
    `[Chicken Farm Prod] HTTP + static(${hasDist ? 'dist/' : 'none'}) + WS(/ws) listening on http://${HOST}:${PORT}`,
  );
});

function shutdown(): void {
  clearInterval(heartbeatTimer);
  clearInterval(sweepTimer);
  for (const r of rooms.values()) destroyRoom(r);
  wss.close();
  httpServer.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
