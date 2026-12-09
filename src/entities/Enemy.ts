import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { computeWalkPose } from '../core/math';
import type { EnemyArchetype, EnemyConfig, SpatialEntity } from '../core/types';

let nextEnemyId = 1;
const MAX_KNOCKBACK_SPEED = 280;
const KNOCKBACK_DECAY_RATE = 14;

export type ChaseMode = 'direct' | 'intercept' | 'flank_left' | 'flank_right';
export type EnemyAiPhase = 'chase' | 'telegraph' | 'dashing' | 'cooldown';

/**
 * Pooled enemy entity supporting varied chase steering, shooter/charger telegraphing,
 * bosses, scaled stats, and exponential-decay knockback.
 */
export class Enemy implements SpatialEntity {
  public readonly id: number;
  public x = 0;
  public y = 0;
  public radius = 12;
  public active = false;

  public typeId = '';
  public name = '';
  public archetype: EnemyArchetype = 'chaser';
  public isBoss = false;
  public isFinalBoss = false;
  public isEventEnemy = false;
  public configRef?: EnemyConfig;

  public speed = 0;
  public hp = 0;
  public maxHp = 0;
  public contactDamage = 0;
  public xpValue = 1;
  public coinDropChanceOverride: number | null = null;
  public coinValueOverride: number | null = null;

  public chaseMode: ChaseMode = 'direct';
  public aiPhase: EnemyAiPhase = 'chase';
  public aiTimerMs = 0;
  public actionCooldownMs = 0;
  public dashDirX = 0;
  public dashDirY = 0;

  private readonly sprite: Phaser.GameObjects.Sprite;
  private baseSize = 26;
  private baseTint = 0xffffff;
  private usesCustomSprite = false;
  private hitFlashTint = 0xffffff;
  private hitFlashDurationMs = 80;
  private hitFlashRemainingMs = 0;
  private telegraphing = false;
  private telegraphScale = 1;
  private walkPhase = 0;
  private facing = 1;
  private prevX = 0;
  private prevY = 0;
  private lastDisplayWidth = -1;
  private lastDisplayHeight = -1;
  private knockbackResistance = 0;
  private knockbackVx = 0;
  private knockbackVy = 0;

  constructor(scene: Phaser.Scene, defaultConfig: EnemyConfig) {
    this.id = nextEnemyId;
    nextEnemyId += 1;

    this.sprite = scene.add.sprite(0, 0, defaultConfig.textureKey);
    this.sprite.setActive(false).setVisible(false).setDepth(5);
  }

  /** Activates and initializes the enemy with scaling and chase behavior. */
  public spawn(
    x: number,
    y: number,
    config: EnemyConfig,
    hpScale = 1,
    speedScale = 1,
    isFinalBoss = false,
  ): void {
    this.x = x;
    this.y = y;
    this.typeId = config.id;
    this.name = config.name;
    this.archetype = config.archetype ?? 'chaser';
    this.isBoss = Boolean(config.isBoss || this.archetype === 'boss');
    this.isFinalBoss = isFinalBoss;
    this.isEventEnemy = false;
    this.configRef = config;

    this.radius = config.radius;
    this.baseSize = config.size;
    this.speed = config.speed * speedScale;
    const scaledHp = Math.max(1, Math.round(config.maxHp * hpScale));
    this.hp = scaledHp;
    this.maxHp = scaledHp;
    this.contactDamage = config.contactDamage;
    this.xpValue = config.xpValue;
    this.coinDropChanceOverride = null;
    this.coinValueOverride = null;
    this.knockbackResistance = config.knockbackResistance ?? 0;
    this.knockbackVx = 0;
    this.knockbackVy = 0;

    this.aiPhase = 'chase';
    this.aiTimerMs = 0;
    this.actionCooldownMs =
      this.archetype === 'shooter' || this.archetype === 'charger'
        ? 450 + Math.random() * 650
        : 0;
    this.dashDirX = 0;
    this.dashDirY = 0;
    this.telegraphing = false;
    this.chaseMode = this.rollChaseMode(this.archetype);

    const visual = resolveSpriteVisual(
      this.sprite.scene.textures,
      config.textureKey,
      config.spritePath,
    );
    this.usesCustomSprite = visual.isCustomSprite;
    this.baseTint = this.usesCustomSprite ? 0xffffff : parseHexColor(config.color);
    this.hitFlashTint = parseHexColor(config.hitFlashColor);
    this.hitFlashDurationMs = config.hitFlashDurationMs;
    this.hitFlashRemainingMs = 0;
    this.active = true;

    this.prevX = x;
    this.prevY = y;
    this.walkPhase = 0;
    this.facing = 1;
    this.telegraphScale = 1;
    this.lastDisplayWidth = -1;
    this.lastDisplayHeight = -1;

    this.sprite
      .setTexture(visual.textureKey)
      .setDepth(this.isBoss ? 7 : 5)
      .setPosition(x, y)
      .setRotation(0)
      .setFlipX(false);
    this.applyDisplaySize();
    this.applyBaseTint();
    this.sprite.setActive(true).setVisible(true);
  }

