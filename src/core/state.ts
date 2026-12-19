// Core types, constants, and initial world state factory for Stage 2.
// Pure TypeScript — zero Three.js dependencies so Stage 3 multiplayer can reuse this directly.

import {
  BARN_POS,
  CLAN_PADS,
  NEST_SPAWN_POS,
  getTerrainHeight,
  getWaterLevel,
  getStreamCenterX,
} from '../world/terrain';
import type { ChatMessage, NetClanMeta, PvpOffer, RoomSlot } from '../net/protocol';

export const PROJECT_NAME = 'Чикен Фарм: Альпийская Цивилизация';
export const PROTAGONIST_NAME = 'Пошкон лайф';

export type GamePhase = 'HATCHING' | 'PLAYING';
export type CameraMode = 'ACTION' | 'STRATEGIST';
export type GrowthStage = 'CHICK' | 'JUVENILE' | 'LEADER' | 'EMPEROR';
export type ChickenRole = 'PLAYER' | 'ALLY' | 'WILD' | 'BULLY' | 'CLAN_UNIT' | 'COURIER';
export type FlockOrder = 'FOLLOW' | 'GATHER' | 'GUARD' | 'ATTACK';
export type FlockRole = 'GATHERER' | 'FIGHTER' | 'GUARD' | 'COURIER';
export type DiplomaticStatus = 'WAR' | 'NEUTRAL' | 'TRADE_PACT' | 'ALLIANCE';
export type ClanArchetype = 'PLAYER' | 'MILITARIST' | 'TRADER' | 'SABOTEUR';
export type BuildingType =
  | 'ROOST'
  | 'GRANARY'
  | 'PALISADE'
  | 'BASTION'
  | 'WATCHTOWER'
  | 'FORGE'
  | 'TRADE_POST';
export type VictoryType = 'MILITARY' | 'DIPLOMATIC' | 'ECONOMIC';

export type ChickenAnimState =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'PECK'
  | 'THREAT'
  | 'DASH'
  | 'ATTACK'
  | 'HURT'
  | 'SUBMIT';

export type ResourceType = 'GRAIN' | 'WOOD' | 'STONE' | 'GOLD_SEED';
export type ClanId = 'ALPINE_SUN' | 'MATTERHORN_CREST' | 'BROOK_VALLEY' | 'PINE_RIDGE';
export type QuestStepId =
  | 'GATHER_GRAIN'
  | 'DEAL_WITH_BULLY'
  | 'RECRUIT_WILD'
  | 'FOUND_CAMP'
  | 'EXPLORE_VALLEY';

export interface CourierPayload {
  fromClan: ClanId;
  toClan: ClanId;
  offerType: ResourceType;
  offerAmount: number;
  receiveType: ResourceType;
  receiveAmount: number;
  returning: boolean;
  completed: boolean;
}

export interface ChickenEntity {
  id: string;
  name: string;
  role: ChickenRole;
  flockRole: FlockRole;
  clanId: ClanId | null;
  growthStage: GrowthStage;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  vy: number;
  yaw: number; // 0 = facing North (-Z)
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  hunger: number;
  maxHunger: number;
  loyalty: number; // 0..100 (ally desertion < 15%, warning < 35%)
  loyaltyWarned: boolean;
  trust: number; // 0..100 (neutral hard-recruiting threshold = 100)
  aggression: number; // 0..1 (dominant birds telegraph & peck outcast player)
  telegraphTimer: number; // 0.7s windup warning before pecking!
  pacifiedTimer: number; // pacified by [C] submission or [E] feeding
  submitTimer: number; // player bowing animation
  weaponTier: 0 | 1 | 2 | 3; // 1=Claws, 2=Iron Spurs, 3=Forged Alpine Spurs
  armorTier: 0 | 1 | 2 | 3;  // 1=Straw Shield, 2=Leather Chest, 3=Thimble Helmet & Tin Plates
  courierData?: CourierPayload;
  animState: ChickenAnimState;
  animTime: number;
  grounded: boolean;
  hitFlashTimer: number;
  attackCooldown: number;
  dashTimer: number;
  actionTimer: number;
  aiHomeX: number;
  aiHomeZ: number;
  aiTargetX: number;
  aiTargetZ: number;
  aiTimer: number;
  bullyDefeated: boolean;
  followIndex: number;
  paletteIndex: number;
  gatheringNodeId: string | null;
}

export interface ResourceNode {
  id: string;
  type: ResourceType;
  x: number;
  y: number;
  z: number;
  amount: number;
  harvested: boolean;
  respawnTimer: number;
  bobPhase: number;
}

