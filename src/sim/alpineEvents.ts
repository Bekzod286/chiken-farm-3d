// Dynamic Alpine World Events shared between Singleplayer & Authoritative Multiplayer.
// Pure TypeScript — zero Three.js dependencies.

import type { AlpineEventType, ResourceNode, WorldState } from '../core/state';
import { BARN_POS, BARN_SHELTER_RADIUS, TREE_PLACEMENTS, getTerrainHeight, getWalkableHeight, getWaterLevel } from '../world/terrain';

const EVENT_ORDER: AlpineEventType[] = ['GOLDEN_HARVEST', 'HAWK_SHADOW', 'VETERAN_WANDERER'];

const HARVEST_SPOTS: Array<{ x: number; z: number }> = [
  { x: 0, z: -10 },
  { x: 14, z: -2 },
  { x: -14, z: -14 },
];

const VETERAN_SPOTS: Array<{ x: number; z: number }> = [
  { x: 2, z: -6 },
  { x: 18, z: 2 },
  { x: -12, z: -8 },
];

function isInShelter(state: WorldState, x: number, z: number): boolean {
  if (Math.hypot(x - BARN_POS.x, z - BARN_POS.z) < BARN_SHELTER_RADIUS + 2.5) return true;
  for (const camp of state.camps) {
    if (Math.hypot(x - camp.x, z - camp.z) < camp.radius * 0.72) return true;
  }
  for (let i = 0; i < TREE_PLACEMENTS.length; i++) {
    const t = TREE_PLACEMENTS[i];
    if (Math.hypot(x - t.x, z - t.z) < 3.6) return true;
  }
  return false;
}

function pushEventToast(
  state: WorldState,
  title: string,
  subtitle: string,
  accent: 'gold' | 'green' | 'red' | 'blue',
  ttl = 5.0,
): void {
  state.toasts.push({ id: state.nextToastId++, title, subtitle, accent, ttl });
  if (state.toasts.length > 3) state.toasts.shift();
}

function startEvent(state: WorldState, type: AlpineEventType): void {
  const id = state.nextEntityId++;

  if (type === 'GOLDEN_HARVEST') {
    const spot = HARVEST_SPOTS[id % HARVEST_SPOTS.length];
    state.worldEvent = {
      id,
      type,
      title: 'Золотой Урожай!',
      subtitle: 'В долине рассыпались редкие семена — беги забрать первым!',
      x: spot.x,
      z: spot.z,
      radius: 10,
      remaining: 26,
      duration: 26,
    };

    // Spawn 5 rich temporary event nodes
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + 0.3;
      const dist = i === 0 ? 0.5 : 3.8 + (i % 2) * 1.8;
      const nx = spot.x + Math.cos(ang) * dist;
      const nz = spot.z + Math.sin(ang) * dist;
      const ny = Math.max(getTerrainHeight(nx, nz), getWaterLevel(nz) - 0.05);
      const isGold = i < 3;
      const node: ResourceNode = {
        id: `ev-${id}-${i}`,
        type: isGold ? 'GOLD_SEED' : 'GRAIN',
        x: nx,
        y: ny,
        z: nz,
        amount: isGold ? 4 : 5,
        harvested: false,
        respawnTimer: 999,
        bobPhase: i * 1.1,
      };
      state.resources.push(node);
    }

    pushEventToast(state, '🌾 Золотой Урожай!', 'Богатая россыпь золотых семян в центре долины!', 'gold', 5.2);
    state.events.push({ type: 'EVENT_START', x: spot.x, y: getWalkableHeight(spot.x, spot.z) + 1.5, z: spot.z, accent: 'gold' });
    return;
  }

  if (type === 'HAWK_SHADOW') {
    const startX = -46;
    const startZ = -34 + ((id * 11) % 30);
    const endX = 46;
    const endZ = 22 - ((id * 7) % 24);
    state.worldEvent = {
      id,
      type,
      title: 'Тень Альпийского Ястреба!',
      subtitle: 'Прячься под елями, у амбара или в лагере!',
      x: startX,
      z: startZ,
      radius: 16,
      remaining: 18,
      duration: 18,
      startX,
      startZ,
      endX,
      endZ,
    };
    pushEventToast(state, '🦅 Альпийский Ястреб!', 'Укройся под деревьями, у амбара или в базе!', 'red', 5.2);
    state.events.push({ type: 'HAWK_SCREECH', x: startX, y: 18, z: startZ, accent: 'red' });
    return;
  }

  // VETERAN_WANDERER
  const spot = VETERAN_SPOTS[id % VETERAN_SPOTS.length];
  const vetId = `veteran-${id}`;
  state.worldEvent = {
    id,
    type,
    title: 'Изгой-ветеран в долине!',
    subtitle: 'Бронированный петух у перекрёстка — накорми [E] или одолей [F]!',
    x: spot.x,
    z: spot.z,
    radius: 7,
    remaining: 34,
    duration: 34,
  };
  if (!state.chickens.some((c) => c.role === 'BULLY' && c.id.startsWith('veteran-'))) {
    state.chickens.push({
      id: vetId,
      name: 'Ветеран Альп',
      role: 'BULLY',
      flockRole: 'FIGHTER',
      clanId: null,
      growthStage: 'LEADER',
      x: spot.x,
      y: getWalkableHeight(spot.x, spot.z),
      z: spot.z,
      vx: 0,
      vz: 0,
      vy: 0,
      yaw: 0.2,
      hp: 165,
      maxHp: 165,
      stamina: 120,
      maxStamina: 120,
      hunger: 100,
      maxHunger: 100,
      loyalty: 0,
      loyaltyWarned: false,
      trust: 35,
      aggression: 0.72,
      telegraphTimer: 0,
      pacifiedTimer: 0,
      submitTimer: 0,
      weaponTier: 2,
      armorTier: 2,
      animState: 'THREAT',
      animTime: 0,
      grounded: true,
      hitFlashTimer: 0,
      attackCooldown: 0,
      dashTimer: 0,
      actionTimer: 0,
      aiHomeX: spot.x,
      aiHomeZ: spot.z,
      aiTargetX: spot.x,
      aiTargetZ: spot.z,
      aiTimer: 1.5,
      bullyDefeated: false,
      followIndex: 0,
      paletteIndex: 5,
      gatheringNodeId: null,
    });
  }
  pushEventToast(state, '🛡 Изгой-ветеран!', 'Элитный боец (броня ур.2) ищет нового вожака!', 'blue', 5.2);
  state.events.push({ type: 'EVENT_START', x: spot.x, y: getWalkableHeight(spot.x, spot.z) + 1.5, z: spot.z, accent: 'blue' });
}

