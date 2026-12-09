/**
 * Progressive late-game camera pull-back, kept free of Phaser so the curve and
 * the safe floor can be unit-tested.
 */

export interface LevelZoomConfig {
  levelZoomStart: number;
  levelZoomEnd: number;
  levelZoomStartLevel: number;
  levelZoomEndLevel: number;
  minCombinedZoom: number;
}

/**
 * Smoothstep from `levelZoomStart` at the starting level to `levelZoomEnd` at
 * the ending level, clamped outside that range.
 */
export function computeLevelZoomMultiplier(level: number, cfg: LevelZoomConfig): number {
  const startLevel = cfg.levelZoomStartLevel;
  const endLevel = cfg.levelZoomEndLevel;
  if (level <= startLevel) {
    return cfg.levelZoomStart;
  }
  if (level >= endLevel) {
    return cfg.levelZoomEnd;
  }
  const span = Math.max(1e-6, endLevel - startLevel);
  const t = (level - startLevel) / span;
  const eased = t * t * (3 - 2 * t);
  return cfg.levelZoomStart + (cfg.levelZoomEnd - cfg.levelZoomStart) * eased;
}

/**
 * Multiplies the tactical (boss/event) zoom by the level pull-back and keeps
 * the result above the safe floor so the arena never becomes unreadable.
 */
export function combineCameraZoom(
  tacticalZoom: number,
  levelZoom: number,
  minCombinedZoom: number,
): number {
  return Math.max(minCombinedZoom, tacticalZoom * levelZoom);
}
