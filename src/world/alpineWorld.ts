// Technical Art Overhaul: Rich atmospheric Swiss Alps 3D world (50-60 FPS).
// - Official Three.js physical Sky + PMREMGenerator cached IBL environment maps
// - Luminous moonlit night dome with moon halo, stars, drifting golden fireflies & warm lanterns
// - High-altitude wispy procedural fBm cloud canopy (no spherical blobs!)
// - Continuous 360° ridged-fBm mountain horizon ring + Matterhorn shaded by slope (>38° granite) & height
// - 12,500+ instanced 3D grass tufts & wildflowers with rolling wind vertex shader (onBeforeCompile)
// - Multi-tiered asymmetric spruce trees (Bark & Needles PBR) synced 1:1 with TREE_PLACEMENTS
// - Smooth organic mossy granite boulders synced 1:1 with BOULDER_PLACEMENTS
// - Sparkling alpine stream with Fresnel reflection, bank/boulder foam & pebbly shallow depth
// - Detailed Swiss barn & chalets with stone foundation, timber logs, shingled roofs & glowing windows

import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  BuildingType,
  CampEntity,
  ClanId,
  QuestBeacon,
  ResourceNode,
  ResourceType,
  WorldState,
} from '../core/state';
import {
  BARN_POS,
  BARN_SHELTER_RADIUS,
  BOULDER_PLACEMENTS,
  BRIDGE_Z,
  CHALET_POSITIONS,
  CLAN_PADS,
  FENCE_SEGMENTS,
  NEST_SPAWN_POS,
  TREE_PLACEMENTS,
  WHEAT_FIELD_BOUNDS,
  WORLD_SIZE,
  fbm2D,
  getBiomeInfo,
  getBridgeCenter,
  getBridgeDeckHeight,
  getStreamCenterX,
  getStreamHalfWidth,
  getTerrainHeight,
  getWaterLevel,
  ridgeNoise2D,
} from './terrain';
import {
  createBarkPBR,
  createGranitePBR,
  createMeadowPBR,
  createNeedlesPBR,
  createRoofShinglesPBR,
  createStoneWallPBR,
  createTimberPBR,
} from '../render/textures';
import { setChickenRimLighting } from '../entities/chickenMesh';

interface ParticleItem {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  life: number;
  maxLife: number;
  gravity: number;
  isFeather: boolean;
}

interface PickupOrb {
  mesh: THREE.Mesh;
  sx: number;
  sy: number;
  sz: number;
  age: number;
  duration: number;
  active: boolean;
}

interface LanternSpot {
  x: number;
  y: number;
  z: number;
  parent: THREE.Object3D;
}

const CLAN_ID_ORDER: ClanId[] = ['ALPINE_SUN', 'MATTERHORN_CREST', 'BROOK_VALLEY', 'PINE_RIDGE'];

// Pre-allocated scratch math objects (zero per-frame GC allocations!)
const _sunDir = new THREE.Vector3();
const _moonDir = new THREE.Vector3(-0.34, 0.56, -0.76).normalize();
const _activeLightDir = new THREE.Vector3();
const _tmpColorA = new THREE.Color();
const _tmpColorB = new THREE.Color();
const _tmpColorC = new THREE.Color();
const _sunDay = new THREE.Color(0xfff4d8);
const _sunWarm = new THREE.Color(0xff9c54);
const _moonCol = new THREE.Color(0x8fb2e8);
const _cloudDay = new THREE.Color(0xffffff);
const _cloudSunset = new THREE.Color(0xffbfa0);
const _cloudNight = new THREE.Color(0x526b99);
const _cloudShDay = new THREE.Color(0xc2d5eb);
const _cloudShSunset = new THREE.Color(0x9a6d85);
const _cloudShNight = new THREE.Color(0x27395c);
const _hemiSkyDay = new THREE.Color(0xc2e2ff);
const _hemiSkySunset = new THREE.Color(0xe69e80);
const _hemiSkyNight = new THREE.Color(0x263b66);
const _hemiGndDay = new THREE.Color(0x5c773e);
const _hemiGndNight = new THREE.Color(0x182433);
const _fogDay = new THREE.Color(0xbfd9f2);
const _fogSunset = new THREE.Color(0xeea173);
const _fogNight = new THREE.Color(0x21365c);
const _rimDay = new THREE.Color(0xffe7b8);
const _rimSunset = new THREE.Color(0xffb470);
const _lanternWorldPos = new THREE.Vector3();

function mergeNormalized(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = parts.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    raw.dispose();
    return g;
  });
  const merged = mergeGeometries(norm, false);
  norm.forEach((g) => g.dispose());
  return merged;
}

interface EggShard {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
}

interface ResourceVisual {
  group: THREE.Group;
  type: ResourceType;
  phase: number;
}

type EnvBucket = 'DAY' | 'SUNSET' | 'NIGHT';

export class AlpineWorld {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;

  private readonly scene: THREE.Scene;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envMaps: Partial<Record<EnvBucket, THREE.Texture>> = {};
  private readonly envTargets: THREE.WebGLRenderTarget[] = [];
  private currentEnvBucket: EnvBucket | null = null;

  private readonly sky: Sky;
  private readonly nightSkyMat: THREE.ShaderMaterial;
  private readonly cloudLayerMat: THREE.ShaderMaterial;
  private readonly waterMat: THREE.ShaderMaterial;
  private readonly firefliesMat: THREE.ShaderMaterial;
  private readonly windTimeUniform = { value: 0 };
  private readonly grassFocusUniform = { value: new THREE.Vector2(0, 0) };
  private readonly grassCullDistUniform = { value: 66 };
  private grassMesh: THREE.InstancedMesh | null = null;
  private grassMaxCount = 0;
  private flowerMesh: THREE.InstancedMesh | null = null;
  private flowerMaxCount = 0;
  private currentShadowDist = 34;

  private readonly windowMats: THREE.MeshStandardMaterial[] = [];
  private readonly lanternSpots: LanternSpot[] = [];
  private readonly lanternPool: THREE.PointLight[] = [];
  private readonly lanternBulbs: THREE.MeshBasicMaterial[] = [];

  private readonly clanRings: THREE.Mesh[] = [];
  private readonly shelterRing: THREE.Mesh;
  private readonly campPreviewRing: THREE.Mesh;

  private readonly beaconGroup = new THREE.Group();
  private readonly beaconBeam: THREE.Mesh;
  private readonly beaconDiamond: THREE.Mesh;
  private readonly beaconSecGroup = new THREE.Group();
  private readonly beaconSecBeam: THREE.Mesh;

  // Dynamic Alpine Event visuals (Hawk shadow & Event zone marker ring/beam)
  private readonly hawkShadowMesh: THREE.Mesh;
  private readonly eventZoneRing: THREE.Mesh;
  private readonly eventZoneBeam: THREE.Mesh;

  private readonly resourceVisuals = new Map<string, ResourceVisual>();
  private readonly resourceGeoCache = new Map<ResourceType, { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }>();
  private readonly campVisuals = new Map<string, THREE.Group>();
  private readonly campBanners: THREE.Mesh[] = [];
  private readonly builtStructureKeys = new Set<string>();
  private readonly structureGroup = new THREE.Group();
  private lastStructureSig = '';

  // Hatching egg scene
  private readonly hatchGroup = new THREE.Group();
  private readonly eggInnerMat: THREE.MeshBasicMaterial;
  private readonly eggOuterMat: THREE.MeshStandardMaterial;
  private readonly eggCrackCanvas: HTMLCanvasElement;
  private readonly eggCrackCtx: CanvasRenderingContext2D;
  private readonly eggCrackTex: THREE.CanvasTexture;
  private readonly eggLight: THREE.PointLight;
  private readonly eggShards: EggShard[] = [];
  private eggExploded = false;
  private eggExplodeTimer = 0;
  private lastHatchProgress = -1;

  // Lightweight pooled particles, feathers & flying pickup orbs
  private readonly particles: ParticleItem[] = [];
  private readonly feathers: ParticleItem[] = [];
  private readonly pickupOrbs: PickupOrb[] = [];
  private readonly particleGroup = new THREE.Group();
  private readonly dummy = new THREE.Object3D();

  // Shared PBR textures
  private readonly granitePBR = createGranitePBR(3, 3);
  private readonly timberPBR = createTimberPBR(2, 2);
  private readonly roofPBR = createRoofShinglesPBR(4, 2);
  private readonly stoneWallPBR = createStoneWallPBR(3, 1);

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    scene.add(this.group);
    scene.add(this.particleGroup);

    // Light blue aerial perspective so distant snow-capped Alps pop with crisp atmospheric depth
    this.fog = new THREE.FogExp2(0xbfd9f2, 0.0014);
    scene.fog = this.fog;

    // 1. Official physical Sky (Rayleigh/Mie scattering) tuned for crisp Swiss Alpine cobalt blue
    this.sky = new Sky();
    this.sky.scale.setScalar(950);
    const skyU = this.sky.material.uniforms;
    skyU['turbidity'].value = 2.4;
    skyU['rayleigh'].value = 2.15;
    skyU['mieCoefficient'].value = 0.0022;
    skyU['mieDirectionalG'].value = 0.84;
    this.group.add(this.sky);

    // 2. Luminous sapphire-blue Moonlit Night Dome + Moon Halo + Stars
    this.nightSkyMat = this.buildNightSkyDome();
    const nightDome = new THREE.Mesh(new THREE.SphereGeometry(520, 32, 20), this.nightSkyMat);
    this.group.add(nightDome);

    // 3. Soft wispy high-altitude procedural fBm cloud canopy (replaces grey ball clusters!)
    this.cloudLayerMat = this.buildCloudCanopy();
    const cloudPlane = new THREE.Mesh(new THREE.SphereGeometry(360, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.46), this.cloudLayerMat);
    cloudPlane.scale.set(1.25, 0.44, 1.25);
    cloudPlane.position.y = 22;
    this.group.add(cloudPlane);

