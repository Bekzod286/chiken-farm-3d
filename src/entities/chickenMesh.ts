// Articulated stylized-realistic 3D chicken & rooster rig with procedural feather PBR,
// warm Fresnel rim-light (onBeforeCompile), expressive glossy eyes & soft contact shadow.
// PERFORMANCE: Shared merged BufferGeometries & shared static materials cut draw calls by ~70%
// and geometries from ~1,000 to <40 across the whole flock!
// IMPORTANT: Oriented so beak faces -Z locally (matches yaw = 0 forward convention in simulation).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ChickenEntity, ClanId, GrowthStage } from '../core/state';
import { createContactShadowTexture, createFeatherPBR, type PBRTextureSet } from '../render/textures';

export interface ChickenPalette {
  body: number;
  chest: number;
  wing: number;
  tail: number;
  comb: number;
  beak: number;
  legs: number;
  hackle: number;
}

export const CHICKEN_PALETTES: ChickenPalette[] = [
  // 0: Protagonist «Пошкон лайф» (warm golden-cream Alpine hero)
  { body: 0xf4dfb4, chest: 0xfff1cf, wing: 0xdba052, tail: 0x874c24, comb: 0xd9322c, beak: 0xe69f28, legs: 0xd99935, hackle: 0xe9b45e },
  // 1: Warm speckled cream hen
  { body: 0xe9d2b0, chest: 0xf8e9d2, wing: 0xc29263, tail: 0x7b5235, comb: 0xcc3c38, beak: 0xdc9a32, legs: 0xd8a04b, hackle: 0xd9b382 },
  // 2: White Swiss Alpine hen
  { body: 0xf4f0e6, chest: 0xffffff, wing: 0xe0dbd0, tail: 0xd2cabd, comb: 0xd43a35, beak: 0xe59d2a, legs: 0xdaa044, hackle: 0xeee9dd },
  // 3: Cinnamon brown hen
  { body: 0xb5673a, chest: 0xc97e4f, wing: 0x8c4724, tail: 0x4b2a19, comb: 0xc9312e, beak: 0xdc942a, legs: 0xc88d3a, hackle: 0xc47b45 },
  // 4: Slate speckled hen
  { body: 0x969fa8, chest: 0xbfc6cc, wing: 0x6c7480, tail: 0x434a52, comb: 0xcc3a36, beak: 0xd99e36, legs: 0x9f957a, hackle: 0xb2b9c2 },
  // 5: Bully Rooster (dark bronze-black with vivid crimson comb)
  { body: 0x3b2c26, chest: 0x5c3626, wing: 0x8f3a1f, tail: 0x1a2824, comb: 0xe01f26, beak: 0xd69628, legs: 0x8e6b36, hackle: 0xc85e24 },
];

const CLAN_COLORS: Record<ClanId, number> = {
  ALPINE_SUN: 0x34d399,
  MATTERHORN_CREST: 0xe5484d,
  BROOK_VALLEY: 0x3b9eff,
  PINE_RIDGE: 0xa855f7,
};

// Helper: normalize geometries so mergeGeometries never throws attribute/index mismatch
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    raw.dispose();
    return g;
  });
  const merged = mergeGeometries(normalized, false);
  normalized.forEach((g) => g.dispose());
  return merged;
}

// Shared procedural feather PBR & contact shadow textures across all birds
let sharedFeatherPBR: PBRTextureSet | null = null;
let sharedContactTex: THREE.CanvasTexture | null = null;
const rimColorUniform = { value: new THREE.Color(0xffe7b8) };
const rimStrengthUniform = { value: 0.42 };

export function setChickenRimLighting(color: THREE.Color, strength: number): void {
  rimColorUniform.value.copy(color);
  rimStrengthUniform.value = strength;
}

function getFeatherPBR(): PBRTextureSet {
  if (!sharedFeatherPBR) sharedFeatherPBR = createFeatherPBR();
  return sharedFeatherPBR;
}

function getContactShadowTex(): THREE.CanvasTexture {
  if (!sharedContactTex) sharedContactTex = createContactShadowTexture();
  return sharedContactTex;
}

function makeFeatherMat(color: number, roughness = 0.8, bumpScale = 0.032): THREE.MeshStandardMaterial {
  const pbr = getFeatherPBR();
  const mat = new THREE.MeshStandardMaterial({
    color,
    map: pbr.map,
    bumpMap: pbr.bumpMap,
    bumpScale,
    roughnessMap: pbr.roughnessMap,
    roughness,
    metalness: 0.02,
  });
  mat.customProgramCacheKey = () => 'chicken-feather-rim-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = rimColorUniform;
    shader.uniforms.uRimStrength = rimStrengthUniform;
    shader.fragmentShader =
      `uniform vec3 uRimColor;\nuniform float uRimStrength;\n` +
      shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `
        vec3 rimN = normalize(vNormal);
        vec3 rimV = normalize(vViewPosition);
        float rim = pow(1.0 - max(dot(rimN, rimV), 0.0), 2.8);
        gl_FragColor.rgb += uRimColor * rim * uRimStrength;
        #include <dithering_fragment>
        `,
      );
  };
  return mat;
}

