import Phaser from 'phaser';
import { parseHexColor } from '../config';
import {
  DEFAULT_OBSTACLE_THEME,
  generateChunkObstacles,
  OBSTACLE_CHUNK_SIZE,
  rectDistanceSquared,
  resolveCircleFromRect,
  type ObstacleCollider,
  type ObstacleRect,
} from '../core/obstacles';
import type { EraConfig, EraObstacleConfig, Vec2 } from '../core/types';

export type { ObstacleCollider, ObstacleRect } from '../core/obstacles';
export {
  generateChunkObstacles,
  OBSTACLE_CHUNK_SIZE,
  OBSTACLE_SAFE_RADIUS,
  resolveCircleFromRect,
} from '../core/obstacles';

/**
 * Streams deterministic era scenery (rocks, ruins, energy barriers) around the
 * camera and exposes circle collision so the player, enemies and projectiles
 * cannot cross it. Only the chunks under the viewport are drawn.
 */
export class ObstacleSystem implements ObstacleCollider {
  private readonly seed: number;
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly chunkCache = new Map<string, ObstacleRect[]>();
  private readonly nearbyBuffer: ObstacleRect[] = [];

  private theme: EraObstacleConfig = DEFAULT_OBSTACLE_THEME;
  private fillColor = 0x39404f;
  private edgeColor = 0x5b6478;
  private accentColor = 0x7d8798;
  private visibleKey = '';

  constructor(scene: Phaser.Scene, era: EraConfig, seed?: number) {
    this.seed = seed ?? Math.floor(Math.random() * 0x7fffffff);
    this.graphics = scene.add.graphics().setDepth(1.6);
    this.setEra(era);
  }

  /** Switches the scenery theme (called on era transitions) and invalidates the cache. */
  public setEra(era: EraConfig): void {
    this.theme = { ...DEFAULT_OBSTACLE_THEME, ...(era.obstacles ?? {}) };
    this.fillColor = parseHexColor(this.theme.fillColor);
    this.edgeColor = parseHexColor(this.theme.edgeColor);
    this.accentColor = parseHexColor(this.theme.accentColor);
    this.chunkCache.clear();
    this.visibleKey = '';
  }

  public getTheme(): EraObstacleConfig {
    return this.theme;
  }

  /** Returns the obstacles owned by a chunk, generating and caching them on demand. */
  public getChunkObstacles(chunkX: number, chunkY: number): ObstacleRect[] {
    const key = `${chunkX},${chunkY}`;
    const cached = this.chunkCache.get(key);
    if (cached) {
      return cached;
    }

    const generated = generateChunkObstacles(chunkX, chunkY, this.seed, this.theme);
    // Keep memory bounded on long runs; the layout is reproducible from the key.
    if (this.chunkCache.size > 96) {
      this.chunkCache.clear();
    }
    this.chunkCache.set(key, generated);
    return generated;
  }

  /** Collects every obstacle whose rect could touch a circle at (x, y). */
  public queryNearby(x: number, y: number, radius: number): ObstacleRect[] {
    this.nearbyBuffer.length = 0;
    const minChunkX = Math.floor((x - radius) / OBSTACLE_CHUNK_SIZE);
    const maxChunkX = Math.floor((x + radius) / OBSTACLE_CHUNK_SIZE);
    const minChunkY = Math.floor((y - radius) / OBSTACLE_CHUNK_SIZE);
    const maxChunkY = Math.floor((y + radius) / OBSTACLE_CHUNK_SIZE);

    for (let chunkY = minChunkY; chunkY <= maxChunkY; chunkY += 1) {
      for (let chunkX = minChunkX; chunkX <= maxChunkX; chunkX += 1) {
        const obstacles = this.getChunkObstacles(chunkX, chunkY);
        for (let i = 0; i < obstacles.length; i += 1) {
          this.nearbyBuffer.push(obstacles[i]);
        }
      }
    }

    return this.nearbyBuffer;
  }

