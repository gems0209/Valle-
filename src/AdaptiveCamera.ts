import * as THREE from 'three';
import { clamp, damp, dampAngle, dampVec3, lerp } from './utils/math';
import { PlayerState } from './types';
import type { PlayerController } from './PlayerController';
import type { Environment } from './Environment';

/**
 * The cinematic, mostly-automatic camera — the signature of Messenger by Abeto.
 *
 *  - While the player moves, it trails smoothly behind, framing the walk.
 *  - When the player slows or stops, it eases in (zoom) and slowly orbits.
 *  - While floating, it drops low to the water, looks up toward the sun and
 *    drifts cinematically.
 *
 * A pointer drag temporarily hands control to the user; it re-centers itself a
 * couple of seconds after they let go.
 */
export class AdaptiveCamera {
  private yaw: number;
  private pitch = 0.36;
  private distance = 7.2;
  private fov = 52;

  private readonly focus = new THREE.Vector3();
  private idleFactor = 0; // 0 moving -> 1 still
  private floatFactor = 0;
  private distanceMul = 1;

  private dragging = false;
  private manualTimer = 0;
  private lastPointer = new THREE.Vector2();

  private readonly orbitSpeed = 0.18;

  // scratch
  private readonly tmpFocus = new THREE.Vector3();
  private readonly headingDir = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly player: PlayerController,
    private readonly env: Environment,
    dom: HTMLElement,
  ) {
    const snap = player.getSnapshot();
    this.yaw = snap.heading + Math.PI;
    this.focus.copy(snap.focus);
    this.bindPointer(dom);
  }

  private bindPointer(dom: HTMLElement): void {
    dom.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastPointer.set(e.clientX, e.clientY);
    });
    window.addEventListener('pointerup', () => {
      this.dragging = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer.set(e.clientX, e.clientY);
      this.yaw -= dx * 0.005;
      this.pitch = clamp(this.pitch + dy * 0.005, 0.05, 1.25);
      this.manualTimer = 2.5;
    });
    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.distanceMul = clamp(this.distanceMul + e.deltaY * 0.0012, 0.6, 1.9);
      },
      { passive: false },
    );
  }

  update(dt: number): void {
    const snap = this.player.getSnapshot();
    const moving = snap.speed01 > 0.12;

    this.idleFactor = damp(this.idleFactor, moving ? 0 : 1, 1.6, dt);
    this.floatFactor = damp(this.floatFactor, snap.state === PlayerState.Floating ? 1 : 0, 2.2, dt);
    if (this.manualTimer > 0) this.manualTimer -= dt;
    const manual = this.manualTimer > 0;

    // --- distance / pitch / fov targets, blended across the three moods ----
    const moveDist = 7.6;
    const idleDist = 5.1;
    const floatDist = 5.8;
    let targetDist = lerp(moveDist, idleDist, this.idleFactor);
    targetDist = lerp(targetDist, floatDist, this.floatFactor);
    targetDist *= this.distanceMul;

    const movePitch = 0.34;
    const idlePitch = 0.44;
    const floatPitch = 0.12;
    let targetPitch = lerp(movePitch, idlePitch, this.idleFactor);
    targetPitch = lerp(targetPitch, floatPitch, this.floatFactor);

    let targetFov = lerp(53, 48, this.idleFactor);
    targetFov = lerp(targetFov, 56, this.floatFactor);

    this.distance = damp(this.distance, targetDist, 3, dt);
    if (!manual) this.pitch = damp(this.pitch, targetPitch, 2.5, dt);
    this.fov = damp(this.fov, targetFov, 3, dt);

    // --- yaw: recenter behind when moving, slow orbit when idle/floating ----
    if (!manual) {
      const recenter = (1 - this.idleFactor) * (1 - this.floatFactor);
      const desiredYaw = snap.heading + Math.PI;
      this.yaw = dampAngle(this.yaw, desiredYaw, recenter * 3.6, dt);
      const orbit = Math.max(this.idleFactor, this.floatFactor);
      this.yaw += this.orbitSpeed * orbit * dt;
    }

    // --- focus: follow the head, lead slightly in the direction of travel ----
    this.headingDir.set(Math.sin(snap.heading), 0, Math.cos(snap.heading));
    this.tmpFocus.copy(snap.focus).addScaledVector(this.headingDir, snap.speed01 * 1.2);
    const focusLambda = lerp(5, 8, snap.speed01);
    dampVec3(this.focus, this.tmpFocus, focusLambda, dt);

    // --- resolve camera transform ----
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const px = this.focus.x + Math.sin(this.yaw) * cp * this.distance;
    const pz = this.focus.z + Math.cos(this.yaw) * cp * this.distance;
    let py = this.focus.y + sp * this.distance;

    // Don't clip into the dunes.
    const groundClear = this.env.getHeightAt(px, pz) + 0.6;
    py = Math.max(py, groundClear);

    this.camera.position.set(px, py, pz);

    // Look at the body; tilt the gaze upward while floating to reveal the sky.
    const lookUp = 0.2 + this.floatFactor * 0.8;
    this.camera.lookAt(this.focus.x, this.focus.y + lookUp, this.focus.z);

    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
