import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { Environment } from './Environment';
import { WaterSystem } from './WaterSystem';
import { VegetationSystem } from './VegetationSystem';
import { FaunaSystem } from './FaunaSystem';
import { PlayerController } from './PlayerController';
import { AdaptiveCamera } from './AdaptiveCamera';
import { AudioManager } from './AudioManager';

const app = document.getElementById('app')!;

// ---------------------------------------------------------------- renderer
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap; // soft penumbra
app.appendChild(renderer.domElement);
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------- scene & systems
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 2000);

const env = new Environment(scene, renderer);
const water = new WaterSystem(scene, env);
const vegetation = new VegetationSystem(scene, env);
const fauna = new FaunaSystem(scene, env);
const player = new PlayerController(scene, env, water, camera);
const adaptiveCamera = new AdaptiveCamera(camera, player, env, renderer.domElement);
const audio = new AudioManager([...env.getEmitters(), ...vegetation.getEmitters()]);

// ---------------------------------------------------------------- post-processing
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));

// --- Cartoon outline: edge-detect a normal + depth prepass (the #1 stylized cue).
const normalRT = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight);
normalRT.depthTexture = new THREE.DepthTexture(window.innerWidth, window.innerHeight);
const normalMaterial = new THREE.MeshNormalMaterial();
const OUTLINE_PX = 1.3;
const OutlineShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tNormal: { value: normalRT.texture },
    tDepth: { value: normalRT.depthTexture },
    uTexel: {
      value: new THREE.Vector2(OUTLINE_PX / window.innerWidth, OUTLINE_PX / window.innerHeight),
    },
    uNear: { value: camera.near },
    uFar: { value: camera.far },
    uColor: { value: new THREE.Color(0x2c2620) },
    uStrength: { value: 0.8 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tNormal;
    uniform sampler2D tDepth;
    uniform vec2 uTexel;
    uniform float uNear;
    uniform float uFar;
    uniform vec3 uColor;
    uniform float uStrength;
    varying vec2 vUv;
    float linDepth(vec2 uv) {
      float d = texture2D(tDepth, uv).x;
      float z = d * 2.0 - 1.0;
      return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
    }
    vec3 getN(vec2 uv) { return texture2D(tNormal, uv).rgb * 2.0 - 1.0; }
    void main() {
      vec4 scene = texture2D(tDiffuse, vUv);
      vec2 ox = vec2(uTexel.x, 0.0);
      vec2 oy = vec2(0.0, uTexel.y);
      float dC = linDepth(vUv);
      float dE = abs(dC - linDepth(vUv + ox)) + abs(dC - linDepth(vUv - ox))
               + abs(dC - linDepth(vUv + oy)) + abs(dC - linDepth(vUv - oy));
      float depthEdge = smoothstep(0.5, 1.7, dE / (dC * 0.06 + 0.35));
      vec3 nC = getN(vUv);
      float nE = distance(nC, getN(vUv + ox)) + distance(nC, getN(vUv - ox))
               + distance(nC, getN(vUv + oy)) + distance(nC, getN(vUv - oy));
      float normalEdge = smoothstep(1.05, 2.0, nE);
      float edge = max(depthEdge, normalEdge) * uStrength;
      gl_FragColor = vec4(mix(scene.rgb, uColor, edge), scene.a);
    }
  `,
};
const outlinePass = new ShaderPass(OutlineShader);
composer.addPass(outlinePass);

const bloom = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.42, // strength — sun glare & water glitter
  0.7, // radius
  0.85, // threshold
);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Warm cinematic grade + vignette, applied in display space.
const ColorGrade = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTint: { value: new THREE.Color(1.015, 1.0, 0.985) },
    uVignette: { value: 0.42 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec3 uTint;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      c.rgb *= uTint;
      c.rgb = (c.rgb - 0.5) * 1.06 + 0.5; // gentle contrast
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.14); // vivid Mediterranean saturation
      vec2 d = vUv - 0.5;
      float v = smoothstep(0.85, 0.32, length(d));
      c.rgb *= mix(1.0, v, uVignette);
      gl_FragColor = c;
    }
  `,
};
composer.addPass(new ShaderPass(ColorGrade));

// ---------------------------------------------------------------- resize
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h);
  composer.setSize(w, h);
  normalRT.setSize(w, h);
  (outlinePass.uniforms.uTexel.value as THREE.Vector2).set(OUTLINE_PX / w, OUTLINE_PX / h);
});

// ---------------------------------------------------------------- input bootstrap
// No landing page — drop straight into the scene. The AudioContext may only
// start after a user gesture, so it boots on the first key press or click.
let audioStarted = false;
function ensureAudio(): void {
  if (audioStarted) return;
  audioStarted = true;
  void audio.start();
}
window.addEventListener('keydown', (e) => {
  ensureAudio();
  if (e.code === 'KeyM') audio.toggleMute();
});
window.addEventListener('pointerdown', ensureAudio);

// Debug handle (harmless; lets tooling inspect the live scene).
(window as unknown as { __app: unknown }).__app = {
  THREE,
  renderer,
  scene,
  camera,
  composer,
  player,
  env,
  water,
};

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);

  env.update(dt);
  vegetation.update(dt);
  fauna.update(dt);
  player.update(dt);
  adaptiveCamera.update(dt);
  water.update(dt, camera.position);
  audio.update(dt, player.getSnapshot());

  // Normal + depth prepass for the outline edge-detector.
  renderer.setRenderTarget(normalRT);
  renderer.clear();
  scene.overrideMaterial = normalMaterial;
  renderer.render(scene, camera);
  scene.overrideMaterial = null;
  renderer.setRenderTarget(null);

  composer.render();
});
