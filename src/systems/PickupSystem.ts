import Phaser from 'phaser';
import type { GameState } from '../core/GameState';
import {
  approxOctagonalDistance,
  circlesOverlap,
  computeDespawnRadiusSq,
  distanceSquared,
} from '../core/math';
import type { ObjectPool } from '../core/ObjectPool';
import type {
  BreakablePropConfig,
  ChestKind,
  GameConfig,
  PickupsDataConfig,
  SpatialEntity,
  WorldPickupConfig,
  WorldPickupEffect,
} from '../core/types';
import type { BreakableProp } from '../entities/BreakableProp';
import type { Chest } from '../entities/Chest';
import type { Coin } from '../entities/Coin';
import type { Player } from '../entities/Player';
import type { WorldPickup } from '../entities/WorldPickup';
import type { XPGem } from '../entities/XPGem';

interface MagneticPickup extends SpatialEntity {
  magnetized: boolean;
  syncSprite(): void;
}

interface MergeablePickup extends SpatialEntity {
  merge(value: number): void;
}

/**
 * Maximum distance at which a new drop may be folded into an existing gem or
 * coin. Without this cap, overflow loot merged into whatever was nearest on the
 * whole map, so kills could teleport XP/gold to an unrelated area.
 */
const MERGE_RADIUS_SQ = 140 * 140;

export interface WorldPickupCollectedPayload {
  pickupId: string;
  effect: WorldPickupEffect;
  color: string;
  config: WorldPickupConfig;
  x: number;
  y: number;
  coinsGranted: number;
  healedHp: number;
  overflowXp: number;
}

export interface PickupSystemDeps {
  xpGemPool: ObjectPool<XPGem>;
  coinPool: ObjectPool<Coin>;
  chestPool: ObjectPool<Chest>;
  worldPickupPool: ObjectPool<WorldPickup>;
  breakablePropPool: ObjectPool<BreakableProp>;
  gemConfig: GameConfig['xpGems'];
  coinConfig: GameConfig['coins'];
  pickupsData: PickupsDataConfig;
  despawnDistanceMultiplier: number;
  initialEraId: string;
  gameState: GameState;
  /** Optional scenery test so props never spawn embedded inside rock or walls. */
  isSpawnBlocked?: (x: number, y: number, radius: number) => boolean;
  onGemCollected?: () => void;
  onCoinCollected?: (grantedCoins: number) => void;
  onChestOpened?: (kind: ChestKind) => void;
  onWorldPickupCollected?: (payload: WorldPickupCollectedPayload) => void;
}

/**
 * Manages XP gems, gold coins, boss chests, destructible era props (BreakableProp),
 * and temporary/instant world pickups (Heal, Total Magnet, Frenzy, Gold Chest).
 */
export class PickupSystem {
  private readonly xpGemPool: ObjectPool<XPGem>;
  private readonly coinPool: ObjectPool<Coin>;
  private readonly chestPool: ObjectPool<Chest>;
  private readonly worldPickupPool: ObjectPool<WorldPickup>;
  private readonly breakablePropPool: ObjectPool<BreakableProp>;
  private readonly gemConfig: GameConfig['xpGems'];
  private readonly coinConfig: GameConfig['coins'];
  private readonly pickupsData: PickupsDataConfig;
  private readonly despawnDistanceMultiplier: number;
  private readonly gameState: GameState;
  private readonly isSpawnBlocked?: (x: number, y: number, radius: number) => boolean;

  private readonly onGemCollected?: () => void;
  private readonly onCoinCollected?: (grantedCoins: number) => void;
  private readonly onChestOpened?: (kind: ChestKind) => void;
  private readonly onWorldPickupCollected?: (payload: WorldPickupCollectedPayload) => void;

  private currentEraId: string;
  private propSpawnTimerMs = 0;
  private totalMagnetBoostMs = 0;
  private readonly pickupList: WorldPickupConfig[];
  private readonly totalPickupWeight: number;

