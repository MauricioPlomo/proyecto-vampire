import type { EraObstacleConfig, ObstacleShape, Vec2 } from './types';

/** Side length, in world pixels, of the deterministic chunk that owns a set of obstacles. */
export const OBSTACLE_CHUNK_SIZE = 512;
/** Radius around the world origin that must stay walkable so runs never start trapped. */
export const OBSTACLE_SAFE_RADIUS = 210;

export const DEFAULT_OBSTACLE_THEME: EraObstacleConfig = {
  density: 0.62,
  shape: 'rock',
  fillColor: '#39404f',
  edgeColor: '#5b6478',
  accentColor: '#7d8798',
};

export interface ObstacleRect {
  cx: number;
  cy: number;
  halfW: number;
  halfH: number;
  shape: ObstacleShape;
  variant: number;
}

/** Minimal contract the combat and wave systems need from the obstacle world. */
export interface ObstacleCollider {
  resolve(x: number, y: number, radius: number): Vec2 | null;
  isBlocked(x: number, y: number, radius: number): boolean;
}

export function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Deterministic 32-bit hash for a chunk coordinate plus run seed. */
export function hashChunk(chunkX: number, chunkY: number, seed: number): number {
  let h =
    (Math.imul(chunkX, 374761393) +
      Math.imul(chunkY, 668265263) +
      Math.imul(seed, 2246822519)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Creates a mulberry32 generator seeded from the chunk coordinates and run seed. */
export function createChunkRng(chunkX: number, chunkY: number, seed: number): () => number {
  let state = hashChunk(chunkX, chunkY, seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Squared distance from a point to the closest point on an axis-aligned rect. */
export function rectDistanceSquared(cx: number, cy: number, rect: ObstacleRect): number {
  const dx = Math.max(Math.abs(cx - rect.cx) - rect.halfW, 0);
  const dy = Math.max(Math.abs(cy - rect.cy) - rect.halfH, 0);
  return dx * dx + dy * dy;
}

/**
 * Pushes a circle out of a rect along the shortest exit direction.
 * Returns the corrected center, or null when the circle does not overlap.
 */
export function resolveCircleFromRect(
  cx: number,
  cy: number,
  radius: number,
  rect: ObstacleRect,
): Vec2 | null {
  const nearestX = clampNumber(cx, rect.cx - rect.halfW, rect.cx + rect.halfW);
  const nearestY = clampNumber(cy, rect.cy - rect.halfH, rect.cy + rect.halfH);
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) {
    return null;
  }

  if (distSq > 1e-6) {
    const dist = Math.sqrt(distSq);
    const push = radius - dist;
    return { x: cx + (dx / dist) * push, y: cy + (dy / dist) * push };
  }

  // Center sits inside the rect: exit through the nearest face.
  const left = cx - (rect.cx - rect.halfW);
  const right = rect.cx + rect.halfW - cx;
  const top = cy - (rect.cy - rect.halfH);
  const bottom = rect.cy + rect.halfH - cy;
  const min = Math.min(left, right, top, bottom);

  if (min === left) {
    return { x: rect.cx - rect.halfW - radius, y: cy };
  }
  if (min === right) {
    return { x: rect.cx + rect.halfW + radius, y: cy };
  }
  if (min === top) {
    return { x: cx, y: rect.cy - rect.halfH - radius };
  }
  return { x: cx, y: rect.cy + rect.halfH + radius };
}

/**
 * Builds the obstacle layout owned by one chunk. Fully deterministic for a
 * given chunk coordinate, seed and theme, so the world is stable as the player
 * walks away and back without keeping every chunk in memory.
 */
export function generateChunkObstacles(
  chunkX: number,
  chunkY: number,
  seed: number,
  theme: EraObstacleConfig,
): ObstacleRect[] {
  const rng = createChunkRng(chunkX, chunkY, seed);
  const density = clampNumber(theme.density, 0, 1);

  if (rng() > density) {
    return [];
  }

  const count = rng() < 0.66 ? 1 : 2;
  const baseX = chunkX * OBSTACLE_CHUNK_SIZE;
  const baseY = chunkY * OBSTACLE_CHUNK_SIZE;
  const results: ObstacleRect[] = [];

  for (let i = 0; i < count; i += 1) {
    const isWall = rng() < (theme.shape === 'barrier' ? 0.64 : 0.52);
    let halfW: number;
    let halfH: number;

    if (isWall) {
      const length = 96 + rng() * 150;
      const thickness = 13 + rng() * 9;
      if (rng() < 0.5) {
        halfW = length * 0.5;
        halfH = thickness;
      } else {
        halfW = thickness;
        halfH = length * 0.5;
      }
    } else {
      halfW = 23 + rng() * 27;
      halfH = 23 + rng() * 27;
    }

    const padX = halfW + 26;
    const padY = halfH + 26;
    if (padX * 2 >= OBSTACLE_CHUNK_SIZE || padY * 2 >= OBSTACLE_CHUNK_SIZE) {
      continue;
    }

    const rect: ObstacleRect = {
      cx: baseX + padX + rng() * (OBSTACLE_CHUNK_SIZE - padX * 2),
      cy: baseY + padY + rng() * (OBSTACLE_CHUNK_SIZE - padY * 2),
      halfW,
      halfH,
      shape: theme.shape,
      variant: Math.floor(rng() * 4),
    };

    if (rectDistanceSquared(0, 0, rect) < OBSTACLE_SAFE_RADIUS * OBSTACLE_SAFE_RADIUS) {
      continue;
    }

    let overlaps = false;
    for (let j = 0; j < results.length; j += 1) {
      const other = results[j];
      const gapX = Math.abs(rect.cx - other.cx) - (rect.halfW + other.halfW);
      const gapY = Math.abs(rect.cy - other.cy) - (rect.halfH + other.halfH);
      if (gapX < 44 && gapY < 44) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      continue;
    }

    results.push(rect);
  }

  return results;
}
