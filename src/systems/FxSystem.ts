import Phaser from 'phaser';
import { gameConfig } from '../config';
import { getRenderDpr } from '../ui/theme';

interface Particle {
  sprite: Phaser.GameObjects.Sprite;
  vx: number;
  vy: number;
  lifeMs: number;
  maxLifeMs: number;
  drag: number;
  gravity: number;
  spin: number;
  baseSize: number;
}

export interface BurstOptions {
  speedMin?: number;
  speedMax?: number;
  sizeMin?: number;
  sizeMax?: number;
  lifeMs?: number;
  gravity?: number;
  drag?: number;
  angle?: number;
  spread?: number;
}

const DEFAULT_BURST: Required<BurstOptions> = {
  speedMin: 90,
  speedMax: 260,
  sizeMin: 3,
  sizeMax: 7,
  lifeMs: 380,
  gravity: 0,
  drag: 2.6,
  angle: 0,
  spread: Math.PI * 2,
};

const RING_POOL_SIZE = 16;
const BOSS_ZONE_POOL_SIZE = 10;
const BOSS_BEAM_POOL_SIZE = 4;

/**
 * Lightweight manual particle/line effects layer. It avoids per-hit tweens and
 * object churn by reusing a fixed sprite pool, so the juice stays cheap even
 * with hundreds of enemies and projectiles on screen.
 */
export class FxSystem {
  private readonly scene: Phaser.Scene;
  private readonly particles: Particle[] = [];
  private cursor = 0;
  private readonly rings: Phaser.GameObjects.Arc[] = [];
  private ringCursor = 0;
  private readonly bolts: Phaser.GameObjects.Graphics[] = [];
  private boltCursor = 0;
  private readonly pillars: Phaser.GameObjects.Rectangle[] = [];
  private pillarCursor = 0;
  private readonly zones: Phaser.GameObjects.Arc[] = [];
  private zoneCursor = 0;
  private readonly beams: Phaser.GameObjects.Graphics[] = [];
  private beamCursor = 0;

  constructor(scene: Phaser.Scene, capacity = 200) {
    this.scene = scene;
    const textureKeys = [
      gameConfig.textures.circleKey,
      gameConfig.textures.diamondKey,
      gameConfig.textures.triangleKey,
    ];

    for (let i = 0; i < Math.max(1, capacity); i += 1) {
      const sprite = scene.add
        .sprite(0, 0, textureKeys[i % textureKeys.length])
        .setDepth(9)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setActive(false)
        .setVisible(false);
      this.particles.push({
        sprite,
        vx: 0,
        vy: 0,
        lifeMs: 0,
        maxLifeMs: 1,
        drag: 0,
        gravity: 0,
        spin: 0,
        baseSize: 4,
      });
    }

    for (let i = 0; i < RING_POOL_SIZE; i += 1) {
      const ring = scene.add
        .circle(0, 0, 10, 0xffffff, 0)
        .setStrokeStyle(2, 0xffffff, 1)
        .setDepth(9.5)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setActive(false)
        .setVisible(false);
      this.rings.push(ring);
    }

    for (let i = 0; i < 6; i += 1) {
      const bolt = scene.add
        .graphics()
        .setDepth(9.6)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setVisible(false);
      this.bolts.push(bolt);
    }

    for (let i = 0; i < 8; i += 1) {
      const pillar = scene.add
        .rectangle(0, 0, 4, 40, 0xffffff, 0.9)
        .setOrigin(0.5, 1)
        .setDepth(9.7)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setActive(false)
        .setVisible(false);
      this.pillars.push(pillar);
    }

    // Ground markers sit under enemies so the telegraph never hides the danger.
    for (let i = 0; i < BOSS_ZONE_POOL_SIZE; i += 1) {
      const zone = scene.add
        .circle(0, 0, 10, 0xffffff, 0.12)
        .setStrokeStyle(3, 0xffffff, 0.85)
        .setDepth(3)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setActive(false)
        .setVisible(false);
      this.zones.push(zone);
    }

    for (let i = 0; i < BOSS_BEAM_POOL_SIZE; i += 1) {
      const beam = scene.add
        .graphics()
        .setDepth(13)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setVisible(false);
      this.beams.push(beam);
    }
  }

