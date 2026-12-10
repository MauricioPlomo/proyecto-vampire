import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { WORLD_DEPTHS } from '../core/constants';
import type { GameConfig, SpatialEntity } from '../core/types';

/**
 * Pooled experience gem entity using white-circle texture tinted cyan/emerald.
 * Supports merging XP value and visual scale when active gem count exceeds threshold.
 */
export class XPGem implements SpatialEntity {
  public x = 0;
  public y = 0;
  public radius = 6;
  public active = false;

  public xpValue = 1;
  public magnetized = false;

  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly baseSize: number;
  private readonly baseRadius: number;
  private readonly baseTint: number;
  private readonly mergedTint: number;
  private readonly usesCustomSprite: boolean;

  constructor(scene: Phaser.Scene, gemConfig: GameConfig['xpGems']) {
    this.baseSize = gemConfig.size;
    this.baseRadius = gemConfig.radius;
    this.baseTint = parseHexColor(gemConfig.color);
    this.mergedTint = parseHexColor(gemConfig.mergedColor);

    const visual = resolveSpriteVisual(
      scene.textures,
      gemConfig.textureKey,
      gemConfig.spritePath,
    );
    this.usesCustomSprite = visual.isCustomSprite;
    this.sprite = scene.add.sprite(0, 0, visual.textureKey);
    this.sprite.setActive(false).setVisible(false).setDepth(WORLD_DEPTHS.xpGem);
  }

  /** Activates and spawns an XP gem at world coordinates. */
  public spawn(x: number, y: number, xpValue: number): void {
    this.x = x;
    this.y = y;
    this.xpValue = xpValue;
    this.magnetized = false;
    this.active = true;

    this.applyVisualScaleAndTint();
    this.sprite.setPosition(x, y).setActive(true).setVisible(true);
  }

  /** Merges additional XP into this gem and increases its scale and highlight tint. */
  public merge(addedXp: number): void {
    this.xpValue += addedXp;
    this.applyVisualScaleAndTint();
  }

  public syncSprite(): void {
    this.sprite.setPosition(this.x, this.y);
  }

  public deactivate(): void {
    this.active = false;
    this.magnetized = false;
    this.xpValue = 1;
    this.sprite.clearTint();
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.sprite.destroy();
  }

  private applyVisualScaleAndTint(): void {
    const scale =
      this.xpValue > 1 ? Math.min(2.6, 1 + Math.log2(this.xpValue) * 0.25) : 1;
    this.radius = this.baseRadius * scale;

    const displaySize = this.baseSize * scale;
    const tint = this.xpValue > 1 ? this.mergedTint : this.baseTint;

    this.sprite.setDisplaySize(displaySize, displaySize);
    this.sprite.clearTint();
    if (!this.usesCustomSprite) {
      this.sprite.setTint(tint);
    }
  }
}
