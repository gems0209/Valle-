import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { WORLD } from './config';
import { fbm, mulberry32, valueNoise2D } from './utils/noise';
import { clamp, lerp, smoothstep } from './utils/math';
import type { HeightSampler, SoundEmitter } from './types';

/**
 * Owns the static world: procedural beach terrain (the height field everything
 * else queries), sky, the low evening sun and its light, fog, scattered rocks
 * and the white houses on the far ridge.
 *
 * The terrain is the single source of ground elevation — `getHeightAt` is the
 * contract the player, camera and vegetation all depend on.
 */
export class Environment implements HeightSampler {
  readonly sun = new THREE.Vector3();
  readonly sunColor = new THREE.Color(0xfff4e6);
  sunLight!: THREE.DirectionalLight;
  /** Plain sky cube the water shader samples for real reflections. */
  skyEnvMap!: THREE.CubeTexture;
  readonly spawnPoint = new THREE.Vector3(0, 0, 14);

  private readonly emitters: SoundEmitter[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
  ) {
    this.buildSkyAndLight();
    this.buildEnvironmentMaps(renderer); // before terrain: capture only the sky
    this.buildTerrain();
    this.buildRocks();
    this.buildPebbles();
    this.buildRailway(); // coastal railway behind the beach
    this.spawnPoint.y = this.getHeightAt(this.spawnPoint.x, this.spawnPoint.z);
  }

  // ---------------------------------------------------------------- height field

  /**
   * Smooth coastal profile as a function of distance from shore:
   * deep seabed (room to free-dive) → beach → dunes → foothills → mountain.
   */
  private baseProfile(z: number): number {
    if (z < 0) {
      // Seabed: deepening offshore, with a free-diving basin.
      return lerp(-0.4, -6.5, smoothstep(0, -95, z));
    }
    const beach = 0.7 * smoothstep(0, 8, z);
    const dunes = 2.4 * smoothstep(10, 52, z);
    const mountain = 34 * smoothstep(72, 215, z); // the hills behind Valle
    return -0.4 + beach + dunes + mountain;
  }

  getHeightAt(x: number, z: number): number {
    const base = this.baseProfile(z);
    const ampDune = lerp(0.05, 1.3, smoothstep(0, 45, z));
    const dunes = (fbm(x * 0.018 + 13.2, z * 0.018 - 4.1, 4) * 2 - 1) * ampDune;
    const ripple = (fbm(x * 0.09, z * 0.09, 2) * 2 - 1) * ampDune * 0.25;
    // Ridged relief that only grows up on the mountain — peaks and gullies.
    const mAmp = lerp(0, 9, smoothstep(64, 150, z));
    const ridged = 1 - Math.abs(fbm(x * 0.012 - 7, z * 0.012 + 3, 4) * 2 - 1);
    const mountain = (ridged - 0.45) * 2 * mAmp;
    const lateral = Math.sin(x * 0.05) * 0.15 * smoothstep(-10, 10, z);
    return base + dunes + ripple + mountain + lateral;
  }

  // ---------------------------------------------------------------- sky + sun

  private buildSkyAndLight(): void {
    const sky = new Sky();
    sky.scale.setScalar(12000);
    const u = sky.material.uniforms;
    u.turbidity.value = 4.2;
    u.rayleigh.value = 1.1;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.75;

    // High midday sun, almost at the zenith (it's noon).
    const polar = THREE.MathUtils.degToRad(18); // a touch off vertical for soft form
    const azimuth = THREE.MathUtils.degToRad(20);
    this.sun.setFromSphericalCoords(1, polar, azimuth);
    u.sunPosition.value.copy(this.sun);
    this.scene.add(sky);

    // Bright, clear midday haze (lets the mountains read at distance).
    this.scene.fog = new THREE.FogExp2(0xcfe0e6, 0.003);

    const sunLight = new THREE.DirectionalLight(this.sunColor, 2.0);
    sunLight.position.copy(this.sun).multiplyScalar(160);
    sunLight.target.position.set(0, 0, 0);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    const c = sunLight.shadow.camera;
    c.near = 1;
    c.far = 420;
    c.left = c.bottom = -70;
    c.right = c.top = 70;
    sunLight.shadow.bias = -0.0002;
    sunLight.shadow.normalBias = 0.04;
    sunLight.shadow.radius = 5; // VSM blur — soft penumbra
    sunLight.shadow.blurSamples = 16;
    this.scene.add(sunLight, sunLight.target);
    this.sunLight = sunLight;

    // Soft sky/sand fill — kept low because the sky IBL now supplies ambient.
    const hemi = new THREE.HemisphereLight(0xbfe1ff, 0xcaa066, 0.45);
    this.scene.add(hemi);
  }