    // 4. Lighting rig (Hemisphere bounce + high-res Directional sun/moon shadows)
    this.hemiLight = new THREE.HemisphereLight(0xbde0ff, 0x5c773e, 0.95);
    this.group.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff3d6, 2.45);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1536, 1536);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 230;
    const d = this.currentShadowDist;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.04;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    // Fixed pool of 4 dynamic PointLights placed on the 4 nearest lanterns during dusk/night!
    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xffaa44, 0, 24, 1.4);
      pl.visible = false;
      this.group.add(pl);
      this.lanternPool.push(pl);
    }

    // 5. Textured terrain heightmap
    this.group.add(this.buildTerrainMesh());

    // 6. Continuous ridged-fBm Swiss Alps horizon ring + sculpted Matterhorn
    this.group.add(this.buildAlpineMountainRange());

    // 7. Sparkling mountain stream shader
    const { mesh: streamMesh, mat: waterMat } = this.buildStreamMesh();
    this.waterMat = waterMat;
    this.group.add(streamMesh);

    // 8. Swiss Barn, Chalets, Bridge, Single-Source Fences, Hatch Nest & Clan Landmarks
    this.shelterRing = this.buildMainBarn();
    this.group.add(this.shelterRing);
    this.buildChalets();
    this.buildWoodenBridge();
    this.buildFences();
    this.buildHatchNest();
    this.buildClanZoneLandmarks();
    this.group.add(this.structureGroup);

    // 9. Instanced lush flora & smooth mossy boulders (1:1 synced with terrain colliders!)
    this.buildInstancedSpruceForest();
    this.buildInstancedBoulders();
    this.buildInstancedGrassTufts();
    this.buildInstancedWheat();
    this.buildInstancedWildflowers();

    // 10. Golden meadow fireflies for moonlit nights
    this.firefliesMat = this.buildFireflies();

    // Camp placement preview ring (visible only during Quest 4)
    this.campPreviewRing = new THREE.Mesh(
      new THREE.RingGeometry(15.65, 16.0, 56),
      new THREE.MeshBasicMaterial({
        color: 0x57e088,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.campPreviewRing.rotation.x = -Math.PI / 2;
    this.group.add(this.campPreviewRing);

    // 3D Quest Beacons
    const beaconBuilt = this.buildQuestBeacons();
    this.beaconBeam = beaconBuilt.beam;
    this.beaconDiamond = beaconBuilt.diamond;
    this.beaconSecBeam = beaconBuilt.secBeam;

    // Alpine Event visuals: sweeping Hawk Shadow + Event zone marker ring/beam
    const hawkGeo = new THREE.CircleGeometry(16, 28);
    hawkGeo.rotateX(-Math.PI / 2);
    this.hawkShadowMesh = new THREE.Mesh(
      hawkGeo,
      new THREE.MeshBasicMaterial({
        color: 0x0b1018,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    this.hawkShadowMesh.visible = false;
    this.group.add(this.hawkShadowMesh);

    const evRingGeo = new THREE.RingGeometry(8.6, 9.2, 48);
    evRingGeo.rotateX(-Math.PI / 2);
    this.eventZoneRing = new THREE.Mesh(
      evRingGeo,
      new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.eventZoneRing.visible = false;
    this.group.add(this.eventZoneRing);

    this.eventZoneBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.9, 26, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.eventZoneBeam.visible = false;
    this.group.add(this.eventZoneBeam);

    // Interactive Hatching Eggshell Scene
    const eggAssets = this.buildHatchEgg();
    this.eggInnerMat = eggAssets.innerMat;
    this.eggOuterMat = eggAssets.outerMat;
    this.eggCrackCanvas = eggAssets.canvas;
    this.eggCrackCtx = eggAssets.ctx;
    this.eggCrackTex = eggAssets.tex;
    this.eggLight = eggAssets.light;
    this.group.add(this.hatchGroup);

    // Pre-allocate lightweight particle, feather & pickup-orb pools (zero GC during gameplay!)
    const pGeo = new THREE.SphereGeometry(0.1, 6, 5);
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(
        pGeo,
        new THREE.MeshBasicMaterial({ color: 0xffdf6b, transparent: true, opacity: 1 }),
      );
      m.visible = false;
      this.particleGroup.add(m);
      this.particles.push({ mesh: m, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, life: 0, maxLife: 1, gravity: 9, isFeather: false });
    }

    const fGeo = new THREE.PlaneGeometry(0.24, 0.11);
    for (let i = 0; i < 36; i++) {
      const m = new THREE.Mesh(
        fGeo,
        new THREE.MeshBasicMaterial({ color: 0xfff0cc, transparent: true, opacity: 1, side: THREE.DoubleSide }),
      );
      m.visible = false;
      this.particleGroup.add(m);
      this.feathers.push({ mesh: m, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, life: 0, maxLife: 1, gravity: 2.2, isFeather: true });
    }

    const orbGeo = new THREE.OctahedronGeometry(0.2, 0);
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(
        orbGeo,
        new THREE.MeshBasicMaterial({ color: 0xffd747, transparent: true, opacity: 1 }),
      );
      m.visible = false;
      this.particleGroup.add(m);
      this.pickupOrbs.push({ mesh: m, sx: 0, sy: 0, sz: 0, age: 0, duration: 0.36, active: false });
    }

    // Generate cached IBL map for initial DAY lighting immediately
    this.updateEnvironmentMap('DAY');
  }

  public applyQualityPreset(preset: 'PERFORMANCE' | 'BALANCED' | 'HIGH', renderer: THREE.WebGLRenderer): void {
    const dpr = window.devicePixelRatio || 1;
    if (preset === 'PERFORMANCE') {
      renderer.setPixelRatio(Math.min(dpr, 1.0));
      this.grassCullDistUniform.value = 46;
      if (this.grassMesh) this.grassMesh.count = Math.floor(this.grassMaxCount * 0.42);
      if (this.flowerMesh) this.flowerMesh.count = Math.floor(this.flowerMaxCount * 0.5);
      if (this.sunLight.shadow.mapSize.x !== 1024) {
        this.sunLight.shadow.mapSize.set(1024, 1024);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    } else if (preset === 'HIGH') {
      renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.grassCullDistUniform.value = 92;
      if (this.grassMesh) this.grassMesh.count = this.grassMaxCount;
      if (this.flowerMesh) this.flowerMesh.count = this.flowerMaxCount;
      if (this.sunLight.shadow.mapSize.x !== 2048) {
        this.sunLight.shadow.mapSize.set(2048, 2048);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    } else {
      renderer.setPixelRatio(Math.min(dpr, 1.35));
      this.grassCullDistUniform.value = 66;
      if (this.grassMesh) this.grassMesh.count = Math.floor(this.grassMaxCount * 0.72);
      if (this.flowerMesh) this.flowerMesh.count = Math.floor(this.flowerMaxCount * 0.8);
      if (this.sunLight.shadow.mapSize.x !== 1536) {
        this.sunLight.shadow.mapSize.set(1536, 1536);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /** Lazily bake & cache PMREM sky IBL textures per mood (DAY / SUNSET / NIGHT) for zero stutter. */
  private updateEnvironmentMap(bucket: EnvBucket): void {
    if (this.currentEnvBucket === bucket) return;
    this.currentEnvBucket = bucket;

    if (!this.envMaps[bucket]) {
      const envScene = new THREE.Scene();
      const envSky = new Sky();
      envSky.scale.setScalar(200);
      const u = envSky.material.uniforms;

      if (bucket === 'DAY') {
        u['turbidity'].value = 3.8;
        u['rayleigh'].value = 1.6;
        u['mieCoefficient'].value = 0.004;
        u['sunPosition'].value.set(0.42, 0.62, -0.45).normalize();
        envScene.add(envSky);
      } else if (bucket === 'SUNSET') {
        u['turbidity'].value = 8.5;
        u['rayleigh'].value = 3.2;
        u['mieCoefficient'].value = 0.015;
        u['sunPosition'].value.set(-0.78, 0.14, -0.45).normalize();
        envScene.add(envSky);
      } else {
        // Luminous silvery-blue night IBL sphere so rocks, water & plumage catch crisp moon reflections
        const nightEnv = new THREE.Mesh(
          new THREE.SphereGeometry(120, 16, 12),
          new THREE.ShaderMaterial({
            side: THREE.BackSide,
            fragmentShader: `
              varying vec3 vDir;
              void main() {
                float h = clamp(normalize(vDir).y * 0.5 + 0.5, 0.0, 1.0);
                vec3 col = mix(vec3(0.10, 0.15, 0.25), vec3(0.24, 0.36, 0.60), h);
                gl_FragColor = vec4(col, 1.0);
              }
            `,
            vertexShader: `
              varying vec3 vDir;
              void main() {
                vDir = position;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              }
            `,
          }),
        );
        envScene.add(nightEnv);
      }

      const rt = this.pmrem.fromScene(envScene, 0.02);
      this.envTargets.push(rt);
      this.envMaps[bucket] = rt.texture;
    }

    this.scene.environment = this.envMaps[bucket] ?? null;
    this.scene.environmentIntensity = bucket === 'NIGHT' ? 0.68 : bucket === 'SUNSET' ? 0.72 : 0.62;
  }

  private buildNightSkyDome(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uAlpha: { value: 0.0 },
        uTime: { value: 0 },
        uMoonDir: { value: new THREE.Vector3(0.32, 0.42, -0.84).normalize() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uAlpha;
        uniform float uTime;
        uniform vec3 uMoonDir;
        varying vec3 vDir;

        float hash(vec3 p) {
          p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, 0.0, 1.0);
          // Comfortable luminous sapphire-indigo alpine night (never pitch black!)
          vec3 horizonCol = vec3(0.16, 0.26, 0.46);
          vec3 zenithCol = vec3(0.06, 0.12, 0.26);
          vec3 col = mix(horizonCol, zenithCol, pow(h, 0.62));

          // Glowing silvery full Moon + atmospheric lunar halo
          float mDot = max(dot(dir, normalize(uMoonDir)), 0.0);
          col += vec3(0.45, 0.62, 0.90) * pow(mDot, 12.0) * 0.45;
          col += vec3(0.76, 0.86, 1.0) * pow(mDot, 85.0) * 0.52;
          float moonDisc = smoothstep(0.9968, 0.9984, mDot);
          col = mix(col, vec3(0.94, 0.97, 1.0), moonDisc);

          // Crisp pinpoint circular twinkling stars above the peaks
          if (dir.y > 0.08) {
            vec3 p = dir * 135.0;
            vec3 cell = floor(p);
            vec3 f = fract(p) - 0.5;
            float n = hash(cell);
            if (n > 0.968) {
              vec3 jitter = vec3(hash(cell + 1.1), hash(cell + 2.3), hash(cell + 3.7)) * 0.45 - 0.225;
              float d = length(f - jitter);
              float star = smoothstep(0.16, 0.02, d);
              float tw = 0.6 + 0.4 * sin(uTime * 2.8 + n * 140.0);
              col += vec3(0.9, 0.95, 1.0) * star * tw * smoothstep(0.08, 0.26, dir.y) * (1.0 - moonDisc);
            }
          }

          gl_FragColor = vec4(col, uAlpha);
        }
      `,
    });
  }

  private buildCloudCanopy(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uCloudColor: { value: new THREE.Color(0xffffff) },
        uShadowColor: { value: new THREE.Color(0xbcd1e8) },
        uOpacity: { value: 0.72 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vLocal;
        void main() {
          vUv = uv;
          vLocal = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCloudColor;
        uniform vec3 uShadowColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vLocal;

        float hash2(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
            mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec2 p = vLocal.xz / (vLocal.y + 0.34) * 1.45;
          vec2 drift = vec2(uTime * 0.011, uTime * 0.004);
          float n1 = fbm(p + drift);
          float n2 = fbm(p * 2.1 - drift * 0.6 + n1 * 0.45);
          float density = smoothstep(0.46, 0.78, n1 * 0.68 + n2 * 0.38);

          // Fade gracefully toward horizon so clouds never clip hard behind peaks
          float elevFade = smoothstep(0.14, 0.38, vLocal.y);
          vec3 col = mix(uShadowColor, uCloudColor, smoothstep(0.35, 0.85, n2));
          float alpha = density * elevFade * uOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }

  private buildTerrainMesh(): THREE.Mesh {
    const segs = 160;
    const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    const lushGrass = new THREE.Color(0x4b8736);
    const sunlitMeadow = new THREE.Color(0x6da642);
    const darkMoss = new THREE.Color(0x3a642c);
    const dirtPath = new THREE.Color(0xaa895b);
    const wheatSoil = new THREE.Color(0x88643a);
    const riverBed = new THREE.Color(0x6b675a);
    const bankPebble = new THREE.Color(0x908b78);
    const granite = new THREE.Color(0x6f7580);
    const darkCliff = new THREE.Color(0x424954);
    const alpineSnow = new THREE.Color(0xedf4fc);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = getTerrainHeight(x, z);
      pos.setY(i, h);

      const bio = getBiomeInfo(x, z);
      const patch = fbm2D(x * 0.045 + 1.5, z * 0.045 - 2.3, 3);
      c.copy(lushGrass).lerp(sunlitMeadow, patch).lerp(darkMoss, Math.max(0, 0.35 - patch) * 1.4);

      if (bio.isWheatField) c.lerp(wheatSoil, 0.72);
      else if (bio.isPath) c.lerp(dirtPath, 0.8);

      if (bio.distToStream < getStreamHalfWidth(z) + 2.8) {
        const bankBlend = 1 - Math.min(1, Math.max(0, (bio.distToStream - getStreamHalfWidth(z)) / 2.8));
        c.lerp(h < bio.waterLevel ? riverBed : bankPebble, bankBlend * 0.85);
      }

      if (bio.rockFactor > 0.01) {
        const rc = darkCliff.clone().lerp(granite, patch);
        c.lerp(rc, bio.rockFactor * 0.9);
      }

      if (bio.snowFactor > 0.01) {
        c.lerp(alpineSnow, bio.snowFactor);
      }

      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const meadowPBR = createMeadowPBR(26);
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: meadowPBR.map,
      bumpMap: meadowPBR.bumpMap,
      bumpScale: 0.14,
      roughnessMap: meadowPBR.roughnessMap,
      roughness: 0.92,
      metalness: 0.02,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Color alpine rock vertex strictly by elevation & surface slope (> 38° = dark textured granite). */
  private colorAlpineVertex(
    y: number,
    ny: number,
    x: number,
    z: number,
    out: THREE.Color,
  ): void {
    const slopeDeg = (Math.acos(THREE.MathUtils.clamp(ny, -1, 1)) * 180) / Math.PI;
    const n = fbm2D(x * 0.032 + 2.1, z * 0.032 + y * 0.02, 3);

    const pineBase = new THREE.Color(0x2f5332);
    const rockDark = new THREE.Color(0x363e4a);
    const rockLight = new THREE.Color(0x5c6472);
    const snowBright = new THREE.Color(0xf4f8ff);
    const snowShadow = new THREE.Color(0xbcd4ef);

    const rockCol = rockDark.clone().lerp(rockLight, n);
    const snowCol = snowShadow.clone().lerp(snowBright, THREE.MathUtils.clamp(ny * 0.85 + 0.18, 0, 1));

    // Base transition from green alpine pastures/forest into rock & scree
    if (y < 22) {
      const forestMix = THREE.MathUtils.smoothstep(y + (n - 0.5) * 6, 8, 22);
      out.copy(pineBase).lerp(rockCol, forestMix);
    } else {
      out.copy(rockCol);
    }

    // Crisp slope-based snow rule: cliffs steeper than ~38° shed snow, shelves & peaks hold snow!
    const heightSnow = THREE.MathUtils.smoothstep(y + (n - 0.5) * 14, 24, 52);
    const slopeSnow = 1 - THREE.MathUtils.smoothstep(slopeDeg, 33, 44);
    const snowFactor = heightSnow * slopeSnow;
    out.lerp(snowCol, snowFactor);
  }

  private buildAlpineMountainRange(): THREE.Group {
    const g = new THREE.Group();
    const mountainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.granitePBR.map,
      bumpMap: this.granitePBR.bumpMap,
      bumpScale: 0.45,
      roughnessMap: this.granitePBR.roughnessMap,
      roughness: 0.9,
      metalness: 0.04,
      flatShading: false,
    });

    // 1. Continuous 360° high-resolution ridged-fBm Swiss Alps horizon ring
    const segA = 160;
    const segR = 26;
    const verts: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let ir = 0; ir <= segR; ir++) {
      const tR = ir / segR; // 0 = inner foot (r=122), 1 = far outer crest (r=305)
      const r = 122 + tR * 183;
      for (let ia = 0; ia <= segA; ia++) {
        const tA = ia / segA;
        const ang = tA * Math.PI * 2;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;

        // Multi-octave ridged fBm for authentic jagged alpine arêtes & glacial cirques
        const r1 = ridgeNoise2D(x * 0.014 + 3.2, z * 0.014 - 1.7, 5);
        const r2 = ridgeNoise2D(x * 0.036 - 4.1, z * 0.036 + 2.9, 4);
        const macro = 0.55 + 0.45 * Math.sin(ang * 5.0 + 0.6) * Math.cos(ang * 3.0 - 0.3);

        // Deep dramatic valley saddle directly around Matterhorn (-Z) so hero horn stands proud from base to apex!
        const northDist = Math.abs(Math.atan2(x + 12, -z));
        const saddle = z < 0 ? THREE.MathUtils.smoothstep(northDist, 0.16, 0.48) : 1.0;

        const envelope = Math.sin(Math.pow(tR, 0.8) * Math.PI);
        const y = 4 + envelope * (22 + r1 * 68 + r2 * 22) * (0.62 + 0.38 * macro) * (0.26 + 0.74 * saddle);

        verts.push(x, y, z);
        uvs.push(tA * 18, tR * 5);
      }
    }

    for (let ir = 0; ir < segR; ir++) {
      for (let ia = 0; ia < segA; ia++) {
        const a = ir * (segA + 1) + ia;
        const b = a + 1;
        const c = (ir + 1) * (segA + 1) + ia;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const ringGeo = new THREE.BufferGeometry();
    ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    ringGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    ringGeo.setIndex(indices);
    ringGeo.computeVertexNormals();

    const rPos = ringGeo.attributes.position;
    const rNorm = ringGeo.attributes.normal;
    const rColors = new Float32Array(rPos.count * 3);
    const col = new THREE.Color();
    for (let i = 0; i < rPos.count; i++) {
      this.colorAlpineVertex(rPos.getY(i), rNorm.getY(i), rPos.getX(i), rPos.getZ(i), col);
      rColors[i * 3] = col.r;
      rColors[i * 3 + 1] = col.g;
      rColors[i * 3 + 2] = col.b;
    }
    ringGeo.setAttribute('color', new THREE.BufferAttribute(rColors, 3));

    const ringMesh = new THREE.Mesh(ringGeo, mountainMat);
    g.add(ringMesh);

    // 2. Hero Sculpted Matterhorn (6-octave ridged fBm + 4 glacial arêtes, slope-shaded granite/snow!)
    const hornGeo = new THREE.ConeGeometry(72, 134, 64, 44, false);
    const hPos = hornGeo.attributes.position;
    for (let i = 0; i < hPos.count; i++) {
      let x = hPos.getX(i);
      const y = hPos.getY(i); // -67..+67
      let z = hPos.getZ(i);
      const t = (y + 67) / 134;

      const ang = Math.atan2(z, x);
      const aretes = Math.pow(Math.abs(Math.cos(ang * 2.0 + 0.38)), 0.65);
      const ridge = ridgeNoise2D(x * 0.032 + 1.4, y * 0.028 + z * 0.02, 5);
      const detail = (fbm2D(x * 0.075, y * 0.075 + z * 0.04, 3) - 0.5) * 9 * (1 - t * 0.55);

      const scale = 0.62 + 0.44 * aretes + (ridge - 0.4) * 0.34 * (1 - t * 0.45);
      // Iconic curved Matterhorn horn leaning gracefully East
      x = x * scale + (t > 0.32 ? Math.pow(t - 0.32, 1.65) * 24 : 0) + detail * 0.4;
      z = z * scale - (t > 0.38 ? Math.pow(t - 0.38, 1.75) * 10 : 0) + detail * 0.32;
      hPos.setXYZ(i, x, y, z);
    }
    hornGeo.computeVertexNormals();
    const hNorm = hornGeo.attributes.normal;
    const hColors = new Float32Array(hPos.count * 3);
    for (let i = 0; i < hPos.count; i++) {
      const worldY = hPos.getY(i) + 54;
      const nx = hNorm.getX(i);
      const ny = hNorm.getY(i);
      this.colorAlpineVertex(worldY, ny, hPos.getX(i) - 10, hPos.getZ(i) - 235, col);
      // Iconic Matterhorn sunlit East glacier face snow vs stark granite West face!
      const eastSnow = THREE.MathUtils.smoothstep(nx, 0.05, 0.62) * THREE.MathUtils.smoothstep(worldY, 34, 72);
      col.lerp(new THREE.Color(0xf4f8ff), eastSnow * 0.78);
      hColors[i * 3] = col.r;
      hColors[i * 3 + 1] = col.g;
      hColors[i * 3 + 2] = col.b;
    }
    hornGeo.setAttribute('color', new THREE.BufferAttribute(hColors, 3));

    const horn = new THREE.Mesh(hornGeo, mountainMat);
    horn.position.set(-10, 50, -235);
    horn.rotation.y = 0.24;
    g.add(horn);

    return g;
  }

  private buildStreamMesh(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
    const zSteps = 128;
    const xSteps = 8;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let zi = 0; zi <= zSteps; zi++) {
      const tZ = zi / zSteps;
      const z = -124 + tZ * 248;
      const cx = getStreamCenterX(z);
      const hw = getStreamHalfWidth(z) + 1.3;
      const wy = getWaterLevel(z);

      for (let xi = 0; xi <= xSteps; xi++) {
        const u = xi / xSteps;
        const x = cx + (u * 2 - 1) * hw;
        positions.push(x, wy, z);
        uvs.push(u, tZ * 18);
      }
    }

    for (let zi = 0; zi < zSteps; zi++) {
      for (let xi = 0; xi < xSteps; xi++) {
        const a = zi * (xSteps + 1) + xi;
        const b = a + 1;
        const c = (zi + 1) * (xSteps + 1) + xi;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uDeepColor: { value: new THREE.Color(0x166d94) },
        uShallowColor: { value: new THREE.Color(0x46b8cf) },
        uSkyReflect: { value: new THREE.Color(0x9bd2f5) },
        uLightColor: { value: new THREE.Color(0xfff5dc) },
      },
      vertexShader: `
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec3 p = position;
          p.y += sin(p.z * 0.65 - uTime * 3.1 + p.x * 0.8) * 0.035;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSkyReflect;
        uniform vec3 uLightColor;
        varying vec2 vUv;
        varying vec3 vWorldPos;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          float edgeDist = abs(vUv.x - 0.5) * 2.0;
          vec2 flow1 = vec2(vUv.x * 5.0, vUv.y * 4.5 - uTime * 0.95);
          vec2 flow2 = vec2(vUv.x * 8.0 + 1.7, vUv.y * 7.2 - uTime * 1.45);
          float n1 = noise(flow1);
          float n2 = noise(flow2);
          float ripples = (n1 + n2) * 0.5;

          // Approximate perturbed view Fresnel for lively sky/moon reflection
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 N = normalize(vec3((n1 - 0.5) * 0.28, 1.0, (n2 - 0.5) * 0.28));
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

          vec3 waterCol = mix(uDeepColor, uShallowColor, clamp(edgeDist * 0.8 + ripples * 0.24, 0.0, 1.0));
          waterCol = mix(waterCol, uSkyReflect, clamp(fresnel * 0.65, 0.0, 0.65));

          // Sparkling sunlight / moonlight glints
          float glint = pow(max(ripples, 0.0), 10.0) * 0.8;
          waterCol += uLightColor * glint;

          // Animated frothy bank foam & mid-stream whitewater streaks
          float foamMask = smoothstep(0.62, 0.9, edgeDist + (n2 - 0.5) * 0.22);
          float streak = smoothstep(0.76, 0.88, ripples) * (1.0 - edgeDist * 0.45) * 0.4;
          waterCol = mix(waterCol, vec3(0.92, 0.97, 1.0), clamp(foamMask * 0.78 + streak, 0.0, 0.85));

          float alpha = mix(0.84, 0.14, smoothstep(0.84, 1.0, edgeDist));
          gl_FragColor = vec4(waterCol, alpha);
        }
      `,
    });

    return { mesh: new THREE.Mesh(geo, mat), mat };
  }

  private addLantern(parent: THREE.Group, x: number, y: number, z: number): void {
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.18, 0.34, 6),
      new THREE.MeshStandardMaterial({ color: 0x26211e, roughness: 0.6, metalness: 0.6 }),
    );
    housing.position.set(x, y, z);
    parent.add(housing);

    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffc668 });
    this.lanternBulbs.push(bulbMat);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), bulbMat);
    bulb.position.set(x, y - 0.02, z);
    parent.add(bulb);

    // Register spot into our 4-light pool instead of spawning dozens of expensive scene PointLights!
    this.lanternSpots.push({ x, y: y - 0.1, z, parent });
  }

  private buildMainBarn(): THREE.Mesh {
    const barn = new THREE.Group();
    const by = getTerrainHeight(BARN_POS.x, BARN_POS.z);
    barn.position.set(BARN_POS.x - 2.0, by, BARN_POS.z - 2.2);
    barn.rotation.y = 0.28;

    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.stoneWallPBR.map,
      bumpMap: this.stoneWallPBR.bumpMap,
      bumpScale: 0.18,
      roughness: 0.9,
    });
    const timberMat = new THREE.MeshStandardMaterial({
      map: this.timberPBR.map,
      bumpMap: this.timberPBR.bumpMap,
      bumpScale: 0.16,
      roughnessMap: this.timberPBR.roughnessMap,
      roughness: 0.85,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x452a17, roughness: 0.88 });
    const roofMat = new THREE.MeshStandardMaterial({
      map: this.roofPBR.map,
      bumpMap: this.roofPBR.bumpMap,
      bumpScale: 0.22,
      roughness: 0.78,
    });
    const hayMat = new THREE.MeshStandardMaterial({ color: 0xd9b048, roughness: 0.95 });

    // Stone foundation
    const base = new THREE.Mesh(new THREE.BoxGeometry(8.9, 1.25, 6.3), stoneMat);
    base.position.y = 0.55;
    base.castShadow = true;
    base.receiveShadow = true;
    barn.add(base);

    // Log walls + protruding Swiss corner beam ends
    const walls = new THREE.Mesh(new THREE.BoxGeometry(8.4, 4.2, 5.8), timberMat);
    walls.position.y = 3.1;
    walls.castShadow = true;
    walls.receiveShadow = true;
    barn.add(walls);

    for (const sx of [-4.35, 4.35]) {
      for (const sz of [-3.05, 3.05]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.36, 4.4, 0.36), darkWoodMat);
        beam.position.set(sx, 3.15, sz);
        beam.castShadow = true;
        barn.add(beam);
      }
    }

    // Open front shelter porch roof (safe haven for Quest 2!)
    for (const px of [-3.6, 0, 3.6]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.25, 0.32), darkWoodMat);
      post.position.set(px, 1.62, 5.2);
      post.castShadow = true;
      barn.add(post);
    }
    const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(8.9, 0.28, 3.25), roofMat);
    porchRoof.position.set(0, 3.28, 4.1);
    porchRoof.rotation.x = 0.22;
    porchRoof.castShadow = true;
    barn.add(porchRoof);

    // Overhanging tiled Swiss gabled roof + rafters
    const roofLeft = new THREE.Mesh(new THREE.BoxGeometry(10.1, 0.36, 4.8), roofMat);
    roofLeft.position.set(0, 6.2, -1.75);
    roofLeft.rotation.x = -0.56;
    roofLeft.castShadow = true;
    barn.add(roofLeft);

    const roofRight = new THREE.Mesh(new THREE.BoxGeometry(10.1, 0.36, 4.8), roofMat);
    roofRight.position.set(0, 6.2, 1.75);
    roofRight.rotation.x = 0.56;
    roofRight.castShadow = true;
    barn.add(roofRight);

    // Warm loft window + barn doors + hanging lantern
    const winMat = new THREE.MeshStandardMaterial({
      color: 0xffd785,
      emissive: 0xffa633,
      emissiveIntensity: 0.4,
      roughness: 0.25,
    });
    this.windowMats.push(winMat);
    const loftWin = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.05, 0.16), winMat);
    loftWin.position.set(0, 4.2, 2.95);
    barn.add(loftWin);

    const door = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.8, 0.22), darkWoodMat);
    door.position.set(0, 1.5, 2.96);
    barn.add(door);

    this.addLantern(barn, 2.05, 2.72, 3.65);

    // Hay bales under shelter porch
    for (let i = 0; i < 3; i++) {
      const bale = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.05, 14), hayMat);
      bale.rotation.z = Math.PI / 2;
      bale.position.set(-2.5 + i * 0.68, 0.62 + (i === 2 ? 0.8 : 0), 3.9);
      bale.castShadow = true;
      barn.add(bale);
    }

    this.group.add(barn);

    // Subtle shelter aura visible ONLY during Quest 2
    const sRing = new THREE.Mesh(
      new THREE.RingGeometry(BARN_SHELTER_RADIUS - 0.35, BARN_SHELTER_RADIUS, 48),
      new THREE.MeshBasicMaterial({
        color: 0x4be08a,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    sRing.rotation.x = -Math.PI / 2;
    sRing.position.set(BARN_POS.x, by + 0.14, BARN_POS.z);
    return sRing;
  }

  private buildChalets(): void {
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.stoneWallPBR.map,
      bumpMap: this.stoneWallPBR.bumpMap,
      bumpScale: 0.16,
      roughness: 0.92,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      map: this.timberPBR.map,
      bumpMap: this.timberPBR.bumpMap,
      bumpScale: 0.16,
      roughness: 0.86,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      map: this.roofPBR.map,
      bumpMap: this.roofPBR.bumpMap,
      bumpScale: 0.2,
      roughness: 0.8,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x452a17, roughness: 0.9 });

    for (const def of CHALET_POSITIONS) {
      const ch = new THREE.Group();
      const y = getTerrainHeight(def.x, def.z);
      ch.position.set(def.x, y, def.z);
      ch.rotation.y = def.rotY;
      ch.scale.setScalar(def.scale);

      const lower = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.5, 5.2), stoneMat);
      lower.position.y = 1.2;
      lower.castShadow = true;
      lower.receiveShadow = true;
      ch.add(lower);

      const upper = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.45, 5.5), woodMat);
      upper.position.y = 3.55;
      upper.castShadow = true;
      ch.add(upper);

      // Timber balcony rail on front facade
      const balcony = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.22, 1.3), darkMat);
      balcony.position.set(0, 2.45, 3.1);
      ch.add(balcony);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.18, 0.18), darkMat);
      rail.position.set(0, 3.18, 3.65);
      ch.add(rail);

      const roofL = new THREE.Mesh(new THREE.BoxGeometry(8.9, 0.34, 4.3), roofMat);
      roofL.position.set(0, 5.65, -1.55);
      roofL.rotation.x = -0.52;
      roofL.castShadow = true;
      ch.add(roofL);

      const roofR = new THREE.Mesh(new THREE.BoxGeometry(8.9, 0.34, 4.3), roofMat);
      roofR.position.set(0, 5.65, 1.55);
      roofR.rotation.x = 0.52;
      roofR.castShadow = true;
      ch.add(roofR);

      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.4, 0.95), stoneMat);
      chimney.position.set(2.2, 6.2, -0.8);
      ch.add(chimney);

      const winMat = new THREE.MeshStandardMaterial({
        color: 0xffd782,
        emissive: 0xffa02e,
        emissiveIntensity: 0.45,
        roughness: 0.22,
      });
      this.windowMats.push(winMat);
      for (const wx of [-1.85, 1.85]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.95, 0.15), winMat);
        win.position.set(wx, 3.65, 2.78);
        ch.add(win);
      }

      // Cozy street lantern outside chalet porch
      this.addLantern(ch, 0, 2.35, 3.85);
      this.group.add(ch);
    }
  }

  private buildWoodenBridge(): void {
    const center = getBridgeCenter();
    const hw = getStreamHalfWidth(BRIDGE_Z) + 2.4;
    const bridge = new THREE.Group();
    const woodMat = new THREE.MeshStandardMaterial({
      map: this.timberPBR.map,
      bumpMap: this.timberPBR.bumpMap,
      bumpScale: 0.14,
      roughness: 0.88,
    });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x563820, roughness: 0.9 });

    const plankParts: THREE.BufferGeometry[] = [];
    const plankCount = 16;
    for (let i = 0; i <= plankCount; i++) {
      const t = (i / plankCount) * 2 - 1;
      const x = center.x + t * hw;
      const y = getBridgeDeckHeight(x);
      const pg = new THREE.BoxGeometry(0.68, 0.2, 4.8);
      pg.translate(x, y - 0.1, BRIDGE_Z);
      plankParts.push(pg);
    }
    const planksMesh = new THREE.Mesh(mergeNormalized(plankParts), woodMat);
    planksMesh.castShadow = true;
    planksMesh.receiveShadow = true;
    bridge.add(planksMesh);

    const railParts: THREE.BufferGeometry[] = [];
    for (const side of [-2.25, 2.25]) {
      for (let i = 0; i <= 4; i++) {
        const t = (i / 4) * 2 - 1;
        const x = center.x + t * (hw - 0.4);
        const y = getBridgeDeckHeight(x);
        const post = new THREE.BoxGeometry(0.24, 1.25, 0.24);
        post.translate(x, y + 0.55, BRIDGE_Z + side);
        railParts.push(post);
      }
      const rail = new THREE.BoxGeometry(hw * 2, 0.16, 0.16);
      rail.translate(center.x, getBridgeDeckHeight(center.x) + 1.0, BRIDGE_Z + side);
      railParts.push(rail);
    }
    const railsMesh = new THREE.Mesh(mergeNormalized(railParts), railMat);
    railsMesh.castShadow = true;
    bridge.add(railsMesh);

    this.group.add(bridge);
  }

  /** Build ALL wooden fences merged into 1 single draw call (~200 -> 1!) synced 1:1 with FENCE_SEGMENTS. */
  private buildFences(): void {
    const railMat = new THREE.MeshStandardMaterial({
      map: this.timberPBR.map,
      bumpMap: this.timberPBR.bumpMap,
      bumpScale: 0.1,
      color: 0xb38a65,
      roughness: 0.9,
    });

    const parts: THREE.BufferGeometry[] = [];
    for (const seg of FENCE_SEGMENTS) {
      const dist = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az);
      const posts = Math.max(2, Math.floor(dist / 4.0));
      for (let i = 0; i < posts; i++) {
        const t1 = i / posts;
        const t2 = (i + 1) / posts;
        const x1 = seg.ax + (seg.bx - seg.ax) * t1;
        const z1 = seg.az + (seg.bz - seg.az) * t1;
        const x2 = seg.ax + (seg.bx - seg.ax) * t2;
        const z2 = seg.az + (seg.bz - seg.az) * t2;
        const y1 = getTerrainHeight(x1, z1);
        const y2 = getTerrainHeight(x2, z2);

        const post = new THREE.CylinderGeometry(0.11, 0.14, 1.2, 6);
        post.translate(x1, y1 + 0.55, z1);
        parts.push(post);

        const segLen = Math.hypot(x2 - x1, z2 - z1);
        const ang = Math.atan2(x2 - x1, z2 - z1);
        for (const ry of [0.45, 0.88]) {
          const bar = new THREE.BoxGeometry(0.11, 0.11, segLen);
          bar.rotateY(ang);
          bar.translate((x1 + x2) * 0.5, (y1 + y2) * 0.5 + ry, (z1 + z2) * 0.5);
          parts.push(bar);
        }
      }
      const endY = getTerrainHeight(seg.bx, seg.bz);
      const endPost = new THREE.CylinderGeometry(0.11, 0.14, 1.2, 6);
      endPost.translate(seg.bx, endY + 0.55, seg.bz);
      parts.push(endPost);
    }

    if (parts.length > 0) {
      const fenceMesh = new THREE.Mesh(mergeNormalized(parts), railMat);
      fenceMesh.castShadow = true;
      fenceMesh.receiveShadow = true;
      this.group.add(fenceMesh);
    }
  }

  private buildHatchNest(): void {
    const g = new THREE.Group();
    const ny = getTerrainHeight(NEST_SPAWN_POS.x, NEST_SPAWN_POS.z);
    g.position.set(NEST_SPAWN_POS.x, ny, NEST_SPAWN_POS.z);

    const strawMat = new THREE.MeshStandardMaterial({ color: 0xc89a38, roughness: 0.96 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.28, 12, 26), strawMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.2;
    ring.castShadow = true;
    ring.receiveShadow = true;
    g.add(ring);

    this.group.add(g);
  }

  private buildClanZoneLandmarks(): void {
    const clanColors = [0xf5b942, 0xe26a5a, 0x4db8e8, 0x5ec27a];
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.granitePBR.map,
      bumpMap: this.granitePBR.bumpMap,
      bumpScale: 0.15,
      roughness: 0.9,
    });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x5a3b22, roughness: 0.85 });

    CLAN_PADS.forEach((pad, idx) => {
      const y = getTerrainHeight(pad.x, pad.z);
      const col = clanColors[idx];

      // Subtle thin territory ring (invisible in Action mode, tasteful in Strategist view!)
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(pad.radius - 0.28, pad.radius, 56),
        new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pad.x, y + 0.14, pad.z);
      this.group.add(ring);
      this.clanRings.push(ring);

      const cairn = new THREE.Mesh(new THREE.IcosahedronGeometry(0.88, 2), stoneMat);
      cairn.position.set(pad.x + 6, y + 0.48, pad.z - 5);
      cairn.scale.set(1.2, 0.72, 1.1);
      cairn.castShadow = true;
      this.group.add(cairn);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.4, 8), poleMat);
      pole.position.set(pad.x + 6, y + 2.4, pad.z - 5);
      pole.castShadow = true;
      this.group.add(pole);

      const flag = new THREE.Mesh(
        new THREE.BoxGeometry(1.7, 0.85, 0.08),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.7 }),
      );
      flag.position.set(pad.x + 6.9, y + 4.1, pad.z - 5);
      this.group.add(flag);
    });
  }

  /** Build multi-tiered asymmetric spruce crown geometry (replaces 3 uniform cones!). */
  private buildAsymmetricSpruceFoliageGeo(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const tiers = 7;

    for (let t = 0; t < tiers; t++) {
      const frac = t / (tiers - 1); // 0 bottom -> 1 top
      const y = 2.0 + frac * 6.4;
      const tierRadius = (1 - frac * 0.72) * 2.55;
      const boughCount = frac < 0.7 ? 6 : 5;

      for (let b = 0; b < boughCount; b++) {
        const seed = t * 17 + b * 7.3;
        const ang = (b / boughCount) * Math.PI * 2 + t * 0.65 + (Math.sin(seed) * 0.22);
        const len = tierRadius * (0.85 + Math.cos(seed * 1.4) * 0.25);
        const g = new THREE.ConeGeometry(len * 0.42, len * 1.18, 6);
        // Flatten into drooping conifer bough pointing outward
        g.scale(1.0, 1.0, 0.56);
        g.rotateX(Math.PI * 0.5 + 0.36 + (Math.sin(seed * 2.1) * 0.08));
        g.rotateY(-ang + Math.PI * 0.5);
        g.translate(Math.cos(ang) * len * 0.38, y - (1 - frac) * 0.22, Math.sin(ang) * len * 0.38);
        parts.push(g);
      }
    }

    // Irregular spruce crown spire (seated snugly into upper branch whorl with zero gap!)
    const spire = new THREE.ConeGeometry(0.84, 2.8, 6);
    spire.translate(0, 8.2, 0);
    parts.push(spire);

    const merged = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    return merged;
  }

  private buildInstancedSpruceForest(): void {
    const barkPBR = createBarkPBR();
    const needlesPBR = createNeedlesPBR();

    const trunkGeo = new THREE.CylinderGeometry(0.2, 0.48, 4.8, 8);
    trunkGeo.translate(0, 2.4, 0);
    const foliageGeo = this.buildAsymmetricSpruceFoliageGeo();

    const trunkMat = new THREE.MeshStandardMaterial({
      map: barkPBR.map,
      bumpMap: barkPBR.bumpMap,
      bumpScale: 0.22,
      roughness: 0.94,
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      map: needlesPBR.map,
      bumpMap: needlesPBR.bumpMap,
      bumpScale: 0.18,
      roughnessMap: needlesPBR.roughnessMap,
      roughness: 0.88,
      side: THREE.DoubleSide,
    });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, TREE_PLACEMENTS.length);
    const crowns = new THREE.InstancedMesh(foliageGeo, foliageMat, TREE_PLACEMENTS.length);
    trunks.castShadow = true;
    trunks.receiveShadow = true;
    crowns.castShadow = true;
    crowns.receiveShadow = true;

    const c = new THREE.Color();
    TREE_PLACEMENTS.forEach((p, idx) => {
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(0, p.rotY, 0);
      this.dummy.scale.setScalar(p.scale);
      this.dummy.updateMatrix();
      trunks.setMatrixAt(idx, this.dummy.matrix);
      crowns.setMatrixAt(idx, this.dummy.matrix);

      // Rich evergreen & blue-spruce natural color variation
      c.setRGB(0.66 * p.tint, 0.88 * p.tint, 0.72 * p.tint);
      crowns.setColorAt(idx, c);
    });

    this.group.add(trunks, crowns);
  }

  /** Organic smooth granite boulders with mossy tops, synced 1:1 with BOULDER_PLACEMENTS. */
  private buildInstancedBoulders(): void {
    const geo = new THREE.IcosahedronGeometry(1.0, 3);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n = fbm2D(vx * 1.45 + 3.2, vz * 1.45 + vy * 1.1, 3);
      const n2 = fbm2D(vy * 2.1 - 1.7, vx * 2.1 + vz, 2);
      const disp = 0.82 + n * 0.28 + n2 * 0.08;
      pos.setXYZ(i, vx * disp, vy * disp, vz * disp);
    }
    geo.computeVertexNormals();

    // Paint green alpine moss onto upward-facing granite surfaces
    const norm = geo.attributes.normal;
    const cols = new Float32Array(pos.count * 3);
    const rockCol = new THREE.Color(0x9ca2ac);
    const mossCol = new THREE.Color(0x567a3e);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const ny = norm.getY(i);
      const mossMix = THREE.MathUtils.smoothstep(ny, 0.45, 0.82) * 0.68;
      tmp.copy(rockCol).lerp(mossCol, mossMix);
      cols[i * 3] = tmp.r;
      cols[i * 3 + 1] = tmp.g;
      cols[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.granitePBR.map,
      bumpMap: this.granitePBR.bumpMap,
      bumpScale: 0.24,
      roughnessMap: this.granitePBR.roughnessMap,
      roughness: 0.88,
      metalness: 0.04,
      flatShading: false,
    });

    const inst = new THREE.InstancedMesh(geo, mat, BOULDER_PLACEMENTS.length);
    inst.castShadow = true;
    inst.receiveShadow = true;

    BOULDER_PLACEMENTS.forEach((b, idx) => {
      this.dummy.position.set(b.x, b.y, b.z);
      this.dummy.rotation.set(b.rx, b.ry, b.rz);
      this.dummy.scale.set(b.sx, b.sy, b.sz);
      this.dummy.updateMatrix();
      inst.setMatrixAt(idx, this.dummy.matrix);
    });

    this.group.add(inst);
  }

  /** Attach rolling world-space wind displacement + smooth distance culling to grass/wheat/flowers. */
  private applyWindShader(
    mat: THREE.MeshStandardMaterial,
    key: string,
    amp: number,
    heightScale: number,
    cullByDistance = false,
  ): void {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = this.windTimeUniform;
      if (cullByDistance) {
        shader.uniforms.uGrassFocus = this.grassFocusUniform;
        shader.uniforms.uGrassCullDist = this.grassCullDistUniform;
      }
      shader.vertexShader =
        `uniform float uWindTime;\n` +
        (cullByDistance ? `uniform vec2 uGrassFocus;\nuniform float uGrassCullDist;\n` : '') +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
          #include <begin_vertex>
          float bend = clamp(position.y * ${heightScale.toFixed(2)}, 0.0, 1.0);
          vec4 wInst = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wInst = instanceMatrix * wInst;
          #endif
          ${
            cullByDistance
              ? `float gd = length(wInst.xz - uGrassFocus);
                 float gVis = 1.0 - smoothstep(uGrassCullDist * 0.72, uGrassCullDist, gd);
                 transformed *= gVis;`
              : ''
          }
          float gust = sin(uWindTime * 2.15 + wInst.x * 0.28 + wInst.z * 0.22) * 0.65
                     + sin(uWindTime * 3.8 + wInst.x * 0.65 - wInst.z * 0.4) * 0.35;
          transformed.x += gust * bend * bend * ${amp.toFixed(3)};
          transformed.z += gust * bend * bend * ${(amp * 0.45).toFixed(3)};
          `,
        );
    };
  }

  /** 12,500+ lightweight 3-blade crossed 3D grass tufts across the valley meadow! */
  private buildInstancedGrassTufts(): void {
    const blades: number[] = [];
    const cols: number[] = [];
    const rootCol = new THREE.Color(0x2f5f24);
    const tipCol = new THREE.Color(0x8bc24d);

    for (let b = 0; b < 3; b++) {
      const ang = (b / 3) * Math.PI + 0.2;
      const hw = 0.125;
      const h = 0.68 + (b % 2) * 0.16;
      const dx = Math.cos(ang) * hw;
      const dz = Math.sin(ang) * hw;
      const leanX = Math.sin(ang) * 0.08;
      const leanZ = -Math.cos(ang) * 0.08;

      blades.push(-dx, 0, -dz, dx, 0, dz, leanX, h, leanZ);
      cols.push(
        rootCol.r, rootCol.g, rootCol.b,
        rootCol.r, rootCol.g, rootCol.b,
        tipCol.r, tipCol.g, tipCol.b,
      );
    }

    const tuftGeo = new THREE.BufferGeometry();
    tuftGeo.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
    tuftGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    tuftGeo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.applyWindShader(mat, 'grass-wind-cull-v2', 0.18, 1.6, true);

    const maxTufts = 12500;
    const mesh = new THREE.InstancedMesh(tuftGeo, mat, maxTufts);
    mesh.receiveShadow = false;
    mesh.castShadow = false;

    let placed = 0;
    const c = new THREE.Color();
    for (let i = 0; i < 20000 && placed < maxTufts; i++) {
      // Golden-angle spiral + pseudo-jitter covering the playable lush alpine bowl densely
      const u = ((i * 0.61803398875) % 1);
      const r = 2.0 + Math.sqrt(u) * 80;
      const ang = i * 2.3999632;
      const x = Math.cos(ang) * r + Math.sin(i * 1.13) * 1.2;
      const z = Math.sin(ang) * r + Math.cos(i * 1.71) * 1.2;

      const bio = getBiomeInfo(x, z);
      if (bio.isWater || bio.isPath || bio.isWheatField || bio.height > 15 || bio.slope > 0.22) continue;
      if (bio.distToStream < getStreamHalfWidth(z) + 0.9) continue;
      if (Math.hypot(x - BARN_POS.x + 2, z - BARN_POS.z + 2) < 5.5) continue;

      const s = 0.72 + ((i * 19) % 100) / 100 * 0.88;
      this.dummy.position.set(x, bio.height - 0.02, z);
      this.dummy.rotation.set(0, (i * 0.91) % (Math.PI * 2), 0);
      this.dummy.scale.set(s, s * (0.85 + ((i * 7) % 35) / 100), s);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(placed, this.dummy.matrix);

      const tint = 0.82 + fbm2D(x * 0.08, z * 0.08, 2) * 0.36;
      c.setRGB(tint * 0.95, tint * 1.04, tint * 0.88);
      mesh.setColorAt(placed, c);
      placed++;
    }
    this.grassMaxCount = placed;
    mesh.count = Math.floor(placed * 0.72);
    this.grassMesh = mesh;
    this.group.add(mesh);
  }

  private buildInstancedWheat(): void {
    const stalkGeo = new THREE.ConeGeometry(0.082, 1.38, 5);
    stalkGeo.translate(0, 0.69, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xe6bb45, roughness: 0.78 });
    this.applyWindShader(mat, 'wheat-wind-v1', 0.22, 0.75);

    const count = 480;
    const mesh = new THREE.InstancedMesh(stalkGeo, mat, count);
    mesh.receiveShadow = true;

    const { minX, maxX, minZ, maxZ } = WHEAT_FIELD_BOUNDS;
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const u = ((i * 19.37) % 100) / 100;
      const v = ((i * 7.83) % 100) / 100;
      const x = minX + 0.5 + u * (maxX - minX - 1);
      const z = minZ + 0.5 + v * (maxZ - minZ - 1);
      const y = getTerrainHeight(x, z);
      const s = 0.78 + (i % 7) * 0.07;

      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(Math.sin(i) * 0.07, i * 0.7, Math.cos(i) * 0.07);
      this.dummy.scale.set(s, s * 1.05, s);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);

      const shade = 0.86 + ((i * 13) % 26) / 100;
      c.setRGB(0.95 * shade, 0.78 * shade, 0.28 * shade);
      mesh.setColorAt(i, c);
    }
    this.group.add(mesh);
  }

  private buildInstancedWildflowers(): void {
    const geo = new THREE.SphereGeometry(0.14, 7, 5);
    geo.translate(0, 0.34, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.76 });
    this.applyWindShader(mat, 'flower-wind-cull-v2', 0.14, 2.2, true);

    const count = 480;
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    const palette = [0xfdfcf5, 0xffdf54, 0x5ca8ff, 0xf799c0];
    const c = new THREE.Color();

    let placed = 0;
    for (let i = 0; i < 820 && placed < count; i++) {
      // Cluster wildflowers into organic alpine drifts
      const cluster = i % 36;
      const ca = cluster * 2.399;
      const cr = 9 + Math.sqrt(cluster / 36) * 58;
      const x = Math.cos(ca) * cr + Math.sin(i * 3.1) * 4.2;
      const z = Math.sin(ca) * cr + Math.cos(i * 2.3) * 4.2;
      const bio = getBiomeInfo(x, z);
      if (bio.isWater || bio.isPath || bio.isWheatField || bio.height > 12) continue;

      this.dummy.position.set(x, bio.height, z);
      this.dummy.scale.set(1.1, 0.55, 1.1);
      this.dummy.rotation.set(0, i, 0);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(placed, this.dummy.matrix);
      c.setHex(palette[cluster % palette.length]);
      mesh.setColorAt(placed, c);
      placed++;
    }
    this.flowerMaxCount = placed;
    mesh.count = Math.floor(placed * 0.8);
    this.flowerMesh = mesh;
    this.group.add(mesh);
  }

  /** 140 golden meadow fireflies drifting peacefully above grass & stream at night! */
  private buildFireflies(): THREE.ShaderMaterial {
    const count = 140;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const ang = i * 2.399;
      const r = 4 + Math.sqrt(i / count) * 62;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const y = getTerrainHeight(x, z) + 0.9 + (i % 7) * 0.45;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      phases[i] = i * 0.73;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying float vTwinkle;
        void main() {
          vec3 p = position;
          p.y += sin(uTime * 1.4 + aPhase) * 0.35;
          p.x += cos(uTime * 0.8 + aPhase * 1.7) * 0.4;
          p.z += sin(uTime * 0.95 + aPhase * 1.3) * 0.4;
          vTwinkle = 0.55 + 0.45 * sin(uTime * 3.1 + aPhase * 2.9);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(95.0 / -mv.z, 3.0, 14.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying float vTwinkle;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float alpha = smoothstep(0.5, 0.05, d) * vTwinkle * uOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(1.0, 0.84, 0.38, alpha);
        }
      `,
    });

    const pts = new THREE.Points(geo, mat);
    this.group.add(pts);
    return mat;
  }

  private buildQuestBeacons(): { beam: THREE.Mesh; diamond: THREE.Mesh; secBeam: THREE.Mesh } {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.28, 16, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffd24a,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    beam.position.y = 8;
    this.beaconGroup.add(beam);

    const diamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.36, 0),
      new THREE.MeshBasicMaterial({ color: 0xffe066 }),
    );
    diamond.position.y = 3.0;
    this.beaconGroup.add(diamond);
    this.group.add(this.beaconGroup);

    const secBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.5, 14, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x45e088,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    secBeam.position.y = 7;
    this.beaconSecGroup.add(secBeam);
    this.beaconSecGroup.visible = false;
    this.group.add(this.beaconSecGroup);

    return { beam, diamond, secBeam };
  }

  private drawCrackTexture(progress: number, target: number): void {
    const ctx = this.eggCrackCtx;
    const w = this.eggCrackCanvas.width;
    const h = this.eggCrackCanvas.height;

    const grad = ctx.createRadialGradient(w * 0.5, h * 0.44, 16, w * 0.5, h * 0.5, w * 0.58);
    grad.addColorStop(0, '#fff9e6');
    grad.addColorStop(0.45, '#f4d39c');
    grad.addColorStop(0.82, '#c88d52');
    grad.addColorStop(1, '#7a4b26');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = 'rgba(120, 72, 34, 0.16)';
      ctx.beginPath();
      ctx.arc((i * 73) % w, (i * 137) % h, 1.5 + (i % 4), 0, Math.PI * 2);
      ctx.fill();
    }

    const crackCount = Math.min(progress, target);
    for (let i = 0; i < crackCount; i++) {
      const ang = (i / target) * Math.PI * 2 + 0.35;
      ctx.save();
      ctx.translate(w * 0.5, h * 0.46);
      ctx.rotate(ang);
      ctx.strokeStyle = '#5c381a';
      ctx.lineWidth = 8 + progress * 3.8;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(38, 16);
      ctx.lineTo(92, -18);
      ctx.lineTo(155 + progress * 18, 12);
      ctx.stroke();

      ctx.strokeStyle = '#bfe9ff';
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 18;
      ctx.lineWidth = 4 + progress * 2.8;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(38, 16);
      ctx.lineTo(92, -18);
      ctx.lineTo(155 + progress * 18, 12);
      ctx.stroke();

      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(92, -18);
      ctx.lineTo(122, -62);
      ctx.stroke();
      ctx.restore();
    }

    if (crackCount > 0) {
      const holeR = 8 + crackCount * 7.5;
      const skyGrad = ctx.createRadialGradient(w * 0.5, h * 0.46, 2, w * 0.5, h * 0.46, holeR);
      skyGrad.addColorStop(0, '#eefaff');
      skyGrad.addColorStop(0.65, '#86ccf5');
      skyGrad.addColorStop(1, 'rgba(134,204,245,0)');
      ctx.fillStyle = skyGrad;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.46, holeR, 0, Math.PI * 2);
      ctx.fill();
    }

    this.eggCrackTex.needsUpdate = true;
  }

  private buildHatchEgg(): {
    innerMat: THREE.MeshBasicMaterial;
    outerMat: THREE.MeshStandardMaterial;
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    light: THREE.PointLight;
  } {
    const ny = getTerrainHeight(NEST_SPAWN_POS.x, NEST_SPAWN_POS.z);
    this.hatchGroup.position.set(NEST_SPAWN_POS.x, ny + 0.95, NEST_SPAWN_POS.z);

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const tex = new THREE.CanvasTexture(canvas);

    const innerMat = new THREE.MeshBasicMaterial({
      map: tex,
      side: THREE.BackSide,
      transparent: false,
    });
    const innerShell = new THREE.Mesh(new THREE.SphereGeometry(2.2, 24, 18), innerMat);
    innerShell.scale.set(0.95, 1.18, 0.95);
    innerShell.rotation.y = Math.PI / 2;
    this.hatchGroup.add(innerShell);

    const outerMat = new THREE.MeshStandardMaterial({
      color: 0xf7ecd4,
      roughness: 0.55,
      transparent: true,
      opacity: 0.95,
    });
    const outerLight = new THREE.PointLight(0xffe09c, 2.2, 9);
    outerLight.position.set(0, 0.2, 0.1);
    this.hatchGroup.add(outerLight);

    const shardGeo = new THREE.ConeGeometry(0.42, 0.58, 3);
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(shardGeo, outerMat);
      m.visible = false;
      this.hatchGroup.add(m);
      const ang = (i / 16) * Math.PI * 2;
      this.eggShards.push({
        mesh: m,
        vx: Math.cos(ang) * (4.5 + Math.random() * 5.0),
        vy: 3.5 + Math.random() * 5.5,
        vz: Math.sin(ang) * (4.5 + Math.random() * 5.0),
        rx: (Math.random() - 0.5) * 10,
        ry: (Math.random() - 0.5) * 10,
        rz: (Math.random() - 0.5) * 10,
      });
    }

    return { innerMat, outerMat, canvas, ctx, tex, light: outerLight };
  }

  private getResourceAsset(type: ResourceType): { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial } {
    const cached = this.resourceGeoCache.get(type);
    if (cached) return cached;
    let geo: THREE.BufferGeometry;
    let mat: THREE.MeshStandardMaterial;
    if (type === 'GRAIN') {
      const parts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 5; i++) {
        const sheaf = new THREE.ConeGeometry(0.15, 1.15, 5);
        const a = (i / 5) * Math.PI * 2;
        sheaf.rotateZ(-Math.cos(a) * 0.22);
        sheaf.rotateX(Math.sin(a) * 0.22);
        sheaf.translate(Math.cos(a) * 0.2, 0.52, Math.sin(a) * 0.2);
        parts.push(sheaf);
      }
      const band = new THREE.TorusGeometry(0.25, 0.045, 5, 10);
      band.rotateX(Math.PI / 2);
      band.translate(0, 0.42, 0);
      parts.push(band);
      geo = mergeNormalized(parts);
      mat = new THREE.MeshStandardMaterial({
        color: 0xf2c138,
        roughness: 0.65,
        emissive: 0x3b2600,
        emissiveIntensity: 0.3,
      });
    } else if (type === 'WOOD') {
      const parts: THREE.BufferGeometry[] = [];
      const offsets: Array<[number, number, number]> = [
        [-0.22, 0.18, 0],
        [0.22, 0.18, 0],
        [0, 0.44, 0],
      ];
      for (const [ox, oy, oz] of offsets) {
        const log = new THREE.CylinderGeometry(0.18, 0.18, 1.35, 7);
        log.rotateZ(Math.PI / 2);
        log.translate(ox * 0.2, oy, oz + ox);
        parts.push(log);
      }
      geo = mergeNormalized(parts);
      mat = new THREE.MeshStandardMaterial({
        map: this.timberPBR.map,
        bumpMap: this.timberPBR.bumpMap,
        bumpScale: 0.14,
        roughness: 0.88,
      });
    } else if (type === 'STONE') {
      geo = new THREE.IcosahedronGeometry(0.58, 1);
      geo.scale(1.2, 0.82, 1.0);
      geo.translate(0, 0.4, 0);
      mat = new THREE.MeshStandardMaterial({
        map: this.granitePBR.map,
        bumpMap: this.granitePBR.bumpMap,
        bumpScale: 0.2,
        roughness: 0.65,
        metalness: 0.35,
      });
    } else {
      geo = new THREE.OctahedronGeometry(0.42, 0);
      geo.scale(0.85, 1.25, 0.85);
      geo.translate(0, 0.85, 0);
      mat = new THREE.MeshStandardMaterial({
        color: 0xffd747,
        emissive: 0xaa6c00,
        emissiveIntensity: 0.65,
        roughness: 0.22,
        metalness: 0.78,
      });
    }
    const entry = { geo, mat };
    this.resourceGeoCache.set(type, entry);
    return entry;
  }

  private createResourceVisual(node: ResourceNode): ResourceVisual {
    const g = new THREE.Group();
    const asset = this.getResourceAsset(node.type);
    const mesh = new THREE.Mesh(asset.geo, asset.mat);
    mesh.castShadow = node.type === 'GOLD_SEED' || node.type === 'STONE';
    g.add(mesh);
    g.position.set(node.x, node.y, node.z);
    this.group.add(g);
    return { group: g, type: node.type, phase: node.bobPhase };
  }

  private createCampVisual(camp: CampEntity): THREE.Group {
    const g = new THREE.Group();
    g.position.set(camp.x, camp.y, camp.z);

    const nest = new THREE.Mesh(
      new THREE.TorusGeometry(2.1, 0.42, 10, 26),
      new THREE.MeshStandardMaterial({ color: 0xd0a23e, roughness: 0.92 }),
    );
    nest.rotation.x = Math.PI / 2;
    nest.position.y = 0.32;
    nest.castShadow = true;
    nest.receiveShadow = true;
    g.add(nest);

    const stoneRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.62, 0.16, 8, 12),
      new THREE.MeshStandardMaterial({
        map: this.granitePBR.map,
        roughness: 0.9,
      }),
    );
    stoneRing.rotation.x = Math.PI / 2;
    stoneRing.position.set(2.5, 0.18, 1.4);
    g.add(stoneRing);

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 0.85, 7),
      new THREE.MeshBasicMaterial({ color: 0xff9b2f }),
    );
    flame.position.set(2.5, 0.52, 1.4);
    g.add(flame);

    this.lanternSpots.push({ x: 2.5, y: 1.25, z: 1.4, parent: g });

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.12, 5.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x5c3b20 }),
    );
    pole.position.set(-2.3, 2.6, -1.6);
    pole.castShadow = true;
    g.add(pole);

    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 1.05, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xf5b942, roughness: 0.65 }),
    );
    banner.position.set(-1.25, 4.55, -1.6);
    g.add(banner);
    this.campBanners.push(banner);

    // Thin tasteful territory border line
    const border = new THREE.Mesh(
      new THREE.RingGeometry(camp.radius - 0.25, camp.radius, 56),
      new THREE.MeshBasicMaterial({
        color: 0xffcf4d,
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    border.rotation.x = -Math.PI / 2;
    border.position.y = 0.16;
    g.add(border);

    this.group.add(g);
    return g;
  }

  public spawnBurst(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count = 10,
    speed = 4.5,
  ): void {
    let spawned = 0;
    for (const p of this.particles) {
      if (p.life > 0) continue;
      p.life = 0.42 + Math.random() * 0.35;
      p.maxLife = p.life;
      p.vx = (Math.random() - 0.5) * speed * 2;
      p.vy = 2.0 + Math.random() * speed;
      p.vz = (Math.random() - 0.5) * speed * 2;
      p.gravity = 9.5;
      p.mesh.position.set(x, y, z);
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(colorHex);
      mat.opacity = 1;
      p.mesh.scale.setScalar(0.8 + Math.random() * 0.7);
      p.mesh.visible = true;
      spawned++;
      if (spawned >= count) break;
    }
  }

  public spawnFeatherBurst(x: number, y: number, z: number, colorHex = 0xfff0cc, count = 10): void {
    let spawned = 0;
    for (const f of this.feathers) {
      if (f.life > 0) continue;
      f.life = 0.75 + Math.random() * 0.45;
      f.maxLife = f.life;
      const a = Math.random() * Math.PI * 2;
      const sp = 2.2 + Math.random() * 3.8;
      f.vx = Math.cos(a) * sp;
      f.vy = 2.4 + Math.random() * 3.4;
      f.vz = Math.sin(a) * sp;
      f.rx = (Math.random() - 0.5) * 14;
      f.ry = (Math.random() - 0.5) * 14;
      f.gravity = 2.8;
      f.mesh.position.set(x, y, z);
      f.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      const mat = f.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(colorHex);
      mat.opacity = 1;
      f.mesh.scale.setScalar(0.9 + Math.random() * 0.7);
      f.mesh.visible = true;
      spawned++;
      if (spawned >= count) break;
    }
  }

  public spawnPickupFly(sx: number, sy: number, sz: number, colorHex: number): void {
    for (const orb of this.pickupOrbs) {
      if (orb.active) continue;
      orb.active = true;
      orb.sx = sx;
      orb.sy = sy;
      orb.sz = sz;
      orb.age = 0;
      orb.duration = 0.34;
      orb.mesh.position.set(sx, sy, sz);
      (orb.mesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
      orb.mesh.visible = true;
      break;
    }
  }

  private updateDayNight(timeOfDay: number, elapsed: number, focusX: number, focusZ: number, isStrat: boolean): void {
    const sunAngle = (timeOfDay - 0.25) * Math.PI * 2;
    const elev = Math.sin(sunAngle);
    _sunDir.set(Math.cos(sunAngle) * 0.78, elev, -0.45).normalize();

    const dayFactor = THREE.MathUtils.clamp((elev + 0.05) / 0.44, 0, 1);
    const sunsetFactor = Math.exp(-Math.pow((elev - 0.05) / 0.17, 2));
    const nightFactor = THREE.MathUtils.clamp((-elev - 0.01) / 0.2, 0, 1);

    const bucket: EnvBucket = nightFactor > 0.55 ? 'NIGHT' : sunsetFactor > 0.42 ? 'SUNSET' : 'DAY';
    this.updateEnvironmentMap(bucket);

    const skyU = this.sky.material.uniforms;
    skyU['sunPosition'].value.copy(_sunDir).setY(Math.max(0.015, _sunDir.y));
    skyU['turbidity'].value = 2.4 + sunsetFactor * 6.5;
    skyU['rayleigh'].value = 2.15 + sunsetFactor * 1.95;
    this.sky.visible = nightFactor < 0.96;

    this.nightSkyMat.uniforms.uAlpha.value = nightFactor;
    this.nightSkyMat.uniforms.uTime.value = elapsed;

    this.cloudLayerMat.uniforms.uTime.value = elapsed;
    _tmpColorA.copy(_cloudDay).lerp(_cloudSunset, sunsetFactor * 0.65).lerp(_cloudNight, nightFactor * 0.85);
    _tmpColorB.copy(_cloudShDay).lerp(_cloudShSunset, sunsetFactor * 0.65).lerp(_cloudShNight, nightFactor * 0.85);
    this.cloudLayerMat.uniforms.uCloudColor.value.copy(_tmpColorA);
    this.cloudLayerMat.uniforms.uShadowColor.value.copy(_tmpColorB);
    this.cloudLayerMat.uniforms.uOpacity.value = 0.72 - nightFactor * 0.34;

    _activeLightDir.copy(_sunDir).lerp(_moonDir, nightFactor).normalize();
    if (_activeLightDir.y < 0.25) _activeLightDir.y = 0.25;
    _activeLightDir.normalize();

    const targetD = isStrat ? 64 : 34;
    if (Math.abs(targetD - this.currentShadowDist) > 1) {
      this.currentShadowDist = targetD;
      this.sunLight.shadow.camera.left = -targetD;
      this.sunLight.shadow.camera.right = targetD;
      this.sunLight.shadow.camera.top = targetD;
      this.sunLight.shadow.camera.bottom = -targetD;
      this.sunLight.shadow.camera.updateProjectionMatrix();
    }
    const mapSize = this.sunLight.shadow.mapSize.x || 1536;
    const texel = (targetD * 2) / mapSize;
    const snapX = Math.round(focusX / texel) * texel;
    const snapZ = Math.round(focusZ / texel) * texel;

    this.sunLight.position.set(
      snapX + _activeLightDir.x * 84,
      _activeLightDir.y * 84,
      snapZ + _activeLightDir.z * 84,
    );
    this.sunLight.target.position.set(snapX, 2, snapZ);
    this.sunLight.target.updateMatrixWorld();

    this.sunLight.color.copy(_sunDay).lerp(_sunWarm, sunsetFactor * 0.78).lerp(_moonCol, nightFactor);
    this.sunLight.intensity = dayFactor * 2.45 * (1 - nightFactor) + sunsetFactor * 0.6 + nightFactor * 0.62;

    _tmpColorA.copy(_hemiSkyDay).lerp(_hemiSkySunset, sunsetFactor * 0.6).lerp(_hemiSkyNight, nightFactor);
    _tmpColorB.copy(_hemiGndDay).lerp(_hemiGndNight, nightFactor);
    this.hemiLight.color.copy(_tmpColorA);
    this.hemiLight.groundColor.copy(_tmpColorB);
    this.hemiLight.intensity = 0.96 * (1 - nightFactor) + 0.56 * nightFactor;

    this.fog.color.copy(_fogDay).lerp(_fogSunset, sunsetFactor * 0.78).lerp(_fogNight, nightFactor);
    this.fog.density = 0.0014 + nightFactor * 0.00055;

    this.waterMat.uniforms.uSkyReflect.value.copy(_tmpColorA);
    this.waterMat.uniforms.uLightColor.value.copy(this.sunLight.color);

    _tmpColorC.copy(_rimDay).lerp(_rimSunset, sunsetFactor).lerp(_moonCol, nightFactor);
    setChickenRimLighting(_tmpColorC, 0.42 + sunsetFactor * 0.18 - nightFactor * 0.08);

    // Pooled 4-Lantern lighting: zero fragment overhead during daytime, warm glow on 4 nearest at dusk/night!
    const lanternGlow = sunsetFactor * 1.6 + nightFactor * 4.2;
    const lightsOn = lanternGlow > 0.12 && this.lanternSpots.length > 0;
    if (!lightsOn) {
      for (const pl of this.lanternPool) {
        pl.visible = false;
        pl.intensity = 0;
      }
    } else {
      const n = this.lanternPool.length;
      const bestDist = [Infinity, Infinity, Infinity, Infinity];
      const bestIdx = [-1, -1, -1, -1];
      for (let i = 0; i < this.lanternSpots.length; i++) {
        const sp = this.lanternSpots[i];
        _lanternWorldPos.set(sp.x, sp.y, sp.z);
        sp.parent.localToWorld(_lanternWorldPos);
        const dx = _lanternWorldPos.x - focusX;
        const dz = _lanternWorldPos.z - focusZ;
        const d2 = dx * dx + dz * dz;
        for (let slot = 0; slot < n; slot++) {
          if (d2 < bestDist[slot]) {
            for (let k = n - 1; k > slot; k--) {
              bestDist[k] = bestDist[k - 1];
              bestIdx[k] = bestIdx[k - 1];
            }
            bestDist[slot] = d2;
            bestIdx[slot] = i;
            break;
          }
        }
      }
      for (let slot = 0; slot < n; slot++) {
        const pl = this.lanternPool[slot];
        const idx = bestIdx[slot];
        if (idx === -1) {
          pl.visible = false;
          continue;
        }
        const sp = this.lanternSpots[idx];
        _lanternWorldPos.set(sp.x, sp.y, sp.z);
        sp.parent.localToWorld(_lanternWorldPos);
        pl.position.copy(_lanternWorldPos);
        pl.intensity = lanternGlow;
        pl.visible = true;
      }
    }

    const winEm = 0.25 + sunsetFactor * 0.85 + nightFactor * 1.75;
    for (const wm of this.windowMats) wm.emissiveIntensity = winEm;
    const bulbHex = nightFactor > 0.3 ? 0xffcf6e : 0xffe4ad;
    for (const bm of this.lanternBulbs) bm.color.setHex(bulbHex);

    this.firefliesMat.uniforms.uTime.value = elapsed;
    this.firefliesMat.uniforms.uOpacity.value = Math.max(nightFactor, sunsetFactor * 0.55) * 0.95;
  }

  public update(state: WorldState, dt: number, focusX: number, focusZ: number, inMenuPanorama = false): void {
    const t = state.elapsed;
    const isStrat = state.cameraMode === 'STRATEGIST';
    this.windTimeUniform.value = t;
    this.grassFocusUniform.value.set(focusX, focusZ);
    this.waterMat.uniforms.uTime.value = t;
    this.updateDayNight(state.timeOfDay, t, focusX, focusZ, isStrat);

    // Hatching eggshell animation (hidden during live Start Menu / Lobby Alps panorama!)
    if (inMenuPanorama) {
      this.hatchGroup.visible = false;
    } else if (state.phase === 'HATCHING') {
      this.hatchGroup.visible = true;
      if (state.hatchProgress !== this.lastHatchProgress) {
        this.lastHatchProgress = state.hatchProgress;
        this.drawCrackTexture(state.hatchProgress, state.hatchTarget);
      }
      const shake = state.hatchCrackPulse * 0.14;
      this.hatchGroup.rotation.z = Math.sin(t * 48) * shake;
      this.hatchGroup.rotation.x = Math.cos(t * 42) * shake * 0.7;
      this.eggLight.intensity = 1.9 + state.hatchCrackPulse * 2.4;
      this.eggInnerMat.opacity = 0.97 - (state.hatchProgress / state.hatchTarget) * 0.14;
    } else if (!this.eggExploded) {
      this.eggExploded = true;
      this.eggExplodeTimer = 2.6;
      this.eggInnerMat.visible = false;
      this.eggLight.intensity = 0;
      for (const s of this.eggShards) {
        s.mesh.visible = true;
        s.mesh.position.set(0, 0.3, 0);
      }
    } else if (this.eggExplodeTimer > 0) {
      this.eggExplodeTimer -= dt;
      for (const s of this.eggShards) {
        s.vy -= 14 * dt;
        s.mesh.position.x += s.vx * dt;
        s.mesh.position.y += s.vy * dt;
        s.mesh.position.z += s.vz * dt;
        s.mesh.rotation.x += s.rx * dt;
        s.mesh.rotation.y += s.ry * dt;
        s.mesh.rotation.z += s.rz * dt;
      }
      this.eggOuterMat.opacity = Math.max(0, this.eggExplodeTimer / 1.5);
      if (this.eggExplodeTimer <= 0) {
        this.hatchGroup.visible = false;
      }
    }

    // Clan zone rings: invisible in Action mode (zero clutter!), clean thin rings in Strategist view
    this.clanRings.forEach((ring, idx) => {
      const clan = state.clans[CLAN_ID_ORDER[idx]];
      const mat = ring.material as THREE.MeshBasicMaterial;
      mat.color.setHex(clan?.capturedBy === 'ALPINE_SUN' ? 0x34d399 : clan?.colorHex ?? 0xf5b942);
      mat.opacity = isStrat ? 0.42 : 0.0;
    });

    // Alpine Event visuals (Hawk shadow sweeping valley, or Golden Harvest / Veteran zone beacon)
    const ev = state.phase === 'PLAYING' ? state.worldEvent : null;
    if (ev && ev.type === 'HAWK_SHADOW') {
      const hy = getTerrainHeight(ev.x, ev.z) + 0.35;
      this.hawkShadowMesh.visible = true;
      this.hawkShadowMesh.position.set(ev.x, hy, ev.z);
      this.hawkShadowMesh.scale.setScalar(1.0 + Math.sin(t * 5) * 0.06);
      this.eventZoneRing.visible = false;
      this.eventZoneBeam.visible = false;
    } else if (ev) {
      const ey = getTerrainHeight(ev.x, ev.z);
      const col = ev.type === 'GOLDEN_HARVEST' ? 0xffd24a : 0x60a5fa;
      this.hawkShadowMesh.visible = false;
      this.eventZoneRing.visible = true;
      this.eventZoneRing.position.set(ev.x, ey + 0.22, ev.z);
      (this.eventZoneRing.material as THREE.MeshBasicMaterial).color.setHex(col);
      this.eventZoneRing.scale.setScalar((ev.radius / 9.0) * (1 + Math.sin(t * 3.5) * 0.05));
      this.eventZoneBeam.visible = true;
      this.eventZoneBeam.position.set(ev.x, ey + 13, ev.z);
      (this.eventZoneBeam.material as THREE.MeshBasicMaterial).color.setHex(col);
    } else {
      this.hawkShadowMesh.visible = false;
      this.eventZoneRing.visible = false;
      this.eventZoneBeam.visible = false;
    }

    // Render 3D Fortifications & Buildings for ALL 4 clans and player camp!
    this.syncClanBuildings(state);

    // Barn shelter hint ring during Quest 2 only
    const sMat = this.shelterRing.material as THREE.MeshBasicMaterial;
    sMat.opacity = state.quest.currentStep === 'DEAL_WITH_BULLY' ? 0.28 + Math.sin(t * 4.0) * 0.1 : 0.0;

    // Camp placement preview ring during Quest 4 only
    const pMat = this.campPreviewRing.material as THREE.MeshBasicMaterial;
    const player = state.chickens[0];
    if (state.phase === 'PLAYING' && state.quest.currentStep === 'FOUND_CAMP') {
      this.campPreviewRing.position.set(player.x, player.y + 0.16, player.z);
      pMat.opacity = 0.28 + Math.sin(t * 3.5) * 0.1;
    } else {
      pMat.opacity = 0.0;
    }

    // Sync resource nodes (including dynamically spawned Alpine Event nodes)
    const activeIds = new Set<string>();
    for (const node of state.resources) {
      activeIds.add(node.id);
      let rv = this.resourceVisuals.get(node.id);
      if (!rv) {
        rv = this.createResourceVisual(node);
        this.resourceVisuals.set(node.id, rv);
      }
      rv.group.visible = !node.harvested;
      if (!node.harvested) {
        if (rv.type === 'GOLD_SEED') {
          rv.group.children[0].position.y = Math.sin(t * 3 + rv.phase) * 0.16;
          rv.group.children[0].rotation.y = t * 1.8;
        } else if (rv.type === 'GRAIN') {
          rv.group.rotation.y = Math.sin(t * 1.2 + rv.phase) * 0.08;
        }
      }
    }
    for (const [id, rv] of this.resourceVisuals.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(rv.group);
        this.resourceVisuals.delete(id);
      }
    }

    // Sync built camps
    for (const camp of state.camps) {
      if (!this.campVisuals.has(camp.id)) {
        this.campVisuals.set(camp.id, this.createCampVisual(camp));
      }
    }
    for (const banner of this.campBanners) {
      banner.rotation.y = Math.sin(t * 3.2) * 0.16;
    }

    // Sync Quest Beacons (sleek & delicate)
    const beacon: QuestBeacon | null = state.phase === 'PLAYING' ? state.beacon : null;
    if (beacon) {
      this.beaconGroup.visible = true;
      this.beaconGroup.position.set(beacon.x, beacon.y, beacon.z);
      const colHex = beacon.color === 'red' ? 0xf24b4b : beacon.color === 'green' ? 0x45e088 : 0xffd24a;
      (this.beaconBeam.material as THREE.MeshBasicMaterial).color.setHex(colHex);
      (this.beaconBeam.material as THREE.MeshBasicMaterial).opacity = 0.14 + Math.sin(t * 3.2) * 0.05;
      (this.beaconDiamond.material as THREE.MeshBasicMaterial).color.setHex(colHex);
      this.beaconDiamond.position.y = 2.9 + Math.sin(t * 3.8) * 0.35;
      this.beaconDiamond.rotation.y = t * 2.2;

      if (beacon.secondary) {
        this.beaconSecGroup.visible = true;
        this.beaconSecGroup.position.set(beacon.secondary.x, beacon.secondary.y, beacon.secondary.z);
        (this.beaconSecBeam.material as THREE.MeshBasicMaterial).opacity = 0.18 + Math.sin(t * 3.2 + 1) * 0.06;
      } else {
        this.beaconSecGroup.visible = false;
      }
    } else {
      this.beaconGroup.visible = false;
      this.beaconSecGroup.visible = false;
    }

    // Update particle bursts
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = p.life / p.maxLife;
    }

    // Update fluttering 3D feathers
    for (const f of this.feathers) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) {
        f.mesh.visible = false;
        continue;
      }
      f.vy -= f.gravity * dt;
      f.vx *= Math.max(0, 1 - dt * 2.2);
      f.vz *= Math.max(0, 1 - dt * 2.2);
      f.mesh.position.x += (f.vx + Math.sin(t * 8 + f.rx) * 0.6) * dt;
      f.mesh.position.y += f.vy * dt;
      f.mesh.position.z += f.vz * dt;
      f.mesh.rotation.x += f.rx * dt;
      f.mesh.rotation.y += f.ry * dt;
      (f.mesh.material as THREE.MeshBasicMaterial).opacity = f.life / f.maxLife;
    }

    // Update flying pickup orbs arcing into the local player chicken
    const localPlayer = state.chickens.find((c) => c.id === state.localPlayerId) ?? state.chickens[0];
    if (localPlayer) {
      for (const orb of this.pickupOrbs) {
        if (!orb.active) continue;
        orb.age += dt;
        const u = Math.min(1, orb.age / orb.duration);
        if (u >= 1) {
          orb.active = false;
          orb.mesh.visible = false;
          continue;
        }
        const arc = Math.sin(u * Math.PI) * 1.9;
        orb.mesh.position.set(
          orb.sx + (localPlayer.x - orb.sx) * u,
          orb.sy + (localPlayer.y + 1.1 - orb.sy) * u + arc,
          orb.sz + (localPlayer.z - orb.sz) * u,
        );
        orb.mesh.rotation.y += dt * 10;
        orb.mesh.scale.setScalar(1.1 - u * 0.65);
      }
    }
  }

  /** Build & sync 3D fortifications, forge, roost, granary, watchtower & trade post for all 4 clans. */
  private syncClanBuildings(state: WorldState): void {
    let sig = `${state.camps.length}`;
    for (let i = 0; i < state.camps.length; i++) sig += `|${state.camps[i].id}:${state.camps[i].buildings.length}`;
    for (let i = 1; i < CLAN_ID_ORDER.length; i++) sig += `|${state.clans[CLAN_ID_ORDER[i]].buildings.length}`;
    if (sig === this.lastStructureSig) return;
    this.lastStructureSig = sig;
    const placeSet = (ownerId: string, bx: number, bz: number, buildings: BuildingType[], colorHex: number): void => {
      const by = getTerrainHeight(bx, bz);
      for (const b of buildings) {
        const key = `${ownerId}:${b}`;
        if (this.builtStructureKeys.has(key)) continue;
        this.builtStructureKeys.add(key);

        const g = new THREE.Group();
        const timberMat = new THREE.MeshStandardMaterial({
          map: this.timberPBR.map, bumpMap: this.timberPBR.bumpMap, bumpScale: 0.14, roughness: 0.86,
        });
        const stoneMat = new THREE.MeshStandardMaterial({
          map: this.stoneWallPBR.map, bumpMap: this.stoneWallPBR.bumpMap, bumpScale: 0.18, roughness: 0.9,
        });
        const roofMat = new THREE.MeshStandardMaterial({
          map: this.roofPBR.map, bumpMap: this.roofPBR.bumpMap, bumpScale: 0.2, roughness: 0.8,
        });
        const accentMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.65 });

        if (b === 'ROOST') {
          g.position.set(bx - 5.2, by, bz + 3.4);
          const house = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.9, 2.2), timberMat);
          house.position.y = 0.95;
          house.castShadow = true;
          g.add(house);
          const roof = new THREE.Mesh(new THREE.ConeGeometry(2.3, 1.2, 4), roofMat);
          roof.rotation.y = Math.PI / 4;
          roof.position.y = 2.45;
          roof.castShadow = true;
          g.add(roof);
        } else if (b === 'GRANARY') {
          g.position.set(bx + 5.2, by, bz + 3.2);
          const silo = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.55, 3.2, 12), timberMat);
          silo.position.y = 1.6;
          silo.castShadow = true;
          g.add(silo);
          const dome = new THREE.Mesh(new THREE.ConeGeometry(1.75, 1.4, 12), roofMat);
          dome.position.y = 3.9;
          dome.castShadow = true;
          g.add(dome);
        } else if (b === 'PALISADE') {
          g.position.set(bx, by, bz);
          const count = 20;
          for (let i = 0; i < count; i++) {
            // Leave two wide doorway openings on South & North
            if (i === 5 || i === 15) continue;
            const ang = (i / count) * Math.PI * 2;
            const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 2.4, 6), timberMat);
            stake.position.set(Math.cos(ang) * 9.8, 1.1, Math.sin(ang) * 9.8);
            stake.castShadow = true;
            g.add(stake);
          }
        } else if (b === 'BASTION') {
          g.position.set(bx, by, bz);
          const count = 12;
          for (let i = 0; i < count; i++) {
            if (i === 3 || i === 9) continue;
            const ang = (i / count) * Math.PI * 2;
            const wall = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.4, 0.85), stoneMat);
            wall.position.set(Math.cos(ang) * 10.6, 1.15, Math.sin(ang) * 10.6);
            wall.rotation.y = -ang + Math.PI / 2;
            wall.castShadow = true;
            g.add(wall);
          }
        } else if (b === 'WATCHTOWER') {
          g.position.set(bx + 6.4, by, bz - 5.2);
          for (const ox of [-0.7, 0.7]) {
            for (const oz of [-0.7, 0.7]) {
              const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 5.2, 6), timberMat);
              leg.position.set(ox, 2.6, oz);
              leg.castShadow = true;
              g.add(leg);
            }
          }
          const deck = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.3, 2.2), timberMat);
          deck.position.y = 5.1;
          g.add(deck);
          const cap = new THREE.Mesh(new THREE.ConeGeometry(1.8, 1.3, 4), roofMat);
          cap.rotation.y = Math.PI / 4;
          cap.position.y = 6.6;
          g.add(cap);
          this.addLantern(g, 0, 5.65, 0);
        } else if (b === 'FORGE') {
          g.position.set(bx - 5.8, by, bz - 3.6);
          const hearth = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.6, 1.8), stoneMat);
          hearth.position.y = 0.8;
          hearth.castShadow = true;
          g.add(hearth);
          const coals = new THREE.Mesh(
            new THREE.SphereGeometry(0.42, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0xff7b24 }),
          );
          coals.position.set(0, 1.35, 0.55);
          g.add(coals);
          const anvil = new THREE.Mesh(
            new THREE.BoxGeometry(0.85, 0.65, 0.5),
            new THREE.MeshStandardMaterial({ color: 0x383e47, metalness: 0.85, roughness: 0.3 }),
          );
          anvil.position.set(1.85, 0.32, 0.3);
          anvil.castShadow = true;
          g.add(anvil);
          this.lanternSpots.push({ x: 0, y: 1.8, z: 0.8, parent: g });
        } else if (b === 'TRADE_POST') {
          g.position.set(bx + 1.8, by, bz + 6.4);
          const stall = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.1, 1.6), timberMat);
          stall.position.y = 0.55;
          stall.castShadow = true;
          g.add(stall);
          const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.25, 2.4), accentMat);
          canopy.position.y = 2.65;
          canopy.rotation.x = 0.16;
          canopy.castShadow = true;
          g.add(canopy);
          for (const ox of [-1.5, 1.5]) {
            const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.6, 6), timberMat);
            p.position.set(ox, 1.3, 0.6);
            g.add(p);
          }
        }

        this.structureGroup.add(g);
      }
    };

    // Render ALL camps' buildings (works for both Singleplayer & 4-player Multiplayer!)
    for (const camp of state.camps) {
      const col = state.clans[camp.clanId]?.colorHex ?? 0x34d399;
      placeSet(camp.clanId, camp.x, camp.z, camp.buildings, col);
    }
    // 3 Rival AI clan strongholds
    for (const cid of ['MATTERHORN_CREST', 'BROOK_VALLEY', 'PINE_RIDGE'] as ClanId[]) {
      const c = state.clans[cid];
      placeSet(cid, c.baseX, c.baseZ, c.buildings, c.colorHex);
    }
  }
}