  /** Updates every live particle; call once per frame from the game scene. */
  public update(dtSeconds: number): void {
    for (let i = 0; i < this.particles.length; i += 1) {
      const particle = this.particles[i];
      if (!particle.sprite.active) {
        continue;
      }

      particle.lifeMs -= dtSeconds * 1000;
      if (particle.lifeMs <= 0) {
        particle.sprite.setActive(false).setVisible(false);
        continue;
      }

      const damp = Math.exp(-particle.drag * dtSeconds);
      particle.vx *= damp;
      particle.vy = particle.vy * damp + particle.gravity * dtSeconds;
      particle.sprite.x += particle.vx * dtSeconds;
      particle.sprite.y += particle.vy * dtSeconds;
      particle.sprite.rotation += particle.spin * dtSeconds;

      const t = particle.lifeMs / particle.maxLifeMs;
      const size = particle.baseSize * (0.35 + t * 0.65);
      particle.sprite.setDisplaySize(size, size);
      particle.sprite.setAlpha(Math.min(1, t * 1.6));
    }
  }

  public burst(x: number, y: number, count: number, color: number, options?: BurstOptions): void {
    const cfg = { ...DEFAULT_BURST, ...options };
    for (let i = 0; i < count; i += 1) {
      const particle = this.acquire();
      if (!particle) {
        return;
      }
      const angle = cfg.angle + (Math.random() - 0.5) * cfg.spread;
      const speed = cfg.speedMin + Math.random() * (cfg.speedMax - cfg.speedMin);
      const size = cfg.sizeMin + Math.random() * (cfg.sizeMax - cfg.sizeMin);
      const life = cfg.lifeMs * (0.75 + Math.random() * 0.5);

      particle.vx = Math.cos(angle) * speed;
      particle.vy = Math.sin(angle) * speed;
      particle.lifeMs = life;
      particle.maxLifeMs = life;
      particle.drag = cfg.drag;
      particle.gravity = cfg.gravity;
      particle.spin = (Math.random() - 0.5) * 10;
      particle.baseSize = size;

      particle.sprite
        .setPosition(x, y)
        .setTintFill(color)
        .setAlpha(1)
        .setDisplaySize(size, size)
        .setRotation(Math.random() * Math.PI * 2)
        .setActive(true)
        .setVisible(true);
    }
  }

  /** Small directional sparks when a projectile or AoE damages an enemy. */
  public hitSpark(x: number, y: number, color: number, dirX = 0, dirY = 0): void {
    const angle = dirX === 0 && dirY === 0 ? undefined : Math.atan2(dirY, dirX);
    this.burst(x, y, 5, color, {
      speedMin: 90,
      speedMax: 240,
      sizeMin: 2.5,
      sizeMax: 6,
      lifeMs: 260,
      drag: 3.4,
      angle: angle ?? 0,
      spread: angle === undefined ? Math.PI * 2 : 1.5,
    });
  }

  /** Bright cone at the player's barrel; sells the auto-fire without art assets. */
  public muzzleFlash(x: number, y: number, angle: number, color: number): void {
    this.burst(x + Math.cos(angle) * 18, y + Math.sin(angle) * 18, 4, color, {
      speedMin: 40,
      speedMax: 130,
      sizeMin: 3,
      sizeMax: 7,
      lifeMs: 150,
      drag: 5,
      angle,
      spread: 0.7,
    });
  }

  /**
   * Compact area-impact blast for arrows and micro-missiles: one shock ring,
   * one hot core ring and a small debris burst. Uses the existing pools, so a
   * full arrow volley never allocates and stays at 60 FPS.
   */
  public explosion(x: number, y: number, radius: number, color: number): void {
    this.ring(x, y, radius, color, 300, 3.5);
    this.ring(x, y, radius * 0.55, 0xfff3c4, 190, 2);
    this.burst(x, y, 9, color, {
      speedMin: 80,
      speedMax: 300,
      sizeMin: 2,
      sizeMax: 6,
      lifeMs: 300,
      drag: 3,
      gravity: 40,
    });
  }

  /** Lingering additive trail behind a fast projectile. */
  public trail(x: number, y: number, color: number, size = 6): void {
    const particle = this.acquire();
    if (!particle) {
      return;
    }
    const life = 210;
    particle.vx = 0;
    particle.vy = 0;
    particle.lifeMs = life;
    particle.maxLifeMs = life;
    particle.drag = 0;
    particle.gravity = 0;
    particle.spin = 0;
    particle.baseSize = size;
    particle.sprite
      .setPosition(x, y)
      .setTintFill(color)
      .setAlpha(0.55)
      .setDisplaySize(size, size)
      .setActive(true)
      .setVisible(true);
  }

