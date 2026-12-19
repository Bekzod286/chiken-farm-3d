// Bootstrap & Main Loop for «Чикен Фарм: Альпийская Цивилизация» (Stages 1, 2 & 3).
// - Live rotating 3D Swiss Alps panorama behind Start Menu & Lobby
// - Full Singleplayer (local 60 FPS sim) + Authoritative Multiplayer (20 Hz WS server + 60 FPS lerp)

import * as THREE from 'three';
import './style.css';
import { createInitialWorldState, type FlockOrder, type InputSnapshot } from './core/state';
import { getPlayer, stepSimulation } from './sim/simulation';
import { AlpineWorld } from './world/alpineWorld';
import {
  createChickenVisual,
  disposeChickenVisual,
  updateChickenVisual,
  type ChickenVisual,
} from './entities/chickenMesh';
import { CameraController } from './render/cameraController';
import { SoundEngine } from './audio/soundEngine';
import { GameHUD } from './ui/hud';
import { LobbyUI } from './ui/lobby';
import { IntroVideoOverlay } from './ui/introVideo';
import { NetworkClient } from './net/client';

const viewport = document.getElementById('viewport')!;
viewport.style.visibility = 'hidden';
const hudRoot = document.getElementById('hud-root')!;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const state = createInitialWorldState();
(window as unknown as { __GAME_STATE__: typeof state }).__GAME_STATE__ = state;

const world = new AlpineWorld(scene, renderer);
const camCtrl = new CameraController(window.innerWidth / window.innerHeight);
const audio = new SoundEngine();

const chickenVisuals = new Map<string, ChickenVisual>();
function syncChickenVisuals(): void {
  const alive = new Set<string>();
  for (const c of state.chickens) {
    alive.add(c.id);
    if (!chickenVisuals.has(c.id)) {
      const vis = createChickenVisual(c.paletteIndex, c.id === state.localPlayerId);
      scene.add(vis.root);
      chickenVisuals.set(c.id, vis);
    }
  }
  for (const [id, vis] of chickenVisuals.entries()) {
    if (!alive.has(id)) {
      scene.remove(vis.root);
      disposeChickenVisual(vis);
      chickenVisuals.delete(id);
    }
  }
}
syncChickenVisuals();

function getLocalChicken() {
  return state.chickens.find((c) => c.id === state.localPlayerId) ?? getPlayer(state);
}

// Input state + Input Buffering (140ms) + Coyote Time (130ms) + Dash Dodge Burst
const keys = new Set<string>();
let jumpQueued = false;
let jumpBufferTimer = 0;
let dashBurstQueued = false;
let dashBufferTimer = 0;
let coyoteTimer = 0;
let interactQueued = false;
let attackQueued = false;
let attackBufferTimer = 0;
let buildCampQueued = false;
let submitQueued = false;
let bribeQueued = false;
let skipHatchQueued = false;
let cycleTimeQueued = false;
let orderQueued: FlockOrder | null = null;
let hitstopTimer = 0;
let pingTimer = 0;
let isDragging = false;
let dragMoved = false;
let lastMouseX = 0;
let lastMouseY = 0;

// Quality preset management (AUTO / PERFORMANCE / HIGH)
type QualityMode = 'AUTO' | 'PERFORMANCE' | 'HIGH';
let qualityMode: QualityMode = 'AUTO';
let currentAppliedPreset: 'PERFORMANCE' | 'BALANCED' | 'HIGH' = 'BALANCED';
let lowFpsAccum = 0;

function setQualityMode(mode: QualityMode): void {
  qualityMode = mode;
  lowFpsAccum = 0;
  if (mode === 'PERFORMANCE') {
    currentAppliedPreset = 'PERFORMANCE';
    hud.setQualityLabel('Быстро');
  } else if (mode === 'HIGH') {
    currentAppliedPreset = 'HIGH';
    hud.setQualityLabel('Высоко');
  } else {
    currentAppliedPreset = 'BALANCED';
    hud.setQualityLabel('Авто');
  }
  world.applyQualityPreset(currentAppliedPreset, renderer);
  perfInfo.preset = mode === 'AUTO' ? `AUTO(${currentAppliedPreset})` : mode;
}

