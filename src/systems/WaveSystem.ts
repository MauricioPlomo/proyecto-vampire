import Phaser from 'phaser';
import { distanceSquared } from '../core/math';
import {
  getActiveEnemyCap,
  getAvailableSpawnSlots,
  getBossAdjustedSpawnInterval,
} from '../core/waveScaling';
import type { ObjectPool } from '../core/ObjectPool';
import type {
  EnemyArchetype,
  EnemyConfig,
  GameConfig,
  RandomEventKind,
  RandomEventsDataConfig,
  RandomEventStartedPayload,
} from '../core/types';
import type { Enemy } from '../entities/Enemy';
import type { Player } from '../entities/Player';
import { getRenderDpr } from '../ui/theme';

export type PlayerMotionRef = Pick<Player, 'x' | 'y' | 'vx' | 'vy'>;
export type TacticalCombatState = 'normal' | 'event' | 'boss';

/**
 * Spawn weights keyed by enemy archetype (not by position in `era.enemyIds`),
 * so roster ordering can never skew how often each role appears.
 */
const ARCHETYPE_SPAWN_WEIGHTS: Record<EnemyArchetype, number> = {
  chaser: 52,
  shooter: 22,
  charger: 14,
  boss: 12,
};
const DEFAULT_SPAWN_WEIGHT = 20;
const EVENT_ORDER: readonly RandomEventKind[] = [
  'swarm',
  'elite_squad',
  'firing_line',
  'golden_horde',
];

/**
 * Spawns enemy waves outside the active camera viewport edges with per-type
 * maxConcurrent caps, proactive distant recycling, periodic random event waves,
 * progressive difficulty scaling, and Era Boss spawning.
 */
export class WaveSystem {
  private readonly enemyPool: ObjectPool<Enemy>;
  private readonly waveConfig: GameConfig['waves'];
  private readonly enemiesRegistry: Record<string, EnemyConfig>;
  private readonly randomEventsData?: RandomEventsDataConfig;
  private readonly onRandomEvent?: (payload: RandomEventStartedPayload) => void;
  /** Optional scenery test so enemies never spawn inside impassable blocks. */
  private readonly isSpawnBlocked?: (x: number, y: number, radius: number) => boolean;
  /** Notifies the scene so it can paint the event portal under each spawn. */
  private readonly onEventSpawn?: (x: number, y: number, kind: RandomEventKind) => void;

  private activeEnemyIds: string[];
  /** When set, every era's enemies are mixed into the Overload spawn pool. */
  private endlessEnemyIds: string[] | null = null;
  private endlessBossIds: string[] = [];
  private baseSpawnIntervalMs: number;
  private enemiesPerSpawn: number;
  private spawnIntervalFactor = 1;
  private hpScale = 1;
  private speedScale = 1;
  private bossHpScale = 1;
  private spawnTimerMs = 0;
  private autoSpawnEnabled = true;

  private eventTimerMs = 0;
  private nextEventDelayMs = 30_000;
  private lastEventKind: RandomEventKind | null = null;

  private readonly typeCounts = new Map<string, number>();
  private readonly eligibleIdsBuffer: string[] = [];
  private readonly eligibleWeightsBuffer: number[] = [];

  constructor(
    enemyPool: ObjectPool<Enemy>,
    waveConfig: GameConfig['waves'],
    enemiesRegistry: Record<string, EnemyConfig>,
    initialEnemyIds: string[],
    randomEventsData?: RandomEventsDataConfig,
    onRandomEvent?: (payload: RandomEventStartedPayload) => void,
    isSpawnBlocked?: (x: number, y: number, radius: number) => boolean,
    onEventSpawn?: (x: number, y: number, kind: RandomEventKind) => void,
  ) {
    this.enemyPool = enemyPool;
    this.waveConfig = waveConfig;
    this.enemiesRegistry = enemiesRegistry;
    this.activeEnemyIds = [...initialEnemyIds];
    this.baseSpawnIntervalMs = waveConfig.spawnIntervalMs;
    this.enemiesPerSpawn = waveConfig.enemiesPerSpawn;
    this.randomEventsData = randomEventsData;
    this.onRandomEvent = onRandomEvent;
    this.isSpawnBlocked = isSpawnBlocked;
    this.onEventSpawn = onEventSpawn;
    this.nextEventDelayMs = this.rollNextEventDelay(true);
  }

