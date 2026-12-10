import Phaser from 'phaser';
import {
  charactersData,
  enemiesConfig,
  erasData,
  fusionsData,
  gameConfig,
  metaUpgradesData,
  parseHexColor,
  pickupsData,
  weaponsConfig,
} from '../config';
import { GAME_EVENTS, REGISTRY_KEYS, SCENE_KEYS } from '../core/constants';
import { GameState, ULTIMATE_CHARGE_PER_GEM } from '../core/GameState';
import { combineCameraZoom, computeLevelZoomMultiplier } from '../core/cameraZoom';
import { clamp, frameRateIndependentLerp, resolveViewportZoomScale } from '../core/math';
import { ObjectPool } from '../core/ObjectPool';
import { SpatialGrid } from '../core/SpatialGrid';
import type {
  ActiveBossSnapshot,
  CharacterConfig,
  EraConfig,
  GameConfig,
  GameOverSummary,
  RandomEventKind,
  UserSettings,
  Vec2,
} from '../core/types';
import { BreakableProp } from '../entities/BreakableProp';
import { Chest } from '../entities/Chest';
import { Coin } from '../entities/Coin';
import { Enemy } from '../entities/Enemy';
import { Player } from '../entities/Player';
import { Projectile } from '../entities/Projectile';
import { WorldPickup } from '../entities/WorldPickup';
import { XPGem } from '../entities/XPGem';
import { AudioSystem } from '../systems/AudioSystem';
import { CombatSystem } from '../systems/CombatSystem';
import { EraSystem } from '../systems/EraSystem';
import { FloatingTextSystem } from '../systems/FloatingTextSystem';
import { FxSystem } from '../systems/FxSystem';
import { InfiniteGridSystem } from '../systems/InfiniteGridSystem';
import { InputSystem } from '../systems/InputSystem';
import { ObstacleSystem } from '../systems/ObstacleSystem';
import { PickupSystem } from '../systems/PickupSystem';
import { SaveSystem } from '../systems/SaveSystem';
import { type TacticalCombatState, WaveSystem } from '../systems/WaveSystem';
import { getLogicalViewport, getRenderDpr } from '../ui/theme';

/** Portal tint per random event: crimson tide, purple elite and golden horde. */
const EVENT_PORTAL_COLORS: Record<RandomEventKind, number> = {
  swarm: 0xdc2626,
  elite_squad: 0xa855f7,
  firing_line: 0xe11d48,
  golden_horde: 0xf5c542,
};

/**
 * Resolves the discrete tactical zoom target (`bossZoom` > `eventZoom` > `normalZoom`)
 * independently of continuous active enemy counts.
 */
export function resolveTacticalZoomMultiplier(
  combatState: TacticalCombatState,
  cameraCfg: Pick<GameConfig['camera'], 'normalZoom' | 'eventZoom' | 'bossZoom'>,
): number {
  if (combatState === 'boss') {
    return cameraCfg.bossZoom;
  }
  if (combatState === 'event') {
    return cameraCfg.eventZoom;
  }
  return cameraCfg.normalZoom;
}

/**
 * Main world scene with infinite reference grid, custom-math player movement,
 * pooled enemies/projectiles/enemy-shots/XP gems/coins/chests/props/pickups,
 * SpatialGrid combat, Era Bosses, camera shake juice, and procedural audio.
 */
export class GameScene extends Phaser.Scene {
  private player?: Player;
  private inputSystem?: InputSystem;
  private gridSystem?: InfiniteGridSystem;
  private obstacleSystem?: ObstacleSystem;
  private enemyPool?: ObjectPool<Enemy>;
  private projectilePool?: ObjectPool<Projectile>;
  private enemyProjectilePool?: ObjectPool<Projectile>;
  private xpGemPool?: ObjectPool<XPGem>;
  private coinPool?: ObjectPool<Coin>;
  private chestPool?: ObjectPool<Chest>;
  private worldPickupPool?: ObjectPool<WorldPickup>;
  private breakablePropPool?: ObjectPool<BreakableProp>;
  private spatialGrid?: SpatialGrid<Enemy>;
  private propSpatialGrid?: SpatialGrid<BreakableProp>;
  private waveSystem?: WaveSystem;
  private combatSystem?: CombatSystem;
  private pickupSystem?: PickupSystem;
  private eraSystem?: EraSystem;
  private floatingTextSystem?: FloatingTextSystem;
  private fxSystem?: FxSystem;
  private audioSystem?: AudioSystem;
  private fusedWeaponNames: string[] = [];
  private saveSystem?: SaveSystem;
  private characterConfig?: CharacterConfig;
  private gameState?: GameState;
  private runEnded = false;
  private isDying = false;
  private deathElapsedMs = 0;
  private deathShattered = false;
  private deathFadeStarted = false;
  private deathShards: Phaser.GameObjects.Sprite[] = [];
  private tacticalZoomFactor = gameConfig.camera.normalZoom;
  private viewportZoomScale = 1;
  private playerPositionState: Vec2 = { x: 0, y: 0 };
  private bossSnapshot: ActiveBossSnapshot = { name: '', hp: 0, maxHp: 1 };

  private ultimateSlowmoMs = 0;
  private screenShakeEnabled = true;
  private frenzyFxAccumulatorMs = 0;
  private evolutionActive = false;
  private evolutionElapsedMs = 0;
  private evolutionClimaxDone = false;
  private evolutionShakeAccumulatorMs = 0;
  private evolutionFxAccumulatorMs = 0;
  private evolutionEra?: EraConfig;
  private activeEraSpritePath?: string;

  private static readonly ULTIMATE_SLOWMO_MS = 150;
  private static readonly EVOLUTION_DURATION_MS = 1300;
  private static readonly EVOLUTION_INVULNERABILITY_MS = 1600;
  private static readonly EVOLUTION_CLIMAX_PROGRESS = 0.8;
  private static readonly EVOLUTION_ZOOM_PEAK = 1.45;

  private static readonly DEATH_HITSTOP_MS = 120;
  private static readonly DEATH_SEQUENCE_DURATION_MS = 1100;
  private static readonly DEATH_FADE_MS = 380;
  private static readonly DEATH_SLOWMO_SCALE = 0.22;
  private static readonly DEATH_SHARD_COUNT = 16;

