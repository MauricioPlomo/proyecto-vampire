/**
 * Piedras Orbitales motion math, kept pure so the spin scaling, the shard
 * growth and the counter-rotating inner ring are unit-testable without Phaser.
 */

export const ORBIT_MIN_STONES = 2;
export const ORBIT_MAX_STONES = 5;
/** From this many stones the weapon adds an inner ring that spins backwards. */
export const ORBIT_INNER_RING_FROM = 4;
export const ORBIT_INNER_RADIUS_RATIO = 0.56;
export const ORBIT_FRENZY_SPIN_MULTIPLIER = 1.65;
export const ORBIT_MIN_FIRE_RATE = 0.1;

export type OrbitRing = 'outer' | 'inner';

export interface OrbitStoneSlot {
  /** Position inside the layout array. */
  index: number;
  ring: OrbitRing;
  radius: number;
  /** Fixed offset so stones never stack on the same angle. */
  angleOffset: number;
  /** +1 spins with the fire-rate direction, -1 is the inner counter ring. */
  direction: 1 | -1;
}

function clampStones(count: number): number {
  if (!Number.isFinite(count)) {
    return ORBIT_MIN_STONES;
  }
  return Math.min(ORBIT_MAX_STONES, Math.max(ORBIT_MIN_STONES, Math.round(count)));
}

/**
 * Grows the ring with projectile/weapon upgrades: 2 → 3 → 4 → 5 stones.
 * Both the generic projectile bonus and the orbital-specific shard upgrade
 * feed the same cap so the weapon never becomes an unreadable cloud.
 */
export function computeOrbitStoneCount(
  baseCount: number,
  extraProjectiles = 0,
  extraOrbitStones = 0,
): number {
  const base = Number.isFinite(baseCount) ? baseCount : ORBIT_MIN_STONES;
  return clampStones(base + Math.max(0, extraProjectiles) + Math.max(0, extraOrbitStones));
}

/** Spin speed follows the cadence multiplier; Frenzy adds a hard 1.65× kick. */
export function computeOrbitSpinMultiplier(
  fireRateMultiplier: number,
  frenzyActive: boolean,
): number {
  const rate = Number.isFinite(fireRateMultiplier)
    ? Math.max(ORBIT_MIN_FIRE_RATE, fireRateMultiplier)
    : 1;
  return rate * (frenzyActive ? ORBIT_FRENZY_SPIN_MULTIPLIER : 1);
}

/** Absolute rotation angle for the current frame, in radians. */
export function computeOrbitAngle(
  elapsedMs: number,
  baseSpeedRadPerSec: number,
  fireRateMultiplier: number,
  frenzyActive: boolean,
): number {
  const speed = Number.isFinite(baseSpeedRadPerSec) ? baseSpeedRadPerSec : 0;
  return (
    (Math.max(0, elapsedMs) / 1000) *
    speed *
    computeOrbitSpinMultiplier(fireRateMultiplier, frenzyActive)
  );
}

/**
 * Lays the stones out on one ring (2–3) or on two rings from four stones on.
 * The outer half keeps medium range covered while the tighter, reverse-spinning
 * inner half guards melee distance.
 */
export function computeOrbitLayout(count: number, orbitRadius: number): OrbitStoneSlot[] {
  const total = clampStones(count);
  const radius = Number.isFinite(orbitRadius) && orbitRadius > 0 ? orbitRadius : 88;
  const slots: OrbitStoneSlot[] = [];

  if (total < ORBIT_INNER_RING_FROM) {
    for (let i = 0; i < total; i += 1) {
      slots.push({
        index: i,
        ring: 'outer',
        radius,
        angleOffset: (Math.PI * 2 * i) / total,
        direction: 1,
      });
    }
    return slots;
  }

  const outerCount = Math.ceil(total / 2);
  const innerCount = total - outerCount;
  for (let i = 0; i < outerCount; i += 1) {
    slots.push({
      index: i,
      ring: 'outer',
      radius,
      angleOffset: (Math.PI * 2 * i) / outerCount,
      direction: 1,
    });
  }
  for (let i = 0; i < innerCount; i += 1) {
    slots.push({
      index: outerCount + i,
      ring: 'inner',
      radius: radius * ORBIT_INNER_RADIUS_RATIO,
      angleOffset: (Math.PI * 2 * i) / innerCount,
      direction: -1,
    });
  }
  return slots;
}

/** Final on-screen angle of one slot for the given spin angle. */
export function computeOrbitSlotAngle(spinAngle: number, slot: OrbitStoneSlot): number {
  return spinAngle * slot.direction + slot.angleOffset;
}