function makeSimpleMat(color: number, roughness = 0.58, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

interface SharedChickenGeos {
  bodyGeo: THREE.BufferGeometry;
  chestGeo: THREE.BufferGeometry;
  neckGeo: THREE.BufferGeometry;
  hackleGeo: THREE.BufferGeometry;
  craniumGeo: THREE.BufferGeometry;
  eyeRingsGeo: THREE.BufferGeometry;
  eyesGeo: THREE.BufferGeometry;
  glintsGeo: THREE.BufferGeometry;
  beakUpperGeo: THREE.BufferGeometry;
  beakLowerGeo: THREE.BufferGeometry;
  combGeo: THREE.BufferGeometry;
  wattleGeo: THREE.BufferGeometry;
  tailGeo: THREE.BufferGeometry;
  wingLeftGeo: THREE.BufferGeometry;
  wingRightGeo: THREE.BufferGeometry;
  legThighGeo: THREE.BufferGeometry;
  legLowerGeo: THREE.BufferGeometry;
  contactShadowGeo: THREE.BufferGeometry;
  allyMarkerGeo: THREE.BufferGeometry;
  bullyMarkerGeo: THREE.BufferGeometry;
  warnMarkerGeo: THREE.BufferGeometry;
  clanRibbonGeo: THREE.BufferGeometry;
  selectionRingGeo: THREE.BufferGeometry;
  courierBagsGeo: THREE.BufferGeometry;
  courierClaspGeo: THREE.BufferGeometry;
  courierStrapGeo: THREE.BufferGeometry;
  armorT1ShieldGeo: THREE.BufferGeometry;
  armorT1StrapGeo: THREE.BufferGeometry;
  armorT2Geo: THREE.BufferGeometry;
  armorT3SteelGeo: THREE.BufferGeometry;
  armorT3BronzeGeo: THREE.BufferGeometry;
  helmetT3SteelGeo: THREE.BufferGeometry;
  helmetT3RimGeo: THREE.BufferGeometry;
  helmetT3PlumeGeo: THREE.BufferGeometry;
  emperorCrownGeo: THREE.BufferGeometry;
  spurT1Geo: THREE.BufferGeometry;
  spurT2Geo: THREE.BufferGeometry;
  spurT3SteelGeo: THREE.BufferGeometry;
  spurT3BronzeGeo: THREE.BufferGeometry;
}

interface SharedChickenMats {
  eyeMat: THREE.MeshStandardMaterial;
  eyeRingMat: THREE.MeshStandardMaterial;
  shineMat: THREE.MeshBasicMaterial;
  warnMat: THREE.MeshBasicMaterial;
  contactShadowMat: THREE.MeshBasicMaterial;
  bagMat: THREE.MeshStandardMaterial;
  strapMat: THREE.MeshStandardMaterial;
  goldClaspMat: THREE.MeshStandardMaterial;
  strawMat: THREE.MeshStandardMaterial;
  leatherMat: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  bronzeTrim: THREE.MeshStandardMaterial;
  plumeMat: THREE.MeshStandardMaterial;
  boneMat: THREE.MeshStandardMaterial;
  ironMat: THREE.MeshStandardMaterial;
  emperorGoldMat: THREE.MeshStandardMaterial;
}

let cachedGeos: SharedChickenGeos | null = null;
let cachedMats: SharedChickenMats | null = null;
const paletteSharedMats = new Map<
  number,
  {
    wingMat: THREE.MeshStandardMaterial;
    tailMat: THREE.MeshStandardMaterial;
    combMat: THREE.MeshStandardMaterial;
    beakMat: THREE.MeshStandardMaterial;
    legMat: THREE.MeshStandardMaterial;
  }
>();

function getPaletteMats(paletteIndex: number) {
  const idx = paletteIndex % CHICKEN_PALETTES.length;
  let m = paletteSharedMats.get(idx);
  if (!m) {
    const pal = CHICKEN_PALETTES[idx];
    m = {
      wingMat: makeFeatherMat(pal.wing, 0.78, 0.042),
      tailMat: makeFeatherMat(pal.tail, 0.74, 0.045),
      combMat: makeSimpleMat(pal.comb, 0.56, 0.04),
      beakMat: makeSimpleMat(pal.beak, 0.42, 0.1),
      legMat: makeSimpleMat(pal.legs, 0.52),
    };
    paletteSharedMats.set(idx, m);
  }
  return m;
}

function getSharedMats(): SharedChickenMats {
  if (cachedMats) return cachedMats;
  cachedMats = {
    eyeMat: new THREE.MeshStandardMaterial({ color: 0x0e0e0f, roughness: 0.08, metalness: 0.35 }),
    eyeRingMat: makeSimpleMat(0xe8d9be, 0.78),
    shineMat: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    warnMat: new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
    contactShadowMat: new THREE.MeshBasicMaterial({
      map: getContactShadowTex(),
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    }),
    bagMat: new THREE.MeshStandardMaterial({ color: 0xc8a16a, roughness: 0.88 }),
    strapMat: new THREE.MeshStandardMaterial({ color: 0x5c361a, roughness: 0.82 }),
    goldClaspMat: new THREE.MeshStandardMaterial({ color: 0xf5c842, metalness: 0.85, roughness: 0.24 }),
    strawMat: new THREE.MeshStandardMaterial({ color: 0xdcb44e, roughness: 0.92 }),
    leatherMat: new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 0.68, metalness: 0.08 }),
    steelMat: new THREE.MeshStandardMaterial({ color: 0xc8d2de, metalness: 0.86, roughness: 0.24 }),
    bronzeTrim: new THREE.MeshStandardMaterial({ color: 0xe6b547, metalness: 0.82, roughness: 0.26 }),
    plumeMat: new THREE.MeshStandardMaterial({ color: 0xde3636, roughness: 0.72 }),
    boneMat: new THREE.MeshStandardMaterial({ color: 0xf4ead2, roughness: 0.45 }),
    ironMat: new THREE.MeshStandardMaterial({ color: 0x56606e, metalness: 0.8, roughness: 0.32 }),
    emperorGoldMat: new THREE.MeshStandardMaterial({
      color: 0xffd84a,
      emissive: 0x7c4e00,
      emissiveIntensity: 0.45,
      metalness: 0.9,
      roughness: 0.2,
    }),
  };
  return cachedMats;
}