  private readonly onWindowBlur = (): void => {
    this.handleFocusLoss();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.handleFocusLoss();
    }
  };

  constructor() {
    super(SCENE_KEYS.GAME);
  }

  public init(): void {
    this.player = undefined;
    this.inputSystem = undefined;
    this.gridSystem = undefined;
    this.obstacleSystem = undefined;
    this.enemyPool = undefined;
    this.projectilePool = undefined;
    this.enemyProjectilePool = undefined;
    this.xpGemPool = undefined;
    this.coinPool = undefined;
    this.chestPool = undefined;
    this.worldPickupPool = undefined;
    this.breakablePropPool = undefined;
    this.spatialGrid = undefined;
    this.propSpatialGrid = undefined;
    this.waveSystem = undefined;
    this.combatSystem = undefined;
    this.pickupSystem = undefined;
    this.eraSystem = undefined;
    this.floatingTextSystem = undefined;
    this.fxSystem = undefined;
    this.fusedWeaponNames = [];
    this.characterConfig = undefined;
    this.runEnded = false;
    this.isDying = false;
    this.deathElapsedMs = 0;
    this.deathShattered = false;
    this.deathFadeStarted = false;
    this.deathShards = [];
    this.ultimateSlowmoMs = 0;
    this.screenShakeEnabled = true;
    this.frenzyFxAccumulatorMs = 0;
    this.evolutionActive = false;
    this.evolutionElapsedMs = 0;
    this.evolutionClimaxDone = false;
    this.evolutionShakeAccumulatorMs = 0;
    this.evolutionFxAccumulatorMs = 0;
    this.evolutionEra = undefined;
    this.activeEraSpritePath = undefined;
    this.playerPositionState = {
      x: gameConfig.player.spawnX,
      y: gameConfig.player.spawnY,
    };

    const existingSave = this.registry.get(REGISTRY_KEYS.SAVE_SYSTEM) as SaveSystem | undefined;
    if (existingSave) {
      this.saveSystem = existingSave;
    } else {
      this.saveSystem = new SaveSystem();
      this.registry.set(REGISTRY_KEYS.SAVE_SYSTEM, this.saveSystem);
    }

    const metaBonuses = this.saveSystem.computeRunBonuses(metaUpgradesData.upgrades);
    const selectedCharacterId = this.saveSystem.getSelectedCharacter();
    this.characterConfig =
      charactersData.find((entry) => entry.id === selectedCharacterId) ?? charactersData[0];
    const firstEra = erasData.eras[0];
    const existingState = this.registry.get(REGISTRY_KEYS.GAME_STATE) as GameState | undefined;
    if (existingState) {
      existingState.reset(metaBonuses, this.characterConfig);
      this.gameState = existingState;
    } else {
      this.gameState = new GameState(
        gameConfig.player.maxHp,
        'stone',
        firstEra?.id ?? 'stone',
        firstEra?.name ?? 'Era de Piedra',
        gameConfig.balance,
        metaBonuses,
        this.characterConfig,
      );
      this.registry.set(REGISTRY_KEYS.GAME_STATE, this.gameState);
    }
    this.gameState.ultimateCooldownDurationMs = gameConfig.ultimateCooldownMs;

    const existingAudio = this.registry.get(REGISTRY_KEYS.AUDIO_SYSTEM) as
      | AudioSystem
      | undefined;
    if (existingAudio) {
      this.audioSystem = existingAudio;
    } else {
      this.audioSystem = new AudioSystem();
      this.registry.set(REGISTRY_KEYS.AUDIO_SYSTEM, this.audioSystem);
    }
  }

  public create(): void {
    if (!this.gameState) {
      return;
    }

    const firstEra = erasData.eras[0];

    this.gridSystem = new InfiniteGridSystem(this, gameConfig.world);
    this.obstacleSystem = new ObstacleSystem(this, firstEra);
    this.player = new Player(
      this,
      gameConfig.player,
      firstEra.playerSpritePath,
      this.characterConfig,
    );
    this.player.syncHpBar(this.gameState.hp, this.gameState.maxHp);
    this.applyCharacterStyle();
    this.activeEraSpritePath = firstEra.playerSpritePath;
    this.inputSystem = new InputSystem(this);
    this.floatingTextSystem = new FloatingTextSystem(
      this,
      gameConfig.pools.floatingTexts,
    );
    this.fxSystem = new FxSystem(this, 200);
    this.applyUserSettings();

    this.enemyPool = new ObjectPool<Enemy>({
      initialCapacity: gameConfig.pools.enemies,
      factory: () => new Enemy(this, enemiesConfig[firstEra.enemyIds[0]]),
      onRelease: (enemy) => enemy.deactivate(),
      onDestroy: (enemy) => enemy.destroy(),
      autoExpand: true,
    });

    this.projectilePool = new ObjectPool<Projectile>({
      initialCapacity: gameConfig.pools.projectiles,
      factory: () => new Projectile(this, weaponsConfig.stone),
      onRelease: (projectile) => projectile.deactivate(),
      onDestroy: (projectile) => projectile.destroy(),
      autoExpand: true,
    });

    this.enemyProjectilePool = new ObjectPool<Projectile>({
      initialCapacity: gameConfig.pools.enemyProjectiles,
      factory: () => new Projectile(this, weaponsConfig.stone),
      onRelease: (projectile) => projectile.deactivate(),
      onDestroy: (projectile) => projectile.destroy(),
      autoExpand: false,
    });

    this.xpGemPool = new ObjectPool<XPGem>({
      initialCapacity: gameConfig.pools.xpGems,
      factory: () => new XPGem(this, gameConfig.xpGems),
      onRelease: (gem) => gem.deactivate(),
      onDestroy: (gem) => gem.destroy(),
      autoExpand: true,
    });

    this.coinPool = new ObjectPool<Coin>({
      initialCapacity: gameConfig.pools.coins,
      factory: () => new Coin(this, gameConfig.coins),
      onRelease: (coin) => coin.deactivate(),
      onDestroy: (coin) => coin.destroy(),
      autoExpand: true,
    });

    this.chestPool = new ObjectPool<Chest>({
      initialCapacity: gameConfig.pools.chests,
      factory: () => new Chest(this, gameConfig.chest),
      onRelease: (chest) => chest.deactivate(),
      onDestroy: (chest) => chest.destroy(),
      autoExpand: true,
    });

    this.worldPickupPool = new ObjectPool<WorldPickup>({
      initialCapacity: gameConfig.pools.worldPickups,
      factory: () => new WorldPickup(this, gameConfig.textures.circleKey),
      onRelease: (pickup) => pickup.deactivate(),
      onDestroy: (pickup) => pickup.destroy(),
      autoExpand: true,
    });

    this.breakablePropPool = new ObjectPool<BreakableProp>({
      initialCapacity: gameConfig.pools.breakableProps,
      factory: () => new BreakableProp(this, gameConfig.textures.squareKey),
      onRelease: (prop) => prop.deactivate(),
      onDestroy: (prop) => prop.destroy(),
      autoExpand: false,
    });

    this.spatialGrid = new SpatialGrid<Enemy>(gameConfig.spatialGrid.cellSize);
    this.propSpatialGrid = new SpatialGrid<BreakableProp>(gameConfig.spatialGrid.cellSize);
    this.waveSystem = new WaveSystem(
      this.enemyPool,
      gameConfig.waves,
      enemiesConfig,
      firstEra.enemyIds,
      erasData.randomEvents,
      (eventPayload) => {
        this.audioSystem?.playEventAlert();
        this.game.events.emit(GAME_EVENTS.EVENT_WAVE_STARTED, eventPayload);
      },
      (x, y, radius) => this.obstacleSystem?.isBlocked(x, y, radius) ?? false,
      (x, y, kind) =>
        this.fxSystem?.eventPortal(x, y, EVENT_PORTAL_COLORS[kind] ?? 0xdc2626),
    );
    this.pickupSystem = new PickupSystem({
      xpGemPool: this.xpGemPool,
      coinPool: this.coinPool,
      chestPool: this.chestPool,
      worldPickupPool: this.worldPickupPool,
      breakablePropPool: this.breakablePropPool,
      gemConfig: gameConfig.xpGems,
      coinConfig: gameConfig.coins,
      pickupsData,
      despawnDistanceMultiplier: gameConfig.waves.despawnDistanceMultiplier,
      initialEraId: firstEra.id,
      gameState: this.gameState,
      isSpawnBlocked: (x, y, radius) => this.obstacleSystem?.isBlocked(x, y, radius) ?? false,
      onGemCollected: () => {
        this.audioSystem?.playGemPickup();
        this.gameState?.addUltimateCharge(ULTIMATE_CHARGE_PER_GEM);
      },
      onCoinCollected: (grantedCoins) => {
        this.saveSystem?.addCoins(grantedCoins);
        this.audioSystem?.playCoinPickup();
      },
      onChestOpened: (kind) => {
        this.player?.grantInvulnerability(1200);
        this.inputSystem?.resetInputs();
        this.audioSystem?.playChestOpen();
        this.game.events.emit(GAME_EVENTS.CHEST_OPENED, kind);
      },
      onWorldPickupCollected: ({ effect, color, x, y, coinsGranted, healedHp, overflowXp }) => {
        if (coinsGranted > 0) {
          this.saveSystem?.addCoins(coinsGranted);
        }
        this.audioSystem?.playWorldPickup(effect);
        if (effect === 'heal') {
          if (this.gameState) {
            this.player?.syncHpBar(this.gameState.hp, this.gameState.maxHp);
          }
          if (healedHp > 0) {
            this.floatingTextSystem?.spawnWorldText(x, y, `+${healedHp} HP`, color);
          } else {
            this.floatingTextSystem?.spawnWorldText(x, y, `+${overflowXp} XP`, '#67e8f9');
          }
        } else if (effect === 'magnetAll') {
          this.floatingTextSystem?.spawnWorldText(x, y, 'IMÁN TOTAL', color);
        } else if (effect === 'frenzy') {
          this.floatingTextSystem?.spawnWorldText(x, y, 'FRENESÍ', color);
          this.fxSystem?.frenzyBurst(x, y);
          this.player?.setFrenzyRemaining(1);
          this.game.events.emit(GAME_EVENTS.FRENZY_ACTIVATED);
        } else if (effect === 'gold') {
          this.floatingTextSystem?.spawnWorldText(x, y, `+${coinsGranted} ORO`, color);
        }
      },
    });

    this.combatSystem = new CombatSystem({
      scene: this,
      enemyPool: this.enemyPool,
      projectilePool: this.projectilePool,
      enemyProjectilePool: this.enemyProjectilePool,
      spatialGrid: this.spatialGrid,
      breakablePropPool: this.breakablePropPool,
      propSpatialGrid: this.propSpatialGrid,
      enemiesRegistry: enemiesConfig,
      obstacles: this.obstacleSystem,
      weaponsRegistry: weaponsConfig,
      gameState: this.gameState,
      onEnemyKilled: (enemy) => {
        this.pickupSystem?.spawnGem(enemy.x, enemy.y, enemy.xpValue);
        if (enemy.isMiniBoss) {
          this.pickupSystem?.spawnChest(enemy.x, enemy.y, 'arcane');
          this.audioSystem?.playBossDefeat();
          this.shakeCamera(280, 0.008);
        } else if (enemy.isBoss) {
          this.pickupSystem?.spawnChest(
            enemy.x,
            enemy.y,
            enemy.isFinalBoss ? 'final' : 'gold',
          );
          this.audioSystem?.playBossDefeat();
        } else if (Math.random() < pickupsData.enemyDropChance) {
          this.pickupSystem?.spawnRandomWorldPickup(enemy.x, enemy.y);
        }
        this.spawnCoinDropsForEnemy(enemy);
      },
      onPropBroken: (prop) => {
        this.audioSystem?.playPropBreak();
        this.pickupSystem?.handlePropBrokenDrop(prop.x, prop.y);
      },
      onPlayerDamaged: (damage) => {
        this.shakeCamera(120, 0.0045);
        this.game.events.emit(GAME_EVENTS.PLAYER_DAMAGED, damage);
      },
      floatingTextSystem: this.floatingTextSystem,
      audioSystem: this.audioSystem,
      fxSystem: this.fxSystem,
    });

    const initialFastMode = gameConfig.eras.debugFastEras || erasData.debugFastEras;
    this.eraSystem = new EraSystem(
      this,
      erasData,
      gameConfig.balance,
      initialFastMode,
      this.gameState,
      this.gridSystem,
      this.waveSystem,
      this.player,
    );

    this.tacticalZoomFactor = gameConfig.camera.normalZoom;
    const camera = this.cameras.main;
    camera.resetFX();
    this.viewportZoomScale = this.computeViewportZoom();
    camera.setZoom(getRenderDpr() * this.viewportZoomScale * this.tacticalZoomFactor);
    camera.centerOn(this.player.x, this.player.y);
    this.pickupSystem.spawnInitialProps(this.player.x, this.player.y, camera);
    camera.startFollow(
      this.player.getSprite(),
      gameConfig.camera.roundPixels,
      gameConfig.camera.followLerp,
      gameConfig.camera.followLerp,
    );

    this.audioSystem?.startMusic(firstEra.id);
    // The run may start before the browser grants audio; the first in-game
    // input resumes the context and restarts the era loop clock.
    const resumeAudio = (): void => this.audioSystem?.unlock();
    this.input.once(Phaser.Input.Events.POINTER_DOWN, resumeAudio);
    this.input.keyboard?.once(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, resumeAudio);

    this.gridSystem.update(camera);
    this.registry.set(REGISTRY_KEYS.PLAYER_POSITION, this.playerPositionState);
    this.registry.set(REGISTRY_KEYS.ACTIVE_ENEMIES, 0);
    this.registry.set(REGISTRY_KEYS.ACTIVE_BOSS, null);
    this.registry.set(REGISTRY_KEYS.ERA_STATUS, this.eraSystem.statusSnapshot);
    this.registry.set(REGISTRY_KEYS.DEBUG_GOD_MODE, false);
    this.registry.set(REGISTRY_KEYS.DEBUG_AUTO_SPAWN, true);

    this.game.events.on(GAME_EVENTS.DEBUG_SPAWN_ENEMIES, this.onDebugSpawnEnemies, this);
    this.game.events.on(GAME_EVENTS.DEBUG_SPAWN_BOSS, this.onDebugSpawnBoss, this);
    this.game.events.on(GAME_EVENTS.DEBUG_TOGGLE_GODMODE, this.onDebugToggleGodMode, this);
    this.game.events.on(GAME_EVENTS.DEBUG_TOGGLE_AUTO_SPAWN, this.onDebugToggleAutoSpawn, this);
    this.game.events.on(GAME_EVENTS.DEBUG_SPAWN_PROP, this.onDebugSpawnProp, this);
    this.game.events.on(GAME_EVENTS.DEBUG_SPAWN_PERK, this.onDebugSpawnPerk, this);
    this.game.events.on(GAME_EVENTS.DEBUG_SPAWN_CHEST, this.onDebugSpawnChest, this);
    this.game.events.on(GAME_EVENTS.DEBUG_LEVEL_UP, this.onDebugLevelUp, this);
    this.game.events.on(GAME_EVENTS.DEBUG_ADD_COINS, this.onDebugAddCoins, this);
    this.game.events.on(GAME_EVENTS.DEBUG_RESET_SHOP, this.onDebugResetShop, this);
    this.game.events.on(GAME_EVENTS.DEBUG_HEAL_PLAYER, this.onDebugHealPlayer, this);
    this.game.events.on(GAME_EVENTS.DEBUG_NEXT_ERA, this.onDebugNextEra, this);
    this.game.events.on(GAME_EVENTS.DEBUG_CLEAR_ENEMIES, this.onDebugClearEnemies, this);
    this.game.events.on(GAME_EVENTS.DEBUG_CHARGE_ULTIMATE, this.onDebugChargeUltimate, this);
    this.game.events.on(GAME_EVENTS.TOGGLE_FAST_ERAS, this.onToggleFastEras, this);
    this.game.events.on(GAME_EVENTS.SET_ERA, this.onSetEra, this);
    this.game.events.on(GAME_EVENTS.ERA_CHANGED, this.onEraChangedFeedback, this);
    this.game.events.on(GAME_EVENTS.SETTINGS_CHANGED, this.onSettingsChanged, this);
    this.game.events.on(GAME_EVENTS.ULTIMATE_REQUESTED, this.onUltimateRequested, this);
    this.game.events.on(GAME_EVENTS.BOSS_SPAWNED, this.onBossSpawnedFeedback, this);
    this.game.events.on(GAME_EVENTS.MINI_BOSS_SPAWNED, this.onMiniBossSpawnedFeedback, this);
    this.game.events.on(GAME_EVENTS.ENDLESS_WAVE_STARTED, this.onEndlessWaveStarted, this);
    this.game.events.on(GAME_EVENTS.UPGRADE_SELECTED, this.onUpgradeSelectedFeedback, this);
    this.game.events.on(GAME_EVENTS.CLAIM_VICTORY, this.onClaimVictory, this);
    this.game.events.on(GAME_EVENTS.START_ENDLESS, this.onStartEndless, this);
    this.events.on(Phaser.Scenes.Events.PAUSE, this.onScenePaused, this);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    if (!this.scene.isActive(SCENE_KEYS.UI)) {
      this.scene.launch(SCENE_KEYS.UI);
    }
    this.scene.bringToTop(SCENE_KEYS.UI);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.onShutdown, this);
  }

  public update(_time: number, delta: number): void {
    if (
      this.runEnded ||
      !this.player ||
      !this.inputSystem ||
      !this.gridSystem ||
      !this.waveSystem ||
      !this.combatSystem ||
      !this.pickupSystem ||
      !this.eraSystem ||
      !this.floatingTextSystem ||
      !this.enemyPool ||
      !this.gameState
    ) {
      return;
    }

    // Clamp dt so tab-switching does not cause large position jumps.
    const realDtMs = Math.min(delta, 100);
    const dtSeconds = realDtMs / 1000;
    // Cataclismo hitstop: 150 ms of heavily slowed simulation, FX keep real time.
    let dtMs = realDtMs;
    if (this.ultimateSlowmoMs > 0) {
      this.ultimateSlowmoMs = Math.max(0, this.ultimateSlowmoMs - realDtMs);
      dtMs = realDtMs * 0.3;
    }
    const simDtSeconds = dtMs / 1000;
    const smoothLerp = frameRateIndependentLerp(gameConfig.camera.followLerp, dtSeconds);
    this.cameras.main.setLerp(smoothLerp, smoothLerp);
    this.fxSystem?.update(dtSeconds);

    if (this.isDying) {
      this.stepDeathSequence(dtMs);
      return;
    }

    const moveInput = this.inputSystem.getMovementVector();
    this.player.update(
      simDtSeconds,
      dtMs,
      moveInput,
      this.gameState.statMultipliers.moveSpeed,
    );
    this.updateEraEvolution(realDtMs);

    const obstacleFix = this.obstacleSystem?.resolve(
      this.player.x,
      this.player.y,
      this.player.radius * 0.92,
    );
    if (obstacleFix) {
      this.player.setPosition(obstacleFix.x, obstacleFix.y);
    }

    this.gameState.updateBuffs(dtMs);
    this.updateFrenzyFeedback(dtMs);
    this.waveSystem.recycleOutOfRange(this.cameras.main, this.player);
    this.eraSystem.update(dtMs, this.cameras.main);
    this.waveSystem.update(dtMs, this.cameras.main, this.player);
    this.combatSystem.update(simDtSeconds, dtMs, this.player);
    this.floatingTextSystem.update(simDtSeconds, dtMs);
    this.floatingTextSystem.syncTextResolution(this.cameras.main.zoom);
    this.player.syncHpBar(this.gameState.hp, this.gameState.maxHp);

    if (this.gameState.hp <= 0) {
      this.startDeathSequence();
      return;
    }

    const shouldLevelUp = this.pickupSystem.update(
      simDtSeconds,
      dtMs,
      this.cameras.main,
      this.player,
    );
    this.player.syncHpBar(this.gameState.hp, this.gameState.maxHp);

    this.playerPositionState.x = this.player.x;
    this.playerPositionState.y = this.player.y;

    const activeEnemyCount = this.enemyPool.activeCount;
    if (this.registry.get(REGISTRY_KEYS.ACTIVE_ENEMIES) !== activeEnemyCount) {
      this.registry.set(REGISTRY_KEYS.ACTIVE_ENEMIES, activeEnemyCount);
    }

    const activeBoss = this.waveSystem.getActiveBoss();
    if (activeBoss) {
      this.bossSnapshot.name = activeBoss.name;
      this.bossSnapshot.hp = activeBoss.hp;
      this.bossSnapshot.maxHp = activeBoss.maxHp;
      if (this.registry.get(REGISTRY_KEYS.ACTIVE_BOSS) !== this.bossSnapshot) {
        this.registry.set(REGISTRY_KEYS.ACTIVE_BOSS, this.bossSnapshot);
      }
    } else if (this.registry.get(REGISTRY_KEYS.ACTIVE_BOSS) !== null) {
      this.registry.set(REGISTRY_KEYS.ACTIVE_BOSS, null);
    }

    this.updateTacticalCameraZoom(dtSeconds);
    this.gridSystem.update(this.cameras.main);
    this.obstacleSystem?.update(this.cameras.main);

    if (shouldLevelUp) {
      this.inputSystem.resetInputs();
      this.audioSystem?.playLevelUp();
      this.game.events.emit(GAME_EVENTS.LEVEL_UP);
    }
  }

  private startDeathSequence(): void {
    if (this.isDying || this.runEnded || !this.player) {
      return;
    }

    this.isDying = true;
    this.deathElapsedMs = 0;
    this.deathShattered = false;
    this.deathFadeStarted = false;
    this.evolutionActive = false;
    this.evolutionEra = undefined;

    this.inputSystem?.resetInputs();
    this.player.setTransforming(false);
    this.player.enterDeathImpact();
    this.audioSystem?.playPlayerDeath();
    this.shakeCamera(140, 0.0085);
    this.game.events.emit(GAME_EVENTS.PLAYER_DYING);
  }

  private stepDeathSequence(realDtMs: number): void {
    if (!this.player || !this.combatSystem || !this.floatingTextSystem || !this.gridSystem) {
      return;
    }

    this.deathElapsedMs += realDtMs;

    // Hold simulation completely frozen during brief impact hitstop
    if (this.deathElapsedMs < GameScene.DEATH_HITSTOP_MS) {
      return;
    }

    if (!this.deathShattered) {
      this.deathShattered = true;
      this.player.shatterHide();
      this.spawnDeathExplosion(this.player.x, this.player.y);
      this.cameras.main.zoomTo(
        1.38 * getRenderDpr() * this.viewportZoomScale,
        GameScene.DEATH_SEQUENCE_DURATION_MS - GameScene.DEATH_HITSTOP_MS,
        'Cubic.easeOut',
        true,
      );
    }

    const slowDtMs = realDtMs * GameScene.DEATH_SLOWMO_SCALE;
    const slowDtSec = slowDtMs / 1000;
    this.combatSystem.update(slowDtSec, slowDtMs, this.player);
    this.floatingTextSystem.update(slowDtSec, slowDtMs);
    this.fxSystem?.update(slowDtSec);
    this.gridSystem.update(this.cameras.main);

    if (this.deathElapsedMs >= GameScene.DEATH_SEQUENCE_DURATION_MS && !this.deathFadeStarted) {
      this.deathFadeStarted = true;
      this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
        this.endRun(false);
      });
      this.cameras.main.fadeOut(GameScene.DEATH_FADE_MS, 11, 10, 9);
    }
  }

  private updateTacticalCameraZoom(dtSeconds: number): void {
    if (
      !this.player ||
      this.isDying ||
      this.player.isDying ||
      !this.waveSystem ||
      this.evolutionActive
    ) {
      return;
    }
    const combatState = this.waveSystem.getTacticalCombatState();
    const tacticalTarget = resolveTacticalZoomMultiplier(combatState, gameConfig.camera);
    const levelZoom = computeLevelZoomMultiplier(
      this.gameState?.level ?? 1,
      gameConfig.camera,
    );
    const targetFactor = combineCameraZoom(
      tacticalTarget,
      levelZoom,
      gameConfig.camera.minCombinedZoom,
    );
    const zoomStep = frameRateIndependentLerp(gameConfig.camera.zoomLerp, dtSeconds);

    if (Math.abs(targetFactor - this.tacticalZoomFactor) < 0.0005) {
      this.tacticalZoomFactor = targetFactor;
    } else {
      this.tacticalZoomFactor += (targetFactor - this.tacticalZoomFactor) * zoomStep;
    }

    const camera = this.cameras.main;
    this.viewportZoomScale = this.computeViewportZoom();
    const targetZoom = getRenderDpr() * this.viewportZoomScale * this.tacticalZoomFactor;
    if (camera.zoom !== targetZoom) {
      camera.setZoom(targetZoom);
    }
  }

  /**
   * Keeps the visible world at the design size regardless of monitor size: a
   * 1920x1080 window zooms 1.5x, so sprites are not tiny on desktop.
   */
  private computeViewportZoom(): number {
    const viewport = getLogicalViewport(this.scale);
    return resolveViewportZoomScale(
      viewport.width,
      viewport.height,
      gameConfig.camera.designWidth,
      gameConfig.camera.designHeight,
      gameConfig.camera.minViewportScale,
      gameConfig.camera.maxViewportScale,
    );
  }

  private spawnDeathExplosion(x: number, y: number): void {
    const { squareKey, triangleKey, diamondKey, circleKey } = gameConfig.textures;
    const keys = [squareKey, diamondKey, triangleKey, circleKey];
    const tints = [0x4fd1c5, 0xf2ece1, 0xdba646, 0xef4444];

    for (let i = 0; i < GameScene.DEATH_SHARD_COUNT; i += 1) {
      const angle = (Math.PI * 2 * i) / GameScene.DEATH_SHARD_COUNT + (Math.random() - 0.5) * 0.28;
      const distance = 90 + Math.random() * 145;
      const size = 7 + Math.random() * 11;
      const shard = this.add
        .sprite(x, y, keys[i % keys.length])
        .setDisplaySize(size, size)
        .setTint(tints[i % tints.length])
        .setDepth(22)
        .setRotation(Math.random() * Math.PI * 2);

      this.deathShards.push(shard);

      this.tweens.add({
        targets: shard,
        x: x + Math.cos(angle) * distance,
        y: y + Math.sin(angle) * distance,
        rotation: shard.rotation + (Math.random() - 0.5) * 8,
        scaleX: shard.scaleX * 0.15,
        scaleY: shard.scaleY * 0.15,
        alpha: 0,
        duration: 640 + Math.random() * 260,
        ease: 'Cubic.easeOut',
      });
    }
  }

  private spawnCoinDropsForEnemy(enemy: Enemy): void {
    const chance =
      enemy.coinDropChanceOverride ??
      enemy.configRef?.coinDropChance ??
      gameConfig.coins.defaultDropChance;
    if (!enemy.isBoss && Math.random() >= chance) {
      return;
    }

    const coinValue =
      enemy.coinValueOverride ??
      enemy.configRef?.coinValue ??
      gameConfig.coins.defaultValue;
    const dropCount = Math.max(1, enemy.configRef?.coinDropCount ?? 1);
    for (let i = 0; i < dropCount; i += 1) {
      const angle = (Math.PI * 2 * i) / dropCount + Math.random() * 0.45;
      const dist =
        enemy.isBoss || enemy.isMiniBoss ? 14 + Math.random() * 26 : 6 + Math.random() * 10;
      this.pickupSystem?.spawnCoin(
        enemy.x + Math.cos(angle) * dist,
        enemy.y + Math.sin(angle) * dist,
        coinValue,
      );
    }
  }

  private endRun(victory: boolean): void {
    if (this.runEnded || !this.gameState || !this.eraSystem) {
      return;
    }
    this.runEnded = true;
    this.inputSystem?.resetInputs();
    this.audioSystem?.stopMusic();
    if (this.fxSystem) {
      this.fxSystem.update(0);
    }

    const endlessWave = this.gameState.endlessActive ? this.gameState.endlessWave : 0;
    const endlessRecord =
      endlessWave > 0 ? this.saveSystem?.recordEndlessWave(endlessWave) : undefined;

    const recordResult = this.saveSystem?.submitRun({
      kills: this.gameState.kills,
      level: this.gameState.level,
      survivedMs: this.eraSystem.statusSnapshot.elapsedMs,
      eraIndex: this.gameState.currentEraIndex,
      victory,
    });
    if (recordResult?.isNewRecord) {
      this.audioSystem?.playNewRecord();
    }

    const summary: GameOverSummary = {
      victory,
      survivedMs: this.eraSystem.statusSnapshot.elapsedMs,
      eraName: this.gameState.currentEraName,
      eraIndex: this.gameState.currentEraIndex,
      totalEras: erasData.eras.length,
      kills: this.gameState.kills,
      level: this.gameState.level,
      coinsEarned: this.gameState.coinsEarned,
      score: recordResult?.record.score,
      bestScore: recordResult?.record.score,
      isNewRecord: recordResult?.isNewRecord ?? false,
      fusions: [...this.fusedWeaponNames],
      endlessWave: endlessWave > 0 ? endlessWave : undefined,
      bestEndlessWave: endlessRecord?.best ?? this.saveSystem?.getBestEndlessWave(),
    };

    if (this.scene.isActive(SCENE_KEYS.UI)) {
      this.scene.stop(SCENE_KEYS.UI);
    }
    this.scene.start(SCENE_KEYS.GAME_OVER, summary);
  }

  private handleFocusLoss(): void {
    if (this.runEnded || this.isDying) {
      return;
    }
    this.inputSystem?.resetInputs();
    if (!this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.game.events.emit(GAME_EVENTS.REQUEST_PAUSE);
    }
  }

  private onScenePaused(): void {
    this.inputSystem?.resetInputs();
    this.saveSystem?.flush();
  }

  private onDebugSpawnEnemies(count: number): void {
    this.waveSystem?.spawnBurst(count, this.cameras.main, this.player);
  }

  private onDebugSpawnBoss(): void {
    this.eraSystem?.spawnCurrentEraBoss(this.cameras.main);
  }

  private onToggleFastEras(): void {
    if (!this.eraSystem) {
      return;
    }
    this.eraSystem.setFastMode(!this.eraSystem.isFastMode());
  }

  private onSetEra(eraId: string): void {
    this.eraSystem?.setEra(eraId);
  }

  private onDebugToggleGodMode(): void {
    if (!this.player) {
      return;
    }
    this.player.godMode = !this.player.godMode;
    this.registry.set(REGISTRY_KEYS.DEBUG_GOD_MODE, this.player.godMode);
  }

  private onDebugToggleAutoSpawn(): void {
    if (!this.waveSystem) {
      return;
    }
    const next = !this.waveSystem.isAutoSpawnEnabled();
    this.waveSystem.setAutoSpawnEnabled(next);
    this.registry.set(REGISTRY_KEYS.DEBUG_AUTO_SPAWN, next);
  }

  private onDebugSpawnProp(): void {
    if (!this.player || !this.pickupSystem) {
      return;
    }
    this.pickupSystem.spawnBreakablePropNearPlayer(this.player.x, this.player.y, 110);
  }

  private onDebugSpawnPerk(): void {
    if (!this.player || !this.pickupSystem) {
      return;
    }
    const angle = Math.random() * Math.PI * 2;
    this.pickupSystem.spawnRandomWorldPickup(
      this.player.x + Math.cos(angle) * 76,
      this.player.y + Math.sin(angle) * 76,
    );
  }

  private onDebugSpawnChest(): void {
    if (!this.player || !this.pickupSystem) {
      return;
    }
    const angle = Math.random() * Math.PI * 2;
    this.pickupSystem.spawnChest(
      this.player.x + Math.cos(angle) * 84,
      this.player.y + Math.sin(angle) * 84,
      'gold',
    );
  }

  private onDebugLevelUp(): void {
    if (!this.gameState || this.isDying || this.runEnded) {
      return;
    }
    const needed = Math.max(1, this.gameState.xpToNextLevel - this.gameState.xp);
    this.gameState.addXp(needed);
    if (this.gameState.canLevelUp()) {
      this.inputSystem?.resetInputs();
      this.audioSystem?.playLevelUp();
      this.game.events.emit(GAME_EVENTS.LEVEL_UP);
    }
  }

  private onDebugAddCoins(): void {
    const amount = 500;
    this.saveSystem?.addCoins(amount);
    if (this.gameState) {
      this.gameState.coinsEarned += amount;
    }
    this.audioSystem?.playCoinPickup();
  }

  private onDebugResetShop(): void {
    this.saveSystem?.resetShopUpgrades();
  }

  private onEraChangedFeedback(era?: EraConfig): void {
    if (era) {
      this.audioSystem?.setMusicEra(era.id);
      this.pickupSystem?.setCurrentEra(era.id);
      if (this.obstacleSystem) {
        this.obstacleSystem.setEra(era);
        this.obstacleSystem.invalidateVisuals();
        const fix = this.player
          ? this.obstacleSystem.resolve(this.player.x, this.player.y, this.player.radius * 0.92)
          : null;
        if (fix) {
          this.player?.setPosition(fix.x, fix.y);
        }
      }
    }
    if ((this.gameState?.currentEraIndex ?? 0) >= 1) {
      this.saveSystem?.unlockCharacter('primitive_berserker');
    }
    const cinematic = era ? this.startEraEvolution(era) : false;
    if (!cinematic) {
      this.shakeCamera(300, 0.0065);
      this.audioSystem?.playEraChange();
      this.applyCharacterStyle();
    }
    this.checkWeaponFusions();
  }

  /** Applies the archetype tint and class gear over the current era sprite. */
  private applyCharacterStyle(): void {
    if (!this.player || !this.characterConfig) {
      return;
    }
    this.player.applyCharacterStyle(parseHexColor(this.characterConfig.tintColor));
  }

  private onMiniBossSpawnedFeedback(): void {
    this.shakeCamera(320, 0.006);
    this.audioSystem?.playBossSpawn();
  }

  private onEndlessWaveStarted(payload: { wave: number }): void {
    if (payload.wave >= 3) {
      this.saveSystem?.unlockCharacter('technomancer');
    }
  }

  private onUltimateRequested(): void {
    if (!this.player || !this.combatSystem || this.isDying || this.runEnded) {
      return;
    }
    if (!this.combatSystem.triggerUltimate(this.player)) {
      return;
    }
    this.ultimateSlowmoMs = GameScene.ULTIMATE_SLOWMO_MS;
    this.shakeCamera(420, 0.012);
    this.game.events.emit(GAME_EVENTS.ULTIMATE_FIRED);
  }

  /** Applies persisted preferences to the live systems. */
  private applyUserSettings(): void {
    const settings = this.saveSystem?.getSettings();
    if (!settings) {
      return;
    }
    this.screenShakeEnabled = settings.screenShake;
    this.audioSystem?.setVolumes(settings.musicVolume, settings.sfxVolume);
    this.floatingTextSystem?.setDamageNumbersVisible(settings.showDamageNumbers);
  }

  private onSettingsChanged(settings: UserSettings): void {
    this.screenShakeEnabled = settings.screenShake;
    this.audioSystem?.setVolumes(settings.musicVolume, settings.sfxVolume);
    this.floatingTextSystem?.setDamageNumbersVisible(settings.showDamageNumbers);
  }

  private shakeCamera(durationMs: number, intensity: number): void {
    if (!this.screenShakeEnabled) {
      return;
    }
    this.cameras.main.shake(durationMs, intensity);
  }

  private onDebugHealPlayer(): void {
    if (!this.gameState || !this.player) {
      return;
    }
    this.gameState.heal(this.gameState.maxHp);
    this.player.syncHpBar(this.gameState.hp, this.gameState.maxHp);
  }

  private onDebugNextEra(): void {
    this.eraSystem?.forceNextEra();
  }

  private onDebugClearEnemies(): void {
    this.waveSystem?.clearEnemies();
    this.registry.set(REGISTRY_KEYS.ACTIVE_ENEMIES, this.enemyPool?.activeCount ?? 0);
    this.registry.set(REGISTRY_KEYS.ACTIVE_BOSS, null);
  }

  private onDebugChargeUltimate(): void {
    if (!this.gameState) {
      return;
    }
    this.gameState.ultimateCharge = this.gameState.ultimateMaxCharge;
  }

  /** Aura pulse, rising embers and world timer bar while Frenzy is active. */
  private updateFrenzyFeedback(dtMs: number): void {
    if (!this.player || !this.gameState) {
      return;
    }
    const remaining = this.gameState.frenzyRemainingMs;
    if (remaining <= 0) {
      this.player.setFrenzyRemaining(0);
      this.frenzyFxAccumulatorMs = 0;
      return;
    }

    const ratio = clamp(remaining / Math.max(1, this.gameState.frenzyDurationMs), 0, 1);
    this.player.setFrenzyRemaining(ratio);

    this.frenzyFxAccumulatorMs += dtMs;
    if (this.frenzyFxAccumulatorMs >= 90) {
      this.frenzyFxAccumulatorMs = 0;
      this.fxSystem?.frenzySpark(this.player.x, this.player.y);
    }
  }

  /**
   * Saiyan-style era evolution: 1.3 s of charged zoom, golden pillars and
   * lightning around the hero, then a flash, the new era sprite, a repulsion
   * shockwave and a smooth return to the normal camera. Each era change grants
   * ~1.6 s of invulnerability so the transformation is never punished.
   */
  private startEraEvolution(era: EraConfig): boolean {
    const previousPath = this.activeEraSpritePath;
    this.activeEraSpritePath = era.playerSpritePath ?? previousPath;
    if (!this.player || this.isDying || !era.playerSpritePath) {
      return false;
    }
    if (this.evolutionActive) {
      // A second era jump (debug) wins instantly instead of finishing the old pose.
      this.endEraEvolution();
      this.player.applyEraSprite(era.playerSpritePath);
      return false;
    }

    this.evolutionActive = true;
    this.evolutionElapsedMs = 0;
    this.evolutionClimaxDone = false;
    this.evolutionShakeAccumulatorMs = 0;
    this.evolutionFxAccumulatorMs = 0;
    this.evolutionEra = era;
    this.player.grantInvulnerability(GameScene.EVOLUTION_INVULNERABILITY_MS);
    this.player.setTransforming(true);
    // EraSystem swaps the texture before emitting; hold the old body until the flash.
    this.player.applyEraSprite(previousPath);
    this.audioSystem?.playEvolutionCharge(GameScene.EVOLUTION_DURATION_MS / 1000);
    this.shakeCamera(180, 0.002);
    return true;
  }

  private updateEraEvolution(dtMs: number): void {
    if (!this.evolutionActive || !this.player) {
      return;
    }

    this.evolutionElapsedMs += dtMs;
    const progress = Math.min(1, this.evolutionElapsedMs / GameScene.EVOLUTION_DURATION_MS);
    const camera = this.cameras.main;
    const zoomBase = getRenderDpr() * this.viewportZoomScale * this.tacticalZoomFactor;

    const climaxAt = GameScene.EVOLUTION_CLIMAX_PROGRESS;
    const zoomT =
      progress < climaxAt
        ? easeOutCubic(progress / climaxAt)
        : 1 - easeOutCubic((progress - climaxAt) / (1 - climaxAt));
    camera.setZoom(
      zoomBase * (1 + (GameScene.EVOLUTION_ZOOM_PEAK - 1) * Math.max(0, zoomT)),
    );

    this.evolutionShakeAccumulatorMs += dtMs;
    if (this.evolutionShakeAccumulatorMs >= 180 && progress < 0.85) {
      this.evolutionShakeAccumulatorMs = 0;
      this.shakeCamera(170, 0.0015 + 0.008 * progress);
    }

    this.evolutionFxAccumulatorMs += dtMs;
    if (this.evolutionFxAccumulatorMs >= 90 && progress < climaxAt) {
      this.evolutionFxAccumulatorMs = 0;
      this.fxSystem?.evolutionCharge(this.player.x, this.player.y, progress, 0xefc368);
    }

    if (!this.evolutionClimaxDone && progress >= climaxAt) {
      this.triggerEvolutionClimax();
    }

    if (progress >= 1) {
      this.endEraEvolution();
    }
  }

  private triggerEvolutionClimax(): void {
    if (!this.player || !this.evolutionEra) {
      return;
    }
    this.evolutionClimaxDone = true;
    const { x, y } = this.player;
    this.player.applyEraSprite(this.evolutionEra.playerSpritePath);
    this.player.setTransforming(false);
    this.applyCharacterStyle();

    this.fxSystem?.burst(x, y, 40, 0xffe9a8, {
      speedMin: 140,
      speedMax: 480,
      sizeMin: 4,
      sizeMax: 12,
      lifeMs: 760,
      drag: 2,
    });
    this.fxSystem?.ring(x, y, 300, 0xefc368, 620, 4);
    this.fxSystem?.ring(x, y, 180, 0x8ff5ea, 420, 2);
    this.combatSystem?.repelEnemiesAround(x, y, 280, 520);
    this.audioSystem?.playEvolutionClimax();
    this.cameras.main.flash(220, 255, 238, 190);
    this.shakeCamera(260, 0.009);
  }

  private endEraEvolution(): void {
    this.evolutionActive = false;
    this.evolutionEra = undefined;
    this.player?.setTransforming(false);
  }

  /**
   * Anachronistic weapon fusions: owning both era ingredients permanently
   * unlocks an evolved weapon. This is the main "build hunt" that invites
   * another run, because each fusion needs a deliberate two-weapon plan.
   */
  private checkWeaponFusions(): void {
    if (!this.gameState || this.runEnded) {
      return;
    }
    for (let i = 0; i < fusionsData.length; i += 1) {
      const fusion = fusionsData[i];
      if (this.gameState.unlockedWeapons.includes(fusion.weaponId)) {
        continue;
      }
      // Both ingredients plus one of them at max weapon level.
      if (!this.gameState.canFuseWeapon(fusion.requires)) {
        continue;
      }

      this.gameState.unlockWeapon(fusion.weaponId);
      this.fusedWeaponNames.push(fusion.name);
      this.audioSystem?.playFusion();
      this.shakeCamera(260, 0.006);
      if (this.player) {
        this.fxSystem?.ring(this.player.x, this.player.y, 240, 0xdba646, 620, 4);
        this.fxSystem?.burst(this.player.x, this.player.y, 28, 0xefc368, {
          speedMin: 120,
          speedMax: 380,
          sizeMin: 5,
          sizeMax: 12,
          lifeMs: 720,
          drag: 2.1,
        });
      }
      this.game.events.emit(GAME_EVENTS.WEAPON_FUSED, {
        name: fusion.name,
        description: fusion.description,
      });
    }
  }

  private onBossSpawnedFeedback(): void {
    this.shakeCamera(380, 0.008);
    this.audioSystem?.playBossSpawn();
  }

  private onUpgradeSelectedFeedback(): void {
    if (this.player && this.gameState) {
      this.player.syncHpBar(this.gameState.hp, this.gameState.maxHp);
    }
    this.shakeCamera(180, 0.004);
    this.checkWeaponFusions();
  }

  private onClaimVictory(): void {
    if (this.isDying) {
      return;
    }
    this.endRun(true);
  }

  /** Keeps the current build and starts the endless Overload waves. */
  private onStartEndless(): void {
    if (this.runEnded || this.isDying || !this.eraSystem || !this.gameState) {
      return;
    }
    this.eraSystem.startEndless(this.cameras.main);
    this.player?.grantInvulnerability(1600);
    this.audioSystem?.playEventAlert();
    this.shakeCamera(420, 0.01);
  }

  private onShutdown(): void {
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    this.events.off(Phaser.Scenes.Events.PAUSE, this.onScenePaused, this);
    this.game.events.off(GAME_EVENTS.DEBUG_SPAWN_ENEMIES, this.onDebugSpawnEnemies, this);
    this.game.events.off(GAME_EVENTS.DEBUG_SPAWN_BOSS, this.onDebugSpawnBoss, this);
    this.game.events.off(GAME_EVENTS.DEBUG_TOGGLE_GODMODE, this.onDebugToggleGodMode, this);
    this.game.events.off(GAME_EVENTS.DEBUG_TOGGLE_AUTO_SPAWN, this.onDebugToggleAutoSpawn, this);
    this.game.events.off(GAME_EVENTS.DEBUG_SPAWN_PROP, this.onDebugSpawnProp, this);
    this.game.events.off(GAME_EVENTS.DEBUG_SPAWN_PERK, this.onDebugSpawnPerk, this);
    this.game.events.off(GAME_EVENTS.DEBUG_SPAWN_CHEST, this.onDebugSpawnChest, this);
    this.game.events.off(GAME_EVENTS.DEBUG_LEVEL_UP, this.onDebugLevelUp, this);
    this.game.events.off(GAME_EVENTS.DEBUG_ADD_COINS, this.onDebugAddCoins, this);
    this.game.events.off(GAME_EVENTS.DEBUG_RESET_SHOP, this.onDebugResetShop, this);
    this.game.events.off(GAME_EVENTS.DEBUG_HEAL_PLAYER, this.onDebugHealPlayer, this);
    this.game.events.off(GAME_EVENTS.DEBUG_NEXT_ERA, this.onDebugNextEra, this);
    this.game.events.off(GAME_EVENTS.DEBUG_CLEAR_ENEMIES, this.onDebugClearEnemies, this);
    this.game.events.off(GAME_EVENTS.DEBUG_CHARGE_ULTIMATE, this.onDebugChargeUltimate, this);
    this.game.events.off(GAME_EVENTS.TOGGLE_FAST_ERAS, this.onToggleFastEras, this);
    this.game.events.off(GAME_EVENTS.SET_ERA, this.onSetEra, this);
    this.game.events.off(GAME_EVENTS.ERA_CHANGED, this.onEraChangedFeedback, this);
    this.game.events.off(GAME_EVENTS.SETTINGS_CHANGED, this.onSettingsChanged, this);
    this.game.events.off(GAME_EVENTS.ULTIMATE_REQUESTED, this.onUltimateRequested, this);
    this.game.events.off(GAME_EVENTS.BOSS_SPAWNED, this.onBossSpawnedFeedback, this);
    this.game.events.off(GAME_EVENTS.MINI_BOSS_SPAWNED, this.onMiniBossSpawnedFeedback, this);
    this.game.events.off(GAME_EVENTS.ENDLESS_WAVE_STARTED, this.onEndlessWaveStarted, this);
    this.game.events.off(GAME_EVENTS.UPGRADE_SELECTED, this.onUpgradeSelectedFeedback, this);
    this.game.events.off(GAME_EVENTS.CLAIM_VICTORY, this.onClaimVictory, this);
    this.game.events.off(GAME_EVENTS.START_ENDLESS, this.onStartEndless, this);

    for (let i = 0; i < this.deathShards.length; i += 1) {
      this.deathShards[i].destroy();
    }
    this.deathShards = [];

    this.saveSystem?.flush();
    this.audioSystem?.stopMusic();
    this.combatSystem?.reset();
    this.waveSystem?.reset();
    this.floatingTextSystem?.destroy();
    this.fxSystem?.destroy();
    this.enemyPool?.destroy();
    this.projectilePool?.destroy();
    this.enemyProjectilePool?.destroy();
    this.xpGemPool?.destroy();
    this.coinPool?.destroy();
    this.chestPool?.destroy();
    this.worldPickupPool?.destroy();
    this.breakablePropPool?.destroy();
    this.propSpatialGrid?.clear();
    this.inputSystem?.destroy();
    this.gridSystem?.destroy();
    this.obstacleSystem?.destroy();
    this.player?.destroy();

    this.combatSystem = undefined;
    this.waveSystem = undefined;
    this.pickupSystem = undefined;
    this.eraSystem = undefined;
    this.floatingTextSystem = undefined;
    this.fxSystem = undefined;
    this.spatialGrid = undefined;
    this.propSpatialGrid = undefined;
    this.enemyPool = undefined;
    this.projectilePool = undefined;
    this.enemyProjectilePool = undefined;
    this.xpGemPool = undefined;
    this.coinPool = undefined;
    this.chestPool = undefined;
    this.worldPickupPool = undefined;
    this.breakablePropPool = undefined;
    this.inputSystem = undefined;
    this.gridSystem = undefined;
    this.obstacleSystem = undefined;
    this.player = undefined;
  }
}

/** Fast-out easing for the evolution zoom ramp; clamps inputs to 0..1. */
function easeOutCubic(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return 1 - Math.pow(1 - t, 3);
}
