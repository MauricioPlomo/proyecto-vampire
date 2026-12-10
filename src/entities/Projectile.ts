import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { stepPosition } from '../core/math';
import { ENEMY_PROJECTILE_VISUALS } from '../core/projectileStyles';
import type { EnemyProjectileStyle, SpatialEntity, WeaponConfig } from '../core/types';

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
  /** Rebote Sísmico: one obstacle/border bounce before breaking. */
  public bouncesLeft = 0;
  public color = '#fde047';
  /** Era flavour for enemy shots; null keeps the plain weapon sprite. */
  public style: EnemyProjectileStyle | null = null;
  /** Spectacle weapons: area damage on landing and gentle homing. */
  public splashRadius = 0;
  public explodeOnExpire = false;
  public homingTurnRate = 0;
  /** Overrides the generic trail colour/size when >= 0. */
  public trailColor = -1;
  public trailSize = 5;

  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly hitEnemyIds = new Set<number>();
  private readonly hitPropIds = new Set<number>();
  private remainingLifetimeMs = 0;
  private spinRadPerSec = 0;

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
    style?: EnemyProjectileStyle,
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
    this.bouncesLeft = 0;
    this.color = config.color;
    this.style = style ?? null;
    this.splashRadius = config.splashRadius ?? 0;
    this.homingTurnRate = style ? 0 : config.homingTurnRate ?? 0;
    this.trailSize = config.trailSize ?? 5;
    this.trailColor = -1;
    this.explodeOnExpire = false;
    this.remainingLifetimeMs = config.lifetimeMs;
    this.hitEnemyIds.clear();
    this.hitPropIds.clear();
    this.active = true;

    const visual = resolveSpriteVisual(
      this.sprite.scene.textures,
      config.textureKey,
      config.spritePath,
    );

    const shaped = style ? ENEMY_PROJECTILE_VISUALS[style] : null;
    const aspect = Math.max(0.2, config.projectileAspect ?? 1);
    this.spinRadPerSec = shaped?.spinRadPerSec ?? 0;
    this.sprite
      .setTexture(shaped?.textureKey ?? visual.textureKey)
      .setDisplaySize(
        config.size * (shaped?.lengthScale ?? aspect),
        config.size * (shaped?.widthScale ?? 1),
      )
      .setPosition(x, y)
      .setRotation(Math.atan2(dirY, dirX))
      .clearTint();
    if (!shaped && !visual.isCustomSprite && !config.keepTextureColor) {
      this.sprite.setTint(parseHexColor(config.color));
    }
    this.sprite.setActive(true).setVisible(true);
  }

  /** Re-aims the projectile after a homing correction, keeping its speed. */
  public setDirection(dirX: number, dirY: number): void {
    this.dirX = dirX;
    this.dirY = dirY;
    const speed = Math.hypot(this.vx, this.vy);
    this.vx = dirX * speed;
    this.vy = dirY * speed;
    this.sprite.setRotation(Math.atan2(dirY, dirX));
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

  /** Reflects the projectile on one axis and nudges it clear of the surface. */
  public bounce(axis: 'x' | 'y' | 'both', step = 0): void {
    const speed = Math.hypot(this.vx, this.vy);
    if (axis !== 'y') {
      this.dirX *= -1;
    }
    if (axis !== 'x') {
      this.dirY *= -1;
    }
    this.vx = this.dirX * speed;
    this.vy = this.dirY * speed;
    this.x += this.dirX * step;
    this.y += this.dirY * step;
    this.sprite
      .setPosition(this.x, this.y)
      .setRotation(Math.atan2(this.dirY, this.dirX));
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
    if (this.spinRadPerSec !== 0) {
      this.sprite.rotation += this.spinRadPerSec * dtSeconds;
    }
    return true;
  }

  /** Hides and resets the projectile when returning to the pool. */
  public deactivate(): void {
    this.active = false;
    this.bouncesLeft = 0;
    this.style = null;
    this.spinRadPerSec = 0;
    this.splashRadius = 0;
    this.explodeOnExpire = false;
    this.homingTurnRate = 0;
    this.trailColor = -1;
    this.trailSize = 5;
    this.remainingLifetimeMs = 0;
    this.hitEnemyIds.clear();
    this.hitPropIds.clear();
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.sprite.destroy();
  }
}
