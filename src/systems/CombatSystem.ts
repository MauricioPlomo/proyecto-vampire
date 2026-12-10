import Phaser from 'phaser';
import { parseHexColor } from '../config';
import type { GameState } from '../core/GameState';
import { ULTIMATE_CHARGE_PER_BOSS, ULTIMATE_CHARGE_PER_KILL } from '../core/GameState';
import {
  approxOctagonalDistance,
  circlesOverlap,
  normalizeVector,
  shortestAngleDelta,
} from '../core/math';
import {
  collectOrbitPropHits,
  orbitHitKey,
  pruneOrbitHits,
  recordOrbitHit,
  shouldApplyOrbitHit,
} from '../core/orbitHits';
import {
  computeOrbitAngle,
  computeOrbitLayout,
  computeOrbitSlotAngle,
  computeOrbitStoneCount,
} from '../core/orbitMotion';
import { ENEMY_PROJECTILE_VISUALS } from '../core/projectileStyles';
import {
  computeUltimateDamage,
  computeUltimateKillCharge,
  computeUltimateKnockback,
} from '../core/ultimate';
import { computeNovaSpearCount, findDensestCluster } from '../core/weaponMath';
import type { ObjectPool } from '../core/ObjectPool';
import type { SpatialGrid } from '../core/SpatialGrid';
import type {
  BossAbilityId,
  EnemyConfig,
  SpatialEntity,
  WeaponConfig,
} from '../core/types';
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

const BOSS_TELEGRAPH_MS = 850;
const BOSS_ABILITY_INTERVAL_MS = 2400;
const BOSS_SLAM_RADIUS = 230;
const BOSS_NOVA_TELEGRAPH_RADIUS = 150;
const BOSS_SWEEP_DURATION_MS = 1400;
const BOSS_SWEEP_ARC = (Math.PI * 2) / 3;
const BOSS_BEAM_LENGTH = 620;
const BOSS_BEAM_HALF_WIDTH = 0.08;
const BOSS_MISSILE_OFFSET = 130;
const BOSS_MISSILE_RADIUS = 64;
const BOSS_HAZARD_LIFETIME_MS = 5200;
const BOSS_HAZARD_TICK_MS = 700;
const MAX_BOSS_HAZARDS = 6;

interface BossZone {
  x: number;
  y: number;
  radius: number;
}

interface BossHazard extends BossZone {
  untilMs: number;
  nextTickMs: number;
  damage: number;
}

interface PendingMissile {
  remainingMs: number;
  weapon: WeaponConfig;
  damage: number;
  index: number;
}

interface PendingRain {
  remainingMs: number;
  x: number;
  y: number;
  weapon: WeaponConfig;
  damage: number;
}

interface BossAbilityState {
  phase: 'cooldown' | 'telegraph' | 'sweep';
  timerMs: number;
  sweepElapsedMs: number;
  ability: BossAbilityId | null;
  zones: BossZone[];
  angle: number;
  damage: number;
  beamFxMs: number;
}

export interface CombatSystemDeps {
  scene: Phaser.Scene;
  enemyPool: ObjectPool<Enemy>;
  projectilePool: ObjectPool<Projectile>;
  enemyProjectilePool: ObjectPool<Projectile>;
  spatialGrid: SpatialGrid<Enemy>;
  breakablePropPool?: ObjectPool<BreakableProp>;
  propSpatialGrid?: SpatialGrid<BreakableProp>;
  enemiesRegistry?: Record<string, EnemyConfig>;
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
  private readonly enemiesRegistry?: Record<string, EnemyConfig>;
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
  private readonly splashBuffer: Enemy[] = [];
  /** Enemies last hit by the Cataclismo: their deaths grant no Ulti charge. */
  private readonly ultimateKillGuard = new Set<number>();
  private readonly rainCandidates: { x: number; y: number }[] = [];
  private readonly pendingMissiles: PendingMissile[] = [];
  private readonly pendingRains: PendingRain[] = [];
  private readonly orbitalPropHits: BreakableProp[] = [];
  private readonly weaponCooldowns = new Map<string, number>();
  private readonly orbitSprites = new Map<string, Phaser.GameObjects.Sprite[]>();
  private readonly orbitHitUntil = new Map<string, number>();
  private readonly chainBuffer: Enemy[] = [];
  private readonly bossStates = new Map<number, BossAbilityState>();
  private readonly bossHazards: BossHazard[] = [];
  private elapsedMs = 0;
  private trailAccumulatorMs = 0;
  private orbitTrailAccumulatorMs = 0;
  private explosionFxCooldownMs = 0;

  constructor(deps: CombatSystemDeps) {
    this.scene = deps.scene;
    this.enemyPool = deps.enemyPool;
    this.projectilePool = deps.projectilePool;
    this.enemyProjectilePool = deps.enemyProjectilePool;
    this.spatialGrid = deps.spatialGrid;
    this.breakablePropPool = deps.breakablePropPool;
    this.propSpatialGrid = deps.propSpatialGrid;
    this.enemiesRegistry = deps.enemiesRegistry;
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
    this.resolveArcanaVitalNova(player);
    this.updateBossHazards(player);
    this.updateOrbitWeapons(dtMs, player);
    this.updateAutoFire(dtMs, player);
    this.updateSpectacleWeapons(dtMs, player);
    this.updateProjectiles(dtSeconds, dtMs, player);
    this.sweepDeadEnemies();
    this.sweepBrokenProps();
  }

