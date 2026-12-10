/**
 * Pure math for the spectacle weapons: the radial flint-spear count and the
 * densest enemy cluster used by the arrow rain. Phaser-free so it can be
 * unit-tested without a scene.
 */

export const NOVA_MAX_SPEAR_COUNT = 12;

export interface ZonePoint {
  x: number;
  y: number;
}

/**
 * Flint Spear nova size: 8 base spears, +2 per extra-projectile upgrade,
 * capped at 12 so the volley never floods the projectile pool.
 */
export function computeNovaSpearCount(base: number, extraProjectiles: number): number {
  const safeBase = Math.max(1, Math.round(base));
  const bonus = Math.max(0, Math.round(extraProjectiles)) * 2;
  return Math.min(NOVA_MAX_SPEAR_COUNT, safeBase + bonus);
}

/**
 * Returns the point with the most neighbours inside `radius` (the densest
 * enemy cluster near the player). Ties keep the first point; the candidate
 * list is bounded by the caller, so the double loop stays cheap.
 */
export function findDensestCluster(
  points: readonly ZonePoint[],
  radius: number,
): ZonePoint | null {
  if (points.length === 0) {
    return null;
  }
  const radiusSq = Math.max(0, radius) * Math.max(0, radius);
  let best = points[0];
  let bestCount = -1;
  for (let i = 0; i < points.length; i += 1) {
    const candidate = points[i];
    let count = 0;
    for (let j = 0; j < points.length; j += 1) {
      const dx = points[j].x - candidate.x;
      const dy = points[j].y - candidate.y;
      if (dx * dx + dy * dy <= radiusSq) {
        count += 1;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      best = candidate;
    }
  }
  return { x: best.x, y: best.y };
}