export interface CampEntity {
  id: string;
  name: string;
  clanId: ClanId;
  x: number;
  y: number;
  z: number;
  radius: number;
  createdAt: number;
  buildings: BuildingType[];
  citadelLevel: 1 | 2 | 3;
  hp: number;
  maxHp: number;
}

export interface ClanState {
  id: ClanId;
  name: string;
  shortName: string;
  archetype: ClanArchetype;
  color: string;
  colorHex: number;
  baseX: number;
  baseZ: number;
  radius: number;
  baseHp: number;
  maxBaseHp: number;
  citadelLevel: 1 | 2 | 3;
  capturedBy: ClanId | null;
  relation: DiplomaticStatus; // with Player
  trustScore: number; // 0..100 with Player
  resources: Inventory;
  buildings: BuildingType[];
  aiTimer: number;
  sabotageCooldown: number;
  raidCooldown: number;
}

export interface ClanZone {
  id: ClanId;
  name: string;
  color: string;
  x: number;
  z: number;
  radius: number;
  discovered: boolean;
}

export interface WorldPrompt {
  key: string;
  label: string;
  x: number;
  y: number;
  z: number;
  accent: 'gold' | 'green' | 'red' | 'blue';
}

export interface QuestBeacon {
  x: number;
  y: number;
  z: number;
  label: string;
  color: 'gold' | 'red' | 'green';
  secondary?: { x: number; y: number; z: number; label: string; color: 'green' };
}

export interface QuestState {
  currentStep: QuestStepId;
  stepIndex: number; // 1..4 (5 for freeplay)
  title: string;
  description: string;
  progress: number;
  target: number;
  grainCollected: number;
  bullyResolved: boolean;
  bullyResolution: 'NONE' | 'FOUGHT' | 'SHELTERED';
  shelterTimer: number;
  recruitedCount: number;
  completedAllOnboarding: boolean;
}

export interface VictoryProgress {
  achieved: VictoryType | null;
  dismissed: boolean;
  military: number; // 0..3
  diplomaticAllies: number; // 0..2
  authority: number; // 0..100 (need >= 80)
  goldSeeds: number; // need >= 500
  citadelLevel: number; // need >= 3
}

export type AlpineEventType = 'GOLDEN_HARVEST' | 'HAWK_SHADOW' | 'VETERAN_WANDERER';

export interface AlpineEventState {
  id: number;
  type: AlpineEventType;
  title: string;
  subtitle: string;
  x: number;
  z: number;
  radius: number;
  remaining: number;
  duration: number;
  startX?: number;
  startZ?: number;
  endX?: number;
  endZ?: number;
}

export type SimEventType =
  | 'EGG_CRACK'
  | 'HATCH_COMPLETE'
  | 'PICKUP'
  | 'ATTACK'
  | 'HIT'
  | 'DASH'
  | 'DODGE'
  | 'JUMP'
  | 'RECRUIT'
  | 'EVOLVE'
  | 'CAMP_FOUNDED'
  | 'QUEST_ADVANCE'
  | 'FOOTSTEP'
  | 'THREAT_WARN'
  | 'SUBMIT'
  | 'FEED'
  | 'FORGE'
  | 'TRADE'
  | 'DESERTION'
  | 'EVENT_START'
  | 'HAWK_SCREECH'
  | 'VICTORY';

export interface SimEvent {
  type: SimEventType;
  x: number;
  y: number;
  z: number;
  resourceType?: ResourceType;
  text?: string;
  value?: number;
  accent?: 'gold' | 'red' | 'green' | 'blue';
}

export interface ToastMessage {
  id: number;
  title: string;
  subtitle: string;
  accent: 'gold' | 'green' | 'red' | 'blue';
  ttl: number;
}

export interface Inventory {
  grain: number;
  wood: number;
  stone: number;
  goldSeeds: number;
}

export type SimAction =
  | { type: 'BUILD_STRUCTURE'; building: BuildingType }
  | { type: 'UPGRADE_CITADEL' }
  | { type: 'CRAFT_WEAPON'; tier: 1 | 2 | 3 }
  | { type: 'CRAFT_ARMOR'; tier: 1 | 2 | 3 }
  | { type: 'SET_FLOCK_ORDER'; order: FlockOrder }
  | { type: 'DIPLO_WAR'; clanId: ClanId }
  | { type: 'DIPLO_PEACE'; clanId: ClanId }
  | { type: 'DIPLO_TRADE_PACT'; clanId: ClanId }
  | { type: 'DIPLO_ALLIANCE'; clanId: ClanId }
  | {
      type: 'START_TRADE';
      clanId: ClanId;
      offerType: ResourceType;
      offerAmount: number;
      receiveType: ResourceType;
      receiveAmount: number;
    }
  | { type: 'RUN_INTRIGUE'; clanId: ClanId };

