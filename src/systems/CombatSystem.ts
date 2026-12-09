import Phaser from 'phaser';
import { parseHexColor } from '../config';
import type { GameState } from '../core/GameState';
import { ULTIMATE_CHARGE_PER_BOSS, ULTIMATE_CHARGE_PER_KILL } from '../core/GameState';
import {
  approxOctagonalDistance,
  circlesOverlap,
  normalizeVector,
} from '../core/math';
import type { ObjectPool } from '../core/ObjectPool';
import type { SpatialGrid } from '../core/SpatialGrid';
import type { SpatialEntity, WeaponConfig } from '../core/types';
import type { BreakableProp } from '../entities/BreakableProp';
import { Enemy } from '../entities/Enemy';
import type { Player } from '../entities/Player';
import type { Projectile } from '../entities/Projectile';
import type { AudioSystem } from './AudioSystem';
import type { FloatingTextSystem } from './FloatingTextSystem';
import type { FxSystem } from './FxSystem';
import type { ObstacleCollider } from './ObstacleSystem';

const SPREAD_STEP_RAD = 0.16;
const HIT_KNOCKBACK_IMPULSE = 175;
const ORBIT_HIT_RADIUS = 10;
const TAU = Math.PI * 2;
const FLANK_COS = 0.82;
const FLANK_SIN = 0.57;

export interface CombatSystemDeps {
  scene: Phaser.Scene;
  enemyPool: ObjectPool<Enemy>;
  projectilePool: ObjectPool<Projectile>;
  enemyProjectilePool: ObjectPool<Projectile>;
  spatialGrid: SpatialGrid<Enemy>;
  breakablePropPool?: ObjectPool<BreakableProp>;
  propSpatialGrid?: SpatialGrid<BreakableProp>;
  obstacles?: ObstacleCollider;
  weaponsRegistry: Record<string, WeaponConfig>;
  gameState: GameState;
  onEnemyKilled: (enemy: Enemy) => void;
  onPropBroken?: (prop: BreakableProp) => void;
  onPlayerDamaged?: (damage: number) => void;
  floatingTextSystem?: FloatingTextSystem;
  audioSystem?: AudioSystem;
  fxSystem?: FxSystem;
}

/**
 * Orchestrates varied enemy AI (chasers, shooters, chargers, bosses),
 * anti-blob personal-space separation, multi-weapon player bursts, breakable
 * world props, dedicated 80-slot enemy projectiles, floating damage numbers, and pooling.
 */
export class CombatSystem {
  private readonly enemyPool: ObjectPool<Enemy>;
  private readonly projectilePool: ObjectPool<Projectile>;
  private readonly enemyProjectilePool: ObjectPool<Projectile>;
  private readonly spatialGrid: SpatialGrid<Enemy>;
  private readonly breakablePropPool?: ObjectPool<BreakableProp>;
  private readonly propSpatialGrid?: SpatialGrid<BreakableProp>;
  private readonly obstacles?: ObstacleCollider;
  private readonly weaponsRegistry: Record<string, WeaponConfig>;
  private readonly gameState: GameState;
  private readonly onEnemyKilled: (enemy: Enemy) => void;
  private readonly onPropBroken?: (prop: BreakableProp) => void;
  private readonly onPlayerDamaged?: (damage: number) => void;
  private readonly floatingTextSystem?: FloatingTextSystem;
  private readonly audioSystem?: AudioSystem;
  private readonly fxSystem?: FxSystem;
  private readonly scene: Phaser.Scene;

  private readonly nearbyBuffer: Enemy[] = [];
  private readonly nearbyPropBuffer: BreakableProp[] = [];
  private readonly weaponCooldowns = new Map<string, number>();
  private readonly orbitSprites = new Map<string, Phaser.GameObjects.Sprite[]>();
  private readonly orbitHitUntil = new Map<string, number>();
  private readonly chainBuffer: Enemy[] = [];
  private elapsedMs = 0;
  private trailAccumulatorMs = 0;

