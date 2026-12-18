// Pure deterministic terrain heightmap, stream math, biome classification & static colliders.
// Zero Three.js dependencies so Stages 2 & 3 can run headless simulation on server or worker.

export const WORLD_SIZE = 280;
export const WORLD_HALF = WORLD_SIZE / 2;
export const PLAYABLE_RADIUS = 104;

export const BARN_POS = { x: -14, z: -4 };
export const BARN_SHELTER_RADIUS = 6.5;
export const NEST_SPAWN_POS = { x: 0, z: 22 };
export const BRIDGE_Z = 2;
export const BRIDGE_HALF_WIDTH = 2.6;

export const WHEAT_FIELD_BOUNDS = {
  minX: -18,
  maxX: -2,
  minZ: 2,
  maxZ: 15,
};

export interface CircleCollider {
  id: string;
  x: number;
  z: number;
  radius: number;
}

export interface FenceSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export interface BoulderPlacement {
  x: number;
  z: number;
  y: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
  radius: number;
  isRiver: boolean;
}

export interface TreePlacement {
  x: number;
  z: number;
  y: number;
  scale: number;
  rotY: number;
  tint: number;
  trunkRadius: number;
}

export interface ClanPadDef {
  id: 'ALPINE_SUN' | 'MATTERHORN_CREST' | 'BROOK_VALLEY' | 'PINE_RIDGE';
  x: number;
  z: number;
  radius: number;
}

export const CLAN_PADS: ClanPadDef[] = [
  { id: 'ALPINE_SUN', x: 0, z: 10, radius: 13 },
  { id: 'MATTERHORN_CREST', x: -34, z: -38, radius: 13 },
  { id: 'BROOK_VALLEY', x: 42, z: -10, radius: 13 },
  { id: 'PINE_RIDGE', x: -2, z: -52, radius: 13 },
];

export const CHALET_POSITIONS: ReadonlyArray<{ x: number; z: number; rotY: number; scale: number }> = [
  { x: -38, z: -42, rotY: 0.55, scale: 1.0 },
  { x: 46, z: -14, rotY: -1.1, scale: 0.95 },
  { x: 6, z: -57, rotY: 0.15, scale: 0.9 },
];

export interface BiomeInfo {
  height: number;
  slope: number;
  distToStream: number;
  waterLevel: number;
  isWater: boolean;
  isOnBridge: boolean;
  isPath: boolean;
  isWheatField: boolean;
  snowFactor: number;
  rockFactor: number;
}