export interface InputSnapshot {
  moveForward: number;
  moveRight: number;
  cameraYaw: number;
  cameraMode: CameraMode;
  dashHeld: boolean;
  dashBurstPressed?: boolean;
  jumpPressed: boolean;
  interactPressed: boolean;
  attackPressed: boolean;
  buildCampPressed: boolean;
  submitPressed?: boolean;
  bribePressed?: boolean;
  skipHatchPressed: boolean;
  cycleTimeOfDayPressed?: boolean;
  orderPressed?: FlockOrder | null;
  px?: number;
  py?: number;
  pz?: number;
  pyaw?: number;
  pAnim?: ChickenAnimState;
}

export interface WorldState {
  phase: GamePhase;
  hatchProgress: number;
  hatchTarget: number;
  hatchCrackPulse: number;
  elapsed: number;
  timeOfDay: number;
  cameraMode: CameraMode;
  localClanId: ClanId;
  localPlayerId: string;
  isMultiplayer: boolean;
  humanClans: ClanId[];
  clanMeta: Record<ClanId, NetClanMeta>;
  relations: Record<ClanId, Record<ClanId, DiplomaticStatus>>;
  pendingOffers: PvpOffer[];
  chatMessages: ChatMessage[];
  inventory: Inventory;
  authority: number; // 0..100
  flockOrder: FlockOrder;
  maxFlockSize: number;
  unlockedWeaponTier: 0 | 1 | 2 | 3;
  unlockedArmorTier: 0 | 1 | 2 | 3;
  clans: Record<ClanId, ClanState>;
  chickens: ChickenEntity[];
  resources: ResourceNode[];
  camps: CampEntity[];
  clanZones: ClanZone[];
  quest: QuestState;
  victory: VictoryProgress;
  beacon: QuestBeacon | null;
  activePrompt: WorldPrompt | null;
  pendingActions: SimAction[];
  events: SimEvent[];
  toasts: ToastMessage[];
  nextToastId: number;
  nextEntityId: number;
  footstepTimer: number;
  worldEvent: AlpineEventState | null;
  nextWorldEventTimer: number;
  lastWorldEventIndex: number;
}

export const BUILDING_COSTS: Record<BuildingType, { label: string; desc: string; grain: number; wood: number; stone: number; goldSeeds: number; req?: BuildingType }> = {
  ROOST: { label: 'Тёплый Насест', desc: '+4 лимит стаи, рост покорности', grain: 2, wood: 4, stone: 0, goldSeeds: 0 },
  GRANARY: { label: 'Зерновой Амбар', desc: 'Защита от голода, +покорность', grain: 4, wood: 5, stone: 2, goldSeeds: 0 },
  PALISADE: { label: 'Частокол', desc: 'Деревянная ограда лагеря', grain: 0, wood: 6, stone: 0, goldSeeds: 0 },
  BASTION: { label: 'Каменный Бастион', desc: 'Тяжёлые стены защиты (+250 HP)', grain: 0, wood: 2, stone: 8, goldSeeds: 0, req: 'PALISADE' },
  WATCHTOWER: { label: 'Сторожевая Вышка', desc: 'Обзор, фонарь, бонус обороны', grain: 0, wood: 5, stone: 3, goldSeeds: 0 },
  FORGE: { label: 'Кузня Шпор', desc: 'Открывает ковку ур.2–3 доспехов', grain: 0, wood: 5, stone: 6, goldSeeds: 2 },
  TRADE_POST: { label: 'Торговый Пост', desc: 'Бонус +2 Золотых семени со сделок', grain: 3, wood: 5, stone: 2, goldSeeds: 0 },
};

export const WEAPON_TIERS: Record<1 | 2 | 3, { label: string; dmg: number; wood: number; stone: number; goldSeeds: number; reqForge: boolean }> = {
  1: { label: 'Острые когти', dmg: 36, wood: 2, stone: 1, goldSeeds: 0, reqForge: false },
  2: { label: 'Железные шпоры', dmg: 50, wood: 2, stone: 5, goldSeeds: 2, reqForge: true },
  3: { label: 'Альпийские шпоры', dmg: 68, wood: 2, stone: 8, goldSeeds: 6, reqForge: true },
};