  constructor(deps: CombatSystemDeps) {
    this.scene = deps.scene;
    this.enemyPool = deps.enemyPool;
    this.projectilePool = deps.projectilePool;
    this.enemyProjectilePool = deps.enemyProjectilePool;
    this.spatialGrid = deps.spatialGrid;
    this.breakablePropPool = deps.breakablePropPool;
    this.propSpatialGrid = deps.propSpatialGrid;
    this.obstacles = deps.obstacles;
    this.weaponsRegistry = deps.weaponsRegistry;
    this.gameState = deps.gameState;
    this.onEnemyKilled = deps.onEnemyKilled;
    this.onPropBroken = deps.onPropBroken;
    this.onPlayerDamaged = deps.onPlayerDamaged;
    this.floatingTextSystem = deps.floatingTextSystem;
    this.audioSystem = deps.audioSystem;
    this.fxSystem = deps.fxSystem;
  }

  public update(dtSeconds: number, dtMs: number, player: Player): void {
    this.elapsedMs += dtMs;
    this.rebuildSpatialGrid();
    this.updateEnemies(dtSeconds, dtMs, player);
    this.updateOrbitWeapons(dtMs, player);
    this.updateAutoFire(dtMs, player);
    this.updateProjectiles(dtSeconds, dtMs, player);
    this.sweepDeadEnemies();
    this.sweepBrokenProps();
  }

  /**
   * Cataclismo Cronológico: consumes the full Ulti meter and tears through every
   * enemy on screen, with a heavy percentage hit on bosses and radial knockback.
   */
  public triggerUltimate(player: Player): boolean {
    if (!this.gameState.consumeUltimate()) {
      return false;
    }

    const camera = this.scene.cameras.main;
    const radius = Math.max(camera.worldView.width, camera.worldView.height) * 0.62;
    const flatDamage = 620 * this.gameState.statMultipliers.damage;
    const color = 0x8ff5ea;

    this.spatialGrid.queryCircle(player.x, player.y, radius, this.nearbyBuffer);
    for (let i = 0; i < this.nearbyBuffer.length; i += 1) {
      const enemy = this.nearbyBuffer[i];
      if (!enemy.active) {
        continue;
      }
      const dir = normalizeVector(enemy.x - player.x, enemy.y - player.y);
      const damage = enemy.isBoss ? Math.max(flatDamage, enemy.maxHp * 0.35) : flatDamage;
      this.applyEnemyDamage(enemy, damage, '#8ff5ea', dir.x, dir.y, 1150);
    }

    this.fxSystem?.ultimateShockwave(player.x, player.y, radius, color);
    this.audioSystem?.playUltimate();
    // The shake is applied by GameScene so it can respect the user setting.
    camera.flash(200, 220, 245, 255);
    return true;
  }