  /**
   * Image-based lighting: bake the sky into a PMREM environment so every PBR
   * material reflects the real sky, plus a plain cube the water shader samples.
   * Generated while only the sky is in the scene.
   */
  private buildEnvironmentMaps(renderer: THREE.WebGLRenderer): void {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const rt = pmrem.fromScene(this.scene, 0, 0.1, 2000);
    this.scene.environment = rt.texture;
    (this.scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = 0.4;
    pmrem.dispose();

    const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    const cubeCam = new THREE.CubeCamera(0.1, 2000, cubeRT);
    this.scene.add(cubeCam);
    cubeCam.update(renderer, this.scene);
    this.scene.remove(cubeCam);
    this.skyEnvMap = cubeRT.texture;
  }

  // ---------------------------------------------------------------- terrain mesh

  private colorAt(h: number, x: number, z: number): THREE.Color {
    const submerged = new THREE.Color(0x5e4f36);
    const wet = new THREE.Color(0xb39667);
    const dry = new THREE.Color(0xe8d3a4);
    const grass = new THREE.Color(0x9a8b4f);
    const macchia = new THREE.Color(0x6f7a45); // Mediterranean scrub
    const rock = new THREE.Color(0x8d8270); // bare hillside rock
    const peak = new THREE.Color(0xb4a78c); // sun-bleached high ground

    const out = new THREE.Color();
    if (h < 0) {
      out.copy(submerged).lerp(wet, smoothstep(-2.2, 0, h));
    } else if (h < 0.28) {
      out.copy(wet).lerp(dry, smoothstep(0, 0.28, h));
    } else {
      out.copy(dry);
      out.lerp(grass, smoothstep(1.3, 3.0, h)); // dune dry grass
      out.lerp(macchia, smoothstep(3.0, 9.0, h)); // green scrub on the hillside
      out.lerp(rock, smoothstep(11.0, 22.0, h)); // rocky upper slopes
      out.lerp(peak, smoothstep(24.0, 38.0, h)); // pale peaks
    }
    // Mottling: fine grain + broad warm/cool patches so the sand isn't flat.
    const fine = valueNoise2D(x * 0.6, z * 0.6) - 0.5;
    const broad = fbm(x * 0.03, z * 0.03, 3) - 0.5;
    out.offsetHSL(broad * 0.015, fine * 0.05 + broad * 0.06, fine * 0.06 + broad * 0.05);
    return out;
  }

  /** Procedural sand normal map: fine grain + ripples running along the shore. */
  private makeSandNormalMap(): THREE.DataTexture {
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    const hAt = (x: number, y: number): number => {
      const ripple = Math.sin(y * 0.5 + valueNoise2D(x * 0.04, y * 0.04) * 7) * 0.5;
      const grain = fbm(x * 0.45, y * 0.45, 3) - 0.5;
      return ripple * 0.45 + grain * 0.9;
    };
    const v = new THREE.Vector3();
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const hL = hAt(x - 1, y);
        const hR = hAt(x + 1, y);
        const hD = hAt(x, y - 1);
        const hU = hAt(x, y + 1);
        v.set(hL - hR, hD - hU, 1).normalize();
        const i = (y * S + x) * 4;
        data[i] = (v.x * 0.5 + 0.5) * 255;
        data[i + 1] = (v.y * 0.5 + 0.5) * 255;
        data[i + 2] = (v.z * 0.5 + 0.5) * 255;
        data[i + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(90, 90);
    tex.needsUpdate = true;
    return tex;
  }

  private buildTerrain(): void {
    const seg = 240;
    const geo = new THREE.PlaneGeometry(WORLD.size, WORLD.size, seg, seg);
    geo.rotateX(-Math.PI / 2); // into the XZ plane, +Y up

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.getHeightAt(x, z);
      pos.setY(i, h);

      // Baked ambient occlusion: darken vertices that sit in dune valleys.
      const e = 2.2;
      const neighbour =
        (this.getHeightAt(x + e, z) +
          this.getHeightAt(x - e, z) +
          this.getHeightAt(x, z + e) +
          this.getHeightAt(x, z - e)) /
        4;
      const ao = clamp(1 - Math.max(0, neighbour - h) * 0.55, 0.6, 1);

      c.copy(this.colorAt(h, x, z)).multiplyScalar(ao);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0,
      normalMap: this.makeSandNormalMap(),
      normalScale: new THREE.Vector2(0.4, 0.4),
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  // ---------------------------------------------------------------- rocks

  private makeRockGeometry(seed: number): THREE.BufferGeometry {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const rnd = mulberry32(seed);
    const stretch = 0.6 + rnd() * 0.8;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n =
        valueNoise2D(x * 1.7 + y * 0.4, z * 1.7 + y * 0.9) * 0.55 +
        valueNoise2D(x * 4.1, z * 4.1) * 0.2;
      const s = 0.7 + n;
      pos.setXYZ(i, x * s, y * s * stretch, z * s);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private buildRocks(): void {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x9c9183,
      roughness: 0.95,
      metalness: 0,
      flatShading: true,
    });
    const rnd = mulberry32(4242);
    let placed = 0;
    let guard = 0;
    while (placed < 34 && guard++ < 600) {
      const x = (rnd() - 0.5) * 180;
      const z = -8 + rnd() * 90;
      const h = this.getHeightAt(x, z);
      if (h < -0.4 || h > 3.2) continue; // keep them around the shore & dunes
      const scale = 0.4 + rnd() * 1.7;
      const rock = new THREE.Mesh(this.makeRockGeometry(1000 + placed), mat);
      rock.position.set(x, h - 0.15 * scale, z);
      rock.scale.setScalar(scale);
      rock.rotation.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28);
      rock.castShadow = true;
      rock.receiveShadow = true;
      this.scene.add(rock);
      // Bigger rocks near the water get a rustle/lap presence.
      if (scale > 1.0 && z < 12) {
        this.emitters.push({ type: 'rustle', position: rock.position.clone(), radius: 9 });
      }
      placed++;
    }
  }

  // ---------------------------------------------------------------- pebbles

  private buildPebbles(): void {
    const geo = new THREE.IcosahedronGeometry(0.12, 0);
    geo.scale(1, 0.5, 1); // flattened stones
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, flatShading: true });
    const COUNT = 170;
    const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    mesh.castShadow = false;
    mesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const rnd = mulberry32(515);
    let placed = 0;
    let guard = 0;
    while (placed < COUNT && guard++ < COUNT * 6) {
      const x = (rnd() - 0.5) * 190;
      const z = -4 + rnd() * 22; // the wet-sand band around the waterline
      const h = this.getHeightAt(x, z);
      if (h < -0.7 || h > 0.85) continue;
      const s = 0.4 + rnd() * 1.1;
      dummy.position.set(x, h - 0.02, z);
      dummy.rotation.set(rnd() * 3, rnd() * 6.28, rnd() * 3);
      dummy.scale.set(s * (0.8 + rnd() * 0.5), s * (0.5 + rnd() * 0.4), s * (0.8 + rnd() * 0.5));
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      col.setHSL(0.09, 0.13, 0.38 + rnd() * 0.36); // grey-to-tan, varied
      mesh.setColorAt(placed, col);
      placed++;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
  }