function getSharedGeos(): SharedChickenGeos {
  if (cachedGeos) return cachedGeos;

  // Body (torso + rump merged)
  const torso = new THREE.SphereGeometry(0.46, 16, 12);
  torso.scale(0.92, 0.88, 1.24);
  const rump = new THREE.SphereGeometry(0.31, 12, 10);
  rump.scale(0.92, 0.85, 0.95);
  rump.translate(0, 0.12, 0.36);
  const bodyGeo = mergeParts([torso, rump]);

  // Chest
  const chestGeo = new THREE.SphereGeometry(0.35, 14, 12);
  chestGeo.scale(0.98, 1.02, 0.92);
  chestGeo.translate(0, 0.04, -0.34);

  // Neck
  const neckGeo = new THREE.CylinderGeometry(0.145, 0.245, 0.42, 10);
  neckGeo.rotateX(0.22);
  neckGeo.translate(0, 0.18, -0.05);

  // Hackle collar (8 feathers -> 1 merged geo)
  const hParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const f = new THREE.ConeGeometry(0.088, 0.27, 6);
    const mat = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.sin(a) * 0.65 + Math.PI, 0, -Math.cos(a) * 0.65),
    );
    mat.compose(
      new THREE.Vector3(Math.cos(a) * 0.19, 0.02, Math.sin(a) * 0.19),
      q,
      new THREE.Vector3(1, 1, 1),
    );
    f.applyMatrix4(mat);
    hParts.push(f);
  }
  const hackleGeo = mergeParts(hParts);

  // Cranium
  const craniumGeo = new THREE.SphereGeometry(0.19, 14, 12);
  craniumGeo.scale(0.95, 0.96, 1.08);

  // Eyes (L+R merged)
  const ringParts: THREE.BufferGeometry[] = [];
  const eyeParts: THREE.BufferGeometry[] = [];
  const glintParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const ring = new THREE.SphereGeometry(0.054, 8, 7);
    ring.scale(0.55, 1, 1);
    ring.translate(side * 0.145, 0.04, -0.095);
    ringParts.push(ring);

    const eye = new THREE.SphereGeometry(0.038, 8, 7);
    eye.translate(side * 0.165, 0.044, -0.105);
    eyeParts.push(eye);

    const glint = new THREE.SphereGeometry(0.013, 5, 5);
    glint.translate(side * 0.19, 0.058, -0.123);
    glintParts.push(glint);
  }
  const eyeRingsGeo = mergeParts(ringParts);
  const eyesGeo = mergeParts(eyeParts);
  const glintsGeo = mergeParts(glintParts);

  // Beak
  const beakUpperGeo = new THREE.ConeGeometry(0.072, 0.22, 8);
  beakUpperGeo.scale(0.82, 1, 0.72);
  beakUpperGeo.rotateX(-Math.PI / 2 - 0.1);
  beakUpperGeo.translate(0, -0.005, -0.25);

  const beakLowerGeo = new THREE.ConeGeometry(0.052, 0.16, 8);
  beakLowerGeo.scale(0.75, 1, 0.58);
  beakLowerGeo.rotateX(-Math.PI / 2 + 0.08);
  beakLowerGeo.translate(0, -0.042, -0.22);

  // Comb (4 lobes -> 1 geo)
  const combParts: THREE.BufferGeometry[] = [];
  const lobeSpecs = [
    { z: -0.1, y: 0.015, r: 0.055, h: 1.3 },
    { z: -0.02, y: 0.035, r: 0.068, h: 1.55 },
    { z: 0.065, y: 0.028, r: 0.062, h: 1.4 },
    { z: 0.13, y: 0.008, r: 0.048, h: 1.15 },
  ];
  for (const ls of lobeSpecs) {
    const lobe = new THREE.SphereGeometry(ls.r, 8, 6);
    lobe.scale(0.45, ls.h, 0.92);
    lobe.translate(0, ls.y, ls.z);
    combParts.push(lobe);
  }
  const combGeo = mergeParts(combParts);

  // Wattles (2 -> 1 geo)
  const wParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const w = new THREE.SphereGeometry(0.044, 7, 6);
    w.scale(0.6, 1.35, 0.8);
    w.translate(side * 0.038, -0.025, 0);
    wParts.push(w);
  }
  const wattleGeo = mergeParts(wParts);

  // Tail (5 fanned blades -> 1 geo)
  const tailParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const offset = i - 2;
    const len = 0.54 - Math.abs(offset) * 0.06;
    const blade = new THREE.SphereGeometry(0.11, 8, 6);
    const localM = new THREE.Matrix4().compose(
      new THREE.Vector3(0, len * 0.55, 0.08),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.55 + Math.abs(offset) * 0.08, 0, 0)),
      new THREE.Vector3(0.32, len * 2.2, 0.92),
    );
    blade.applyMatrix4(localM);
    const fanM = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(0, offset * 0.22, -offset * 0.14),
    );
    blade.applyMatrix4(fanM);
    tailParts.push(blade);
  }
  const tailGeo = mergeParts(tailParts);

  // Wings (upper + 3 tips merged per side)
  const buildWingGeo = (side: -1 | 1): THREE.BufferGeometry => {
    const parts: THREE.BufferGeometry[] = [];
    const upper = new THREE.SphereGeometry(0.24, 12, 9);
    const um = new THREE.Matrix4().compose(
      new THREE.Vector3(side * 0.06, -0.05, 0.08),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -side * 0.1, 0)),
      new THREE.Vector3(0.45, 0.78, 1.48),
    );
    upper.applyMatrix4(um);
    parts.push(upper);
    for (let i = 0; i < 3; i++) {
      const tip = new THREE.SphereGeometry(0.1, 8, 6);
      tip.scale(0.36, 0.55, 1.55);
      tip.translate(side * 0.075, -0.08 - i * 0.03, 0.26 + i * 0.08);
      parts.push(tip);
    }
    return mergeParts(parts);
  };
  const wingLeftGeo = buildWingGeo(-1);
  const wingRightGeo = buildWingGeo(1);

  // Leg thigh & merged shin+toes
  const legThighGeo = new THREE.SphereGeometry(0.14, 10, 8);
  legThighGeo.scale(0.8, 1.1, 0.95);
  legThighGeo.translate(0, -0.03, 0);

  const lParts: THREE.BufferGeometry[] = [];
  const shin = new THREE.CylinderGeometry(0.038, 0.032, 0.34, 6);
  shin.translate(0, -0.22, 0);
  lParts.push(shin);
  for (const ang of [-0.42, 0, 0.42]) {
    const toe = new THREE.CylinderGeometry(0.018, 0.014, 0.19, 5);
    const tm = new THREE.Matrix4().compose(
      new THREE.Vector3(Math.sin(ang) * 0.07, -0.4, -Math.cos(ang) * 0.08),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, ang)),
      new THREE.Vector3(1, 1, 1),
    );
    toe.applyMatrix4(tm);
    lParts.push(toe);
  }
  const backToe = new THREE.CylinderGeometry(0.016, 0.012, 0.11, 5);
  backToe.rotateX(Math.PI / 2);
  backToe.translate(0, -0.4, 0.06);
  lParts.push(backToe);
  const legLowerGeo = mergeParts(lParts);

  // Markers & ribbons
  const contactShadowGeo = new THREE.PlaneGeometry(1.55, 1.55);
  contactShadowGeo.rotateX(-Math.PI / 2);
  contactShadowGeo.translate(0, 0.04, 0);

  const allyMarkerGeo = new THREE.OctahedronGeometry(0.12, 0);
  const bullyMarkerGeo = new THREE.ConeGeometry(0.16, 0.28, 4);
  bullyMarkerGeo.rotateX(Math.PI);
  const warnMarkerGeo = new THREE.CylinderGeometry(0.08, 0.04, 0.48, 6);

  const clanRibbonGeo = new THREE.TorusGeometry(0.21, 0.038, 6, 14);
  clanRibbonGeo.rotateX(Math.PI / 2 - 0.12);
  clanRibbonGeo.translate(0, 0.06, -0.04);

  const selectionRingGeo = new THREE.RingGeometry(0.84, 0.94, 24);
  selectionRingGeo.rotateX(-Math.PI / 2);
  selectionRingGeo.translate(0, 0.07, 0);

  // Courier saddlebag pack (merged by material!)
  const bagParts: THREE.BufferGeometry[] = [];
  const claspParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const bag = new THREE.BoxGeometry(0.26, 0.28, 0.48);
    bag.rotateZ(side * 0.2);
    bag.translate(side * 0.44, -0.08, 0);
    bagParts.push(bag);
    const clasp = new THREE.BoxGeometry(0.08, 0.08, 0.08);
    clasp.translate(side * 0.56, -0.02, 0);
    claspParts.push(clasp);
  }
  const topRoll = new THREE.CylinderGeometry(0.14, 0.14, 0.68, 8);
  topRoll.rotateZ(Math.PI / 2);
  topRoll.translate(0, 0.12, 0.08);
  bagParts.push(topRoll);
  const courierBagsGeo = mergeParts(bagParts);
  const courierClaspGeo = mergeParts(claspParts);
  const courierStrapGeo = new THREE.TorusGeometry(0.45, 0.032, 6, 16);
  courierStrapGeo.rotateY(Math.PI / 2);
  courierStrapGeo.translate(0, -0.22, -0.04);

  // Armor Tier 1
  const armorT1ShieldGeo = new THREE.CylinderGeometry(0.3, 0.24, 0.1, 10);
  armorT1ShieldGeo.rotateX(Math.PI / 2 - 0.12);
  armorT1ShieldGeo.translate(0, 0.02, -0.66);
  const armorT1StrapGeo = new THREE.TorusGeometry(0.43, 0.028, 6, 16);
  armorT1StrapGeo.translate(0, 0.02, -0.1);

  // Armor Tier 2 (merged cuirass + pauldrons)
  const a2Parts: THREE.BufferGeometry[] = [];
  const cuirass = new THREE.SphereGeometry(0.39, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65);
  cuirass.scale(1.04, 0.95, 1.06);
  cuirass.rotateX(-Math.PI / 2);
  cuirass.translate(0, 0.04, -0.34);
  a2Parts.push(cuirass);
  for (const side of [-1, 1]) {
    const p = new THREE.SphereGeometry(0.18, 8, 6);
    p.scale(0.75, 0.72, 1.25);
    p.translate(side * 0.36, 0.19, -0.12);
    a2Parts.push(p);
  }
  const armorT2Geo = mergeParts(a2Parts);

  // Armor Tier 3 (merged steel plates & bronze trim)
  const a3Steel: THREE.BufferGeometry[] = [];
  const a3Bronze: THREE.BufferGeometry[] = [];
  const breast = new THREE.SphereGeometry(0.41, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
  breast.scale(1.06, 0.96, 1.08);
  breast.rotateX(-Math.PI / 2);
  breast.translate(0, 0.05, -0.36);
  a3Steel.push(breast);
  for (const side of [-1, 1]) {
    const fl = new THREE.BoxGeometry(0.1, 0.28, 0.56);
    fl.rotateZ(side * 0.22);
    fl.translate(side * 0.44, 0.12, -0.02);
    a3Steel.push(fl);
    const ge = new THREE.SphereGeometry(0.17, 8, 6);
    ge.scale(0.68, 0.68, 1.15);
    ge.translate(side * 0.38, 0.21, -0.14);
    a3Bronze.push(ge);
  }
  const armorT3SteelGeo = mergeParts(a3Steel);
  const armorT3BronzeGeo = mergeParts(a3Bronze);

  // Thimble Helmet Tier 3
  const cap = new THREE.CylinderGeometry(0.17, 0.22, 0.22, 12);
  cap.translate(0, 0.09, 0);
  const dome = new THREE.SphereGeometry(0.17, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.5);
  dome.translate(0, 0.19, 0);
  const helmetT3SteelGeo = mergeParts([cap, dome]);
  const helmetT3RimGeo = new THREE.TorusGeometry(0.22, 0.032, 6, 16);
  helmetT3RimGeo.rotateX(Math.PI / 2);
  helmetT3RimGeo.translate(0, -0.01, 0);
  const helmetT3PlumeGeo = new THREE.ConeGeometry(0.06, 0.24, 6);
  helmetT3PlumeGeo.rotateX(-0.35);
  helmetT3PlumeGeo.translate(0, 0.34, 0.08);

  // Imperial Golden Crown (Stage 4: EMPEROR!)
  const crownParts: THREE.BufferGeometry[] = [];
  const band = new THREE.CylinderGeometry(0.18, 0.16, 0.11, 10);
  band.translate(0, 0.24, -0.01);
  crownParts.push(band);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const sp = new THREE.ConeGeometry(0.042, 0.16, 4);
    sp.translate(Math.cos(a) * 0.15, 0.36, Math.sin(a) * 0.15 - 0.01);
    crownParts.push(sp);
  }
  const emperorCrownGeo = mergeParts(crownParts);

  // Spurs
  const spurT1Geo = new THREE.ConeGeometry(0.036, 0.22, 6);
  spurT1Geo.rotateX(Math.PI * 0.52);
  spurT1Geo.translate(0, -0.34, 0.11);

  const s2 = new THREE.ConeGeometry(0.044, 0.3, 6);
  s2.rotateX(Math.PI * 0.55);
  s2.translate(0, -0.33, 0.15);
  const g2 = new THREE.CylinderGeometry(0.056, 0.05, 0.22, 7);
  g2.translate(0, -0.25, 0);
  const spurT2Geo = mergeParts([s2, g2]);

  const spurT3SteelGeo = new THREE.ConeGeometry(0.05, 0.38, 6);
  spurT3SteelGeo.rotateX(Math.PI * 0.56);
  spurT3SteelGeo.translate(0, -0.33, 0.19);
  const spurT3BronzeGeo = new THREE.CylinderGeometry(0.062, 0.055, 0.26, 7);
  spurT3BronzeGeo.translate(0, -0.24, 0);

  cachedGeos = {
    bodyGeo, chestGeo, neckGeo, hackleGeo, craniumGeo, eyeRingsGeo, eyesGeo, glintsGeo,
    beakUpperGeo, beakLowerGeo, combGeo, wattleGeo, tailGeo, wingLeftGeo, wingRightGeo,
    legThighGeo, legLowerGeo, contactShadowGeo, allyMarkerGeo, bullyMarkerGeo, warnMarkerGeo,
    clanRibbonGeo, selectionRingGeo, courierBagsGeo, courierClaspGeo, courierStrapGeo,
    armorT1ShieldGeo, armorT1StrapGeo, armorT2Geo, armorT3SteelGeo, armorT3BronzeGeo,
    helmetT3SteelGeo, helmetT3RimGeo, helmetT3PlumeGeo, emperorCrownGeo,
    spurT1Geo, spurT2Geo, spurT3SteelGeo, spurT3BronzeGeo,
  };
  return cachedGeos;
}