  /** Rotates active enemy roster and wave cadence when entering a new era. */
  public setEraWaveConfig(
    enemyIds: string[],
    spawnIntervalMs: number,
    enemiesPerSpawn: number,
  ): void {
    if (this.endlessEnemyIds) {
      this.activeEnemyIds = [...this.endlessEnemyIds];
    } else if (enemyIds.length > 0) {
      this.activeEnemyIds = [...enemyIds];
    }
    this.baseSpawnIntervalMs = Math.max(100, spawnIntervalMs);
    this.enemiesPerSpawn = Math.max(1, enemiesPerSpawn);
  }

  /** Updates progressive enemy HP/speed multipliers and spawn interval scaling. */
  public setDifficultyScaling(
    hpScale: number,
    speedScale: number,
    spawnIntervalFactor = 1,
    bossHpScale = 1,
  ): void {
    this.hpScale = Math.max(1, hpScale);
    this.speedScale = Math.max(1, speedScale);
    this.spawnIntervalFactor = Math.max(0.5, spawnIntervalFactor);
    this.bossHpScale = Math.max(1, bossHpScale);
  }

  /** Mixes every era's roster and bosses for Sobrecarga Temporal. */
  public setEndlessPools(enemyIds: string[], bossIds: string[]): void {
    this.endlessEnemyIds = [...enemyIds];
    this.endlessBossIds = [...bossIds];
    if (this.endlessEnemyIds.length > 0) {
      this.activeEnemyIds = [...this.endlessEnemyIds];
    }
  }

  public clearEndlessPools(): void {
    this.endlessEnemyIds = null;
    this.endlessBossIds = [];
  }

  /** Rotates through all era bosses, one per Overload wave. */
  public spawnEndlessBoss(
    wave: number,
    camera: Phaser.Cameras.Scene2D.Camera,
  ): Enemy | null {
    if (this.endlessBossIds.length === 0) {
      return null;
    }
    const index = (Math.max(1, Math.floor(wave)) - 1) % this.endlessBossIds.length;
    return this.spawnBoss(this.endlessBossIds[index], camera, false);
  }

  /** Enables or pauses automatic enemy wave and event generation without freezing active enemies. */
  public setAutoSpawnEnabled(enabled: boolean): void {
    this.autoSpawnEnabled = enabled;
  }

  /** Reports whether automatic enemy generation is currently enabled. */
  public isAutoSpawnEnabled(): boolean {
    return this.autoSpawnEnabled;
  }

  /** Dev helper: removes every live enemy without drops or kill rewards. */
  public clearEnemies(): number {
    const active = this.enemyPool.active;
    let cleared = 0;
    for (let i = active.length - 1; i >= 0; i -= 1) {
      const enemy = active[i];
      if (enemy.active) {
        enemy.deactivate();
        cleared += 1;
      }
      this.enemyPool.releaseAt(i);
    }
    this.typeCounts.clear();
    return cleared;
  }

  /** Advances periodic wave spawning and periodic random events while respecting caps. */
  public update(
    dtMs: number,
    camera: Phaser.Cameras.Scene2D.Camera,
    player?: PlayerMotionRef,
  ): void {
    if (!this.autoSpawnEnabled) {
      return;
    }

    if (this.randomEventsData && this.getActiveBoss() === null) {
      this.eventTimerMs += dtMs;
      if (this.eventTimerMs >= this.nextEventDelayMs) {
        this.eventTimerMs = 0;
        this.nextEventDelayMs = this.rollNextEventDelay(false);
        this.triggerNextRandomEvent(camera, player);
      }
    }

    const bossAlive = this.getActiveBoss() !== null;
    const effectiveIntervalMs = Math.max(
      140,
      getBossAdjustedSpawnInterval(
        this.baseSpawnIntervalMs * this.spawnIntervalFactor,
        bossAlive,
      ),
    );

    this.spawnTimerMs += dtMs;
    if (this.spawnTimerMs < effectiveIntervalMs) {
      return;
    }
    this.spawnTimerMs -= effectiveIntervalMs;

    this.reclaimDistantNormalEnemies(this.enemiesPerSpawn, camera, player);
    const availableAutoSlots = getAvailableSpawnSlots(
      this.waveConfig.maxAutoEnemies,
      this.enemyPool.activeCount,
      bossAlive,
    );
    if (availableAutoSlots <= 0) {
      return;
    }

    const toSpawn = Math.min(this.enemiesPerSpawn, availableAutoSlots);
    this.spawnBurst(toSpawn, camera, player);
  }

