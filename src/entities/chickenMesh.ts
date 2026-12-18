// Articulated stylized-realistic 3D chicken & rooster rig with procedural feather PBR,
// warm Fresnel rim-light (onBeforeCompile), expressive glossy eyes & soft contact shadow.
// IMPORTANT: Oriented so beak faces -Z locally (matches yaw = 0 forward convention in simulation).

import * as THREE from 'three';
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
  {
    body: 0xf4dfb4,
    chest: 0xfff1cf,
    wing: 0xdba052,
    tail: 0x874c24,
    comb: 0xd9322c,
    beak: 0xe69f28,
    legs: 0xd99935,
    hackle: 0xe9b45e,
  },
  // 1: Warm speckled cream hen
  {
    body: 0xe9d2b0,
    chest: 0xf8e9d2,
    wing: 0xc29263,
    tail: 0x7b5235,
    comb: 0xcc3c38,
    beak: 0xdc9a32,
    legs: 0xd8a04b,
    hackle: 0xd9b382,
  },
  // 2: White Swiss Alpine hen
  {
    body: 0xf4f0e6,
    chest: 0xffffff,
    wing: 0xe0dbd0,
    tail: 0xd2cabd,
    comb: 0xd43a35,
    beak: 0xe59d2a,
    legs: 0xdaa044,
    hackle: 0xeee9dd,
  },
  // 3: Cinnamon brown hen
  {
    body: 0xb5673a,
    chest: 0xc97e4f,
    wing: 0x8c4724,
    tail: 0x4b2a19,
    comb: 0xc9312e,
    beak: 0xdc942a,
    legs: 0xc88d3a,
    hackle: 0xc47b45,
  },
  // 4: Slate speckled hen
  {
    body: 0x969fa8,
    chest: 0xbfc6cc,
    wing: 0x6c7480,
    tail: 0x434a52,
    comb: 0xcc3a36,
    beak: 0xd99e36,
    legs: 0x9f957a,
    hackle: 0xb2b9c2,
  },
  // 5: Bully Rooster (dark bronze-black with vivid crimson comb)
  {
    body: 0x3b2c26,
    chest: 0x5c3626,
    wing: 0x8f3a1f,
    tail: 0x1a2824,
    comb: 0xe01f26,
    beak: 0xd69628,
    legs: 0x8e6b36,
    hackle: 0xc85e24,
  },
];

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
  if (!sharedFeatherPBR) {
    sharedFeatherPBR = createFeatherPBR();
  }
  return sharedFeatherPBR;
}

function getContactShadowTex(): THREE.CanvasTexture {
  if (!sharedContactTex) {
    sharedContactTex = createContactShadowTexture();
  }
  return sharedContactTex;
}