function hash2D(ix: number, iz: number): number {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

export function fbm2D(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2D(x * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return value / norm;
}

export function ridgeNoise2D(x: number, z: number, octaves = 3): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(valueNoise2D(x * freq, z * freq) * 2.0 - 1.0);
    value += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return value / norm;
}

/** Smooth meandering alpine stream flowing North (-Z) to South (+Z). */
export function getStreamCenterX(z: number): number {
  return 18 + Math.sin(z * 0.032) * 11 + Math.cos(z * 0.017) * 5;
}

export function getStreamHalfWidth(z: number): number {
  return 3.5 + Math.sin(z * 0.045 + 1.2) * 0.65;
}

export function getWaterLevel(z: number): number {
  // Very gentle slope descending from North mountains toward South valley
  return 1.25 - z * 0.0025;
}

export function getBridgeCenter(): { x: number; z: number } {
  return { x: getStreamCenterX(BRIDGE_Z), z: BRIDGE_Z };
}

export function isOnBridge(x: number, z: number): boolean {
  const cx = getStreamCenterX(BRIDGE_Z);
  const hw = getStreamHalfWidth(BRIDGE_Z) + 2.4;
  return Math.abs(x - cx) <= hw && Math.abs(z - BRIDGE_Z) <= BRIDGE_HALF_WIDTH;
}

export function getBridgeDeckHeight(x: number): number {
  const cx = getStreamCenterX(BRIDGE_Z);
  const hw = getStreamHalfWidth(BRIDGE_Z) + 2.4;
  const t = Math.max(-1, Math.min(1, (x - cx) / hw));
  const arch = (1 - t * t) * 1.15;
  return getWaterLevel(BRIDGE_Z) + 0.95 + arch;
}

function getRawMeadowHeight(x: number, z: number): number {
  const rolling = (fbm2D(x * 0.018 + 3.1, z * 0.018 + 7.4, 4) - 0.5) * 4.6;
  const micro = (fbm2D(x * 0.075, z * 0.075, 2) - 0.5) * 0.55;
  return 2.0 + rolling + micro;
}

export function getTerrainHeight(x: number, z: number): number {
  const distFromCenter = Math.hypot(x, z);
  let h = getRawMeadowHeight(x, z);

  // Flatten farmyard, barn pad, nest spawn, and clan pads softly for clean architecture placement
  const flatten = (px: number, pz: number, targetY: number, innerR: number, outerR: number): void => {
    const d = Math.hypot(x - px, z - pz);
    if (d < outerR) {
      const w = 1 - smoothstep(innerR, outerR, d);
      h = lerp(h, targetY, w);
    }
  };

  flatten(BARN_POS.x, BARN_POS.z, 2.25, 8, 18);
  flatten(NEST_SPAWN_POS.x, NEST_SPAWN_POS.z, 2.1, 6, 15);
  flatten(-10, 8.5, 2.05, 8, 16); // wheat field gentle terrace

  for (const pad of CLAN_PADS) {
    const padY = pad.id === 'ALPINE_SUN' ? 2.1 : 2.35;
    flatten(pad.x, pad.z, padY, 7.5, 16);
  }

  // Rising rocky foothills & perimeter alpine slopes (wide scenic valley basin!)
  const foothillStart = 76;
  const foothillBlend = smoothstep(foothillStart, 128, distFromCenter);
  if (foothillBlend > 0) {
    const ridge = ridgeNoise2D(x * 0.022 + 11.7, z * 0.022 - 4.3, 3);
    const northBoost = smoothstep(40, -110, z) * 6;
    const foothillElev = (12 + ridge * 18 + northBoost) * foothillBlend;
    h += foothillElev;
  }

  const outerWallBlend = smoothstep(116, WORLD_HALF, distFromCenter);
  if (outerWallBlend > 0) {
    const crags = ridgeNoise2D(x * 0.036 - 2.1, z * 0.036 + 5.8, 3);
    h += (18 + crags * 26) * outerWallBlend * outerWallBlend;
  }

  // Carve meandering alpine stream riverbed (keep northern gorge open into the valley)
  const streamX = getStreamCenterX(z);
  const streamHW = getStreamHalfWidth(z);
  const distToStream = Math.abs(x - streamX);
  const riverActive = smoothstep(138, 118, Math.abs(z));
  if (distToStream < streamHW + 6.5 && riverActive > 0) {
    const bankT = 1 - smoothstep(streamHW - 0.5, streamHW + 6.0, distToStream);
    const waterY = getWaterLevel(z);
    const bedY = waterY - 0.85 - (1 - smoothstep(0, streamHW, distToStream)) * 0.6;
    h = lerp(h, bedY, bankT * riverActive);
  }

  return h;
}

/** Walkable surface height (uses arched deck when crossing the wooden bridge). */
export function getWalkableHeight(x: number, z: number): number {
  const th = getTerrainHeight(x, z);
  if (isOnBridge(x, z)) {
    return Math.max(th, getBridgeDeckHeight(x));
  }
  return th;
}

export function getTerrainNormal(x: number, z: number): { nx: number; ny: number; nz: number } {
  const eps = 0.65;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { nx: nx / len, ny: ny / len, nz: nz / len };
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq === 0) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

export function isOnFootpath(x: number, z: number): boolean {
  const bridge = getBridgeCenter();
  // Nest -> Farmyard -> Barn
  if (distToSegment(x, z, NEST_SPAWN_POS.x, NEST_SPAWN_POS.z, -2, 10) < 2.2) return true;
  if (distToSegment(x, z, -2, 10, BARN_POS.x + 3.5, BARN_POS.z + 2.5) < 2.2) return true;
  // Farmyard -> Bridge -> East Clan
  if (distToSegment(x, z, -2, 10, bridge.x - 3, bridge.z) < 2.1) return true;
  if (distToSegment(x, z, bridge.x + 3, bridge.z, 42, -10) < 2.1) return true;
  // Barn -> North West Clan
  if (distToSegment(x, z, BARN_POS.x, BARN_POS.z - 4, -34, -38) < 2.0) return true;
  // Bridge area -> North Pine Clan
  if (distToSegment(x, z, -2, 10, -2, -52) < 1.9) return true;
  return false;
}

export function isInWheatField(x: number, z: number): boolean {
  return (
    x >= WHEAT_FIELD_BOUNDS.minX &&
    x <= WHEAT_FIELD_BOUNDS.maxX &&
    z >= WHEAT_FIELD_BOUNDS.minZ &&
    z <= WHEAT_FIELD_BOUNDS.maxZ
  );
}

export function getBiomeInfo(x: number, z: number): BiomeInfo {
  const height = getTerrainHeight(x, z);
  const normal = getTerrainNormal(x, z);
  const slope = 1 - normal.ny;
  const distToStream = Math.abs(x - getStreamCenterX(z));
  const waterLevel = getWaterLevel(z);
  const onBridge = isOnBridge(x, z);
  const isWater = !onBridge && height < waterLevel - 0.1;
  const isPath = isOnFootpath(x, z) && !isWater;
  const isWheatField = isInWheatField(x, z) && !isWater;

  const snowNoise = (fbm2D(x * 0.05, z * 0.05, 2) - 0.5) * 8;
  const snowFactor = smoothstep(26, 40, height + snowNoise);
  const rockFactor = Math.max(smoothstep(12, 23, height), smoothstep(0.20, 0.42, slope));

  return {
    height,
    slope,
    distToStream,
    waterLevel,
    isWater,
    isOnBridge: onBridge,
    isPath,
    isWheatField,
    snowFactor,
    rockFactor,
  };
}

/** Single-source-of-truth wooden fence segments (rendered AND collided cleanly!). */
export const FENCE_SEGMENTS: FenceSegment[] = [
  { ax: -19, az: 16, bx: -2, bz: 16 },
  { ax: -19, az: 2, bx: -19, bz: 16 },
  { ax: -22, az: -10, bx: -22, bz: 2 },
  { ax: 8, az: 20, bx: 14, bz: 10 },
];

/** Static solid building colliders (Barn leaves open front shelter porch at (-14, -4)!). */
export const STATIC_COLLIDERS: CircleCollider[] = [
  { id: 'barn-body-left', x: BARN_POS.x - 4.4, z: BARN_POS.z - 2.6, radius: 3.15 },
  { id: 'barn-body-right', x: BARN_POS.x - 0.3, z: BARN_POS.z - 3.6, radius: 3.05 },
  { id: 'chalet-0', x: CHALET_POSITIONS[0].x, z: CHALET_POSITIONS[0].z, radius: 4.5 },
  { id: 'chalet-1', x: CHALET_POSITIONS[1].x, z: CHALET_POSITIONS[1].z, radius: 4.2 },
  { id: 'chalet-2', x: CHALET_POSITIONS[2].x, z: CHALET_POSITIONS[2].z, radius: 4.0 },
];

/** Deterministically compute ALL tree placements so rendering and trunk physics match 1:1. */
export const TREE_PLACEMENTS: TreePlacement[] = (() => {
  const list: TreePlacement[] = [];
  for (let i = 0; i < 460 && list.length < 235; i++) {
    const ang = i * 2.39996;
    const r = 24 + Math.sqrt(i / 460) * 86;
    const x = Math.cos(ang) * r + Math.sin(i * 1.7) * 5;
    const z = Math.sin(ang) * r + Math.cos(i * 1.3) * 5;
    const bio = getBiomeInfo(x, z);
    if (bio.isWater || bio.isPath || bio.isWheatField || bio.height > 18 || bio.slope > 0.16) continue;
    if (bio.distToStream < getStreamHalfWidth(z) + 3.4) continue;
    if (Math.hypot(x - BARN_POS.x, z - BARN_POS.z) < 16) continue;
    if (Math.hypot(x - NEST_SPAWN_POS.x, z - NEST_SPAWN_POS.z) < 15) continue;
    if (Math.abs(x + 2) < 9.5 && z < 24 && z > -24) continue;
    if (CLAN_PADS.some((p) => Math.hypot(x - p.x, z - p.z) < 12.5)) continue;
    if (CHALET_POSITIONS.some((ch) => Math.hypot(x - ch.x, z - ch.z) < 9.0)) continue;

    const scale = 0.8 + ((i * 17) % 100) / 100 * 0.78;
    list.push({
      x,
      z,
      y: bio.height,
      scale,
      rotY: (i * 1.9) % (Math.PI * 2),
      tint: 0.8 + ((i * 29) % 38) / 100,
      trunkRadius: 0.56 * scale,
    });
  }
  return list;
})();

/** Deterministically compute ALL boulder placements so rendering and rock physics match 1:1. */
export const BOULDER_PLACEMENTS: BoulderPlacement[] = (() => {
  const list: BoulderPlacement[] = [];

  // Two scenic reachable meadow boulders right beside the starting paths (great for visual richness & collision checks!)
  const landmarkRocks: Array<{ x: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [
    { x: 6.5, z: 16.5, sx: 1.45, sy: 1.05, sz: 1.25, ry: 0.7 },
    { x: -11.5, z: 18.8, sx: 1.65, sy: 1.15, sz: 1.35, ry: 1.9 },
  ];
  for (const lr of landmarkRocks) {
    const bio = getBiomeInfo(lr.x, lr.z);
    list.push({
      x: lr.x,
      z: lr.z,
      y: bio.height + lr.sy * 0.14,
      sx: lr.sx,
      sy: lr.sy,
      sz: lr.sz,
      rx: 0.08,
      ry: lr.ry,
      rz: 0.05,
      radius: Math.max(lr.sx, lr.sz) * 0.92,
      isRiver: false,
    });
  }

  for (let i = 0; i < 420 && list.length < 112; i++) {
    const ang = i * 2.13;
    const r = 16 + ((i * 37) % 82);
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r;
    const bio = getBiomeInfo(x, z);
    if (bio.isWheatField || bio.isPath || bio.height > 12.5 || bio.slope > 0.17) continue;
    if (Math.hypot(x - BARN_POS.x, z - BARN_POS.z) < 12.8) continue;
    if (Math.hypot(x - NEST_SPAWN_POS.x, z - NEST_SPAWN_POS.z) < 13.5) continue;
    if (Math.abs(x) < 9 && z > 10 && z < 36) continue;
    if (CHALET_POSITIONS.some((ch) => Math.hypot(x - ch.x, z - ch.z) < 8.0)) continue;
    if (list.some((b) => Math.hypot(b.x - x, b.z - z) < 3.4)) continue;

    const isRiver = bio.distToStream < getStreamHalfWidth(z) + 2.4;
    const s = isRiver
      ? 0.55 + ((i * 11) % 8) * 0.075
      : 0.78 + ((i * 13) % 10) * 0.13;
    const sx = s * 1.24;
    const sy = s * 0.72;
    const sz = s * 1.04;
    list.push({
      x,
      z,
      y: bio.height + sy * 0.1,
      sx,
      sy,
      sz,
      rx: (i % 7) * 0.08 - 0.24,
      ry: i * 1.13,
      rz: ((i * 3) % 7) * 0.08 - 0.24,
      radius: Math.max(sx, sz) * 0.92,
      isRiver,
    });
  }
  return list;
})();

/**
 * Resolve collisions against ALL buildings, boulders, spruce trunks, and wooden fences.
 * Projects velocity tangentially along contact normal so entities slide smoothly without clipping!
 */
export function resolveMovementWithSlide(
  x: number,
  z: number,
  vx: number,
  vz: number,
  entityRadius: number,
): { x: number; z: number; vx: number; vz: number; collided: boolean } {
  let outX = x;
  let outZ = z;
  let outVx = vx;
  let outVz = vz;
  let collided = false;

  const pushCircle = (cx: number, cz: number, radius: number): void => {
    const dx = outX - cx;
    const dz = outZ - cz;
    const minDist = radius + entityRadius;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      const dist = Math.sqrt(distSq) || 0.0001;
      const nx = dx / dist;
      const nz = dz / dist;
      outX = cx + nx * minDist;
      outZ = cz + nz * minDist;
      const vn = outVx * nx + outVz * nz;
      if (vn < 0) {
        outVx -= vn * nx;
        outVz -= vn * nz;
      }
      collided = true;
    }
  };

  const pushSegment = (ax: number, az: number, bx: number, bz: number, halfThick: number): void => {
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz || 1;
    const t = Math.max(0, Math.min(1, ((outX - ax) * abx + (outZ - az) * abz) / lenSq));
    const px = ax + abx * t;
    const pz = az + abz * t;
    pushCircle(px, pz, halfThick);
  };

  // Run 3 relaxation passes so corner intersections stay completely solid
  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < STATIC_COLLIDERS.length; i++) {
      const c = STATIC_COLLIDERS[i];
      pushCircle(c.x, c.z, c.radius);
    }
    for (let i = 0; i < BOULDER_PLACEMENTS.length; i++) {
      const b = BOULDER_PLACEMENTS[i];
      if (!b.isRiver) {
        pushCircle(b.x, b.z, b.radius);
      } else if (b.radius > 0.72) {
        pushCircle(b.x, b.z, b.radius * 0.9);
      }
    }
    for (let i = 0; i < TREE_PLACEMENTS.length; i++) {
      const t = TREE_PLACEMENTS[i];
      pushCircle(t.x, t.z, t.trunkRadius);
    }
    for (let i = 0; i < FENCE_SEGMENTS.length; i++) {
      const f = FENCE_SEGMENTS[i];
      pushSegment(f.ax, f.az, f.bx, f.bz, 0.24);
    }

    // Playable valley boundary
    const r = Math.hypot(outX, outZ);
    if (r > PLAYABLE_RADIUS) {
      const nx = -outX / r;
      const nz = -outZ / r;
      outX = -nx * PLAYABLE_RADIUS;
      outZ = -nz * PLAYABLE_RADIUS;
      const vn = outVx * nx + outVz * nz;
      if (vn < 0) {
        outVx -= vn * nx;
        outVz -= vn * nz;
      }
      collided = true;
    }
  }

  return { x: outX, z: outZ, vx: outVx, vz: outVz, collided };
}

export function resolveObstacleCollision(
  x: number,
  z: number,
  entityRadius: number,
): { x: number; z: number } {
  const res = resolveMovementWithSlide(x, z, 0, 0, entityRadius);
  return { x: res.x, z: res.z };
}