  constructor(deps: PickupSystemDeps) {
    this.xpGemPool = deps.xpGemPool;
    this.coinPool = deps.coinPool;
    this.chestPool = deps.chestPool;
    this.worldPickupPool = deps.worldPickupPool;
    this.breakablePropPool = deps.breakablePropPool;
    this.gemConfig = deps.gemConfig;
    this.coinConfig = deps.coinConfig;
    this.pickupsData = deps.pickupsData;
    this.despawnDistanceMultiplier = deps.despawnDistanceMultiplier;
    this.currentEraId = deps.initialEraId;
    this.gameState = deps.gameState;
    this.isSpawnBlocked = deps.isSpawnBlocked;
    this.onGemCollected = deps.onGemCollected;
    this.onCoinCollected = deps.onCoinCollected;
    this.onChestOpened = deps.onChestOpened;
    this.onWorldPickupCollected = deps.onWorldPickupCollected;

    this.pickupList = Object.values(this.pickupsData.pickups);
    let weightSum = 0;
    for (let i = 0; i < this.pickupList.length; i += 1) {
      weightSum += Math.max(0, this.pickupList[i].weight);
    }
    this.totalPickupWeight = weightSum;
  }

  public setCurrentEra(eraId: string): void {
    this.currentEraId = eraId;
  }

  /** Pre-scatters initial destructible props strictly outside the camera viewport edge. */
  public spawnInitialProps(
    playerX: number,
    playerY: number,
    camera?: Phaser.Cameras.Scene2D.Camera,
  ): void {
    const eraProps = this.getPropsForCurrentEra();
    if (eraProps.length === 0) {
      return;
    }

    const count = Math.min(
      this.pickupsData.propsSettings.initialCount,
      this.breakablePropPool.capacity,
    );
    const margin = this.pickupsData.propsSettings.spawnMarginPx + 24;
    const zoom = camera?.zoom || 1;
    const halfW = camera ? (camera.width / zoom) * 0.5 : 640;
    const halfH = camera ? (camera.height / zoom) * 0.5 : 360;
    const bounds = {
      left: playerX - halfW,
      right: playerX + halfW,
      top: playerY - halfH,
      bottom: playerY + halfH,
    };

    for (let i = 0; i < count; i += 1) {
      const prop = this.breakablePropPool.acquire();
      if (!prop) {
        break;
      }
      const edge = Math.floor(Math.random() * 4);
      const cfg = eraProps[Math.floor(Math.random() * eraProps.length)];
      const sampled = this.sampleEdgePoint(bounds, margin, edge);
      const pos = this.findFreePropPoint(sampled.x, sampled.y, cfg.radius);
      prop.spawn(pos.x, pos.y, cfg);
    }
  }

  /** Spawns a breakable prop from the current era near the player for quick testing. */
  public spawnBreakablePropNearPlayer(
    playerX: number,
    playerY: number,
    distancePx = 110,
  ): boolean {
    const eraProps = this.getPropsForCurrentEra();
    if (eraProps.length === 0) {
      return false;
    }
    const prop = this.breakablePropPool.acquire();
    if (!prop) {
      return false;
    }
    const angle = Math.random() * Math.PI * 2;
    const cfg = eraProps[Math.floor(Math.random() * eraProps.length)];
    const point = this.findFreePropPoint(
      playerX + Math.cos(angle) * distancePx,
      playerY + Math.sin(angle) * distancePx,
      cfg.radius,
    );
    prop.spawn(point.x, point.y, cfg);
    return true;
  }

