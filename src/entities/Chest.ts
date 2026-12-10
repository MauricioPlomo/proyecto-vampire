import Phaser from 'phaser';
import { parseHexColor, resolveSpriteVisual } from '../config';
import { WORLD_DEPTHS } from '../core/constants';
import type { ChestKind, GameConfig, SpatialEntity } from '../core/types';

/**
 * Pooled golden boss chest dropped when an Era Boss is defeated.
 * Grants two consecutive boosted-rarity upgrades upon pickup.
 */
export class Chest implements SpatialEntity {
  public x = 0;
  public y = 0;
  public radius = 18;
  public active = false;
  public kind: ChestKind = 'gold';

  private readonly sprite: Phaser.GameObjects.Sprite;
  private readonly haloRing: Phaser.GameObjects.Arc;
  private readonly baseSize: number;
  private readonly baseTint: number;
  private readonly usesCustomSprite: boolean;
  private pulsePhase = 0;

  constructor(scene: Phaser.Scene, chestConfig: GameConfig['chest']) {
    this.baseSize = chestConfig.size;
    this.radius = chestConfig.radius;
    this.baseTint = parseHexColor(chestConfig.color);

    // Restrained halo: a thin ring that frames the chest, never a glow blob.
    this.haloRing = scene.add
      .circle(0, 0, Math.max(15, chestConfig.size * 0.6), this.baseTint, 0.08)
      .setStrokeStyle(1.5, 0xfef08a, 0.62)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setActive(false)
      .setVisible(false)
      .setDepth(WORLD_DEPTHS.chestRing);

    const visual = resolveSpriteVisual(
      scene.textures,
      chestConfig.textureKey,
      chestConfig.spritePath,
    );
    this.usesCustomSprite = visual.isCustomSprite;
    this.sprite = scene.add.sprite(0, 0, visual.textureKey);
    this.sprite.setActive(false).setVisible(false).setDepth(WORLD_DEPTHS.chest);
  }

  public spawn(x: number, y: number, kind: ChestKind = 'gold'): void {
    this.x = x;
    this.y = y;
    this.kind = kind;
    this.pulsePhase = 0;
    this.active = true;

    const isArcane = kind === 'arcane';
    const isFinal = kind === 'final';
    const ringColor = isArcane ? 0xa855f7 : isFinal ? 0xfde047 : 0xfef08a;
    const ringFill = isArcane ? 0xa855f7 : this.baseTint;

    this.haloRing
      .setPosition(x, y)
      .setScale(1)
      .setAlpha(0.8)
      .setFillStyle(ringFill, isArcane ? 0.1 : 0.08)
      .setStrokeStyle(1.5, ringColor, 0.62)
      .setActive(true)
      .setVisible(true);

    this.sprite
      .setPosition(x, y)
      .setDisplaySize(this.baseSize, this.baseSize)
      .clearTint();
    if (isArcane) {
      this.sprite.setTint(0xa855f7);
    } else if (isFinal) {
      this.sprite.setTint(0xfde047);
    } else if (!this.usesCustomSprite) {
      this.sprite.setTint(this.baseTint);
    }
    this.sprite.setActive(true).setVisible(true);
  }

  public update(dtSeconds: number): void {
    if (!this.active) {
      return;
    }
    this.pulsePhase += dtSeconds * 4.5;
    const scaleFactor = 1 + Math.sin(this.pulsePhase) * 0.1;
    const size = this.baseSize * scaleFactor;
    this.sprite.setDisplaySize(size, size);

    const ringWave = 0.5 + 0.5 * Math.sin(this.pulsePhase * 1.1);
    this.haloRing.setScale(0.98 + ringWave * 0.14);
    this.haloRing.setAlpha(0.4 + ringWave * 0.26);
  }

  public deactivate(): void {
    this.active = false;
    this.kind = 'gold';
    this.haloRing.setActive(false).setVisible(false);
    this.sprite.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.haloRing.destroy();
    this.sprite.destroy();
  }
}
