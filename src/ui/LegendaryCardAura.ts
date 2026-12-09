import Phaser from 'phaser';
import { gameConfig } from '../config';

interface FlamePass {
  color: number;
  alpha: number;
  baseReach: number;
  waveAmp: number;
  speedMult: number;
  phaseOffset: number;
}

interface EmberParticle {
  sprite: Phaser.GameObjects.Sprite;
  baseSize: number;
  vx: number;
  vy: number;
  swayPhase: number;
  swayAmp: number;
  lifeSec: number;
  maxLifeSec: number;
}

const FLAME_PASSES: readonly FlamePass[] = [
  { color: 0xd97706, alpha: 0.42, baseReach: 10, waveAmp: 13, speedMult: 1.0, phaseOffset: 0.0 },
  { color: 0xf59e0b, alpha: 0.62, baseReach: 6, waveAmp: 9, speedMult: 1.24, phaseOffset: 1.7 },
  { color: 0xfef08a, alpha: 0.78, baseReach: 2.5, waveAmp: 5.5, speedMult: 1.48, phaseOffset: 3.1 },
];

const TOP_SAMPLES = 20;
const SIDE_SAMPLES = 10;
const BOTTOM_SAMPLES = 16;
const TOTAL_VERTICES = TOP_SAMPLES + SIDE_SAMPLES + BOTTOM_SAMPLES + SIDE_SAMPLES;
const EMBER_COUNT = 16;
const EMBER_TINTS = [0xfef08a, 0xefc368, 0xf59e0b] as const;

/**
 * Renders animated golden sine-wave flames and rising additive embers behind a
 * Legendary upgrade card using zero per-frame allocations and full destroy cleanup.
 */
export class LegendaryCardAura {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly embers: EmberParticle[] = [];
  private readonly vertices: Phaser.Math.Vector2[] = [];
  private readonly halfW: number;
  private readonly halfH: number;
  private readonly seedOffset: number;
  private elapsedSec = 0;
  private destroyed = false;

  constructor(
    scene: Phaser.Scene,
    container: Phaser.GameObjects.Container,
    cardWidth: number,
    cardHeight: number,
    cardIndex: number,
  ) {
    this.halfW = cardWidth / 2;
    this.halfH = cardHeight / 2;
    this.seedOffset = cardIndex * 2.13;

    this.graphics = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
    container.add(this.graphics);

    for (let i = 0; i < TOTAL_VERTICES; i += 1) {
      this.vertices.push(new Phaser.Math.Vector2(0, 0));
    }

    const { circleKey, diamondKey } = gameConfig.textures;
    for (let i = 0; i < EMBER_COUNT; i += 1) {
      const tex = i % 3 === 0 ? diamondKey : circleKey;
      const baseSize = 2.5 + Math.random() * 3.0;
      const sprite = scene.add
        .sprite(0, 0, tex)
        .setDisplaySize(baseSize, baseSize)
        .setTint(EMBER_TINTS[i % EMBER_TINTS.length])
        .setBlendMode(Phaser.BlendModes.ADD);
      container.add(sprite);

      const ember: EmberParticle = {
        sprite,
        baseSize,
        vx: 0,
        vy: 0,
        swayPhase: Math.random() * Math.PI * 2,
        swayAmp: 6 + Math.random() * 10,
        lifeSec: 0,
        maxLifeSec: 0.75 + Math.random() * 0.75,
      };
      this.respawnEmber(ember, true);
      this.embers.push(ember);
    }

    this.update(0);
  }

  public update(dtSeconds: number): void {
    if (this.destroyed) {
      return;
    }

    this.elapsedSec += dtSeconds;
    this.drawFlames();
    this.updateEmbers(dtSeconds);
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.graphics.clear();
    this.graphics.destroy();
    for (let i = 0; i < this.embers.length; i += 1) {
      this.embers[i].sprite.destroy();
    }
    this.embers.length = 0;
    this.vertices.length = 0;
  }