  /**
   * Recycles normal enemies outside the squared despawn radius (tightening
   * proactively when active count approaches maxAutoEnemies) and relocates bosses.
   */
  public recycleOutOfRange(
    camera: Phaser.Cameras.Scene2D.Camera,
    player: PlayerMotionRef,
  ): void {
    const bounds = this.getCameraBounds(camera);
    const halfW = (bounds.right - bounds.left) * 0.5;
    const halfH = (bounds.bottom - bounds.top) * 0.5;
    const halfDiagSq = halfW * halfW + halfH * halfH;
    const activeCap = getActiveEnemyCap(
      this.waveConfig.maxAutoEnemies,
      this.getActiveBoss() !== null,
    );
    const pressureRatio = activeCap > 0 ? this.enemyPool.activeCount / activeCap : 0;
    const mult =
      pressureRatio >= 0.85
        ? Math.min(this.waveConfig.despawnDistanceMultiplier, 1.15)
        : this.waveConfig.despawnDistanceMultiplier;
    const despawnRadiusSq = halfDiagSq * mult * mult;
    if (despawnRadiusSq <= 0) {
      return;
    }

    const active = this.enemyPool.active;
    const hasVelocity = player.vx * player.vx + player.vy * player.vy > 1e-4;

    for (let i = active.length - 1; i >= 0; i -= 1) {
      const enemy = active[i];
      if (!enemy.active) {
        continue;
      }

      if (distanceSquared(enemy.x, enemy.y, player.x, player.y) <= despawnRadiusSq) {
        continue;
      }

      if (!enemy.isBoss && !enemy.isMiniBoss) {
        this.enemyPool.releaseAt(i);
        continue;
      }

      const dirX = hasVelocity ? player.vx : player.x - enemy.x;
      const dirY = hasVelocity ? player.vy : player.y - enemy.y;
      const edge = this.pickForwardEdge(dirX, dirY);
      const marginScale = this.getZoomMarginScale(camera);
      const pos = this.sampleEdgePoint(camera, (this.waveConfig.spawnMarginPx + 24) * marginScale, edge);
      enemy.x = pos.x;
      enemy.y = pos.y;
      enemy.syncSprite();
    }
  }

  /** Spawns `count` enemies outside camera edges while enforcing per-type maxConcurrent. */
  public spawnBurst(
    count: number,
    camera: Phaser.Cameras.Scene2D.Camera,
    player?: PlayerMotionRef,
  ): number {
    this.rebuildTypeCounts();
    const marginScale = this.getZoomMarginScale(camera);
    const baseMargin = this.waveConfig.spawnMarginPx * marginScale;
    const vx = player?.vx ?? 0;
    const vy = player?.vy ?? 0;

    let spawned = 0;
    for (let i = 0; i < count; i += 1) {
      const enemyConfig = this.pickEligibleEnemyConfig();
      if (!enemyConfig) {
        break;
      }

      const enemy = this.enemyPool.acquire();
      if (!enemy) {
        break;
      }

      const edge = this.pickSpawnEdge(vx, vy);
      const pos = this.findFreeSpawnPoint(
        camera,
        baseMargin + Math.random() * 48 * marginScale,
        edge,
        enemyConfig.radius,
      );
      enemy.spawn(pos.x, pos.y, enemyConfig, this.hpScale, this.speedScale, false);

      this.typeCounts.set(enemyConfig.id, (this.typeCounts.get(enemyConfig.id) ?? 0) + 1);
      spawned += 1;
    }

    return spawned;
  }

  /**
   * Spawns an Era Boss just outside the camera viewport. Refuses to spawn a
   * second boss while one is alive so eras can never stack their bosses.
   */
  public spawnBoss(
    bossId: string,
    camera: Phaser.Cameras.Scene2D.Camera,
    isFinalBoss = false,
  ): Enemy | null {
    const bossConfig = this.enemiesRegistry[bossId];
    if (!bossConfig || this.getActiveBoss() !== null) {
      return null;
    }

    const enemy = this.enemyPool.acquire();
    if (!enemy) {
      return null;
    }

    const edge = Math.floor(Math.random() * 4);
    const marginScale = this.getZoomMarginScale(camera);
    const pos = this.findFreeSpawnPoint(
      camera,
      (this.waveConfig.spawnMarginPx + 24) * marginScale,
      edge,
      bossConfig.radius,
    );
    enemy.spawn(
      pos.x,
      pos.y,
      bossConfig,
      this.bossHpScale,
      Math.min(1.35, this.speedScale),
      isFinalBoss,
    );
    return enemy;
  }