  /**
   * Resolves loot when a BreakableProp is destroyed:
   * 25% chance (`dropChance`) for a major WorldPickup perk, and 75% chance for
   * minor resources (2-3 XP gems or loose gold coins).
   */
  public handlePropBrokenDrop(
    x: number,
    y: number,
    rng: () => number = Math.random,
  ): 'major' | 'gems' | 'coins' {
    const settings = this.pickupsData.propsSettings;
    if (rng() < settings.dropChance) {
      this.spawnRandomWorldPickup(x, y);
      return 'major';
    }

    const minCount = Math.max(1, settings.minorMinCount ?? 2);
    const maxCount = Math.max(minCount, settings.minorMaxCount ?? 3);
    const count = minCount + Math.floor(rng() * (maxCount - minCount + 1));
    const dropCoins = rng() < (settings.minorCoinChance ?? 0.45);
    const baseAngle = rng() * Math.PI * 2;

    for (let i = 0; i < count; i += 1) {
      const angle = baseAngle + (Math.PI * 2 * i) / count + (rng() - 0.5) * 0.4;
      const dist = 8 + rng() * 12;
      const dropX = x + Math.cos(angle) * dist;
      const dropY = y + Math.sin(angle) * dist;
      if (dropCoins) {
        this.spawnCoin(dropX, dropY, settings.minorCoinValue ?? 1);
      } else {
        this.spawnGem(dropX, dropY, settings.minorGemValue ?? 2);
      }
    }

    return dropCoins ? 'coins' : 'gems';
  }

  public spawnGem(x: number, y: number, xpValue: number): void {
    if (
      this.xpGemPool.activeCount > this.gemConfig.mergeThreshold &&
      this.mergeIntoNearest(this.xpGemPool, x, y, xpValue)
    ) {
      return;
    }

    const gem = this.xpGemPool.acquire();
    if (gem) {
      gem.spawn(x, y, xpValue);
    }
  }

  public spawnCoin(x: number, y: number, coinValue: number): void {
    if (
      this.coinPool.activeCount > this.coinConfig.mergeThreshold &&
      this.mergeIntoNearest(this.coinPool, x, y, coinValue)
    ) {
      return;
    }

    const coin = this.coinPool.acquire();
    if (coin) {
      coin.spawn(x, y, coinValue);
    }
  }

  public spawnChest(x: number, y: number, kind: ChestKind = 'gold'): void {
    const chest = this.chestPool.acquire();
    if (chest) {
      chest.spawn(x, y, kind);
    }
  }

  public spawnWorldPickup(x: number, y: number, config: WorldPickupConfig): void {
    const pickup = this.worldPickupPool.acquire();
    if (pickup) {
      pickup.spawn(x, y, config, this.pickupsData.pickupSettings);
    }
  }

  public spawnRandomWorldPickup(x: number, y: number): boolean {
    const picked = this.rollRandomPickupConfig();
    if (!picked) {
      return false;
    }
    this.spawnWorldPickup(x, y, picked);
    return true;
  }

  /** Pulls every active XP gem and gold coin on the map toward the player. */
  public triggerTotalMagnet(): void {
    this.totalMagnetBoostMs = 4500;
    const gems = this.xpGemPool.active;
    for (let i = 0; i < gems.length; i += 1) {
      if (gems[i].active) {
        gems[i].magnetized = true;
      }
    }
    const coins = this.coinPool.active;
    for (let i = 0; i < coins.length; i += 1) {
      if (coins[i].active) {
        coins[i].magnetized = true;
      }
    }
  }

  /**
   * Updates props spawning/despawn, chests, world pickups, XP gems, and gold coins.
   * Returns true when player can level up.
   */
  public update(
    dtSeconds: number,
    dtMs: number,
    camera: Phaser.Cameras.Scene2D.Camera,
    player: Player,
  ): boolean {
    if (this.totalMagnetBoostMs > 0) {
      this.totalMagnetBoostMs = Math.max(0, this.totalMagnetBoostMs - dtMs);
    }

    this.updateProps(dtMs, camera, player);
    this.updateChests(dtSeconds, player);

    const clampedMagnetMult = Math.min(
      this.gameState.caps.maxMagnetMultiplier,
      this.gameState.statMultipliers.magnetRadius,
    );
    const magnetRadius = this.gemConfig.baseMagnetRadius * clampedMagnetMult;
    const magnetRadiusSq = magnetRadius * magnetRadius;
    const pullSpeedScale = this.totalMagnetBoostMs > 0 ? 2.5 : 1;

    this.updateWorldPickups(dtSeconds, camera, player, magnetRadiusSq);

    this.updateMagneticPool(
      this.xpGemPool,
      player,
      magnetRadiusSq,
      this.gemConfig.magnetSpeed * pullSpeedScale * dtSeconds,
      (gem) => {
        this.gameState.addXp(gem.xpValue);
        this.onGemCollected?.();
      },
      true,
    );

    this.updateMagneticPool(
      this.coinPool,
      player,
      magnetRadiusSq,
      this.coinConfig.magnetSpeed * pullSpeedScale * dtSeconds,
      (coin) => {
        const granted = this.gameState.addCoins(coin.coinValue);
        if (granted > 0) {
          this.onCoinCollected?.(granted);
        }
      },
    );

    return this.gameState.canLevelUp();
  }