  // ---------------------------------------------------------------- railway

  /**
   * The coastal railway that runs behind the beach — the Tyrrhenian line
   * threads the whole shore around Patti. Ballast embankment + sleepers + two
   * steel rails (shiny, so they catch the sky IBL and the sun).
   */
  private buildRailway(): void {
    const z = 66; // tucked against the foot of the hills, closer to the mountain
    const len = 460;
    const gauge = 1.435;

    // Survey the ground under the line so the embankment bridges the dunes
    // (a real railway is graded flat, not draped over every bump).
    let maxH = -Infinity;
    let minH = Infinity;
    for (let i = 0; i <= 48; i++) {
      const x = -len / 2 + (i / 48) * len;
      const h = this.getHeightAt(x, z);
      if (h > maxH) maxH = h;
      if (h < minH) minH = h;
    }
    const trackY = maxH + 0.45;
    const ballastBottom = minH - 1.2;

    const ballast = new THREE.Mesh(
      new THREE.BoxGeometry(len, trackY - ballastBottom, 4.6),
      new THREE.MeshStandardMaterial({ color: 0x8a8175, roughness: 1 }),
    );
    ballast.position.set(0, (trackY + ballastBottom) / 2, z);
    ballast.castShadow = true;
    ballast.receiveShadow = true;
    this.scene.add(ballast);

    const spacing = 0.62;
    const count = Math.floor(len / spacing);
    const sleepers = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.26, 0.16, 2.7),
      new THREE.MeshStandardMaterial({ color: 0x46372a, roughness: 0.9 }),
      count,
    );
    sleepers.castShadow = true;
    sleepers.receiveShadow = true;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      dummy.position.set(-len / 2 + i * spacing, trackY + 0.06, z);
      dummy.updateMatrix();
      sleepers.setMatrixAt(i, dummy.matrix);
    }
    sleepers.instanceMatrix.needsUpdate = true;
    this.scene.add(sleepers);

    const railMat = new THREE.MeshStandardMaterial({
      color: 0xb9bcc6,
      metalness: 0.9,
      roughness: 0.35,
    });
    const railGeo = new THREE.BoxGeometry(len, 0.14, 0.09);
    for (const off of [-gauge / 2, gauge / 2]) {
      const rail = new THREE.Mesh(railGeo, railMat);
      rail.position.set(0, trackY + 0.2, z + off);
      rail.castShadow = true;
      this.scene.add(rail);
    }
  }

  // ---------------------------------------------------------------- api

  getEmitters(): SoundEmitter[] {
    return this.emitters;
  }

  /** Ground slope steepness 0..1 at a point — handy for placement rules. */
  slopeAt(x: number, z: number): number {
    const e = 1.0;
    const hx = this.getHeightAt(x + e, z) - this.getHeightAt(x - e, z);
    const hz = this.getHeightAt(x, z + e) - this.getHeightAt(x, z - e);
    return clamp(Math.hypot(hx, hz) / (2 * e), 0, 1);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  update(_dt: number): void {
    // Static world — nothing animates here (sun is fixed at golden hour).
  }
}
