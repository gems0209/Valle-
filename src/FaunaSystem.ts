import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { dampAngle } from './utils/math';
import { mulberry32 } from './utils/noise';
import type { Environment } from './Environment';

/** Model forward-axis offsets (tweak if a species walks/flies backwards). */
const FOX_YAW = Math.PI; // Khronos Fox faces -Z
const BIRD_YAW = Math.PI / 2; // three.js birds face +X

interface BirdNPC {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  baseY: number;
  ang: number;
  angSpeed: number;
}

interface FoxNPC {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<'survey' | 'walk' | 'run', THREE.AnimationAction>;
  state: 'survey' | 'walk' | 'run';
  timer: number;
  target: THREE.Vector3;
  heading: number;
}

/**
 * Real CC0 animated GLTF creatures wandering as NPCs: foxes roaming the
 * back-beach (skeletal Survey/Walk/Run) and gulls — morph-animated birds —
 * wheeling over the bay. Loaded asynchronously; the rest of the scene runs
 * while they stream in.
 */
export class FaunaSystem {
  private readonly birds: BirdNPC[] = [];
  private readonly foxes: FoxNPC[] = [];
  private readonly rnd = mulberry32(8675);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly env: Environment,
  ) {
    void this.load();
  }

  private async load(): Promise<void> {
    const loader = new GLTFLoader();
    try {
      const [fox, stork, flamingo, parrot] = await Promise.all([
        loader.loadAsync('/models/Fox.glb'),
        loader.loadAsync('/models/Stork.glb'),
        loader.loadAsync('/models/Flamingo.glb'),
        loader.loadAsync('/models/Parrot.glb'),
      ]);
      this.spawnFoxes(fox, 5);
      this.spawnBirds(stork, 4, 2.1, 16);
      this.spawnBirds(flamingo, 3, 2.4, 22);
      this.spawnBirds(parrot, 2, 1.2, 11);
    } catch (err) {
      console.warn('FaunaSystem: failed to load creature models', err);
    }
  }

  // ---------------------------------------------------------------- helpers

  private normalizeScale(obj: THREE.Object3D, targetMax: number): number {
    const box = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3();
    box.getSize(size);
    return targetMax / Math.max(size.x, size.y, size.z, 1e-3);
  }

  private enableShadows(obj: THREE.Object3D): void {
    obj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
  }

  // ---------------------------------------------------------------- foxes

  private spawnFoxes(gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }, n: number): void {
    const find = (re: RegExp): THREE.AnimationClip =>
      gltf.animations.find((a) => re.test(a.name)) ?? gltf.animations[0];
    const clips = { survey: find(/survey/i), walk: find(/walk/i), run: find(/run/i) };

    for (let i = 0; i < n; i++) {
      const root = cloneSkeleton(gltf.scene);
      root.scale.setScalar(this.normalizeScale(root, 1.1));
      this.enableShadows(root);
      const mixer = new THREE.AnimationMixer(root);
      const actions = {
        survey: mixer.clipAction(clips.survey),
        walk: mixer.clipAction(clips.walk),
        run: mixer.clipAction(clips.run),
      };
      actions.survey.play();

      const x = (this.rnd() - 0.5) * 170;
      const z = 8 + this.rnd() * 36;
      root.position.set(x, this.env.getHeightAt(x, z), z);
      root.rotation.y = this.rnd() * Math.PI * 2;
      this.scene.add(root);

      this.foxes.push({
        root,
        mixer,
        actions,
        state: 'survey',
        timer: this.rnd() * 3,
        target: new THREE.Vector3(x, 0, z),
        heading: root.rotation.y,
      });
    }
  }

  private transitionFox(fox: FoxNPC, to: 'survey' | 'walk' | 'run'): void {
    if (fox.state === to) return;
    fox.state = to;
    for (const key of ['survey', 'walk', 'run'] as const) {
      const action = fox.actions[key];
      if (key === to) {
        action.reset();
        action.enabled = true;
        action.setEffectiveTimeScale(1);
        action.setEffectiveWeight(1);
        action.fadeIn(0.3);
        action.play();
      } else {
        action.fadeOut(0.3);
      }
    }
  }

  private updateFox(fox: FoxNPC, dt: number): void {
    fox.mixer.update(dt);
    fox.timer -= dt;
    if (fox.timer <= 0) {
      const x = (this.rnd() - 0.5) * 180;
      const z = 6 + this.rnd() * 42;
      fox.target.set(x, 0, z);
      fox.timer = 3 + this.rnd() * 5;
      const r = this.rnd();
      this.transitionFox(fox, r < 0.22 ? 'survey' : r < 0.85 ? 'walk' : 'run');
    }

    if (fox.state !== 'survey') {
      const p = fox.root.position;
      const dx = fox.target.x - p.x;
      const dz = fox.target.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.2) {
        this.transitionFox(fox, 'survey');
      } else {
        const sp = fox.state === 'run' ? 3.6 : 1.5;
        const inv = (sp * dt) / dist;
        p.x += dx * inv;
        p.z += dz * inv;
        fox.heading = dampAngle(fox.heading, Math.atan2(dx, dz) + FOX_YAW, 6, dt);
        fox.root.rotation.y = fox.heading;
      }
    }
    const p = fox.root.position;
    p.y = this.env.getHeightAt(p.x, p.z);
  }

  // ---------------------------------------------------------------- birds

  private spawnBirds(
    gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] },
    n: number,
    wingspan: number,
    height: number,
  ): void {
    const clip = gltf.animations[0];
    for (let i = 0; i < n; i++) {
      const root = cloneSkeleton(gltf.scene);
      root.scale.setScalar(this.normalizeScale(root, wingspan));
      this.enableShadows(root);
      const mixer = new THREE.AnimationMixer(root);
      const action = mixer.clipAction(clip);
      action.timeScale = 0.8 + this.rnd() * 0.6;
      action.play();
      this.scene.add(root);

      this.birds.push({
        root,
        mixer,
        cx: (this.rnd() - 0.5) * 120,
        cz: -25 + this.rnd() * 70,
        rx: 22 + this.rnd() * 45,
        rz: 16 + this.rnd() * 32,
        baseY: height + this.rnd() * 7,
        ang: this.rnd() * Math.PI * 2,
        angSpeed: (0.1 + this.rnd() * 0.16) * (this.rnd() < 0.5 ? 1 : -1),
      });
    }
  }

  private updateBird(b: BirdNPC, dt: number): void {
    b.mixer.update(dt);
    b.ang += b.angSpeed * dt;
    const c = Math.cos(b.ang);
    const s = Math.sin(b.ang);
    b.root.position.set(b.cx + c * b.rx, b.baseY + Math.sin(b.ang * 2) * 1.4, b.cz + s * b.rz);
    // Face the flight tangent and bank into the turn.
    const tx = -s * b.rx * b.angSpeed;
    const tz = c * b.rz * b.angSpeed;
    b.root.rotation.y = Math.atan2(tx, tz) + BIRD_YAW;
    b.root.rotation.z = -b.angSpeed * 1.4;
  }

  // ---------------------------------------------------------------- api

  update(dt: number): void {
    for (const f of this.foxes) this.updateFox(f, dt);
    for (const b of this.birds) this.updateBird(b, dt);
  }
}
