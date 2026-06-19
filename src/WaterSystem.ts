import * as THREE from 'three';
import { WORLD } from './config';
import { fbm } from './utils/noise';
import type { Environment } from './Environment';

/**
 * A single directional wave. The *same* parameters drive the GPU vertex shader
 * (for the visual surface) and the CPU `getWaterHeightAt` (for buoyancy), so the
 * character always floats exactly on the crests it can see.
 */
interface Wave {
  dx: number;
  dz: number;
  k: number; // spatial frequency
  speed: number; // temporal speed
  amp: number;
}

function makeWaves(): Wave[] {
  const raw = [
    { dir: [1, 0.25], k: 0.1, speed: 0.7, amp: 0.06 },
    { dir: [-0.4, 1], k: 0.16, speed: 0.9, amp: 0.045 },
    { dir: [0.8, -0.6], k: 0.28, speed: 1.3, amp: 0.03 },
    { dir: [0.2, 1], k: 0.55, speed: 1.8, amp: 0.018 },
  ];
  return raw.map((w) => {
    const len = Math.hypot(w.dir[0], w.dir[1]) || 1;
    return { dx: w.dir[0] / len, dz: w.dir[1] / len, k: w.k, speed: w.speed, amp: w.amp };
  });
}

const WAVES = makeWaves();

/** GLSL that fills `H`, `dHx`, `dHz` from `wx`, `wz`, `uTime`. */
function waveGLSL(): string {
  return WAVES.map((w) => {
    const ax = (w.dx * w.k).toFixed(6);
    const az = (w.dz * w.k).toFixed(6);
    const dax = (w.amp * w.k * w.dx).toFixed(6);
    const daz = (w.amp * w.k * w.dz).toFixed(6);
    return `
      ph = wx * ${ax} + wz * ${az} + uTime * ${w.speed.toFixed(4)};
      H   += ${w.amp.toFixed(5)} * sin(ph);
      dHx += ${dax} * cos(ph);
      dHz += ${daz} * cos(ph);`;
  }).join('\n');
}

export class WaterSystem {
  readonly level = WORLD.waterLevel;
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private time = 0;

