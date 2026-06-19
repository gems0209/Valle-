import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, valueNoise2D } from './utils/noise';
import type { Environment } from './Environment';
import type { SoundEmitter } from './types';

/**
 * Everything that grows: instanced dry grass with a wind shader, low-poly
 * agaves, prickly pears (fichi d'India), and small shrubs. Also publishes the
 * ambient sound emitters tied to those clusters (crickets, cicadas, birds,
 * rustles) for the AudioManager.
 *
 * All geometry is procedural placeholder — swap any `make*` for a loaded GLTF
 * later without touching the scatter/placement logic.
 */
export class VegetationSystem {
  private readonly uTime = { value: 0 };
  private readonly emitters: SoundEmitter[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly env: Environment,
  ) {
    this.buildGrass();
    this.buildAgaves();
    this.buildPricklyPears();
    this.buildBushes();
    this.buildCricketZones();
  }

  // ---------------------------------------------------------------- grass

  private makeBladeGeometry(): THREE.BufferGeometry {
    const h = 0.62;
    const strip = new THREE.PlaneGeometry(0.075, h, 1, 5);
    strip.translate(0, h / 2, 0); // base at origin
    const pos = strip.attributes.position as THREE.BufferAttribute;
    const uv = strip.attributes.uv as THREE.BufferAttribute;
    const root = new THREE.Color(0x7d7038);
    const tip = new THREE.Color(0xdcc06a);
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = uv.getY(i); // 0 base -> 1 tip
      // Taper to a point and curve gently forward.
      pos.setX(i, pos.getX(i) * (1 - t * 0.86));
      pos.setZ(i, pos.getZ(i) + t * t * 0.13);
      c.copy(root).lerp(tip, t);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    strip.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    strip.computeVertexNormals();

    // Cross two strips so the blade has volume from every angle.
    const second = strip.clone();
    second.rotateY(Math.PI / 2);
    return mergeGeometries([strip, second], false) ?? strip;
  }

