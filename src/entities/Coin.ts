import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { WORLD_DEPTHS } from '../core/constants';
import type { GameConfig, SpatialEntity } from '../core/types';

/**
 * Pooled golden coin pickup dropped by enemies and Era Bosses.
 * Supports merging when active coin count exceeds threshold to preserve 60 FPS.
 */
export class Coin implements SpatialEntity {
  public x = 0;
  public y = 0;
  public radius = 7;
  public active = false;

  public coinValue = 1;
  public magnetized = false;

  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly baseSize: number;
  private readonly baseRadius: number;
  private readonly baseTint: number;
  private readonly mergedTint: number;
  private readonly usesCustomSprite: boolean;

  constructor(scene: Phaser.Scene, coinConfig: GameConfig['coins']) {
    this.baseSize = coinConfig.size;
    this.baseRadius = coinConfig.radius;
    this.baseTint = parseHexColor(coinConfig.color);
    this.mergedTint = parseHexColor(coinConfig.mergedColor);

    const visual = resolveSpriteVisual(
      scene.textures,
      coinConfig.textureKey,
      coinConfig.spritePath,
    );
    this.usesCustomSprite = visual.isCustomSprite;
    this.sprite = scene.add.sprite(0, 0, visual.textureKey);
    this.sprite.setActive(false).setVisible(false).setDepth(WORLD_DEPTHS.coin);
  }

  /** Spawns a golden coin pickup at world coordinates. */
  public spawn(x: number, y: number, coinValue: number): void {
    this.x = x;
    this.y = y;
    this.coinValue = Math.max(1, Math.round(coinValue));
    this.magnetized = false;
    this.active = true;

    this.applyVisualScaleAndTint();
    this.sprite.setPosition(x, y).setActive(true).setVisible(true);
  }

  /** Merges additional value into this coin and scales it up for readability. */
  public merge(addedCoins: number): void {
    this.coinValue += Math.max(1, Math.round(addedCoins));
    this.applyVisualScaleAndTint();
  }

  public syncSprite(): void {
    this.sprite.setPosition(this.x, this.y);
  }

  public deactivate(): void {
    this.active = false;
    this.magnetized = false;
    this.coinValue = 1;
    this.sprite.clearTint();
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.sprite.destroy();
  }

  private applyVisualScaleAndTint(): void {
    const scale =
      this.coinValue > 1 ? Math.min(2.1, 1 + Math.log2(this.coinValue) * 0.2) : 1;
    this.radius = this.baseRadius * scale;

    const displaySize = this.baseSize * scale;
    const tint = this.coinValue > 1 ? this.mergedTint : this.baseTint;

    this.sprite.setDisplaySize(displaySize, displaySize);
    this.sprite.clearTint();
    if (!this.usesCustomSprite) {
      this.sprite.setTint(tint);
    }
  }
}