export interface ChickenVisual {
  root: THREE.Group;
  scaleGroup: THREE.Group;
  bodyPivot: THREE.Group;
  neckPivot: THREE.Group;
  headGroup: THREE.Group;
  combGroup: THREE.Group;
  wattleGroup: THREE.Group;
  hackleCollar: THREE.Mesh;
  beakLower: THREE.Mesh;
  tailPivot: THREE.Group;
  wingLeftPivot: THREE.Mesh;
  wingRightPivot: THREE.Mesh;
  legLeftPivot: THREE.Group;
  legRightPivot: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  chestMat: THREE.MeshStandardMaterial;
  hackleMat: THREE.MeshStandardMaterial;
  allyMarker: THREE.Mesh;
  allyMarkerMat: THREE.MeshBasicMaterial;
  bullyMarker: THREE.Mesh;
  bullyMarkerMat: THREE.MeshBasicMaterial;
  warnMarker: THREE.Mesh;
  selectionRing: THREE.Mesh;
  selectionRingMat: THREE.MeshBasicMaterial;
  contactShadow: THREE.Mesh;
  clanRibbonMat: THREE.MeshStandardMaterial;
  clanRibbonMesh: THREE.Mesh;
  courierPack: THREE.Group;
  armorTier1Group: THREE.Group;
  armorTier2Mesh: THREE.Mesh;
  armorTier3BodyGroup: THREE.Group;
  helmetTier3: THREE.Group;
  emperorCrown: THREE.Mesh;
  weaponMeshes: { l1: THREE.Object3D; r1: THREE.Object3D; l2: THREE.Object3D; r2: THREE.Object3D; l3: THREE.Object3D; r3: THREE.Object3D };
  currentStage: GrowthStage;
  paletteIndex: number;
  baseEmissive: THREE.Color;
}