  /** Applies random event wave reward/visual modifiers on top of base spawn stats. */
  public applyEventModifiers(mods: {
    xpMultiplier?: number;
    coinMultiplier?: number;
    guaranteedCoinDrop?: boolean;
    tintColor?: string;
    sizeScale?: number;
  }): void {
    this.isEventEnemy = true;
    if (mods.xpMultiplier !== undefined && mods.xpMultiplier !== 1) {
      this.xpValue = Math.max(1, Math.round(this.xpValue * mods.xpMultiplier));
    }
    if (mods.guaranteedCoinDrop) {
      this.coinDropChanceOverride = 1;
    }
    if (mods.coinMultiplier !== undefined && mods.coinMultiplier !== 1) {
      const baseValue = this.configRef?.coinValue ?? 1;
      this.coinValueOverride = Math.max(1, Math.round(baseValue * mods.coinMultiplier));
    }
    if (mods.sizeScale !== undefined && mods.sizeScale !== 1) {
      this.baseSize = Math.round(this.baseSize * mods.sizeScale);
      this.radius = Math.round(this.radius * mods.sizeScale);
      this.lastDisplayWidth = -1;
      this.lastDisplayHeight = -1;
      this.applyDisplaySize();
    }
    if (mods.tintColor && !this.usesCustomSprite) {
      this.baseTint = parseHexColor(mods.tintColor);
      this.applyBaseTint();
    }
  }

  /** Toggles bright telegraph wind-up warning feedback for shooters/chargers. */
  public setTelegraphVisual(active: boolean, pulse = false, color = 0xffffff): void {
    if (active) {
      this.telegraphing = true;
      this.telegraphScale = pulse ? 1.24 : 1.14;
      this.sprite.setTintFill(color);
      this.applyDisplaySize();
    } else if (this.telegraphing) {
      this.telegraphing = false;
      this.telegraphScale = 1;
      this.applyDisplaySize();
      if (this.hitFlashRemainingMs <= 0) {
        this.applyBaseTint();
      }
    }
  }

  /** Adds a short impulse away from the impact direction. */
  public applyKnockback(dirX: number, dirY: number, impulseSpeed: number): void {
    const effectiveness = Math.max(0.05, 1 - this.knockbackResistance);
    const impulse = impulseSpeed * effectiveness;
    this.knockbackVx = Math.max(
      -MAX_KNOCKBACK_SPEED,
      Math.min(MAX_KNOCKBACK_SPEED, this.knockbackVx + dirX * impulse),
    );
    this.knockbackVy = Math.max(
      -MAX_KNOCKBACK_SPEED,
      Math.min(MAX_KNOCKBACK_SPEED, this.knockbackVy + dirY * impulse),
    );
  }

  /** Integrates and decays any active knockback velocity. */
  public stepKnockback(dtSeconds: number): void {
    if (this.knockbackVx === 0 && this.knockbackVy === 0) {
      return;
    }

    this.x += this.knockbackVx * dtSeconds;
    this.y += this.knockbackVy * dtSeconds;

    const damp = Math.exp(-KNOCKBACK_DECAY_RATE * dtSeconds);
    this.knockbackVx *= damp;
    this.knockbackVy *= damp;

    if (Math.abs(this.knockbackVx) < 1 && Math.abs(this.knockbackVy) < 1) {
      this.knockbackVx = 0;
      this.knockbackVy = 0;
    }
  }