  public deathBurst(x: number, y: number, color: number, big = false): void {
    this.burst(x, y, big ? 22 : 10, color, {
      speedMin: big ? 120 : 70,
      speedMax: big ? 340 : 210,
      sizeMin: big ? 5 : 3,
      sizeMax: big ? 13 : 8,
      lifeMs: big ? 620 : 380,
      drag: 2.2,
      gravity: 120,
    });
  }

  /** Expanding shock ring for auras, boss spawns and fusion moments. */
  public ring(
    x: number,
    y: number,
    radius: number,
    color: number,
    durationMs = 300,
    lineWidth = 2,
  ): void {
    const ring = this.rings[this.ringCursor % this.rings.length];
    this.ringCursor += 1;
    this.scene.tweens.killTweensOf(ring);
    ring
      .setPosition(x, y)
      .setRadius(Math.max(2, radius * 0.35))
      .setStrokeStyle(lineWidth, color, 0.95)
      .setAlpha(0.9)
      .setActive(true)
      .setVisible(true);

    this.scene.tweens.add({
      targets: ring,
      radius: Math.max(4, radius),
      alpha: 0,
      duration: durationMs,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        ring.setActive(false).setVisible(false);
      },
    });
  }

  /** Rising additive energy column for the era-evolution charge. */
  public energyPillar(
    x: number,
    y: number,
    color: number,
    height = 54,
    durationMs = 420,
  ): void {
    const pillar = this.pillars[this.pillarCursor % this.pillars.length];
    this.pillarCursor += 1;
    this.scene.tweens.killTweensOf(pillar);
    pillar
      .setPosition(x, y)
      .setFillStyle(color, 0.9)
      .setDisplaySize(3 + Math.random() * 3, 8)
      .setAlpha(1)
      .setActive(true)
      .setVisible(true);

    this.scene.tweens.add({
      targets: pillar,
      displayHeight: height,
      displayWidth: 2,
      alpha: 0,
      duration: durationMs,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        pillar.setActive(false).setVisible(false);
      },
    });
  }

  /**
   * One tick of the transformation charge: rising sparks, a ground ring, a
   * light pillar and the occasional golden arc, all from pooled objects.
   */
  public evolutionCharge(x: number, y: number, intensity: number, color: number): void {
    const spread = 34 + intensity * 46;
    this.burst(
      x + (Math.random() - 0.5) * 64,
      y + 18,
      2,
      color,
      {
        speedMin: 20,
        speedMax: 70,
        sizeMin: 2,
        sizeMax: 5,
        lifeMs: 420,
        drag: 0.5,
        gravity: -520,
        angle: -Math.PI / 2,
        spread: 0.7,
      },
    );
    this.ring(x, y, 44 + intensity * 78, color, 430, 2);
    this.energyPillar(x + (Math.random() - 0.5) * 78, y + 26, color, 48 + intensity * 46, 380);

    if (Math.random() < 0.55) {
      const points: { x: number; y: number }[] = [];
      for (let i = 0; i < 3; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const radius = spread * (0.6 + Math.random() * 0.7);
        points.push({ x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius });
      }
      this.lightning(points, color, 190);
    }
  }

  /**
   * Event spawn portal: an expanding rune ring on the ground, a short vertical
   * additive flash and a few rising embers tinted by the wave type.
   */
  public eventPortal(x: number, y: number, color: number): void {
    this.ring(x, y, 58, color, 420, 2.6);
    this.energyPillar(x + (Math.random() - 0.5) * 20, y + 12, color, 46, 300);
    this.burst(x, y, 4, color, {
      speedMin: 18,
      speedMax: 78,
      sizeMin: 2,
      sizeMax: 5,
      lifeMs: 400,
      drag: 1.1,
      gravity: -190,
      angle: -Math.PI / 2,
      spread: 1.3,
    });
  }

  /** Rising golden ember around the hero while Frenzy is active. */
  public frenzySpark(x: number, y: number): void {
    this.burst(x + (Math.random() - 0.5) * 44, y + 16, 1, 0xffc04d, {
      speedMin: 12,
      speedMax: 54,
      sizeMin: 1.5,
      sizeMax: 4,
      lifeMs: 520,
      drag: 0.4,
      gravity: -420,
      angle: -Math.PI / 2,
      spread: 0.6,
    });
  }

  /** Golden pickup pop: a quick ring plus a dense upward spark shower. */
  public frenzyBurst(x: number, y: number): void {
    this.ring(x, y, 86, 0xffd166, 380, 3);
    this.burst(x, y, 18, 0xffc04d, {
      speedMin: 70,
      speedMax: 260,
      sizeMin: 3,
      sizeMax: 8,
      lifeMs: 520,
      drag: 1.9,
      gravity: -120,
    });
  }

  /**
   * Red/orange ground telegraph circle for boss attacks. It grows quickly and
   * fades out exactly when the strike lands, without allocating new objects.
   */
  public bossZone(
    x: number,
    y: number,
    radius: number,
    color: number,
    durationMs: number,
    fillAlpha = 0.14,
  ): void {
    const zone = this.zones[this.zoneCursor % this.zones.length];
    this.zoneCursor += 1;
    this.scene.tweens.killTweensOf(zone);
    zone
      .setPosition(x, y)
      .setRadius(Math.max(6, radius))
      .setFillStyle(color, fillAlpha)
      .setStrokeStyle(3, color, 0.85)
      .setScale(0.7)
      .setAlpha(0.95)
      .setActive(true)
      .setVisible(true);

    this.scene.tweens.add({
      targets: zone,
      scaleX: 1,
      scaleY: 1,
      duration: Math.min(220, Math.max(90, durationMs)),
      ease: 'Cubic.easeOut',
    });
    this.scene.tweens.add({
      targets: zone,
      alpha: 0,
      delay: Math.max(60, durationMs - 220),
      duration: 220,
      ease: 'Cubic.easeIn',
      onComplete: () => {
        zone.setActive(false).setVisible(false);
      },
    });
  }

  /** Additive laser beam used by the Omega Core sweep and its telegraph. */
  public bossBeam(
    x: number,
    y: number,
    angle: number,
    length: number,
    color: number,
    durationMs: number,
    width = 9,
  ): void {
    const g = this.beams[this.beamCursor % this.beams.length];
    this.beamCursor += 1;
    this.scene.tweens.killTweensOf(g);
    const endX = x + Math.cos(angle) * length;
    const endY = y + Math.sin(angle) * length;

    g.clear().setAlpha(1).setVisible(true);
    g.lineStyle(width * 3, color, 0.1);
    g.lineBetween(x, y, endX, endY);
    g.lineStyle(width, color, 0.5);
    g.lineBetween(x, y, endX, endY);
    g.lineStyle(Math.max(2, width * 0.32), 0xffffff, 0.9);
    g.lineBetween(x, y, endX, endY);
    g.fillStyle(color, 0.35);
    g.fillCircle(endX, endY, width * 1.1);

    this.scene.tweens.add({
      targets: g,
      alpha: 0,
      duration: Math.max(40, durationMs),
      ease: 'Cubic.easeOut',
      onComplete: () => {
        g.clear().setVisible(false).setAlpha(1);
      },
    });
  }

  /** Heavy boss impact: bright ring plus a short debris burst. */
  public bossImpact(x: number, y: number, radius: number, color: number): void {
    this.ring(x, y, radius, color, 460, 4);
    this.ring(x, y, radius * 0.6, 0xffffff, 280, 2);
    this.burst(x, y, 14, color, {
      speedMin: 80,
      speedMax: 300,
      sizeMin: 3,
      sizeMax: 9,
      lifeMs: 460,
      drag: 2.2,
      gravity: 150,
    });
  }

  /** Full-screen Cataclismo Cronológico blast: layered rings, rays and debris. */
  public ultimateShockwave(x: number, y: number, radius: number, color: number): void {
    this.ring(x, y, radius, color, 640, 5);
    this.ring(x, y, radius * 0.62, 0xffffff, 420, 2.5);
    this.ring(x, y, radius * 0.34, color, 300, 2);

    this.burst(x, y, 46, color, {
      speedMin: 180,
      speedMax: 620,
      sizeMin: 5,
      sizeMax: 14,
      lifeMs: 820,
      drag: 1.8,
    });
    this.burst(x, y, 18, 0xffffff, {
      speedMin: 120,
      speedMax: 380,
      sizeMin: 3,
      sizeMax: 8,
      lifeMs: 520,
      drag: 2.4,
    });

    // Radial rays sell the "time split open" read around the player.
    for (let i = 0; i < 6; i += 1) {
      const angle = (Math.PI * 2 * i) / 6 + Math.random() * 0.35;
      const inner = radius * 0.12;
      const outer = radius * (0.72 + Math.random() * 0.26);
      this.lightning(
        [
          { x: x + Math.cos(angle) * inner, y: y + Math.sin(angle) * inner },
          { x: x + Math.cos(angle) * outer, y: y + Math.sin(angle) * outer },
        ],
        color,
        340,
      );
    }
  }

  /**
   * Jagged lightning used by chain weapons: every jump is subdivided into a
   * random zigzag and drawn additively with a colored halo plus a bright white
   * core, with an impact flash on each struck enemy.
   */
  public lightning(points: { x: number; y: number }[], color: number, durationMs = 150): void {
    if (points.length < 2) {
      return;
    }
    const g = this.bolts[this.boltCursor % this.bolts.length];
    this.boltCursor += 1;
    this.scene.tweens.killTweensOf(g);
    g.clear().setAlpha(1).setVisible(true);

    const path = buildJaggedPath(points);
    const stroke = (width: number, strokeColor: number, strokeAlpha: number): void => {
      g.lineStyle(width, strokeColor, strokeAlpha);
      g.beginPath();
      g.moveTo(path[0].x, path[0].y);
      for (let i = 1; i < path.length; i += 1) {
        g.lineTo(path[i].x, path[i].y);
      }
      g.strokePath();
    };

    // Outer halo in the weapon color, then a white-hot core.
    stroke(11, color, 0.14);
    stroke(5.5, color, 0.5);
    stroke(1.8, 0xffffff, 1);

    // Impact flash on every jump; the first point is the player's barrel.
    for (let i = 1; i < points.length; i += 1) {
      const strike = points[i];
      g.fillStyle(color, 0.28);
      g.fillCircle(strike.x, strike.y, 15);
      g.fillStyle(0xffffff, 0.92);
      g.fillCircle(strike.x, strike.y, 4.5);
      g.lineStyle(2, 0xffffff, 0.75);
      g.lineBetween(strike.x - 12, strike.y, strike.x + 12, strike.y);
      g.lineBetween(strike.x, strike.y - 12, strike.x, strike.y + 12);

      this.burst(strike.x, strike.y, 3, color, {
        speedMin: 50,
        speedMax: 170,
        sizeMin: 2,
        sizeMax: 4,
        lifeMs: 220,
        drag: 3.6,
      });
    }

    this.scene.tweens.add({
      targets: g,
      alpha: 0,
      duration: durationMs,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        g.clear().setVisible(false).setAlpha(1);
      },
    });
  }

  public destroy(): void {
    for (let i = 0; i < this.particles.length; i += 1) {
      this.particles[i].sprite.destroy();
    }
    this.particles.length = 0;
    for (let i = 0; i < this.rings.length; i += 1) {
      this.rings[i].destroy();
    }
    this.rings.length = 0;
    for (let i = 0; i < this.bolts.length; i += 1) {
      this.bolts[i].destroy();
    }
    this.bolts.length = 0;
    for (let i = 0; i < this.pillars.length; i += 1) {
      this.pillars[i].destroy();
    }
    this.pillars.length = 0;
    for (let i = 0; i < this.zones.length; i += 1) {
      this.zones[i].destroy();
    }
    this.zones.length = 0;
    for (let i = 0; i < this.beams.length; i += 1) {
      this.beams[i].destroy();
    }
    this.beams.length = 0;
  }

  private acquire(): Particle | null {
    for (let i = 0; i < this.particles.length; i += 1) {
      const index = (this.cursor + i) % this.particles.length;
      if (!this.particles[index].sprite.active) {
        this.cursor = (index + 1) % this.particles.length;
        return this.particles[index];
      }
    }
    // Pool exhausted: recycle the next particle so a kill burst still reads.
    const fallback = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.particles.length;
    return fallback ?? null;
  }
}

/**
 * Subdivides a multi-point path into a random zigzag; the offset tapers to
 * zero at both endpoints so the bolt still connects origin and target.
 */
function buildJaggedPath(points: { x: number; y: number }[]): { x: number; y: number }[] {
  const path: { x: number; y: number }[] = [{ x: points[0].x, y: points[0].y }];

  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1];
    const to = points[i];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length < 1) {
      path.push({ x: to.x, y: to.y });
      continue;
    }

    const nx = -dy / length;
    const ny = dx / length;
    const segments = Math.max(3, Math.min(12, Math.round(length / 24)));
    for (let s = 1; s <= segments; s += 1) {
      const t = s / segments;
      if (s === segments) {
        path.push({ x: to.x, y: to.y });
        break;
      }
      const offset = (Math.random() * 2 - 1) * length * 0.2 * Math.sin(Math.PI * t);
      path.push({
        x: from.x + dx * t + nx * offset,
        y: from.y + dy * t + ny * offset,
      });
    }
  }

  return path;
}

/** Particle counts are resolution independent, but sizes look better on HiDPI. */
export function fxPixel(value: number): number {
  return value * Math.min(1.5, getRenderDpr());
}
