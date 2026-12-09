import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { computeWalkPose, stepPosition } from '../core/math';
import type { GameConfig, Vec2 } from '../core/types';

/**
 * Player entity moved exclusively with custom vector math (no Phaser physics).
 */
export class Player {
  public x: number;
  public y: number;
  public vx = 0;
  public vy = 0;
  public isDying = false;
  public godMode = false;
  public readonly radius: number;

  private readonly baseSpeed: number;
  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly hpBarBg: Phaser.GameObjects.Rectangle;
  private readonly hpBarFill: Phaser.GameObjects.Rectangle;
  private readonly hpBarWidth: number;
  private readonly hpBarOffsetY: number;
  private readonly hpHighColor: number;
  private readonly hpMidColor: number;
  private readonly hpLowColor: number;
  private lastHpBarColor = -1;

  private readonly defaultTextureKey: string;
  private readonly defaultSpritePath?: string;
  private readonly spriteSize: number;
  private readonly defaultTintColor: number;
  private walkPhase = 0;
  private facing = 1;
  private bobOffsetY = 0;
  private lastDisplayWidth = -1;
  private lastDisplayHeight = -1;
  private activeTextureKey = '';
  private baseTint: number;
  private usesCustomSprite: boolean;
  private readonly hitFlashTint: number;
  private readonly hitFlashDurationMs: number;
  private readonly invulnerabilityMs: number;
  private hitFlashRemainingMs = 0;
  private invulnerabilityRemainingMs = 0;

  constructor(
    scene: Phaser.Scene,
    config: GameConfig['player'],
    initialEraSpritePath?: string,
  ) {
    this.x = config.spawnX;
    this.y = config.spawnY;
    this.baseSpeed = config.speed;
    this.radius = config.size / 2;

    this.defaultTextureKey = config.textureKey;
    this.defaultSpritePath = config.spritePath;
    this.spriteSize = config.size;
    this.defaultTintColor = parseHexColor(config.color);
    this.baseTint = this.defaultTintColor;
    this.usesCustomSprite = false;
    this.hitFlashTint = parseHexColor(config.hitFlashColor);
    this.hitFlashDurationMs = config.hitFlashDurationMs;
    this.invulnerabilityMs = config.invulnerabilityMs;

    this.sprite = scene.add.sprite(this.x, this.y, config.textureKey);
    this.sprite.setDepth(10);
    this.applyEraSprite(initialEraSpritePath);

    const barCfg = config.hpBar;
    this.hpBarWidth = barCfg.width;
    this.hpBarOffsetY = barCfg.offsetY;
    this.hpHighColor = parseHexColor(barCfg.highColor);
    this.hpMidColor = parseHexColor(barCfg.midColor);
    this.hpLowColor = parseHexColor(barCfg.lowColor);

    this.hpBarBg = scene.add
      .rectangle(
        this.x,
        this.y + this.hpBarOffsetY,
        barCfg.width + 2,
        barCfg.height + 2,
        parseHexColor(barCfg.bgColor),
        0.92,
      )
      .setStrokeStyle(1, parseHexColor(barCfg.borderColor), 0.9)
      .setDepth(11);

    this.hpBarFill = scene.add
      .rectangle(
        this.x - barCfg.width / 2,
        this.y + this.hpBarOffsetY,
        barCfg.width,
        barCfg.height,
        this.hpHighColor,
        1,
      )
      .setOrigin(0, 0.5)
      .setDepth(12);
    this.lastHpBarColor = this.hpHighColor;
  }

  /** Advances player coordinates using custom math integration. */
  public update(dtSeconds: number, dtMs: number, moveInput: Vec2, speedMultiplier = 1): void {
    if (this.isDying) {
      this.vx = 0;
      this.vy = 0;
      return;
    }

    const effectiveSpeed = this.baseSpeed * speedMultiplier;
    this.vx = moveInput.x * effectiveSpeed;
    this.vy = moveInput.y * effectiveSpeed;

    const prevX = this.x;
    const prevY = this.y;
    const next = stepPosition(this.x, this.y, moveInput.x, moveInput.y, effectiveSpeed, dtSeconds);
    this.x = next.x;
    this.y = next.y;

    const moved = Math.hypot(this.x - prevX, this.y - prevY);
    const pose = computeWalkPose(
      this.walkPhase,
      moved,
      this.spriteSize * 0.8,
      this.spriteSize,
      moved > 0.01,
    );
    this.walkPhase = pose.phase;
    this.bobOffsetY = pose.bobY;
    if (moved > 0.01 && Math.abs(this.x - prevX) > 0.01) {
      this.facing = this.x < prevX ? -1 : 1;
    }

    this.sprite.setPosition(this.x, this.y + this.bobOffsetY);
    this.sprite.setFlipX(this.facing < 0);
    this.applyDisplaySize(pose.scaleX, pose.scaleY);
    this.hpBarBg.setPosition(this.x, this.y + this.hpBarOffsetY);
    this.hpBarFill.setPosition(this.x - this.hpBarWidth / 2, this.y + this.hpBarOffsetY);

    if (this.invulnerabilityRemainingMs > 0) {
      this.invulnerabilityRemainingMs = Math.max(0, this.invulnerabilityRemainingMs - dtMs);
      if (this.invulnerabilityRemainingMs > 0) {
        const blinkOn = Math.floor(this.invulnerabilityRemainingMs / 65) % 2 === 0;
        this.sprite.setAlpha(blinkOn ? 1 : 0.28);
      } else {
        this.sprite.setAlpha(1);
      }
    }

    if (this.hitFlashRemainingMs > 0) {
      this.hitFlashRemainingMs -= dtMs;
      if (this.hitFlashRemainingMs <= 0) {
        this.hitFlashRemainingMs = 0;
        this.sprite.clearTint();
        if (!this.usesCustomSprite) {
          this.sprite.setTint(this.baseTint);
        }
      }
    }
  }