  /** Spawns a mid-era elite; refuses if another mini-boss is already alive. */
  public spawnMiniBoss(
    enemyId: string,
    camera: Phaser.Cameras.Scene2D.Camera,
  ): Enemy | null {
    const config = this.enemiesRegistry[enemyId];
    if (!config || !config.isMiniBoss) {
      return null;
    }

    const active = this.enemyPool.active;
    for (let i = 0; i < active.length; i += 1) {
      if (active[i].active && active[i].isMiniBoss) {
        return null;
      }
    }

    const enemy = this.enemyPool.acquire();
    if (!enemy) {
      return null;
    }

    const marginScale = this.getZoomMarginScale(camera);
    const pos = this.findFreeSpawnPoint(
      camera,
      (this.waveConfig.spawnMarginPx + 40) * marginScale,
      Math.floor(Math.random() * 4),
      config.radius * 1.35,
    );
    enemy.spawn(pos.x, pos.y, config, this.hpScale, this.speedScale, false);
    return enemy;
  }

  /**
   * Returns the currently active boss, preferring the final boss over leftover
   * era bosses so the HUD and victory flow always track the real target.
   */
  public getActiveBoss(): Enemy | null {
    const active = this.enemyPool.active;
    let eraBoss: Enemy | null = null;
    for (let i = 0; i < active.length; i += 1) {
      const enemy = active[i];
      if (!enemy.active || !enemy.isBoss) {
        continue;
      }
      if (enemy.isFinalBoss) {
        return enemy;
      }
      if (!eraBoss) {
        eraBoss = enemy;
      }
    }
    return eraBoss;
  }

  /**
   * Returns discrete combat state (`boss` > `event` > `normal`) without tying
   * camera behavior to continuous enemy counts.
   */
  public getTacticalCombatState(): TacticalCombatState {
    const active = this.enemyPool.active;
    let hasEvent = false;
    for (let i = 0; i < active.length; i += 1) {
      const enemy = active[i];
      if (!enemy.active) {
        continue;
      }
      if (enemy.isBoss) {
        return 'boss';
      }
      if (enemy.isEventEnemy) {
        hasEvent = true;
      }
    }
    return hasEvent ? 'event' : 'normal';
  }

  public reset(): void {
    this.spawnTimerMs = 0;
    this.eventTimerMs = 0;
    this.lastEventKind = null;
    this.nextEventDelayMs = this.rollNextEventDelay(true);
    this.hpScale = 1;
    this.speedScale = 1;
    this.bossHpScale = 1;
    this.spawnIntervalFactor = 1;
    this.autoSpawnEnabled = true;
    this.endlessEnemyIds = null;
    this.endlessBossIds = [];
    this.typeCounts.clear();
  }

