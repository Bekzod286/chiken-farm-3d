// Client WebSocket transport + 60 FPS snapshot interpolation helper.
// Connects via relative /ws so Vite proxy works locally, on LAN, and over cloudflared/ngrok!

import type { ClanId, InputSnapshot, SimAction, WorldState } from '../core/state';
import type {
  ChatMessage,
  ClientMessage,
  LobbyState,
  NetWorldSnapshot,
  PvpOffer,
  ServerMessage,
} from './protocol';

export interface NetCallbacks {
  onWelcome: (playerId: string) => void;
  onLobby: (lobby: LobbyState) => void;
  onMatchStart: (clanId: ClanId, leaderId: string, roomCode: string, snap: NetWorldSnapshot) => void;
  onSnapshot: (snap: NetWorldSnapshot) => void;
  onChat: (msg: ChatMessage) => void;
  onOffer: (offer: PvpOffer) => void;
  onOfferResolved: (offerId: string, accepted: boolean, summary: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class NetworkClient {
  private ws: WebSocket | null = null;
  private readonly cb: NetCallbacks;
  public connected = false;
  public playerId = '';

  // Authoritative targets for 60 FPS smooth spatial interpolation
  private readonly targets = new Map<string, { x: number; y: number; z: number; yaw: number }>();

  constructor(callbacks: NetCallbacks) {
    this.cb = callbacks;
  }

  public connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return new Promise((resolve) => {
        this.ws!.addEventListener('open', () => resolve(), { once: true });
      });
    }

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${window.location.host}/ws`;

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.connected = true;
        resolve();
      });

      ws.addEventListener('message', (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        switch (msg.type) {
          case 'WELCOME':
            this.playerId = msg.playerId;
            this.cb.onWelcome(msg.playerId);
            break;
          case 'LOBBY_UPDATE':
            this.cb.onLobby(msg.lobby);
            break;
          case 'MATCH_START':
            this.cb.onMatchStart(msg.clanId, msg.leaderId, msg.roomCode, msg.snapshot);
            break;
          case 'STATE_SNAPSHOT':
            this.cb.onSnapshot(msg.snapshot);
            break;
          case 'CHAT_BROADCAST':
            this.cb.onChat(msg.message);
            break;
          case 'OFFER_RECEIVED':
            this.cb.onOffer(msg.offer);
            break;
          case 'OFFER_RESOLVED':
            this.cb.onOfferResolved(msg.offerId, msg.accepted, msg.summary);
            break;
          case 'ERROR':
            this.cb.onError(msg.message);
            break;
        }
      });

      ws.addEventListener('error', () => {
        this.connected = false;
        this.cb.onError('Не удалось подключиться к серверу. Запущен ли npm run dev:mp?');
        reject(new Error('WS error'));
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        this.cb.onClose();
      });
    });
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public createRoom(name: string): void {
    this.send({ type: 'CREATE_ROOM', name });
  }

  public joinRoom(code: string, name: string): void {
    this.send({ type: 'JOIN_ROOM', code, name });
  }

  public updatePlayer(opts: { name?: string; clanId?: ClanId; ready?: boolean }): void {
    this.send({ type: 'UPDATE_PLAYER', ...opts });
  }

  public startMatch(): void {
    this.send({ type: 'START_MATCH' });
  }

  public sendInput(input: InputSnapshot): void {
    this.send({ type: 'INPUT', input });
  }

  public sendAction(action: SimAction): void {
    this.send({ type: 'ACTION', action });
  }

  public respondOffer(offerId: string, accept: boolean): void {
    this.send({ type: 'RESPOND_OFFER', offerId, accept });
  }

  public sendChat(text: string): void {
    this.send({ type: 'CHAT', text });
  }

  public disconnect(): void {
    this.ws?.close();
    this.ws = null;
    this.connected = false;
    this.targets.clear();
  }

  /** Reconcile authoritative 20 Hz server snapshot into local WorldState while queueing smooth targets. */
  public applySnapshot(state: WorldState, snap: NetWorldSnapshot): void {
    state.isMultiplayer = true;
    state.phase = 'PLAYING';
    state.elapsed = snap.elapsed;
    state.timeOfDay = snap.timeOfDay;
    state.localClanId = snap.localClanId;
    state.localPlayerId = snap.localPlayerId;
    state.humanClans = snap.humanClans;
    state.clanMeta = snap.clanMeta;
    state.relations = snap.relations;
    state.clans = snap.clans;
    state.camps = snap.camps;
    state.pendingOffers = snap.pendingOffers;
    state.victory = snap.victory;
    state.toasts = snap.toasts;
    state.events = snap.events;

    // Mirror local clan's meta onto top-level convenience fields used by HUD
    const myMeta = snap.clanMeta[snap.localClanId];
    if (myMeta) {
      state.inventory = myMeta.inventory;
      state.authority = myMeta.authority;
      state.flockOrder = myMeta.flockOrder;
      state.maxFlockSize = myMeta.maxFlockSize;
      state.unlockedWeaponTier = myMeta.unlockedWeaponTier;
      state.unlockedArmorTier = myMeta.unlockedArmorTier;
    }

    // Resource harvest states
    const hSet = new Set(snap.harvestedIds);
    for (const r of state.resources) {
      r.harvested = hSet.has(r.id);
    }

    // Reconcile chickens cleanly while preserving current visual coords for 60 FPS lerp
    const existingById = new Map(state.chickens.map((c) => [c.id, c]));
    const aliveIds = new Set<string>();
    const nextList = snap.chickens.map((sc) => {
      aliveIds.add(sc.id);
      this.targets.set(sc.id, { x: sc.x, y: sc.y, z: sc.z, yaw: sc.yaw });
      const prev = existingById.get(sc.id);
      if (prev && Math.hypot(prev.x - sc.x, prev.z - sc.z) < 10) {
        return { ...sc, x: prev.x, y: prev.y, z: prev.z, yaw: prev.yaw };
      }
      return { ...sc };
    });
    // Prune despawned courier/entity targets to avoid unbounded Map growth
    for (const id of this.targets.keys()) {
      if (!aliveIds.has(id)) this.targets.delete(id);
    }
    state.chickens = nextList;
  }

  /** Smooth 60 FPS interpolation of all entities between 20 Hz server snapshots. */
  public interpolate(state: WorldState, dt: number): void {
    const k = Math.min(1, dt * 16);
    for (const c of state.chickens) {
      const t = this.targets.get(c.id);
      if (!t) continue;
      if (Math.hypot(t.x - c.x, t.z - c.z) > 10) {
        c.x = t.x; c.y = t.y; c.z = t.z; c.yaw = t.yaw;
      } else {
        c.x += (t.x - c.x) * k;
        c.y += (t.y - c.y) * k;
        c.z += (t.z - c.z) * k;
        c.yaw = lerpAngle(c.yaw, t.yaw, k);
      }
    }
  }
}