let hawkTickAccum = 0;

export function stepAlpineEvents(state: WorldState, dt: number): void {
  if (state.phase !== 'PLAYING') return;

  if (!state.worldEvent) {
    state.nextWorldEventTimer -= dt;
    if (state.nextWorldEventTimer <= 0) {
      const nextIdx = (state.lastWorldEventIndex + 1) % EVENT_ORDER.length;
      state.lastWorldEventIndex = nextIdx;
      startEvent(state, EVENT_ORDER[nextIdx]);
      state.nextWorldEventTimer = 68 + Math.random() * 18;
    }
    return;
  }

  const ev = state.worldEvent;
  ev.remaining -= dt;

  if (ev.type === 'HAWK_SHADOW' && ev.startX !== undefined && ev.endX !== undefined && ev.startZ !== undefined && ev.endZ !== undefined) {
    const progress = 1 - Math.max(0, ev.remaining / ev.duration);
    ev.x = ev.startX + (ev.endX - ev.startX) * progress;
    ev.z = ev.startZ + (ev.endZ - ev.startZ) * progress + Math.sin(progress * Math.PI * 2) * 8;

    hawkTickAccum += dt;
    if (hawkTickAccum >= 0.65) {
      hawkTickAccum = 0;
      for (const c of state.chickens) {
        if (c.role === 'COURIER') continue;
        const d = Math.hypot(c.x - ev.x, c.z - ev.z);
        if (d < ev.radius && !isInShelter(state, c.x, c.z)) {
          const dmg = c.role === 'PLAYER' ? 6 : 8;
          c.hp = Math.max(12, c.hp - dmg);
          c.stamina = Math.max(0, c.stamina - 8);
          c.hitFlashTimer = 0.2;
          if (c.role === 'ALLY') c.loyalty = Math.max(0, c.loyalty - 3);
          state.events.push({
            type: 'HIT',
            x: c.x,
            y: c.y + 1.4,
            z: c.z,
            value: dmg,
            text: `-${dmg} 🦅`,
            accent: 'red',
          });
        }
      }
    }
  }

  if (ev.remaining <= 0) {
    if (ev.type === 'GOLDEN_HARVEST') {
      // Clean up unharvested temporary event nodes after event ends
      state.resources = state.resources.filter((n) => !n.id.startsWith(`ev-${ev.id}-`));
    }
    state.worldEvent = null;
  }
}