  /** Triggers a specific configured random event wave formation and notifies listeners. */
  public triggerRandomEvent(
    kind: RandomEventKind,
    camera: Phaser.Cameras.Scene2D.Camera,
    player?: PlayerMotionRef,
  ): number {
    const cfg = this.randomEventsData?.events[kind];
    if (!cfg) {
      return 0;
    }

    this.reclaimDistantNormalEnemies(cfg.count, camera, player);
    const available = getAvailableSpawnSlots(
      this.waveConfig.maxAutoEnemies,
      this.enemyPool.activeCount,
      this.getActiveBoss() !== null,
    );
    const spawnCount = Math.min(cfg.count, available);
    if (spawnCount <= 0) {
      return 0;
    }

    const bounds = this.getCameraBounds(camera);
    const centerX = player?.x ?? (bounds.left + bounds.right) * 0.5;
    const centerY = player?.y ?? (bounds.top + bounds.bottom) * 0.5;
    const halfW = (bounds.right - bounds.left) * 0.5;
    const halfH = (bounds.bottom - bounds.top) * 0.5;
    const vx = player?.vx ?? 0;
    const vy = player?.vy ?? 0;
    const hasVelocity = vx * vx + vy * vy > 1e-4;
    const forwardAngle = hasVelocity ? Math.atan2(vy, vx) : Math.random() * Math.PI * 2;

    const poolConfigs = this.pickEventEnemyConfigs(kind);
    if (poolConfigs.length === 0) {
      return 0;
    }

    let spawned = 0;
    const baseMargin = this.waveConfig.spawnMarginPx * this.getZoomMarginScale(camera);

    for (let i = 0; i < spawnCount; i += 1) {
      const enemy = this.enemyPool.acquire();
      if (!enemy) {
        break;
      }

      const enemyConfig = poolConfigs[i % poolConfigs.length];
      let spawnX = centerX;
      let spawnY = centerY;

      if (kind === 'swarm') {
        const angle = (Math.PI * 2 * i) / spawnCount + (Math.random() - 0.5) * 0.16;
        const rx = halfW * 1.08 + baseMargin;
        const ry = halfH * 1.08 + baseMargin;
        spawnX = centerX + Math.cos(angle) * rx;
        spawnY = centerY + Math.sin(angle) * ry;
      } else if (kind === 'elite_squad') {
        const spread = spawnCount > 1 ? ((i / (spawnCount - 1)) - 0.5) * 0.42 : 0;
        const angle = forwardAngle + spread;
        const rx = halfW * 1.05 + baseMargin + Math.random() * 26;
        const ry = halfH * 1.05 + baseMargin + Math.random() * 26;
        spawnX = centerX + Math.cos(angle) * rx;
        spawnY = centerY + Math.sin(angle) * ry;
      } else if (kind === 'firing_line') {
        const arcSpan = 1.9;
        const t = spawnCount > 1 ? i / (spawnCount - 1) - 0.5 : 0;
        const angle = forwardAngle + t * arcSpan;
        const rx = halfW * 0.9 + 20;
        const ry = halfH * 0.9 + 20;
        spawnX = centerX + Math.cos(angle) * rx;
        spawnY = centerY + Math.sin(angle) * ry;
      } else {
        const arcSpan = 2.4;
        const t = spawnCount > 1 ? i / (spawnCount - 1) - 0.5 : 0;
        const angle = forwardAngle + t * arcSpan + (Math.random() - 0.5) * 0.18;
        const rx = halfW * 1.06 + baseMargin + Math.random() * 32;
        const ry = halfH * 1.06 + baseMargin + Math.random() * 32;
        spawnX = centerX + Math.cos(angle) * rx;
        spawnY = centerY + Math.sin(angle) * ry;
      }

      const free = this.nudgeOutOfScenery(spawnX, spawnY, enemyConfig.radius);
      enemy.spawn(
        free.x,
        free.y,
        enemyConfig,
        this.hpScale * cfg.hpMultiplier,
        this.speedScale * cfg.speedMultiplier,
        false,
      );
      enemy.applyEventModifiers({
        xpMultiplier: cfg.xpMultiplier,
        coinMultiplier: cfg.coinMultiplier,
        guaranteedCoinDrop: cfg.guaranteedCoinDrop,
        tintColor: kind === 'elite_squad' || kind === 'golden_horde' ? cfg.bannerColor : undefined,
        sizeScale: kind === 'elite_squad' ? 1.15 : 1,
      });
      this.onEventSpawn?.(free.x, free.y, kind);
      spawned += 1;
    }

    if (spawned > 0) {
      this.lastEventKind = kind;
      this.onRandomEvent?.({
        id: cfg.id,
        title: cfg.title,
        bannerColor: cfg.bannerColor,
      });
    }
    return spawned;
  }

  private triggerNextRandomEvent(
    camera: Phaser.Cameras.Scene2D.Camera,
    player?: PlayerMotionRef,
  ): void {
    const candidates = EVENT_ORDER.filter((k) => k !== this.lastEventKind && this.randomEventsData?.events[k]);
    const pool = candidates.length > 0 ? candidates : EVENT_ORDER;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    this.triggerRandomEvent(chosen, camera, player);
  }

  private rollNextEventDelay(isInitial: boolean): number {
    if (!this.randomEventsData) {
      return 40_000;
    }
    const min = isInitial
      ? this.randomEventsData.firstEventMinMs
      : this.randomEventsData.minIntervalMs;
    const max = isInitial
      ? this.randomEventsData.firstEventMaxMs
      : this.randomEventsData.maxIntervalMs;
    return min + Math.random() * Math.max(0, max - min);
  }