  /** Moves the player (and its health bar) after external collision correction. */
  public setPosition(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.sprite.setPosition(x, y + this.bobOffsetY);
    this.hpBarBg.setPosition(x, y + this.hpBarOffsetY);
    this.hpBarFill.setPosition(x - this.hpBarWidth / 2, y + this.hpBarOffsetY);
  }

  /** Freezes player and flashes bright impact color for death hitstop. */
  public enterDeathImpact(): void {
    this.isDying = true;
    this.vx = 0;
    this.vy = 0;
    this.invulnerabilityRemainingMs = 0;
    this.hitFlashRemainingMs = 0;
    this.sprite.setAlpha(1).setTintFill(this.hitFlashTint);
    this.syncHpBar(0, 1);
  }

  /** Hides the player sprite and HP bar when shattering into death fragments. */
  public shatterHide(): void {
    this.sprite.setVisible(false);
    this.hpBarBg.setVisible(false);
    this.hpBarFill.setVisible(false);
  }

  /** Updates the world-space health bar beneath the player using high-contrast thresholds. */
  public syncHpBar(hp: number, maxHp: number): void {
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
    this.hpBarFill.width = this.hpBarWidth * ratio;

    const nextColor =
      ratio > 0.5 ? this.hpHighColor : ratio > 0.25 ? this.hpMidColor : this.hpLowColor;
    if (this.lastHpBarColor !== nextColor) {
      this.lastHpBarColor = nextColor;
      this.hpBarFill.setFillStyle(nextColor, 1);
    }
  }

  /**
   * Attempts to apply contact damage feedback respecting brief invulnerability frames.
   * Returns true when damage should be deducted.
   */
  public tryTriggerContactHit(): boolean {
    if (this.isDying || this.godMode || this.invulnerabilityRemainingMs > 0) {
      return false;
    }
    this.invulnerabilityRemainingMs = this.invulnerabilityMs;
    this.sprite.setAlpha(0.28);
    if (this.hitFlashRemainingMs <= 0) {
      this.sprite.setTintFill(this.hitFlashTint);
    }
    this.hitFlashRemainingMs = this.hitFlashDurationMs;
    return true;
  }

  /** Grants non-flashing damage immunity (e.g. while opening a Boss Chest). */
  public grantInvulnerability(durationMs: number): void {
    if (this.isDying || durationMs <= 0) {
      return;
    }
    this.invulnerabilityRemainingMs = Math.max(this.invulnerabilityRemainingMs, durationMs);
  }

  /** Exposes the underlying sprite so cameras can track it cleanly. */
  public getSprite(): Phaser.GameObjects.Sprite {
    return this.sprite;
  }

  /**
   * Switches the player texture to the current era sprite when preloaded, falling back
   * cleanly to `game.json -> player.spritePath` or the base white-square geometry.
   */
  public applyEraSprite(eraSpritePath?: string): boolean {
    const textures = this.sprite.scene.textures;
    let visual = eraSpritePath
      ? resolveSpriteVisual(textures, this.defaultTextureKey, eraSpritePath)
      : { textureKey: this.defaultTextureKey, isCustomSprite: false };

    if (!visual.isCustomSprite) {
      visual = resolveSpriteVisual(textures, this.defaultTextureKey, this.defaultSpritePath);
    }

    const nextCustom = visual.isCustomSprite;
    const changed =
      this.activeTextureKey !== visual.textureKey || this.usesCustomSprite !== nextCustom;

    this.activeTextureKey = visual.textureKey;
    this.usesCustomSprite = nextCustom;
    this.baseTint = nextCustom ? 0xffffff : this.defaultTintColor;

    this.sprite.setTexture(visual.textureKey);
    this.sprite.setDisplaySize(this.spriteSize, this.spriteSize);
    this.lastDisplayWidth = this.spriteSize;
    this.lastDisplayHeight = this.spriteSize;
    if (this.hitFlashRemainingMs <= 0 && !this.isDying) {
      this.sprite.clearTint();
      if (!this.usesCustomSprite) {
        this.sprite.setTint(this.baseTint);
      }
    }
    return changed;
  }

  /** Applies the per-frame stride deformation without redundant transform writes. */
  private applyDisplaySize(stretchX = 1, stretchY = 1): void {
    const width = this.spriteSize * stretchX;
    const height = this.spriteSize * stretchY;
    if (width === this.lastDisplayWidth && height === this.lastDisplayHeight) {
      return;
    }
    this.lastDisplayWidth = width;
    this.lastDisplayHeight = height;
    this.sprite.setDisplaySize(width, height);
  }

  /** Releases visual resources when the scene shuts down. */
  public destroy(): void {
    this.sprite.destroy();
    this.hpBarBg.destroy();
    this.hpBarFill.destroy();
  }
}
