import { circlesOverlap } from './math';
import type { SpatialEntity } from './types';

/**
 * Shared orbit-shard impact bookkeeping. Orbital weapons use per-target
 * cooldown keys for both enemies and breakable props, so the shards can shred
 * scenery without hitting the same barrel every frame.
 */
export function orbitHitKey(
  weaponId: string,
  targetKind: 'enemy' | 'prop',
  targetId: number,
): string {
  return `${weaponId}:${targetKind}:${targetId}`;
}

export function shouldApplyOrbitHit(
  hitUntil: Map<string, number>,
  key: string,
  nowMs: number,
): boolean {
  return nowMs >= (hitUntil.get(key) ?? 0);
}

export function recordOrbitHit(
  hitUntil: Map<string, number>,
  key: string,
  nowMs: number,
  cooldownMs: number,
): void {
  hitUntil.set(key, nowMs + Math.max(0, cooldownMs));
}

/**
 * Collects breakable props overlapped by one orbital shard whose hit cooldown
 * has elapsed, marking each hit so it cannot be applied again until the
 * cooldown expires.
 */
export function collectOrbitPropHits<T extends SpatialEntity & { id: number }>(
  shardX: number,
  shardY: number,
  shardRadius: number,
  props: readonly T[],
  hitUntil: Map<string, number>,
  weaponId: string,
  nowMs: number,
  cooldownMs: number,
  out: T[],
): T[] {
  out.length = 0;
  for (let i = 0; i < props.length; i += 1) {
    const prop = props[i];
    if (!prop.active) {
      continue;
    }
    if (!circlesOverlap(shardX, shardY, shardRadius, prop.x, prop.y, prop.radius)) {
      continue;
    }
    const key = orbitHitKey(weaponId, 'prop', prop.id);
    if (!shouldApplyOrbitHit(hitUntil, key, nowMs)) {
      continue;
    }
    recordOrbitHit(hitUntil, key, nowMs, cooldownMs);
    out.push(prop);
  }
  return out;
}

/** Drops expired cooldown keys only when the map grows past its ceiling. */
export function pruneOrbitHits(
  hitUntil: Map<string, number>,
  nowMs: number,
  maxEntries = 600,
): void {
  if (hitUntil.size <= maxEntries) {
    return;
  }
  for (const [key, until] of hitUntil) {
    if (until < nowMs) {
      hitUntil.delete(key);
    }
  }
}
