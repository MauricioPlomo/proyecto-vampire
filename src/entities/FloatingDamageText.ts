import Phaser from 'phaser';
import { getRenderDpr } from '../ui/theme';

/**
 * Pooled floating damage number wrapping a single pre-allocated Phaser Text object.
 */
export class FloatingDamageText {
  public spawnOrder = 0;
  public active = false;

  private readonly text: Phaser.GameObjects.Text;
  private readonly baseResolution = getRenderDpr();
  private resolution = getRenderDpr();
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = -55;
  private elapsedMs = 0;
  private readonly lifetimeMs = 460;
  private lastLabel = '';
  private lastColor = '#fde047';

  constructor(scene: Phaser.Scene) {
    this.text = scene.add
      .text(0, 0, '', {
        fontFamily: 'monospace',
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#fde047',
        stroke: '#090d16',
        strokeThickness: 3,
        resolution: this.baseResolution,
      })
      .setOrigin(0.5)
      .setDepth(25)
      .setActive(false)
      .setVisible(false);
  }

  /**
   * Matches the glyph atlas to the real world zoom. The camera scales the world
   * by `dpr * viewportScale * tacticalZoom` (up to ~2.2x on 1080p), so a text
   * rasterised at the screen dpr alone would be magnified and look soft.
   */
  public setCameraZoom(zoom: number): void {
    const target = Math.min(3, Math.max(this.baseResolution, Math.round(zoom * 4) / 4));
    if (Math.abs(target - this.resolution) < 0.2) {
      return;
    }
    this.resolution = target;
    this.text.setResolution(target);
  }

  public spawn(
    x: number,
    y: number,
    label: string,
    color: string,
    spawnOrder: number,
  ): void {
    this.x = x;
    this.y = y;
    this.vx = (Math.random() - 0.5) * 34;
    this.vy = -58 - Math.random() * 18;
    this.elapsedMs = 0;
    this.spawnOrder = spawnOrder;
    this.active = true;

    if (this.lastLabel !== label) {
      this.lastLabel = label;
      this.text.setText(label);
    }
    if (this.lastColor !== color) {
      this.lastColor = color;
      this.text.setColor(color);
    }

    this.text
      .setPosition(x, y)
      .setAlpha(1)
      .setScale(1.18)
      .setActive(true)
      .setVisible(true);
  }

  /** Updates position, fade, and pop scale without re-rendering text textures. */
  public update(dtSeconds: number, dtMs: number): boolean {
    if (!this.active) {
      return false;
    }

    this.elapsedMs += dtMs;
    if (this.elapsedMs >= this.lifetimeMs) {
      this.active = false;
      return false;
    }

    const progress = this.elapsedMs / this.lifetimeMs;
    this.vy *= Math.exp(-2.8 * dtSeconds);
    this.x += this.vx * dtSeconds;
    this.y += this.vy * dtSeconds;

    const alpha = progress < 0.35 ? 1 : 1 - (progress - 0.35) / 0.65;
    const scale = progress < 0.2 ? 1.18 - progress * 0.9 : 1;

    this.text.setPosition(this.x, this.y);
    this.text.setAlpha(alpha);
    this.text.setScale(scale);
    return true;
  }

  public deactivate(): void {
    this.active = false;
    this.text.setActive(false).setVisible(false);
  }

  public destroy(): void {
    this.text.destroy();
  }
}