// Pooled floating 3D-projected combat/pickup popups (zero DOM creation in loop!)
const popLayer = document.createElement('div');
popLayer.className = 'float-pop-layer';
document.body.appendChild(popLayer);
interface FloatPop {
  el: HTMLDivElement;
  x: number;
  y: number;
  z: number;
  vy: number;
  age: number;
  maxAge: number;
  active: boolean;
}
const floatPops: FloatPop[] = [];
for (let i = 0; i < 14; i++) {
  const el = document.createElement('div');
  el.className = 'float-pop';
  popLayer.appendChild(el);
  floatPops.push({ el, x: 0, y: 0, z: 0, vy: 1.5, age: 0, maxAge: 0.9, active: false });
}
function spawnFloatPop(x: number, y: number, z: number, text: string, accent: 'gold' | 'red' | 'green' | 'blue' = 'gold'): void {
  for (let i = 0; i < floatPops.length; i++) {
    const p = floatPops[i];
    if (p.active) continue;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vy = 1.9;
    p.age = 0;
    p.maxAge = 0.95;
    p.el.textContent = text;
    p.el.className = `float-pop pop-${accent}`;
    p.el.style.opacity = '1';
    break;
  }
}

// MP accumulated edges sent immediately on action/direction change or steady 20 Hz
let mpSendTimer = 0;
let lastMpMoveSig = '';
let mpEdges = {
  jumpPressed: false,
  dashBurstPressed: false,
  interactPressed: false,
  attackPressed: false,
  buildCampPressed: false,
  submitPressed: false,
  bribePressed: false,
  cycleTimeOfDayPressed: false,
  orderPressed: null as FlockOrder | null,
};

let lobby!: LobbyUI;
const introVideo = new IntroVideoOverlay(document.body);
const hud = new GameHUD(hudRoot, {
  onSkipHatch: () => { audio.unlock(); skipHatchQueued = true; },
  onHatchTap: () => { audio.unlock(); jumpQueued = true; },
  onToggleCamera: () => { audio.unlock(); camCtrl.toggleMode(getLocalChicken()); },
  onCycleTime: () => { audio.unlock(); cycleTimeQueued = true; },
  onCycleQuality: () => {
    audio.unlock();
    const next: QualityMode = qualityMode === 'AUTO' ? 'PERFORMANCE' : qualityMode === 'PERFORMANCE' ? 'HIGH' : 'AUTO';
    setQualityMode(next);
  },
  onToggleMute: () => { audio.unlock(); hud.setMuted(audio.toggleMute()); },
  onToggleHelp: () => { audio.unlock(); hud.setHelpOpen(!hud.helpOpen); },
  onToggleBase: () => {
    audio.unlock();
    if (!state.isMultiplayer && state.camps.length === 0) buildCampQueued = true;
    hud.setBaseOpen(!hud.baseOpen);
  },
  onToggleDiplo: () => { audio.unlock(); hud.setDiploOpen(!hud.diploOpen); },
  onAction: (action) => {
    audio.unlock();
    if (state.isMultiplayer) net.sendAction(action);
    else state.pendingActions.push(action);
  },
  onDismissVictory: () => { state.victory.dismissed = true; },
  onRespondOffer: (offerId, accept) => {
    audio.unlock();
    net.respondOffer(offerId, accept);
  },
  onSendChat: (text) => {
    audio.unlock();
    if (state.isMultiplayer) net.sendChat(text);
  },
});

