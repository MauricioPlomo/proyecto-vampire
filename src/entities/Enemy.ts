import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { computeIdlePose, computeWalkPose } from '../core/math';
import type { EnemyArchetype, EnemyConfig, SpatialEntity } from '../core/types';

let nextEnemyId = 1;
const MAX_KNOCKBACK_SPEED = 280;
const KNOCKBACK_DECAY_RATE = 14;
/** Visual-only size boost so 1920x1080 monitors still read enemies clearly. */
const ENEMY_VISUAL_SCALE = 1.18;
/** Mid-era elites are 1.35x larger than their base archetype. */
const MINI_BOSS_SCALE = 1.35;
const HIT_SQUASH_MS = 110;

export type ChaseMode =
  | 'direct'
  | 'intercept'
  | 'flank_left'
  | 'flank_right'
  | 'zigzag'
  | 'explorer';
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
  public isMiniBoss = false;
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
  /** Zigzag lateral wobble clock, advanced only on the hot steering path. */
  public zigzagPhaseMs = 0;
  /** Explorer alternates backing away and charging in; no allocation per frame. */
  public explorerPhase: 'retreat' | 'chase' = 'retreat';
  public explorerTimerMs = 0;
  public aiPhase: EnemyAiPhase = 'chase';
  public aiTimerMs = 0;
  public actionCooldownMs = 0;
  public dashDirX = 0;
  public dashDirY = 0;
  /** Rotates the boss attack pattern so both specials alternate fairly. */
  public bossAttackIndex = 0;

  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly rim: Phaser.GameObjects.Sprite;
  private readonly outline: Phaser.GameObjects.Sprite;
  private readonly shadow: Phaser.GameObjects.Ellipse;
  private miniCrown?: Phaser.GameObjects.Graphics;
  private miniAura?: Phaser.GameObjects.Arc;
  private baseSize = 26;
  private rimAlpha = 0.42;
  private rimTint = 0xf2ece1;
  private hitSquashMs = 0;
  private idleMs = 0;
  private spawnPopMs = 0;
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

    // Light silhouette underneath + soft ground shadow: enemies pop off the
    // busy era floors even when their own palette matches the ground.
    this.outline = scene.add
      .sprite(0, 0, defaultConfig.textureKey)
      .setTintFill(0x070a12)
      .setAlpha(0.62)
      .setActive(false)
      .setVisible(false)
      .setDepth(4.4);
    this.rim = scene.add
      .sprite(0, 0, defaultConfig.textureKey)
      .setActive(false)
      .setVisible(false)
      .setDepth(4.6);
    this.shadow = scene.add
      .ellipse(0, 0, 18, 6, 0x000000, 0.34)
      .setActive(false)
      .setVisible(false)
      .setDepth(4);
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
    this.isMiniBoss = Boolean(config.isMiniBoss);
    this.isBoss = Boolean(config.isBoss);
    this.isFinalBoss = isFinalBoss;
    this.isEventEnemy = false;
    this.configRef = config;

    const eliteScale = this.isMiniBoss ? MINI_BOSS_SCALE : 1;
    this.radius = config.radius * eliteScale;
    this.baseSize = config.size * ENEMY_VISUAL_SCALE * eliteScale;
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
    this.bossAttackIndex = 0;
    this.actionCooldownMs =
      this.archetype === 'shooter' || this.archetype === 'charger'
        ? 450 + Math.random() * 650
        : 0;
    this.dashDirX = 0;
    this.dashDirY = 0;
    this.telegraphing = false;
    this.chaseMode = this.rollChaseMode(this.archetype);
    this.zigzagPhaseMs = Math.random() * 1400;
    this.explorerPhase = 'retreat';
    this.explorerTimerMs = 1000 + Math.random() * 600;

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
    this.idleMs = Math.random() * 2600;
    this.hitSquashMs = 0;
    this.spawnPopMs = 190;
    this.facing = 1;
    this.telegraphScale = 1;
    this.lastDisplayWidth = -1;
    this.lastDisplayHeight = -1;
    this.rimTint = this.isMiniBoss ? 0xa855f7 : this.isBoss ? 0xf0c56a : 0xf2ece1;
    this.rimAlpha = this.isMiniBoss ? 0.72 : this.isBoss ? 0.5 : 0.4;
    const eliteDepth = this.isBoss || this.isMiniBoss;

    this.sprite
      .setTexture(visual.textureKey)
      .setDepth(eliteDepth ? 7 : 5)
      .setPosition(x, y)
      .setRotation(0)
      .setFlipX(false);
    this.outline
      .setTexture(visual.textureKey)
      .setTintFill(0x070a12)
      .setAlpha(0.62)
      .setDepth(eliteDepth ? 6.5 : 4.4)
      .setPosition(x, y)
      .setActive(true)
      .setVisible(true);
    this.rim
      .setTexture(visual.textureKey)
      .setTintFill(this.rimTint)
      .setAlpha(this.rimAlpha)
      .setDepth(eliteDepth ? 6.6 : 4.6)
      .setPosition(x, y)
      .setActive(true)
      .setVisible(true);
    this.shadow
      .setDepth(4)
      .setPosition(x, y + this.baseSize * 0.42)
      .setDisplaySize(this.baseSize * 0.78, this.baseSize * 0.26)
      .setActive(true)
      .setVisible(true);
    this.applyDisplaySize();
    this.applyBaseTint();
    this.syncMiniBossVisual();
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
    this.idleMs += dtMs;
    this.hitSquashMs = Math.max(0, this.hitSquashMs - dtMs);
    this.spawnPopMs = Math.max(0, this.spawnPopMs - dtMs);

    // Ignore teleports (boss recycling, spawn relocation) so the stride never jumps,
    // while still animating charge dashes (up to ~3.5x base speed).
    const maxStep = Math.max((this.speed * 4 * Math.max(dtMs, 1)) / 1000, this.baseSize);
    const walking = moved > 0.01 && moved <= maxStep;

    let bobY = 0;
    let scaleX = 1;
    let scaleY = 1;
    let lean = 0;

    if (walking) {
      const pose = computeWalkPose(
        this.walkPhase,
        moved,
        this.baseSize * 0.8,
        this.baseSize,
        true,
      );
      this.walkPhase = pose.phase;
      bobY = pose.bobY;
      scaleX = pose.scaleX;
      scaleY = pose.scaleY;
      lean = pose.lean * this.facing;
    } else {
      const idle = computeIdlePose(this.idleMs, this.baseSize);
      bobY = idle.bobY;
      scaleX = idle.scaleX;
      scaleY = idle.scaleY;
    }

    if (walking && Math.abs(dx) > 0.01) {
      this.facing = dx < 0 ? -1 : 1;
    }

    if (this.hitSquashMs > 0) {
      const squash = this.hitSquashMs / HIT_SQUASH_MS;
      scaleX *= 1 + squash * 0.18;
      scaleY *= 1 - squash * 0.16;
    }

    if (this.spawnPopMs > 0) {
      const eased = 1 - this.spawnPopMs / 190;
      const pop = 0.5 + 0.5 * (1 - (1 - eased) * (1 - eased));
      scaleX *= pop;
      scaleY *= pop;
    }

    const spriteY = this.y + bobY;
    this.sprite.setPosition(this.x, spriteY);
    this.sprite.setFlipX(this.facing < 0);
    this.sprite.setRotation(lean);
    this.applyDisplaySize(scaleX, scaleY);

    this.outline
      .setPosition(this.x, spriteY)
      .setFlipX(this.facing < 0)
      .setRotation(lean);
    this.rim
      .setPosition(this.x, spriteY)
      .setFlipX(this.facing < 0)
      .setRotation(lean);
    this.shadow.setPosition(this.x, this.y + this.baseSize * 0.42);

    if (this.isMiniBoss && this.miniCrown && this.miniAura) {
      const pulse = 0.5 + 0.5 * Math.sin(this.idleMs / 260);
      this.miniCrown.setPosition(this.x, spriteY);
      this.miniAura
        .setPosition(this.x, this.y + this.baseSize * 0.06)
        .setAlpha(0.55 + pulse * 0.3)
        .setScale(0.96 + pulse * 0.08);
    }
  }

  /** Lazily builds the violet crown and aura only for mid-era elites. */
  private syncMiniBossVisual(): void {
    if (!this.isMiniBoss) {
      this.miniCrown?.setVisible(false).setActive(false);
      this.miniAura?.setVisible(false).setActive(false);
      return;
    }

    if (!this.miniAura) {
      this.miniAura = this.sprite.scene.add
        .circle(this.x, this.y, 1, 0xa855f7, 0.14)
        .setStrokeStyle(2, 0xd8b4fe, 0.55)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(6.3);
    }
    if (!this.miniCrown) {
      this.miniCrown = this.sprite.scene.add.graphics().setDepth(7.2);
    }

    const s = this.baseSize;
    this.miniAura
      .setRadius(s * 0.62)
      .setPosition(this.x, this.y + this.baseSize * 0.06)
      .setVisible(true)
      .setActive(true);

    const crown = this.miniCrown;
    crown.clear();
    crown.fillStyle(0xa855f7, 0.95);
    crown.fillTriangle(-s * 0.3, -s * 0.5, -s * 0.17, -s * 0.76, -s * 0.04, -s * 0.5);
    crown.fillTriangle(-s * 0.12, -s * 0.52, 0, -s * 0.82, s * 0.12, -s * 0.52);
    crown.fillTriangle(s * 0.04, -s * 0.5, s * 0.17, -s * 0.76, s * 0.3, -s * 0.5);
    crown.lineStyle(1.5, 0xf5d0fe, 0.85);
    crown.strokeTriangle(-s * 0.3, -s * 0.5, -s * 0.17, -s * 0.76, -s * 0.04, -s * 0.5);
    crown.strokeTriangle(-s * 0.12, -s * 0.52, 0, -s * 0.82, s * 0.12, -s * 0.52);
    crown.strokeTriangle(s * 0.04, -s * 0.5, s * 0.17, -s * 0.76, s * 0.3, -s * 0.5);
    crown.setPosition(this.x, this.y);
    crown.setVisible(true).setActive(true);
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

    this.hitSquashMs = HIT_SQUASH_MS;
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
    this.isMiniBoss = false;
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
    this.hitSquashMs = 0;
    this.spawnPopMs = 0;
    this.knockbackVx = 0;
    this.knockbackVy = 0;
    this.aiPhase = 'chase';
    this.aiTimerMs = 0;
    this.actionCooldownMs = 0;
    this.zigzagPhaseMs = 0;
    this.explorerPhase = 'retreat';
    this.explorerTimerMs = 0;
    this.contactDamage = 0;
    this.xpValue = 1;
    this.coinDropChanceOverride = null;
    this.coinValueOverride = null;
    this.configRef = undefined;
    this.sprite.clearTint();
    this.sprite.setActive(false).setVisible(false);
    this.outline.setActive(false).setVisible(false);
    this.rim.setActive(false).setVisible(false);
    this.shadow.setActive(false).setVisible(false);
    this.miniCrown?.setActive(false).setVisible(false);
    this.miniAura?.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.sprite.destroy();
    this.outline.destroy();
    this.rim.destroy();
    this.shadow.destroy();
    this.miniCrown?.destroy();
    this.miniAura?.destroy();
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
    // Two silhouette layers (dark contour + light inner rim) keep enemies
    // readable over dark floors and over bright floor tiles alike.
    this.rim.setDisplaySize(width * 1.1 + 2, height * 1.1 + 2);
    this.outline.setDisplaySize(width * 1.22 + 4, height * 1.22 + 4);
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
    // Six movement flavours: two straight, two flanking, one wobbling and one
    // that backs off before committing to the charge.
    const r = Math.random();
    if (r < 0.3) return 'direct';
    if (r < 0.46) return 'intercept';
    if (r < 0.58) return 'flank_left';
    if (r < 0.7) return 'flank_right';
    if (r < 0.86) return 'zigzag';
    return 'explorer';
  }
}
