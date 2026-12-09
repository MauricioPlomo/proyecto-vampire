import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { stepPosition } from '../core/math';
import type { SpatialEntity, WeaponConfig } from '../core/types';

/**
 * Pooled projectile entity updated with custom linear kinematics.
 * Tracks hit enemy IDs so piercing shots never hit the same enemy twice.
 */
export class Projectile implements SpatialEntity {
  public x = 0;
  public y = 0;
  public radius = 6;
  public active = false;

  public dirX = 0;
  public dirY = 0;
  public vx = 0;
  public vy = 0;
  public damage = 0;
  public pierceLeft = 1;
  public color = '#fde047';

  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly hitEnemyIds = new Set<number>();
  private readonly hitPropIds = new Set<number>();
  private remainingLifetimeMs = 0;

  constructor(scene: Phaser.Scene, defaultConfig: WeaponConfig) {
    this.sprite = scene.add.sprite(0, 0, defaultConfig.textureKey);
    this.sprite.setActive(false).setVisible(false).setDepth(8);
  }

  /** Activates and launches a projectile along a unit direction vector. */
  public spawn(
    x: number,
    y: number,
    dirX: number,
    dirY: number,
    config: WeaponConfig,
    bonusPierce = 0,
  ): void {
    this.x = x;
    this.y = y;
    this.radius = config.radius;
    this.dirX = dirX;
    this.dirY = dirY;
    this.vx = dirX * config.projectileSpeed;
    this.vy = dirY * config.projectileSpeed;
    this.damage = config.damage;
    this.pierceLeft = config.pierce + bonusPierce;
    this.color = config.color;
    this.remainingLifetimeMs = config.lifetimeMs;
    this.hitEnemyIds.clear();
    this.hitPropIds.clear();
    this.active = true;

    const visual = resolveSpriteVisual(
      this.sprite.scene.textures,
      config.textureKey,
      config.spritePath,
    );

    this.sprite
      .setTexture(visual.textureKey)
      .setDisplaySize(config.size, config.size)
      .setPosition(x, y)
      .setRotation(Math.atan2(dirY, dirX))
      .clearTint();
    if (!visual.isCustomSprite) {
      this.sprite.setTint(parseHexColor(config.color));
    }
    this.sprite.setActive(true).setVisible(true);
  }

  public hasHitEnemy(enemyId: number): boolean {
    return this.hitEnemyIds.has(enemyId);
  }

  public markHitEnemy(enemyId: number): void {
    this.hitEnemyIds.add(enemyId);
  }

  public hasHitProp(propId: number): boolean {
    return this.hitPropIds.has(propId);
  }

  public markHitProp(propId: number): void {
    this.hitPropIds.add(propId);
  }

  /** Integrates projectile movement; returns false when lifetime expires. */
  public update(dtSeconds: number, dtMs: number): boolean {
    if (!this.active) {
      return false;
    }

    this.remainingLifetimeMs -= dtMs;
    if (this.remainingLifetimeMs <= 0) {
      this.active = false;
      return false;
    }

    const next = stepPosition(this.x, this.y, this.vx, this.vy, 1, dtSeconds);
    this.x = next.x;
    this.y = next.y;
    this.sprite.setPosition(this.x, this.y);
    return true;
  }

  /** Hides and resets the projectile when returning to the pool. */
  public deactivate(): void {
    this.active = false;
    this.remainingLifetimeMs = 0;
    this.hitEnemyIds.clear();
    this.hitPropIds.clear();
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.sprite.destroy();
  }
}
