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
    const left = rect.cx - rect.halfW;
    const top = rect.cy - rect.halfH;
    const g = this.graphics;

    // Ground shadow keeps the block readable over busy floor tiles.
    g.fillStyle(0x000000, 0.24);
    g.fillRoundedRect(left + 3, top + 5, width, height, Math.min(rect.halfW, rect.halfH, 14));

    g.fillStyle(this.fillColor, 1);
    g.lineStyle(2, this.edgeColor, 0.85);

    if (rect.shape === 'barrier') {
      const radius = Math.min(rect.halfW, rect.halfH) * 0.5;
      g.fillRoundedRect(left, top, width, height, radius);
      g.strokeRoundedRect(left, top, width, height, radius);
      g.lineStyle(2, this.accentColor, 0.75);
      if (width >= height) {
        g.lineBetween(left + 8, rect.cy, left + width - 8, rect.cy);
      } else {
        g.lineBetween(rect.cx, top + 8, rect.cx, top + height - 8);
      }
      g.fillStyle(this.accentColor, 0.9);
      g.fillRect(rect.cx - 4, rect.cy - 4, 8, 8);
      return;
    }

    if (rect.shape === 'ruin') {
      g.fillRect(left, top, width, height);
      g.strokeRect(left, top, width, height);
      g.lineStyle(1.5, this.accentColor, 0.45);
      const step = 36;
      if (width >= height) {
        for (let x = left + step; x < left + width - 6; x += step) {
          g.lineBetween(x, top + 4, x, top + height - 4);
        }
        g.lineBetween(left, rect.cy, left + width, rect.cy);
      } else {
        for (let y = top + step; y < top + height - 6; y += step) {
          g.lineBetween(left + 4, y, left + width - 4, y);
        }
        g.lineBetween(rect.cx, top, rect.cx, top + height);
      }
      return;
    }

    // Rock/boulder: rounded mass with a lit top-left facet and a crack.
    const radius = Math.min(rect.halfW, rect.halfH) * 0.55;
    g.fillRoundedRect(left, top, width, height, radius);
    g.strokeRoundedRect(left, top, width, height, radius);
    g.fillStyle(this.accentColor, 0.35);
    g.fillRoundedRect(
      left + 5,
      top + 5,
      width * 0.45,
      height * 0.32,
      Math.min(radius, 8),
    );
    g.lineStyle(1.5, this.accentColor, 0.5);
    g.lineBetween(
      rect.cx - rect.halfW * 0.2,
      rect.cy - rect.halfH * 0.35,
      rect.cx + rect.halfW * 0.4,
      rect.cy + rect.halfH * 0.45,
    );
  }
}
