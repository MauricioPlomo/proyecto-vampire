import Phaser from 'phaser';
import {
  getCustomSpriteKey,
  normalizePublicAssetPath,
  parseHexColor,
  resolveSpriteVisual,
  weaponsConfig,
} from '../config';
import { PLAYER_STONE_WALK } from '../core/constants';
import { computeIdlePose, computeWalkPose, stepPosition } from '../core/math';
import type { CharacterConfig, GameConfig, Vec2 } from '../core/types';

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
  private readonly rim: Phaser.GameObjects.Sprite;
  private readonly outline: Phaser.GameObjects.Sprite;
  private readonly shadow: Phaser.GameObjects.Ellipse;
  private readonly hpBarBg: Phaser.GameObjects.Rectangle;
  private readonly hpBarFill: Phaser.GameObjects.Rectangle;
  private readonly hpBarWidth: number;
  private readonly hpBarOffsetY: number;
  private readonly frenzyAura: Phaser.GameObjects.Graphics;
  private readonly frenzyBarBg: Phaser.GameObjects.Rectangle;
  private readonly frenzyBarFill: Phaser.GameObjects.Rectangle;
  private readonly frenzyBarOffsetY: number;
  private frenzyActive = false;
  private frenzyPulseMs = 0;
  private readonly hpHighColor: number;
  private readonly hpMidColor: number;
  private readonly hpLowColor: number;
  private lastHpBarColor = -1;

  private readonly defaultTextureKey: string;
  private readonly defaultSpritePath?: string;
  private readonly spriteSize: number;
  private readonly defaultTintColor: number;
  private walkPhase = 0;
  private idleMs = 0;
  private facing = 1;
  private bobOffsetY = 0;
  private hitSquashMs = 0;
  private shootPulseMs = 0;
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
  private transforming = false;
  private characterTint: number | null = null;
  private readonly character?: CharacterConfig;
  private heldWeapon?: Phaser.GameObjects.Image;
  /** Set while the Stone-era walk sheet owns the body; null on other eras. */
  private walkSheetKey: string | null = null;

  constructor(
    scene: Phaser.Scene,
    config: GameConfig['player'],
    initialEraSpritePath?: string,
    character?: CharacterConfig,
  ) {
    this.character = character;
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
    // Dark contour + warm silhouette frame + grounded shadow, so the hero
    // never blends into any era floor.
    this.outline = scene.add
      .sprite(this.x, this.y, config.textureKey)
      .setTintFill(0x070a12)
      .setAlpha(0.7)
      .setDepth(9.4);
    this.rim = scene.add
      .sprite(this.x, this.y, config.textureKey)
      .setTintFill(0x8ff5ea)
      .setAlpha(0.45)
      .setDepth(9.6);
    this.shadow = scene.add
      .ellipse(this.x, this.y + config.size * 0.42, config.size * 0.8, config.size * 0.26, 0x000000, 0.36)
      .setDepth(9);
    this.applyEraSprite(initialEraSpritePath);
    this.buildClassIdentity();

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

    // Frenzy readout lives in world space, right under the health bar.
    this.frenzyBarOffsetY = this.hpBarOffsetY + barCfg.height + 6;
    this.frenzyBarBg = scene.add
      .rectangle(
        this.x,
        this.y + this.frenzyBarOffsetY,
        barCfg.width + 2,
        5,
        0x1a1206,
        0.92,
      )
      .setStrokeStyle(1, 0xdba646, 0.55)
      .setDepth(11)
      .setVisible(false);
    this.frenzyBarFill = scene.add
      .rectangle(
        this.x - barCfg.width / 2,
        this.y + this.frenzyBarOffsetY,
        barCfg.width,
        3,
        0xffc04d,
        1,
      )
      .setOrigin(0, 0.5)
      .setDepth(12)
      .setVisible(false);
    this.frenzyAura = scene.add
      .graphics()
      .setDepth(9.2)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setVisible(false);
    this.drawFrenzyAura();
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
    this.updateWalkAnimation(moved > 0.01);
    this.idleMs += dtMs;
    this.hitSquashMs = Math.max(0, this.hitSquashMs - dtMs);
    this.shootPulseMs = Math.max(0, this.shootPulseMs - dtMs);

    let scaleX = 1;
    let scaleY = 1;
    let lean = 0;
    if (moved > 0.01) {
      const pose = computeWalkPose(
        this.walkPhase,
        moved,
        this.spriteSize * 0.8,
        this.spriteSize,
        true,
      );
      this.walkPhase = pose.phase;
      this.bobOffsetY = pose.bobY;
      scaleX = pose.scaleX;
      scaleY = pose.scaleY;
      lean = pose.lean * this.facing;
    } else {
      const idle = computeIdlePose(this.idleMs, this.spriteSize);
      this.bobOffsetY = idle.bobY;
      scaleX = idle.scaleX;
      scaleY = idle.scaleY;
    }

    if (moved > 0.01 && Math.abs(this.x - prevX) > 0.01) {
      this.facing = this.x < prevX ? -1 : 1;
    }

    if (this.hitSquashMs > 0) {
      const squash = this.hitSquashMs / 140;
      scaleX *= 1 + squash * 0.16;
      scaleY *= 1 - squash * 0.14;
    }
    if (this.shootPulseMs > 0) {
      const pulse = this.shootPulseMs / 90;
      scaleX *= 1 - pulse * 0.05;
      scaleY *= 1 - pulse * 0.03;
    }

    this.sprite
      .setPosition(this.x, this.y + this.bobOffsetY)
      .setFlipX(this.facing < 0)
      .setRotation(lean);
    this.applyDisplaySize(scaleX, scaleY);
    this.outline
      .setPosition(this.x, this.y + this.bobOffsetY)
      .setFlipX(this.facing < 0)
      .setRotation(lean);
    this.rim
      .setPosition(this.x, this.y + this.bobOffsetY)
      .setFlipX(this.facing < 0)
      .setRotation(lean);
    this.shadow.setPosition(this.x, this.y + this.spriteSize * 0.42);
    this.updateClassVisuals();
    this.hpBarBg.setPosition(this.x, this.y + this.hpBarOffsetY);
    this.hpBarFill.setPosition(this.x - this.hpBarWidth / 2, this.y + this.hpBarOffsetY);

    if (this.frenzyActive) {
      this.frenzyPulseMs += dtMs;
      const pulse = Math.sin(this.frenzyPulseMs / 120);
      this.frenzyAura
        .setPosition(this.x, this.y + this.bobOffsetY)
        .setScale(1 + pulse * 0.07)
        .setAlpha(0.6 + pulse * 0.22);
      this.frenzyBarBg.setPosition(this.x, this.y + this.frenzyBarOffsetY);
      this.frenzyBarFill.setPosition(
        this.x - this.hpBarWidth / 2,
        this.y + this.frenzyBarOffsetY,
      );
    }

    if (this.invulnerabilityRemainingMs > 0) {
      this.invulnerabilityRemainingMs = Math.max(0, this.invulnerabilityRemainingMs - dtMs);
      if (this.transforming) {
        // The evolution cinematic owns the hero's alpha; never blink mid-transformation.
        this.sprite.setAlpha(1);
      } else if (this.invulnerabilityRemainingMs > 0) {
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
        this.applyBodyTint();
      }
    }
  }

  /** Moves the player (and its health bar) after external collision correction. */
  public setPosition(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.sprite.setPosition(x, y + this.bobOffsetY);
    this.outline.setPosition(x, y + this.bobOffsetY);
    this.rim.setPosition(x, y + this.bobOffsetY);
    this.shadow.setPosition(x, y + this.spriteSize * 0.42);
    this.hpBarBg.setPosition(x, y + this.hpBarOffsetY);
    this.hpBarFill.setPosition(x - this.hpBarWidth / 2, y + this.hpBarOffsetY);
    this.frenzyAura.setPosition(x, y + this.bobOffsetY);
    this.frenzyBarBg.setPosition(x, y + this.frenzyBarOffsetY);
    this.frenzyBarFill.setPosition(x - this.hpBarWidth / 2, y + this.frenzyBarOffsetY);
    this.updateClassVisuals();
  }

  /** Tiny recoil pulse whenever an automatic weapon fires. */
  public playShootPulse(): void {
    this.shootPulseMs = 90;
  }

  /** Freezes player and flashes bright impact color for death hitstop. */
  public enterDeathImpact(): void {
    this.isDying = true;
    this.vx = 0;
    this.vy = 0;
    this.invulnerabilityRemainingMs = 0;
    this.hitFlashRemainingMs = 0;
    this.sprite.setAlpha(1).setTintFill(this.hitFlashTint);
    this.heldWeapon?.setVisible(false);
    this.frenzyAura.setVisible(false);
    this.frenzyBarBg.setVisible(false);
    this.frenzyBarFill.setVisible(false);
    this.syncHpBar(0, 1);
  }

  /** Hides the player sprite and HP bar when shattering into death fragments. */
  public shatterHide(): void {
    this.sprite.setVisible(false);
    this.outline.setVisible(false);
    this.rim.setVisible(false);
    this.shadow.setVisible(false);
    this.heldWeapon?.setVisible(false);
    this.hpBarBg.setVisible(false);
    this.hpBarFill.setVisible(false);
    this.frenzyAura.setVisible(false);
    this.frenzyBarBg.setVisible(false);
    this.frenzyBarFill.setVisible(false);
  }

  /**
   * Shows the fire-gold aura and the thin timer bar under the HP bar while
   * Frenzy is active. `ratio` is the remaining fraction (0 hides the effect).
   */
  public setFrenzyRemaining(ratio: number): void {
    const clamped = Math.max(0, Math.min(1, ratio));
    const active = clamped > 0;
    if (active !== this.frenzyActive) {
      this.frenzyActive = active;
      this.frenzyAura.setVisible(active);
      this.frenzyBarBg.setVisible(active);
      this.frenzyBarFill.setVisible(active);
      if (active) {
        // Place it in the same frame the pickup is collected, not one frame later.
        this.frenzyAura
          .setPosition(this.x, this.y + this.bobOffsetY)
          .setScale(1)
          .setAlpha(0.8);
        this.frenzyBarBg.setPosition(this.x, this.y + this.frenzyBarOffsetY);
        this.frenzyBarFill.setPosition(
          this.x - this.hpBarWidth / 2,
          this.y + this.frenzyBarOffsetY,
        );
      } else {
        this.frenzyPulseMs = 0;
      }
    }
    if (active) {
      this.frenzyBarFill.width = Math.max(0, this.hpBarWidth * clamped);
    }
  }

  private drawFrenzyAura(): void {
    const s = this.spriteSize;
    this.frenzyAura.clear();
    this.frenzyAura.fillStyle(0xff9f1c, 0.13);
    this.frenzyAura.fillCircle(0, 3, s * 0.64);
    this.frenzyAura.fillStyle(0xffd166, 0.1);
    this.frenzyAura.fillCircle(0, 6, s * 0.47);
    this.frenzyAura.lineStyle(2, 0xffc04d, 0.55);
    this.frenzyAura.strokeCircle(0, 3, s * 0.57);
    this.frenzyAura.lineStyle(1, 0xff7a18, 0.4);
    this.frenzyAura.strokeCircle(0, 6, s * 0.39);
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
    this.hitSquashMs = 140;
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

  /** Locks the hero in the evolution pose: golden rim, no damage blink. */
  public setTransforming(active: boolean): void {
    this.transforming = active;
    if (active) {
      this.sprite.setAlpha(1);
      this.rim.setTintFill(0xffe9a8).setAlpha(0.95);
      return;
    }
    this.rim
      .setTintFill(this.usesCustomSprite ? 0x8ff5ea : this.defaultTintColor)
      .setAlpha(0.45);
    if (this.invulnerabilityRemainingMs <= 0) {
      this.sprite.setAlpha(1);
    }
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

    // The Stone era walks on a real two-frame sheet: it also supplies the idle
    // body (frame 0) so movement never swaps textures mid-run.
    const walkKey = getCustomSpriteKey(PLAYER_STONE_WALK.path);
    const isStoneBody =
      normalizePublicAssetPath(eraSpritePath) === PLAYER_STONE_WALK.idlePath;
    const useWalkSheet =
      isStoneBody &&
      textures.exists(walkKey) &&
      this.sprite.scene.anims.exists(PLAYER_STONE_WALK.animationKey);
    if (useWalkSheet) {
      visual = { textureKey: walkKey, isCustomSprite: true };
    }
    this.walkSheetKey = useWalkSheet ? walkKey : null;

    const nextCustom = visual.isCustomSprite;
    const changed =
      this.activeTextureKey !== visual.textureKey || this.usesCustomSprite !== nextCustom;

    this.activeTextureKey = visual.textureKey;
    this.usesCustomSprite = nextCustom;
    this.baseTint = nextCustom ? 0xffffff : this.defaultTintColor;

    this.sprite.anims.stop();
    const frame = useWalkSheet ? 0 : undefined;
    this.sprite.setTexture(visual.textureKey, frame);
    this.sprite.setDisplaySize(this.spriteSize, this.spriteSize);
    this.outline.setTexture(visual.textureKey, frame);
    this.outline.setDisplaySize(this.spriteSize * 1.22 + 4, this.spriteSize * 1.22 + 4);
    this.rim.setTexture(visual.textureKey, frame);
    this.rim.setTintFill(nextCustom ? 0x8ff5ea : this.defaultTintColor);
    this.rim.setDisplaySize(this.spriteSize * 1.1 + 2, this.spriteSize * 1.1 + 2);
    this.lastDisplayWidth = this.spriteSize;
    this.lastDisplayHeight = this.spriteSize;
    if (this.hitFlashRemainingMs <= 0 && !this.isDying) {
      this.applyBodyTint();
    }
    return changed;
  }

  /**
   * Restores the body colours. A preloaded hero sprite keeps its original
   * palette: the archetype colour only drives the rim and the shoulder plates,
   * never a full-body wash. The geometric fallback is the only tinted body.
   */
  private applyBodyTint(): void {
    this.sprite.clearTint();
    if (!this.usesCustomSprite) {
      this.sprite.setTint(this.characterTint ?? this.baseTint);
    }
  }

  /**
   * Applies the archetype accent to the silhouette and plates. The sprite body
   * is left untinted so the hero's natural colours stay clean on any floor.
   */
  public applyCharacterStyle(tint: number): void {
    this.characterTint = tint;
    this.rim.setTintFill(tint).setAlpha(0.55);
    if (this.hitFlashRemainingMs <= 0 && !this.isDying) {
      this.applyBodyTint();
    }
  }

  /**
   * Plays the Stone-era walk cycle while moving and parks it on frame 0 when
   * standing still. Outline and rim copy the frame so the silhouette matches.
   */
  private updateWalkAnimation(moving: boolean): void {
    if (!this.walkSheetKey) {
      return;
    }
    if (moving) {
      if (!this.sprite.anims.isPlaying) {
        this.sprite.play(PLAYER_STONE_WALK.animationKey, true);
      }
      const frame = this.sprite.frame.name;
      if (this.outline.frame.name !== frame) {
        this.outline.setFrame(frame);
      }
      if (this.rim.frame.name !== frame) {
        this.rim.setFrame(frame);
      }
      return;
    }
    if (this.sprite.anims.isPlaying) {
      this.sprite.anims.stop();
      this.sprite.setFrame(0);
      this.outline.setFrame(0);
      this.rim.setFrame(0);
    }
  }

  /** Builds the weapon carried in hand. */
  private buildClassIdentity(): void {
    const character = this.character;
    if (!character) {
      return;
    }

    const weapon = weaponsConfig[character.startingWeaponId];
    if (!weapon) {
      this.updateClassVisuals();
      return;
    }
    const visual = resolveSpriteVisual(
      this.sprite.scene.textures,
      weapon.textureKey,
      weapon.spritePath,
    );
    this.heldWeapon = this.sprite.scene.add
      .image(this.x, this.y, visual.textureKey)
      .setDisplaySize(this.spriteSize * 0.46, this.spriteSize * 0.46)
      .setDepth(10.4);
    if (!visual.isCustomSprite) {
      this.heldWeapon.setTint(parseHexColor(weapon.color));
    }
    this.updateClassVisuals();
  }

  /** Keeps the held weapon glued to the animated hero. */
  private updateClassVisuals(): void {
    const y = this.y + this.bobOffsetY;
    this.heldWeapon
      ?.setPosition(
        this.x + this.facing * this.spriteSize * 0.3,
        y + this.spriteSize * 0.1,
      )
      .setRotation(this.facing * 0.45)
      .setFlipX(this.facing < 0);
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
    this.rim.setDisplaySize(width * 1.1 + 2, height * 1.1 + 2);
    this.outline.setDisplaySize(width * 1.22 + 4, height * 1.22 + 4);
  }

  /** Releases visual resources when the scene shuts down. */
  public destroy(): void {
    this.sprite.destroy();
    this.outline.destroy();
    this.rim.destroy();
    this.shadow.destroy();
    this.hpBarBg.destroy();
    this.hpBarFill.destroy();
    this.frenzyAura.destroy();
    this.frenzyBarBg.destroy();
    this.frenzyBarFill.destroy();
    this.heldWeapon?.destroy();
  }
}
