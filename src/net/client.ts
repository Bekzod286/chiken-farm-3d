// Client WebSocket transport + 60 FPS snapshot interpolation helper.
// Connects via relative /ws so Vite proxy works locally, on LAN, and over cloudflared/ngrok!

import type { ClanId, InputSnapshot, SimAction, WorldState } from '../core/state';
import { getWalkableHeight, resolveMovementWithSlide } from '../world/terrain';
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
  onPong?: (rttMs: number) => void;
  onError: (message: string) => void;
  onClose: () => void;
}

const STAGE_SPEED_MUL = {
  CHICK: 1.0,
  JUVENILE: 1.06,
  LEADER: 1.12,
  EMPEROR: 1.18,
} as const;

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
  private localServerTarget: { x: number; y: number; z: number } | null = null;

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
          case 'PONG':
            this.cb.onPong?.(Math.max(0, Math.round(performance.now() - msg.ts)));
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

  public sendPing(): void {
    this.send({ type: 'PING', ts: performance.now() });
  }

  public disconnect(): void {
    this.ws?.close();
    this.ws = null;
    this.connected = false;
    this.targets.clear();
    this.localServerTarget = null;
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
    state.worldEvent = snap.worldEvent;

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

    // Reconcile dynamic Alpine Event resource nodes cleanly
    const hSet = new Set(snap.harvestedIds);
    const baseResources = state.resources.filter((r) => !r.id.startsWith('ev-'));
    if (snap.extraResources && snap.extraResources.length > 0) {
      state.resources = baseResources.concat(snap.extraResources);
    } else {
      state.resources = baseResources;
    }
    for (const r of state.resources) {
      r.harvested = hSet.has(r.id);
    }

    // Reconcile chickens cleanly while preserving predicted local motion & smooth remote targets
    const existingById = new Map(state.chickens.map((c) => [c.id, c]));
    const aliveIds = new Set<string>();
    const nextList = snap.chickens.map((sc) => {
      aliveIds.add(sc.id);
      const prev = existingById.get(sc.id);
      if (sc.id === snap.localPlayerId) {
        this.localServerTarget = { x: sc.x, y: sc.y, z: sc.z };
        if (prev && Math.hypot(prev.x - sc.x, prev.z - sc.z) < 6) {
          return {
            ...sc,
            x: prev.x,
            y: prev.y,
            z: prev.z,
            vx: prev.vx,
            vy: prev.vy,
            vz: prev.vz,
            yaw: prev.yaw,
            grounded: prev.grounded,
            stamina: prev.stamina,
            dashTimer: prev.dashTimer,
            animState: prev.animState,
            animTime: prev.animTime,
          };
        }
        return { ...sc };
      }
      this.targets.set(sc.id, { x: sc.x, y: sc.y, z: sc.z, yaw: sc.yaw });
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

  /** Instant 60 FPS client-side prediction for local leader chicken (matches stepMultiplayerTick). */
  public predictLocalPlayer(state: WorldState, input: InputSnapshot, dt: number): void {
    const p = state.chickens.find((c) => c.id === state.localPlayerId);
    if (!p) return;

    p.attackCooldown = Math.max(0, p.attackCooldown - dt);
    p.hitFlashTimer = Math.max(0, p.hitFlashTimer - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.actionTimer = Math.max(0, p.actionTimer - dt);
    p.submitTimer = Math.max(0, p.submitTimer - dt);

    const canMove = input.cameraMode === 'ACTION' && p.submitTimer <= 1.1;
    const fx = -Math.sin(input.cameraYaw);
    const fz = -Math.cos(input.cameraYaw);
    const rx = Math.cos(input.cameraYaw);
    const rz = -Math.sin(input.cameraYaw);
    let wx = canMove ? fx * input.moveForward + rx * input.moveRight : 0;
    let wz = canMove ? fz * input.moveForward + rz * input.moveRight : 0;
    const wLen = Math.hypot(wx, wz);
    const moving = wLen > 0.05;
    if (moving) {
      wx /= wLen;
      wz /= wLen;
    }

    const stageMul = STAGE_SPEED_MUL[p.growthStage];
    const sprinting = moving && input.dashHeld && p.stamina > 3;
    const speed = (sprinting ? 16.4 : 9.6) * stageMul;
    if (canMove && input.dashBurstPressed && p.stamina >= 10 && p.dashTimer <= 0.04) {
      const dx = moving ? wx : -Math.sin(input.cameraYaw);
      const dz = moving ? wz : -Math.cos(input.cameraYaw);
      p.vx = dx * (speed + 11.5);
      p.vz = dz * (speed + 11.5);
      p.dashTimer = 0.28;
      p.stamina = Math.max(0, p.stamina - 12);
      p.animState = 'DASH';
    } else if (sprinting) {
      p.stamina = Math.max(0, p.stamina - dt * 22);
      p.dashTimer = Math.max(p.dashTimer, 0.14);
    } else {
      p.stamina = Math.min(p.maxStamina, p.stamina + dt * 20);
    }

    const moveDamp = 1 - Math.exp(-(moving ? 28 : 24) * dt);
    p.vx += (wx * speed - p.vx) * moveDamp;
    p.vz += (wz * speed - p.vz) * moveDamp;

    if (canMove && input.jumpPressed) {
      p.vy = 7.9;
      p.grounded = false;
    }

    const res = resolveMovementWithSlide(p.x + p.vx * dt, p.z + p.vz * dt, p.vx, p.vz, 0.78);
    p.x = res.x;
    p.z = res.z;
    p.vx = res.vx;
    p.vz = res.vz;

    const gy = getWalkableHeight(p.x, p.z);
    p.vy -= 22.5 * dt;
    p.y += p.vy * dt;
    if (p.y <= gy) {
      p.y = gy;
      p.vy = 0;
      p.grounded = true;
    }

    const hSp = Math.hypot(p.vx, p.vz);
    if (moving && hSp > 0.25) p.yaw = lerpAngle(p.yaw, Math.atan2(-wx, -wz), 1 - Math.exp(-22 * dt));

    if (p.submitTimer > 0) p.animState = 'SUBMIT';
    else if (p.actionTimer > 0 && (p.animState === 'ATTACK' || p.animState === 'PECK')) {
      /* keep current action pose */
    } else if (!p.grounded || p.dashTimer > 0) p.animState = 'DASH';
    else if (hSp > 10.5) p.animState = 'RUN';
    else if (hSp > 0.6) p.animState = 'WALK';
    else p.animState = 'IDLE';
    p.animTime += dt * (sprinting ? 1.6 : 1.0);
  }

  /** Smooth 60 FPS interpolation for remote entities & gentle reconciliation for local player. */
  public interpolate(state: WorldState, dt: number): void {
    const k = 1 - Math.exp(-14 * dt);
    const pull = 1 - Math.exp(-5 * dt);
    for (const c of state.chickens) {
      if (c.id === state.localPlayerId) {
        const t = this.localServerTarget;
        if (!t) continue;
        const dist = Math.hypot(t.x - c.x, t.z - c.z);
        if (dist > 5.0) {
          c.x = t.x;
          c.y = t.y;
          c.z = t.z;
        } else if (dist > 0.75) {
          c.x += (t.x - c.x) * pull;
          c.z += (t.z - c.z) * pull;
          c.y = Math.max(c.y, getWalkableHeight(c.x, c.z));
        }
        continue;
      }
      const t = this.targets.get(c.id);
      if (!t) continue;
      if (Math.hypot(t.x - c.x, t.z - c.z) > 10) {
        c.x = t.x;
        c.y = t.y;
        c.z = t.z;
        c.yaw = t.yaw;
      } else {
        c.x += (t.x - c.x) * k;
        c.y += (t.y - c.y) * k;
        c.z += (t.z - c.z) * k;
        c.yaw = lerpAngle(c.yaw, t.yaw, k);
      }
    }
  }
}