  /** Resolves a circle out of all overlapping obstacles; null when nothing moved it. */
  public resolve(x: number, y: number, radius: number): Vec2 | null {
    let px = x;
    let py = y;
    let moved = false;

    // Two passes handle inside corners where leaving one wall enters another.
    for (let pass = 0; pass < 2; pass += 1) {
      const obstacles = this.queryNearby(px, py, radius + 1);
      let passMoved = false;

      for (let i = 0; i < obstacles.length; i += 1) {
        const fix = resolveCircleFromRect(px, py, radius, obstacles[i]);
        if (fix) {
          px = fix.x;
          py = fix.y;
          passMoved = true;
          moved = true;
        }
      }

      if (!passMoved) {
        break;
      }
    }

    return moved ? { x: px, y: py } : null;
  }

  public isBlocked(x: number, y: number, radius: number): boolean {
    const obstacles = this.queryNearby(x, y, radius);
    for (let i = 0; i < obstacles.length; i += 1) {
      if (rectDistanceSquared(x, y, obstacles[i]) < radius * radius) {
        return true;
      }
    }
    return false;
  }

  /** Draws the obstacles of the chunks under the camera; redraws only when the view moves. */
  public update(camera: Phaser.Cameras.Scene2D.Camera): void {
    const view = camera.worldView;
    if (!view || view.width <= 0 || view.height <= 0) {
      return;
    }

    const startChunkX = Math.floor(view.left / OBSTACLE_CHUNK_SIZE) - 1;
    const endChunkX = Math.floor(view.right / OBSTACLE_CHUNK_SIZE) + 1;
    const startChunkY = Math.floor(view.top / OBSTACLE_CHUNK_SIZE) - 1;
    const endChunkY = Math.floor(view.bottom / OBSTACLE_CHUNK_SIZE) + 1;

    const key = `${startChunkX}:${endChunkX}:${startChunkY}:${endChunkY}`;
    if (key === this.visibleKey) {
      return;
    }
    this.visibleKey = key;

    this.graphics.clear();

    for (let chunkY = startChunkY; chunkY <= endChunkY; chunkY += 1) {
      for (let chunkX = startChunkX; chunkX <= endChunkX; chunkX += 1) {
        const obstacles = this.getChunkObstacles(chunkX, chunkY);
        for (let i = 0; i < obstacles.length; i += 1) {
          this.drawObstacle(obstacles[i]);
        }
      }
    }
  }

  /** Forces a full redraw on the next update (used after an era theme change). */
  public invalidateVisuals(): void {
    this.visibleKey = '';
    this.graphics.clear();
  }

  public destroy(): void {
    this.chunkCache.clear();
    this.graphics.destroy();
  }

  private drawObstacle(rect: ObstacleRect): void {
    const width = rect.halfW * 2;
    const height = rect.halfH * 2;
    const g = this.graphics;

    // Soft contact shadow under every solid shape.
    g.fillStyle(0x000000, 0.3);
    g.fillEllipse(rect.cx + 4, rect.cy + rect.halfH * 0.72, width * 1.04, height * 0.42);

    if (rect.shape === 'barrier') {
      this.drawBarrier(rect);
      return;
    }

    if (rect.shape === 'ruin') {
      this.drawRuinedWall(rect);
      return;
    }

    this.drawBoulderCluster(rect);
  }