const net = new NetworkClient({
  onWelcome: (playerId) => {
    lobby.setPlayerId(playerId);
  },
  onLobby: (lobbyState) => {
    lobby.updateLobby(lobbyState);
  },
  onMatchStart: (clanId, leaderId, roomCode, snap) => {
    hud.roomCode = roomCode;
    state.localClanId = clanId;
    state.localPlayerId = leaderId;
    state.isMultiplayer = true;
    state.phase = 'PLAYING';
    state.chatMessages = [];
    state.beacon = null;
    state.quest.currentStep = 'EXPLORE_VALLEY';
    state.quest.completedAllOnboarding = true;
    state.quest.stepIndex = 5;
    state.quest.title = 'Мультиплеер · 4 Клана Альп';
    state.quest.description = 'Развивай базу [B], торгуй и заключай альянсы [T], пиши в чат [Enter]!';
    state.quest.progress = 0;
    state.quest.target = 3;
    net.applySnapshot(state, snap);
    syncChickenVisuals();
    const me = getLocalChicken();
    camCtrl.actionYaw = me.yaw;
    camCtrl.mode = 'ACTION';
    audio.setExternalDuck(true);
    introVideo.play(
      () => {
        lobby.setMode('GAME');
      },
      () => {
        lobby.setMode('GAME');
        audio.setExternalDuck(false);
      },
    );
  },
  onSnapshot: (snap) => {
    net.applySnapshot(state, snap);
    syncChickenVisuals();
  },
  onChat: (chatMsg) => {
    state.chatMessages.push(chatMsg);
    if (state.chatMessages.length > 40) state.chatMessages.shift();
  },
  onOffer: (offer) => {
    audio.handleEvent({ type: 'TRADE', x: 0, y: 0, z: 0 });
    if (!state.pendingOffers.some((o) => o.id === offer.id)) {
      state.pendingOffers.push(offer);
    }
  },
  onOfferResolved: (offerId) => {
    state.pendingOffers = state.pendingOffers.filter((o) => o.id !== offerId);
  },
  onPong: (rttMs) => {
    perfInfo.rttMs = rttMs;
  },
  onError: (msg) => {
    lobby.showError(msg);
  },
  onClose: () => {
    if (lobby.mode === 'LOBBY') {
      lobby.showError('Соединение с сервером потеряно.');
    }
  },
});

lobby = new LobbyUI(hudRoot, {
  onSingleplayer: () => {
    audio.unlock();
    state.isMultiplayer = false;
    state.localClanId = 'ALPINE_SUN';
    state.localPlayerId = 'player';
    state.phase = 'HATCHING';
    lobby.setMode('GAME');
  },
  onCreateRoom: async (name) => {
    audio.unlock();
    introVideo.prime();
    try {
      await net.connect();
      net.createRoom(name);
    } catch {
      /* error shown in lobby UI */
    }
  },
  onJoinRoom: async (code, name) => {
    audio.unlock();
    introVideo.prime();
    try {
      await net.connect();
      net.joinRoom(code, name);
    } catch {
      /* error shown in lobby UI */
    }
  },
  onUpdatePlayer: (opts) => {
    introVideo.prime();
    net.updatePlayer(opts);
  },
  onStartMatch: () => {
    introVideo.prime();
    net.startMatch();
  },
  onBackToMenu: () => {
    introVideo.stop();
    audio.setExternalDuck(false);
    net.disconnect();
    lobby.setMode('MENU');
  },
});

function isTyping(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}

// Toggleable F3 performance overlay
const perfOverlay = document.createElement('div');
perfOverlay.className = 'perf-overlay hidden';
document.body.appendChild(perfOverlay);
let perfOpen = false;
let perfAccumMs = 0;
let perfFrames = 0;
let perfUpdateTimer = 0;
let avgFrameMs = 16.6;
const perfInfo = {
  fps: 60,
  frameTimeMs: 16.6,
  calls: 0,
  triangles: 0,
  geometries: 0,
  textures: 0,
  preset: 'BALANCED',
  rttMs: 0,
};
(window as unknown as { __PERF__: typeof perfInfo }).__PERF__ = perfInfo;

