import Phaser from 'phaser';
import { ObjectPool } from '../core/ObjectPool';
import { FloatingDamageText } from '../entities/FloatingDamageText';

/**
 * Manages floating damage numbers with a strict fixed-capacity ObjectPool
 * (max 40 Text objects), recycling the oldest active item when full.
 */
export class FloatingTextSystem {
  private readonly pool: ObjectPool<FloatingDamageText>;
  private readonly items: FloatingDamageText[] = [];
  private spawnSeq = 0;
  private showDamageNumbers = true;
  private lastCameraZoom = 0;

  constructor(scene: Phaser.Scene, maxCapacity: number) {
    const safeCapacity = Math.max(1, maxCapacity);
    this.pool = new ObjectPool<FloatingDamageText>({
      initialCapacity: safeCapacity,
      factory: () => {
        const item = new FloatingDamageText(scene);
        this.items.push(item);
        return item;
      },
      onRelease: (item) => item.deactivate(),
      onDestroy: (item) => item.destroy(),
      autoExpand: false,
    });
  }

  public get capacity(): number {
    return this.pool.capacity;
  }

  public get activeCount(): number {
    return this.pool.activeCount;
  }

  /** Toggles combat damage numbers; world labels (heals, events) stay visible. */
  public setDamageNumbersVisible(visible: boolean): void {
    this.showDamageNumbers = visible;
  }

  /** Re-rasterises the pooled labels only when the world zoom really moved. */
  public syncTextResolution(cameraZoom: number): void {
    if (Math.abs(cameraZoom - this.lastCameraZoom) < 0.12) {
      return;
    }
    this.lastCameraZoom = cameraZoom;
    for (let i = 0; i < this.items.length; i += 1) {
      this.items[i].setCameraZoom(cameraZoom);
    }
  }

  public spawnDamage(x: number, y: number, amount: number, color = '#fde047'): void {
    if (!this.showDamageNumbers) {
      return;
    }
    const rounded = Math.max(1, Math.round(amount));
    this.spawnLabel(x + (Math.random() - 0.5) * 14, y - 14, `${rounded}`, color);
  }

  /** Spawns a vivid red negative damage number (`-X`) above the player. */
  public spawnPlayerDamage(x: number, y: number, amount: number, color = '#ff4d4d'): void {
    if (!this.showDamageNumbers) {
      return;
    }
    const rounded = Math.max(1, Math.round(amount));
    this.spawnLabel(x + (Math.random() - 0.5) * 10, y - 22, `-${rounded}`, color);
  }

  /** Spawns a short status label (e.g. "+30 HP", "Frenesí") using the bounded text pool. */
  public spawnWorldText(x: number, y: number, label: string, color: string): void {
    this.spawnLabel(x + (Math.random() - 0.5) * 12, y - 20, label, color);
  }

  private spawnLabel(x: number, y: number, label: string, color: string): void {
    let item = this.pool.acquire();
    if (!item) {
      const oldestIndex = this.findOldestActiveIndex();
      if (oldestIndex === -1) {
        return;
      }
      this.pool.releaseAt(oldestIndex);
      item = this.pool.acquire();
      if (!item) {
        return;
      }
    }

    this.spawnSeq += 1;
    item.spawn(x, y, label, color, this.spawnSeq);
  }

  public update(dtSeconds: number, dtMs: number): void {
    const active = this.pool.active;
    for (let i = active.length - 1; i >= 0; i -= 1) {
      if (!active[i].update(dtSeconds, dtMs)) {
        this.pool.releaseAt(i);
      }
    }
  }

  public reset(): void {
    this.pool.releaseAll();
    this.spawnSeq = 0;
  }

  public destroy(): void {
    this.pool.destroy();
  }

  private findOldestActiveIndex(): number {
    const active = this.pool.active;
    if (active.length === 0) {
      return -1;
    }

    let oldestIndex = 0;
    let lowestOrder = active[0].spawnOrder;
    for (let i = 1; i < active.length; i += 1) {
      if (active[i].spawnOrder < lowestOrder) {
        lowestOrder = active[i].spawnOrder;
        oldestIndex = i;
      }
    }
    return oldestIndex;
  }
}
