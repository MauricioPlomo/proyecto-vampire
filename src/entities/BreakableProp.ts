import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { WORLD_DEPTHS } from '../core/constants';
import type { BreakablePropConfig, SpatialEntity } from '../core/types';

let nextPropId = 1;

/**
 * Pooled destructible world structure themed per era (urn/totem, barrel/crate, capsule/beacon).
 * Takes damage from player projectiles and drops pickups from pickups.json when destroyed.
 */
export class BreakableProp implements SpatialEntity {
  public readonly id: number;
  public x = 0;
  public y = 0;
  public radius = 14;
  public active = false;

  public hp = 0;
  public maxHp = 0;
  public configRef?: BreakablePropConfig;

  private readonly sprite: Phaser.GameObjects.Sprite;
  private baseSize = 28;
  private baseTint = 0xffffff;
  private hitFlashTint = 0xf2ece1;
  private hitFlashRemainingMs = 0;
  private usesCustomSprite = false;

  constructor(scene: Phaser.Scene, defaultTextureKey: string) {
    this.id = nextPropId;
    nextPropId += 1;

    this.sprite = scene.add.sprite(0, 0, defaultTextureKey);
    this.sprite.setActive(false).setVisible(false).setDepth(WORLD_DEPTHS.breakableProp);
  }

  public spawn(x: number, y: number, config: BreakablePropConfig): void {
    this.x = x;
    this.y = y;
    this.radius = config.radius;
    this.baseSize = config.size;
    this.hp = config.maxHp;
    this.maxHp = config.maxHp;
    this.configRef = config;
    this.hitFlashRemainingMs = 0;
    this.active = true;

    const visual = resolveSpriteVisual(
      this.sprite.scene.textures,
      config.textureKey,
      config.spritePath,
    );
    this.usesCustomSprite = visual.isCustomSprite;
    this.baseTint = this.usesCustomSprite ? 0xffffff : parseHexColor(config.color);
    this.hitFlashTint = parseHexColor(config.hitFlashColor);

    this.sprite
      .setTexture(visual.textureKey)
      .setDisplaySize(config.size, config.size)
      .setPosition(x, y)
      .setRotation(0);
    this.applyBaseTint();
    this.sprite.setActive(true).setVisible(true);
  }

  /** Applies damage and triggers a brief hit flash; returns true if destroyed. */
  public takeDamage(amount: number): boolean {
    if (!this.active || amount <= 0) {
      return false;
    }

    this.hp -= amount;
    if (this.hp <= 0) {
      this.hp = 0;
      this.active = false;
      return true;
    }

    this.hitFlashRemainingMs = 75;
    this.sprite.setTintFill(this.hitFlashTint);
    this.sprite.setDisplaySize(this.baseSize * 1.08, this.baseSize * 0.92);
    return false;
  }

  public updateFlash(dtMs: number): void {
    if (this.hitFlashRemainingMs <= 0) {
      return;
    }
    this.hitFlashRemainingMs -= dtMs;
    if (this.hitFlashRemainingMs <= 0) {
      this.hitFlashRemainingMs = 0;
      this.sprite.setDisplaySize(this.baseSize, this.baseSize);
      this.applyBaseTint();
    }
  }

  public deactivate(): void {
    this.active = false;
    this.usesCustomSprite = false;
    this.hitFlashRemainingMs = 0;
    this.configRef = undefined;
    this.sprite.clearTint();
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.sprite.destroy();
  }

  private applyBaseTint(): void {
    this.sprite.clearTint();
    if (!this.usesCustomSprite) {
      this.sprite.setTint(this.baseTint);
    }
  }
}