window.addEventListener('keydown', (e) => {
  if (e.code === 'F3') {
    e.preventDefault();
    perfOpen = !perfOpen;
    perfOverlay.classList.toggle('hidden', !perfOpen);
    return;
  }
  if (introVideo.active) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (isTyping()) return;
  if (lobby.mode !== 'GAME') return;

  audio.unlock();
  const code = e.code;
  if (code === 'Enter' && state.isMultiplayer && !hud.anyModalOpen()) {
    e.preventDefault();
    hud.chatInput.focus();
    return;
  }
  if (code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
    e.preventDefault();
  }
  keys.add(code);

  if (!e.repeat) {
    if (code === 'Space') { jumpQueued = true; jumpBufferTimer = 0.14; }
    else if (code === 'ShiftLeft' || code === 'ShiftRight') { dashBurstQueued = true; dashBufferTimer = 0.12; }
    else if (code === 'KeyE') interactQueued = true;
    else if (code === 'KeyF') { attackQueued = true; attackBufferTimer = 0.14; }
    else if (code === 'KeyC') submitQueued = true;
    else if (code === 'KeyG') bribeQueued = true;
    else if (code === 'Digit1') orderQueued = 'FOLLOW';
    else if (code === 'Digit2') orderQueued = 'GATHER';
    else if (code === 'Digit3') orderQueued = 'GUARD';
    else if (code === 'Digit4') orderQueued = 'ATTACK';
    else if (code === 'KeyB' && state.phase === 'PLAYING') {
      if (!state.isMultiplayer && state.camps.length === 0) buildCampQueued = true;
      hud.setBaseOpen(!hud.baseOpen);
    } else if (code === 'KeyT' && state.phase === 'PLAYING') {
      hud.setDiploOpen(!hud.diploOpen);
    } else if (code === 'KeyN' && state.phase === 'PLAYING') {
      cycleTimeQueued = true;
    } else if (code === 'KeyV' && state.phase === 'PLAYING') {
      camCtrl.toggleMode(getLocalChicken());
    } else if (code === 'KeyM') {
      hud.setMuted(audio.toggleMute());
    } else if (code === 'KeyH') {
      hud.setHelpOpen(!hud.helpOpen);
    } else if (code === 'Escape') {
      hud.closeAllModals();
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => {
  if (introVideo.active || lobby.mode !== 'GAME') return;
  audio.unlock();
  isDragging = true;
  dragMoved = false;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
});

window.addEventListener('pointermove', (e) => {
  if (introVideo.active || !isDragging) return;
  const dx = e.clientX - lastMouseX;
  const dy = e.clientY - lastMouseY;
  if (Math.hypot(dx, dy) > 3) dragMoved = true;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  if (lobby.mode === 'GAME' && state.phase === 'PLAYING' && !hud.anyModalOpen()) {
    camCtrl.handleDrag(dx, dy);
  }
});

window.addEventListener('pointerup', (e) => {
  if (introVideo.active) {
    isDragging = false;
    return;
  }
  if (
    isDragging &&
    !dragMoved &&
    e.button === 0 &&
    lobby.mode === 'GAME' &&
    state.phase === 'PLAYING' &&
    camCtrl.mode === 'ACTION' &&
    !hud.anyModalOpen()
  ) {
    attackQueued = true;
    attackBufferTimer = 0.14;
  }
  isDragging = false;
});

canvas.addEventListener(
  'wheel',
  (e) => {
    if (introVideo.active || lobby.mode !== 'GAME' || state.phase !== 'PLAYING' || hud.anyModalOpen()) return;
    e.preventDefault();
    camCtrl.handleWheel(e.deltaY, getLocalChicken());
  },
  { passive: false },
);

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camCtrl.setAspect(w / h);
  renderer.setSize(w, h);
});

const projVec = new THREE.Vector3();
const promptScreen = { visible: false, x: 0, y: 0 };

function computeLocalPromptMP(): void {
  const player = getLocalChicken();
  // Check nearest neutral bird first
  for (const c of state.chickens) {
    if (c.role !== 'WILD' && !(c.role === 'BULLY' && !c.bullyDefeated)) continue;
    if (Math.hypot(c.x - player.x, c.z - player.z) < 4.9) {
      const pct = Math.round(c.trust);
      state.activePrompt = pct >= 100
        ? { key: 'E', label: `Принять в стаю: ${c.name}`, x: c.x, y: c.y + 2.15, z: c.z, accent: 'green' }
        : c.aggression > 0.5 && c.pacifiedTimer <= 0
          ? { key: 'C', label: `Покорность [C] / Бой [F] · ${pct}%`, x: c.x, y: c.y + 2.25, z: c.z, accent: 'red' }
          : { key: 'E', label: `Бросить корм (3🌾) · Доверие ${pct}%`, x: c.x, y: c.y + 2.15, z: c.z, accent: 'gold' };
      return;
    }
  }
  // Check nearest resource node
  for (const n of state.resources) {
    if (n.harvested) continue;
    if (Math.hypot(n.x - player.x, n.z - player.z) < 4.9) {
      const labels = { GRAIN: 'Собрать зерно', WOOD: 'Взять дерево', STONE: 'Добыть камень', GOLD_SEED: 'Золотое семя!' };
      state.activePrompt = { key: 'E', label: labels[n.type], x: n.x, y: n.y + 1.9, z: n.z, accent: n.type === 'GOLD_SEED' ? 'gold' : 'green' };
      return;
    }
  }
  state.activePrompt = null;
}

let fpsFrames = 0;
let fpsLastTime = performance.now();
let lastTime = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  const rawDtMs = now - lastTime;
  const dt = Math.min(0.05, Math.max(0.001, rawDtMs / 1000));
  lastTime = now;
  fpsFrames++;
  perfFrames++;
  perfAccumMs += rawDtMs;
  perfUpdateTimer += dt;
  if (now - fpsLastTime >= 1000) {
    (window as unknown as { __FPS__: number }).__FPS__ = fpsFrames;
    fpsFrames = 0;
    fpsLastTime = now;
  }
  if (perfUpdateTimer >= 0.25) {
    avgFrameMs = perfFrames > 0 ? perfAccumMs / perfFrames : 16.6;
    perfInfo.fps = Math.round(1000 / Math.max(1, avgFrameMs));
    perfInfo.frameTimeMs = Math.round(avgFrameMs * 10) / 10;
    perfInfo.calls = renderer.info.render.calls;
    perfInfo.triangles = renderer.info.render.triangles;
    perfInfo.geometries = renderer.info.memory.geometries;
    perfInfo.textures = renderer.info.memory.textures;
    perfFrames = 0;
    perfAccumMs = 0;
    perfUpdateTimer = 0;
    if (perfOpen) {
      perfOverlay.innerHTML =
        `FPS: <b>${perfInfo.fps}</b> (${perfInfo.frameTimeMs} ms)<br>` +
        `Draw Calls: <b>${perfInfo.calls}</b><br>` +
        `Triangles: <b>${perfInfo.triangles.toLocaleString()}</b><br>` +
        `Geoms/Tex: <b>${perfInfo.geometries} / ${perfInfo.textures}</b><br>` +
        `Preset: <b>${perfInfo.preset}</b>${state.isMultiplayer ? `<br>Ping RTT: <b>${perfInfo.rttMs} ms</b>` : ''}`;
    }
    // AUTO quality scaler: drop gracefully if sustained FPS < 42
    if (qualityMode === 'AUTO' && lobby.mode === 'GAME' && state.phase === 'PLAYING' && currentAppliedPreset !== 'PERFORMANCE') {
      if (perfInfo.fps < 42) {
        lowFpsAccum += 0.25;
        if (lowFpsAccum >= 3.0) {
          currentAppliedPreset = 'PERFORMANCE';
          world.applyQualityPreset('PERFORMANCE', renderer);
          perfInfo.preset = 'AUTO(PERFORMANCE)';
          lowFpsAccum = 0;
        }
      } else {
        lowFpsAccum = Math.max(0, lowFpsAccum - 0.5);
      }
    }
  }

  // Start Menu & Lobby: keep the 3D world completely hidden until match starts
  if (lobby.mode !== 'GAME') {
    if (viewport.style.visibility !== 'hidden') viewport.style.visibility = 'hidden';
    hud.update(state, camCtrl.actionYaw, { visible: false, x: 0, y: 0 }, false);
    return;
  }
  if (viewport.style.visibility !== 'visible') viewport.style.visibility = 'visible';

  const modalOpen = hud.anyModalOpen() || isTyping() || introVideo.active;
  const moveForward =
    (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
    (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const moveRight =
    (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
    (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

  if (state.phase === 'PLAYING' && camCtrl.mode === 'STRATEGIST' && !modalOpen) {
    camCtrl.panStrategist(moveForward, moveRight, dt);
  }

  // Micro-hitstop freeze frame for juicy combat impact (singleplayer only)
  if (!state.isMultiplayer && hitstopTimer > 0) {
    hitstopTimer -= dt;
    renderer.render(scene, camCtrl.camera);
    return;
  }

  // Track Coyote Time & Input Buffers (130-140ms) for crisp game feel!
  const localMe = getLocalChicken();
  if (localMe.grounded) coyoteTimer = 0.13;
  else coyoteTimer = Math.max(0, coyoteTimer - dt);

  jumpBufferTimer = Math.max(0, jumpBufferTimer - dt);
  attackBufferTimer = Math.max(0, attackBufferTimer - dt);
  dashBufferTimer = Math.max(0, dashBufferTimer - dt);

  const jumpTriggered = (jumpQueued || (state.phase === 'PLAYING' && jumpBufferTimer > 0)) && coyoteTimer > 0 && !modalOpen;
  if (jumpTriggered && state.phase === 'PLAYING') {
    jumpBufferTimer = 0;
    coyoteTimer = 0;
  }
  const attackTriggered = (attackQueued || attackBufferTimer > 0) && localMe.attackCooldown <= 0 && !modalOpen;
  if (attackTriggered) attackBufferTimer = 0;
  const dashBurstTriggered = (dashBurstQueued || dashBufferTimer > 0) && localMe.dashTimer <= 0.04 && localMe.stamina >= 10 && !modalOpen;
  if (dashBurstTriggered) dashBufferTimer = 0;

  const input: InputSnapshot = {
    moveForward: modalOpen ? 0 : moveForward,
    moveRight: modalOpen ? 0 : moveRight,
    cameraYaw: camCtrl.actionYaw,
    cameraMode: camCtrl.mode,
    dashHeld: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    dashBurstPressed: dashBurstTriggered,
    jumpPressed: (state.phase === 'HATCHING' ? jumpQueued && !modalOpen : jumpTriggered),
    interactPressed: interactQueued && !modalOpen,
    attackPressed: attackTriggered,
    buildCampPressed: buildCampQueued,
    submitPressed: submitQueued && !modalOpen,
    bribePressed: bribeQueued && !modalOpen,
    skipHatchPressed: skipHatchQueued,
    cycleTimeOfDayPressed: cycleTimeQueued && !modalOpen,
    orderPressed: modalOpen ? null : orderQueued,
  };

  jumpQueued = false;
  dashBurstQueued = false;
  interactQueued = false;
  attackQueued = false;
  buildCampQueued = false;
  submitQueued = false;
  bribeQueued = false;
  skipHatchQueued = false;
  cycleTimeQueued = false;
  orderQueued = null;

  if (state.isMultiplayer) {
    // Periodic RTT Ping (every 2s)
    pingTimer += dt;
    if (pingTimer >= 2.0) {
      pingTimer = 0;
      net.sendPing();
    }

    // Instant local client prediction for 0ms movement feel
    net.predictLocalPlayer(state, input, dt);

    // Accumulate edge triggers & dispatch immediately on edge/direction change or steady 20 Hz
    mpEdges.jumpPressed ||= input.jumpPressed;
    mpEdges.dashBurstPressed ||= !!input.dashBurstPressed;
    mpEdges.interactPressed ||= input.interactPressed;
    mpEdges.attackPressed ||= input.attackPressed;
    mpEdges.buildCampPressed ||= input.buildCampPressed;
    mpEdges.submitPressed ||= !!input.submitPressed;
    mpEdges.bribePressed ||= !!input.bribePressed;
    mpEdges.cycleTimeOfDayPressed ||= !!input.cycleTimeOfDayPressed;
    if (input.orderPressed) mpEdges.orderPressed = input.orderPressed;

    const hasEdge =
      mpEdges.jumpPressed ||
      mpEdges.dashBurstPressed ||
      mpEdges.interactPressed ||
      mpEdges.attackPressed ||
      mpEdges.buildCampPressed ||
      mpEdges.submitPressed ||
      mpEdges.bribePressed ||
      mpEdges.cycleTimeOfDayPressed ||
      mpEdges.orderPressed !== null;
    const moveSig = `${input.moveForward},${input.moveRight},${input.dashHeld ? 1 : 0},${input.cameraMode}`;

    mpSendTimer += dt;
    if (hasEdge || moveSig !== lastMpMoveSig || mpSendTimer >= 0.066) {
      mpSendTimer = 0;
      lastMpMoveSig = moveSig;
      const me = getLocalChicken();
      net.sendInput({
        ...input,
        ...mpEdges,
        px: Math.round(me.x * 100) / 100,
        py: Math.round(me.y * 100) / 100,
        pz: Math.round(me.z * 100) / 100,
        pyaw: Math.round(me.yaw * 100) / 100,
        pAnim: me.animState,
      });
      mpEdges = {
        jumpPressed: false,
        dashBurstPressed: false,
        interactPressed: false,
        attackPressed: false,
        buildCampPressed: false,
        submitPressed: false,
        bribePressed: false,
        cycleTimeOfDayPressed: false,
        orderPressed: null,
      };
    }

    net.interpolate(state, dt);
    computeLocalPromptMP();
    state.quest.progress = state.victory.military + state.victory.diplomaticAllies;
  } else {
    stepSimulation(state, input, dt);
    syncChickenVisuals();
  }

  for (const ev of state.events) {
    audio.handleEvent(ev);
    if (ev.type === 'PICKUP' || ev.type === 'FEED') {
      const col = ev.resourceType === 'GOLD_SEED' ? 0xffd747 : ev.resourceType === 'WOOD' ? 0xb5834a : ev.resourceType === 'STONE' ? 0xb4bec9 : 0xf5c842;
      world.spawnBurst(ev.x, ev.y, ev.z, col, 10, 4.2);
      if (ev.type === 'PICKUP') {
        world.spawnPickupFly(ev.x, ev.y + 0.3, ev.z, col);
        const icon = ev.resourceType === 'GOLD_SEED' ? '✨' : ev.resourceType === 'WOOD' ? '🪵' : ev.resourceType === 'STONE' ? '🪨' : '🌾';
        spawnFloatPop(ev.x, ev.y + 0.8, ev.z, `+${icon}`, ev.resourceType === 'GOLD_SEED' ? 'gold' : 'green');
      }
    } else if (ev.type === 'HIT') {
      world.spawnBurst(ev.x, ev.y, ev.z, 0xff6b5b, 10, 5.2);
      world.spawnFeatherBurst(ev.x, ev.y, ev.z, ev.accent === 'gold' ? 0xffdf78 : 0xfff0cc, ev.accent === 'gold' ? 14 : 9);
      camCtrl.addShake(ev.accent === 'gold' ? 0.55 : 0.3);
      if (!state.isMultiplayer && ev.value) hitstopTimer = ev.accent === 'gold' ? 0.042 : 0.026;
      if (ev.text) spawnFloatPop(ev.x, ev.y + 0.5, ev.z, ev.text, ev.accent ?? 'red');
    } else if (ev.type === 'DESERTION') {
      world.spawnBurst(ev.x, ev.y, ev.z, 0xff6b5b, 12, 5.2);
      world.spawnFeatherBurst(ev.x, ev.y, ev.z, 0xe8e0d0, 8);
    } else if (ev.type === 'DASH') {
      world.spawnFeatherBurst(ev.x, ev.y, ev.z, 0xfff6e0, 5);
    } else if (ev.type === 'DODGE') {
      spawnFloatPop(ev.x, ev.y, ev.z, ev.text ?? 'УКЛОНЕНИЕ!', 'blue');
    } else if (ev.type === 'HAWK_SCREECH') {
      camCtrl.addShake(0.42);
    } else if (ev.type === 'RECRUIT' || ev.type === 'TRADE') {
      world.spawnBurst(ev.x, ev.y, ev.z, 0xffe566, 16, 4.8);
    } else if (ev.type === 'EVOLVE' || ev.type === 'CAMP_FOUNDED' || ev.type === 'FORGE' || ev.type === 'VICTORY') {
      world.spawnBurst(ev.x, ev.y + 0.8, ev.z, 0xffdf59, 26, 6.2);
      if (ev.text) spawnFloatPop(ev.x, ev.y + 2.0, ev.z, ev.text, 'gold');
    } else if (ev.type === 'HATCH_COMPLETE') {
      world.spawnBurst(ev.x, ev.y, ev.z, 0xfff0b8, 22, 6.0);
    }
  }
  if (state.isMultiplayer) state.events.length = 0;

  const isStrat = camCtrl.mode === 'STRATEGIST';
  for (const c of state.chickens) {
    const vis = chickenVisuals.get(c.id);
    if (vis) {
      vis.root.visible = !(state.phase === 'HATCHING' && c.id === state.localPlayerId);
      updateChickenVisual(vis, c, state.elapsed, isStrat);
    }
  }

  const player = getLocalChicken();
  const shadowFocus = camCtrl.getShadowFocus(player);

  camCtrl.update(state, player, dt, false);
  world.update(state, dt, shadowFocus.x, shadowFocus.z);

  promptScreen.visible = false;
  if (state.activePrompt && state.phase === 'PLAYING' && !modalOpen) {
    projVec.set(state.activePrompt.x, state.activePrompt.y, state.activePrompt.z);
    projVec.project(camCtrl.camera);
    if (projVec.z >= -1 && projVec.z <= 1) {
      const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight;
      if (sx > 60 && sx < window.innerWidth - 60 && sy > 50 && sy < window.innerHeight - 50) {
        promptScreen.visible = true;
        promptScreen.x = sx;
        promptScreen.y = sy;
      }
    }
  }

  // Update pooled floating combat/pickup popups via GPU translate3d
  for (let i = 0; i < floatPops.length; i++) {
    const p = floatPops[i];
    if (!p.active) continue;
    p.age += dt;
    if (p.age >= p.maxAge) {
      p.active = false;
      p.el.style.opacity = '0';
      continue;
    }
    p.y += p.vy * dt;
    p.vy *= Math.max(0, 1 - dt * 2.1);
    projVec.set(p.x, p.y, p.z);
    projVec.project(camCtrl.camera);
    if (projVec.z >= -1 && projVec.z <= 1) {
      const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight;
      const fade = 1 - Math.pow(p.age / p.maxAge, 2);
      p.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      p.el.style.opacity = fade.toFixed(2);
    } else {
      p.el.style.opacity = '0';
    }
  }

  hud.update(state, camCtrl.mode === 'STRATEGIST' ? camCtrl.stratYaw : camCtrl.actionYaw, promptScreen, true);
  renderer.render(scene, camCtrl.camera);
}

requestAnimationFrame(frame);
