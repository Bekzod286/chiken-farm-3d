// Authoritative Multiplayer Simulation Engine (1-4 human players + automatic AI clan fill).
// Pure TypeScript — zero Three.js dependencies. Shared between Node.js ws server & client types.

import {
  ARMOR_TIERS,
  BUILDING_COSTS,
  WEAPON_TIERS,
  type ChickenEntity,
  type ClanId,
  type InputSnapshot,
  type Inventory,
  type ResourceType,
  type SimAction,
  type WorldState,
} from '../core/state';
import type { PvpOffer } from '../net/protocol';
import {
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

function hasRes(inv: Inventory, g: number, w: number, s: number, gs: number): boolean {
  return inv.grain >= g && inv.wood >= w && inv.stone >= s && inv.goldSeeds >= gs;
}

function spendRes(inv: Inventory, g: number, w: number, s: number, gs: number): void {
  inv.grain -= g;
  inv.wood -= w;
  inv.stone -= s;
  inv.goldSeeds -= gs;
}

function addRes(inv: Inventory, type: ResourceType, amount: number): void {
  if (type === 'GRAIN') inv.grain += amount;
  else if (type === 'WOOD') inv.wood += amount;
  else if (type === 'STONE') inv.stone += amount;
  else inv.goldSeeds += amount;
}

function pushToast(
  state: WorldState,
  title: string,
  subtitle: string,
  accent: 'gold' | 'green' | 'red' | 'blue',
  ttl = 4.2,
): void {
  state.toasts.push({ id: state.nextToastId++, title, subtitle, accent, ttl });
  if (state.toasts.length > 3) state.toasts.shift();
}

function getWeaponDmg(tier: 0 | 1 | 2 | 3, growth: ChickenEntity['growthStage']): number {
  const base = tier === 0 ? 24 : WEAPON_TIERS[tier].dmg;
  return base + (growth === 'EMPEROR' ? 20 : growth === 'LEADER' ? 12 : growth === 'JUVENILE' ? 5 : 0);
}

function getArmorReduce(tier: 0 | 1 | 2 | 3): number {
  return tier === 0 ? 0 : ARMOR_TIERS[tier].reduce;
}

function getClanCamp(state: WorldState, clanId: ClanId) {
  return state.camps.find((c) => c.clanId === clanId) ?? null;
}

function spawnCourierMP(
  state: WorldState,
  fromClan: ClanId,
  toClan: ClanId,
  offerType: ResourceType,
  offerAmount: number,
  receiveType: ResourceType,
  receiveAmount: number,
): void {
  const fromCamp = getClanCamp(state, fromClan);
  const sx = fromCamp ? fromCamp.x : state.clans[fromClan].baseX;
  const sz = fromCamp ? fromCamp.z : state.clans[fromClan].baseZ;
  const sy = getWalkableHeight(sx, sz);

  state.chickens.push({
    id: `courier-${state.nextEntityId++}`,
    name: `Курьер (${state.clans[fromClan].shortName})`,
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
  });
}

export function applyPlayerAction(
  state: WorldState,
  actorClanId: ClanId,
  act: SimAction,
): { createdOffer?: PvpOffer } {
  const meta = state.clanMeta[actorClanId];
  const inv = meta.inventory;
  const clan = state.clans[actorClanId];
  const leader = state.chickens.find((c) => c.id === meta.leaderId) ?? state.chickens[0];

  const ensureCamp = () => {
    let camp = getClanCamp(state, actorClanId);
    if (!camp) {
      const gy = getWalkableHeight(leader.x, leader.z);
      camp = {
        id: `camp-${actorClanId}`,
        name: `Лагерь: ${meta.leaderName}`,
        clanId: actorClanId,
        x: leader.x,
        y: gy,
        z: leader.z,
        radius: 15,
        createdAt: state.elapsed,
        buildings: [...clan.buildings],
        citadelLevel: clan.citadelLevel,
        hp: 300,
        maxHp: 300,
      };
      state.camps.push(camp);
      clan.baseX = leader.x;
      clan.baseZ = leader.z;
    }
    return camp;
  };

  switch (act.type) {
    case 'SET_FLOCK_ORDER': {
      meta.flockOrder = act.order;
      return {};
    }

    case 'BUILD_STRUCTURE': {
      const camp = ensureCamp();
      const spec = BUILDING_COSTS[act.building];
      if (camp.buildings.includes(act.building)) return {};
      if (spec.req && !camp.buildings.includes(spec.req)) return {};
      if (!hasRes(inv, spec.grain, spec.wood, spec.stone, spec.goldSeeds)) return {};

      spendRes(inv, spec.grain, spec.wood, spec.stone, spec.goldSeeds);
      camp.buildings.push(act.building);
      clan.buildings = [...camp.buildings];
      if (act.building === 'ROOST') meta.maxFlockSize += 4;
      if (act.building === 'BASTION') { camp.maxHp += 250; camp.hp = camp.maxHp; }
      meta.authority = Math.min(100, meta.authority + 7);
      state.events.push({ type: 'FORGE', x: camp.x, y: camp.y + 1, z: camp.z });
      pushToast(state, `${meta.leaderName}: ${spec.label}`, `Построено в лагере «${clan.shortName}».`, 'green', 3.4);
      return {};
    }

    case 'UPGRADE_CITADEL': {
      const camp = ensureCamp();
      if (camp.citadelLevel >= 3) return {};
      const next = (camp.citadelLevel + 1) as 2 | 3;
      const wood = next === 2 ? 12 : 20;
      const stone = next === 2 ? 12 : 22;
      const gs = next === 2 ? 6 : 15;
      if (!hasRes(inv, 0, wood, stone, gs)) return {};
      spendRes(inv, 0, wood, stone, gs);
      camp.citadelLevel = next;
      clan.citadelLevel = next;
      meta.authority = Math.min(100, meta.authority + 14);
      state.events.push({ type: 'EVOLVE', x: camp.x, y: camp.y + 1.5, z: camp.z });
      pushToast(state, `Цитадель ур.${next}: ${clan.shortName}!`, `Построил ${meta.leaderName}.`, 'gold', 3.8);
      return {};
    }

    case 'CRAFT_WEAPON': {
      const camp = getClanCamp(state, actorClanId);
      const spec = WEAPON_TIERS[act.tier];
      if (spec.reqForge && (!camp || !camp.buildings.includes('FORGE'))) return {};
      if (act.tier <= meta.unlockedWeaponTier) return {};
      if (!hasRes(inv, 0, spec.wood, spec.stone, spec.goldSeeds)) return {};
      spendRes(inv, 0, spec.wood, spec.stone, spec.goldSeeds);
      meta.unlockedWeaponTier = act.tier;
      for (const c of state.chickens) {
        if (c.clanId === actorClanId) c.weaponTier = act.tier;
      }
      meta.authority = Math.min(100, meta.authority + 6);
      state.events.push({ type: 'FORGE', x: leader.x, y: leader.y + 1, z: leader.z });
      return {};
    }

    case 'CRAFT_ARMOR': {
      const camp = getClanCamp(state, actorClanId);
      const spec = ARMOR_TIERS[act.tier];
      if (spec.reqForge && (!camp || !camp.buildings.includes('FORGE'))) return {};
      if (act.tier <= meta.unlockedArmorTier) return {};
      if (!hasRes(inv, spec.grain, spec.wood, spec.stone, spec.goldSeeds)) return {};
      spendRes(inv, spec.grain, spec.wood, spec.stone, spec.goldSeeds);
      meta.unlockedArmorTier = act.tier;
      for (const c of state.chickens) {
        if (c.clanId === actorClanId) c.armorTier = act.tier;
      }
      meta.authority = Math.min(100, meta.authority + 6);
      state.events.push({ type: 'FORGE', x: leader.x, y: leader.y + 1, z: leader.z });
      return {};
    }

    case 'DIPLO_WAR': {
      if (act.clanId === actorClanId) return {};
      state.relations[actorClanId][act.clanId] = 'WAR';
      state.relations[act.clanId][actorClanId] = 'WAR';
      pushToast(state, `Война!`, `${clan.shortName} объявил войну ${state.clans[act.clanId].shortName}.`, 'red', 3.6);
      return {};
    }

    case 'DIPLO_PEACE': {
      if (act.clanId === actorClanId) return {};
      if (!hasRes(inv, 4, 0, 0, 2)) return {};
      spendRes(inv, 4, 0, 0, 2);
      state.relations[actorClanId][act.clanId] = 'NEUTRAL';
      state.relations[act.clanId][actorClanId] = 'NEUTRAL';
      pushToast(state, 'Перемирие', `${clan.shortName} и ${state.clans[act.clanId].shortName} сложили шпоры.`, 'blue', 3.2);
      return {};
    }

    case 'DIPLO_TRADE_PACT': {
      if (act.clanId === actorClanId) return {};
      if (state.relations[actorClanId][act.clanId] === 'WAR') return {};
      if (!hasRes(inv, 3, 0, 0, 1)) return {};
      spendRes(inv, 3, 0, 0, 1);
      state.relations[actorClanId][act.clanId] = 'TRADE_PACT';
      state.relations[act.clanId][actorClanId] = 'TRADE_PACT';
      meta.authority = Math.min(100, meta.authority + 5);
      pushToast(state, 'Торговый пакт!', `${clan.shortName} ↔ ${state.clans[act.clanId].shortName}`, 'green', 3.5);
      return {};
    }

    case 'DIPLO_ALLIANCE': {
      const targetId = act.clanId;
      if (targetId === actorClanId) return {};
      if (state.relations[actorClanId][targetId] === 'WAR') return {};

      // Live PvP Alliance Offer when target is a HUMAN player!
      if (state.humanClans.includes(targetId)) {
        const offer: PvpOffer = {
          id: `offer-${state.nextEntityId++}`,
          fromClan: actorClanId,
          toClan: targetId,
          fromName: meta.leaderName,
          kind: 'ALLIANCE',
          expiresAt: state.elapsed + 45,
        };
        state.pendingOffers.push(offer);
        pushToast(state, 'Дипломатия', `${meta.leaderName} → ${state.clanMeta[targetId].leaderName}: предложение альянса`, 'blue', 3.2);
        return { createdOffer: offer };
      }

      // AI clan accepts alliance if trustScore >= 45 & 4 gold seeds
      const targetClan = state.clans[targetId];
      if (targetClan.trustScore < 45 || !hasRes(inv, 0, 0, 0, 4)) return {};
      spendRes(inv, 0, 0, 0, 4);
      state.relations[actorClanId][targetId] = 'ALLIANCE';
      state.relations[targetId][actorClanId] = 'ALLIANCE';
      meta.authority = Math.min(100, meta.authority + 14);
      state.events.push({ type: 'EVOLVE', x: leader.x, y: leader.y + 1, z: leader.z });
      pushToast(state, `АЛЬЯНС: ${targetClan.shortName}!`, `${meta.leaderName} скрепил союз.`, 'green', 4.0);
      return {};
    }

    case 'START_TRADE': {
      const targetId = act.clanId;
      if (targetId === actorClanId) return {};
      if (state.relations[actorClanId][targetId] === 'WAR') return {};

      // Live PvP Barter Offer when target is a HUMAN player!
      if (state.humanClans.includes(targetId)) {
        const need: Inventory = { grain: 0, wood: 0, stone: 0, goldSeeds: 0 };
        addRes(need, act.offerType, act.offerAmount);
        if (!hasRes(inv, need.grain, need.wood, need.stone, need.goldSeeds)) return {};

        const offer: PvpOffer = {
          id: `offer-${state.nextEntityId++}`,
          fromClan: actorClanId,
          toClan: targetId,
          fromName: meta.leaderName,
          kind: 'TRADE',
          offerType: act.offerType,
          offerAmount: act.offerAmount,
          receiveType: act.receiveType,
          receiveAmount: act.receiveAmount,
          expiresAt: state.elapsed + 45,
        };
        state.pendingOffers.push(offer);
        pushToast(state, 'Торговля', `${meta.leaderName} → ${state.clanMeta[targetId].leaderName}: предложение бартера`, 'gold', 3.4);
        return { createdOffer: offer };
      }

      // Immediate AI barter -> spawns physical 3D courier!
      const need: Inventory = { grain: 0, wood: 0, stone: 0, goldSeeds: 0 };
      addRes(need, act.offerType, act.offerAmount);
      if (!hasRes(inv, need.grain, need.wood, need.stone, need.goldSeeds)) return {};
      spendRes(inv, need.grain, need.wood, need.stone, need.goldSeeds);
      spawnCourierMP(state, actorClanId, targetId, act.offerType, act.offerAmount, act.receiveType, act.receiveAmount);
      state.events.push({ type: 'TRADE', x: leader.x, y: leader.y + 1, z: leader.z });
      pushToast(state, `Курьер вышел к «${state.clans[targetId].shortName}»!`, 'Птица с тюком бежит по долине.', 'gold', 3.6);
      return {};
    }

    case 'RUN_INTRIGUE': {
      if (!hasRes(inv, 0, 0, 0, 4)) return {};
      spendRes(inv, 0, 0, 0, 4);
      const target = state.chickens.find((c) => c.role === 'CLAN_UNIT' && c.clanId === act.clanId);
      if (target) {
        target.loyalty = Math.max(0, target.loyalty - 40);
        if (target.loyalty < 15) {
          target.role = 'ALLY';
          target.clanId = actorClanId;
          target.loyalty = 68;
          meta.authority = Math.min(100, meta.authority + 10);
          pushToast(state, 'Переманивание!', `${target.name} перешёл к ${meta.leaderName}!`, 'green', 4.0);
        }
      }
      return {};
    }
  }
}

export function resolvePvpOffer(
  state: WorldState,
  responderClanId: ClanId,
  offerId: string,
  accept: boolean,
): { ok: boolean; summary: string } {
  const idx = state.pendingOffers.findIndex((o) => o.id === offerId && o.toClan === responderClanId);
  if (idx === -1) return { ok: false, summary: 'Предложение устарело.' };
  const offer = state.pendingOffers[idx];
  state.pendingOffers.splice(idx, 1);

  const fromMeta = state.clanMeta[offer.fromClan];
  const toMeta = state.clanMeta[offer.toClan];

  if (!accept) {
    const summary = `${toMeta.leaderName} отклонил предложение от ${fromMeta.leaderName}.`;
    pushToast(state, 'Отказ', summary, 'red', 3.2);
    return { ok: true, summary };
  }

  if (offer.kind === 'ALLIANCE') {
    state.relations[offer.fromClan][offer.toClan] = 'ALLIANCE';
    state.relations[offer.toClan][offer.fromClan] = 'ALLIANCE';
    fromMeta.authority = Math.min(100, fromMeta.authority + 12);
    toMeta.authority = Math.min(100, toMeta.authority + 12);
    const summary = `АЛЬЯНС: ${fromMeta.leaderName} 🤝 ${toMeta.leaderName}!`;
    pushToast(state, 'PvP АЛЬЯНС!', summary, 'green', 4.5);
    return { ok: true, summary };
  }

  // Trade accepted: spawn physical 3D courier running between the two players!
  if (offer.offerType && offer.offerAmount && offer.receiveType && offer.receiveAmount) {
    const needFrom: Inventory = { grain: 0, wood: 0, stone: 0, goldSeeds: 0 };
    addRes(needFrom, offer.offerType, offer.offerAmount);
    if (hasRes(fromMeta.inventory, needFrom.grain, needFrom.wood, needFrom.stone, needFrom.goldSeeds)) {
      spendRes(fromMeta.inventory, needFrom.grain, needFrom.wood, needFrom.stone, needFrom.goldSeeds);
      spawnCourierMP(
        state,
        offer.fromClan,
        offer.toClan,
        offer.offerType,
        offer.offerAmount,
        offer.receiveType,
        offer.receiveAmount,
      );
      const summary = `Торговый курьер вышел: ${fromMeta.leaderName} → ${toMeta.leaderName}!`;
      pushToast(state, 'Сделка принята!', summary, 'gold', 4.5);
      return { ok: true, summary };
    }
  }
  return { ok: false, summary: 'Не хватает ресурсов для сделки.' };
}

export function handoffClanToAI(state: WorldState, clanId: ClanId, disconnectedName: string): void {
  state.humanClans = state.humanClans.filter((c) => c !== clanId);
  const meta = state.clanMeta[clanId];
  meta.humanControlled = false;
  const leader = state.chickens.find((c) => c.id === meta.leaderId);
  if (leader) {
    leader.role = 'CLAN_UNIT';
  }
  pushToast(state, `${disconnectedName} вышел`, `ИИ подхватил клан «${state.clans[clanId].shortName}».`, 'blue', 4.4);
}

export function stepMultiplayerTick(
  state: WorldState,
  inputsByClan: Map<ClanId, InputSnapshot>,
  rawDt: number,
): void {
  const dt = Math.min(0.08, Math.max(0.005, rawDt));
  state.elapsed += dt;
  state.events.length = 0;
  state.timeOfDay = (state.timeOfDay + dt / 360) % 1;

  for (let i = state.toasts.length - 1; i >= 0; i--) {
    state.toasts[i].ttl -= dt;
    if (state.toasts[i].ttl <= 0) state.toasts.splice(i, 1);
  }
  for (let i = state.pendingOffers.length - 1; i >= 0; i--) {
    if (state.pendingOffers[i].expiresAt <= state.elapsed) state.pendingOffers.splice(i, 1);
  }
  for (const node of state.resources) {
    if (node.harvested) {
      node.respawnTimer -= dt;
      if (node.respawnTimer <= 0) node.harvested = false;
    }
  }

  // 1. Update every human-controlled leader chicken
  for (const cid of state.humanClans) {
    const meta = state.clanMeta[cid];
    const input = inputsByClan.get(cid);
    const p = state.chickens.find((c) => c.id === meta.leaderId);
    if (!p || !input) continue;

    p.attackCooldown = Math.max(0, p.attackCooldown - dt);
    p.hitFlashTimer = Math.max(0, p.hitFlashTimer - dt);
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.actionTimer = Math.max(0, p.actionTimer - dt);
    p.submitTimer = Math.max(0, p.submitTimer - dt);

    if (input.cycleTimeOfDayPressed) {
      state.timeOfDay = state.timeOfDay < 0.62 ? 0.742 : state.timeOfDay < 0.84 ? 0.94 : 0.44;
    }
    if (input.orderPressed) meta.flockOrder = input.orderPressed;
    if (input.submitPressed) {
      p.submitTimer = 2.2;
      p.animState = 'SUBMIT';
      for (const c of state.chickens) {
        if ((c.role === 'WILD' || c.role === 'BULLY') && Math.hypot(c.x - p.x, c.z - p.z) < 9) {
          c.pacifiedTimer = 12;
          c.trust = Math.min(100, c.trust + 24);
        }
      }
    }

    const canMove = input.cameraMode === 'ACTION' && p.submitTimer <= 1.1;
    const fx = -Math.sin(input.cameraYaw);
    const fz = -Math.cos(input.cameraYaw);
    const rx = Math.cos(input.cameraYaw);
    const rz = -Math.sin(input.cameraYaw);
    let wx = canMove ? fx * input.moveForward + rx * input.moveRight : 0;
    let wz = canMove ? fz * input.moveForward + rz * input.moveRight : 0;
    const wLen = Math.hypot(wx, wz);
    const moving = wLen > 0.05;
    if (moving) { wx /= wLen; wz /= wLen; }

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
      state.events.push({ type: 'DASH', x: p.x, y: p.y + 0.4, z: p.z });
    } else if (sprinting) {
      p.stamina = Math.max(0, p.stamina - dt * 22);
      p.dashTimer = Math.max(p.dashTimer, 0.14);
    } else {
      p.stamina = Math.min(p.maxStamina, p.stamina + dt * 20);
    }

    const moveDamp = 1 - Math.exp(-(moving ? 28 : 24) * dt);
    p.vx += (wx * speed - p.vx) * moveDamp;
    p.vz += (wz * speed - p.vz) * moveDamp;

    if (canMove && input.jumpPressed && p.grounded) {
      p.vy = 7.9;
      p.grounded = false;
    }

    if (input.px !== undefined && input.pz !== undefined && Number.isFinite(input.px) && Number.isFinite(input.pz)) {
      const dist = Math.hypot(input.px - p.x, input.pz - p.z);
      const tx = dist > 14 ? p.x + ((input.px - p.x) / dist) * 14 : input.px;
      const tz = dist > 14 ? p.z + ((input.pz - p.z) / dist) * 14 : input.pz;
      const res = resolveMovementWithSlide(tx, tz, 0, 0, 0.78);
      p.x = res.x;
      p.z = res.z;
      const gy = getWalkableHeight(p.x, p.z);
      p.y = Math.max(gy, Number.isFinite(input.py) ? (input.py as number) : gy);
      if (input.pyaw !== undefined && Number.isFinite(input.pyaw)) p.yaw = input.pyaw;
      p.animState = input.pAnim ?? (dist > 0.35 ? (sprinting ? 'RUN' : 'WALK') : 'IDLE');
      p.animTime += dt * (sprinting ? 1.6 : 1.0);
    } else {
      const res = resolveMovementWithSlide(p.x + p.vx * dt, p.z + p.vz * dt, p.vx, p.vz, 0.78);
      p.x = res.x; p.z = res.z; p.vx = res.vx; p.vz = res.vz;

      const gy = getWalkableHeight(p.x, p.z);
      p.vy -= 22.5 * dt;
      p.y += p.vy * dt;
      if (p.y <= gy) { p.y = gy; p.vy = 0; p.grounded = true; }

      const hSp = Math.hypot(p.vx, p.vz);
      if (moving && hSp > 0.25) p.yaw = lerpAngle(p.yaw, Math.atan2(-wx, -wz), 1 - Math.exp(-22 * dt));
    }

    const hSp = Math.hypot(p.vx, p.vz);

    if (input.attackPressed && p.attackCooldown <= 0) {
      p.attackCooldown = 0.36;
      p.actionTimer = 0.26;
      p.animState = 'ATTACK';
      p.vx += -Math.sin(p.yaw) * 8.0;
      p.vz += -Math.cos(p.yaw) * 8.0;
      const dmg = getWeaponDmg(p.weaponTier, p.growthStage);
      for (const c of state.chickens) {
        if (c.id === p.id || c.clanId === cid || c.role === 'COURIER') continue;
        const dist = Math.hypot(c.x - p.x, c.z - p.z);
        if (dist < 4.9) {
          const reduced = Math.round(dmg * (1 - getArmorReduce(c.armorTier)));
          c.hp = Math.max(12, c.hp - reduced);
          c.hitFlashTimer = 0.24;
          state.events.push({ type: 'HIT', x: c.x, y: c.y + 1.4, z: c.z, value: reduced, text: `-${reduced}`, accent: 'red' });
          break;
        }
      }
    }

    // Multiplayer evolution: JUVENILE -> LEADER -> EMPEROR
    if (p.growthStage === 'JUVENILE' && meta.authority >= 45) {
      p.growthStage = 'LEADER';
      p.maxHp = 180;
      p.hp = 180;
      p.maxStamina = 140;
      p.stamina = 140;
      state.events.push({ type: 'EVOLVE', x: p.x, y: p.y + 1.2, z: p.z, text: 'ВОЖАК!', accent: 'gold' });
    } else if (p.growthStage === 'LEADER' && meta.authority >= 70) {
      p.growthStage = 'EMPEROR';
      p.maxHp = 230;
      p.hp = 230;
      p.maxStamina = 175;
      p.stamina = 175;
      meta.maxFlockSize += 2;
      state.events.push({ type: 'EVOLVE', x: p.x, y: p.y + 1.4, z: p.z, text: 'ИМПЕРАТОР!', accent: 'gold' });
    }

    if (input.interactPressed) {
      // Feed neutral OR gather node
      const wild = state.chickens.find((c) => (c.role === 'WILD' || c.role === 'BULLY') && Math.hypot(c.x - p.x, c.z - p.z) < 4.9);
      if (wild) {
        if (wild.trust >= 100) {
          wild.role = 'ALLY';
          wild.clanId = cid;
          wild.loyalty = 74;
          wild.weaponTier = meta.unlockedWeaponTier;
          wild.armorTier = meta.unlockedArmorTier;
          meta.authority = Math.min(100, meta.authority + 8);
          state.events.push({ type: 'RECRUIT', x: wild.x, y: wild.y + 1, z: wild.z });
        } else if (meta.inventory.grain >= 3) {
          meta.inventory.grain -= 3;
          wild.trust = Math.min(100, wild.trust + 45);
          wild.pacifiedTimer = 15;
          state.events.push({ type: 'FEED', x: wild.x, y: wild.y + 1, z: wild.z });
        }
      } else {
        const node = state.resources.find((n) => !n.harvested && Math.hypot(n.x - p.x, n.z - p.z) < 4.9);
        if (node) {
          node.harvested = true;
          node.respawnTimer = 30;
          addRes(meta.inventory, node.type, node.amount);
          p.actionTimer = 0.3;
          p.animState = 'PECK';
          state.events.push({ type: 'PICKUP', x: node.x, y: node.y + 0.8, z: node.z, resourceType: node.type });
        }
      }
    }

    if (input.buildCampPressed && !getClanCamp(state, cid)) {
      const bio = getBiomeInfo(p.x, p.z);
      if (!bio.isWater) applyPlayerAction(state, cid, { type: 'BUILD_STRUCTURE', building: 'ROOST' });
    }

    if (p.submitTimer > 0) p.animState = 'SUBMIT';
    else if (p.actionTimer > 0 && (p.animState === 'ATTACK' || p.animState === 'PECK')) { /* keep */ }
    else if (!p.grounded || p.dashTimer > 0) p.animState = 'DASH';
    else if (hSp > 10.5) p.animState = 'RUN';
    else if (hSp > 0.6) p.animState = 'WALK';
    else p.animState = 'IDLE';
    p.animTime += dt * (sprinting ? 1.6 : 1.0);
  }

  // 2. Update couriers, AI clan birds, allies & wild hens
  const removeIds: string[] = [];
  for (const c of state.chickens) {
    if (c.role === 'PLAYER') continue;
    c.hitFlashTimer = Math.max(0, c.hitFlashTimer - dt);
    c.aiTimer -= dt;
    let dx = 0, dz = 0, sp = 0;
    let st: ChickenEntity['animState'] = 'IDLE';

    if (c.role === 'COURIER' && c.courierData) {
      const cd = c.courierData;
      const destCamp = getClanCamp(state, cd.returning ? cd.fromClan : cd.toClan);
      const tx = destCamp ? destCamp.x : state.clans[cd.returning ? cd.fromClan : cd.toClan].baseX;
      const tz = destCamp ? destCamp.z : state.clans[cd.returning ? cd.fromClan : cd.toClan].baseZ;
      const ddx = tx - c.x, ddz = tz - c.z;
      const dist = Math.hypot(ddx, ddz);
      if (dist > 3.8) {
        dx = (ddx / dist) * 10.2;
        dz = (ddz / dist) * 10.2;
        st = 'RUN';
      } else if (!cd.returning) {
        cd.returning = true;
        addRes(state.clanMeta[cd.toClan].inventory, cd.offerType, cd.offerAmount);
        addRes(state.clanMeta[cd.fromClan].inventory, cd.receiveType, cd.receiveAmount);
        state.events.push({ type: 'TRADE', x: c.x, y: c.y + 1, z: c.z });
        pushToast(state, 'Торговый караван прибыл!', `Обмен между ${state.clans[cd.fromClan].shortName} и ${state.clans[cd.toClan].shortName} завершён.`, 'green', 4.0);
      } else {
        removeIds.push(c.id);
        continue;
      }
    } else if (c.role === 'ALLY' && c.clanId) {
      const meta = state.clanMeta[c.clanId];
      const leader = state.chickens.find((l) => l.id === meta.leaderId);
      if (leader) {
        const ddx = leader.x + Math.sin(leader.yaw) * 3.5 - c.x;
        const ddz = leader.z + Math.cos(leader.yaw) * 3.5 - c.z;
        const dist = Math.hypot(ddx, ddz);
        if (dist > 2.2) {
          sp = dist > 6 ? 11.5 : 6.8;
          dx = (ddx / dist) * sp;
          dz = (ddz / dist) * sp;
          st = sp > 9 ? 'RUN' : 'WALK';
        }
      }
    } else {
      if (c.aiTimer <= 0) {
        c.aiTimer = 2.6 + Math.random() * 2.5;
        const ang = Math.random() * Math.PI * 2;
        c.aiTargetX = c.aiHomeX + Math.cos(ang) * 5;
        c.aiTargetZ = c.aiHomeZ + Math.sin(ang) * 5;
      }
      const ddx = c.aiTargetX - c.x, ddz = c.aiTargetZ - c.z;
      const dist = Math.hypot(ddx, ddz);
      if (dist > 0.8) {
        dx = (ddx / dist) * 2.2;
        dz = (ddz / dist) * 2.2;
        st = 'WALK';
      } else {
        st = Math.sin(c.animTime * 0.8) > 0.2 ? 'PECK' : 'IDLE';
      }
    }

    c.vx += (dx - c.vx) * Math.min(1, 8 * dt);
    c.vz += (dz - c.vz) * Math.min(1, 8 * dt);
    const res = resolveMovementWithSlide(c.x + c.vx * dt, c.z + c.vz * dt, c.vx, c.vz, 0.72);
    c.x = res.x; c.z = res.z; c.vx = res.vx; c.vz = res.vz;
    c.y = getWalkableHeight(c.x, c.z);
    if (Math.hypot(c.vx, c.vz) > 0.35) c.yaw = lerpAngle(c.yaw, Math.atan2(-c.vx, -c.vz), dt * 7);
    c.animState = st;
    c.animTime += dt;
  }

  if (removeIds.length > 0) {
    state.chickens = state.chickens.filter((c) => !removeIds.includes(c.id));
  }

  // Synchronized Alpine World Events in Multiplayer!
  stepAlpineEvents(state, dt);
}
