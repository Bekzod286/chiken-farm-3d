// Shared pure-TypeScript multiplayer protocol between Vite client & Node.js ws server.
// Zero Three.js dependencies.

import type {
  AlpineEventState,
  CampEntity,
  ChickenEntity,
  ClanId,
  ClanState,
  DiplomaticStatus,
  FlockOrder,
  InputSnapshot,
  Inventory,
  ResourceNode,
  ResourceType,
  SimAction,
  SimEvent,
  ToastMessage,
  VictoryProgress,
} from '../core/state';

export interface RoomSlot {
  clanId: ClanId;
  playerId: string | null;
  name: string;
  ready: boolean;
  isHost: boolean;
  isBot: boolean;
}

export interface LobbyState {
  code: string;
  started: boolean;
  hostId: string;
  slots: RoomSlot[];
}

export interface ChatMessage {
  id: number;
  sender: string;
  clanId: ClanId;
  text: string;
  ts: number;
}

export interface PvpOffer {
  id: string;
  fromClan: ClanId;
  toClan: ClanId;
  fromName: string;
  kind: 'ALLIANCE' | 'TRADE';
  offerType?: ResourceType;
  offerAmount?: number;
  receiveType?: ResourceType;
  receiveAmount?: number;
  expiresAt: number;
}

export interface NetClanMeta {
  inventory: Inventory;
  authority: number;
  flockOrder: FlockOrder;
  maxFlockSize: number;
  unlockedWeaponTier: 0 | 1 | 2 | 3;
  unlockedArmorTier: 0 | 1 | 2 | 3;
  leaderId: string;
  leaderName: string;
  humanControlled: boolean;
}

export interface NetWorldSnapshot {
  elapsed: number;
  timeOfDay: number;
  localClanId: ClanId;
  localPlayerId: string;
  humanClans: ClanId[];
  chickens: ChickenEntity[];
  harvestedIds: string[];
  extraResources?: ResourceNode[];
  worldEvent: AlpineEventState | null;
  camps: CampEntity[];
  clans: Record<ClanId, ClanState>;
  clanMeta: Record<ClanId, NetClanMeta>;
  relations: Record<ClanId, Record<ClanId, DiplomaticStatus>>;
  pendingOffers: PvpOffer[];
  victory: VictoryProgress;
  events: SimEvent[];
  toasts: ToastMessage[];
}

export type ClientMessage =
  | { type: 'CREATE_ROOM'; name: string }
  | { type: 'JOIN_ROOM'; code: string; name: string }
  | { type: 'UPDATE_PLAYER'; name?: string; clanId?: ClanId; ready?: boolean }
  | { type: 'START_MATCH' }
  | { type: 'INPUT'; input: InputSnapshot }
  | { type: 'ACTION'; action: SimAction }
  | { type: 'RESPOND_OFFER'; offerId: string; accept: boolean }
  | { type: 'CHAT'; text: string }
  | { type: 'PING'; ts: number };

export type ServerMessage =
  | { type: 'WELCOME'; playerId: string }
  | { type: 'LOBBY_UPDATE'; lobby: LobbyState }
  | { type: 'MATCH_START'; clanId: ClanId; leaderId: string; roomCode: string; snapshot: NetWorldSnapshot }
  | { type: 'STATE_SNAPSHOT'; snapshot: NetWorldSnapshot }
  | { type: 'CHAT_BROADCAST'; message: ChatMessage }
  | { type: 'OFFER_RECEIVED'; offer: PvpOffer }
  | { type: 'OFFER_RESOLVED'; offerId: string; accepted: boolean; summary: string }
  | { type: 'PONG'; ts: number }
  | { type: 'ERROR'; message: string };