  /**
   * Cataclismo Cronológico: consumes the full Ulti meter and tears through every
   * enemy on screen. Bosses lose at most 22% of their max HP per cast, take a
   * reduced shove, and every enemy projectile on screen is wiped out.
   */
  public triggerUltimate(player: Player): boolean {
    if (!this.gameState.consumeUltimate()) {
      return false;
    }

    const camera = this.scene.cameras.main;
    const radius = Math.max(camera.worldView.width, camera.worldView.height) * 0.62;
    const flatDamage = 620 * this.gameState.getDamageMultiplier();
    const color = 0x8ff5ea;
    this.ultimateKillGuard.clear();

    this.spatialGrid.queryCircle(player.x, player.y, radius, this.nearbyBuffer);
    for (let i = 0; i < this.nearbyBuffer.length; i += 1) {
      const enemy = this.nearbyBuffer[i];
      if (!enemy.active) {
        continue;
      }
      const dir = normalizeVector(enemy.x - player.x, enemy.y - player.y);
      const damage = computeUltimateDamage(flatDamage, enemy.maxHp, enemy.isBoss);
      this.applyEnemyDamage(
        enemy,
        damage,
        '#8ff5ea',
        dir.x,
        dir.y,
        computeUltimateKnockback(enemy.isBoss),
        true,
      );
    }

    // The shockwave also clears the bullet hell so the cast always feels safe.
    const enemyProjectiles = this.enemyProjectilePool.active;
    for (let i = enemyProjectiles.length - 1; i >= 0; i -= 1) {
      this.enemyProjectilePool.releaseAt(i);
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
    this.splashBuffer.length = 0;
    this.ultimateKillGuard.clear();
    this.rainCandidates.length = 0;
    this.pendingMissiles.length = 0;
    this.pendingRains.length = 0;
    this.explosionFxCooldownMs = 0;
    this.orbitalPropHits.length = 0;
    this.orbitHitUntil.clear();
    this.bossStates.clear();
    this.bossHazards.length = 0;
    this.elapsedMs = 0;
    this.orbitTrailAccumulatorMs = 0;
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

      // A boss holds position while its telegraphed special resolves, so the
      // marked ground zones stay exactly where the player was warned.
      const bossLocked =
        enemy.archetype === 'boss' && this.stepBossAbilities(enemy, dtMs, player);
      const slowMult = this.gameState.getMagnetSlowMultiplier(
        player.x,
        player.y,
        enemy.x,
        enemy.y,
      );

      if (!bossLocked) {
        if (enemy.archetype === 'shooter') {
          this.stepShooterAi(enemy, dtSeconds, dtMs, player, dx, dy, distSq, slowMult);
        } else if (enemy.archetype === 'charger') {
          this.stepChargerAi(enemy, dtSeconds, dtMs, player, dx, dy, distSq, slowMult);
        } else {
          this.stepChaserSteering(enemy, dtSeconds, dtMs, player, dx, dy, distSq, slowMult);
        }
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
    dtMs: number,
    player: Player,
    dx: number,
    dy: number,
    distSq: number,
    speedMult = 1,
  ): void {
    let steerX = dx;
    let steerY = dy;

    if (enemy.chaseMode === 'zigzag') {
      // Rotate the steering vector with a slow sine: lateral slalom with no
      // allocation, no sqrt and no per-frame object churn.
      enemy.zigzagPhaseMs += dtMs;
      const wobble = Math.sin(enemy.zigzagPhaseMs * 0.0042) * 0.85;
      steerX = dx - dy * wobble;
      steerY = dy + dx * wobble;
    } else if (enemy.chaseMode === 'explorer') {
      enemy.explorerTimerMs -= dtMs;
      if (enemy.explorerTimerMs <= 0) {
        if (enemy.explorerPhase === 'retreat') {
          enemy.explorerPhase = 'chase';
          enemy.explorerTimerMs = 2200;
        } else {
          enemy.explorerPhase = 'retreat';
          enemy.explorerTimerMs = 1400;
        }
      }
      if (enemy.explorerPhase === 'retreat') {
        steerX = -dx;
        steerY = -dy;
        speedMult *= 0.8;
      } else {
        speedMult *= 1.35;
      }
    } else if (enemy.chaseMode === 'intercept' && distSq > 140 * 140) {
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
      enemy.x += steerX * invDist * enemy.speed * speedMult * dtSeconds;
      enemy.y += steerY * invDist * enemy.speed * speedMult * dtSeconds;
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
    speedMult = 1,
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
        enemy.x += dx * invDist * enemy.speed * speedMult * dtSeconds;
        enemy.y += dy * invDist * enemy.speed * speedMult * dtSeconds;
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
    speedMult = 1,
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
      enemy.x += dx * invDist * enemy.speed * speedMult * dtSeconds;
      enemy.y += dy * invDist * enemy.speed * speedMult * dtSeconds;
    }
  }

  /**
   * Runs one boss attack cycle: cooldown → 0.85 s ground telegraph → strike.
   * Returns true while the boss must stay planted (telegraph and laser sweep).
   */
  private stepBossAbilities(enemy: Enemy, dtMs: number, player: Player): boolean {
    const abilities = enemy.configRef?.bossAbilities;
    if (!abilities || abilities.length === 0) {
      return false;
    }

    let state = this.bossStates.get(enemy.id);
    if (!state) {
      state = {
        phase: 'cooldown',
        timerMs: 1000 + Math.random() * 500,
        sweepElapsedMs: 0,
        ability: null,
        zones: [],
        angle: 0,
        damage: 0,
        beamFxMs: 0,
      };
      this.bossStates.set(enemy.id, state);
    }

    state.timerMs -= dtMs;

    if (state.phase === 'sweep') {
      this.stepLaserSweep(enemy, state, dtMs, player);
      return true;
    }

    if (state.phase === 'telegraph') {
      if (state.timerMs <= 0) {
        this.fireBossAbility(enemy, state, player);
      }
      return true;
    }

    if (state.timerMs <= 0) {
      this.startBossTelegraph(enemy, state, player, abilities);
    }
    return false;
  }

  /** Picks the next attack, marks the ground and warns with the boss horn. */
  private startBossTelegraph(
    enemy: Enemy,
    state: BossAbilityState,
    player: Player,
    abilities: BossAbilityId[],
  ): void {
    const ability = abilities[enemy.bossAttackIndex % abilities.length];
    enemy.bossAttackIndex += 1;
    state.ability = ability;
    state.phase = 'telegraph';
    state.timerMs = BOSS_TELEGRAPH_MS;
    state.sweepElapsedMs = 0;
    state.beamFxMs = 0;
    state.zones.length = 0;
    state.damage = Math.max(8, Math.round(enemy.contactDamage * 1.25));
    const warningColor = 0xff4d2e;

    if (ability === 'seismic_slam') {
      state.zones.push({ x: enemy.x, y: enemy.y, radius: BOSS_SLAM_RADIUS });
    } else if (ability === 'magma_rain') {
      this.addZonesAroundPlayer(state.zones, player, 3, 74, 168);
    } else if (ability === 'spore_nova') {
      state.zones.push({ x: enemy.x, y: enemy.y, radius: BOSS_NOVA_TELEGRAPH_RADIUS });
    } else if (ability === 'cursed_pools') {
      this.addZonesAroundPlayer(state.zones, player, 2, 70, 132);
    } else if (ability === 'laser_sweep') {
      state.angle = Math.atan2(player.y - enemy.y, player.x - enemy.x);
      this.fxSystem?.bossBeam(
        enemy.x,
        enemy.y,
        state.angle,
        BOSS_BEAM_LENGTH,
        0xffa14d,
        BOSS_TELEGRAPH_MS,
        7,
      );
    } else {
      // Missile barrage: four cross points around the hero's current position.
      state.zones.push(
        { x: player.x, y: player.y - BOSS_MISSILE_OFFSET, radius: BOSS_MISSILE_RADIUS },
        { x: player.x, y: player.y + BOSS_MISSILE_OFFSET, radius: BOSS_MISSILE_RADIUS },
        { x: player.x - BOSS_MISSILE_OFFSET, y: player.y, radius: BOSS_MISSILE_RADIUS },
        { x: player.x + BOSS_MISSILE_OFFSET, y: player.y, radius: BOSS_MISSILE_RADIUS },
      );
    }

    for (let i = 0; i < state.zones.length; i += 1) {
      const zone = state.zones[i];
      this.fxSystem?.bossZone(
        zone.x,
        zone.y,
        zone.radius,
        warningColor,
        BOSS_TELEGRAPH_MS,
        0.13,
      );
    }
    this.audioSystem?.playBossSpawn();
  }

  /** Resolves the telegraphed attack according to the boss's own pattern. */
  private fireBossAbility(
    enemy: Enemy,
    state: BossAbilityState,
    player: Player,
  ): void {
    const ability = state.ability;
    const damage = state.damage;

    if (ability === 'seismic_slam') {
      this.fxSystem?.bossImpact(enemy.x, enemy.y, BOSS_SLAM_RADIUS, 0xff7a18);
      for (let i = 0; i < state.zones.length; i += 1) {
        const zone = state.zones[i];
        this.damagePlayerInZone(player, zone.x, zone.y, zone.radius, damage, 0xff7a18);
      }
    } else if (ability === 'magma_rain') {
      for (let i = 0; i < state.zones.length; i += 1) {
        const zone = state.zones[i];
        this.fxSystem?.bossImpact(zone.x, zone.y, zone.radius, 0xff7a18);
        this.damagePlayerInZone(player, zone.x, zone.y, zone.radius, damage, 0xff7a18);
      }
    } else if (ability === 'spore_nova') {
      // 12 slots with two deliberate gaps: a slow ring you can walk through.
      const slots = 12;
      for (let i = 0; i < slots; i += 1) {
        if (i === 3 || i === 9) {
          continue;
        }
        const angle = (TAU * i) / slots;
        this.fireEnemyProjectileAt(
          enemy,
          Math.cos(angle),
          Math.sin(angle),
          Math.max(6, Math.round(enemy.contactDamage * 0.7)),
          140,
          9,
          18,
          '#a3e635',
        );
      }
      this.fxSystem?.ring(enemy.x, enemy.y, 210, 0xa3e635, 460, 3);
    } else if (ability === 'cursed_pools') {
      for (let i = 0; i < state.zones.length; i += 1) {
        const zone = state.zones[i];
        this.addBossHazard(zone.x, zone.y, zone.radius, damage * 0.5);
        this.fxSystem?.bossZone(
          zone.x,
          zone.y,
          zone.radius,
          0x84cc16,
          BOSS_HAZARD_LIFETIME_MS,
          0.22,
        );
      }
      this.summonMinions(enemy, 'medieval_imp', 3);
    } else if (ability === 'laser_sweep') {
      state.phase = 'sweep';
      state.timerMs = BOSS_SWEEP_DURATION_MS;
      state.sweepElapsedMs = 0;
      state.beamFxMs = 0;
      return;
    } else if (ability === 'missile_barrage') {
      for (let i = 0; i < state.zones.length; i += 1) {
        const zone = state.zones[i];
        this.fxSystem?.bossImpact(zone.x, zone.y, zone.radius, 0xff7a18);
        this.damagePlayerInZone(player, zone.x, zone.y, zone.radius, damage, 0xff7a18);
      }
    }

    state.phase = 'cooldown';
    state.timerMs = enemy.configRef?.bossAbilityIntervalMs ?? BOSS_ABILITY_INTERVAL_MS;
    state.ability = null;
    state.zones.length = 0;
  }

  /** Sweeps the Omega laser 120° over 1.4 s, damaging on the current heading. */
  private stepLaserSweep(
    enemy: Enemy,
    state: BossAbilityState,
    dtMs: number,
    player: Player,
  ): void {
    state.sweepElapsedMs += dtMs;
    const progress = Math.min(1, state.sweepElapsedMs / BOSS_SWEEP_DURATION_MS);
    const angle = state.angle + BOSS_SWEEP_ARC * progress;

    state.beamFxMs -= dtMs;
    if (state.beamFxMs <= 0) {
      state.beamFxMs = 80;
      this.fxSystem?.bossBeam(enemy.x, enemy.y, angle, BOSS_BEAM_LENGTH, 0xff3b30, 140, 10);
    }

    const dx = player.x - enemy.x;
    const dy = player.y - enemy.y;
    if (
      !player.isDying &&
      dx * dx + dy * dy <= BOSS_BEAM_LENGTH * BOSS_BEAM_LENGTH &&
      Math.abs(shortestAngleDelta(angle, Math.atan2(dy, dx))) <= BOSS_BEAM_HALF_WIDTH &&
      player.tryTriggerContactHit()
    ) {
      this.fxSystem?.hitSpark(player.x, player.y, 0xff3b30, 0, 0);
      this.applyPlayerDamage(player, state.damage);
    }

    if (state.timerMs <= 0) {
      state.phase = 'cooldown';
      state.timerMs = enemy.configRef?.bossAbilityIntervalMs ?? BOSS_ABILITY_INTERVAL_MS;
      state.ability = null;
    }
  }

  private addZonesAroundPlayer(
    out: BossZone[],
    player: Player,
    count: number,
    minDistance: number,
    maxDistance: number,
  ): void {
    const baseAngle = Math.random() * TAU;
    for (let i = 0; i < count; i += 1) {
      const angle = baseAngle + (TAU * i) / count + (Math.random() - 0.5) * 0.35;
      const distance = minDistance + Math.random() * (maxDistance - minDistance);
      out.push({
        x: player.x + Math.cos(angle) * distance,
        y: player.y + Math.sin(angle) * distance,
        radius: 70,
      });
    }
  }

  private damagePlayerInZone(
    player: Player,
    x: number,
    y: number,
    radius: number,
    damage: number,
    color: number,
  ): void {
    if (player.isDying) {
      return;
    }
    if (!circlesOverlap(x, y, radius, player.x, player.y, player.radius)) {
      return;
    }
    if (!player.tryTriggerContactHit()) {
      return;
    }
    this.fxSystem?.hitSpark(player.x, player.y, color, 0, 0);
    this.applyPlayerDamage(player, Math.max(1, Math.round(damage)));
  }

  private addBossHazard(x: number, y: number, radius: number, damage: number): void {
    if (this.bossHazards.length >= MAX_BOSS_HAZARDS) {
      this.bossHazards.shift();
    }
    this.bossHazards.push({
      x,
      y,
      radius,
      untilMs: this.elapsedMs + BOSS_HAZARD_LIFETIME_MS,
      nextTickMs: this.elapsedMs + 400,
      damage: Math.max(4, Math.round(damage)),
    });
  }

  /** Temporary toxic pools tick damage while the hero stands inside them. */
  private updateBossHazards(player: Player): void {
    for (let i = this.bossHazards.length - 1; i >= 0; i -= 1) {
      const hazard = this.bossHazards[i];
      if (this.elapsedMs >= hazard.untilMs) {
        this.bossHazards.splice(i, 1);
        continue;
      }
      if (this.elapsedMs < hazard.nextTickMs) {
        continue;
      }
      hazard.nextTickMs = this.elapsedMs + BOSS_HAZARD_TICK_MS;
      this.damagePlayerInZone(
        player,
        hazard.x,
        hazard.y,
        hazard.radius,
        hazard.damage,
        0x84cc16,
      );
    }
  }

  private summonMinions(enemy: Enemy, typeId: string, count: number): void {
    const config = this.enemiesRegistry?.[typeId];
    if (!config) {
      return;
    }
    for (let i = 0; i < count; i += 1) {
      const minion = this.enemyPool.acquire();
      if (!minion) {
        return;
      }
      const angle = (TAU * i) / Math.max(1, count) + Math.random() * 0.4;
      const distance = enemy.radius + 44 + Math.random() * 38;
      const x = enemy.x + Math.cos(angle) * distance;
      const y = enemy.y + Math.sin(angle) * distance;
      minion.spawn(x, y, config, 1, 1, false);
      this.fxSystem?.eventPortal(x, y, 0x84cc16);
    }
  }

  private fireEnemyProjectileAt(
    shooter: Enemy,
    dirX: number,
    dirY: number,
    damage: number,
    speed: number,
    radius: number,
    size: number,
    color: string,
  ): void {
    const projectile = this.enemyProjectilePool.acquire();
    if (!projectile) {
      return;
    }
    const weaponStub: WeaponConfig = {
      id: 'boss_ability_shot',
      name: shooter.name,
      textureKey: 'white-circle',
      size,
      radius,
      color,
      damage,
      cooldownMs: 0,
      projectileSpeed: speed,
      range: 0,
      lifetimeMs: 4200,
      pierce: 1,
    };
    projectile.spawn(shooter.x, shooter.y, dirX, dirY, weaponStub, 0);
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

    projectile.spawn(
      shooter.x,
      shooter.y,
      dir.x,
      dir.y,
      weaponStub,
      0,
      cfg?.projectileStyle,
    );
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
      // Global cadence plus the cadence earned by this weapon's own level cards.
      const weaponFireRate =
        fireRateMultiplier * this.gameState.getWeaponFireRateMultiplier(weaponId);
      const cooldownPeriod = periodMs / Math.max(0.1, weaponFireRate);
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

      if (kind === 'nova') {
        if (!this.spatialGrid.findNearest(player.x, player.y, weaponConfig.range)) {
          this.weaponCooldowns.set(weaponId, 0);
          continue;
        }
        this.fireNova(weaponConfig, player);
        this.audioSystem?.playSpearNova();
        player.playShootPulse();
        this.weaponCooldowns.set(weaponId, cooldownPeriod);
        continue;
      }

      if (kind === 'rain') {
        if (!this.fireArrowRain(weaponConfig, player)) {
          this.weaponCooldowns.set(weaponId, 0);
          continue;
        }
        this.audioSystem?.playArrowRain();
        this.weaponCooldowns.set(weaponId, cooldownPeriod);
        continue;
      }

      if (kind === 'missiles') {
        if (!this.spatialGrid.findNearest(player.x, player.y, weaponConfig.range)) {
          this.weaponCooldowns.set(weaponId, 0);
          continue;
        }
        this.queueMissileSalvo(weaponConfig);
        this.audioSystem?.playMissileVolley();
        player.playShootPulse();
        this.weaponCooldowns.set(weaponId, cooldownPeriod);
        continue;
      }

      const target: SpatialEntity | null =
        this.spatialGrid.findNearest(
          player.x,
          player.y,
          weaponConfig.range * this.gameState.projectileRangeMultiplier,
        ) ??
        this.propSpatialGrid?.findNearest(
          player.x,
          player.y,
          weaponConfig.range * this.gameState.projectileRangeMultiplier,
        ) ??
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
    const damage =
      weaponConfig.damage *
      this.gameState.getDamageMultiplier() *
      this.gameState.getWeaponDamageMultiplier(weaponConfig.id);
    const bonusPierce = this.gameState.bonusPierce;
    const echoBurst =
      this.gameState.hasArcana('temporal_echo') && Math.random() < 0.2 ? 2 : 1;
    const bounces = this.gameState.hasArcana('seismic_bounce') ? 1 : 0;

    this.fxSystem?.muzzleFlash(
      player.x,
      player.y,
      baseAngle,
      parseHexColor(weaponConfig.color),
    );

    for (let burst = 0; burst < echoBurst; burst += 1) {
      const burstOffset = burst * 0.06;
      for (let k = 0; k < count; k += 1) {
        const projectile = this.projectilePool.acquire();
        if (!projectile) {
          break;
        }

        const offsetIndex = k - (count - 1) / 2;
        const angle = baseAngle + burstOffset + offsetIndex * SPREAD_STEP_RAD;
        const dirX = count === 1 ? baseDir.x : Math.cos(angle);
        const dirY = count === 1 ? baseDir.y : Math.sin(angle);

        projectile.spawn(player.x, player.y, dirX, dirY, weaponConfig, bonusPierce);
        projectile.damage = damage;
        projectile.bouncesLeft = bounces;
      }
    }
  }

  /** Flint Spear: a full 360° ring of fast stone spears with dust trails. */
  private fireNova(weaponConfig: WeaponConfig, player: Player): void {
    const count = computeNovaSpearCount(
      weaponConfig.novaCount ?? 8,
      this.gameState.extraProjectiles,
    );
    const damage =
      weaponConfig.damage *
      this.gameState.getDamageMultiplier() *
      this.gameState.getWeaponDamageMultiplier(weaponConfig.id);
    const bonusPierce = this.gameState.bonusPierce;
    const bounces = this.gameState.hasArcana('seismic_bounce') ? 1 : 0;
    const color = parseHexColor(weaponConfig.color);
    const baseAngle = Math.random() * TAU;

    for (let i = 0; i < count; i += 1) {
      const projectile = this.projectilePool.acquire();
      if (!projectile) {
        break;
      }
      const angle = baseAngle + (TAU * i) / count;
      projectile.spawn(
        player.x,
        player.y,
        Math.cos(angle),
        Math.sin(angle),
        weaponConfig,
        bonusPierce,
      );
      projectile.damage = damage;
      projectile.bouncesLeft = bounces;
    }

    this.fxSystem?.ring(player.x, player.y, 58, color, 220, 2);
    this.fxSystem?.muzzleFlash(player.x, player.y, baseAngle, color);
  }

  /** Arrow Rain: marks the densest cluster and schedules the volley. */
  private fireArrowRain(weaponConfig: WeaponConfig, player: Player): boolean {
    this.spatialGrid.queryCircle(
      player.x,
      player.y,
      Math.min(weaponConfig.range, 520),
      this.nearbyBuffer,
    );
    this.rainCandidates.length = 0;
    const maxCandidates = Math.min(this.nearbyBuffer.length, 40);
    for (let i = 0; i < maxCandidates; i += 1) {
      const enemy = this.nearbyBuffer[i];
      if (enemy.active) {
        this.rainCandidates.push({ x: enemy.x, y: enemy.y });
      }
    }

    const cluster = findDensestCluster(this.rainCandidates, weaponConfig.rainRadius ?? 96);
    if (!cluster) {
      return false;
    }

    const telegraphMs = weaponConfig.rainTelegraphMs ?? 350;
    this.pendingRains.push({
      remainingMs: telegraphMs,
      x: cluster.x,
      y: cluster.y,
      weapon: weaponConfig,
      damage:
        weaponConfig.damage *
        this.gameState.getDamageMultiplier() *
        this.gameState.getWeaponDamageMultiplier(weaponConfig.id),
    });
    this.fxSystem?.ring(
      cluster.x,
      cluster.y,
      weaponConfig.rainRadius ?? 96,
      parseHexColor(weaponConfig.color),
      telegraphMs,
      2.4,
    );
    return true;
  }

  /** Queues the staggered micro-missile salvo; each shot homes on launch. */
  private queueMissileSalvo(weaponConfig: WeaponConfig): void {
    const count = Math.max(1, weaponConfig.missileCount ?? 6);
    const intervalMs = Math.max(30, weaponConfig.missileIntervalMs ?? 70);
    const damage =
      weaponConfig.damage *
      this.gameState.getDamageMultiplier() *
      this.gameState.getWeaponDamageMultiplier(weaponConfig.id);
    for (let i = 0; i < count; i += 1) {
      this.pendingMissiles.push({
        remainingMs: i * intervalMs,
        weapon: weaponConfig,
        damage,
        index: i,
      });
    }
  }

  /** Advances the telegraph and staggered launch timers of both spectacles. */
  private updateSpectacleWeapons(dtMs: number, player: Player): void {
    for (let i = this.pendingRains.length - 1; i >= 0; i -= 1) {
      const pending = this.pendingRains[i];
      pending.remainingMs -= dtMs;
      if (pending.remainingMs > 0) {
        continue;
      }
      this.spawnArrowVolley(pending);
      this.pendingRains.splice(i, 1);
    }

    for (let i = this.pendingMissiles.length - 1; i >= 0; i -= 1) {
      const pending = this.pendingMissiles[i];
      pending.remainingMs -= dtMs;
      if (pending.remainingMs > 0) {
        continue;
      }
      this.launchMissile(pending, player);
      this.pendingMissiles.splice(i, 1);
    }
  }

  /** Drops the 14 flaming arrows from above the marked ground zone. */
  private spawnArrowVolley(pending: PendingRain): void {
    const weapon = pending.weapon;
    const arrows = Math.max(1, weapon.rainArrows ?? 14);
    const spread = Math.max(24, weapon.rainSpread ?? 88);
    const fallHeight = Math.max(180, weapon.projectileSpeed * (weapon.lifetimeMs / 1000));
    const color = parseHexColor(weapon.color);
    const bonusPierce = this.gameState.bonusPierce;

    for (let i = 0; i < arrows; i += 1) {
      const projectile = this.projectilePool.acquire();
      if (!projectile) {
        break;
      }
      const angle = (TAU * i) / arrows + Math.random() * 0.4;
      const distance = Math.sqrt(Math.random()) * spread;
      projectile.spawn(
        pending.x + Math.cos(angle) * distance,
        pending.y + Math.sin(angle) * distance - fallHeight,
        0,
        1,
        weapon,
        bonusPierce,
      );
      projectile.damage = pending.damage;
      projectile.explodeOnExpire = true;
      projectile.trailColor = color;
    }

    this.fxSystem?.ring(pending.x, pending.y, spread, color, 320, 3);
    this.fxSystem?.hitSpark(pending.x, pending.y, color, 0, 0);
  }

  /** Launches one homing micro-missile with an alternating cyan/magenta trail. */
  private launchMissile(pending: PendingMissile, player: Player): void {
    const weapon = pending.weapon;
    const projectile = this.projectilePool.acquire();
    if (!projectile) {
      return;
    }

    const target = this.spatialGrid.findNearest(player.x, player.y, weapon.range);
    const baseAngle = target
      ? Math.atan2(target.y - player.y, target.x - player.x)
      : Math.random() * TAU;
    const angle = baseAngle + (Math.random() - 0.5) * 1.1;

    projectile.spawn(
      player.x,
      player.y,
      Math.cos(angle),
      Math.sin(angle),
      weapon,
      this.gameState.bonusPierce,
    );
    projectile.damage = pending.damage;
    projectile.homingTurnRate = weapon.homingTurnRate ?? 5.5;
    projectile.explodeOnExpire = true;
    projectile.trailColor = pending.index % 2 === 0 ? 0x22d3ee : 0xe879f9;
    this.fxSystem?.muzzleFlash(player.x, player.y, angle, parseHexColor(weapon.color));
  }

  /** Soft homing: turns a missile towards the nearest enemy at a capped rate. */
  private steerHomingProjectile(projectile: Projectile, dtSeconds: number): void {
    const target = this.spatialGrid.findNearest(projectile.x, projectile.y, 420);
    if (!target) {
      return;
    }
    const current = Math.atan2(projectile.dirY, projectile.dirX);
    const desired = Math.atan2(target.y - projectile.y, target.x - projectile.x);
    const delta = shortestAngleDelta(current, desired);
    const maxTurn = projectile.homingTurnRate * dtSeconds;
    const next = current + Math.max(-maxTurn, Math.min(maxTurn, delta));
    projectile.setDirection(Math.cos(next), Math.sin(next));
  }

  /** Area damage where an arrow or missile lands, excluding the direct hit. */
  private explodeProjectile(projectile: Projectile, primary: SpatialEntity | null): void {
    const radius = projectile.splashRadius;
    if (radius <= 0) {
      return;
    }
    const color = parseHexColor(projectile.color);
    this.spatialGrid.queryCircle(projectile.x, projectile.y, radius, this.splashBuffer);
    for (let i = 0; i < this.splashBuffer.length; i += 1) {
      const enemy = this.splashBuffer[i];
      if (!enemy.active || enemy === primary) {
        continue;
      }
      const dir = normalizeVector(enemy.x - projectile.x, enemy.y - projectile.y);
      this.applyEnemyDamage(enemy, projectile.damage * 0.7, projectile.color, dir.x, dir.y, 90);
    }
    this.spawnAreaImpactFx(projectile.x, projectile.y, radius, color);
  }

  /**
   * Full blast FX for the first impact of a frame, sparks for the rest, so a
   * 14-arrow volley never floods the 200-particle FX pool.
   */
  private spawnAreaImpactFx(x: number, y: number, radius: number, color: number): void {
    if (this.explosionFxCooldownMs > 0) {
      this.fxSystem?.hitSpark(x, y, color, 0, 0);
      return;
    }
    this.explosionFxCooldownMs = 45;
    this.fxSystem?.explosion(x, y, radius, color);
    this.audioSystem?.playSpectacleImpact();
  }

  /** Sobrecarga Vital: a full heal releases a purple damage nova. */
  private resolveArcanaVitalNova(player: Player): void {
    if (!this.gameState.consumeVitalNova()) {
      return;
    }

    const radius = 300;
    const damage = 180 * this.gameState.getDamageMultiplier();
    this.spatialGrid.queryCircle(player.x, player.y, radius, this.nearbyBuffer);
    for (let i = 0; i < this.nearbyBuffer.length; i += 1) {
      const enemy = this.nearbyBuffer[i];
      if (!enemy.active) {
        continue;
      }
      const dir = normalizeVector(enemy.x - player.x, enemy.y - player.y);
      this.applyEnemyDamage(enemy, damage, '#c084fc', dir.x, dir.y, 420);
    }

    this.fxSystem?.ring(player.x, player.y, radius, 0xc084fc, 420, 5);
    this.audioSystem?.playEventAlert();
  }

  /** Damaging ring around the player, one pulse per configured tick. */
  private fireAura(weaponConfig: WeaponConfig, player: Player): void {
    const radius = weaponConfig.auraRadius ?? 110;
    const damage =
      weaponConfig.damage *
      this.gameState.getDamageMultiplier() *
      this.gameState.getWeaponDamageMultiplier(weaponConfig.id);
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
    const damage =
      weaponConfig.damage *
      this.gameState.getDamageMultiplier() *
      this.gameState.getWeaponDamageMultiplier(weaponConfig.id);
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

  /**
   * Positions orbital shards and applies their contact damage with per-enemy
   * cooldown. Spin follows the cadence multiplier (with a 1.65× Frenzy kick),
   * upgrades grow the ring from 2 to 5 stones, and from four stones on an inner
   * counter-rotating ring covers melee distance.
   */
  private updateOrbitWeapons(dtMs: number, player: Player): void {
    const unlocked = this.gameState.unlockedWeapons;
    const damageScale = this.gameState.getDamageMultiplier();
    const fireRateMultiplier = Math.max(0.1, this.gameState.getEffectiveFireRateMultiplier());
    const frenzyActive = this.gameState.frenzyRemainingMs > 0;

    for (const [weaponId, sprites] of this.orbitSprites) {
      const config = this.weaponsRegistry[weaponId];
      if (!config || !unlocked.includes(weaponId)) {
        for (let i = 0; i < sprites.length; i += 1) {
          sprites[i].setVisible(false).setActive(false);
        }
      }
    }

    // Trail embers are throttled so five shards never flood the FX pool.
    this.orbitTrailAccumulatorMs += dtMs;
    const emitTrail = this.orbitTrailAccumulatorMs >= 45;
    if (emitTrail) {
      this.orbitTrailAccumulatorMs = 0;
    }

    for (let w = 0; w < unlocked.length; w += 1) {
      const weaponId = unlocked[w];
      const config = this.weaponsRegistry[weaponId];
      if (!config || (config.kind ?? 'projectile') !== 'orbit') {
        continue;
      }

      const weaponDamageScale =
        damageScale * this.gameState.getWeaponDamageMultiplier(weaponId);
      const weaponFireRate =
        fireRateMultiplier * this.gameState.getWeaponFireRateMultiplier(weaponId);
      const baseCount = Math.max(1, config.orbitCount ?? 2);
      const count = computeOrbitStoneCount(
        baseCount,
        this.gameState.extraProjectiles,
        this.gameState.extraOrbitStones,
      );
      const sprites = this.ensureOrbitSprites(weaponId, config, count);
      const radius = config.orbitRadius ?? 88;
      const spinAngle = computeOrbitAngle(
        this.elapsedMs,
        config.orbitSpeed ?? 2.5,
        weaponFireRate,
        frenzyActive,
      );
      const layout = computeOrbitLayout(count, radius);
      const hitCooldownMs = Math.max(120, config.orbitHitCooldownMs ?? 420);
      const color = parseHexColor(config.color);
      const trailColor = frenzyActive ? 0xffd166 : color;

      for (let i = 0; i < count; i += 1) {
        const slot = layout[i];
        const sprite = sprites[i];
        if (!slot || !sprite) {
          continue;
        }
        const angle = computeOrbitSlotAngle(spinAngle, slot);
        const orbX = player.x + Math.cos(angle) * slot.radius;
        const orbY = player.y + Math.sin(angle) * slot.radius;
        sprite
          .setPosition(orbX, orbY)
          .setRotation(angle * 2)
          .setTintFill(frenzyActive ? 0xffe9a8 : color)
          .setVisible(true)
          .setActive(true);

        this.spatialGrid.queryCircle(orbX, orbY, ORBIT_HIT_RADIUS + 10, this.nearbyBuffer);
        for (let e = 0; e < this.nearbyBuffer.length; e += 1) {
          const enemy = this.nearbyBuffer[e];
          if (!enemy.active) {
            continue;
          }
          const key = orbitHitKey(weaponId, 'enemy', enemy.id);
          if (!shouldApplyOrbitHit(this.orbitHitUntil, key, this.elapsedMs)) {
            continue;
          }
          recordOrbitHit(this.orbitHitUntil, key, this.elapsedMs, hitCooldownMs);
          this.applyEnemyDamage(
            enemy,
            config.damage * weaponDamageScale,
            config.color,
            0,
            0,
            90,
          );
        }

        // Orbital shards smash urns, barrels and capsules just like bullets.
        if (this.propSpatialGrid) {
          this.propSpatialGrid.queryCircle(
            orbX,
            orbY,
            ORBIT_HIT_RADIUS + 10,
            this.nearbyPropBuffer,
          );
          collectOrbitPropHits(
            orbX,
            orbY,
            ORBIT_HIT_RADIUS + 10,
            this.nearbyPropBuffer,
            this.orbitHitUntil,
            weaponId,
            this.elapsedMs,
            hitCooldownMs,
            this.orbitalPropHits,
          );
          for (let p = 0; p < this.orbitalPropHits.length; p += 1) {
            const prop = this.orbitalPropHits[p];
            const damage = Math.max(1, Math.round(config.damage * weaponDamageScale));
            prop.takeDamage(damage);
            this.floatingTextSystem?.spawnDamage(
              prop.x,
              prop.y - prop.radius * 0.5,
              damage,
              '#d6c7b2',
            );
            this.fxSystem?.hitSpark(prop.x, prop.y, 0xd6c7b2, 0, 0);
            this.audioSystem?.playHit();
          }
        }

        if (emitTrail) {
          this.fxSystem?.trail(orbX, orbY, trailColor, frenzyActive ? 7 : 5);
        }
      }
    }

    pruneOrbitHits(this.orbitHitUntil, this.elapsedMs);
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
    skipUltiCharge = false,
  ): void {
    if (!enemy.active || rawDamage <= 0) {
      return;
    }
    // Any later, non-Ulti hit clears the flag so normal kills still charge.
    if (skipUltiCharge) {
      this.ultimateKillGuard.add(enemy.id);
    } else {
      this.ultimateKillGuard.delete(enemy.id);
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
      this.fxSystem?.deathBurst(enemy.x, enemy.y, color, enemy.isBoss || enemy.isMiniBoss);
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
    this.explosionFxCooldownMs = Math.max(0, this.explosionFxCooldownMs - dtMs);
    // Hard cap on trail particles per emission tick: the spectacle weapons can
    // put 30+ projectiles in the air and must never starve the FX pool.
    const trailBudget = 8;
    let trailsThisTick = 0;

    for (let i = activeProjectiles.length - 1; i >= 0; i -= 1) {
      const projectile = activeProjectiles[i];
      if (!projectile.update(dtSeconds, dtMs)) {
        // Arrows and missiles detonate where they land, even on a miss.
        if (projectile.explodeOnExpire && projectile.splashRadius > 0) {
          this.explodeProjectile(projectile, null);
        }
        this.projectilePool.releaseAt(i);
        continue;
      }

      if (emitTrail && activeProjectiles.length <= 96 && trailsThisTick < trailBudget) {
        trailsThisTick += 1;
        this.fxSystem?.trail(
          projectile.x,
          projectile.y,
          projectile.trailColor >= 0
            ? projectile.trailColor
            : parseHexColor(projectile.color),
          projectile.trailSize,
        );
      }

      if (projectile.homingTurnRate > 0) {
        this.steerHomingProjectile(projectile, dtSeconds);
      }

      // Rebote Sísmico bounces once off the camera border before expiring.
      if (projectile.bouncesLeft > 0) {
        const view = this.scene.cameras.main.worldView;
        if (projectile.x <= view.left + projectile.radius) {
          projectile.x = view.left + projectile.radius;
          projectile.bouncesLeft -= 1;
          projectile.bounce('x', 2);
        } else if (projectile.x >= view.right - projectile.radius) {
          projectile.x = view.right - projectile.radius;
          projectile.bouncesLeft -= 1;
          projectile.bounce('x', 2);
        } else if (projectile.y <= view.top + projectile.radius) {
          projectile.y = view.top + projectile.radius;
          projectile.bouncesLeft -= 1;
          projectile.bounce('y', 2);
        } else if (projectile.y >= view.bottom - projectile.radius) {
          projectile.y = view.bottom - projectile.radius;
          projectile.bouncesLeft -= 1;
          projectile.bounce('y', 2);
        }
      }

      if (this.obstacles?.isBlocked(projectile.x, projectile.y, projectile.radius)) {
        if (projectile.bouncesLeft > 0) {
          projectile.bouncesLeft -= 1;
          projectile.bounce('both', projectile.radius * 3);
        } else {
          if (projectile.explodeOnExpire && projectile.splashRadius > 0) {
            this.explodeProjectile(projectile, null);
          }
          this.projectilePool.releaseAt(i);
          continue;
        }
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

        // Arrows and missiles burst on contact instead of piercing.
        if (projectile.splashRadius > 0) {
          this.explodeProjectile(projectile, enemy);
          this.projectilePool.releaseAt(i);
          released = true;
          break;
        }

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

      // Era shots drag a short additive trail so their direction reads instantly.
      const shaped = enemyProj.style;
      if (emitTrail && shaped && enemyProjectiles.length <= 32) {
        this.fxSystem?.trail(
          enemyProj.x,
          enemyProj.y,
          parseHexColor(enemyProj.color),
          ENEMY_PROJECTILE_VISUALS[shaped].trailSize,
        );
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
        this.bossStates.delete(enemy.id);
        const skipUltiCharge = this.ultimateKillGuard.delete(enemy.id);
        this.gameState.addKill();
        const charge = computeUltimateKillCharge(
          ULTIMATE_CHARGE_PER_KILL,
          ULTIMATE_CHARGE_PER_BOSS,
          enemy.isBoss,
          skipUltiCharge,
        );
        if (charge > 0) {
          this.gameState.addUltimateCharge(charge);
        }
        this.onEnemyKilled(enemy);
        this.enemyPool.releaseAt(i);
      }
    }
    // The attribution only matters for the deaths resolved right after a cast,
    // so survivors never keep stale entries in the set.
    this.ultimateKillGuard.clear();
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
