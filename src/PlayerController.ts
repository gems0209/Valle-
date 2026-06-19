import * as THREE from 'three';
import { WORLD } from './config';
import { clamp, damp, dampAngle, lerp } from './utils/math';
import { PlayerState } from './types';
import type { PlayerSnapshot } from './types';
import type { Environment } from './Environment';
import type { WaterSystem } from './WaterSystem';

const SPEED: Record<PlayerState, number> = {
  [PlayerState.Walking]: 3.6,
  [PlayerState.Wading]: 1.6,
  [PlayerState.Swimming]: 2.0,
  [PlayerState.Floating]: 0,
};

/** Reads the keyboard into a normalized intent vector. */
class Input {
  private readonly keys = new Set<string>();
  readonly move = new THREE.Vector2(); // x = strafe, y = forward
  active = false;

  constructor() {
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  poll(): void {
    let x = 0;
    let y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    this.move.set(x, y);
    this.active = this.move.lengthSq() > 0;
    if (this.active) this.move.normalize();
  }
}

export class PlayerController {
  readonly root = new THREE.Group();
  private readonly model = new THREE.Group();
  private readonly input = new Input();

  // Character rig: joint pivots, populated by buildModel().
  private hips!: THREE.Group;
  private head!: THREE.Group;
  private shoulderL!: THREE.Group;
  private shoulderR!: THREE.Group;
  private elbowL!: THREE.Group;
  private elbowR!: THREE.Group;
  private hipL!: THREE.Group;
  private hipR!: THREE.Group;
  private kneeL!: THREE.Group;
  private kneeR!: THREE.Group;
  private limbPhase = 0;
  private breathe = 0;

  private readonly velocity = new THREE.Vector3();
  state = PlayerState.Walking;
  heading = Math.PI; // face the sea (-Z) at spawn
  private headingTarget = Math.PI;
  private idleInWater = 0;
  private prone = 0; // 0 upright, 1 lying (float)
  private lean = 0; // forward swim lean
  private walkPhase = 0;
  private moveHeldTime = 0; // how long movement has been held (drives run)
  private runFactor = 0; // 0 walk -> 1 run
  private groundHeight = 0;
  private waterDepth = 0;

  private readonly snapshot: PlayerSnapshot;

  // scratch
  private readonly camFwd = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(
    scene: THREE.Scene,
    private readonly env: Environment,
    private readonly water: WaterSystem,
    private readonly camera: THREE.PerspectiveCamera,
  ) {
    this.buildModel();
    this.root.position.copy(env.spawnPoint);
    this.root.add(this.model);
    scene.add(this.root);

    this.snapshot = {
      position: this.root.position,
      focus: new THREE.Vector3(),
      state: this.state,
      speed: 0,
      speed01: 0,
      heading: this.heading,
      groundHeight: env.spawnPoint.y,
      waterDepth: 0,
      submerged: false,
    };
  }

  // ---------------------------------------------------------------- model

  private buildModel(): void {
    const skin = new THREE.MeshStandardMaterial({ color: 0xe0aa84, roughness: 0.72 });
    const shirt = new THREE.MeshStandardMaterial({ color: 0x42707f, roughness: 0.62 });
    const shorts = new THREE.MeshStandardMaterial({ color: 0xe6dbc4, roughness: 0.78 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x37271c, roughness: 0.55 });

    const seg = (mat: THREE.Material, r: number, len: number): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 5, 12), mat);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    // Hips: the root of the rig. Tuned so the feet sit ~0 (root = ground).
    this.hips = new THREE.Group();
    this.hips.position.y = 0.76;
    this.model.add(this.hips);