  private pickEventEnemyConfigs(kind: RandomEventKind): EnemyConfig[] {
    const activeConfigs: EnemyConfig[] = [];
    for (let i = 0; i < this.activeEnemyIds.length; i += 1) {
      const cfg = this.enemiesRegistry[this.activeEnemyIds[i]];
      if (cfg && !cfg.isBoss) {
        activeConfigs.push(cfg);
      }
    }
    if (activeConfigs.length === 0) {
      return [];
    }

    if (kind === 'firing_line') {
      const shooters = activeConfigs.filter((c) => c.archetype === 'shooter');
      return shooters.length > 0 ? shooters : activeConfigs;
    }
    if (kind === 'swarm') {
      const chasers = activeConfigs.filter((c) => (c.archetype ?? 'chaser') === 'chaser');
      chasers.sort((a, b) => b.speed - a.speed);
      return chasers.length > 0 ? [chasers[0]] : [activeConfigs[0]];
    }
    if (kind === 'elite_squad') {
      const elites = activeConfigs.filter(
        (c) => (c.archetype ?? 'chaser') === 'chaser' || c.archetype === 'charger',
      );
      return elites.length > 0 ? elites : activeConfigs;
    }
    return activeConfigs;
  }

  private reclaimDistantNormalEnemies(
    neededSlots: number,
    camera: Phaser.Cameras.Scene2D.Camera,
    player?: PlayerMotionRef,
  ): void {
    let overflow =
      this.enemyPool.activeCount +
      neededSlots -
      getActiveEnemyCap(this.waveConfig.maxAutoEnemies, this.getActiveBoss() !== null);
    if (overflow <= 0) {
      return;
    }

    const bounds = this.getCameraBounds(camera);
    const refX = player?.x ?? (bounds.left + bounds.right) * 0.5;
    const refY = player?.y ?? (bounds.top + bounds.bottom) * 0.5;
    const halfW = (bounds.right - bounds.left) * 0.5;
    const halfH = (bounds.bottom - bounds.top) * 0.5;
    const minOffscreenSq = (halfW * halfW + halfH * halfH) * 0.88;

    const active = this.enemyPool.active;
    while (overflow > 0) {
      let bestIdx = -1;
      let bestDistSq = minOffscreenSq;

      for (let i = 0; i < active.length; i += 1) {
        const enemy = active[i];
        if (!enemy.active || enemy.isBoss) {
          continue;
        }
        const dSq = distanceSquared(enemy.x, enemy.y, refX, refY);
        if (dSq > bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }

      if (bestIdx === -1) {
        break;
      }
      this.enemyPool.releaseAt(bestIdx);
      overflow -= 1;
    }
  }

  private rebuildTypeCounts(): void {
    this.typeCounts.clear();
    const active = this.enemyPool.active;
    for (let i = 0; i < active.length; i += 1) {
      const enemy = active[i];
      if (!enemy.active) {
        continue;
      }
      this.typeCounts.set(enemy.typeId, (this.typeCounts.get(enemy.typeId) ?? 0) + 1);
    }
  }

  private pickEligibleEnemyConfig(): EnemyConfig | undefined {
    this.eligibleIdsBuffer.length = 0;
    this.eligibleWeightsBuffer.length = 0;

    let totalWeight = 0;
    for (let i = 0; i < this.activeEnemyIds.length; i += 1) {
      const id = this.activeEnemyIds[i];
      const cfg = this.enemiesRegistry[id];
      if (!cfg) {
        continue;
      }
      if (cfg.maxConcurrent !== undefined) {
        const activeCount = this.typeCounts.get(id) ?? 0;
        if (activeCount >= cfg.maxConcurrent) {
          continue;
        }
      }
      const weight =
        ARCHETYPE_SPAWN_WEIGHTS[cfg.archetype ?? 'chaser'] ?? DEFAULT_SPAWN_WEIGHT;
      this.eligibleIdsBuffer.push(id);
      this.eligibleWeightsBuffer.push(weight);
      totalWeight += weight;
    }

    if (this.eligibleIdsBuffer.length === 0 || totalWeight <= 0) {
      return undefined;
    }

    let roll = Math.random() * totalWeight;
    for (let i = 0; i < this.eligibleIdsBuffer.length; i += 1) {
      const weight = this.eligibleWeightsBuffer[i];
      if (roll < weight) {
        return this.enemiesRegistry[this.eligibleIdsBuffer[i]];
      }
      roll -= weight;
    }

    return this.enemiesRegistry[this.eligibleIdsBuffer[0]];
  }

  private pickSpawnEdge(vx: number, vy: number): number {
    const absVx = Math.abs(vx);
    const absVy = Math.abs(vy);
    const maxComp = absVx > absVy ? absVx : absVy;
    if (maxComp <= 1e-2) {
      return Math.floor(Math.random() * 4);
    }

    const threshold = maxComp * 0.15;
    const useX = absVx > threshold;
    const useY = absVy > threshold;
    const xForward = vx >= 0 ? 1 : 3;
    const yForward = vy >= 0 ? 2 : 0;
    const bias = Phaser.Math.Clamp(this.waveConfig.directionalSpawnBias, 0, 1);

    if (Math.random() < bias) {
      return this.pickWeightedForwardEdge(xForward, yForward, absVx, absVy, useX, useY);
    }

    if (useX && useY) {
      const oppX = xForward === 1 ? 3 : 1;
      const oppY = yForward === 2 ? 0 : 2;
      return Math.random() < 0.5 ? oppX : oppY;
    }

    const singleForward = useX ? xForward : yForward;
    const offset = 1 + Math.floor(Math.random() * 3);
    return (singleForward + offset) % 4;
  }

  private pickForwardEdge(dirX: number, dirY: number): number {
    const absX = Math.abs(dirX);
    const absY = Math.abs(dirY);
    const maxComp = absX > absY ? absX : absY;
    if (maxComp <= 1e-2) {
      return Math.floor(Math.random() * 4);
    }

    const threshold = maxComp * 0.15;
    return this.pickWeightedForwardEdge(
      dirX >= 0 ? 1 : 3,
      dirY >= 0 ? 2 : 0,
      absX,
      absY,
      absX > threshold,
      absY > threshold,
    );
  }

  private pickWeightedForwardEdge(
    xForward: number,
    yForward: number,
    absX: number,
    absY: number,
    useX: boolean,
    useY: boolean,
  ): number {
    if (useX && useY) {
      return Math.random() * (absX + absY) < absX ? xForward : yForward;
    }
    return useX ? xForward : yForward;
  }

  private getZoomMarginScale(camera: Phaser.Cameras.Scene2D.Camera): number {
    const zoom = Math.max(0.1, camera.zoom || 1);
    return Math.max(1, getRenderDpr() / zoom);
  }

  private getCameraBounds(camera: Phaser.Cameras.Scene2D.Camera): {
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

  /** Samples a viewport-edge point, widening the margin until it clears scenery. */
  private findFreeSpawnPoint(
    camera: Phaser.Cameras.Scene2D.Camera,
    margin: number,
    edge: number,
    radius: number,
  ): { x: number; y: number } {
    const first = this.sampleEdgePoint(camera, margin, edge);
    if (!this.isSpawnBlocked || !this.isSpawnBlocked(first.x, first.y, radius)) {
      return first;
    }

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const candidate = this.sampleEdgePoint(camera, margin + attempt * 56, edge);
      if (!this.isSpawnBlocked(candidate.x, candidate.y, radius)) {
        return candidate;
      }
    }
    return first;
  }

  /** Pushes an event-wave spawn point sideways until it clears scenery. */
  private nudgeOutOfScenery(x: number, y: number, radius: number): { x: number; y: number } {
    if (!this.isSpawnBlocked || !this.isSpawnBlocked(x, y, radius)) {
      return { x, y };
    }

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = 48 + attempt * 36;
      const candidateX = x + Math.cos(angle) * distance;
      const candidateY = y + Math.sin(angle) * distance;
      if (!this.isSpawnBlocked(candidateX, candidateY, radius)) {
        return { x: candidateX, y: candidateY };
      }
    }
    return { x, y };
  }

  private sampleEdgePoint(
    camera: Phaser.Cameras.Scene2D.Camera,
    margin: number,
    edge: number,
  ): { x: number; y: number } {
    const { left, right, top, bottom } = this.getCameraBounds(camera);

    if (edge === 0) {
      return {
        x: Phaser.Math.FloatBetween(left - margin, right + margin),
        y: top - margin,
      };
    }
    if (edge === 1) {
      return {
        x: right + margin,
        y: Phaser.Math.FloatBetween(top - margin, bottom + margin),
      };
    }
    if (edge === 2) {
      return {
        x: Phaser.Math.FloatBetween(left - margin, right + margin),
        y: bottom + margin,
      };
    }
    return {
      x: left - margin,
      y: Phaser.Math.FloatBetween(top - margin, bottom + margin),
    };
  }
}
