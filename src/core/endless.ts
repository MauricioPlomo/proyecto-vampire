/**
 * Sobrecarga Temporal (endless mode) rules, kept free of Phaser so the wave
 * cadence, scaling and permanent rewards can be unit-tested in Node.
 */

export const ENDLESS_WAVE_INTERVAL_MS = 45_000;
export const ENDLESS_COIN_BONUS_PER_WAVE = 0.25;
export const ENDLESS_GOLD_REWARD_WAVE = 3;
export const ENDLESS_PROJECTILE_REWARD_WAVE = 5;
export const ENDLESS_EMBLEM_WAVE = 10;

export interface EndlessScaling {
  wave: number;
  hpScale: number;
  speedScale: number;
  spawnIntervalFactor: number;
  bossHpScale: number;
  coinMultiplier: number;
}

export interface EndlessRewards {
  goldBonus: number;
  startingProjectiles: number;
  fireRateBonus: number;
  chronoMasterEmblem: boolean;
}

/** Wave 1 covers the first 45 s, wave 2 the next, and so on. */
export function computeEndlessWave(elapsedMs: number): number {
  return 1 + Math.max(0, Math.floor(elapsedMs / ENDLESS_WAVE_INTERVAL_MS));
}

/** Progressive HP/speed/boss scaling plus the +25% coin bonus per wave. */
export function computeEndlessScaling(wave: number): EndlessScaling {
  const safeWave = Math.max(1, Math.floor(wave));
  const steps = safeWave - 1;
  return {
    wave: safeWave,
    hpScale: 1 + steps * 0.18,
    speedScale: Math.min(1.9, 1 + steps * 0.04),
    spawnIntervalFactor: Math.max(0.7, 1 - steps * 0.03),
    bossHpScale: 1 + steps * 0.22,
    coinMultiplier: 1 + steps * ENDLESS_COIN_BONUS_PER_WAVE,
  };
}

/** Permanent unlocks earned by the best Overload wave ever reached. */
export function computeEndlessRewards(bestWave: number): EndlessRewards {
  const wave = Math.max(0, Math.floor(bestWave));
  return {
    goldBonus: wave >= ENDLESS_GOLD_REWARD_WAVE ? 0.15 : 0,
    startingProjectiles: wave >= ENDLESS_PROJECTILE_REWARD_WAVE ? 1 : 0,
    fireRateBonus: 0,
    chronoMasterEmblem: wave >= ENDLESS_EMBLEM_WAVE,
  };
}