  /**
   * Syncs the sprite transform and advances the procedural walk cycle.
   * Front-facing art is flipped and bobbed; it is never rotated towards the
   * player, which used to make every enemy spin on its own axis.
   */
  public syncSprite(dtMs = 16): void {
    const dx = this.x - this.prevX;
    const dy = this.y - this.prevY;
    const moved = Math.hypot(dx, dy);

    this.prevX = this.x;
    this.prevY = this.y;

    // Ignore teleports (boss recycling, spawn relocation) so the stride never jumps,
    // while still animating charge dashes (up to ~3.5x base speed).
    const maxStep = Math.max((this.speed * 4 * Math.max(dtMs, 1)) / 1000, this.baseSize);
    const walking = moved > 0.01 && moved <= maxStep;
    const pose = computeWalkPose(
      this.walkPhase,
      moved,
      this.baseSize * 0.8,
      this.baseSize,
      walking,
    );
    this.walkPhase = pose.phase;

    if (walking && Math.abs(dx) > 0.01) {
      this.facing = dx < 0 ? -1 : 1;
    }

    this.sprite.setPosition(this.x, this.y + pose.bobY);
    this.sprite.setFlipX(this.facing < 0);
    this.applyDisplaySize(pose.scaleX, pose.scaleY);
  }

  /** Applies damage and triggers a brief hit flash; returns true if killed. */
  public takeDamage(amount: number): boolean {
    if (!this.active) {
      return false;
    }

    this.hp -= amount;
    if (this.hp <= 0) {
      this.hp = 0;
      this.active = false;
      return true;
    }

    if (!this.telegraphing) {
      this.hitFlashRemainingMs = this.hitFlashDurationMs;
      this.sprite.setTintFill(this.hitFlashTint);
    }
    return false;
  }

  /** Advances the hit-flash timer and restores normal tint when finished. */
  public updateFlash(dtMs: number): void {
    if (this.hitFlashRemainingMs <= 0) {
      return;
    }
    this.hitFlashRemainingMs -= dtMs;
    if (this.hitFlashRemainingMs <= 0) {
      this.hitFlashRemainingMs = 0;
      if (!this.telegraphing) {
        this.applyBaseTint();
      }
    }
  }

  /** Hides and resets the enemy when returning to the pool. */
  public deactivate(): void {
    this.active = false;
    this.isBoss = false;
    this.isFinalBoss = false;
    this.isEventEnemy = false;
    this.usesCustomSprite = false;
    this.telegraphing = false;
    this.telegraphScale = 1;
    this.walkPhase = 0;
    this.facing = 1;
    this.prevX = 0;
    this.prevY = 0;
    this.lastDisplayWidth = -1;
    this.lastDisplayHeight = -1;
    this.hitFlashRemainingMs = 0;
    this.knockbackVx = 0;
    this.knockbackVy = 0;
    this.aiPhase = 'chase';
    this.aiTimerMs = 0;
    this.actionCooldownMs = 0;
    this.contactDamage = 0;
    this.xpValue = 1;
    this.coinDropChanceOverride = null;
    this.coinValueOverride = null;
    this.configRef = undefined;
    this.sprite.clearTint();
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.sprite.destroy();
  }

  /** Applies base size, telegraph emphasis and per-frame stride deformation. */
  private applyDisplaySize(stretchX = 1, stretchY = 1): void {
    const width = this.baseSize * this.telegraphScale * stretchX;
    const height = this.baseSize * this.telegraphScale * stretchY;
    if (width === this.lastDisplayWidth && height === this.lastDisplayHeight) {
      return;
    }
    this.lastDisplayWidth = width;
    this.lastDisplayHeight = height;
    this.sprite.setDisplaySize(width, height);
  }

  private applyBaseTint(): void {
    this.sprite.clearTint();
    if (!this.usesCustomSprite) {
      this.sprite.setTint(this.baseTint);
    }
  }

  private rollChaseMode(archetype: EnemyArchetype): ChaseMode {
    if (archetype !== 'chaser') {
      return 'direct';
    }
    const r = Math.random();
    if (r < 0.45) return 'direct';
    if (r < 0.7) return 'intercept';
    return r < 0.85 ? 'flank_left' : 'flank_right';
  }
}