  /**
   * Draws rocks as overlapping irregular boulders instead of rounded boxes.
   * The shape is deterministic per rect, so the same rock keeps its silhouette
   * while the player walks away and comes back.
   */
  private drawBoulderCluster(rect: ObstacleRect): void {
    const g = this.graphics;
    const horizontal = rect.halfW >= rect.halfH;
    const minHalf = Math.max(9, Math.min(rect.halfW, rect.halfH));
    const maxHalf = Math.max(rect.halfW, rect.halfH);
    const count = Math.max(1, Math.min(5, Math.round(maxHalf / Math.max(12, minHalf * 1.15))));

    for (let i = 0; i < count; i += 1) {
      const t = count === 1 ? 0 : i / (count - 1) - 0.5;
      const along = t * (maxHalf * 1.55 - minHalf * 0.9);
      const jitter = this.hash01(rect.cx + i * 31.7, rect.cy - i * 17.3);
      const across = (jitter - 0.5) * minHalf * 0.5;
      const cx = horizontal ? rect.cx + along : rect.cx + across;
      const cy = horizontal ? rect.cy + across : rect.cy + along;
      const radius = minHalf * (0.92 + jitter * 0.32) * (count === 1 ? 1.18 : 1);

      this.drawRock(cx, cy, radius, rect.variant * 7 + i * 3 + Math.floor(jitter * 100));
    }

    // Loose pebbles at the base sell the formation as natural rock.
    g.fillStyle(this.edgeColor, 0.75);
    for (let p = 0; p < 3; p += 1) {
      const rnd = this.hash01(rect.cx * 0.7 + p * 53, rect.cy * 0.7 - p * 29);
      const px = rect.cx + (rnd - 0.5) * rect.halfW * 2.1;
      const py = rect.cy + rect.halfH * (0.62 + rnd * 0.3);
      g.fillCircle(px, py, 2 + rnd * 2.6);
    }
  }

  private drawRock(cx: number, cy: number, radius: number, seed: number): void {
    const g = this.graphics;
    const points = this.buildRockPoints(cx, cy, radius, seed);

    // Base mass.
    g.fillStyle(this.fillColor, 1);
    g.fillPoints(points, true);

    // Shaded lower half gives volume without any gradient shader.
    g.fillStyle(0x000000, 0.22);
    g.fillEllipse(cx, cy + radius * 0.42, radius * 1.7, radius * 0.82);

    // Lit facet on the upper-left, the direction of the game's key light.
    const facet = this.buildRockPoints(
      cx - radius * 0.2,
      cy - radius * 0.24,
      radius * 0.56,
      seed + 11,
    );
    g.fillStyle(this.accentColor, 0.42);
    g.fillPoints(facet, true);
    g.fillStyle(this.edgeColor, 0.32);
    g.fillPoints(
      this.buildRockPoints(cx + radius * 0.26, cy + radius * 0.24, radius * 0.34, seed + 23),
      true,
    );

    // Crisp silhouette + two hairline cracks.
    g.lineStyle(2, this.edgeColor, 0.95);
    g.strokePoints(points, true);
    g.lineStyle(1.2, 0x000000, 0.32);
    const a = this.hash01(seed * 1.3, seed * 0.7);
    g.lineBetween(
      cx + (a - 0.5) * radius * 0.8,
      cy - radius * 0.55,
      cx + (a - 0.5) * radius * 0.4,
      cy + radius * 0.5,
    );
    g.lineBetween(
      cx - radius * 0.35,
      cy + radius * (a - 0.3),
      cx + radius * 0.2,
      cy + radius * (0.1 + a * 0.4),
    );
  }

  private buildRockPoints(
    cx: number,
    cy: number,
    radius: number,
    seed: number,
  ): Phaser.Types.Math.Vector2Like[] {
    const points: Phaser.Types.Math.Vector2Like[] = [];
    const segments = 9;
    for (let i = 0; i < segments; i += 1) {
      const angle = (Math.PI * 2 * i) / segments;
      const jitter = 0.74 + this.hash01(seed + i * 13.1, seed * 0.31 + i) * 0.42;
      points.push({
        x: cx + Math.cos(angle) * radius * jitter,
        y: cy + Math.sin(angle) * radius * jitter * 0.82,
      });
    }
    return points;
  }

