import * as THREE from 'three';

/** Anything that can report ground elevation at a world XZ position. */
export interface HeightSampler {
  getHeightAt(x: number, z: number): number;
}

/** The character's locomotion state. Drives camera, audio and pose. */
export enum PlayerState {
  Walking = 'walking',
  Wading = 'wading',
  Swimming = 'swimming',
  Floating = 'floating',
}

export type SoundType = 'sea' | 'wind' | 'crickets' | 'cicadas' | 'birds' | 'rustle';

/** A localized ambient sound source in the world. */
export interface SoundEmitter {
  type: SoundType;
  position: THREE.Vector3;
  /** Radius (m) over which this emitter is audible; volume fades to 0 at the edge. */
  radius: number;
}

/** Read-only snapshot of the player the camera and audio systems consume. */
export interface PlayerSnapshot {
  position: THREE.Vector3;
  /** Focus point for the camera (around the head/upper body). */
  focus: THREE.Vector3;
  state: PlayerState;
  /** Horizontal speed in m/s. */
  speed: number;
  /** Speed normalized 0..1 against the walking max. */
  speed01: number;
  /** Facing direction in radians (atan2(x, z)). */
  heading: number;
  /** Ground elevation directly under the player. */
  groundHeight: number;
  /** Water depth at the player (0 on dry land). */
  waterDepth: number;
  /** True while head is at/under the surface (swimming or floating). */
  submerged: boolean;
}
