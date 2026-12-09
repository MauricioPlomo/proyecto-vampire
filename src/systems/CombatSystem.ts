import type { GameState } from '../core/GameState';
import {
  approxOctagonalDistance,
  circlesOverlap,
  normalizeVector,
} from '../core/math';
import type { ObjectPool } from '../core/ObjectPool';
import type { SpatialGrid } from '../core/SpatialGrid';
import type { SpatialEntity, WeaponConfig } from '../core/types';
import type { BreakableProp } from '../entities/BreakableProp';
import type { Enemy } from '../entities/Enemy';
import type { Player } from '../entities/Player';
import type { Projectile } from '../entities/Projectile';
import type { AudioSystem } from './AudioSystem';
import type { FloatingTextSystem } from './FloatingTextSystem';
import type { ObstacleCollider } from './ObstacleSystem';

const SPREAD_STEP_RAD = 0.16;
const HIT_KNOCKBACK_IMPULSE = 175;
const FLANK_COS = 0.82;
const FLANK_SIN = 0.57;

export interface CombatSystemDeps {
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

  private readonly nearbyBuffer: Enemy[] = [];
  private readonly nearbyPropBuffer: BreakableProp[] = [];
  private readonly weaponCooldowns = new Map<string, number>();

  constructor(deps: CombatSystemDeps) {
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
  }

  public update(dtSeconds: number, dtMs: number, player: Player): void {
    this.rebuildSpatialGrid();
    this.updateEnemies(dtSeconds, dtMs, player);
    this.updateAutoFire(dtMs, player);
    this.updateProjectiles(dtSeconds, dtMs, player);
    this.sweepDeadEnemies();
    this.sweepBrokenProps();
  }

  public reset(): void {
    this.weaponCooldowns.clear();
    this.nearbyBuffer.length = 0;
    this.nearbyPropBuffer.length = 0;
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

      const facingX = enemy.aiPhase === 'dashing' ? enemy.dashDirX : dx;
      const facingY = enemy.aiPhase === 'dashing' ? enemy.dashDirY : dy;
      enemy.syncSprite(Math.atan2(facingY, facingX));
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

      const cooldownPeriod = weaponConfig.cooldownMs / fireRateMultiplier;
      const prevCooldown = Math.min(this.weaponCooldowns.get(weaponId) ?? 0, cooldownPeriod);
      const remaining = prevCooldown - dtMs;
      if (remaining > 0) {
        this.weaponCooldowns.set(weaponId, remaining);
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

      this.fireWeaponBurst(weaponConfig, player, target, totalProjectiles);
      this.audioSystem?.playShoot(weaponId);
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

  private updateProjectiles(dtSeconds: number, dtMs: number, player: Player): void {
    const activeProjectiles = this.projectilePool.active;
    const enemyProjectiles = this.enemyProjectilePool.active;

    for (let i = activeProjectiles.length - 1; i >= 0; i -= 1) {
      const projectile = activeProjectiles[i];
      if (!projectile.update(dtSeconds, dtMs)) {
        this.projectilePool.releaseAt(i);
        continue;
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
        enemy.takeDamage(projectile.damage);
        enemy.applyKnockback(projectile.dirX, projectile.dirY, HIT_KNOCKBACK_IMPULSE);
        this.floatingTextSystem?.spawnDamage(
          enemy.x,
          enemy.y - enemy.radius * 0.6,
          projectile.damage,
          projectile.color,
        );
        this.audioSystem?.playHit();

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