  private updateProps(
    dtMs: number,
    camera: Phaser.Cameras.Scene2D.Camera,
    player: Player,
  ): void {
    const view = this.getCameraView(camera);
    const despawnRadiusSq = computeDespawnRadiusSq(
      view.right - view.left,
      view.bottom - view.top,
      this.despawnDistanceMultiplier,
    );

    const props = this.breakablePropPool.active;
    for (let i = props.length - 1; i >= 0; i -= 1) {
      const prop = props[i];
      if (!prop.active) {
        this.breakablePropPool.releaseAt(i);
        continue;
      }
      prop.updateFlash(dtMs);
      if (
        despawnRadiusSq > 0 &&
        distanceSquared(prop.x, prop.y, player.x, player.y) > despawnRadiusSq
      ) {
        this.breakablePropPool.releaseAt(i);
      }
    }

    const { spawnIntervalMs, maxActive, spawnMarginPx } = this.pickupsData.propsSettings;
    const maxCap = Math.min(maxActive, this.breakablePropPool.capacity);
    this.propSpawnTimerMs += dtMs;
    if (this.propSpawnTimerMs < spawnIntervalMs) {
      return;
    }
    this.propSpawnTimerMs -= spawnIntervalMs;

    if (this.breakablePropPool.activeCount >= maxCap) {
      return;
    }

    const eraProps = this.getPropsForCurrentEra();
    if (eraProps.length === 0) {
      return;
    }

    const prop = this.breakablePropPool.acquire();
    if (!prop) {
      return;
    }

    const edge = this.pickPropSpawnEdge(player.vx, player.vy);
    const margin = spawnMarginPx + Math.random() * 140;
    const cfg = eraProps[Math.floor(Math.random() * eraProps.length)];
    const sampled = this.sampleEdgePoint(view, margin, edge);
    const pos = this.findFreePropPoint(sampled.x, sampled.y, cfg.radius);
    prop.spawn(pos.x, pos.y, cfg);
  }