  /** Radial shove used by the era-evolution shockwave; no damage attached. */
  public repelEnemiesAround(x: number, y: number, radius: number, force: number): void {
    this.spatialGrid.queryCircle(x, y, radius, this.nearbyBuffer);
    for (let i = 0; i < this.nearbyBuffer.length; i += 1) {
      const enemy = this.nearbyBuffer[i];
      if (!enemy.active) {
        continue;
      }
      const dx = enemy.x - x;
      const dy = enemy.y - y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) {
        const angle = Math.random() * TAU;
        enemy.applyKnockback(Math.cos(angle), Math.sin(angle), force);
        continue;
      }
      enemy.applyKnockback(dx / len, dy / len, force);
    }
  }

  public reset(): void {
    this.weaponCooldowns.clear();
    this.nearbyBuffer.length = 0;
    this.nearbyPropBuffer.length = 0;
    this.orbitHitUntil.clear();
    this.elapsedMs = 0;
    for (const sprites of this.orbitSprites.values()) {
      for (let i = 0; i < sprites.length; i += 1) {
        sprites[i].setVisible(false).setActive(false);
      }
    }
    this.spatialGrid.clear();
    this.propSpatialGrid?.clear();
  }

  private rebuildSpatialGrid(): void {
    this.spatialGrid.clear();
    const activeEnemies = this.enemyPool.active;
    for (let i = 0; i < activeEnemies.length; i += 1) {
      this.spatialGrid.insert(activeEnemies[i]);
    }

    if (this.propSpatialGrid && this.breakablePropPool) {
      this.propSpatialGrid.clear();
      const activeProps = this.breakablePropPool.active;
      for (let i = 0; i < activeProps.length; i += 1) {
        this.propSpatialGrid.insert(activeProps[i]);
      }
    }
  }

  private updateEnemies(dtSeconds: number, dtMs: number, player: Player): void {
    const activeEnemies = this.enemyPool.active;

    for (let i = 0; i < activeEnemies.length; i += 1) {
      const enemy = activeEnemies[i];
      if (!enemy.active) {
        continue;
      }

      enemy.updateFlash(dtMs);

      const dx = player.x - enemy.x;
      const dy = player.y - enemy.y;
      const distSq = dx * dx + dy * dy;

      if (enemy.archetype === 'shooter') {
        this.stepShooterAi(enemy, dtSeconds, dtMs, player, dx, dy, distSq);
      } else if (enemy.archetype === 'charger') {
        this.stepChargerAi(enemy, dtSeconds, dtMs, player, dx, dy, distSq);
      } else {
        this.stepChaserSteering(enemy, dtSeconds, player, dx, dy, distSq);
      }

      enemy.stepKnockback(dtSeconds);
      this.separateNearbyEnemies(enemy, i);

      // Slide enemies out of scenery instead of letting them walk through it.
      const obstacleFix = this.obstacles?.resolve(enemy.x, enemy.y, enemy.radius * 0.9);
      if (obstacleFix) {
        enemy.x = obstacleFix.x;
        enemy.y = obstacleFix.y;
      }

      this.resolvePlayerContact(enemy, player);

      enemy.syncSprite(dtMs);
    }
  }

  private stepChaserSteering(
    enemy: Enemy,
    dtSeconds: number,
    player: Player,
    dx: number,
    dy: number,
    distSq: number,
  ): void {
    let steerX = dx;
    let steerY = dy;

    if (enemy.chaseMode === 'intercept' && distSq > 140 * 140) {
      steerX = player.x + player.vx * 0.55 - enemy.x;
      steerY = player.y + player.vy * 0.55 - enemy.y;
    } else if (enemy.chaseMode === 'flank_left' && distSq > 165 * 165) {
      steerX = dx * FLANK_COS - dy * FLANK_SIN;
      steerY = dx * FLANK_SIN + dy * FLANK_COS;
    } else if (enemy.chaseMode === 'flank_right' && distSq > 165 * 165) {
      steerX = dx * FLANK_COS + dy * FLANK_SIN;
      steerY = -dx * FLANK_SIN + dy * FLANK_COS;
    }

    const approxDist = approxOctagonalDistance(steerX, steerY);
    if (approxDist > 1e-4) {
      const invDist = 1 / approxDist;
      enemy.x += steerX * invDist * enemy.speed * dtSeconds;
      enemy.y += steerY * invDist * enemy.speed * dtSeconds;
    }
  }

  private stepShooterAi(
    enemy: Enemy,
    dtSeconds: number,
    dtMs: number,
    player: Player,
    dx: number,
    dy: number,
    distSq: number,
  ): void {
    const cfg = enemy.configRef;
    const preferredRange = cfg?.preferredRange ?? 320;
    const telegraphMs = cfg?.telegraphMs ?? 500;
    const fireCooldownMs = cfg?.fireCooldownMs ?? 2200;

    if (enemy.aiPhase === 'telegraph') {
      enemy.aiTimerMs -= dtMs;
      const pulse = Math.floor(enemy.aiTimerMs / 80) % 2 === 0;
      enemy.setTelegraphVisual(true, pulse, 0xfef08a);

      if (enemy.aiTimerMs <= 0) {
        enemy.setTelegraphVisual(false);
        this.fireEnemyProjectile(enemy, player);
        enemy.aiPhase = 'chase';
        enemy.actionCooldownMs = fireCooldownMs;
      }
      return;
    }

    enemy.actionCooldownMs = Math.max(0, enemy.actionCooldownMs - dtMs);

    if (distSq > preferredRange * preferredRange) {
      const approxDist = approxOctagonalDistance(dx, dy);
      if (approxDist > 1e-4) {
        const invDist = 1 / approxDist;
        enemy.x += dx * invDist * enemy.speed * dtSeconds;
        enemy.y += dy * invDist * enemy.speed * dtSeconds;
      }
    } else if (enemy.actionCooldownMs <= 0) {
      enemy.aiPhase = 'telegraph';
      enemy.aiTimerMs = telegraphMs;
      enemy.setTelegraphVisual(true, true, 0xfef08a);
    }
  }

  private stepChargerAi(
    enemy: Enemy,
    dtSeconds: number,
    dtMs: number,
    player: Player,
    dx: number,
    dy: number,
    distSq: number,
  ): void {
    const cfg = enemy.configRef;
    const triggerRange = cfg?.triggerRange ?? 240;
    const telegraphMs = cfg?.telegraphMs ?? 600;
    const dashDurationMs = cfg?.dashDurationMs ?? 420;
    const dashSpeedMult = cfg?.dashSpeedMultiplier ?? 3.3;
    const dashCooldownMs = cfg?.dashCooldownMs ?? 2400;

    if (enemy.aiPhase === 'telegraph') {
      enemy.aiTimerMs -= dtMs;
      const pulse = Math.floor(enemy.aiTimerMs / 85) % 2 === 0;
      enemy.setTelegraphVisual(true, pulse, 0xfca5a5);

      if (enemy.aiTimerMs <= 0) {
        enemy.setTelegraphVisual(false);
        enemy.aiPhase = 'dashing';
        enemy.aiTimerMs = dashDurationMs;
      }
      return;
    }

    if (enemy.aiPhase === 'dashing') {
      enemy.aiTimerMs -= dtMs;
      const dashSpeed = enemy.speed * dashSpeedMult;
      enemy.x += enemy.dashDirX * dashSpeed * dtSeconds;
      enemy.y += enemy.dashDirY * dashSpeed * dtSeconds;

      if (enemy.aiTimerMs <= 0) {
        enemy.aiPhase = 'chase';
        enemy.actionCooldownMs = dashCooldownMs;
      }
      return;
    }

    enemy.actionCooldownMs = Math.max(0, enemy.actionCooldownMs - dtMs);

    if (distSq <= triggerRange * triggerRange && enemy.actionCooldownMs <= 0) {
      const dir = normalizeVector(player.x - enemy.x, player.y - enemy.y);
      enemy.dashDirX = dir.x;
      enemy.dashDirY = dir.y;
      enemy.aiPhase = 'telegraph';
      enemy.aiTimerMs = telegraphMs;
      enemy.setTelegraphVisual(true, true, 0xfca5a5);
      return;
    }

    const approxDist = approxOctagonalDistance(dx, dy);
    if (approxDist > 1e-4) {
      const invDist = 1 / approxDist;
      enemy.x += dx * invDist * enemy.speed * dtSeconds;
      enemy.y += dy * invDist * enemy.speed * dtSeconds;
    }
  }

  private fireEnemyProjectile(shooter: Enemy, player: Player): void {
    const projectile = this.enemyProjectilePool.acquire();
    if (!projectile) {
      return;
    }

    const cfg = shooter.configRef;
    const dir = normalizeVector(player.x - shooter.x, player.y - shooter.y);
    const weaponStub: WeaponConfig = {
      id: `${shooter.typeId}_shot`,
      name: shooter.name,
      textureKey: 'white-circle',
      size: cfg?.projectileSize ?? 14,
      radius: cfg?.projectileRadius ?? 7,
      color: cfg?.projectileColor ?? '#fb923c',
      damage: cfg?.projectileDamage ?? shooter.contactDamage,
      cooldownMs: 0,
      projectileSpeed: cfg?.projectileSpeed ?? 260,
      range: 0,
      lifetimeMs: 2600,
      pierce: 1,
    };

    projectile.spawn(shooter.x, shooter.y, dir.x, dir.y, weaponStub, 0);
  }

  private separateNearbyEnemies(enemy: Enemy, index: number): void {
    // Query slightly wider personal space so enemies spread into wide battle fronts.
    this.spatialGrid.queryCircle(enemy.x, enemy.y, enemy.radius * 1.25, this.nearbyBuffer);

    for (let j = 0; j < this.nearbyBuffer.length; j += 1) {
      const other = this.nearbyBuffer[j];
      if (other === enemy) {
        continue;
      }

      const sx = enemy.x - other.x;
      const sy = enemy.y - other.y;
      const distSq = sx * sx + sy * sy;
      const minDist = (enemy.radius + other.radius) * 1.18;

      if (distSq < 1e-4) {
        const angle = (index + 1) * 2.39996;
        enemy.x += Math.cos(angle) * 2;
        enemy.y += Math.sin(angle) * 2;
        continue;
      }

      if (distSq < minDist * minDist) {
        const approxSep = approxOctagonalDistance(sx, sy);
        const overlap = minDist - approxSep;
        if (overlap > 0) {
          const selfPush = (overlap * 0.65) / approxSep;
          enemy.x += sx * selfPush;
          enemy.y += sy * selfPush;

          if (!other.isBoss && other.aiPhase !== 'dashing') {
            const otherPush = (overlap * 0.35) / approxSep;
            other.x -= sx * otherPush;
            other.y -= sy * otherPush;
          }
        }
      }
    }
  }

  private resolvePlayerContact(enemy: Enemy, player: Player): void {
    if (
      player.isDying ||
      !circlesOverlap(enemy.x, enemy.y, enemy.radius, player.x, player.y, player.radius)
    ) {
      return;
    }

    if (player.tryTriggerContactHit()) {
      this.applyPlayerDamage(player, enemy.contactDamage);
    }

    const sx = enemy.x - player.x;
    const sy = enemy.y - player.y;
    const minDist = enemy.radius + player.radius;
    const approxSep = approxOctagonalDistance(sx, sy);

    if (approxSep > 1e-4) {
      const push = (minDist - approxSep) / approxSep;
      if (push > 0) {
        enemy.x += sx * push;
        enemy.y += sy * push;
      }
    } else {
      enemy.x += minDist;
    }
  }

  private applyPlayerDamage(player: Player, rawDamage: number): void {
    if (player.isDying) {
      return;
    }
    const damage = Math.max(1, Math.round(rawDamage));
    this.gameState.takeDamage(damage);
    this.floatingTextSystem?.spawnPlayerDamage(player.x, player.y, damage);
    this.audioSystem?.playPlayerHit();
    this.onPlayerDamaged?.(damage);
  }

  /**
   * Fires every equipped weapon. Projectile weapons keep the old fan-out burst,
   * while chain and aura weapons use their own cadence and area logic.
   */
  private updateAutoFire(dtMs: number, player: Player): void {
    if (player.isDying) {
      return;
    }
    const unlocked = this.gameState.unlockedWeapons;
    const fireRateMultiplier = Math.max(0.1, this.gameState.getEffectiveFireRateMultiplier());
    const totalProjectiles = 1 + this.gameState.extraProjectiles;

    for (let w = 0; w < unlocked.length; w += 1) {
      const weaponId = unlocked[w];
      const weaponConfig = this.weaponsRegistry[weaponId];
      if (!weaponConfig) {
        continue;
      }

      const kind = weaponConfig.kind ?? 'projectile';
      if (kind === 'orbit') {
        // Continuous weapon: positioned and damaging in updateOrbitWeapons().
        continue;
      }

      const periodMs =
        kind === 'aura' ? weaponConfig.auraTickMs ?? 520 : Math.max(80, weaponConfig.cooldownMs);
      const cooldownPeriod = periodMs / fireRateMultiplier;
      const prevCooldown = Math.min(this.weaponCooldowns.get(weaponId) ?? 0, cooldownPeriod);
      const remaining = prevCooldown - dtMs;
      if (remaining > 0) {
        this.weaponCooldowns.set(weaponId, remaining);
        continue;
      }

      if (kind === 'aura') {
        this.fireAura(weaponConfig, player);
        this.weaponCooldowns.set(weaponId, cooldownPeriod);
        continue;
      }

      const target: SpatialEntity | null =
        this.spatialGrid.findNearest(player.x, player.y, weaponConfig.range) ??
        this.propSpatialGrid?.findNearest(player.x, player.y, weaponConfig.range) ??
        null;
      if (!target) {
        this.weaponCooldowns.set(weaponId, 0);
        continue;
      }

      if (kind === 'chain') {
        this.fireChain(weaponConfig, player, target);
      } else {
        this.fireWeaponBurst(weaponConfig, player, target, totalProjectiles);
      }
      this.audioSystem?.playShoot(weaponId);
      player.playShootPulse();
      this.weaponCooldowns.set(weaponId, cooldownPeriod);
    }
  }

  private fireWeaponBurst(
    weaponConfig: WeaponConfig,
    player: Player,
    target: SpatialEntity,
    count: number,
  ): void {
    const baseDir = normalizeVector(target.x - player.x, target.y - player.y);
    const baseAngle = Math.atan2(baseDir.y, baseDir.x);
    const damage = weaponConfig.damage * this.gameState.statMultipliers.damage;
    const bonusPierce = this.gameState.bonusPierce;

    this.fxSystem?.muzzleFlash(
      player.x,
      player.y,
      baseAngle,
      parseHexColor(weaponConfig.color),
    );

    for (let k = 0; k < count; k += 1) {
      const projectile = this.projectilePool.acquire();
      if (!projectile) {
        break;
      }

      const offsetIndex = k - (count - 1) / 2;
      const angle = baseAngle + offsetIndex * SPREAD_STEP_RAD;
      const dirX = count === 1 ? baseDir.x : Math.cos(angle);
      const dirY = count === 1 ? baseDir.y : Math.sin(angle);

      projectile.spawn(player.x, player.y, dirX, dirY, weaponConfig, bonusPierce);
      projectile.damage = damage;
    }
  }

  /** Damaging ring around the player, one pulse per configured tick. */
  private fireAura(weaponConfig: WeaponConfig, player: Player): void {
    const radius = weaponConfig.auraRadius ?? 110;
    const damage = weaponConfig.damage * this.gameState.statMultipliers.damage;
    const color = parseHexColor(weaponConfig.color);

    this.spatialGrid.queryCircle(player.x, player.y, radius, this.nearbyBuffer);
    for (let i = 0; i < this.nearbyBuffer.length; i += 1) {
      const enemy = this.nearbyBuffer[i];
      if (!enemy.active) {
        continue;
      }
      const dir = normalizeVector(enemy.x - player.x, enemy.y - player.y);
      this.applyEnemyDamage(enemy, damage, weaponConfig.color, dir.x, dir.y, 60);
    }

    this.fxSystem?.ring(player.x, player.y, radius, color, 320, 2.5);
  }

  /** Lightning that jumps from enemy to enemy, never hitting the same target twice. */
  private fireChain(weaponConfig: WeaponConfig, player: Player, target: SpatialEntity): void {
    if (!(target instanceof Enemy)) {
      return;
    }

    const jumps = Math.max(1, weaponConfig.chainCount ?? 3);
    const jumpRange = weaponConfig.chainRange ?? 220;
    const damage = weaponConfig.damage * this.gameState.statMultipliers.damage;
    const color = parseHexColor(weaponConfig.color);
    const points: { x: number; y: number }[] = [{ x: player.x, y: player.y }];
    const struck = new Set<number>();

    let current: Enemy | null = target;
    for (let jump = 0; jump < jumps && current; jump += 1) {
      struck.add(current.id);
      points.push({ x: current.x, y: current.y });

      const dir = normalizeVector(current.x - player.x, current.y - player.y);
      this.applyEnemyDamage(current, damage, weaponConfig.color, dir.x, dir.y, 70);

      this.spatialGrid.queryCircle(current.x, current.y, jumpRange, this.chainBuffer);
      let next: Enemy | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < this.chainBuffer.length; i += 1) {
        const candidate = this.chainBuffer[i];
        if (!candidate.active || struck.has(candidate.id)) {
          continue;
        }
        const dx = candidate.x - current.x;
        const dy = candidate.y - current.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDist) {
          bestDist = distSq;
          next = candidate;
        }
      }
      current = next;
    }

    // The shorter chain ranges in weapons.json keep the bolt from clearing
    // enemies that are still off-screen, and the zap sells each chain volley.
    this.audioSystem?.playChainZap();
    this.fxSystem?.lightning(points, color, 190);
  }

  /** Positions orbital shards and applies their contact damage with per-enemy cooldown. */
  private updateOrbitWeapons(_dtMs: number, player: Player): void {
    const unlocked = this.gameState.unlockedWeapons;
    const damageScale = this.gameState.statMultipliers.damage;

    for (const [weaponId, sprites] of this.orbitSprites) {
      const config = this.weaponsRegistry[weaponId];
      if (!config || !unlocked.includes(weaponId)) {
        for (let i = 0; i < sprites.length; i += 1) {
          sprites[i].setVisible(false).setActive(false);
        }
      }
    }

    for (let w = 0; w < unlocked.length; w += 1) {
      const weaponId = unlocked[w];
      const config = this.weaponsRegistry[weaponId];
      if (!config || (config.kind ?? 'projectile') !== 'orbit') {
        continue;
      }

      const count = Math.max(1, config.orbitCount ?? 2);
      const sprites = this.ensureOrbitSprites(weaponId, config, count);
      const radius = config.orbitRadius ?? 88;
      const angleBase = (this.elapsedMs / 1000) * (config.orbitSpeed ?? 2.5);
      const hitCooldownMs = config.orbitHitCooldownMs ?? 420;
      const color = parseHexColor(config.color);

      for (let i = 0; i < sprites.length; i += 1) {
        const angle = angleBase + (TAU * i) / Math.max(1, sprites.length);
        const orbX = player.x + Math.cos(angle) * radius;
        const orbY = player.y + Math.sin(angle) * radius;
        const sprite = sprites[i];
        sprite
          .setPosition(orbX, orbY)
          .setRotation(angle * 2)
          .setVisible(true)
          .setActive(true);

        this.spatialGrid.queryCircle(orbX, orbY, ORBIT_HIT_RADIUS + 10, this.nearbyBuffer);
        for (let e = 0; e < this.nearbyBuffer.length; e += 1) {
          const enemy = this.nearbyBuffer[e];
          if (!enemy.active) {
            continue;
          }
          const key = `${weaponId}:${enemy.id}`;
          const until = this.orbitHitUntil.get(key) ?? 0;
          if (this.elapsedMs < until) {
            continue;
          }
          this.orbitHitUntil.set(key, this.elapsedMs + hitCooldownMs);
          this.applyEnemyDamage(enemy, config.damage * damageScale, config.color, 0, 0, 90);
        }

        this.fxSystem?.trail(orbX, orbY, color, 5);
      }
    }

    if (this.orbitHitUntil.size > 600) {
      for (const [key, until] of this.orbitHitUntil) {
        if (until < this.elapsedMs) {
          this.orbitHitUntil.delete(key);
        }
      }
    }
  }

  private ensureOrbitSprites(
    weaponId: string,
    config: WeaponConfig,
    count: number,
  ): Phaser.GameObjects.Sprite[] {
    let sprites = this.orbitSprites.get(weaponId);
    if (!sprites) {
      sprites = [];
      this.orbitSprites.set(weaponId, sprites);
    }

    while (sprites.length < count) {
      const sprite = this.scene.add
        .sprite(0, 0, config.textureKey)
        .setDisplaySize(config.size, config.size)
        .setDepth(9)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setTintFill(parseHexColor(config.color))
        .setVisible(false)
        .setActive(false);
      sprites.push(sprite);
    }

    for (let i = 0; i < sprites.length; i += 1) {
      const visible = i < count;
      sprites[i]
        .setDisplaySize(config.size, config.size)
        .setTintFill(parseHexColor(config.color))
        .setVisible(visible)
        .setActive(visible);
    }

    return sprites;
  }

  /**
   * Single damage entry point for projectiles, orbitals, auras and chains, so
   * numbers, sparks, knockback, hit audio and death bursts always agree.
   */
  private applyEnemyDamage(
    enemy: Enemy,
    rawDamage: number,
    colorHex: string,
    dirX: number,
    dirY: number,
    knockback: number,
  ): void {
    if (!enemy.active || rawDamage <= 0) {
      return;
    }
    const damage = Math.max(1, Math.round(rawDamage));
    const wasActive = enemy.active;
    enemy.takeDamage(damage);
    enemy.applyKnockback(dirX, dirY, knockback);

    this.floatingTextSystem?.spawnDamage(
      enemy.x,
      enemy.y - enemy.radius * 0.6,
      damage,
      colorHex,
    );
    this.fxSystem?.hitSpark(enemy.x, enemy.y, parseHexColor(colorHex), dirX, dirY);
    this.audioSystem?.playHit();

    if (wasActive && !enemy.active) {
      const color = parseHexColor(colorHex);
      this.fxSystem?.deathBurst(enemy.x, enemy.y, color, enemy.isBoss);
      this.audioSystem?.playKill();
    }
  }

  private updateProjectiles(dtSeconds: number, dtMs: number, player: Player): void {
    const activeProjectiles = this.projectilePool.active;
    const enemyProjectiles = this.enemyProjectilePool.active;
    this.trailAccumulatorMs += dtMs;
    const emitTrail = this.trailAccumulatorMs >= 36;
    if (emitTrail) {
      this.trailAccumulatorMs = 0;
    }

    for (let i = activeProjectiles.length - 1; i >= 0; i -= 1) {
      const projectile = activeProjectiles[i];
      if (!projectile.update(dtSeconds, dtMs)) {
        this.projectilePool.releaseAt(i);
        continue;
      }

      if (emitTrail && activeProjectiles.length <= 80) {
        this.fxSystem?.trail(projectile.x, projectile.y, parseHexColor(projectile.color), 5);
      }

      if (this.obstacles?.isBlocked(projectile.x, projectile.y, projectile.radius)) {
        this.projectilePool.releaseAt(i);
        continue;
      }

      // Player projectiles can shoot down incoming enemy projectiles cleanly.
      for (let e = enemyProjectiles.length - 1; e >= 0; e -= 1) {
        const enemyProj = enemyProjectiles[e];
        if (!enemyProj.active) {
          continue;
        }
        if (
          circlesOverlap(
            projectile.x,
            projectile.y,
            projectile.radius,
            enemyProj.x,
            enemyProj.y,
            enemyProj.radius,
          )
        ) {
          this.enemyProjectilePool.releaseAt(e);
        }
      }

      let released = false;

      this.spatialGrid.queryCircle(
        projectile.x,
        projectile.y,
        projectile.radius,
        this.nearbyBuffer,
      );

      for (let j = 0; j < this.nearbyBuffer.length; j += 1) {
        const enemy = this.nearbyBuffer[j];
        if (!enemy.active || projectile.hasHitEnemy(enemy.id)) {
          continue;
        }

        projectile.markHitEnemy(enemy.id);
        this.applyEnemyDamage(
          enemy,
          projectile.damage,
          projectile.color,
          projectile.dirX,
          projectile.dirY,
          HIT_KNOCKBACK_IMPULSE,
        );

        projectile.pierceLeft -= 1;

        if (projectile.pierceLeft <= 0) {
          this.projectilePool.releaseAt(i);
          released = true;
          break;
        }
      }

      if (released || !this.propSpatialGrid) {
        continue;
      }

      this.propSpatialGrid.queryCircle(
        projectile.x,
        projectile.y,
        projectile.radius,
        this.nearbyPropBuffer,
      );

      for (let p = 0; p < this.nearbyPropBuffer.length; p += 1) {
        const prop = this.nearbyPropBuffer[p];
        if (!prop.active || projectile.hasHitProp(prop.id)) {
          continue;
        }

        projectile.markHitProp(prop.id);
        prop.takeDamage(projectile.damage);
        this.floatingTextSystem?.spawnDamage(
          prop.x,
          prop.y - prop.radius * 0.5,
          projectile.damage,
          '#d6c7b2',
        );
        this.fxSystem?.hitSpark(
          prop.x,
          prop.y,
          0xd6c7b2,
          projectile.dirX,
          projectile.dirY,
        );
        this.audioSystem?.playHit();

        projectile.pierceLeft -= 1;
        if (projectile.pierceLeft <= 0) {
          this.projectilePool.releaseAt(i);
          break;
        }
      }
    }

    // Step and resolve enemy projectiles against the player.
    for (let i = enemyProjectiles.length - 1; i >= 0; i -= 1) {
      const enemyProj = enemyProjectiles[i];
      if (!enemyProj.update(dtSeconds, dtMs)) {
        this.enemyProjectilePool.releaseAt(i);
        continue;
      }

      if (this.obstacles?.isBlocked(enemyProj.x, enemyProj.y, enemyProj.radius)) {
        this.enemyProjectilePool.releaseAt(i);
        continue;
      }

      if (
        !player.isDying &&
        circlesOverlap(
          enemyProj.x,
          enemyProj.y,
          enemyProj.radius,
          player.x,
          player.y,
          player.radius,
        )
      ) {
        this.fxSystem?.hitSpark(player.x, player.y, parseHexColor(enemyProj.color), 0, 0);
        if (player.tryTriggerContactHit()) {
          this.applyPlayerDamage(player, enemyProj.damage);
        }
        this.enemyProjectilePool.releaseAt(i);
      }
    }
  }

  private sweepDeadEnemies(): void {
    const activeEnemies = this.enemyPool.active;
    for (let i = activeEnemies.length - 1; i >= 0; i -= 1) {
      const enemy = activeEnemies[i];
      if (!enemy.active) {
        this.gameState.addKill();
        this.gameState.addUltimateCharge(
          enemy.isBoss ? ULTIMATE_CHARGE_PER_BOSS : ULTIMATE_CHARGE_PER_KILL,
        );
        this.onEnemyKilled(enemy);
        this.enemyPool.releaseAt(i);
      }
    }
  }

  private sweepBrokenProps(): void {
    if (!this.breakablePropPool) {
      return;
    }
    const activeProps = this.breakablePropPool.active;
    for (let i = activeProps.length - 1; i >= 0; i -= 1) {
      const prop = activeProps[i];
      if (!prop.active) {
        this.onPropBroken?.(prop);
        this.breakablePropPool.releaseAt(i);
      }
    }
  }
}