export const ARMOR_TIERS: Record<1 | 2 | 3, { label: string; reduce: number; grain: number; wood: number; stone: number; goldSeeds: number; reqForge: boolean }> = {
  1: { label: 'Соломенный щиток', reduce: 0.22, grain: 3, wood: 2, stone: 0, goldSeeds: 0, reqForge: false },
  2: { label: 'Кожаный нагрудник', reduce: 0.42, grain: 2, wood: 3, stone: 4, goldSeeds: 2, reqForge: true },
  3: { label: 'Шлем-напёрсток и латы', reduce: 0.62, grain: 0, wood: 2, stone: 8, goldSeeds: 6, reqForge: true },
};

function makeChicken(
  id: string,
  name: string,
  role: ChickenRole,
  x: number,
  z: number,
  opts: Partial<ChickenEntity> = {},
): ChickenEntity {
  const y = getTerrainHeight(x, z);
  return {
    id,
    name,
    role,
    flockRole: opts.flockRole ?? (role === 'COURIER' ? 'COURIER' : role === 'BULLY' ? 'FIGHTER' : 'GATHERER'),
    clanId: opts.clanId ?? null,
    growthStage: opts.growthStage ?? 'JUVENILE',
    x,
    y,
    z,
    vx: 0,
    vz: 0,
    vy: 0,
    yaw: opts.yaw ?? 0,
    hp: opts.hp ?? 100,
    maxHp: opts.maxHp ?? 100,
    stamina: opts.stamina ?? 100,
    maxStamina: opts.maxStamina ?? 100,
    hunger: opts.hunger ?? 92,
    maxHunger: opts.maxHunger ?? 100,
    loyalty: opts.loyalty ?? (role === 'ALLY' || role === 'CLAN_UNIT' ? 68 : 0),
    loyaltyWarned: false,
    trust: opts.trust ?? 10,
    aggression: opts.aggression ?? 0.25,
    telegraphTimer: 0,
    pacifiedTimer: 0,
    submitTimer: 0,
    weaponTier: opts.weaponTier ?? 0,
    armorTier: opts.armorTier ?? 0,
    courierData: opts.courierData,
    animState: 'IDLE',
    animTime: Math.random() * 10,
    grounded: true,
    hitFlashTimer: 0,
    attackCooldown: 0,
    dashTimer: 0,
    actionTimer: 0,
    aiHomeX: x,
    aiHomeZ: z,
    aiTargetX: x,
    aiTargetZ: z,
    aiTimer: 1 + Math.random() * 2.5,
    bullyDefeated: false,
    followIndex: opts.followIndex ?? 0,
    paletteIndex: opts.paletteIndex ?? 0,
    gatheringNodeId: null,
  };
}

function makeNode(
  id: string,
  type: ResourceType,
  x: number,
  z: number,
  amount: number,
  idx: number,
): ResourceNode {
  const rawY = getTerrainHeight(x, z);
  const y = Math.max(rawY, getWaterLevel(z) - 0.05);
  return {
    id,
    type,
    x,
    y,
    z,
    amount,
    harvested: false,
    respawnTimer: 0,
    bobPhase: idx * 0.9,
  };
}

