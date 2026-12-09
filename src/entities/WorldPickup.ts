import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import type {
  PickupsDataConfig,
  SpatialEntity,
  WorldPickupConfig,
  WorldPickupEffect,
} from '../core/types';

/**
 * Pooled world pickup (Medkit/Food, Total Magnet, Frenzy, Gold Chest) dropped from
 * BreakableProps or defeated enemies.
 */
export class WorldPickup implements SpatialEntity {
  public x = 0;
  public y = 0;
  public radius = 14;
  public active = false;

  public magnetized = false;
  public pickupId = '';
  public effect: WorldPickupEffect = 'heal';
  public value = 0;
  public durationMs = 0;
  public color = '#4fb37f';
  public configRef?: WorldPickupConfig;

  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly haloRing: Phaser.GameObjects.Arc;
  private baseSize = 34;
  private pulsePhase = 0;

  constructor(scene: Phaser.Scene, defaultTextureKey: string) {
    this.haloRing = scene.add
      .circle(0, 0, 24, 0xffffff, 0.14)
      .setStrokeStyle(2.5, 0xffffff, 0.92)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setActive(false)
      .setVisible(false)
      .setDepth(5.4);

    this.sprite = scene.add.sprite(0, 0, defaultTextureKey);
    this.sprite.setActive(false).setVisible(false).setDepth(5.5);
  }

  public spawn(
    x: number,
    y: number,
    config: WorldPickupConfig,
    settings: PickupsDataConfig['pickupSettings'],
  ): void {
    this.x = x;
    this.y = y;
    this.radius = settings.radius;
    this.baseSize = settings.size;
    this.magnetized = false;
    this.pickupId = config.id;
    this.effect = config.effect;
    this.value = config.value;
    this.durationMs = config.durationMs ?? 0;
    this.color = config.color;
    this.configRef = config;
    this.pulsePhase = Math.random() * Math.PI * 2;
    this.active = true;

    const accentColor = parseHexColor(config.color);
    const ringRadius = Math.max(18, Math.round(this.baseSize * 0.72));
    this.haloRing
      .setRadius(ringRadius)
      .setFillStyle(accentColor, 0.16)
      .setStrokeStyle(2.5, accentColor, 0.94)
      .setPosition(x, y)
      .setScale(1)
      .setAlpha(0.95)
      .setActive(true)
      .setVisible(true);

    const visual = resolveSpriteVisual(
      this.sprite.scene.textures,
      config.textureKey,
      config.spritePath,
    );

    this.sprite
      .setTexture(visual.textureKey)
      .setDisplaySize(this.baseSize, this.baseSize)
      .setPosition(x, y)
      .clearTint();
    if (!visual.isCustomSprite) {
      this.sprite.setTint(accentColor);
    }
    this.sprite.setActive(true).setVisible(true);
  }

  public update(dtSeconds: number): void {
    if (!this.active) {
      return;
    }
    this.pulsePhase += dtSeconds * 4.5;
    const iconPulse = 1 + Math.sin(this.pulsePhase) * 0.1;
    this.sprite.setDisplaySize(this.baseSize * iconPulse, this.baseSize * iconPulse);

    const ringWave = 0.5 + 0.5 * Math.sin(this.pulsePhase * 1.15);
    this.haloRing.setScale(0.96 + ringWave * 0.34);
    this.haloRing.setAlpha(0.55 + ringWave * 0.42);
  }

  public syncSprite(): void {
    this.sprite.setPosition(this.x, this.y);
    this.haloRing.setPosition(this.x, this.y);
  }

  public deactivate(): void {
    this.active = false;
    this.magnetized = false;
    this.haloRing.setActive(false).setVisible(false);
    this.sprite.clearTint();
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.haloRing.destroy();
    this.sprite.destroy();
  }
}
