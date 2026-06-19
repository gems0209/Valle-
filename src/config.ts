/**
 * Shared world constants. Single source of truth for the few numbers that
 * several systems (player, water, audio, camera) all need to agree on.
 */
export const WORLD = {
  /** Side length of the playable terrain patch, in metres. */
  size: 460,
  /** Y of the still water surface. Terrain below this is submerged. */
  waterLevel: 0,
  /** Max water depth at which the character still wades; past it, they swim. */
  wadeDepth: 0.5,
  /** How far the body sinks below the surface while swimming. */
  swimSink: 0.62,
  /** How far the body sinks below the surface while floating on the back. */
  floatSink: 0.15,
  /** Seconds of stillness in deep water before the character starts floating. */
  floatIdleDelay: 1.5,
} as const;

/** The sea lies toward -Z; inland (dunes, houses) is toward +Z. */
export const SEA_DIRECTION = -1;