export function createInitialWorldState(): WorldState {
  const clanMeta: Record<ClanId, { name: string; shortName: string; archetype: ClanArchetype; color: string; colorHex: number; relation: DiplomaticStatus; trust: number; buildings: BuildingType[] }> = {
    ALPINE_SUN: {
      name: 'Пошкон лайф',
      shortName: 'Пошкон',
      archetype: 'PLAYER',
      color: '#34d399',
      colorHex: 0x34d399,
      relation: 'ALLIANCE',
      trust: 100,
      buildings: [],
    },
    MATTERHORN_CREST: {
      name: 'Железный Гребень',
      shortName: 'Гребень',
      archetype: 'MILITARIST',
      color: '#e5484d',
      colorHex: 0xe5484d,
      relation: 'WAR',
      trust: 12,
      buildings: ['PALISADE', 'WATCHTOWER', 'FORGE'],
    },
    BROOK_VALLEY: {
      name: 'Альпийские Клювы',
      shortName: 'Клювы',
      archetype: 'TRADER',
      color: '#3b9eff',
      colorHex: 0x3b9eff,
      relation: 'NEUTRAL',
      trust: 46,
      buildings: ['GRANARY', 'TRADE_POST'],
    },
    PINE_RIDGE: {
      name: 'Горные Тени',
      shortName: 'Тени',
      archetype: 'SABOTEUR',
      color: '#a855f7',
      colorHex: 0xa855f7,
      relation: 'NEUTRAL',
      trust: 24,
      buildings: ['ROOST', 'PALISADE'],
    },
  };

  const clans = {} as Record<ClanId, ClanState>;
  const clanZones: ClanZone[] = [];

  for (const pad of CLAN_PADS) {
    const m = clanMeta[pad.id];
    clans[pad.id] = {
      id: pad.id,
      name: m.name,
      shortName: m.shortName,
      archetype: m.archetype,
      color: m.color,
      colorHex: m.colorHex,
      baseX: pad.x,
      baseZ: pad.z,
      radius: pad.radius,
      baseHp: pad.id === 'ALPINE_SUN' ? 250 : 320,
      maxBaseHp: pad.id === 'ALPINE_SUN' ? 250 : 320,
      citadelLevel: 1,
      capturedBy: null,
      relation: m.relation,
      trustScore: m.trust,
      resources: { grain: 25, wood: 20, stone: 15, goldSeeds: 12 },
      buildings: [...m.buildings],
      aiTimer: 8 + Math.random() * 5,
      sabotageCooldown: 38,
      raidCooldown: 48,
    };

    clanZones.push({
      id: pad.id,
      name: m.name,
      color: m.color,
      x: pad.x,
      z: pad.z,
      radius: pad.radius,
      discovered: pad.id === 'ALPINE_SUN',
    });
  }

  const chickens: ChickenEntity[] = [
    // Protagonist «Пошкон лайф» starts as an outcast chick!
    makeChicken('player', PROTAGONIST_NAME, 'PLAYER', NEST_SPAWN_POS.x, NEST_SPAWN_POS.z, {
      clanId: 'ALPINE_SUN',
      growthStage: 'CHICK',
      yaw: 0.14,
      hp: 100,
      maxHp: 100,
      stamina: 100,
      maxStamina: 100,
      hunger: 88,
      loyalty: 100,
      weaponTier: 0,
      armorTier: 0,
      paletteIndex: 0,
    }),

    // Two aggressive dominant neutral roosters guarding grain & farmyard!
    makeChicken('bully-1', 'Задира Альп', 'BULLY', BARN_POS.x - 2, BARN_POS.z - 10, {
      clanId: null,
      growthStage: 'LEADER',
      yaw: -0.3,
      hp: 95,
      maxHp: 95,
      aggression: 0.92,
      trust: 0,
      weaponTier: 1,
      paletteIndex: 5,
    }),
    makeChicken('bully-2', 'Грозный Клюв', 'BULLY', -1, 4, {
      clanId: null,
      growthStage: 'JUVENILE',
      yaw: 0.4,
      hp: 75,
      maxHp: 75,
      aggression: 0.78,
      trust: 5,
      paletteIndex: 3,
    }),

    // Neutral meadow chickens requiring feed [E] / submit [C] / sparring [F] (NO 1-click recruit!)
    makeChicken('wild-1', 'Зорька', 'WILD', 6, 8, { paletteIndex: 1, yaw: 2.3, trust: 15, aggression: 0.2 }),
    makeChicken('wild-2', 'Берна', 'WILD', -5, -16, { paletteIndex: 2, yaw: 0.9, trust: 10, aggression: 0.35 }),
    makeChicken('wild-3', 'Фрида', 'WILD', 24, 9, { paletteIndex: 3, yaw: -1.2, trust: 5, aggression: 0.55 }),
    makeChicken('wild-4', 'Марта', 'WILD', -24, -18, { paletteIndex: 4, yaw: 1.8, trust: 15, aggression: 0.25 }),
    makeChicken('wild-5', 'Грета', 'WILD', 14, -28, { paletteIndex: 1, yaw: 2.9, trust: 10, aggression: 0.3 }),
    makeChicken('wild-6', 'Ромашка', 'WILD', -22, 16, { paletteIndex: 2, yaw: -2.0, trust: 20, aggression: 0.15 }),

    // Rival Clan #1: Железный Гребень (Militarists — RED)
    makeChicken('crest-lead', 'Воевода Гребня', 'CLAN_UNIT', -34, -36, {
      clanId: 'MATTERHORN_CREST', growthStage: 'LEADER', flockRole: 'FIGHTER', loyalty: 75,
      aggression: 1.0, hp: 130, maxHp: 130, weaponTier: 2, armorTier: 2, paletteIndex: 5,
    }),
    makeChicken('crest-1', 'Копьенос', 'CLAN_UNIT', -37, -33, {
      clanId: 'MATTERHORN_CREST', growthStage: 'JUVENILE', flockRole: 'FIGHTER', loyalty: 62,
      aggression: 0.95, hp: 100, maxHp: 100, weaponTier: 1, armorTier: 1, paletteIndex: 3,
    }),
    makeChicken('crest-2', 'Страж Утёса', 'CLAN_UNIT', -30, -39, {
      clanId: 'MATTERHORN_CREST', growthStage: 'JUVENILE', flockRole: 'GUARD', loyalty: 60,
      aggression: 0.9, hp: 100, maxHp: 100, weaponTier: 1, armorTier: 1, paletteIndex: 5,
    }),

    // Rival Clan #2: Альпийские Клювы (Traders — BLUE)
    makeChicken('brook-lead', 'Купец Клювов', 'CLAN_UNIT', 42, -9, {
      clanId: 'BROOK_VALLEY', growthStage: 'LEADER', flockRole: 'COURIER', loyalty: 80,
      aggression: 0.35, hp: 115, maxHp: 115, weaponTier: 1, armorTier: 2, paletteIndex: 2,
    }),
    makeChicken('brook-1', 'Мостовщик', 'CLAN_UNIT', 39, -12, {
      clanId: 'BROOK_VALLEY', growthStage: 'JUVENILE', flockRole: 'GATHERER', loyalty: 68,
      aggression: 0.3, hp: 90, maxHp: 90, armorTier: 1, paletteIndex: 1,
    }),
    makeChicken('brook-2', 'Дозорный Ручья', 'CLAN_UNIT', 44, -6, {
      clanId: 'BROOK_VALLEY', growthStage: 'JUVENILE', flockRole: 'GUARD', loyalty: 65,
      aggression: 0.4, hp: 95, maxHp: 95, weaponTier: 1, armorTier: 1, paletteIndex: 4,
    }),

    // Rival Clan #3: Горные Тени (Saboteurs & Recruiters — PURPLE)
    makeChicken('pine-lead', 'Тень Хребта', 'CLAN_UNIT', -2, -50, {
      clanId: 'PINE_RIDGE', growthStage: 'LEADER', flockRole: 'FIGHTER', loyalty: 72,
      aggression: 0.65, hp: 120, maxHp: 120, weaponTier: 2, armorTier: 1, paletteIndex: 4,
    }),
    makeChicken('pine-1', 'Лазутчик', 'CLAN_UNIT', -6, -48, {
      clanId: 'PINE_RIDGE', growthStage: 'JUVENILE', flockRole: 'GATHERER', loyalty: 55,
      aggression: 0.5, hp: 90, maxHp: 90, weaponTier: 1, paletteIndex: 4,
    }),
    makeChicken('pine-2', 'Шёпот Ели', 'CLAN_UNIT', 3, -52, {
      clanId: 'PINE_RIDGE', growthStage: 'JUVENILE', flockRole: 'FIGHTER', loyalty: 58,
      aggression: 0.55, hp: 95, maxHp: 95, weaponTier: 1, armorTier: 1, paletteIndex: 3,
    }),
  ];

  const resources: ResourceNode[] = [
    makeNode('grain-1', 'GRAIN', -3, 15, 2, 1),
    makeNode('grain-2', 'GRAIN', -6, 12, 2, 2),
    makeNode('grain-3', 'GRAIN', -9, 9, 2, 3),
    makeNode('grain-4', 'GRAIN', -12, 6, 2, 4),
    makeNode('grain-5', 'GRAIN', -7, 4, 2, 5),
    makeNode('grain-6', 'GRAIN', -15, 3, 2, 6),
    makeNode('grain-7', 'GRAIN', -10, 14, 2, 7),
    makeNode('grain-8', 'GRAIN', -4, 6, 2, 8),
    makeNode('grain-9', 'GRAIN', -14, -1, 2, 9),
    makeNode('grain-10', 'GRAIN', 4, 14, 2, 10),
    makeNode('grain-11', 'GRAIN', 26, -6, 3, 11),
    makeNode('grain-12', 'GRAIN', -22, -26, 3, 12),

    makeNode('wood-1', 'WOOD', -21, 8, 3, 13),
    makeNode('wood-2', 'WOOD', -24, -6, 3, 14),
    makeNode('wood-3', 'WOOD', 9, 17, 3, 15),
    makeNode('wood-4', 'WOOD', 32, -16, 3, 16),
    makeNode('wood-5', 'WOOD', -8, -32, 3, 17),
    makeNode('wood-6', 'WOOD', 12, -46, 3, 18),

    makeNode('stone-1', 'STONE', -28, 2, 2, 19),
    makeNode('stone-2', 'STONE', 8, -22, 2, 20),
    makeNode('stone-3', 'STONE', 40, 4, 2, 21),
    makeNode('stone-4', 'STONE', -32, -32, 3, 22),
    makeNode('stone-5', 'STONE', -18, -48, 3, 23),

    makeNode('gold-1', 'GOLD_SEED', getStreamCenterX(2) + 8, 2, 2, 24),
    makeNode('gold-2', 'GOLD_SEED', -2, -46, 2, 25),
    makeNode('gold-3', 'GOLD_SEED', -30, -40, 2, 26),
    makeNode('gold-4', 'GOLD_SEED', 42, -12, 2, 27),
  ];

  const relations: Record<ClanId, Record<ClanId, DiplomaticStatus>> = {
    ALPINE_SUN: { ALPINE_SUN: 'ALLIANCE', MATTERHORN_CREST: 'WAR', BROOK_VALLEY: 'NEUTRAL', PINE_RIDGE: 'NEUTRAL' },
    MATTERHORN_CREST: { ALPINE_SUN: 'WAR', MATTERHORN_CREST: 'ALLIANCE', BROOK_VALLEY: 'NEUTRAL', PINE_RIDGE: 'NEUTRAL' },
    BROOK_VALLEY: { ALPINE_SUN: 'NEUTRAL', MATTERHORN_CREST: 'NEUTRAL', BROOK_VALLEY: 'ALLIANCE', PINE_RIDGE: 'NEUTRAL' },
    PINE_RIDGE: { ALPINE_SUN: 'NEUTRAL', MATTERHORN_CREST: 'NEUTRAL', BROOK_VALLEY: 'NEUTRAL', PINE_RIDGE: 'ALLIANCE' },
  };

  const clanMetaMap: Record<ClanId, NetClanMeta> = {
    ALPINE_SUN: {
      inventory: { grain: 6, wood: 8, stone: 6, goldSeeds: 10 },
      authority: 20, flockOrder: 'FOLLOW', maxFlockSize: 4, unlockedWeaponTier: 0, unlockedArmorTier: 0,
      leaderId: 'player', leaderName: PROTAGONIST_NAME, humanControlled: true,
    },
    MATTERHORN_CREST: {
      inventory: { grain: 25, wood: 20, stone: 15, goldSeeds: 12 },
      authority: 35, flockOrder: 'GUARD', maxFlockSize: 6, unlockedWeaponTier: 2, unlockedArmorTier: 2,
      leaderId: 'crest-lead', leaderName: 'Воевода Гребня', humanControlled: false,
    },
    BROOK_VALLEY: {
      inventory: { grain: 25, wood: 20, stone: 15, goldSeeds: 12 },
      authority: 35, flockOrder: 'GUARD', maxFlockSize: 6, unlockedWeaponTier: 1, unlockedArmorTier: 2,
      leaderId: 'brook-lead', leaderName: 'Купец Клювов', humanControlled: false,
    },
    PINE_RIDGE: {
      inventory: { grain: 25, wood: 20, stone: 15, goldSeeds: 12 },
      authority: 35, flockOrder: 'GUARD', maxFlockSize: 6, unlockedWeaponTier: 2, unlockedArmorTier: 1,
      leaderId: 'pine-lead', leaderName: 'Тень Хребта', humanControlled: false,
    },
  };

  return {
    phase: 'HATCHING',
    hatchProgress: 0,
    hatchTarget: 5,
    hatchCrackPulse: 0,
    elapsed: 0,
    timeOfDay: 0.43,
    cameraMode: 'ACTION',
    localClanId: 'ALPINE_SUN',
    localPlayerId: 'player',
    isMultiplayer: false,
    humanClans: ['ALPINE_SUN'],
    clanMeta: clanMetaMap,
    relations,
    pendingOffers: [],
    chatMessages: [],
    inventory: clanMetaMap.ALPINE_SUN.inventory,
    authority: 20,
    flockOrder: 'FOLLOW',
    maxFlockSize: 4,
    unlockedWeaponTier: 0,
    unlockedArmorTier: 0,
    clans,
    chickens,
    resources,
    camps: [],
    clanZones,
    quest: {
      currentStep: 'GATHER_GRAIN',
      stepIndex: 1,
      title: 'Собери 10 зерна у амбара',
      description: 'Иди по маяку к полю [E]. Крупные птицы агрессивны — пригнись [C]!',
      progress: 0,
      target: 10,
      grainCollected: 0,
      bullyResolved: false,
      bullyResolution: 'NONE',
      shelterTimer: 0,
      recruitedCount: 0,
      completedAllOnboarding: false,
    },
    victory: {
      achieved: null,
      dismissed: false,
      military: 0,
      diplomaticAllies: 0,
      authority: 20,
      goldSeeds: 10,
      citadelLevel: 1,
    },
    beacon: {
      x: -3,
      y: getTerrainHeight(-3, 15),
      z: 15,
      label: 'Зерно у амбара',
      color: 'gold',
    },
    activePrompt: null,
    pendingActions: [],
    events: [],
    toasts: [],
    nextToastId: 1,
    nextEntityId: 100,
    footstepTimer: 0,
    worldEvent: null,
    nextWorldEventTimer: 32,
    lastWorldEventIndex: -1,
  };
}

