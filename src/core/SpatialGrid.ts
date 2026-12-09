import { circlesOverlap, distanceSquared } from './math';
import type { SpatialEntity } from './types';

const COORD_BIAS = 0x800000;
const ROW_STRIDE = 0x1000000;
const MAX_CACHED_BUCKETS = 2048;

/**
 * Uniform 2D spatial hash grid for fast circle-circle queries using squared
 * distances only (zero Math.sqrt, zero per-frame allocations).
 */
export class SpatialGrid<T extends SpatialEntity> {
  private readonly cellSize: number;
  private readonly buckets = new Map<number, T[]>();
  private readonly usedBuckets: T[][] = [];
  private maxEntityRadius = 0;

  constructor(cellSize: number) {
    this.cellSize = Math.max(1, cellSize);
  }

  /** Clears all spatial buckets while reusing underlying bucket arrays. */
  public clear(): void {
    for (let i = 0; i < this.usedBuckets.length; i += 1) {
      this.usedBuckets[i].length = 0;
    }
    this.usedBuckets.length = 0;
    this.maxEntityRadius = 0;

    if (this.buckets.size > MAX_CACHED_BUCKETS) {
      this.buckets.clear();
    }
  }

  /** Inserts an active entity into its corresponding spatial cell. */
  public insert(entity: T): void {
    if (!entity.active) {
      return;
    }
    if (entity.radius > this.maxEntityRadius) {
      this.maxEntityRadius = entity.radius;
    }

    const col = Math.floor(entity.x / this.cellSize);
    const row = Math.floor(entity.y / this.cellSize);
    const key = this.hashCell(col, row);

    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = [];
      this.buckets.set(key, bucket);
    }
    if (bucket.length === 0) {
      this.usedBuckets.push(bucket);
    }
    bucket.push(entity);
  }

  /**
   * Populates `out` with all active entities whose circles overlap the query circle,
   * comparing strictly by squared distance.
   */
  public queryCircle(x: number, y: number, radius: number, out: T[]): T[] {
    out.length = 0;

    const span = radius + this.maxEntityRadius;
    const minCol = Math.floor((x - span) / this.cellSize);
    const maxCol = Math.floor((x + span) / this.cellSize);
    const minRow = Math.floor((y - span) / this.cellSize);
    const maxRow = Math.floor((y + span) / this.cellSize);

    for (let col = minCol; col <= maxCol; col += 1) {
      for (let row = minRow; row <= maxRow; row += 1) {
        const bucket = this.buckets.get(this.hashCell(col, row));
        if (!bucket || bucket.length === 0) {
          continue;
        }

        for (let i = 0; i < bucket.length; i += 1) {
          const candidate = bucket[i];
          if (!candidate.active) {
            continue;
          }
          if (circlesOverlap(x, y, radius, candidate.x, candidate.y, candidate.radius)) {
            out.push(candidate);
          }
        }
      }
    }

    return out;
  }

  /**
   * Finds the nearest active entity within `maxRange` using squared distance.
   */
  public findNearest(x: number, y: number, maxRange: number): T | null {
    let best: T | null = null;
    let bestDistSq = maxRange * maxRange;

    const span = maxRange + this.maxEntityRadius;
    const minCol = Math.floor((x - span) / this.cellSize);
    const maxCol = Math.floor((x + span) / this.cellSize);
    const minRow = Math.floor((y - span) / this.cellSize);
    const maxRow = Math.floor((y + span) / this.cellSize);

    for (let col = minCol; col <= maxCol; col += 1) {
      for (let row = minRow; row <= maxRow; row += 1) {
        const bucket = this.buckets.get(this.hashCell(col, row));
        if (!bucket || bucket.length === 0) {
          continue;
        }

        for (let i = 0; i < bucket.length; i += 1) {
          const candidate = bucket[i];
          if (!candidate.active) {
            continue;
          }
          const distSq = distanceSquared(x, y, candidate.x, candidate.y);
          if (distSq <= bestDistSq) {
            bestDistSq = distSq;
            best = candidate;
          }
        }
      }
    }

    return best;
  }

  /** Packs signed 24-bit grid indices into a safe integer key without string allocation. */
  private hashCell(col: number, row: number): number {
    const bx = (col + COORD_BIAS) & 0xffffff;
    const by = (row + COORD_BIAS) & 0xffffff;
    return bx * ROW_STRIDE + by;
  }
}