function makeFeatherMat(
  color: number,
  roughness = 0.8,
  bumpScale = 0.032,
): THREE.MeshStandardMaterial {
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

  // Painterly Fresnel rim-light along plumage silhouette!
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

export interface ChickenVisual {
  root: THREE.Group;
  scaleGroup: THREE.Group;
  bodyPivot: THREE.Group;
  neckPivot: THREE.Group;
  headGroup: THREE.Group;
  combGroup: THREE.Group;
  wattleGroup: THREE.Group;
  hackleCollar: THREE.Group;
  beakLower: THREE.Mesh;
  tailPivot: THREE.Group;
  wingLeftPivot: THREE.Group;
  wingRightPivot: THREE.Group;
  legLeftPivot: THREE.Group;
  legRightPivot: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  chestMat: THREE.MeshStandardMaterial;
  wingMat: THREE.MeshStandardMaterial;
  tailMat: THREE.MeshStandardMaterial;
  hackleMat: THREE.MeshStandardMaterial;
  combMat: THREE.MeshStandardMaterial;
  allyMarker: THREE.Mesh;
  bullyMarker: THREE.Mesh;
  warnMarker: THREE.Mesh;
  selectionRing: THREE.Mesh;
  contactShadow: THREE.Mesh;
  clanRibbonMat: THREE.MeshStandardMaterial;
  clanRibbonMesh: THREE.Mesh;
  courierPack: THREE.Group;
  armorTier1Group: THREE.Group;
  armorTier2Group: THREE.Group;
  armorTier3BodyGroup: THREE.Group;
  helmetTier3: THREE.Group;
  weaponMeshes: { l1: THREE.Object3D; r1: THREE.Object3D; l2: THREE.Object3D; r2: THREE.Object3D; l3: THREE.Object3D; r3: THREE.Object3D };
  currentStage: GrowthStage;
  paletteIndex: number;
  baseEmissive: THREE.Color;
}

export function createChickenVisual(paletteIndex: number, isPlayer: boolean): ChickenVisual {
  const pal = CHICKEN_PALETTES[paletteIndex % CHICKEN_PALETTES.length];
  const root = new THREE.Group();
  const scaleGroup = new THREE.Group();
  root.add(scaleGroup);

  const bodyMat = makeFeatherMat(pal.body, 0.84, 0.035);
  const chestMat = makeFeatherMat(pal.chest, 0.88, 0.03);
  const wingMat = makeFeatherMat(pal.wing, 0.78, 0.042);
  const tailMat = makeFeatherMat(pal.tail, 0.74, 0.045);
  const hackleMat = makeFeatherMat(pal.hackle, 0.8, 0.038);
  const combMat = makeSimpleMat(pal.comb, 0.56, 0.04);
  const beakMat = makeSimpleMat(pal.beak, 0.42, 0.1);
  const legMat = makeSimpleMat(pal.legs, 0.52);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x0e0e0f, roughness: 0.08, metalness: 0.35 });
  const eyeRingMat = makeSimpleMat(0xe8d9be, 0.78);
  const shineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  // Soft radial contact shadow decal beneath bird's feet
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 1.55),
    new THREE.MeshBasicMaterial({
      map: getContactShadowTex(),
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    }),
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.04;
  root.add(contactShadow);

  // Torso pivot
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0.72, 0);
  scaleGroup.add(bodyPivot);

  // Smooth plump ovoid body (facing -Z)
  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.46, 22, 18), bodyMat);
  torso.scale.set(0.92, 0.88, 1.24);
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Proud rounded breast/chest at front (-Z)
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.35, 18, 16), chestMat);
  chest.position.set(0, 0.04, -0.34);
  chest.scale.set(0.98, 1.02, 0.92);
  chest.castShadow = true;
  chest.receiveShadow = true;
  bodyPivot.add(chest);

  // Soft fluffy rump cushion
  const rump = new THREE.Mesh(new THREE.SphereGeometry(0.31, 16, 14), bodyMat);
  rump.position.set(0, 0.12, 0.36);
  rump.scale.set(0.92, 0.85, 0.95);
  rump.castShadow = true;
  bodyPivot.add(rump);

  // Neck pivot attached to front-top of torso
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.28, -0.34);
  bodyPivot.add(neckPivot);

  const neckGeo = new THREE.CylinderGeometry(0.145, 0.245, 0.42, 16);
  const neckMesh = new THREE.Mesh(neckGeo, hackleMat);
  neckMesh.position.set(0, 0.18, -0.05);
  neckMesh.rotation.x = 0.22;
  neckMesh.castShadow = true;
  neckPivot.add(neckMesh);

  // Flareable hackle ruff collar (puffs dramatically in THREAT stance!)
  const hackleCollar = new THREE.Group();
  hackleCollar.position.set(0, 0.1, -0.04);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const feather = new THREE.Mesh(new THREE.ConeGeometry(0.088, 0.27, 8), hackleMat);
    feather.position.set(Math.cos(a) * 0.19, 0.02, Math.sin(a) * 0.19);
    feather.rotation.z = -Math.cos(a) * 0.65;
    feather.rotation.x = Math.sin(a) * 0.65 + Math.PI;
    feather.castShadow = true;
    hackleCollar.add(feather);
  }
  neckPivot.add(hackleCollar);

  // Head group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.41, -0.1);
  neckPivot.add(headGroup);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.19, 18, 16), bodyMat);
  cranium.scale.set(0.95, 0.96, 1.08);
  cranium.castShadow = true;
  headGroup.add(cranium);

  // Expressive eyes with double specular catchlight
  for (const side of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.SphereGeometry(0.054, 12, 10), eyeRingMat);
    ring.position.set(side * 0.145, 0.04, -0.095);
    ring.scale.set(0.55, 1, 1);
    headGroup.add(ring);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10), eyeMat);
    eye.position.set(side * 0.165, 0.044, -0.105);
    headGroup.add(eye);

    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.013, 6, 6), shineMat);
    glint.position.set(side * 0.19, 0.058, -0.123);
    headGroup.add(glint);
  }

  // Beak (upper + articulated lower pointing along -Z)
  const upperBeak = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.22, 10), beakMat);
  upperBeak.rotation.x = -Math.PI / 2 - 0.1;
  upperBeak.position.set(0, -0.005, -0.25);
  upperBeak.scale.set(0.82, 1, 0.72);
  upperBeak.castShadow = true;
  headGroup.add(upperBeak);

  const beakLower = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.16, 10), beakMat);
  beakLower.rotation.x = -Math.PI / 2 + 0.08;
  beakLower.position.set(0, -0.042, -0.22);
  beakLower.scale.set(0.75, 1, 0.58);
  headGroup.add(beakLower);

  // Multi-lobed crimson comb
  const combGroup = new THREE.Group();
  combGroup.position.set(0, 0.165, -0.02);
  const lobeSpecs = [
    { z: -0.1, y: 0.015, r: 0.055, h: 1.3 },
    { z: -0.02, y: 0.035, r: 0.068, h: 1.55 },
    { z: 0.065, y: 0.028, r: 0.062, h: 1.4 },
    { z: 0.13, y: 0.008, r: 0.048, h: 1.15 },
  ];
  for (const ls of lobeSpecs) {
    const lobe = new THREE.Mesh(new THREE.SphereGeometry(ls.r, 10, 8), combMat);
    lobe.position.set(0, ls.y, ls.z);
    lobe.scale.set(0.45, ls.h, 0.92);
    lobe.castShadow = true;
    combGroup.add(lobe);
  }
  headGroup.add(combGroup);

  // Twin crimson wattles beneath beak
  const wattleGroup = new THREE.Group();
  wattleGroup.position.set(0, -0.11, -0.16);
  for (const side of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.SphereGeometry(0.044, 8, 8), combMat);
    w.position.set(side * 0.038, -0.025, 0);
    w.scale.set(0.6, 1.35, 0.8);
    wattleGroup.add(w);
  }
  headGroup.add(wattleGroup);

  // Fanned tail feathers
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.25, 0.5);
  bodyPivot.add(tailPivot);

  const featherCount = 5;
  for (let i = 0; i < featherCount; i++) {
    const offset = i - (featherCount - 1) / 2;
    const fGroup = new THREE.Group();
    const len = 0.54 - Math.abs(offset) * 0.06;
    const blade = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), i % 2 === 0 ? tailMat : wingMat);
    blade.scale.set(0.32, len * 2.2, 0.92);
    blade.position.set(0, len * 0.55, 0.08);
    blade.rotation.x = 0.55 + Math.abs(offset) * 0.08;
    blade.castShadow = true;
    fGroup.add(blade);
    fGroup.rotation.y = offset * 0.22;
    fGroup.rotation.z = -offset * 0.14;
    tailPivot.add(fGroup);
  }

  // Folded articulated wings
  const buildWing = (side: -1 | 1): THREE.Group => {
    const wp = new THREE.Group();
    wp.position.set(side * 0.36, 0.12, -0.04);

    const upper = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), wingMat);
    upper.scale.set(0.45, 0.78, 1.48);
    upper.position.set(side * 0.06, -0.05, 0.08);
    upper.rotation.y = -side * 0.1;
    upper.castShadow = true;
    wp.add(upper);

    for (let i = 0; i < 3; i++) {
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), i === 2 ? tailMat : wingMat);
      tip.scale.set(0.36, 0.55, 1.55);
      tip.position.set(side * 0.075, -0.08 - i * 0.03, 0.26 + i * 0.08);
      tip.castShadow = true;
      wp.add(tip);
    }
    return wp;
  };

  const wingLeftPivot = buildWing(-1);
  const wingRightPivot = buildWing(1);
  bodyPivot.add(wingLeftPivot);
  bodyPivot.add(wingRightPivot);

  // Articulated legs + three-toed feet
  const buildLeg = (side: -1 | 1): THREE.Group => {
    const lp = new THREE.Group();
    lp.position.set(side * 0.19, 0.44, 0.02);

    const thigh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), bodyMat);
    thigh.scale.set(0.8, 1.1, 0.95);
    thigh.position.set(0, -0.03, 0);
    lp.add(thigh);

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.032, 0.34, 8), legMat);
    shin.position.set(0, -0.22, 0);
    shin.castShadow = true;
    lp.add(shin);

    const toeAngles = [-0.42, 0, 0.42];
    for (const ang of toeAngles) {
      const toe = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.014, 0.19, 6), legMat);
      toe.rotation.x = Math.PI / 2;
      toe.rotation.z = ang;
      toe.position.set(Math.sin(ang) * 0.07, -0.4, -Math.cos(ang) * 0.08);
      lp.add(toe);
    }
    const backToe = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.012, 0.11, 6), legMat);
    backToe.rotation.x = Math.PI / 2;
    backToe.position.set(0, -0.4, 0.06);
    lp.add(backToe);

    return lp;
  };

  const legLeftPivot = buildLeg(-1);
  const legRightPivot = buildLeg(1);
  scaleGroup.add(legLeftPivot);
  scaleGroup.add(legRightPivot);

  // Subtle floating markers (golden diamond for allies, red chevron for bully, warning spike for telegraph/low loyalty)
  const allyMarker = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.12, 0),
    new THREE.MeshBasicMaterial({ color: 0xf6c945 }),
  );
  allyMarker.position.set(0, 1.92, 0);
  allyMarker.visible = false;
  root.add(allyMarker);

  const bullyMarker = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.28, 4),
    new THREE.MeshBasicMaterial({ color: 0xe63b3b }),
  );
  bullyMarker.rotation.x = Math.PI;
  bullyMarker.position.set(0, 2.3, 0);
  bullyMarker.visible = false;
  root.add(bullyMarker);

  const warnMarker = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.04, 0.48, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
  );
  warnMarker.position.set(0, 2.48, 0);
  warnMarker.visible = false;
  root.add(warnMarker);

  // Colored clan collar ribbon
  const clanRibbonMat = new THREE.MeshStandardMaterial({ color: 0x34d399, roughness: 0.6 });
  const clanRibbonMesh = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.038, 7, 16), clanRibbonMat);
  clanRibbonMesh.rotation.x = Math.PI / 2 - 0.12;
  clanRibbonMesh.position.set(0, 0.06, -0.04);
  clanRibbonMesh.visible = false;
  neckPivot.add(clanRibbonMesh);

  // Merchant courier saddlebag pack (visible on COURIER birds)
  const courierPack = new THREE.Group();
  courierPack.position.set(0, 0.28, 0.06);
  const bagMat = new THREE.MeshStandardMaterial({ color: 0xc8a16a, roughness: 0.88 });
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x5c361a, roughness: 0.82 });
  const goldClaspMat = new THREE.MeshStandardMaterial({ color: 0xf5c842, metalness: 0.85, roughness: 0.24 });
  for (const side of [-1, 1]) {
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 0.48), bagMat);
    bag.position.set(side * 0.44, -0.08, 0.0);
    bag.rotation.z = side * 0.2;
    bag.castShadow = true;
    courierPack.add(bag);

    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), goldClaspMat);
    clasp.position.set(side * 0.56, -0.02, 0.0);
    courierPack.add(clasp);
  }
  const topRoll = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.68, 10), bagMat);
  topRoll.rotation.z = Math.PI / 2;
  topRoll.position.set(0, 0.12, 0.08);
  topRoll.castShadow = true;
  courierPack.add(topRoll);
  const strap = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.032, 6, 20), strapMat);
  strap.rotation.y = Math.PI / 2;
  strap.position.set(0, -0.22, -0.04);
  courierPack.add(strap);
  courierPack.visible = false;
  bodyPivot.add(courierPack);

  // Physical 3D ARMOR Tier 1: Woven straw chest shield
  const armorTier1Group = new THREE.Group();
  const strawMat = new THREE.MeshStandardMaterial({ color: 0xdcb44e, roughness: 0.92 });
  const strawShield = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.24, 0.1, 12), strawMat);
  strawShield.rotation.x = Math.PI / 2 - 0.12;
  strawShield.position.set(0, 0.02, -0.66);
  strawShield.castShadow = true;
  armorTier1Group.add(strawShield);
  const t1Strap = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.028, 6, 20), strapMat);
  t1Strap.position.set(0, 0.02, -0.1);
  armorTier1Group.add(t1Strap);
  armorTier1Group.visible = false;
  bodyPivot.add(armorTier1Group);

  // Physical 3D ARMOR Tier 2: Stitched Alpine leather cuirass & shoulder pauldrons
  const armorTier2Group = new THREE.Group();
  const leatherMat = new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 0.68, metalness: 0.08 });
  const cuirass = new THREE.Mesh(new THREE.SphereGeometry(0.39, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.65), leatherMat);
  cuirass.rotation.x = -Math.PI / 2;
  cuirass.position.set(0, 0.04, -0.34);
  cuirass.scale.set(1.04, 0.95, 1.06);
  cuirass.castShadow = true;
  armorTier2Group.add(cuirass);
  for (const side of [-1, 1]) {
    const pauldron = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), leatherMat);
    pauldron.position.set(side * 0.36, 0.19, -0.12);
    pauldron.scale.set(0.75, 0.72, 1.25);
    pauldron.castShadow = true;
    armorTier2Group.add(pauldron);
  }
  armorTier2Group.visible = false;
  bodyPivot.add(armorTier2Group);

  // Physical 3D ARMOR Tier 3: Riveted Metal Thimble Helmet & Gleaming Tin/Steel Plates!
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xc8d2de, metalness: 0.86, roughness: 0.24 });
  const bronzeTrim = new THREE.MeshStandardMaterial({ color: 0xe6b547, metalness: 0.82, roughness: 0.26 });

  const armorTier3BodyGroup = new THREE.Group();
  const breastPlate = new THREE.Mesh(new THREE.SphereGeometry(0.41, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), steelMat);
  breastPlate.rotation.x = -Math.PI / 2;
  breastPlate.position.set(0, 0.05, -0.36);
  breastPlate.scale.set(1.06, 0.96, 1.08);
  breastPlate.castShadow = true;
  armorTier3BodyGroup.add(breastPlate);
  for (const side of [-1, 1]) {
    const flankPlate = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.28, 0.56), steelMat);
    flankPlate.position.set(side * 0.44, 0.12, -0.02);
    flankPlate.rotation.z = side * 0.22;
    flankPlate.castShadow = true;
    armorTier3BodyGroup.add(flankPlate);
    const goldEdge = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), bronzeTrim);
    goldEdge.position.set(side * 0.38, 0.21, -0.14);
    goldEdge.scale.set(0.68, 0.68, 1.15);
    armorTier3BodyGroup.add(goldEdge);
  }
  armorTier3BodyGroup.visible = false;
  bodyPivot.add(armorTier3BodyGroup);

  const helmetTier3 = new THREE.Group();
  helmetTier3.position.set(0, 0.09, 0.01);
  const thimbleCap = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.22, 0.22, 16), steelMat);
  thimbleCap.position.set(0, 0.09, 0);
  thimbleCap.castShadow = true;
  helmetTier3.add(thimbleCap);
  const helmetRim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.032, 8, 18), bronzeTrim);
  helmetRim.rotation.x = Math.PI / 2;
  helmetRim.position.set(0, -0.01, 0);
  helmetTier3.add(helmetRim);
  const domeTop = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), steelMat);
  domeTop.position.set(0, 0.19, 0);
  helmetTier3.add(domeTop);
  const plume = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.24, 7), new THREE.MeshStandardMaterial({ color: 0xde3636, roughness: 0.72 }));
  plume.position.set(0, 0.34, 0.08);
  plume.rotation.x = -0.35;
  helmetTier3.add(plume);
  helmetTier3.visible = false;
  headGroup.add(helmetTier3);

  // Physical 3D WEAPON/SPURS attached to both legs!
  const buildSpursForLeg = (legPivot: THREE.Group) => {
    const boneMat = new THREE.MeshStandardMaterial({ color: 0xf4ead2, roughness: 0.45 });
    const l1 = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.22, 6), boneMat);
    l1.rotation.x = Math.PI * 0.52;
    l1.position.set(0, -0.34, 0.11);
    l1.visible = false;
    legPivot.add(l1);

    const ironMat = new THREE.MeshStandardMaterial({ color: 0x56606e, metalness: 0.8, roughness: 0.32 });
    const l2 = new THREE.Group();
    const spur2 = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.3, 6), ironMat);
    spur2.rotation.x = Math.PI * 0.55;
    spur2.position.set(0, -0.33, 0.15);
    l2.add(spur2);
    const guard2 = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.05, 0.22, 8), ironMat);
    guard2.position.set(0, -0.25, 0);
    l2.add(guard2);
    l2.visible = false;
    legPivot.add(l2);

    const l3 = new THREE.Group();
    const spur3 = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.38, 6), steelMat);
    spur3.rotation.x = Math.PI * 0.56;
    spur3.position.set(0, -0.33, 0.19);
    l3.add(spur3);
    const greave3 = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.055, 0.26, 8), bronzeTrim);
    greave3.position.set(0, -0.24, 0);
    l3.add(greave3);
    l3.visible = false;
    legPivot.add(l3);

    return { t1: l1, t2: l2, t3: l3 };
  };
  const leftSpurs = buildSpursForLeg(legLeftPivot);
  const rightSpurs = buildSpursForLeg(legRightPivot);
  const weaponMeshes = {
    l1: leftSpurs.t1, r1: rightSpurs.t1,
    l2: leftSpurs.t2, r2: rightSpurs.t2,
    l3: leftSpurs.t3, r3: rightSpurs.t3,
  };

  // Refined thin ring shown ONLY in Strategist overhead view (zero neon rings in Action view!)
  const ringGeo = new THREE.RingGeometry(0.84, 0.94, 32);
  const ringMat = new THREE.MeshBasicMaterial({
    color: isPlayer ? 0xffd257 : 0x5cd87e,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const selectionRing = new THREE.Mesh(ringGeo, ringMat);
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = 0.07;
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
    wingMat,
    tailMat,
    hackleMat,
    combMat,
    allyMarker,
    bullyMarker,
    warnMarker,
    selectionRing,
    contactShadow,
    clanRibbonMat,
    clanRibbonMesh,
    courierPack,
    armorTier1Group,
    armorTier2Group,
    armorTier3BodyGroup,
    helmetTier3,
    weaponMeshes,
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
      visual.wingMat.color.setHex(0xebb549);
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
    visual.wingMat.color.setHex(pal.wing);
    visual.hackleMat.color.setHex(pal.hackle);
  } else {
    visual.scaleGroup.scale.set(1.28, 1.28, 1.28);
    visual.contactShadow.scale.setScalar(1.28);
    visual.combGroup.scale.set(1.38, 1.48, 1.32);
    visual.wattleGroup.scale.set(1.3, 1.4, 1.2);
    visual.tailPivot.scale.set(1.28, 1.52, 1.38);
    visual.hackleCollar.scale.set(1.22, 1.2, 1.22);
    visual.bodyMat.color.setHex(pal.body);
    visual.chestMat.color.setHex(pal.chest);
    visual.wingMat.color.setHex(pal.wing);
    visual.hackleMat.color.setHex(pal.hackle);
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

  // Hit flash emissive pulse
  if (entity.hitFlashTimer > 0) {
    const f = Math.min(1, entity.hitFlashTimer * 4);
    visual.bodyMat.emissive.setRGB(0.65 * f, 0.25 * f, 0.1 * f);
    visual.chestMat.emissive.setRGB(0.55 * f, 0.2 * f, 0.08 * f);
  } else {
    visual.bodyMat.emissive.copy(visual.baseEmissive);
    visual.chestMat.emissive.copy(visual.baseEmissive);
  }

  // Subtle role & status markers
  const isPlayer = entity.role === 'PLAYER';
  visual.allyMarker.visible = entity.role === 'ALLY';
  if (visual.allyMarker.visible) {
    visual.allyMarker.position.y = 1.95 + Math.sin(time * 3.5 + entity.followIndex) * 0.1;
    visual.allyMarker.rotation.y = time * 2.2;
    (visual.allyMarker.material as THREE.MeshBasicMaterial).color.setHex(
      entity.loyalty < 35 ? 0xff4d4f : 0xf6c945,
    );
  }

  visual.bullyMarker.visible =
    (entity.role === 'BULLY' && !entity.bullyDefeated) || entity.role === 'CLAN_UNIT';
  if (visual.bullyMarker.visible) {
    visual.bullyMarker.position.y = 2.35 + Math.sin(time * 4.2) * 0.12;
    visual.bullyMarker.rotation.y = time * 2.8;
    const clanColors: Record<ClanId, number> = {
      ALPINE_SUN: 0x34d399,
      MATTERHORN_CREST: 0xe5484d,
      BROOK_VALLEY: 0x3b9eff,
      PINE_RIDGE: 0xa855f7,
    };
    const mColor = entity.clanId ? clanColors[entity.clanId] : 0xe63b3b;
    (visual.bullyMarker.material as THREE.MeshBasicMaterial).color.setHex(mColor);
  }

  // Telegraph attack windup `!` warning spike (0.7s before pecking!)
  visual.warnMarker.visible = entity.telegraphTimer > 0;
  if (visual.warnMarker.visible) {
    visual.warnMarker.position.y = 2.55 + Math.sin(time * 18) * 0.08;
    const pulse = 1.0 + Math.sin(time * 22) * 0.2;
    visual.warnMarker.scale.set(pulse, pulse, pulse);
  }

  // Sync physical 3D Clan Ribbon, Courier Pack, Armor (Tiers 1-3) & Spurs (Tiers 1-3)!
  visual.clanRibbonMesh.visible = entity.clanId !== null && entity.role !== 'WILD';
  if (entity.clanId) {
    const ribbonColors: Record<ClanId, number> = {
      ALPINE_SUN: 0x34d399,
      MATTERHORN_CREST: 0xe5484d,
      BROOK_VALLEY: 0x3b9eff,
      PINE_RIDGE: 0xa855f7,
    };
    visual.clanRibbonMat.color.setHex(ribbonColors[entity.clanId]);
  }
  visual.courierPack.visible = entity.role === 'COURIER';

  visual.armorTier1Group.visible = entity.armorTier === 1;
  visual.armorTier2Group.visible = entity.armorTier === 2;
  visual.armorTier3BodyGroup.visible = entity.armorTier === 3;
  visual.helmetTier3.visible = entity.armorTier === 3;

  visual.weaponMeshes.l1.visible = entity.weaponTier === 1;
  visual.weaponMeshes.r1.visible = entity.weaponTier === 1;
  visual.weaponMeshes.l2.visible = entity.weaponTier === 2;
  visual.weaponMeshes.r2.visible = entity.weaponTier === 2;
  visual.weaponMeshes.l3.visible = entity.weaponTier === 3;
  visual.weaponMeshes.r3.visible = entity.weaponTier === 3;

  // Refined thin ring ONLY visible in Strategist view (clean organic look in Action view!)
  const ringMat = visual.selectionRing.material as THREE.MeshBasicMaterial;
  if (isStrategist) {
    if (isPlayer) {
      ringMat.color.setHex(0xffd257);
      ringMat.opacity = 0.72;
      const sc = 2.1 + Math.sin(time * 3.5) * 0.08;
      visual.selectionRing.scale.set(sc, sc, 1);
    } else if (entity.role === 'ALLY') {
      ringMat.color.setHex(0x69e083);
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
  let legL = 0;
  let legR = 0;
  let bodyBobY = 0;
  let bodyPitch = 0;
  let bodyRoll = 0;
  let neckPitch = 0;
  let neckZ = -0.34;
  let headPitch = 0;
  let headYaw = 0;
  let wingFlap = 0;
  let wingSpread = 0;
  let hackleScale = 1.0;
  let beakOpen = 0;
  let tailPitch = 0;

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
      const cycle = Math.sin(t * 14);
      const dip = Math.max(0, cycle);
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
      // Respectful crouched submission bow ([C]) to disarm dominant bullies!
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

  visual.hackleCollar.scale.set(
    visual.hackleCollar.scale.x + (hackleScale - visual.hackleCollar.scale.x) * 0.18,
    visual.hackleCollar.scale.y + (hackleScale - visual.hackleCollar.scale.y) * 0.18,
    visual.hackleCollar.scale.z + (hackleScale - visual.hackleCollar.scale.z) * 0.18,
  );

  visual.tailPivot.rotation.x = tailPitch;
  visual.legLeftPivot.rotation.x = legL;
  visual.legRightPivot.rotation.x = legR;

  visual.wingLeftPivot.rotation.z = -(wingSpread + wingFlap);
  visual.wingRightPivot.rotation.z = wingSpread + wingFlap;
}

/** Dispose per-instance geometries & non-shared materials cleanly to prevent WebGL leaks on match restart/despawn. */
export function disposeChickenVisual(visual: ChickenVisual): void {
  visual.root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        // Keep shared procedural feather & contact-shadow textures alive across birds
        m.dispose();
      }
    }
  });
}