/** Create authoritative Multiplayer WorldState with 1-4 human players + automatic AI clan fill. */
export function createMultiplayerWorldState(slots: RoomSlot[]): WorldState {
  const state = createInitialWorldState();
  state.phase = 'PLAYING';
  state.isMultiplayer = true;
  state.humanClans = [];
  state.quest.currentStep = 'EXPLORE_VALLEY';
  state.quest.completedAllOnboarding = true;
  state.quest.stepIndex = 5;
  state.quest.title = 'Мультиплеер: 4 Клана Альп';
  state.quest.description = 'Развивай базу [B], торгуй и заключай альянсы [T], пиши в чат [Enter]!';

  // Spawn coordinates close enough to spot neighbors while owning distinct clan zones
  const mpSpawns: Record<ClanId, { x: number; z: number; yaw: number }> = {
    ALPINE_SUN: { x: 2, z: 10, yaw: -0.6 },
    BROOK_VALLEY: { x: 14, z: 4, yaw: 1.4 }, // right by the wooden bridge for instant player visibility!
    PINE_RIDGE: { x: -2, z: -26, yaw: 3.1 },
    MATTERHORN_CREST: { x: -22, z: -20, yaw: -2.2 },
  };

  for (const slot of slots) {
    const cid = slot.clanId;
    const meta = state.clanMeta[cid];
    const clan = state.clans[cid];
    const isHuman = slot.playerId !== null && !slot.isBot;
    meta.humanControlled = isHuman;

    if (isHuman) {
      state.humanClans.push(cid);
      meta.leaderName = slot.name || clan.name;
      meta.inventory = { grain: 10, wood: 14, stone: 10, goldSeeds: 14 };
      meta.authority = 32;
      meta.maxFlockSize = 6;

      // Ensure each human player has a real starting camp right on their clan pad
      const padX = cid === 'BROOK_VALLEY' ? 42 : cid === 'PINE_RIDGE' ? -2 : cid === 'MATTERHORN_CREST' ? -34 : 0;
      const padZ = cid === 'BROOK_VALLEY' ? -10 : cid === 'PINE_RIDGE' ? -52 : cid === 'MATTERHORN_CREST' ? -38 : 10;
      if (!state.camps.some((c) => c.clanId === cid)) {
        state.camps.push({
          id: `camp-${cid}`,
          name: `Лагерь: ${meta.leaderName}`,
          clanId: cid,
          x: padX,
          y: getTerrainHeight(padX, padZ),
          z: padZ,
          radius: 14,
          createdAt: 0,
          buildings: [...clan.buildings],
          citadelLevel: 1,
          hp: 300,
          maxHp: 300,
        });
      }

      const leader = state.chickens.find((c) => c.id === meta.leaderId);
      if (leader) {
        leader.role = 'PLAYER';
        leader.name = meta.leaderName;
        leader.growthStage = 'JUVENILE';
        leader.x = mpSpawns[cid].x;
        leader.z = mpSpawns[cid].z;
        leader.y = getTerrainHeight(leader.x, leader.z);
        leader.yaw = mpSpawns[cid].yaw;
        leader.loyalty = 100;
        leader.hp = 140;
        leader.maxHp = 140;
      }
    }
  }

  // Default bilateral relations between human players to NEUTRAL so PvP diplomacy/trade shines immediately
  for (const a of state.humanClans) {
    for (const b of state.humanClans) {
      if (a !== b) {
        state.relations[a][b] = 'NEUTRAL';
        state.relations[b][a] = 'NEUTRAL';
      }
    }
  }

  return state;
}
