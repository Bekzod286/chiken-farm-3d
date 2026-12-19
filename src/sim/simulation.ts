// Pure decoupled Stage 2 simulation engine.
// Zero Three.js dependencies so Stage 3 multiplayer can reuse directly.
// Preserves all sliding boulder/tree/fence collisions from terrain.ts.

import {
  ARMOR_TIERS,
  BUILDING_COSTS,
  WEAPON_TIERS,
  type BuildingType,
  type ChickenEntity,
  type ClanId,
  type FlockRole,
  type InputSnapshot,
  type Inventory,
  type ResourceNode,
  type ResourceType,
  type SimAction,
  type WorldState,
} from '../core/state';
import {
  BARN_POS,
  BARN_SHELTER_RADIUS,
  getBiomeInfo,
  getWalkableHeight,
  resolveMovementWithSlide,
} from '../world/terrain';
import { stepAlpineEvents } from './alpineEvents';

const STAGE_SPEED_MUL: Record<ChickenEntity['growthStage'], number> = {
  CHICK: 1.0,
  JUVENILE: 1.06,
  LEADER: 1.12,
  EMPEROR: 1.18,
};

function angleDiff(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerpAngle(from: number, to: number, t: number): number {
  return from + angleDiff(from, to) * Math.min(1, t);
}

function pushToast(
  state: WorldState,
  title: string,
  subtitle: string,
  accent: 'gold' | 'green' | 'red' | 'blue',
  ttl = 4.2,
): void {
  state.toasts.push({
    id: state.nextToastId++,
    title,
    subtitle,
    accent,
    ttl,
  });
  if (state.toasts.length > 3) {
    state.toasts.shift();
  }
}

export function getPlayer(state: WorldState): ChickenEntity {
  return state.chickens[0];
}

function getBully(state: WorldState): ChickenEntity | undefined {
  return state.chickens.find((c) => c.role === 'BULLY' && !c.bullyDefeated);
}

function getPlayerCamp(state: WorldState) {
  return state.camps[0] ?? null;
}

function hasResources(inv: Inventory, g: number, w: number, s: number, gs: number): boolean {
  return inv.grain >= g && inv.wood >= w && inv.stone >= s && inv.goldSeeds >= gs;
}

function spendResources(inv: Inventory, g: number, w: number, s: number, gs: number): void {
  inv.grain -= g;
  inv.wood -= w;
  inv.stone -= s;
  inv.goldSeeds -= gs;
}

function addResource(inv: Inventory, type: ResourceType, amount: number): void {
  if (type === 'GRAIN') inv.grain += amount;
  else if (type === 'WOOD') inv.wood += amount;
  else if (type === 'STONE') inv.stone += amount;
  else inv.goldSeeds += amount;
}

function getWeaponDamage(tier: 0 | 1 | 2 | 3, growth: ChickenEntity['growthStage']): number {
  const base = tier === 0 ? 24 : WEAPON_TIERS[tier].dmg;
  const stageBonus = growth === 'EMPEROR' ? 20 : growth === 'LEADER' ? 12 : growth === 'JUVENILE' ? 5 : 0;
  return base + stageBonus;
}

function getArmorReduction(tier: 0 | 1 | 2 | 3): number {
  return tier === 0 ? 0 : ARMOR_TIERS[tier].reduce;
}

function isHostileToPlayer(state: WorldState, c: ChickenEntity): boolean {
  if (c.role === 'BULLY' && !c.bullyDefeated) return c.aggression > 0.45 && c.pacifiedTimer <= 0;
  if (c.role === 'CLAN_UNIT' && c.clanId && c.clanId !== 'ALPINE_SUN') {
    const clan = state.clans[c.clanId];
    return clan.relation === 'WAR' && clan.capturedBy === null;
  }
  return false;
}

function findNearestGrainNode(state: WorldState, x: number, z: number): ResourceNode | null {
  let best: ResourceNode | null = null;
  let bestDist = Infinity;
  for (const node of state.resources) {
    if (node.harvested || node.type !== 'GRAIN') continue;
    const d = Math.hypot(node.x - x, node.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = node;
    }
  }
  return best;
}

function findNearestResourceNode(state: WorldState, x: number, z: number): ResourceNode | null {
  let best: ResourceNode | null = null;
  let bestDist = Infinity;
  for (const node of state.resources) {
    if (node.harvested) continue;
    const d = Math.hypot(node.x - x, node.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = node;
    }
  }
  return best;
}

function findNearestNeutralBird(state: WorldState, x: number, z: number): ChickenEntity | null {
  let best: ChickenEntity | null = null;
  let bestDist = Infinity;
  for (const c of state.chickens) {
    if (c.role !== 'WILD' && !(c.role === 'BULLY' && !c.bullyDefeated)) continue;
    const d = Math.hypot(c.x - x, c.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

function spawnCourier(
  state: WorldState,
  fromClan: ClanId,
  toClan: ClanId,
  offerType: ResourceType,
  offerAmount: number,
  receiveType: ResourceType,
  receiveAmount: number,
): void {
  const player = getPlayer(state);
  const camp = getPlayerCamp(state);
  const sx = fromClan === 'ALPINE_SUN' ? (camp ? camp.x : player.x) : state.clans[fromClan].baseX;
  const sz = fromClan === 'ALPINE_SUN' ? (camp ? camp.z : player.z) : state.clans[fromClan].baseZ;
  const sy = getWalkableHeight(sx, sz);

  const courier: ChickenEntity = {
    id: `courier-${state.nextEntityId++}`,
    name: 'Курьер с тюком',
    role: 'COURIER',
    flockRole: 'COURIER',
    clanId: fromClan,
    growthStage: 'JUVENILE',
    x: sx,
    y: sy,
    z: sz,
    vx: 0,
    vz: 0,
    vy: 0,
    yaw: 0,
    hp: 95,
    maxHp: 95,
    stamina: 100,
    maxStamina: 100,
    hunger: 100,
    maxHunger: 100,
    loyalty: 100,
    loyaltyWarned: false,
    trust: 100,
    aggression: 0,
    telegraphTimer: 0,
    pacifiedTimer: 99,
    submitTimer: 0,
    weaponTier: 0,
    armorTier: 1,
    courierData: {
      fromClan,
      toClan,
      offerType,
      offerAmount,
      receiveType,
      receiveAmount,
      returning: false,
      completed: false,
    },
    animState: 'RUN',
    animTime: 0,
    grounded: true,
    hitFlashTimer: 0,
    attackCooldown: 0,
    dashTimer: 0,
    actionTimer: 0,
    aiHomeX: sx,
    aiHomeZ: sz,
    aiTargetX: state.clans[toClan].baseX,
    aiTargetZ: state.clans[toClan].baseZ,
    aiTimer: 0,
    bullyDefeated: false,
    followIndex: 0,
    paletteIndex: 2,
    gatheringNodeId: null,
  };
  state.chickens.push(courier);
}

export function processPendingActions(state: WorldState): void {
  if (state.pendingActions.length === 0) return;
  const actions = state.pendingActions.splice(0, state.pendingActions.length);
  const player = getPlayer(state);

  for (const act of actions) {
    handleAction(state, player, act);
  }
}

function ensurePlayerCamp(state: WorldState, player: ChickenEntity): void {
  if (state.camps.length > 0) return;
  const gy = getWalkableHeight(player.x, player.z);
  state.camps.push({
    id: 'camp-1',
    name: 'Гнездо Пошкон лайф',
    clanId: 'ALPINE_SUN',
    x: player.x,
    y: gy,
    z: player.z,
    radius: 16,
    createdAt: state.elapsed,
    buildings: [],
    citadelLevel: 1,
    hp: 250,
    maxHp: 250,
  });
  state.clans.ALPINE_SUN.baseX = player.x;
  state.clans.ALPINE_SUN.baseZ = player.z;
  state.events.push({ type: 'CAMP_FOUNDED', x: player.x, y: gy + 1, z: player.z });
}

function handleAction(state: WorldState, player: ChickenEntity, act: SimAction): void {
  switch (act.type) {
    case 'SET_FLOCK_ORDER': {
      state.flockOrder = act.order;
      const names = {
        FOLLOW: 'Следовать',
        GATHER: 'Собирать ресурсы',
        GUARD: 'Охранять базу',
        ATTACK: 'Атаковать цель',
      };
      pushToast(state, `Приказ стае: ${names[act.order]}`, 'Все бойцы выполняют команду.', 'gold', 2.6);
      break;
    }

    case 'BUILD_STRUCTURE': {
      ensurePlayerCamp(state, player);
      const camp = getPlayerCamp(state)!;
      const b: BuildingType = act.building;
      if (camp.buildings.includes(b)) {
        pushToast(state, 'Уже построено', BUILDING_COSTS[b].label, 'blue', 2.2);
        return;
      }
      const spec = BUILDING_COSTS[b];
      if (spec.req && !camp.buildings.includes(spec.req)) {
        pushToast(state, 'Требуется постройка', `Сначала построй: ${BUILDING_COSTS[spec.req].label}`, 'red', 3.0);
        return;
      }
      if (!hasResources(state.inventory, spec.grain, spec.wood, spec.stone, spec.goldSeeds)) {
        pushToast(state, 'Не хватает ресурсов', `Нужно: 🌾${spec.grain} 🪵${spec.wood} 🪨${spec.stone} ✨${spec.goldSeeds}`, 'red', 3.2);
        return;
      }
      spendResources(state.inventory, spec.grain, spec.wood, spec.stone, spec.goldSeeds);
      camp.buildings.push(b);
      state.clans.ALPINE_SUN.buildings = [...camp.buildings];

      if (b === 'ROOST') {
        state.maxFlockSize += 4;
        for (const c of state.chickens) {
          if (c.role === 'ALLY') c.loyalty = Math.min(100, c.loyalty + 12);
        }
      } else if (b === 'BASTION') {
        camp.maxHp += 250;
        camp.hp = camp.maxHp;
      }
      state.authority = Math.min(100, state.authority + 7);
      state.events.push({ type: 'FORGE', x: camp.x, y: camp.y + 1, z: camp.z });
      pushToast(state, `Построено: ${spec.label}!`, spec.desc, 'green', 3.8);
      break;
    }

    case 'UPGRADE_CITADEL': {
      ensurePlayerCamp(state, player);
      const camp = getPlayerCamp(state)!;
      if (camp.citadelLevel >= 3) return;
      const next = (camp.citadelLevel + 1) as 2 | 3;
      const wood = next === 2 ? 12 : 20;
      const stone = next === 2 ? 12 : 22;
      const gs = next === 2 ? 6 : 15;
      if (!hasResources(state.inventory, 0, wood, stone, gs)) {
        pushToast(state, 'Не хватает ресурсов', `Цитадель ур.${next}: 🪵${wood} 🪨${stone} ✨${gs}`, 'red', 3.2);
        return;
      }
      spendResources(state.inventory, 0, wood, stone, gs);
      camp.citadelLevel = next;
      state.clans.ALPINE_SUN.citadelLevel = next;
      camp.maxHp += 200;
      camp.hp = camp.maxHp;
      state.authority = Math.min(100, state.authority + 14);
      state.events.push({ type: 'EVOLVE', x: camp.x, y: camp.y + 1.5, z: camp.z });
      pushToast(state, `Цитадель ур.${next}!`, 'Могущество вашего клана выросло.', 'gold', 4.0);
      break;
    }

    case 'CRAFT_WEAPON': {
      const spec = WEAPON_TIERS[act.tier];
      const camp = getPlayerCamp(state);
      if (spec.reqForge && (!camp || !camp.buildings.includes('FORGE'))) {
        pushToast(state, 'Нужна Кузня Шпор', 'Построй Кузню Шпор в лагере [B].', 'red', 3.0);
        return;
      }
      if (act.tier <= state.unlockedWeaponTier) return;
      if (!hasResources(state.inventory, 0, spec.wood, spec.stone, spec.goldSeeds)) {
        pushToast(state, 'Не хватает ресурсов', `Нужно: 🪵${spec.wood} 🪨${spec.stone} ✨${spec.goldSeeds}`, 'red', 3.0);
        return;
      }
      spendResources(state.inventory, 0, spec.wood, spec.stone, spec.goldSeeds);
      state.unlockedWeaponTier = act.tier;
      for (const c of state.chickens) {
        if (c.role === 'PLAYER' || c.role === 'ALLY') {
          c.weaponTier = act.tier;
          if (c.role === 'ALLY') c.loyalty = Math.min(100, c.loyalty + 14);
        }
      }
      state.authority = Math.min(100, state.authority + 6);
      state.events.push({ type: 'FORGE', x: player.x, y: player.y + 1, z: player.z });
      pushToast(state, `Выковано: ${spec.label}!`, 'Оружие отображается на всех бойцах стаи.', 'gold', 4.2);
      break;
    }

    case 'CRAFT_ARMOR': {
      const spec = ARMOR_TIERS[act.tier];
      const camp = getPlayerCamp(state);
      if (spec.reqForge && (!camp || !camp.buildings.includes('FORGE'))) {
        pushToast(state, 'Нужна Кузня Шпор', 'Построй Кузню Шпор в лагере [B].', 'red', 3.0);
        return;
      }
      if (act.tier <= state.unlockedArmorTier) return;
      if (!hasResources(state.inventory, spec.grain, spec.wood, spec.stone, spec.goldSeeds)) {
        pushToast(state, 'Не хватает ресурсов', `Нужно: 🌾${spec.grain} 🪵${spec.wood} 🪨${spec.stone} ✨${spec.goldSeeds}`, 'red', 3.0);
        return;
      }
      spendResources(state.inventory, spec.grain, spec.wood, spec.stone, spec.goldSeeds);
      state.unlockedArmorTier = act.tier;
      for (const c of state.chickens) {
        if (c.role === 'PLAYER' || c.role === 'ALLY') {
          c.armorTier = act.tier;
          if (c.role === 'ALLY') c.loyalty = Math.min(100, c.loyalty + 15);
        }
      }
      state.authority = Math.min(100, state.authority + 6);
      state.events.push({ type: 'FORGE', x: player.x, y: player.y + 1, z: player.z });
      pushToast(state, `Экипировано: ${spec.label}!`, 'Доспехи надеты на 3D-модели вашей стаи!', 'gold', 4.2);
      break;
    }

    case 'DIPLO_WAR': {
      const clan = state.clans[act.clanId];
      if (!clan || clan.id === 'ALPINE_SUN' || clan.capturedBy) return;
      clan.relation = 'WAR';
      clan.trustScore = Math.max(0, clan.trustScore - 35);
      pushToast(state, `Война: ${clan.name}!`, 'Их отряды атакуют вас и ваших курьеров.', 'red', 4.0);
      break;
    }

    case 'DIPLO_PEACE': {
      const clan = state.clans[act.clanId];
      if (!clan || clan.id === 'ALPINE_SUN' || clan.capturedBy) return;
      if (!hasResources(state.inventory, 4, 0, 0, 2)) {
        pushToast(state, 'Нужна дань мира', '4 зерна и 2 золотых семени.', 'red', 3.0);
        return;
      }
      spendResources(state.inventory, 4, 0, 0, 2);
      clan.relation = 'NEUTRAL';
      clan.trustScore = Math.min(100, clan.trustScore + 18);
      state.events.push({ type: 'TRADE', x: player.x, y: player.y + 1, z: player.z });
      pushToast(state, `Перемирие: ${clan.name}`, 'Вражда временно остановлена.', 'blue', 3.5);
      break;
    }

    case 'DIPLO_TRADE_PACT': {
      const clan = state.clans[act.clanId];
      if (!clan || clan.id === 'ALPINE_SUN' || clan.capturedBy) return;
      if (clan.relation === 'WAR') {
        pushToast(state, 'Идёт война', 'Сначала заключите перемирие.', 'red', 3.0);
        return;
      }
      if (!hasResources(state.inventory, 3, 0, 0, 1)) {
        pushToast(state, 'Нужно 3 зерна и 1 золото', 'Для торгового пакта.', 'red', 3.0);
        return;
      }
      spendResources(state.inventory, 3, 0, 0, 1);
      clan.relation = 'TRADE_PACT';
      clan.trustScore = Math.min(100, clan.trustScore + 22);
      state.authority = Math.min(100, state.authority + 5);
      state.events.push({ type: 'TRADE', x: player.x, y: player.y + 1, z: player.z });
      pushToast(state, `Торговый пакт: ${clan.name}`, 'Теперь можно отправлять караваны курьеров!', 'green', 3.8);
      break;
    }

    case 'DIPLO_ALLIANCE': {
      const clan = state.clans[act.clanId];
      if (!clan || clan.id === 'ALPINE_SUN' || clan.capturedBy) return;
      if (clan.relation === 'WAR') {
        pushToast(state, 'Сначала мир', 'Нельзя заключить альянс в состоянии войны.', 'red', 3.0);
        return;
      }
      if (clan.trustScore < 45) {
        pushToast(state, 'Недостаточно доверия', `Нужно доверие ≥ 45 (сейчас ${Math.round(clan.trustScore)}). Поторгуйте или заключите пакт!`, 'red', 3.8);
        return;
      }
      if (!hasResources(state.inventory, 0, 0, 0, 4)) {
        pushToast(state, 'Нужно 4 Золотых семени', 'Для скрепления союза.', 'red', 3.0);
        return;
      }
      spendResources(state.inventory, 0, 0, 0, 4);
      clan.relation = 'ALLIANCE';
      clan.trustScore = Math.min(100, clan.trustScore + 25);
      state.authority = Math.min(100, state.authority + 14);
      state.events.push({ type: 'EVOLVE', x: player.x, y: player.y + 1, z: player.z });
      pushToast(state, `АЛЬЯНС: ${clan.name}!`, 'Союзник не атакует и помогает в обороне долины.', 'green', 4.6);
      break;
    }

    case 'START_TRADE': {
      const clan = state.clans[act.clanId];
      if (!clan || clan.id === 'ALPINE_SUN' || clan.capturedBy) return;
      if (clan.relation === 'WAR') {
        pushToast(state, 'В состоянии войны', 'Торговля недоступна.', 'red', 2.8);
        return;
      }
      const need: Inventory = { grain: 0, wood: 0, stone: 0, goldSeeds: 0 };
      addResource(need, act.offerType, act.offerAmount);
      if (!hasResources(state.inventory, need.grain, need.wood, need.stone, need.goldSeeds)) {
        pushToast(state, 'Не хватает ресурса для сделки', 'Соберите больше ресурсов в долине.', 'red', 3.0);
        return;
      }
      spendResources(state.inventory, need.grain, need.wood, need.stone, need.goldSeeds);
      spawnCourier(state, 'ALPINE_SUN', clan.id, act.offerType, act.offerAmount, act.receiveType, act.receiveAmount);
      state.events.push({ type: 'TRADE', x: player.x, y: player.y + 1, z: player.z });
      pushToast(
        state,
        `Курьер вышел к «${clan.shortName}»!`,
        'Птица с тюком бежит по долине — берегите от врагов!',
        'gold',
        4.4,
      );
      break;
    }

    case 'RUN_INTRIGUE': {
      const clan = state.clans[act.clanId];
      if (!clan || clan.id === 'ALPINE_SUN' || clan.capturedBy) return;
      if (!hasResources(state.inventory, 0, 0, 0, 4)) {
        pushToast(state, 'Нужно 4 Золотых семени', 'Чтобы подкупить бойцов чужого клана.', 'red', 3.0);
        return;
      }
      spendResources(state.inventory, 0, 0, 0, 4);
      const target = state.chickens.find((c) => c.role === 'CLAN_UNIT' && c.clanId === clan.id);
      if (target) {
        target.loyalty = Math.max(0, target.loyalty - 42);
        if (target.loyalty < 15) {
          target.role = 'ALLY';
          target.clanId = 'ALPINE_SUN';
          target.loyalty = 68;
          target.followIndex = state.chickens.filter((x) => x.role === 'ALLY').length;
          state.authority = Math.min(100, state.authority + 10);
          state.events.push({ type: 'RECRUIT', x: target.x, y: target.y + 1, z: target.z });
          pushToast(state, `Переманивание успешно!`, `${target.name} предал ${clan.name} и перешёл к вам!`, 'green', 4.6);
        } else {
          pushToast(state, `Интрига удалась!`, `Покорность бойца «${target.name}» упала до ${Math.round(target.loyalty)}%.`, 'blue', 4.0);
        }
      }
      clan.trustScore = Math.max(0, clan.trustScore - 10);
      break;
    }
  }
}

function updateQuestAndBeacon(state: WorldState): void {
  const player = getPlayer(state);
  const q = state.quest;

  if (q.currentStep === 'GATHER_GRAIN') {
    q.stepIndex = 1;
    q.title = 'Собери 10 зерна у амбара';
    q.description = 'Иди по маяку [E]. Задиры агрессивны — прояви покорность [C]!';
    q.progress = Math.min(q.grainCollected, 10);
    q.target = 10;

    const nearestGrain = findNearestGrainNode(state, player.x, player.z);
    state.beacon = nearestGrain
      ? { x: nearestGrain.x, y: nearestGrain.y, z: nearestGrain.z, label: 'Зерно', color: 'gold' }
      : { x: BARN_POS.x + 4, y: getWalkableHeight(BARN_POS.x + 4, BARN_POS.z + 6), z: BARN_POS.z + 6, label: 'Амбар', color: 'gold' };

    if (q.grainCollected >= 10) {
      q.currentStep = 'DEAL_WITH_BULLY';
      state.events.push({ type: 'QUEST_ADVANCE', x: player.x, y: player.y, z: player.z });
      pushToast(state, 'Шаг 1 выполнен!', 'Задиры охраняют двор: пригнись [C], укройся в амбаре или атакуй [F].', 'red');
      updateQuestAndBeacon(state);
    }
    return;
  }

  if (q.currentStep === 'DEAL_WITH_BULLY') {
    q.stepIndex = 2;
    q.title = 'Укройся, пригнись [C] или дай отпор';
    q.description = 'Удар [F], рывок [Shift] под навес амбара или покорность [C].';
    q.progress = q.bullyResolved ? 1 : Math.min(0.95, q.shelterTimer / 2.2);
    q.target = 1;

    const bully = getBully(state);
    state.beacon = {
      x: bully ? bully.x : BARN_POS.x - 4,
      y: bully ? bully.y : getWalkableHeight(BARN_POS.x - 4, BARN_POS.z - 12),
      z: bully ? bully.z : BARN_POS.z - 12,
      label: 'Задира Альп [F/C]',
      color: 'red',
      secondary: { x: BARN_POS.x, y: getWalkableHeight(BARN_POS.x, BARN_POS.z), z: BARN_POS.z, label: 'Укрытие', color: 'green' },
    };

    if (q.bullyResolved) {
      if (player.growthStage === 'CHICK') {
        player.growthStage = 'JUVENILE';
        player.maxHp = 135;
        player.hp = 135;
        player.maxStamina = 120;
        player.stamina = 120;
        state.authority = Math.min(100, state.authority + 15);
        state.events.push({ type: 'EVOLVE', x: player.x, y: player.y, z: player.z, text: 'Подросток' });
        pushToast(state, 'Эволюция: Подросток!', 'Авторитет вырос! Завоюй доверие дикой курицы [E корм / C / F].', 'gold', 5.0);
      }
      q.currentStep = 'RECRUIT_WILD';
      state.events.push({ type: 'QUEST_ADVANCE', x: player.x, y: player.y, z: player.z });
      updateQuestAndBeacon(state);
    }
    return;
  }

  if (q.currentStep === 'RECRUIT_WILD') {
    q.stepIndex = 3;
    q.title = 'Завоюй доверие и завербуй [E]';
    q.description = 'Нельзя завербовать в 1 клик! Корми зерном [E], пригнись [C] или победи [F].';
    q.progress = Math.min(q.recruitedCount, 1);
    q.target = 1;

    const wild = findNearestNeutralBird(state, player.x, player.z);
    if (wild) {
      state.beacon = { x: wild.x, y: wild.y, z: wild.z, label: `${wild.name} (${Math.round(wild.trust)}%)`, color: 'gold' };
    }

    if (q.recruitedCount >= 1) {
      q.currentStep = 'FOUND_CAMP';
      state.events.push({ type: 'QUEST_ADVANCE', x: player.x, y: player.y, z: player.z });
      pushToast(state, 'Первая союзница!', 'Построй базу и кузню [B] или открой дипломатию [T].', 'green', 5.0);
      updateQuestAndBeacon(state);
    }
    return;
  }

  if (q.currentStep === 'FOUND_CAMP') {
    q.stepIndex = 4;
    q.title = 'Заложи лагерь и кузню [B]';
    q.description = 'Нажми [B], чтобы основать базу, строить укрепления и ковать доспехи!';
    q.progress = Math.min(state.camps.length, 1);
    q.target = 1;

    state.beacon = { x: 4, y: getWalkableHeight(4, 0), z: 0, label: 'База [B]', color: 'green' };

    if (state.camps.length >= 1) {
      if (player.growthStage !== 'LEADER') {
        player.growthStage = 'LEADER';
        player.maxHp = 175;
        player.hp = 175;
        player.maxStamina = 140;
        player.stamina = 140;
        state.authority = Math.min(100, state.authority + 15);
        state.events.push({ type: 'EVOLVE', x: player.x, y: player.y, z: player.z, text: 'Вожак' });
      }
      q.currentStep = 'EXPLORE_VALLEY';
      q.completedAllOnboarding = true;
      q.stepIndex = 5;
      pushToast(state, 'Эволюция: Вожак стаи!', 'Покоряй долину: кузня [B], альянсы и торговля [T], приказы [1-4]!', 'gold', 5.5);
      state.events.push({ type: 'QUEST_ADVANCE', x: player.x, y: player.y, z: player.z });
      updateQuestAndBeacon(state);
    }
    return;
  }

  q.stepIndex = 5;
  q.title = 'Куриная Цивилизация (3 победы)';
  q.description = 'Покори 3 клана, заключи 2 альянса (авторитет ≥ 80%) или накопи 500 золота и Цитадель ур.3.';
  q.progress = state.victory.military + state.victory.diplomaticAllies;
  q.target = 3;

  const rivalWar = (['MATTERHORN_CREST', 'PINE_RIDGE', 'BROOK_VALLEY'] as ClanId[])
    .map((id) => state.clans[id])
    .find((c) => !c.capturedBy && c.relation === 'WAR');
  state.beacon = rivalWar
    ? { x: rivalWar.baseX, y: getWalkableHeight(rivalWar.baseX, rivalWar.baseZ), z: rivalWar.baseZ, label: rivalWar.name, color: 'red' }
    : null;
}

function updateActivePrompt(state: WorldState): void {
  const player = getPlayer(state);
  const interactRadius = 4.9;

  // 1. Enemy clan unit (cannot recruit directly -> bribe with [G] or fight [F])
  for (const c of state.chickens) {
    if (c.role !== 'CLAN_UNIT' || !c.clanId || c.clanId === 'ALPINE_SUN') continue;
    const d = Math.hypot(c.x - player.x, c.z - player.z);
    if (d < 4.9) {
      const clan = state.clans[c.clanId];
      if (clan.relation === 'WAR') {
        state.activePrompt = {
          key: 'F',
          label: `${c.name} · Пок. ${Math.round(c.loyalty)}% ([G] Подкуп 5✨)`,
          x: c.x,
          y: c.y + 2.35,
          z: c.z,
          accent: 'red',
        };
      } else {
        state.activePrompt = {
          key: 'G',
          label: `Переманить ${c.name} (5✨) · Пок. ${Math.round(c.loyalty)}%`,
          x: c.x,
          y: c.y + 2.35,
          z: c.z,
          accent: 'blue',
        };
      }
      return;
    }
  }

  // 2. Neutral/Bully bird (hard recruiting: show trust %!)
  let bestNeutral: ChickenEntity | null = null;
  let nd = interactRadius;
  for (const c of state.chickens) {
    if (c.role !== 'WILD' && !(c.role === 'BULLY' && !c.bullyDefeated)) continue;
    const d = Math.hypot(c.x - player.x, c.z - player.z);
    if (d < nd) {
      nd = d;
      bestNeutral = c;
    }
  }
  if (bestNeutral) {
    const pct = Math.round(bestNeutral.trust);
    if (pct >= 100) {
      state.activePrompt = { key: 'E', label: `Принять в стаю: ${bestNeutral.name}`, x: bestNeutral.x, y: bestNeutral.y + 2.15, z: bestNeutral.z, accent: 'green' };
    } else if (bestNeutral.aggression > 0.5 && bestNeutral.pacifiedTimer <= 0) {
      state.activePrompt = { key: 'C', label: `Опасен! Покорность [C] / Бой [F] · ${pct}%`, x: bestNeutral.x, y: bestNeutral.y + 2.25, z: bestNeutral.z, accent: 'red' };
    } else {
      state.activePrompt = { key: 'E', label: `Бросить корм (3🌾) · Доверие ${pct}%`, x: bestNeutral.x, y: bestNeutral.y + 2.15, z: bestNeutral.z, accent: 'gold' };
    }
    return;
  }

  // 3. Nearby resource node
  let bestNode: ResourceNode | null = null;
  let rDist = interactRadius;
  for (const node of state.resources) {
    if (node.harvested) continue;
    const d = Math.hypot(node.x - player.x, node.z - player.z);
    if (d < rDist) {
      rDist = d;
      bestNode = node;
    }
  }
  if (bestNode) {
    const labelMap = {
      GRAIN: 'Собрать зерно',
      WOOD: 'Взять дерево / солому',
      STONE: 'Добыть камень / металл',
      GOLD_SEED: 'Взять золотое семя!',
    };
    state.activePrompt = {
      key: 'E',
      label: labelMap[bestNode.type],
      x: bestNode.x,
      y: bestNode.y + 1.9,
      z: bestNode.z,
      accent: bestNode.type === 'GOLD_SEED' ? 'gold' : 'green',
    };
    return;
  }

  // 4. Enemy stronghold siege prompt
  for (const cid of ['MATTERHORN_CREST', 'BROOK_VALLEY', 'PINE_RIDGE'] as ClanId[]) {
    const clan = state.clans[cid];
    if (clan.capturedBy || clan.relation !== 'WAR') continue;
    if (Math.hypot(player.x - clan.baseX, player.z - clan.baseZ) < clan.radius + 2) {
      state.activePrompt = {
        key: 'F',
        label: `Штурм базы «${clan.shortName}» (${Math.round(clan.baseHp)} HP)`,
        x: clan.baseX,
        y: getWalkableHeight(clan.baseX, clan.baseZ) + 3.2,
        z: clan.baseZ,
        accent: 'red',
      };
      return;
    }
  }

  state.activePrompt = null;
}

function updatePlayer(state: WorldState, input: InputSnapshot, dt: number): void {
  const player = getPlayer(state);
  player.attackCooldown = Math.max(0, player.attackCooldown - dt);
  player.hitFlashTimer = Math.max(0, player.hitFlashTimer - dt);
  player.dashTimer = Math.max(0, player.dashTimer - dt);
  player.actionTimer = Math.max(0, player.actionTimer - dt);
  player.submitTimer = Math.max(0, player.submitTimer - dt);

  player.hunger = Math.max(15, player.hunger - dt * 0.18);

  // Submission stance [C] — disarms nearby aggressive neutrals & builds respect!
  if (input.submitPressed && player.submitTimer <= 0) {
    player.submitTimer = 2.4;
    player.animState = 'SUBMIT';
    state.events.push({ type: 'SUBMIT', x: player.x, y: player.y + 0.8, z: player.z });

    let calmed = 0;
    for (const c of state.chickens) {
      if (c.role !== 'WILD' && c.role !== 'BULLY') continue;
      if (Math.hypot(c.x - player.x, c.z - player.z) < 9.5) {
        c.telegraphTimer = 0;
        c.pacifiedTimer = Math.max(c.pacifiedTimer, 12);
        c.trust = Math.min(100, c.trust + 24);
        calmed++;
      }
    }
    if (calmed > 0) {
      pushToast(state, 'Покорность проявлена!', `Успокоено птиц: ${calmed}. Теперь можно бросить корм [E].`, 'blue', 3.4);
    } else {
      pushToast(state, 'Поза покорности', 'Подойди ближе к агрессивной птице, чтобы снять вражду.', 'blue', 2.4);
    }
  }

  // Bribe enemy clan bird [G]
  if (input.bribePressed) {
    const enemy = state.chickens.find(
      (c) => c.role === 'CLAN_UNIT' && c.clanId && c.clanId !== 'ALPINE_SUN' && Math.hypot(c.x - player.x, c.z - player.z) < 5.5,
    );
    if (!enemy) {
      pushToast(state, 'Нет цели рядом', 'Подойди к бойцу чужого клана и нажми [G] (5✨).', 'blue', 2.6);
    } else if (state.inventory.goldSeeds < 5) {
      pushToast(state, 'Нужно 5 Золотых семян', 'Чтобы переманить чужого бойца.', 'red', 3.0);
    } else {
      state.inventory.goldSeeds -= 5;
      enemy.loyalty = Math.max(0, enemy.loyalty - 45);
      state.events.push({ type: 'FEED', x: enemy.x, y: enemy.y + 1, z: enemy.z });
      if (enemy.loyalty < 15) {
        enemy.role = 'ALLY';
        enemy.clanId = 'ALPINE_SUN';
        enemy.loyalty = 70;
        enemy.followIndex = state.chickens.filter((x) => x.role === 'ALLY').length;
        state.authority = Math.min(100, state.authority + 10);
        state.events.push({ type: 'RECRUIT', x: enemy.x, y: enemy.y + 1, z: enemy.z });
        pushToast(state, `${enemy.name} переметнулся!`, 'Золотые семена сломили его верность!', 'green', 4.4);
      } else {
        pushToast(state, 'Подкуп сработал', `Покорность «${enemy.name}» снижена до ${Math.round(enemy.loyalty)}%!`, 'gold', 3.2);
      }
    }
  }

  // Tactical order keys [1-4]
  if (input.orderPressed) {
    state.pendingActions.push({ type: 'SET_FLOCK_ORDER', order: input.orderPressed });
  }

  // Movement (camera-relative in ACTION mode; Strategist pans camera)
  const canMove = input.cameraMode === 'ACTION' && player.submitTimer <= 1.2;
  const forwardX = -Math.sin(input.cameraYaw);
  const forwardZ = -Math.cos(input.cameraYaw);
  const rightX = Math.cos(input.cameraYaw);
  const rightZ = -Math.sin(input.cameraYaw);

  let wishX = 0;
  let wishZ = 0;
  if (canMove) {
    wishX = forwardX * input.moveForward + rightX * input.moveRight;
    wishZ = forwardZ * input.moveForward + rightZ * input.moveRight;
  }
  const wishLen = Math.hypot(wishX, wishZ);
  const isMoving = wishLen > 0.05;
  if (isMoving) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const stageMul = STAGE_SPEED_MUL[player.growthStage];
  const sprinting = canMove && isMoving && input.dashHeld && player.stamina > 3;
  const speed = (sprinting ? 16.4 : 9.6) * stageMul;

  // Crisp Shift Dodge Burst (rewards timing against enemy windup telegraphs!)
  if (canMove && input.dashBurstPressed && player.stamina >= 10 && player.dashTimer <= 0.04) {
    const dirX = isMoving ? wishX : -Math.sin(input.cameraYaw);
    const dirZ = isMoving ? wishZ : -Math.cos(input.cameraYaw);
    player.vx = dirX * (speed + 11.5);
    player.vz = dirZ * (speed + 11.5);
    player.dashTimer = 0.28;
    player.stamina = Math.max(0, player.stamina - 12);
    player.animState = 'DASH';
    state.events.push({ type: 'DASH', x: player.x, y: player.y + 0.4, z: player.z });

    const dodgedEnemy = state.chickens.some(
      (c) => c.telegraphTimer > 0 && Math.hypot(c.x - player.x, c.z - player.z) < 7.0,
    );
    if (dodgedEnemy) {
      player.stamina = Math.min(player.maxStamina, player.stamina + 16);
      state.authority = Math.min(100, state.authority + 2);
      state.events.push({ type: 'DODGE', x: player.x, y: player.y + 1.8, z: player.z, text: 'УКЛОНЕНИЕ!', accent: 'blue' });
    }
  } else if (sprinting) {
    player.stamina = Math.max(0, player.stamina - dt * 22);
    player.dashTimer = Math.max(player.dashTimer, 0.14);
  } else {
    player.stamina = Math.min(player.maxStamina, player.stamina + dt * 20);
  }

  // Snappy exponential acceleration & crisp stop (reaches full speed in ~0.09s, zero ice skating!)
  const moveDamp = 1 - Math.exp(-(isMoving ? 28 : 24) * dt);
  player.vx += (wishX * speed - player.vx) * moveDamp;
  player.vz += (wishZ * speed - player.vz) * moveDamp;

  if (canMove && input.jumpPressed) {
    player.vy = 7.9;
    player.grounded = false;
    state.events.push({ type: 'JUMP', x: player.x, y: player.y, z: player.z });
  }

  // Sliding collisions against ALL boulders, trees, fences & walls
  const resolved = resolveMovementWithSlide(player.x + player.vx * dt, player.z + player.vz * dt, player.vx, player.vz, 0.78);
  player.x = resolved.x;
  player.z = resolved.z;
  player.vx = resolved.vx;
  player.vz = resolved.vz;

  const groundY = getWalkableHeight(player.x, player.z);
  player.vy -= 22.5 * dt;
  player.y += player.vy * dt;
  if (player.y <= groundY) {
    player.y = groundY;
    player.vy = 0;
    player.grounded = true;
  }

  const hSpeed = Math.hypot(player.vx, player.vz);
  if (isMoving && hSpeed > 0.25) {
    player.yaw = lerpAngle(player.yaw, Math.atan2(-wishX, -wishZ), 1 - Math.exp(-22 * dt));
  }

  if (player.grounded && hSpeed > 2.2) {
    state.footstepTimer -= dt * (sprinting ? 1.55 : 1.0);
    if (state.footstepTimer <= 0) {
      state.footstepTimer = 0.28;
      state.events.push({ type: 'FOOTSTEP', x: player.x, y: player.y, z: player.z });
    }
  }

  // Snappy Attack / Peck strike [F] or Left Click
  if (input.attackPressed && player.attackCooldown <= 0) {
    player.attackCooldown = 0.36;
    player.actionTimer = 0.26;
    player.animState = 'ATTACK';
    player.stamina = Math.max(0, player.stamina - 6);
    player.vx += -Math.sin(player.yaw) * 8.0;
    player.vz += -Math.cos(player.yaw) * 8.0;
    state.events.push({ type: 'ATTACK', x: player.x, y: player.y, z: player.z });

    const dmg = getWeaponDamage(player.weaponTier, player.growthStage);

    // Hit nearby bird (neutral sparring / bully / hostile clan fighter)
    for (const c of state.chickens) {
      if (c.role === 'PLAYER' || c.role === 'ALLY' || c.role === 'COURIER') continue;
      const dx = c.x - player.x;
      const dz = c.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 4.9) {
        const isCrit = Math.random() < 0.22;
        const reduced = Math.round(dmg * (isCrit ? 1.45 : 1.0) * (1 - getArmorReduction(c.armorTier)));
        c.hp = Math.max(0, c.hp - reduced);
        c.hitFlashTimer = 0.24;
        const invD = dist > 0.01 ? 1 / dist : 1;
        c.vx += dx * invD * (isCrit ? 15 : 12);
        c.vz += dz * invD * (isCrit ? 15 : 12);
        state.events.push({
          type: 'HIT',
          x: c.x,
          y: c.y + 1.4,
          z: c.z,
          value: reduced,
          text: isCrit ? `КРИТ! -${reduced}` : `-${reduced}`,
          accent: isCrit ? 'gold' : 'red',
        });

        if (c.role === 'BULLY' || c.role === 'WILD') {
          if (c.hp <= c.maxHp * 0.35) {
            c.hp = c.maxHp * 0.5;
            c.trust = 100;
            c.pacifiedTimer = 30;
            c.bullyDefeated = c.role === 'BULLY';
            state.authority = Math.min(100, state.authority + 10);
            if (!state.quest.bullyResolved && c.role === 'BULLY') {
              state.quest.bullyResolved = true;
              state.quest.bullyResolution = 'FOUGHT';
            }
            pushToast(state, `${c.name} уступил!`, 'Ты заслужил авторитет. Подойди и прими [E]!', 'gold', 4.0);
          } else {
            c.aggression = Math.max(c.aggression, 0.8);
            c.pacifiedTimer = 0;
          }
        } else if (c.role === 'CLAN_UNIT' && c.clanId) {
          const clan = state.clans[c.clanId];
          clan.relation = 'WAR';
          c.loyalty = Math.max(0, c.loyalty - 12);
          if (c.hp <= 0) {
            c.role = 'WILD';
            c.clanId = null;
            c.hp = c.maxHp * 0.6;
            c.trust = 85;
            c.pacifiedTimer = 25;
            state.authority = Math.min(100, state.authority + 8);
            pushToast(state, `${c.name} повержен!`, 'Он покинул свой клан и готов слушать вас [E].', 'gold', 4.0);
          }
        }
        break;
      }
    }

    // Siege damage against WAR enemy stronghold base!
    for (const cid of ['MATTERHORN_CREST', 'BROOK_VALLEY', 'PINE_RIDGE'] as ClanId[]) {
      const clan = state.clans[cid];
      if (clan.capturedBy || clan.relation !== 'WAR') continue;
      if (Math.hypot(player.x - clan.baseX, player.z - clan.baseZ) < clan.radius + 1.5) {
        clan.baseHp = Math.max(0, clan.baseHp - dmg * 0.85);
        state.events.push({ type: 'HIT', x: clan.baseX, y: getWalkableHeight(clan.baseX, clan.baseZ) + 1.8, z: clan.baseZ });
        if (clan.baseHp <= 0) {
          clan.capturedBy = 'ALPINE_SUN';
          clan.relation = 'ALLIANCE';
          state.authority = Math.min(100, state.authority + 22);
          for (const c of state.chickens) {
            if (c.clanId === cid && c.role === 'CLAN_UNIT') {
              c.role = 'ALLY';
              c.clanId = 'ALPINE_SUN';
              c.loyalty = 62;
              c.followIndex = state.chickens.filter((x) => x.role === 'ALLY').length;
            }
          }
          pushToast(state, `БАЗА ЗАХВАЧЕНА: ${clan.name}!`, 'Побеждённый клан подчинился «Пошкон лайф»!', 'gold', 5.5);
        }
      }
    }
  }

  // Interact [E]: HARD multi-step recruiting OR gather resources
  if (input.interactPressed) {
    let handledBird = false;

    // Block direct recruit of rival clan units!
    const clanUnit = state.chickens.find(
      (c) => c.role === 'CLAN_UNIT' && c.clanId && c.clanId !== 'ALPINE_SUN' && Math.hypot(c.x - player.x, c.z - player.z) < 4.9,
    );
    if (clanUnit) {
      pushToast(
        state,
        'Чужой клан!',
        'Нельзя вербовать напрямую — перемани золотыми семенами [G] или через [T].',
        'red',
        3.6,
      );
      handledBird = true;
    }

    if (!handledBird) {
      const bird = state.chickens.find(
        (c) =>
          (c.role === 'WILD' || (c.role === 'BULLY' && !c.bullyDefeated)) &&
          Math.hypot(c.x - player.x, c.z - player.z) < 4.9,
      );
      if (bird) {
        handledBird = true;
        const allyCount = state.chickens.filter((x) => x.role === 'ALLY').length;
        if (bird.trust >= 100) {
          if (allyCount >= state.maxFlockSize) {
            pushToast(state, 'Стая заполнена!', `Построй Тёплый Насест в [B], чтобы расширить лимит (${state.maxFlockSize}).`, 'blue', 3.5);
          } else {
            const roles: FlockRole[] = ['GATHERER', 'FIGHTER', 'GUARD', 'COURIER'];
            bird.role = 'ALLY';
            bird.clanId = 'ALPINE_SUN';
            bird.flockRole = roles[allyCount % roles.length];
            bird.loyalty = 74;
            bird.loyaltyWarned = false;
            bird.followIndex = allyCount + 1;
            bird.weaponTier = state.unlockedWeaponTier;
            bird.armorTier = state.unlockedArmorTier;
            bird.vy = 4.6;
            bird.grounded = false;
            state.authority = Math.min(100, state.authority + 8);
            state.quest.recruitedCount += 1;
            state.events.push({ type: 'RECRUIT', x: bird.x, y: bird.y + 1, z: bird.z });
            pushToast(state, `${bird.name} в стае!`, `Роль: ${bird.flockRole} · Покорность 74%`, 'green', 4.0);
          }
        } else if (bird.aggression > 0.5 && bird.pacifiedTimer <= 0) {
          // Refuse & telegraph attack!
          bird.telegraphTimer = 0.7;
          bird.animState = 'THREAT';
          state.events.push({ type: 'THREAT_WARN', x: bird.x, y: bird.y + 1, z: bird.z });
          pushToast(state, `${bird.name} отказал и зол!`, 'Сначала прояви покорность [C] или победи в бою [F]!', 'red', 3.6);
        } else if (state.inventory.grain < 3) {
          pushToast(state, 'Мало зерна!', 'Чтобы заслужить доверие, нужно 3 зерна на корм [E].', 'red', 3.0);
        } else {
          state.inventory.grain -= 3;
          bird.trust = Math.min(100, bird.trust + 45);
          bird.pacifiedTimer = 16;
          bird.animState = 'PECK';
          state.events.push({ type: 'FEED', x: bird.x, y: bird.y + 0.8, z: bird.z });
          if (bird.trust >= 100) {
            pushToast(state, `${bird.name} доверяет на 100%!`, 'Нажми [E] ещё раз, чтобы принять в стаю.', 'green', 3.6);
          } else {
            pushToast(state, 'Корм брошен (−3🌾)', `Доверие «${bird.name}»: ${Math.round(bird.trust)}%`, 'gold', 2.8);
          }
        }
      }
    }

    if (!handledBird) {
      let bestNode: ResourceNode | null = null;
      let bestDist = 4.9;
      for (const node of state.resources) {
        if (node.harvested) continue;
        const d = Math.hypot(node.x - player.x, node.z - player.z);
        if (d < bestDist) {
          bestDist = d;
          bestNode = node;
        }
      }
      if (bestNode) {
        bestNode.harvested = true;
        bestNode.respawnTimer = 32;
        player.actionTimer = 0.35;
        player.animState = 'PECK';
        addResource(state.inventory, bestNode.type, bestNode.amount);
        if (bestNode.type === 'GRAIN') {
          state.quest.grainCollected += bestNode.amount;
          player.hunger = Math.min(player.maxHunger, player.hunger + 12);
          player.hp = Math.min(player.maxHp, player.hp + 8);
        } else if (bestNode.type === 'GOLD_SEED') {
          pushToast(state, 'Золотое альпийское семя!', `+${bestNode.amount} ✨`, 'gold');
        }
        state.events.push({ type: 'PICKUP', x: bestNode.x, y: bestNode.y + 0.8, z: bestNode.z, resourceType: bestNode.type });
      }
    }
  }

  // Found Camp on [B] (when no camp exists yet)
  if (input.buildCampPressed && state.camps.length === 0) {
    const biome = getBiomeInfo(player.x, player.z);
    if (biome.isWater) {
      pushToast(state, 'Нельзя строить в ручье', 'Выйди на луг и нажми [B].', 'blue', 3.0);
    } else {
      ensurePlayerCamp(state, player);
      pushToast(state, 'Лагерь основан!', 'Открой [B] для постройки Насеста, Амбара и Кузни!', 'green', 4.5);
    }
  }

  // Barn shelter timer for Quest 2
  if (state.quest.currentStep === 'DEAL_WITH_BULLY' && !state.quest.bullyResolved) {
    const dBarn = Math.hypot(player.x - BARN_POS.x, player.z - BARN_POS.z);
    if (dBarn < BARN_SHELTER_RADIUS) {
      state.quest.shelterTimer += dt;
      if (state.quest.shelterTimer >= 2.2) {
        state.quest.bullyResolved = true;
        state.quest.bullyResolution = 'SHELTERED';
        pushToast(state, 'Ты в безопасности!', 'Ты укрылся под навесом амбара.', 'green');
      }
    } else {
      state.quest.shelterTimer = Math.max(0, state.quest.shelterTimer - dt * 0.6);
    }
  }

  // Discover clan zones
  for (const zone of state.clanZones) {
    if (!zone.discovered && Math.hypot(player.x - zone.x, player.z - zone.z) < zone.radius + 4) {
      zone.discovered = true;
      pushToast(state, `Клан обнаружен: ${zone.name}`, 'Открой [T] для дипломатии и торговли.', 'blue', 4.2);
    }
  }

  // Player animation state
  if (player.submitTimer > 0) {
    player.animState = 'SUBMIT';
  } else if (player.actionTimer > 0 && (player.animState === 'ATTACK' || player.animState === 'PECK')) {
    // Keep action anim
  } else if (!player.grounded || player.dashTimer > 0) {
    player.animState = 'DASH';
  } else if (hSpeed > 10.5) {
    player.animState = 'RUN';
  } else if (hSpeed > 0.6) {
    player.animState = 'WALK';
  } else {
    player.animState = 'IDLE';
  }

  player.animTime += dt * (sprinting ? 1.6 : 1.0);
}

function updateClansAI(state: WorldState, dt: number): void {
  const player = getPlayer(state);
  const camp = getPlayerCamp(state);

  for (const cid of ['MATTERHORN_CREST', 'BROOK_VALLEY', 'PINE_RIDGE'] as ClanId[]) {
    const clan = state.clans[cid];
    if (clan.capturedBy) continue;

    clan.aiTimer -= dt;
    clan.raidCooldown -= dt;
    clan.sabotageCooldown -= dt;

    if (clan.aiTimer <= 0) {
      clan.aiTimer = 14 + Math.random() * 6;
      clan.resources.grain += 3;
      clan.resources.wood += 2;
      clan.resources.stone += 1;

      // Archetype autonomous camp expansion
      if (clan.archetype === 'MILITARIST' && !clan.buildings.includes('BASTION') && clan.resources.stone >= 20) {
        clan.buildings.push('BASTION');
        clan.maxBaseHp += 150;
        clan.baseHp = clan.maxBaseHp;
      } else if (clan.archetype === 'TRADER' && !clan.buildings.includes('ROOST') && clan.resources.wood >= 24) {
        clan.buildings.push('ROOST');
      }
    }

    // Saboteur clan («Горные Тени») tries loyalty sabotage if not allied!
    if (clan.archetype === 'SABOTEUR' && clan.relation !== 'ALLIANCE' && clan.sabotageCooldown <= 0) {
      clan.sabotageCooldown = 48;
      const ally = state.chickens.find((c) => c.role === 'ALLY');
      if (ally && state.phase === 'PLAYING') {
        ally.loyalty = Math.max(0, ally.loyalty - 20);
        pushToast(
          state,
          'Диверсия Горных Теней!',
          `Шпионы снизили покорность «${ally.name}» до ${Math.round(ally.loyalty)}%!`,
          'red',
          4.4,
        );
      }
    }

    // Militarist clan («Железный Гребень») sends patrol raid if at WAR and player built a camp
    if (clan.archetype === 'MILITARIST' && clan.relation === 'WAR' && clan.raidCooldown <= 0 && camp) {
      clan.raidCooldown = 58;
      const raider = state.chickens.find((c) => c.role === 'CLAN_UNIT' && c.clanId === cid && c.flockRole === 'FIGHTER');
      if (raider) {
        raider.aiTargetX = camp.x + (Math.random() - 0.5) * 6;
        raider.aiTargetZ = camp.z + (Math.random() - 0.5) * 6;
        if (Math.hypot(player.x - camp.x, player.z - camp.z) < 40) {
          pushToast(state, 'Набег Железного Гребня!', 'Обороняй лагерь [3] или контратакуй [4]!', 'red', 4.0);
        }
      }
    }
  }
}

function updateNpcChickens(state: WorldState, dt: number): void {
  const player = getPlayer(state);
  const camp = getPlayerCamp(state);
  const hasGranary = camp?.buildings.includes('GRANARY') ?? false;
  const hasRoost = camp?.buildings.includes('ROOST') ?? false;
  const hasTradePost = camp?.buildings.includes('TRADE_POST') ?? false;

  const toRemoveIds: string[] = [];

  for (let i = 1; i < state.chickens.length; i++) {
    const c = state.chickens[i];
    c.hitFlashTimer = Math.max(0, c.hitFlashTimer - dt);
    c.attackCooldown = Math.max(0, c.attackCooldown - dt);
    c.pacifiedTimer = Math.max(0, c.pacifiedTimer - dt);
    c.aiTimer -= dt;

    let desiredVx = 0;
    let desiredVz = 0;
    let wantState: ChickenEntity['animState'] = 'IDLE';

    // 1. PHYSICAL TRADE COURIER running across the valley!
    if (c.role === 'COURIER' && c.courierData) {
      const cd = c.courierData;
      const destX = cd.returning ? (camp ? camp.x : player.x) : state.clans[cd.toClan].baseX;
      const destZ = cd.returning ? (camp ? camp.z : player.z) : state.clans[cd.toClan].baseZ;
      const dx = destX - c.x;
      const dz = destZ - c.z;
      const dist = Math.hypot(dx, dz);

      if (c.hp <= 0) {
        pushToast(state, 'Курьер перехвачен!', 'Враги уничтожили торговый тюк на тракте!', 'red', 4.5);
        toRemoveIds.push(c.id);
        continue;
      }

      if (dist > 3.6) {
        desiredVx = (dx / dist) * 9.8;
        desiredVz = (dz / dist) * 9.8;
        wantState = 'RUN';
      } else if (!cd.returning) {
        cd.returning = true;
        const partner = state.clans[cd.toClan];
        partner.trustScore = Math.min(100, partner.trustScore + 18);
        addResource(state.inventory, cd.receiveType, cd.receiveAmount);
        if (hasTradePost) state.inventory.goldSeeds += 2;
        state.authority = Math.min(100, state.authority + 4);
        state.events.push({ type: 'TRADE', x: c.x, y: c.y + 1, z: c.z });
        pushToast(
          state,
          `Сделка доставлена (${partner.shortName})!`,
          `Получено +${cd.receiveAmount} ${cd.receiveType}${hasTradePost ? ' +2✨ (Пост)' : ''}`,
          'green',
          4.2,
        );
      } else {
        toRemoveIds.push(c.id);
        continue;
      }
    }
    // 2. ALLY FLOCK (Loyalty, Desertion < 15%, & Tactical Orders 1-4!)
    else if (c.role === 'ALLY') {
      // Dynamic loyalty update
      let deltaL = 0;
      if (state.inventory.grain > 0) deltaL += hasGranary ? 1.15 : 0.25;
      else deltaL -= 2.9; // Starvation hurts loyalty fast!
      if (hasRoost) deltaL += 0.6;
      deltaL += (c.weaponTier + c.armorTier) * 0.22;
      const distPlayer = Math.hypot(player.x - c.x, player.z - c.z);
      const distCamp = camp ? Math.hypot(camp.x - c.x, camp.z - c.z) : 99;
      if (distPlayer < 16 || distCamp < 20) deltaL += 0.25;
      else deltaL -= 0.75;

      c.loyalty = Math.max(0, Math.min(100, c.loyalty + deltaL * dt));
      if (c.loyalty < 35 && !c.loyaltyWarned) {
        c.loyaltyWarned = true;
        pushToast(state, `Низкая покорность: ${c.name}!`, `Уровень ${Math.round(c.loyalty)}%. Построй Насест/Амбар или выдай броню!`, 'red', 4.5);
      } else if (c.loyalty > 42) {
        c.loyaltyWarned = false;
      }

      // Real DESERTION when loyalty drops below 15%!
      if (c.loyalty < 15) {
        c.role = 'WILD';
        c.clanId = null;
        c.trust = 25;
        c.aggression = 0.5;
        c.aiHomeX = c.x + 18;
        c.aiHomeZ = c.z - 12;
        state.events.push({ type: 'DESERTION', x: c.x, y: c.y + 1, z: c.z });
        pushToast(state, `ДЕЗЕРТИРСТВО: ${c.name}!`, 'Птица покинула стаю из-за покорности < 15%!', 'red', 5.2);
        continue;
      }

      // Tactical orders [1-4]
      if (state.flockOrder === 'GATHER') {
        const node = findNearestResourceNode(state, c.x, c.z);
        if (node) {
          const dx = node.x - c.x;
          const dz = node.z - c.z;
          const d = Math.hypot(dx, dz);
          if (d > 2.2) {
            desiredVx = (dx / d) * 7.6;
            desiredVz = (dz / d) * 7.6;
            wantState = 'WALK';
          } else {
            wantState = 'PECK';
            if (c.aiTimer <= 0) {
              c.aiTimer = 2.0;
              node.harvested = true;
              node.respawnTimer = 30;
              addResource(state.inventory, node.type, node.amount);
              state.events.push({ type: 'PICKUP', x: node.x, y: node.y + 0.6, z: node.z, resourceType: node.type });
            }
          }
        }
      } else if (state.flockOrder === 'GUARD') {
        const anchorX = camp ? camp.x : BARN_POS.x;
        const anchorZ = camp ? camp.z : BARN_POS.z;
        const enemy = state.chickens.find((e) => isHostileToPlayer(state, e) && Math.hypot(e.x - anchorX, e.z - anchorZ) < 20);
        if (enemy) {
          const dx = enemy.x - c.x;
          const dz = enemy.z - c.z;
          const d = Math.hypot(dx, dz) || 0.01;
          if (d > 2.6) {
            desiredVx = (dx / d) * 8.4;
            desiredVz = (dz / d) * 8.4;
            wantState = 'RUN';
          } else if (c.attackCooldown <= 0) {
            c.attackCooldown = 1.2;
            wantState = 'ATTACK';
            enemy.hp = Math.max(0, enemy.hp - getWeaponDamage(c.weaponTier, c.growthStage) * 0.65);
            enemy.hitFlashTimer = 0.2;
          }
        } else {
          const px = anchorX + Math.cos(c.followIndex * 1.6) * 6;
          const pz = anchorZ + Math.sin(c.followIndex * 1.6) * 6;
          const d = Math.hypot(px - c.x, pz - c.z);
          if (d > 1.8) {
            desiredVx = ((px - c.x) / d) * 5.2;
            desiredVz = ((pz - c.z) / d) * 5.2;
            wantState = 'WALK';
          }
        }
      } else if (state.flockOrder === 'ATTACK') {
        const target = state.chickens.find((e) => isHostileToPlayer(state, e));
        if (target) {
          const dx = target.x - c.x;
          const dz = target.z - c.z;
          const d = Math.hypot(dx, dz) || 0.01;
          if (d > 2.7) {
            desiredVx = (dx / d) * 9.5;
            desiredVz = (dz / d) * 9.5;
            wantState = 'RUN';
          } else if (c.attackCooldown <= 0) {
            c.attackCooldown = 1.15;
            wantState = 'ATTACK';
            target.hp = Math.max(0, target.hp - getWeaponDamage(c.weaponTier, c.growthStage) * 0.72);
            target.hitFlashTimer = 0.2;
          }
        }
      } else {
        // FOLLOW formation behind player
        const row = Math.floor((c.followIndex - 1) / 3) + 1;
        const side = ((c.followIndex - 1) % 3) - 1;
        const formX = player.x + Math.sin(player.yaw) * (2.6 + row * 1.9) + Math.cos(player.yaw) * (side * 2.3);
        const formZ = player.z + Math.cos(player.yaw) * (2.6 + row * 1.9) - Math.sin(player.yaw) * (side * 2.3);
        const dx = formX - c.x;
        const dz = formZ - c.z;
        const d = Math.hypot(dx, dz);
        if (d > 1.35) {
          const sp = d > 6 ? 12.2 : d > 3 ? 7.6 : 4.2;
          desiredVx = (dx / d) * sp;
          desiredVz = (dz / d) * sp;
          wantState = sp > 9 ? 'RUN' : 'WALK';
        } else {
          wantState = Math.sin(c.animTime * 0.8 + i) > 0.45 ? 'PECK' : 'IDLE';
        }
      }
    }
    // 3. DOMINANT NEUTRALS (0.7s Telegraphing Aggression!) & RIVAL CLAN UNITS
    else if (isHostileToPlayer(state, c)) {
      // Check nearby courier interception for WAR units
      const courierTarget =
        c.role === 'CLAN_UNIT'
          ? state.chickens.find((co) => co.role === 'COURIER' && Math.hypot(co.x - c.x, co.z - c.z) < 10)
          : undefined;
      const target = courierTarget ?? player;
      const dist = Math.hypot(target.x - c.x, target.z - c.z);
      const inShelter =
        target.role === 'PLAYER' && Math.hypot(player.x - BARN_POS.x, player.z - BARN_POS.z) < BARN_SHELTER_RADIUS - 0.5;
      const aggroRange = c.role === 'CLAN_UNIT' ? 13 : 8.5;

      if (dist < aggroRange && !inShelter && target.submitTimer <= 0) {
        const dx = target.x - c.x;
        const dz = target.z - c.z;
        const d = dist || 0.01;
        c.yaw = lerpAngle(c.yaw, Math.atan2(-dx, -dz), dt * 8);

        if (c.telegraphTimer > 0) {
          // 0.7s threat telegraph windup!
          c.telegraphTimer -= dt;
          wantState = 'THREAT';
        } else if (d > 2.9) {
          if (c.attackCooldown <= 0 && d > 4.5 && c.telegraphTimer === 0 && Math.random() < 0.04) {
            c.telegraphTimer = 0.7;
            state.events.push({ type: 'THREAT_WARN', x: c.x, y: c.y + 1, z: c.z });
          } else {
            desiredVx = (dx / d) * 6.0;
            desiredVz = (dz / d) * 6.0;
            wantState = 'RUN';
          }
        } else {
          wantState = 'THREAT';
          if (c.attackCooldown <= 0) {
            c.attackCooldown = 1.65;
            c.telegraphTimer = 0.7;
            wantState = 'ATTACK';
            const rawDmg = getWeaponDamage(c.weaponTier, c.growthStage) * 0.42;
            const taken = rawDmg * (1 - getArmorReduction(target.armorTier));
            target.hp = Math.max(target.role === 'PLAYER' ? 18 : 0, target.hp - taken);
            target.hitFlashTimer = 0.25;
            target.vx += (dx / d) * 8;
            target.vz += (dz / d) * 8;
            state.events.push({ type: 'HIT', x: target.x, y: target.y + 0.8, z: target.z });
          }
        }
      } else {
        c.telegraphTimer = 0;
        if (c.aiTimer <= 0) {
          c.aiTimer = 2.8 + Math.random() * 2.5;
          const ang = Math.random() * Math.PI * 2;
          c.aiTargetX = c.aiHomeX + Math.cos(ang) * 5;
          c.aiTargetZ = c.aiHomeZ + Math.sin(ang) * 5;
        }
        const dx = c.aiTargetX - c.x;
        const dz = c.aiTargetZ - c.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.8) {
          desiredVx = (dx / d) * 2.4;
          desiredVz = (dz / d) * 2.4;
          wantState = 'WALK';
        }
      }
    }
    // 4. Peaceful WILD or Allied/Neutral clan patrols
    else {
      if (c.aiTimer <= 0) {
        c.aiTimer = 2.5 + Math.random() * 2.8;
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.random() < 0.5 ? 2 + Math.random() * 6 : 0;
        c.aiTargetX = rad === 0 ? c.x : c.aiHomeX + Math.cos(ang) * rad;
        c.aiTargetZ = rad === 0 ? c.z : c.aiHomeZ + Math.sin(ang) * rad;
      }
      const dx = c.aiTargetX - c.x;
      const dz = c.aiTargetZ - c.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.7) {
        desiredVx = (dx / d) * 2.2;
        desiredVz = (dz / d) * 2.2;
        wantState = 'WALK';
      } else {
        wantState = Math.sin(c.animTime * 0.9 + i) > 0.15 ? 'PECK' : 'IDLE';
      }
    }

    // Light boids separation
    for (let j = 0; j < state.chickens.length; j++) {
      if (i === j) continue;
      const o = state.chickens[j];
      const dx = c.x - o.x;
      const dz = c.z - o.z;
      const minSep = 1.65;
      const dSq = dx * dx + dz * dz;
      if (dSq > 0.0001 && dSq < minSep * minSep) {
        const d = Math.sqrt(dSq);
        const push = ((minSep - d) / minSep) * 4.2;
        desiredVx += (dx / d) * push;
        desiredVz += (dz / d) * push;
      }
    }

    c.vx += (desiredVx - c.vx) * Math.min(1, 8 * dt);
    c.vz += (desiredVz - c.vz) * Math.min(1, 8 * dt);
    const resolved = resolveMovementWithSlide(c.x + c.vx * dt, c.z + c.vz * dt, c.vx, c.vz, 0.72);
    c.x = resolved.x;
    c.z = resolved.z;
    c.vx = resolved.vx;
    c.vz = resolved.vz;

    const gy = getWalkableHeight(c.x, c.z);
    if (!c.grounded) {
      c.vy -= 18 * dt;
      c.y += c.vy * dt;
      if (c.y <= gy) {
        c.y = gy;
        c.vy = 0;
        c.grounded = true;
      }
    } else {
      c.y = gy;
    }

    const sp = Math.hypot(c.vx, c.vz);
    if (sp > 0.35) {
      c.yaw = lerpAngle(c.yaw, Math.atan2(-c.vx, -c.vz), dt * 7);
    }

    c.animState = !c.grounded ? 'DASH' : wantState;
    c.animTime += dt;
  }

  if (toRemoveIds.length > 0) {
    state.chickens = state.chickens.filter((c) => !toRemoveIds.includes(c.id));
  }
}

function updateVictory(state: WorldState): void {
  const rivals: ClanId[] = ['MATTERHORN_CREST', 'BROOK_VALLEY', 'PINE_RIDGE'];
  const military = rivals.filter((id) => state.clans[id].capturedBy === 'ALPINE_SUN').length;
  const diplomaticAllies = rivals.filter((id) => state.clans[id].relation === 'ALLIANCE' && !state.clans[id].capturedBy).length;
  const camp = getPlayerCamp(state);
  const citadelLevel = camp?.citadelLevel ?? 1;

  state.victory.military = military;
  state.victory.diplomaticAllies = diplomaticAllies;
  state.victory.authority = Math.round(state.authority);
  state.victory.goldSeeds = state.inventory.goldSeeds;
  state.victory.citadelLevel = citadelLevel;

  if (state.victory.achieved) return;

  const p = getPlayer(state);
  if (military >= 3) {
    state.victory.achieved = 'MILITARY';
    state.events.push({ type: 'VICTORY', x: p.x, y: p.y + 1, z: p.z });
  } else if (diplomaticAllies >= 2 && state.authority >= 80) {
    state.victory.achieved = 'DIPLOMATIC';
    state.events.push({ type: 'VICTORY', x: p.x, y: p.y + 1, z: p.z });
  } else if (state.inventory.goldSeeds >= 500 && citadelLevel >= 3) {
    state.victory.achieved = 'ECONOMIC';
    state.events.push({ type: 'VICTORY', x: p.x, y: p.y + 1, z: p.z });
  }
}

export function stepSimulation(state: WorldState, input: InputSnapshot, rawDt: number): void {
  const dt = Math.min(0.05, Math.max(0.001, rawDt));
  state.elapsed += dt;
  state.events.length = 0;
  state.cameraMode = input.cameraMode;

  for (let i = state.toasts.length - 1; i >= 0; i--) {
    state.toasts[i].ttl -= dt;
    if (state.toasts[i].ttl <= 0) state.toasts.splice(i, 1);
  }

  state.hatchCrackPulse = Math.max(0, state.hatchCrackPulse - dt * 3.5);

  if (state.phase === 'HATCHING') {
    const player = getPlayer(state);
    player.y = getWalkableHeight(player.x, player.z);
    player.animState = 'IDLE';
    player.animTime += dt;

    if (input.skipHatchPressed) {
      state.hatchProgress = state.hatchTarget;
      state.phase = 'PLAYING';
      state.events.push({ type: 'HATCH_COMPLETE', x: player.x, y: player.y + 0.8, z: player.z });
      pushToast(state, 'Добро пожаловать в Альпы!', 'Ты изгой — завоюй стаю: корм [E], покорность [C], бой [F]!', 'gold', 5.0);
      return;
    }

    if (input.jumpPressed) {
      state.hatchProgress += 1;
      state.hatchCrackPulse = 1.0;
      state.events.push({ type: 'EGG_CRACK', x: player.x, y: player.y + 0.8, z: player.z });
      if (state.hatchProgress >= state.hatchTarget) {
        state.phase = 'PLAYING';
        state.events.push({ type: 'HATCH_COMPLETE', x: player.x, y: player.y + 0.8, z: player.z });
        pushToast(state, 'Скорлупа разбита!', 'Перед тобой 4 клана Альп! Собери зерно [E].', 'gold', 5.2);
      }
    }
    return;
  }

  // Instant Day / Sunset / Night preset cycling on [N]
  if (input.cycleTimeOfDayPressed) {
    const tod = state.timeOfDay;
    if (tod >= 0.25 && tod < 0.62) {
      state.timeOfDay = 0.742;
      pushToast(state, 'Время суток: Закат', 'Альпийский закат над Маттерхорном.', 'gold', 3.0);
    } else if (tod >= 0.62 && tod < 0.84) {
      state.timeOfDay = 0.94;
      pushToast(state, 'Время суток: Лунная ночь', 'Серебристая луна, светлячки и тёплые фонари.', 'blue', 3.4);
    } else {
      state.timeOfDay = 0.44;
      pushToast(state, 'Время суток: День', 'Ясный солнечный день в Швейцарских Альпах.', 'gold', 3.0);
    }
  }

  state.timeOfDay = (state.timeOfDay + dt / 360) % 1;

  for (const node of state.resources) {
    if (node.harvested) {
      node.respawnTimer -= dt;
      if (node.respawnTimer <= 0) node.harvested = false;
    }
  }

  // 4th Stage Evolution: «Альпийский Император»!
  const pRef = getPlayer(state);
  if (pRef.growthStage === 'LEADER' && state.authority >= 65) {
    const allyCount = state.chickens.filter((c) => c.role === 'ALLY').length;
    const camp = getPlayerCamp(state);
    if (allyCount >= 3 || (camp && camp.citadelLevel >= 2) || state.inventory.goldSeeds >= 40) {
      pRef.growthStage = 'EMPEROR';
      pRef.maxHp = 230;
      pRef.hp = 230;
      pRef.maxStamina = 175;
      pRef.stamina = 175;
      state.maxFlockSize += 2;
      for (const c of state.chickens) {
        if (c.role === 'ALLY') c.loyalty = Math.min(100, c.loyalty + 20);
      }
      state.events.push({ type: 'EVOLVE', x: pRef.x, y: pRef.y + 1.4, z: pRef.z, text: 'АЛЬПИЙСКИЙ ИМПЕРАТОР!', accent: 'gold' });
      pushToast(state, '👑 Альпийский Император!', 'Корона славы, +18% скорость, +20 урон и +2 к стае!', 'gold', 5.8);
    }
  }

  processPendingActions(state);
  updatePlayer(state, input, dt);
  updateClansAI(state, dt);
  updateNpcChickens(state, dt);
  stepAlpineEvents(state, dt);
  updateVictory(state);
  updateQuestAndBeacon(state);
  updateActivePrompt(state);
}