export function createChickenVisual(paletteIndex: number, isPlayer: boolean): ChickenVisual {
  const pal = CHICKEN_PALETTES[paletteIndex % CHICKEN_PALETTES.length];
  const geos = getSharedGeos();
  const sm = getSharedMats();
  const pm = getPaletteMats(paletteIndex);

  const root = new THREE.Group();
  const scaleGroup = new THREE.Group();
  root.add(scaleGroup);

  // Per-bird materials ONLY for hit-flash & growth-stage color tinting
  const bodyMat = makeFeatherMat(pal.body, 0.84, 0.035);
  const chestMat = makeFeatherMat(pal.chest, 0.88, 0.03);
  const hackleMat = makeFeatherMat(pal.hackle, 0.8, 0.038);

  const contactShadow = new THREE.Mesh(geos.contactShadowGeo, sm.contactShadowMat);
  root.add(contactShadow);

  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0.72, 0);
  scaleGroup.add(bodyPivot);

  const bodyMesh = new THREE.Mesh(geos.bodyGeo, bodyMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyPivot.add(bodyMesh);

  const chestMesh = new THREE.Mesh(geos.chestGeo, chestMat);
  chestMesh.castShadow = true;
  chestMesh.receiveShadow = true;
  bodyPivot.add(chestMesh);

  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.28, -0.34);
  bodyPivot.add(neckPivot);

  const neckMesh = new THREE.Mesh(geos.neckGeo, hackleMat);
  neckPivot.add(neckMesh);

  const hackleCollar = new THREE.Mesh(geos.hackleGeo, hackleMat);
  hackleCollar.position.set(0, 0.1, -0.04);
  neckPivot.add(hackleCollar);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.41, -0.1);
  neckPivot.add(headGroup);

  const cranium = new THREE.Mesh(geos.craniumGeo, bodyMat);
  cranium.castShadow = true;
  headGroup.add(cranium);

  headGroup.add(new THREE.Mesh(geos.eyeRingsGeo, sm.eyeRingMat));
  headGroup.add(new THREE.Mesh(geos.eyesGeo, sm.eyeMat));
  headGroup.add(new THREE.Mesh(geos.glintsGeo, sm.shineMat));
  headGroup.add(new THREE.Mesh(geos.beakUpperGeo, pm.beakMat));

  const beakLower = new THREE.Mesh(geos.beakLowerGeo, pm.beakMat);
  headGroup.add(beakLower);

  const combGroup = new THREE.Group();
  combGroup.position.set(0, 0.165, -0.02);
  combGroup.add(new THREE.Mesh(geos.combGeo, pm.combMat));
  headGroup.add(combGroup);

  const wattleGroup = new THREE.Group();
  wattleGroup.position.set(0, -0.11, -0.16);
  wattleGroup.add(new THREE.Mesh(geos.wattleGeo, pm.combMat));
  headGroup.add(wattleGroup);

  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.25, 0.5);
  tailPivot.add(new THREE.Mesh(geos.tailGeo, pm.tailMat));
  bodyPivot.add(tailPivot);

  const wingLeftPivot = new THREE.Mesh(geos.wingLeftGeo, pm.wingMat);
  wingLeftPivot.position.set(-0.36, 0.12, -0.04);
  bodyPivot.add(wingLeftPivot);

  const wingRightPivot = new THREE.Mesh(geos.wingRightGeo, pm.wingMat);
  wingRightPivot.position.set(0.36, 0.12, -0.04);
  bodyPivot.add(wingRightPivot);

  const buildLeg = (side: -1 | 1): THREE.Group => {
    const lp = new THREE.Group();
    lp.position.set(side * 0.19, 0.44, 0.02);
    lp.add(new THREE.Mesh(geos.legThighGeo, bodyMat));
    lp.add(new THREE.Mesh(geos.legLowerGeo, pm.legMat));
    return lp;
  };
  const legLeftPivot = buildLeg(-1);
  const legRightPivot = buildLeg(1);
  scaleGroup.add(legLeftPivot, legRightPivot);

  const allyMarkerMat = new THREE.MeshBasicMaterial({ color: 0xf6c945 });
  const allyMarker = new THREE.Mesh(geos.allyMarkerGeo, allyMarkerMat);
  allyMarker.position.set(0, 1.92, 0);
  allyMarker.visible = false;
  root.add(allyMarker);

  const bullyMarkerMat = new THREE.MeshBasicMaterial({ color: 0xe63b3b });
  const bullyMarker = new THREE.Mesh(geos.bullyMarkerGeo, bullyMarkerMat);
  bullyMarker.position.set(0, 2.3, 0);
  bullyMarker.visible = false;
  root.add(bullyMarker);

  const warnMarker = new THREE.Mesh(geos.warnMarkerGeo, sm.warnMat);
  warnMarker.position.set(0, 2.48, 0);
  warnMarker.visible = false;
  root.add(warnMarker);

  const clanRibbonMat = new THREE.MeshStandardMaterial({ color: 0x34d399, roughness: 0.6 });
  const clanRibbonMesh = new THREE.Mesh(geos.clanRibbonGeo, clanRibbonMat);
  clanRibbonMesh.visible = false;
  neckPivot.add(clanRibbonMesh);

  const courierPack = new THREE.Group();
  courierPack.position.set(0, 0.28, 0.06);
  courierPack.add(new THREE.Mesh(geos.courierBagsGeo, sm.bagMat));
  courierPack.add(new THREE.Mesh(geos.courierClaspGeo, sm.goldClaspMat));
  courierPack.add(new THREE.Mesh(geos.courierStrapGeo, sm.strapMat));
  courierPack.visible = false;
  bodyPivot.add(courierPack);

  const armorTier1Group = new THREE.Group();
  armorTier1Group.add(new THREE.Mesh(geos.armorT1ShieldGeo, sm.strawMat));
  armorTier1Group.add(new THREE.Mesh(geos.armorT1StrapGeo, sm.strapMat));
  armorTier1Group.visible = false;
  bodyPivot.add(armorTier1Group);

  const armorTier2Mesh = new THREE.Mesh(geos.armorT2Geo, sm.leatherMat);
  armorTier2Mesh.visible = false;
  bodyPivot.add(armorTier2Mesh);

  const armorTier3BodyGroup = new THREE.Group();
  armorTier3BodyGroup.add(new THREE.Mesh(geos.armorT3SteelGeo, sm.steelMat));
  armorTier3BodyGroup.add(new THREE.Mesh(geos.armorT3BronzeGeo, sm.bronzeTrim));
  armorTier3BodyGroup.visible = false;
  bodyPivot.add(armorTier3BodyGroup);

  const helmetTier3 = new THREE.Group();
  helmetTier3.position.set(0, 0.09, 0.01);
  helmetTier3.add(new THREE.Mesh(geos.helmetT3SteelGeo, sm.steelMat));
  helmetTier3.add(new THREE.Mesh(geos.helmetT3RimGeo, sm.bronzeTrim));
  helmetTier3.add(new THREE.Mesh(geos.helmetT3PlumeGeo, sm.plumeMat));
  helmetTier3.visible = false;
  headGroup.add(helmetTier3);

  const emperorCrown = new THREE.Mesh(geos.emperorCrownGeo, sm.emperorGoldMat);
  emperorCrown.visible = false;
  headGroup.add(emperorCrown);

  const buildSpurs = (legPivot: THREE.Group) => {
    const l1 = new THREE.Mesh(geos.spurT1Geo, sm.boneMat);
    l1.visible = false;
    legPivot.add(l1);
    const l2 = new THREE.Mesh(geos.spurT2Geo, sm.ironMat);
    l2.visible = false;
    legPivot.add(l2);
    const l3 = new THREE.Group();
    l3.add(new THREE.Mesh(geos.spurT3SteelGeo, sm.steelMat));
    l3.add(new THREE.Mesh(geos.spurT3BronzeGeo, sm.bronzeTrim));
    l3.visible = false;
    legPivot.add(l3);
    return { l1, l2, l3 };
  };
  const leftS = buildSpurs(legLeftPivot);
  const rightS = buildSpurs(legRightPivot);

  const selectionRingMat = new THREE.MeshBasicMaterial({
    color: isPlayer ? 0xffd257 : 0x5cd87e,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const selectionRing = new THREE.Mesh(geos.selectionRingGeo, selectionRingMat);
  root.add(selectionRing);

  const visual: ChickenVisual = {
    root,
    scaleGroup,
    bodyPivot,
    neckPivot,
    headGroup,
    combGroup,
    wattleGroup,
    hackleCollar,
    beakLower,
    tailPivot,
    wingLeftPivot,
    wingRightPivot,
    legLeftPivot,
    legRightPivot,
    bodyMat,
    chestMat,
    hackleMat,
    allyMarker,
    allyMarkerMat,
    bullyMarker,
    bullyMarkerMat,
    warnMarker,
    selectionRing,
    selectionRingMat,
    contactShadow,
    clanRibbonMat,
    clanRibbonMesh,
    courierPack,
    armorTier1Group,
    armorTier2Mesh,
    armorTier3BodyGroup,
    helmetTier3,
    emperorCrown,
    weaponMeshes: { l1: leftS.l1, r1: rightS.l1, l2: leftS.l2, r2: rightS.l2, l3: leftS.l3, r3: rightS.l3 },
    currentStage: 'JUVENILE',
    paletteIndex,
    baseEmissive: new THREE.Color(0x000000),
  };

  applyGrowthStage(visual, isPlayer ? 'CHICK' : 'JUVENILE', paletteIndex);
  return visual;
}

export function applyGrowthStage(
  visual: ChickenVisual,
  stage: GrowthStage,
  paletteIndex: number,
): void {
  const pal = CHICKEN_PALETTES[paletteIndex % CHICKEN_PALETTES.length];
  visual.currentStage = stage;
  visual.emperorCrown.visible = stage === 'EMPEROR';

  if (stage === 'CHICK') {
    visual.scaleGroup.scale.set(0.82, 0.82, 0.82);
    visual.contactShadow.scale.setScalar(0.85);
    visual.combGroup.scale.set(0.32, 0.25, 0.35);
    visual.wattleGroup.scale.set(0.2, 0.2, 0.2);
    visual.tailPivot.scale.set(0.45, 0.42, 0.45);
    visual.hackleCollar.scale.set(0.7, 0.7, 0.7);
    if (paletteIndex === 0) {
      visual.bodyMat.color.setHex(0xf9d872);
      visual.chestMat.color.setHex(0xffeaa2);
      visual.hackleMat.color.setHex(0xf8cf5d);
    }
  } else if (stage === 'JUVENILE') {
    visual.scaleGroup.scale.set(1.0, 1.0, 1.0);
    visual.contactShadow.scale.setScalar(1.0);
    visual.combGroup.scale.set(0.85, 0.85, 0.85);
    visual.wattleGroup.scale.set(0.78, 0.78, 0.78);
    visual.tailPivot.scale.set(0.88, 0.92, 0.9);
    visual.hackleCollar.scale.set(0.95, 0.95, 0.95);
    visual.bodyMat.color.setHex(pal.body);
    visual.chestMat.color.setHex(pal.chest);
    visual.hackleMat.color.setHex(pal.hackle);
  } else if (stage === 'LEADER') {
    visual.scaleGroup.scale.set(1.28, 1.28, 1.28);
    visual.contactShadow.scale.setScalar(1.28);
    visual.combGroup.scale.set(1.38, 1.48, 1.32);
    visual.wattleGroup.scale.set(1.3, 1.4, 1.2);
    visual.tailPivot.scale.set(1.28, 1.52, 1.38);
    visual.hackleCollar.scale.set(1.22, 1.2, 1.22);
    visual.bodyMat.color.setHex(pal.body);
    visual.chestMat.color.setHex(pal.chest);
    visual.hackleMat.color.setHex(pal.hackle);
  } else {
    // Stage 4: EMPEROR («Альпийский Император»)
    visual.scaleGroup.scale.set(1.44, 1.44, 1.44);
    visual.contactShadow.scale.setScalar(1.45);
    visual.combGroup.scale.set(1.48, 1.62, 1.42);
    visual.wattleGroup.scale.set(1.4, 1.52, 1.3);
    visual.tailPivot.scale.set(1.42, 1.68, 1.52);
    visual.hackleCollar.scale.set(1.34, 1.32, 1.34);
    visual.bodyMat.color.setHex(paletteIndex === 0 ? 0xffefd0 : pal.body);
    visual.chestMat.color.setHex(0xfff8e0);
    visual.hackleMat.color.setHex(paletteIndex === 0 ? 0xffc84a : pal.hackle);
  }
}

export function updateChickenVisual(
  visual: ChickenVisual,
  entity: ChickenEntity,
  time: number,
  isStrategist: boolean,
): void {
  if (visual.currentStage !== entity.growthStage) {
    applyGrowthStage(visual, entity.growthStage, entity.paletteIndex);
  }

  visual.root.position.set(entity.x, entity.y, entity.z);
  visual.root.rotation.y = entity.yaw;

  if (entity.hitFlashTimer > 0) {
    const f = Math.min(1, entity.hitFlashTimer * 4);
    visual.bodyMat.emissive.setRGB(0.65 * f, 0.25 * f, 0.1 * f);
    visual.chestMat.emissive.setRGB(0.55 * f, 0.2 * f, 0.08 * f);
  } else {
    visual.bodyMat.emissive.copy(visual.baseEmissive);
    visual.chestMat.emissive.copy(visual.baseEmissive);
  }

  const isPlayer = entity.role === 'PLAYER';
  visual.allyMarker.visible = entity.role === 'ALLY';
  if (visual.allyMarker.visible) {
    visual.allyMarker.position.y = 1.95 + Math.sin(time * 3.5 + entity.followIndex) * 0.1;
    visual.allyMarker.rotation.y = time * 2.2;
    visual.allyMarkerMat.color.setHex(entity.loyalty < 35 ? 0xff4d4f : 0xf6c945);
  }

  visual.bullyMarker.visible =
    (entity.role === 'BULLY' && !entity.bullyDefeated) || entity.role === 'CLAN_UNIT';
  if (visual.bullyMarker.visible) {
    visual.bullyMarker.position.y = 2.35 + Math.sin(time * 4.2) * 0.12;
    visual.bullyMarker.rotation.y = time * 2.8;
    visual.bullyMarkerMat.color.setHex(entity.clanId ? CLAN_COLORS[entity.clanId] : 0xe63b3b);
  }

  visual.warnMarker.visible = entity.telegraphTimer > 0;
  if (visual.warnMarker.visible) {
    visual.warnMarker.position.y = 2.55 + Math.sin(time * 18) * 0.08;
    const pulse = 1.0 + Math.sin(time * 22) * 0.2;
    visual.warnMarker.scale.set(pulse, pulse, pulse);
  }

  visual.clanRibbonMesh.visible = entity.clanId !== null && entity.role !== 'WILD';
  if (entity.clanId) {
    visual.clanRibbonMat.color.setHex(CLAN_COLORS[entity.clanId]);
  }
  visual.courierPack.visible = entity.role === 'COURIER';

  visual.armorTier1Group.visible = entity.armorTier === 1;
  visual.armorTier2Mesh.visible = entity.armorTier === 2;
  visual.armorTier3BodyGroup.visible = entity.armorTier === 3;
  visual.helmetTier3.visible = entity.armorTier === 3 && entity.growthStage !== 'EMPEROR';

  visual.weaponMeshes.l1.visible = entity.weaponTier === 1;
  visual.weaponMeshes.r1.visible = entity.weaponTier === 1;
  visual.weaponMeshes.l2.visible = entity.weaponTier === 2;
  visual.weaponMeshes.r2.visible = entity.weaponTier === 2;
  visual.weaponMeshes.l3.visible = entity.weaponTier === 3;
  visual.weaponMeshes.r3.visible = entity.weaponTier === 3;

  const ringMat = visual.selectionRingMat;
  if (isStrategist) {
    if (isPlayer) {
      ringMat.color.setHex(0xffd257);
      ringMat.opacity = 0.72;
      const sc = 2.1 + Math.sin(time * 3.5) * 0.08;
      visual.selectionRing.scale.set(sc, sc, 1);
    } else if (entity.role === 'ALLY') {
      ringMat.color.setHex(entity.loyalty < 35 ? 0xff4d4f : 0x69e083);
      ringMat.opacity = 0.55;
      visual.selectionRing.scale.set(1.3, 1.3, 1);
    } else if (entity.role === 'BULLY' && !entity.bullyDefeated) {
      ringMat.color.setHex(0xe84848);
      ringMat.opacity = 0.65;
      visual.selectionRing.scale.set(1.5, 1.5, 1);
    } else {
      ringMat.opacity = 0;
    }
  } else {
    ringMat.opacity = 0;
  }

  const t = entity.animTime;
  let legL = 0, legR = 0, bodyBobY = 0, bodyPitch = 0, bodyRoll = 0;
  let neckPitch = 0, neckZ = -0.34, headPitch = 0, headYaw = 0;
  let wingFlap = 0, wingSpread = 0, hackleScale = 1.0, beakOpen = 0, tailPitch = 0;

  switch (entity.animState) {
    case 'WALK':
    case 'RUN': {
      const freq = entity.animState === 'RUN' ? 16 : 10.5;
      const stride = entity.animState === 'RUN' ? 0.72 : 0.5;
      legL = Math.sin(t * freq) * stride;
      legR = -Math.sin(t * freq) * stride;
      bodyBobY = Math.abs(Math.sin(t * freq)) * (entity.animState === 'RUN' ? 0.075 : 0.045);
      bodyRoll = Math.sin(t * freq) * (entity.animState === 'RUN' ? 0.09 : 0.055);
      bodyPitch = entity.animState === 'RUN' ? -0.14 : -0.05;
      neckZ = -0.34 - Math.sin(t * freq * 2) * 0.055;
      neckPitch = -0.1 - Math.sin(t * freq * 2) * 0.14;
      headPitch = 0.08 + Math.sin(t * freq * 2) * 0.1;
      wingSpread = entity.animState === 'RUN' ? 0.25 : 0.06;
      wingFlap = entity.animState === 'RUN' ? Math.sin(t * 20) * 0.22 : 0;
      tailPitch = Math.sin(t * freq * 2) * 0.08;
      break;
    }
    case 'DASH': {
      wingSpread = 1.15;
      wingFlap = Math.sin(t * 32) * 0.65;
      bodyPitch = -0.22;
      legL = 0.35;
      legR = 0.28;
      neckZ = -0.4;
      neckPitch = -0.24;
      tailPitch = -0.25;
      break;
    }
    case 'PECK': {
      const dip = Math.max(0, Math.sin(t * 14));
      bodyPitch = -0.48 - dip * 0.22;
      neckPitch = -0.52 - dip * 0.55;
      headPitch = -0.18;
      tailPitch = 0.28;
      beakOpen = dip * 0.32;
      bodyBobY = -dip * 0.06;
      break;
    }
    case 'THREAT': {
      hackleScale = 1.38;
      wingSpread = 0.55;
      wingFlap = Math.sin(t * 18) * 0.14;
      neckZ = -0.4;
      neckPitch = -0.2;
      headYaw = Math.sin(t * 6) * 0.18;
      beakOpen = 0.35;
      bodyPitch = 0.12;
      tailPitch = 0.25;
      bodyBobY = Math.sin(t * 10) * 0.03;
      break;
    }
    case 'ATTACK': {
      hackleScale = 1.32;
      bodyPitch = -0.35;
      neckZ = -0.48;
      neckPitch = -0.45;
      wingSpread = 1.18;
      wingFlap = Math.sin(t * 38) * 0.72;
      beakOpen = 0.52;
      tailPitch = 0.12;
      break;
    }
    case 'SUBMIT': {
      bodyBobY = -0.18;
      bodyPitch = -0.34;
      neckZ = -0.44;
      neckPitch = -0.78;
      headPitch = -0.18;
      wingSpread = 0.08;
      tailPitch = -0.22;
      break;
    }
    default: {
      bodyBobY = Math.sin(t * 2.6) * 0.018;
      headYaw = Math.sin(t * 1.15) * 0.18;
      headPitch = Math.sin(t * 0.75) * 0.06;
      tailPitch = Math.sin(t * 2.1) * 0.03;
      break;
    }
  }

  visual.bodyPivot.position.y = 0.72 + bodyBobY;
  visual.bodyPivot.rotation.x = bodyPitch;
  visual.bodyPivot.rotation.z = bodyRoll;
  visual.neckPivot.position.z = neckZ;
  visual.neckPivot.rotation.x = neckPitch;
  visual.headGroup.rotation.x = headPitch;
  visual.headGroup.rotation.y = headYaw;
  visual.beakLower.rotation.x = -Math.PI / 2 + 0.08 + beakOpen;
  visual.hackleCollar.scale.setScalar(
    visual.hackleCollar.scale.x + (hackleScale - visual.hackleCollar.scale.x) * 0.18,
  );
  visual.tailPivot.rotation.x = tailPitch;
  visual.legLeftPivot.rotation.x = legL;
  visual.legRightPivot.rotation.x = legR;
  visual.wingLeftPivot.rotation.z = -(wingSpread + wingFlap);
  visual.wingRightPivot.rotation.z = wingSpread + wingFlap;
}

/** Dispose ONLY per-bird materials (keep shared cached geometries & textures alive across birds!). */
export function disposeChickenVisual(visual: ChickenVisual): void {
  visual.bodyMat.dispose();
  visual.chestMat.dispose();
  visual.hackleMat.dispose();
  visual.allyMarkerMat.dispose();
  visual.bullyMarkerMat.dispose();
  visual.selectionRingMat.dispose();
  visual.clanRibbonMat.dispose();
}
