/**
 * Cataclismo Cronológico balance rules, kept free of Phaser so they can be
 * unit-tested in Node.
 */

/** A boss can lose at most this share of its max HP to a single Ulti cast. */
export const ULTIMATE_BOSS_MAX_HP_RATIO = 0.22;

/** Bosses still get shoved, but far less than the 1150 impulse used on mobs. */
export const ULTIMATE_BOSS_KNOCKBACK = 420;

/** Normal enemies take the full flat damage; bosses are capped by max HP. */
export function computeUltimateDamage(
  baseDamage: number,
  maxHp: number,
  isBoss: boolean,
): number {
  const safeBase = Math.max(0, baseDamage);
  if (!isBoss) {
    return safeBase;
  }
  return Math.min(safeBase, Math.max(0, maxHp) * ULTIMATE_BOSS_MAX_HP_RATIO);
}

/** Knockback impulse applied by the Ulti shockwave. */
export function computeUltimateKnockback(isBoss: boolean): number {
  return isBoss ? ULTIMATE_BOSS_KNOCKBACK : 1150;
}