  private buildGrass(): void {
    const COUNT = 24000;
    const geo = this.makeBladeGeometry();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    // Wind: bend each blade by its world position + height. instanceMatrix[3]
    // is the per-blade world offset; position.y is local height (0..0.55).
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          float wph = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.35;
          float sway = sin(uTime * 1.6 + wph) + 0.5 * sin(uTime * 3.1 + wph * 1.7);
          float bladeH = clamp(position.y / 0.62, 0.0, 1.0);
          float bend = pow(bladeH, 1.5) * 0.22;
          transformed.x += sway * bend;
          transformed.z += cos(uTime * 1.3 + wph) * bend * 0.6;
        #endif
        `,
      );
    };
    mat.customProgramCacheKey = () => 'grass-wind';

    const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    const rnd = mulberry32(2024);
    let placed = 0;
    let guard = 0;
    while (placed < COUNT && guard++ < COUNT * 5) {
      const x = (rnd() - 0.5) * 240;
      const z = 6 + rnd() * 144;
      const h = this.env.getHeightAt(x, z);
      if (h < 0.45 || h > 7.5 || this.env.slopeAt(x, z) > 0.55) continue;
      dummy.position.set(x, h, z);
      dummy.rotation.y = rnd() * Math.PI;
      dummy.rotation.z = (rnd() - 0.5) * 0.25;
      const s = 0.6 + rnd() * 0.9;
      dummy.scale.set(0.8 + rnd() * 0.4, s, 0.8 + rnd() * 0.4);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      // Golden <-> greener variation.
      const g = valueNoise2D(x * 0.05, z * 0.05);
      tint.setHSL(0.13 + g * 0.06, 0.45, 0.5 + g * 0.1);
      mesh.setColorAt(placed, tint);
      placed++;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
  }

  // ---------------------------------------------------------------- agave

  private makeAgaveGeometry(seed: number): THREE.BufferGeometry {
    const rnd = mulberry32(seed);
    const leaves: THREE.BufferGeometry[] = [];
    const n = 9 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const len = 0.9 + rnd() * 0.7;
      const leaf = new THREE.ConeGeometry(0.085, len, 4);
      leaf.translate(0, len / 2, 0); // base at origin
      const m = new THREE.Matrix4();
      const tilt = THREE.MathUtils.degToRad(38 + rnd() * 34);
      const yaw = (i / n) * Math.PI * 2 + rnd() * 0.2;
      m.multiply(new THREE.Matrix4().makeRotationY(yaw));
      m.multiply(new THREE.Matrix4().makeRotationX(tilt));
      leaf.applyMatrix4(m);
      leaves.push(leaf);
    }
    const merged = mergeGeometries(leaves, false) ?? leaves[0];
    merged.computeVertexNormals();
    return merged;
  }

  private buildAgaves(): void {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x93a178,
      roughness: 0.8,
      metalness: 0,
      flatShading: true,
    });
    const rnd = mulberry32(55);
    let placed = 0;
    let guard = 0;
    while (placed < 22 && guard++ < 500) {
      const x = (rnd() - 0.5) * 200;
      const z = 8 + rnd() * 120;
      const h = this.env.getHeightAt(x, z);
      if (h < 0.6 || h > 6.0 || this.env.slopeAt(x, z) > 0.5) continue;
      const agave = new THREE.Mesh(this.makeAgaveGeometry(300 + placed), mat);
      const s = 0.5 + rnd() * 0.9;
      agave.position.set(x, h, z);
      agave.scale.setScalar(s);
      agave.rotation.y = rnd() * Math.PI * 2;
      agave.castShadow = true;
      agave.receiveShadow = true;
      this.scene.add(agave);
      // Big agaves carry the cicada drone of the dry heat.
      if (s > 0.9 && placed % 3 === 0) {
        this.emitters.push({ type: 'cicadas', position: agave.position.clone(), radius: 18 });
      }
      placed++;
    }
  }

  // ---------------------------------------------------------------- prickly pear

  private makePricklyPearGeometry(seed: number): THREE.BufferGeometry {
    const rnd = mulberry32(seed);
    const pads: THREE.BufferGeometry[] = [];
    const make = (px: number, py: number, pz: number, scale: number, tilt: number, yaw: number) => {
      const pad = new THREE.SphereGeometry(0.32 * scale, 7, 5);
      pad.scale(1, 1.25, 0.18); // flat oval pad
      const m = new THREE.Matrix4()
        .makeTranslation(px, py, pz)
        .multiply(new THREE.Matrix4().makeRotationY(yaw))
        .multiply(new THREE.Matrix4().makeRotationZ(tilt));
      pad.applyMatrix4(m);
      pads.push(pad);
    };
    // A base pad, then a few branching upward.
    make(0, 0.4, 0, 1, 0, 0);
    const n = 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const yaw = rnd() * Math.PI * 2;
      const tilt = (rnd() - 0.5) * 0.8;
      const r = 0.3 + rnd() * 0.2;
      make(Math.cos(yaw) * r, 0.8 + rnd() * 0.7, Math.sin(yaw) * r, 0.7 + rnd() * 0.3, tilt, yaw);
    }
    const merged = mergeGeometries(pads, false) ?? pads[0];
    merged.computeVertexNormals();
    return merged;
  }

  private buildPricklyPears(): void {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x6f9352,
      roughness: 0.85,
      metalness: 0,
      flatShading: true,
    });
    const rnd = mulberry32(77);
    let placed = 0;
    let guard = 0;
    while (placed < 16 && guard++ < 400) {
      const x = (rnd() - 0.5) * 200;
      const z = 10 + rnd() * 120;
      const h = this.env.getHeightAt(x, z);
      if (h < 0.7 || h > 3.2 || this.env.slopeAt(x, z) > 0.5) continue;
      const pear = new THREE.Mesh(this.makePricklyPearGeometry(600 + placed), mat);
      const s = 0.7 + rnd() * 0.7;
      pear.position.set(x, h, z);
      pear.scale.setScalar(s);
      pear.rotation.y = rnd() * Math.PI * 2;
      pear.castShadow = true;
      pear.receiveShadow = true;
      this.scene.add(pear);
      this.emitters.push({ type: 'rustle', position: pear.position.clone(), radius: 7 });
      placed++;
    }
  }

  // ---------------------------------------------------------------- bushes / shrubs

  private buildBushes(): void {
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0x69793b,
      roughness: 0.95,
      flatShading: true,
    });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f35, roughness: 1 });
    const rnd = mulberry32(31);
    let placed = 0;
    let guard = 0;
    while (placed < 11 && guard++ < 300) {
      const x = (rnd() - 0.5) * 190;
      const z = 14 + rnd() * 120;
      const h = this.env.getHeightAt(x, z);
      if (h < 0.9 || h > 3.0 || this.env.slopeAt(x, z) > 0.45) continue;

      const bush = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.7, 5), trunkMat);
      trunk.position.y = 0.35;
      trunk.castShadow = true;
      bush.add(trunk);
      const blobs = 2 + Math.floor(rnd() * 2);
      for (let i = 0; i < blobs; i++) {
        const r = 0.45 + rnd() * 0.35;
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), foliageMat);
        blob.position.set((rnd() - 0.5) * 0.5, 0.8 + rnd() * 0.5, (rnd() - 0.5) * 0.5);
        blob.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
        blob.castShadow = true;
        blob.receiveShadow = true;
        bush.add(blob);
      }
      const s = 0.8 + rnd() * 0.8;
      bush.position.set(x, h, z);
      bush.scale.setScalar(s);
      this.scene.add(bush);

      // Shrubs host birdsong and dry rustles.
      this.emitters.push({ type: 'birds', position: bush.position.clone(), radius: 16 });
      this.emitters.push({ type: 'rustle', position: bush.position.clone(), radius: 8 });
      placed++;
    }
  }

  // ---------------------------------------------------------------- cricket zones

  private buildCricketZones(): void {
    const rnd = mulberry32(88);
    let placed = 0;
    let guard = 0;
    while (placed < 7 && guard++ < 200) {
      const x = (rnd() - 0.5) * 180;
      const z = 18 + rnd() * 110;
      const h = this.env.getHeightAt(x, z);
      if (h < 0.6 || h > 3.0) continue;
      this.emitters.push({ type: 'crickets', position: new THREE.Vector3(x, h, z), radius: 24 });
      placed++;
    }
  }

  // ---------------------------------------------------------------- api

  getEmitters(): SoundEmitter[] {
    return this.emitters;
  }

  update(dt: number): void {
    this.uTime.value += dt;
  }
}
