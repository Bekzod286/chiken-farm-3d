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
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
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

// Input state (edge triggers OR-accumulated between 20 Hz MP sends!)
const keys = new Set<string>();
let jumpQueued = false;
let interactQueued = false;
let attackQueued = false;
let buildCampQueued = false;
let submitQueued = false;
let bribeQueued = false;
let skipHatchQueued = false;
let cycleTimeQueued = false;
let orderQueued: FlockOrder | null = null;
let isDragging = false;
let dragMoved = false;
let lastMouseX = 0;
let lastMouseY = 0;

// MP accumulated edges sent immediately on action/direction change or steady 20 Hz
let mpSendTimer = 0;
let lastMpMoveSig = '';
let mpEdges = {
  jumpPressed: false,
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

window.addEventListener('keydown', (e) => {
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
    if (code === 'Space') jumpQueued = true;
    else if (code === 'KeyE') interactQueued = true;
    else if (code === 'KeyF') attackQueued = true;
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
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  fpsFrames++;
  if (now - fpsLastTime >= 1000) {
    (window as unknown as { __FPS__: number }).__FPS__ = fpsFrames;
    fpsFrames = 0;
    fpsLastTime = now;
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

  const input: InputSnapshot = {
    moveForward: modalOpen ? 0 : moveForward,
    moveRight: modalOpen ? 0 : moveRight,
    cameraYaw: camCtrl.actionYaw,
    cameraMode: camCtrl.mode,
    dashHeld: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    jumpPressed: jumpQueued && !modalOpen,
    interactPressed: interactQueued && !modalOpen,
    attackPressed: attackQueued && !modalOpen,
    buildCampPressed: buildCampQueued,
    submitPressed: submitQueued && !modalOpen,
    bribePressed: bribeQueued && !modalOpen,
    skipHatchPressed: skipHatchQueued,
    cycleTimeOfDayPressed: cycleTimeQueued && !modalOpen,
    orderPressed: modalOpen ? null : orderQueued,
  };

  jumpQueued = false;
  interactQueued = false;
  attackQueued = false;
  buildCampQueued = false;
  submitQueued = false;
  bribeQueued = false;
  skipHatchQueued = false;
  cycleTimeQueued = false;
  orderQueued = null;

  if (state.isMultiplayer) {
    // Instant local client prediction for 0ms movement feel
    net.predictLocalPlayer(state, input, dt);

    // Accumulate edge triggers & dispatch immediately on edge/direction change or steady 20 Hz
    mpEdges.jumpPressed ||= input.jumpPressed;
    mpEdges.interactPressed ||= input.interactPressed;
    mpEdges.attackPressed ||= input.attackPressed;
    mpEdges.buildCampPressed ||= input.buildCampPressed;
    mpEdges.submitPressed ||= !!input.submitPressed;
    mpEdges.bribePressed ||= !!input.bribePressed;
    mpEdges.cycleTimeOfDayPressed ||= !!input.cycleTimeOfDayPressed;
    if (input.orderPressed) mpEdges.orderPressed = input.orderPressed;

    const hasEdge =
      mpEdges.jumpPressed ||
      mpEdges.interactPressed ||
      mpEdges.attackPressed ||
      mpEdges.buildCampPressed ||
      mpEdges.submitPressed ||
      mpEdges.bribePressed ||
      mpEdges.cycleTimeOfDayPressed ||
      mpEdges.orderPressed !== null;
    const moveSig = `${input.moveForward},${input.moveRight},${input.dashHeld ? 1 : 0},${input.cameraMode}`;

    mpSendTimer += dt;
    if (hasEdge || moveSig !== lastMpMoveSig || mpSendTimer >= 0.05) {
      mpSendTimer = 0;
      lastMpMoveSig = moveSig;
      net.sendInput({ ...input, ...mpEdges });
      mpEdges = {
        jumpPressed: false,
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
      world.spawnBurst(ev.x, ev.y, ev.z, 0xf5c842, 12, 4.2);
    } else if (ev.type === 'HIT' || ev.type === 'DESERTION') {
      world.spawnBurst(ev.x, ev.y, ev.z, 0xff6b5b, 12, 5.2);
    } else if (ev.type === 'RECRUIT' || ev.type === 'TRADE') {
      world.spawnBurst(ev.x, ev.y, ev.z, 0xffe566, 16, 4.8);
    } else if (ev.type === 'EVOLVE' || ev.type === 'CAMP_FOUNDED' || ev.type === 'FORGE' || ev.type === 'VICTORY') {
      world.spawnBurst(ev.x, ev.y + 0.8, ev.z, 0xffdf59, 26, 6.2);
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

  let promptScreen = { visible: false, x: 0, y: 0 };
  if (state.activePrompt && state.phase === 'PLAYING' && !modalOpen) {
    projVec.set(state.activePrompt.x, state.activePrompt.y, state.activePrompt.z);
    projVec.project(camCtrl.camera);
    if (projVec.z >= -1 && projVec.z <= 1) {
      const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight;
      if (sx > 60 && sx < window.innerWidth - 60 && sy > 50 && sy < window.innerHeight - 50) {
        promptScreen = { visible: true, x: sx, y: sy };
      }
    }
  }

  hud.update(state, camCtrl.mode === 'STRATEGIST' ? camCtrl.stratYaw : camCtrl.actionYaw, promptScreen, true);
  renderer.render(scene, camCtrl.camera);
}

requestAnimationFrame(frame);