  /**
   * Pushes a prop spawn out of impassable scenery. Without this, breakables
   * could be generated inside rocks and become unreachable or visually merged.
   */
  private findFreePropPoint(x: number, y: number, radius: number): { x: number; y: number } {
    if (!this.isSpawnBlocked || !this.isSpawnBlocked(x, y, radius)) {
      return { x, y };
    }

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = 48 + attempt * 34;
      const candidateX = x + Math.cos(angle) * distance;
      const candidateY = y + Math.sin(angle) * distance;
      if (!this.isSpawnBlocked(candidateX, candidateY, radius)) {
        return { x: candidateX, y: candidateY };
      }
    }
    return { x, y };
  }

  private updateWorldPickups(
    dtSeconds: number,
    camera: Phaser.Cameras.Scene2D.Camera,
    player: Player,
    magnetRadiusSq: number,
  ): void {
    const view = this.getCameraView(camera);
    const despawnRadiusSq = computeDespawnRadiusSq(
      view.right - view.left,
      view.bottom - view.top,
      this.pickupsData.pickupSettings.despawnDistanceMultiplier,
    );

    const active = this.worldPickupPool.active;
    for (let i = active.length - 1; i >= 0; i -= 1) {
      const pickup = active[i];
      if (!pickup.active) {
        continue;
      }
      pickup.update(dtSeconds);
      if (
        !pickup.magnetized &&
        despawnRadiusSq > 0 &&
        distanceSquared(pickup.x, pickup.y, player.x, player.y) > despawnRadiusSq
      ) {
        this.worldPickupPool.releaseAt(i);
      }
    }

    this.updateMagneticPool(
      this.worldPickupPool,
      player,
      magnetRadiusSq,
      this.pickupsData.pickupSettings.magnetSpeed * dtSeconds,
      (pickup) => {
        this.applyWorldPickupEffect(pickup, player);
      },
    );
  }

  private applyWorldPickupEffect(pickup: WorldPickup, player: Player): void {
    const cfg: WorldPickupConfig =
      pickup.configRef ??
      this.pickupsData.pickups[pickup.pickupId] ?? {
        id: pickup.pickupId || pickup.effect,
        name: pickup.effect,
        effect: pickup.effect,
        value: pickup.value,
        durationMs: pickup.durationMs,
        color: pickup.color,
        textureKey: '',
        weight: 1,
      };

    const effect = cfg.effect ?? pickup.effect;
    const value = cfg.value ?? pickup.value;
    const durationMs = cfg.durationMs ?? pickup.durationMs;
    const color = cfg.color ?? pickup.color;

    let coinsGranted = 0;
    let healedHp = 0;
    let overflowXp = 0;

    switch (effect) {
      case 'heal':
        healedHp = this.gameState.heal(value);
        if (healedHp <= 0) {
          overflowXp = cfg.overflowXp ?? 25;
          this.gameState.addXp(overflowXp);
        }
        break;
      case 'magnetAll':
        this.triggerTotalMagnet();
        break;
      case 'frenzy':
        this.gameState.activateFrenzy(value, durationMs || 8000);
        break;
      case 'gold':
        coinsGranted = this.gameState.addCoins(value);
        break;
    }

    this.onWorldPickupCollected?.({
      pickupId: cfg.id,
      effect,
      color,
      config: cfg,
      x: player.x,
      y: player.y,
      coinsGranted,
      healedHp,
      overflowXp,
    });
  }

  private updateChests(dtSeconds: number, player: Player): void {
    const activeChests = this.chestPool.active;
    for (let i = activeChests.length - 1; i >= 0; i -= 1) {
      const chest = activeChests[i];
      if (!chest.active) {
        continue;
      }

      chest.update(dtSeconds);
      if (circlesOverlap(player.x, player.y, player.radius, chest.x, chest.y, chest.radius)) {
        const kind = chest.kind;
        this.chestPool.releaseAt(i);
        this.onChestOpened?.(kind);
      }
    }
  }

  private updateMagneticPool<T extends MagneticPickup>(
    pool: ObjectPool<T>,
    player: Player,
    magnetRadiusSq: number,
    magnetStep: number,
    onCollect: (item: T) => void,
    markGemAttraction = false,
  ): void {
    const active = pool.active;
    for (let i = active.length - 1; i >= 0; i -= 1) {
      const item = active[i];
      if (!item.active) {
        continue;
      }

      const dx = player.x - item.x;
      const dy = player.y - item.y;
      const distSq = dx * dx + dy * dy;
      const collectRadius = player.radius + item.radius;

      if (distSq <= collectRadius * collectRadius) {
        onCollect(item);
        pool.releaseAt(i);
        continue;
      }

      if (!item.magnetized && distSq <= magnetRadiusSq) {
        item.magnetized = true;
      }

      if (item.magnetized) {
        if (markGemAttraction) {
          this.gameState.noteGemAttraction();
        }
        const approxDist = approxOctagonalDistance(dx, dy);
        if (approxDist <= magnetStep) {
          onCollect(item);
          pool.releaseAt(i);
          continue;
        }
        const invDist = 1 / approxDist;
        item.x += dx * invDist * magnetStep;
        item.y += dy * invDist * magnetStep;
        item.syncSprite();
      }
    }
  }

  /** Folds a drop into the nearest pooled item, only within `MERGE_RADIUS_SQ`. */
  private mergeIntoNearest<T extends MergeablePickup>(
    pool: ObjectPool<T>,
    x: number,
    y: number,
    value: number,
  ): boolean {
    const target = this.findNearestActive(pool, x, y, MERGE_RADIUS_SQ);
    if (!target) {
      return false;
    }
    target.merge(value);
    return true;
  }

  private findNearestActive<T extends SpatialEntity>(
    pool: ObjectPool<T>,
    x: number,
    y: number,
    maxDistanceSq = Number.POSITIVE_INFINITY,
  ): T | null {
    const active = pool.active;
    let nearest: T | null = null;
    let bestDistSq = maxDistanceSq;

    for (let i = 0; i < active.length; i += 1) {
      const item = active[i];
      if (!item.active) {
        continue;
      }
      const distSq = distanceSquared(x, y, item.x, item.y);
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        nearest = item;
      }
    }

    return nearest;
  }

  private rollRandomPickupConfig(): WorldPickupConfig | undefined {
    if (this.pickupList.length === 0 || this.totalPickupWeight <= 0) {
      return this.pickupList[0];
    }
    let roll = Math.random() * this.totalPickupWeight;
    for (let i = 0; i < this.pickupList.length; i += 1) {
      const weight = Math.max(0, this.pickupList[i].weight);
      if (roll < weight) {
        return this.pickupList[i];
      }
      roll -= weight;
    }
    return this.pickupList[0];
  }

  private getPropsForCurrentEra(): BreakablePropConfig[] {
    return (
      this.pickupsData.propsByEra[this.currentEraId] ??
      Object.values(this.pickupsData.propsByEra)[0] ??
      []
    );
  }

  private pickPropSpawnEdge(vx: number, vy: number): number {
    const absX = Math.abs(vx);
    const absY = Math.abs(vy);
    if (absX <= 1e-2 && absY <= 1e-2) {
      return Math.floor(Math.random() * 4);
    }
    if (Math.random() < 0.7) {
      if (absX >= absY) {
        return vx >= 0 ? 1 : 3;
      }
      return vy >= 0 ? 2 : 0;
    }
    return Math.floor(Math.random() * 4);
  }

  private getCameraView(camera: Phaser.Cameras.Scene2D.Camera): {
    left: number;
    right: number;
    top: number;
    bottom: number;
  } {
    const view = camera.worldView;
    const zoom = Math.max(0.1, camera.zoom || 1);
    const invZoom = 1 / zoom;
    const hasView = Boolean(view && view.width > 0 && view.height > 0);
    const midX = hasView ? (view.left + view.right) * 0.5 : camera.scrollX + camera.width * 0.5;
    const midY = hasView ? (view.top + view.bottom) * 0.5 : camera.scrollY + camera.height * 0.5;
    const halfW = Math.max(hasView ? view.width : 0, camera.width * invZoom) * 0.5;
    const halfH = Math.max(hasView ? view.height : 0, camera.height * invZoom) * 0.5;
    return {
      left: midX - halfW,
      right: midX + halfW,
      top: midY - halfH,
      bottom: midY + halfH,
    };
  }

  private sampleEdgePoint(
    bounds: { left: number; right: number; top: number; bottom: number },
    margin: number,
    edge: number,
  ): { x: number; y: number } {
    if (edge === 0) {
      return {
        x: Phaser.Math.FloatBetween(bounds.left - margin, bounds.right + margin),
        y: bounds.top - margin,
      };
    }
    if (edge === 1) {
      return {
        x: bounds.right + margin,
        y: Phaser.Math.FloatBetween(bounds.top - margin, bounds.bottom + margin),
      };
    }
    if (edge === 2) {
      return {
        x: Phaser.Math.FloatBetween(bounds.left - margin, bounds.right + margin),
        y: bounds.bottom + margin,
      };
    }
    return {
      x: bounds.left - margin,
      y: Phaser.Math.FloatBetween(bounds.top - margin, bounds.bottom + margin),
    };
  }
}
