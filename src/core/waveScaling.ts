/**
 * Pure spawn-budget rules for boss fights. Kept free of Phaser so the game and
 * the unit tests share the exact same numbers.
 */
export const BOSS_ACTIVE_ENEMY_RATIO = 0.25;
export const BOSS_ACTIVE_SPAWN_INTERVAL_FACTOR = 1.5;

/** Active normal-enemy cap: base value normally, 25% while an era boss lives. */
export function getActiveEnemyCap(baseMax: number, bossActive: boolean): number {
  const safeBase = Math.max(0, baseMax);
  if (!bossActive) {
    return safeBase;
  }
  return Math.max(1, Math.floor(safeBase * BOSS_ACTIVE_ENEMY_RATIO));
}

/** Free slots left before the (possibly boss-reduced) enemy cap is reached. */
export function getAvailableSpawnSlots(
  baseMax: number,
  activeCount: number,
  bossActive: boolean,
): number {
  return Math.max(0, getActiveEnemyCap(baseMax, bossActive) - Math.max(0, activeCount));
}

/** Slightly slower wave cadence during a boss so the arena stays readable. */
export function getBossAdjustedSpawnInterval(intervalMs: number, bossActive: boolean): number {
  const safeInterval = Math.max(0, intervalMs);
  return safeInterval * (bossActive ? BOSS_ACTIVE_SPAWN_INTERVAL_FACTOR : 1);
}