    const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.1, 5, 12), shorts);
    pelvis.rotation.z = Math.PI / 2;
    pelvis.castShadow = true;
    this.hips.add(pelvis);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.4, 6, 14), shirt);
    torso.position.y = 0.3;
    torso.scale.set(1.15, 1, 0.78); // broader shoulders, flatter chest
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.hips.add(torso);

    // Head
    this.head = new THREE.Group();
    this.head.position.y = 0.6;
    this.hips.add(this.head);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.1, 8), skin);
    neck.castShadow = true;
    this.head.add(neck);
    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.155, 20, 16), skin);
    headMesh.position.y = 0.15;
    headMesh.scale.set(0.95, 1.05, 1);
    headMesh.castShadow = true;
    this.head.add(headMesh);
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.162, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.6),
      hairMat,
    );
    hair.position.y = 0.16;
    hair.scale.set(0.98, 1.1, 1.02);
    hair.castShadow = true;
    this.head.add(hair);

    const makeArm = (side: number): { shoulder: THREE.Group; elbow: THREE.Group } => {
      const shoulder = new THREE.Group();
      shoulder.position.set(0.24 * side, 0.48, 0);
      this.hips.add(shoulder);
      const upper = seg(shirt, 0.058, 0.18);
      upper.position.y = -0.12;
      shoulder.add(upper);
      const elbow = new THREE.Group();
      elbow.position.y = -0.24;
      shoulder.add(elbow);
      const fore = seg(skin, 0.05, 0.18);
      fore.position.y = -0.12;
      elbow.add(fore);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), skin);
      hand.position.y = -0.25;
      hand.scale.set(1, 1.2, 0.7);
      hand.castShadow = true;
      elbow.add(hand);
      return { shoulder, elbow };
    };
    const aL = makeArm(-1);
    const aR = makeArm(1);
    this.shoulderL = aL.shoulder;
    this.elbowL = aL.elbow;
    this.shoulderR = aR.shoulder;
    this.elbowR = aR.elbow;

    const makeLeg = (side: number): { hip: THREE.Group; knee: THREE.Group } => {
      const hip = new THREE.Group();
      hip.position.set(0.1 * side, -0.04, 0);
      this.hips.add(hip);
      const thigh = seg(shorts, 0.082, 0.24);
      thigh.position.y = -0.16;
      hip.add(thigh);
      const knee = new THREE.Group();
      knee.position.y = -0.34;
      hip.add(knee);
      const shin = seg(skin, 0.066, 0.24);
      shin.position.y = -0.16;
      knee.add(shin);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.23), skin);
      foot.position.set(0, -0.33, 0.06);
      foot.castShadow = true;
      knee.add(foot);
      return { hip, knee };
    };
    const lL = makeLeg(-1);
    const lR = makeLeg(1);
    this.hipL = lL.hip;
    this.kneeL = lL.knee;
    this.hipR = lR.hip;
    this.kneeR = lR.knee;
  }

  /**
   * Procedural limb animation driven by the locomotion state — arm/leg swing
   * while walking, a breaststroke while swimming, arms splayed out while
   * floating, and quiet breathing when idle. All eased so transitions read
   * smoothly.
   */
  private animateLimbs(dt: number, speed: number): void {
    const onLand = this.state === PlayerState.Walking || this.state === PlayerState.Wading;
    const moving = onLand && speed > 0.3;
    const t = performance.now() * 0.001;
    this.breathe += dt;

    let shXL = 0, shXR = 0, shZL = 0, shZR = 0, elL = 0.12, elR = 0.12;
    let hipXL = 0, hipXR = 0, knL = 0, knR = 0;

    if (this.state === PlayerState.Floating) {
      // Supine, arms open to the sides, lazy sway.
      const s = Math.sin(t * 1.1);
      shZL = 1.25 + s * 0.08;
      shZR = -1.25 - s * 0.08;
      shXL = 0.1 + s * 0.06;
      shXR = 0.1 - s * 0.06;
      elL = elR = 0.25;
      hipXL = 0.16;
      hipXR = -0.16;
    } else if (this.state === PlayerState.Swimming) {
      this.limbPhase += dt * 3.2;
      const p = this.limbPhase;
      shXL = -1.0 + Math.sin(p) * 0.6;
      shXR = -1.0 + Math.sin(p + 0.4) * 0.6;
      shZL = 0.45;
      shZR = -0.45;
      elL = elR = 0.7 + Math.sin(p) * 0.3;
      hipXL = Math.sin(p * 2) * 0.35;
      hipXR = -Math.sin(p * 2) * 0.35;
      knL = knR = 0.3;
    } else if (moving) {
      this.limbPhase += speed * dt * 2.6;
      const amt = Math.min(1, speed / 3.2);
      const a = Math.sin(this.limbPhase) * 0.6 * amt;
      const b = Math.sin(this.limbPhase + Math.PI) * 0.6 * amt;
      shXL = a;
      shXR = b;
      hipXL = b * 1.05;
      hipXR = a * 1.05;
      knL = Math.max(0, -Math.sin(this.limbPhase)) * 0.8 * amt;
      knR = Math.max(0, -Math.sin(this.limbPhase + Math.PI)) * 0.8 * amt;
      elL = elR = 0.25 + amt * 0.2;
    } else {
      // Idle breathing: tiny arm sway.
      const s = Math.sin(this.breathe * 1.4) * 0.04;
      shXL = s;
      shXR = -s;
    }

    const k = 1 - Math.exp(-11 * dt);
    const ease = (g: THREE.Group, x: number, z = 0) => {
      g.rotation.x += (x - g.rotation.x) * k;
      g.rotation.z += (z - g.rotation.z) * k;
    };
    ease(this.shoulderL, shXL, shZL);
    ease(this.shoulderR, shXR, shZR);
    ease(this.elbowL, elL);
    ease(this.elbowR, elR);
    ease(this.hipL, hipXL);
    ease(this.hipR, hipXR);
    ease(this.kneeL, knL);
    ease(this.kneeR, knR);
  }

  // ---------------------------------------------------------------- update

  update(dt: number): void {
    this.input.poll();

    // Movement basis from the camera, flattened to the ground plane.
    this.camera.getWorldDirection(this.camFwd);
    this.camFwd.y = 0;
    if (this.camFwd.lengthSq() < 1e-5) this.camFwd.set(0, 0, -1);
    this.camFwd.normalize();
    this.camRight.crossVectors(this.camFwd, this.up).normalize();

    // Walking eases into a run after sustained movement on land.
    if (this.state === PlayerState.Walking && this.input.active) this.moveHeldTime += dt;
    else this.moveHeldTime = Math.max(0, this.moveHeldTime - dt * 2.5);
    this.runFactor = clamp((this.moveHeldTime - 1.4) / 1.6, 0, 1);
    const maxSpeed =
      this.state === PlayerState.Walking ? lerp(3.6, 6.6, this.runFactor) : SPEED[this.state];
    this.desired
      .copy(this.camFwd)
      .multiplyScalar(this.input.move.y)
      .addScaledVector(this.camRight, this.input.move.x);
    if (this.desired.lengthSq() > 1e-6) this.desired.normalize();
    this.desired.multiplyScalar(maxSpeed);

    // Water has more inertia than sand.
    const inWater = this.state === PlayerState.Swimming || this.state === PlayerState.Wading;
    const accel = inWater ? 4 : 11;
    this.velocity.x = damp(this.velocity.x, this.desired.x, accel, dt);
    this.velocity.z = damp(this.velocity.z, this.desired.z, accel, dt);

    this.root.position.x += this.velocity.x * dt;
    this.root.position.z += this.velocity.z * dt;

    // Stay on the patch.
    const lim = WORLD.size / 2 - 6;
    this.root.position.x = clamp(this.root.position.x, -lim, lim);
    this.root.position.z = clamp(this.root.position.z, -80, lim);

    // Sample ground & water under the new position.
    const x = this.root.position.x;
    const z = this.root.position.z;
    this.groundHeight = this.env.getHeightAt(x, z);
    this.waterDepth = Math.max(0, this.water.level - this.groundHeight);
    const speed = Math.hypot(this.velocity.x, this.velocity.z);

    this.updateState(dt, speed);
    this.updatePose(dt, speed);
    this.writeSnapshot(speed);
  }

  private updateState(dt: number, speed: number): void {
    const moving = this.input.active || speed > 0.3;

    if (this.waterDepth < 0.05) {
      this.state = PlayerState.Walking;
      this.idleInWater = 0;
    } else if (this.waterDepth <= WORLD.wadeDepth) {
      this.state = PlayerState.Wading;
      this.idleInWater = 0;
    } else {
      // Deep water: swim while moving, settle into a float when still.
      if (moving) {
        this.idleInWater = 0;
        this.state = PlayerState.Swimming;
      } else {
        this.idleInWater += dt;
        this.state =
          this.idleInWater > WORLD.floatIdleDelay ? PlayerState.Floating : PlayerState.Swimming;
      }
    }
  }

  private updatePose(dt: number, speed: number): void {
    const level = this.water.level;
    const waveH = this.water.getWaterHeightAt(this.root.position.x, this.root.position.z) - level;

    let targetY: number;
    let yLambda: number;
    let targetProne = 0;
    let targetLean = 0;

    switch (this.state) {
      case PlayerState.Walking:
      case PlayerState.Wading:
        targetY = this.groundHeight;
        yLambda = 13;
        break;
      case PlayerState.Swimming:
        // Ride the surface, but never sink below the seabed in shallow swims.
        targetY = Math.max(this.groundHeight + 0.18, level - WORLD.swimSink + waveH * 0.5);
        yLambda = 4;
        targetLean = 0.6;
        break;
      case PlayerState.Floating:
      default:
        targetY = Math.max(this.groundHeight + 0.12, level - WORLD.floatSink + waveH);
        yLambda = 3;
        targetProne = 1;
        break;
    }

    this.root.position.y = damp(this.root.position.y, targetY, yLambda, dt);
    this.prone = damp(this.prone, targetProne, 4, dt);
    this.lean = damp(this.lean, targetLean, 5, dt);

    // Heading: face travel direction, or drift slowly while floating.
    if (this.state === PlayerState.Floating) {
      this.headingTarget += 0.12 * dt; // lazy spin under the sun
    } else if (this.input.active && speed > 0.25) {
      this.headingTarget = Math.atan2(this.velocity.x, this.velocity.z);
    }
    this.heading = dampAngle(this.heading, this.headingTarget, 7, dt);
    this.root.rotation.y = this.heading;

    // Body pose: upright -> forward lean (swim/run) -> lying on the back (float).
    const runLean = this.state === PlayerState.Walking ? this.runFactor * 0.2 : 0;
    const proneAngle = -Math.PI / 2 + 0.14; // head slightly up
    this.model.rotation.x = THREE.MathUtils.lerp(-this.lean - runLean, proneAngle, this.prone);

    // Gait bob on land; gentle sway in water.
    if ((this.state === PlayerState.Walking || this.state === PlayerState.Wading) && speed > 0.3) {
      this.walkPhase += speed * dt * 2.4;
      this.model.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.05 * Math.min(1, speed / 3);
      this.model.rotation.z = Math.sin(this.walkPhase) * 0.04;
    } else {
      this.model.position.y = damp(this.model.position.y, 0, 6, dt);
      this.model.rotation.z = damp(this.model.rotation.z, 0, 6, dt);
    }

    this.animateLimbs(dt, speed);
  }

  private writeSnapshot(speed: number): void {
    const s = this.snapshot;
    s.state = this.state;
    s.speed = speed;
    s.speed01 = clamp(speed / SPEED[PlayerState.Walking], 0, 1);
    s.heading = this.heading;
    s.groundHeight = this.groundHeight;
    s.waterDepth = this.waterDepth;
    s.submerged = this.state === PlayerState.Swimming || this.state === PlayerState.Floating;

    // Camera focus: head height normally, lower & near the surface when floating.
    const headY = this.state === PlayerState.Floating ? this.root.position.y + 0.5 : this.root.position.y + 1.4;
    s.focus.set(this.root.position.x, headY, this.root.position.z);
  }

  getSnapshot(): PlayerSnapshot {
    return this.snapshot;
  }
}
