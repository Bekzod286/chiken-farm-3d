// Dual Camera Controller:
// - ACTION (3rd-person behind protagonist, mouse drag orbit, panoramic alpine horizon)
// - STRATEGIST (~50° overhead civilization camera with smooth panning & valley view)
// Switch smoothly via [V] or mouse wheel threshold.

import * as THREE from 'three';
import type { CameraMode, ChickenEntity, WorldState } from '../core/state';
import { NEST_SPAWN_POS, getTerrainHeight } from '../world/terrain';

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'ACTION';

  public actionYaw = 0.08; // Facing North (-Z) right toward the barn, wheat field & Matterhorn!
  public actionPitch = 0.06;
  public actionDistance = 8.0;

  public stratFocusX = 0;
  public stratFocusZ = -4;
  public stratDistance = 68;
  public stratYaw = 0.08;
  public stratPitch = 0.87; // ~50 degrees overhead angle

  private readonly currentPos = new THREE.Vector3(0, 4.5, 22);
  private readonly currentLook = new THREE.Vector3(0, 3.2, 16);
  private readonly targetPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();
  private readonly shadowFocus = { x: 0, z: 0 };
  private shakeIntensity = 0;
  private shakeTime = 0;
  private wasHatching = true;

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(0.95, Math.max(this.shakeIntensity, amount));
  }

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(54, aspect, 0.2, 650);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  public toggleMode(player: ChickenEntity): CameraMode {
    if (this.mode === 'ACTION') {
      this.mode = 'STRATEGIST';
      this.stratFocusX = player.x;
      this.stratFocusZ = player.z - 8;
      this.stratDistance = 66;
    } else {
      this.mode = 'ACTION';
      this.actionDistance = 9.2;
    }
    return this.mode;
  }

  public handleDrag(dx: number, dy: number): void {
    if (this.mode === 'ACTION') {
      this.actionYaw -= dx * 0.0055;
      this.actionPitch = THREE.MathUtils.clamp(this.actionPitch + dy * 0.0045, -0.06, 0.72);
    } else {
      const panSpeed = this.stratDistance * 0.0018;
      const rightX = Math.cos(this.stratYaw);
      const rightZ = -Math.sin(this.stratYaw);
      const fwdX = -Math.sin(this.stratYaw);
      const fwdZ = -Math.cos(this.stratYaw);
      this.stratFocusX = THREE.MathUtils.clamp(
        this.stratFocusX - dx * rightX * panSpeed + dy * fwdX * panSpeed,
        -95,
        95,
      );
      this.stratFocusZ = THREE.MathUtils.clamp(
        this.stratFocusZ - dx * rightZ * panSpeed + dy * fwdZ * panSpeed,
        -95,
        95,
      );
    }
  }

  public handleWheel(deltaY: number, player: ChickenEntity): CameraMode {
    const dir = Math.sign(deltaY);
    if (this.mode === 'ACTION') {
      this.actionDistance += dir * 1.4;
      if (this.actionDistance > 15.2) {
        this.mode = 'STRATEGIST';
        this.stratFocusX = player.x;
        this.stratFocusZ = player.z - 8;
        this.stratDistance = 52;
      } else {
        this.actionDistance = Math.max(6.0, this.actionDistance);
      }
    } else {
      this.stratDistance += dir * 6.0;
      if (this.stratDistance < 38) {
        this.mode = 'ACTION';
        this.actionDistance = 12.2;
      } else {
        this.stratDistance = Math.min(115, this.stratDistance);
      }
    }
    return this.mode;
  }

  public panStrategist(moveForward: number, moveRight: number, dt: number): void {
    if (this.mode !== 'STRATEGIST') return;
    const speed = 44 * dt * (this.stratDistance / 68);
    const rightX = Math.cos(this.stratYaw);
    const rightZ = -Math.sin(this.stratYaw);
    const fwdX = -Math.sin(this.stratYaw);
    const fwdZ = -Math.cos(this.stratYaw);
    this.stratFocusX = THREE.MathUtils.clamp(
      this.stratFocusX + (fwdX * moveForward + rightX * moveRight) * speed,
      -95,
      95,
    );
    this.stratFocusZ = THREE.MathUtils.clamp(
      this.stratFocusZ + (fwdZ * moveForward + rightZ * moveRight) * speed,
      -95,
      95,
    );
  }

  public getShadowFocus(player: ChickenEntity): { x: number; z: number } {
    if (this.mode === 'STRATEGIST') {
      this.shadowFocus.x = this.stratFocusX;
      this.shadowFocus.z = this.stratFocusZ;
    } else {
      this.shadowFocus.x = player.x;
      this.shadowFocus.z = player.z;
    }
    return this.shadowFocus;
  }

  public update(state: WorldState, player: ChickenEntity, dt: number, isMenuPanorama = false): void {
    if (isMenuPanorama) {
      // Breathtaking slow rotating 3D Swiss Alps panorama behind Start Menu / Lobby!
      const angle = state.elapsed * 0.095 + 0.15;
      const dist = 62;
      this.camera.position.set(Math.sin(angle) * dist, 24, Math.cos(angle) * dist - 4);
      this.camera.lookAt(-6, 12, -26);
      this.currentPos.copy(this.camera.position);
      this.currentLook.set(-6, 12, -26);
      return;
    }

    if (state.phase === 'HATCHING') {
      const ny = getTerrainHeight(NEST_SPAWN_POS.x, NEST_SPAWN_POS.z);
      const jitter = state.hatchCrackPulse * 0.14;
      // Camera sits cleanly inside the glowing eggshell facing the cracked shell wall ahead (-Z)!
      this.targetPos.set(
        NEST_SPAWN_POS.x + Math.sin(state.elapsed * 32) * jitter,
        ny + 1.05 + Math.cos(state.elapsed * 26) * jitter * 0.7,
        NEST_SPAWN_POS.z + 0.9,
      );
      this.targetLook.set(NEST_SPAWN_POS.x, ny + 1.05, NEST_SPAWN_POS.z - 2.0);
      this.currentPos.lerp(this.targetPos, Math.min(1, dt * 12));
      this.currentLook.lerp(this.targetLook, Math.min(1, dt * 12));
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.currentLook);
      this.wasHatching = true;
      return;
    }

    if (this.wasHatching) {
      this.wasHatching = false;
      // Dramatic smooth pullback revealing the golden valley, barn, blue sky & Matterhorn!
      this.actionYaw = 0.06;
      this.actionPitch = 0.04;
      this.actionDistance = 7.8;
    }

    if (this.mode === 'ACTION') {
      const cosP = Math.cos(this.actionPitch);
      const sinP = Math.sin(this.actionPitch);
      const offX = Math.sin(this.actionYaw) * cosP * this.actionDistance;
      const offZ = Math.cos(this.actionYaw) * cosP * this.actionDistance;
      const offY = sinP * this.actionDistance + 1.55;

      let cx = player.x + offX;
      let cz = player.z + offZ;
      let cy = player.y + offY;
      const terrainFloor = getTerrainHeight(cx, cz) + 1.25;
      if (cy < terrainFloor) cy = terrainFloor;

      this.targetPos.set(cx, cy, cz);
      // Look gently upward across the protagonist toward the Matterhorn summit & Swiss sky!
      this.targetLook.set(
        player.x - Math.sin(this.actionYaw) * 14,
        player.y + 3.25,
        player.z - Math.cos(this.actionYaw) * 14,
      );
    } else {
      const cosP = Math.cos(this.stratPitch);
      const sinP = Math.sin(this.stratPitch);
      const cx = this.stratFocusX + Math.sin(this.stratYaw) * cosP * this.stratDistance;
      const cz = this.stratFocusZ + Math.cos(this.stratYaw) * cosP * this.stratDistance;
      const groundY = getTerrainHeight(this.stratFocusX, this.stratFocusZ);
      const cy = groundY + sinP * this.stratDistance;

      this.targetPos.set(cx, cy, cz);
      this.targetLook.set(this.stratFocusX, groundY + 1.0, this.stratFocusZ);
    }

    const smooth = this.mode === 'STRATEGIST' ? 11.5 : 13.8;
    const damp = 1 - Math.exp(-smooth * dt);
    this.currentPos.lerp(this.targetPos, damp);
    this.currentLook.lerp(this.targetLook, damp);
    this.camera.position.copy(this.currentPos);

    if (this.shakeIntensity > 0.005) {
      this.shakeTime += dt * 42;
      this.camera.position.x += Math.sin(this.shakeTime * 1.7) * this.shakeIntensity * 0.45;
      this.camera.position.y += Math.cos(this.shakeTime * 2.3) * this.shakeIntensity * 0.35;
      this.shakeIntensity *= Math.exp(-15 * dt);
    } else {
      this.shakeIntensity = 0;
    }

    this.camera.lookAt(this.currentLook);
  }
}