  /** Brick-by-brick ruined wall with a broken top edge and mortar gaps. */
  private drawRuinedWall(rect: ObstacleRect): void {
    const g = this.graphics;
    const horizontal = rect.halfW >= rect.halfH;
    const brick = 14;
    const length = horizontal ? rect.halfW * 2 : rect.halfH * 2;
    const thickness = horizontal ? rect.halfH * 2 : rect.halfW * 2;
    const rows = Math.max(1, Math.floor(thickness / brick));
    const columns = Math.max(1, Math.floor(length / (brick * 1.6)));

    g.fillStyle(0x000000, 0.4);
    g.fillRect(
      rect.cx - rect.halfW,
      rect.cy - rect.halfH,
      rect.halfW * 2,
      rect.halfH * 2,
    );

    for (let row = 0; row < rows; row += 1) {
      const offset = row % 2 === 0 ? 0 : brick * 0.8;
      for (let col = 0; col < columns; col += 1) {
        const rnd = this.hash01(rect.cx + col * 9.7 + row * 41, rect.cy - row * 23 + col);
        // Crumble the top row so the wall reads as ruined, not a solid box.
        if (row === 0 && rnd < 0.4) {
          continue;
        }
        const bw = brick * 1.52 * (0.9 + rnd * 0.14);
        const bh = brick * (0.82 + rnd * 0.12);
        const along = -length / 2 + offset + col * brick * 1.6 + bw / 2;
        const across = -thickness / 2 + row * brick + bh / 2;
        const x = horizontal ? rect.cx + along : rect.cx + across;
        const y = horizontal ? rect.cy + across : rect.cy + along;
        const w = horizontal ? bw : bh;
        const h = horizontal ? bh : bw;

        g.fillStyle(rnd > 0.5 ? this.fillColor : this.edgeColor, rnd > 0.5 ? 1 : 0.72);
        g.fillRect(x - w / 2, y - h / 2, w, h);
        g.lineStyle(1, 0x000000, 0.28);
        g.strokeRect(x - w / 2, y - h / 2, w, h);
      }
    }

    g.lineStyle(1.5, this.accentColor, 0.35);
    if (horizontal) {
      g.lineBetween(rect.cx - rect.halfW, rect.cy - rect.halfH * 0.55, rect.cx + rect.halfW, rect.cy - rect.halfH * 0.55);
    } else {
      g.lineBetween(rect.cx - rect.halfW * 0.55, rect.cy - rect.halfH, rect.cx - rect.halfW * 0.55, rect.cy + rect.halfH);
    }
  }

  /** Industrial energy barrier with corner brackets and a bright core line. */
  private drawBarrier(rect: ObstacleRect): void {
    const g = this.graphics;
    const width = rect.halfW * 2;
    const height = rect.halfH * 2;
    const left = rect.cx - rect.halfW;
    const top = rect.cy - rect.halfH;
    const radius = Math.min(rect.halfW, rect.halfH) * 0.35;

    g.fillStyle(this.fillColor, 1);
    g.fillRoundedRect(left, top, width, height, radius);
    g.lineStyle(2, this.edgeColor, 0.9);
    g.strokeRoundedRect(left, top, width, height, radius);

    g.fillStyle(this.accentColor, 0.14);
    g.fillRoundedRect(left + 5, top + 5, width - 10, height - 10, radius);
    g.lineStyle(2, this.accentColor, 0.8);
    const short = Math.min(width, height) * 0.28;
    g.lineBetween(left + 7, top + 7, left + 7 + short, top + 7);
    g.lineBetween(left + 7, top + 7, left + 7, top + 7 + short);
    g.lineBetween(left + width - 7, top + height - 7, left + width - 7 - short, top + height - 7);
    g.lineBetween(left + width - 7, top + height - 7, left + width - 7, top + height - 7 - short);

    if (width >= height) {
      g.lineBetween(left + 12, rect.cy, left + width - 12, rect.cy);
    } else {
      g.lineBetween(rect.cx, top + 12, rect.cx, top + height - 12);
    }
    g.fillStyle(this.accentColor, 0.95);
    g.fillRect(rect.cx - 5, rect.cy - 5, 10, 10);
  }

  /** Deterministic 0..1 noise used only for scenery silhouettes. */
  private hash01(x: number, y: number): number {
    const value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return value - Math.floor(value);
  }
}