  constructor(scene: THREE.Scene, env: Environment) {
    const heightMap = this.buildHeightMap(env);
    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: env.sun.clone() },
      uSunColor: { value: new THREE.Color(0xfffaf0) },
      uDeep: { value: new THREE.Color(0x0d5b7d) },
      uShallow: { value: new THREE.Color(0x3ec7b6) },
      uSky: { value: new THREE.Color(0xaad2e6) },
      uFoam: { value: new THREE.Color(0xeef3ef) },
      uCameraPos: { value: new THREE.Vector3() },
      uSkyEnv: { value: env.skyEnvMap },
      uNormalMap: { value: this.makeWaterNormalMap() },
      // Terrain height under the water, for true depth-based colour & foam.
      uHeightMap: { value: heightMap },
      uWorldMin: { value: new THREE.Vector2(-WORLD.size / 2, -WORLD.size / 2) },
      uWorldSize: { value: WORLD.size },
      // Custom ShaderMaterials with `fog: true` must declare the fog uniforms
      // themselves; the renderer fills these in every frame from scene.fog.
      fogColor: { value: new THREE.Color(0xcfe0e6) },
      fogDensity: { value: 0.003 },
      fogNear: { value: 1 },
      fogFar: { value: 1000 },
    };

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false, // don't occlude the submerged character
      side: THREE.DoubleSide,
      fog: true,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vWaveH;
        #include <fog_pars_vertex>
        void main() {
          float wx = position.x;
          float wz = position.z;
          float H = 0.0, dHx = 0.0, dHz = 0.0, ph;
          ${waveGLSL()}
          vec3 p = position;
          p.y += H;
          vWaveH = H;
          vNormal = normalize(vec3(-dHx, 1.0, -dHz));
          vec4 world = modelMatrix * vec4(p, 1.0);
          vWorldPos = world.xyz;
          vec4 mvPosition = viewMatrix * world;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uFoam;
        uniform vec3 uCameraPos;
        uniform float uTime;
        uniform sampler2D uHeightMap;
        uniform sampler2D uNormalMap;
        uniform samplerCube uSkyEnv;
        uniform vec2 uWorldMin;
        uniform float uWorldSize;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vWaveH;
        #include <fog_pars_fragment>
        vec2 detailN(vec2 uv) { return texture2D(uNormalMap, uv).xy * 2.0 - 1.0; }
        void main() {
          // Wave normal + two scrolled detail layers for fine, moving chop.
          vec2 p = vWorldPos.xz;
          vec2 d1 = detailN(p * 0.05 + vec2(uTime * 0.018, uTime * 0.013));
          vec2 d2 = detailN(p * 0.13 - vec2(uTime * 0.027, uTime * 0.009));
          vec2 chop = (d1 + d2) * 0.42;
          vec3 N = normalize(vNormal + vec3(chop.x, 0.0, chop.y));
          vec3 V = normalize(uCameraPos - vWorldPos);
          if (dot(N, V) < 0.0) N = -N; // seen from underwater

          // True water depth from the terrain heightmap (encoded h = r*12 - 5).
          vec2 huv = (vWorldPos.xz - uWorldMin) / uWorldSize;
          float groundH = texture2D(uHeightMap, huv).r * 12.0 - 5.0;
          float depth = max(0.0, -groundH);

          // Body colour deepens with depth.
          vec3 body = mix(uShallow, uDeep, smoothstep(0.4, 4.5, depth));

          // Real sky reflection + physically-shaped Schlick fresnel.
          vec3 R = reflect(-V, N);
          R.y = max(R.y, 0.03);
          vec3 sky = textureCube(uSkyEnv, R).rgb;
          float f0 = 0.02;
          float fres = clamp(f0 + (1.0 - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0), 0.0, 1.0);
          vec3 col = mix(body, sky, fres);

          // Sharp sun glint riding the chop -> bloom turns it into glare.
          vec3 Hh = normalize(uSunDir + V);
          float spec = pow(max(dot(N, Hh), 0.0), 380.0);
          col += uSunColor * spec * 3.0;

          // Foam: a moving band at the waterline + wave crests.
          float wobble = 0.5 + 0.5 * sin(vWorldPos.x * 0.7 - vWorldPos.z * 0.3 + uTime * 1.7);
          float shore = smoothstep(0.30, 0.0, depth) * wobble;
          float crest = smoothstep(0.06, 0.13, vWaveH);
          float foam = clamp(max(shore, crest * 0.25), 0.0, 1.0);
          col = mix(col, uFoam, foam * 0.9);

          float alpha = mix(0.22, 0.97, smoothstep(0.04, 1.6, depth));
          alpha = max(alpha, foam * 0.95);

          gl_FragColor = vec4(col, alpha);
          #include <fog_fragment>
        }
      `,
    });

    const geo = new THREE.PlaneGeometry(1500, 1500, 320, 320);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.y = this.level;
    mesh.renderOrder = 1;
    this.mesh = mesh;
    scene.add(mesh);
  }

  /** Bakes terrain elevation into a texture the water shader reads for depth. */
  private buildHeightMap(env: Environment): THREE.DataTexture {
    const N = 384;
    const half = WORLD.size / 2;
    const data = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) {
      const wz = -half + (j / (N - 1)) * WORLD.size;
      for (let i = 0; i < N; i++) {
        const wx = -half + (i / (N - 1)) * WORLD.size;
        const h = env.getHeightAt(wx, wz);
        const e = Math.min(255, Math.max(0, ((h + 5) / 12) * 255)); // h = r*12 - 5
        const idx = (j * N + i) * 4;
        data[idx] = data[idx + 1] = data[idx + 2] = e;
        data[idx + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  /** Procedural water normal map — fine ripple detail, scrolled in the shader. */
  private makeWaterNormalMap(): THREE.DataTexture {
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    const hAt = (x: number, y: number): number =>
      fbm(x * 0.05, y * 0.05, 4) * 1.2 + fbm(x * 0.14 + 7, y * 0.14 - 3, 3) * 0.6;
    const v = new THREE.Vector3();
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const hL = hAt(x - 1, y);
        const hR = hAt(x + 1, y);
        const hD = hAt(x, y - 1);
        const hU = hAt(x, y + 1);
        v.set(hL - hR, hD - hU, 1.6).normalize();
        const i = (y * S + x) * 4;
        data[i] = (v.x * 0.5 + 0.5) * 255;
        data[i + 1] = (v.y * 0.5 + 0.5) * 255;
        data[i + 2] = (v.z * 0.5 + 0.5) * 255;
        data[i + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  /** Surface elevation at a world point — used for buoyancy/float. */
  getWaterHeightAt(x: number, z: number): number {
    let h = 0;
    for (const w of WAVES) {
      h += w.amp * Math.sin(x * w.dx * w.k + z * w.dz * w.k + this.time * w.speed);
    }
    return this.level + h;
  }

  update(dt: number, cameraPos: THREE.Vector3): void {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    (this.uniforms.uCameraPos.value as THREE.Vector3).copy(cameraPos);
  }
}
