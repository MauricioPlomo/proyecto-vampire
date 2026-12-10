import type { EnemyProjectileStyle } from './types';

/**
 * Visual recipe for an era-specific enemy projectile. Kept free of Phaser so
 * both BootScene (texture generation) and Projectile (pooled rendering) share
 * exactly the same numbers and the module stays unit-testable.
 */
export interface EnemyProjectileVisual {
  /** Texture generated at boot, already oriented towards +X. */
  textureKey: string;
  /** Display length multiplier over the configured projectile size. */
  lengthScale: number;
  /** Display thickness multiplier over the configured projectile size. */
  widthScale: number;
  /** Rad/s of free spin; 0 keeps the projectile aimed along its direction. */
  spinRadPerSec: number;
  /** Additive trail size in pixels, 0 disables the trail. */
  trailSize: number;
}

export const ENEMY_PROJECTILE_VISUALS: Record<
  EnemyProjectileStyle,
  EnemyProjectileVisual
> = {
  stone_shard: {
    textureKey: 'enemy-stone-shard',
    lengthScale: 1.25,
    widthScale: 1.2,
    spinRadPerSec: 9,
    trailSize: 4,
  },
  crossbow_bolt: {
    textureKey: 'enemy-crossbow-bolt',
    lengthScale: 2.2,
    widthScale: 0.75,
    spinRadPerSec: 0,
    trailSize: 3.5,
  },
  plasma_dart: {
    textureKey: 'enemy-plasma-dart',
    lengthScale: 2.5,
    widthScale: 0.6,
    spinRadPerSec: 0,
    trailSize: 5,
  },
};