  private drawFlames(): void {
    this.graphics.clear();

    for (let p = 0; p < FLAME_PASSES.length; p += 1) {
      const pass = FLAME_PASSES[p];
      const t = this.elapsedSec * pass.speedMult + pass.phaseOffset + this.seedOffset;
      let v = 0;

      // Top edge (strongest upward-licking tongues)
      for (let i = 0; i < TOP_SAMPLES; i += 1) {
        const s = i / (TOP_SAMPLES - 1);
        const cornerTaper = Math.sin(s * Math.PI);
        const wave = this.sampleFlameWave(s, t) * (0.45 + 0.55 * cornerTaper);
        const reach = pass.baseReach + wave * pass.waveAmp;
        this.vertices[v].set(-this.halfW + this.halfW * 2 * s, -this.halfH - reach);
        v += 1;
      }

      // Right edge
      for (let i = 0; i < SIDE_SAMPLES; i += 1) {
        const s = (i + 1) / (SIDE_SAMPLES + 1);
        const wave = this.sampleFlameWave(0.37 + s * 0.63, t * 0.92);
        const reach = pass.baseReach * 0.8 + wave * pass.waveAmp * 0.56;
        this.vertices[v].set(this.halfW + reach, -this.halfH + this.halfH * 2 * s - wave * 3);
        v += 1;
      }

      // Bottom edge (warm radiant ember bed)
      for (let i = 0; i < BOTTOM_SAMPLES; i += 1) {
        const s = i / (BOTTOM_SAMPLES - 1);
        const wave = this.sampleFlameWave(0.71 + s, t * 0.85);
        const reach = pass.baseReach * 0.65 + wave * pass.waveAmp * 0.34;
        this.vertices[v].set(this.halfW - this.halfW * 2 * s, this.halfH + reach);
        v += 1;
      }

      // Left edge
      for (let i = 0; i < SIDE_SAMPLES; i += 1) {
        const s = (i + 1) / (SIDE_SAMPLES + 1);
        const wave = this.sampleFlameWave(1.19 + s * 0.63, t * 0.94);
        const reach = pass.baseReach * 0.8 + wave * pass.waveAmp * 0.56;
        this.vertices[v].set(-this.halfW - reach, this.halfH - this.halfH * 2 * s - wave * 3);
        v += 1;
      }

      this.graphics.fillStyle(pass.color, pass.alpha);
      this.graphics.fillPoints(this.vertices, true);
    }
  }

  private sampleFlameWave(u: number, t: number): number {
    const raw =
      0.5 +
      0.28 * Math.sin(u * 18 - t * 6.2) +
      0.16 * Math.sin(u * 31 + t * 8.9) +
      0.12 * Math.cos(u * 49 - t * 11.4);
    return Math.max(0, Math.min(1.15, raw));
  }

  private updateEmbers(dtSeconds: number): void {
    for (let i = 0; i < this.embers.length; i += 1) {
      const ember = this.embers[i];
      ember.lifeSec += dtSeconds;
      if (ember.lifeSec >= ember.maxLifeSec) {
        this.respawnEmber(ember, false);
        continue;
      }

      const p = ember.lifeSec / ember.maxLifeSec;
      const sway = Math.cos(this.elapsedSec * 4.5 + ember.swayPhase) * ember.swayAmp;
      ember.sprite.x += (ember.vx + sway) * dtSeconds;
      ember.sprite.y += ember.vy * dtSeconds;

      const scale = Math.max(0.2, 1 - p * 0.72);
      ember.sprite.setDisplaySize(ember.baseSize * scale, ember.baseSize * scale);
      ember.sprite.setAlpha(p < 0.18 ? p / 0.18 : 1 - (p - 0.18) / 0.82);
    }
  }

  private respawnEmber(ember: EmberParticle, randomizeAge: boolean): void {
    ember.maxLifeSec = 0.75 + Math.random() * 0.75;
    ember.lifeSec = randomizeAge ? Math.random() * ember.maxLifeSec : 0;

    const rim = Math.random();
    if (rim < 0.68) {
      // Spawn along top border tongues
      ember.sprite.x = (Math.random() * 2 - 1) * (this.halfW - 6);
      ember.sprite.y = -this.halfH - Math.random() * 4;
      ember.vx = (Math.random() - 0.5) * 14;
      ember.vy = -(32 + Math.random() * 34);
    } else if (rim < 0.84) {
      // Right outer edge rising upward
      ember.sprite.x = this.halfW + 2 + Math.random() * 5;
      ember.sprite.y = (Math.random() * 1.4 - 0.9) * this.halfH;
      ember.vx = 6 + Math.random() * 14;
      ember.vy = -(28 + Math.random() * 28);
    } else {
      // Left outer edge rising upward
      ember.sprite.x = -this.halfW - 2 - Math.random() * 5;
      ember.sprite.y = (Math.random() * 1.4 - 0.9) * this.halfH;
      ember.vx = -(6 + Math.random() * 14);
      ember.vy = -(28 + Math.random() * 28);
    }

    if (randomizeAge) {
      ember.sprite.x += ember.vx * ember.lifeSec;
      ember.sprite.y += ember.vy * ember.lifeSec;
    }
    ember.sprite.setAlpha(randomizeAge ? 0.65 : 0.95);
  }
}
