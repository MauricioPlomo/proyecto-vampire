export interface Vec2 {
  x: number;
  y: number;
}

export interface SpatialEntity {
  x: number;
  y: number;
  radius: number;
  active: boolean;
}

export interface JoystickOutput {
  vector: Vec2;
  knobX: number;
  knobY: number;
  strength: number;
}

export interface VirtualJoystickState {
  active: boolean;
  x: number;
  y: number;
}

export type UpgradeRarity = 'common' | 'rare' | 'legendary';

export type UpgradeStatType =
  | 'damage'
  | 'fireRate'
  | 'moveSpeed'
  | 'magnetRadius'
  | 'maxHp'
  | 'extraProjectile'
  | 'extraOrbitStone'
  | 'pierce'
  | 'unlockWeapon'
  | 'weaponLevel'
  | 'heal'
  | 'coins';

export interface UpgradeConfig {
  id: string;
  title: string;
  description: string;
  rarity: UpgradeRarity;
  stat: UpgradeStatType;
  value: number;
  weaponId?: string;
  eraId?: string;
  repeatable?: boolean;
  /** Weapon-level card: level this card raises the weapon to (2-5). */
  weaponLevel?: number;
  /** Bonus applied to that weapon only, on top of the level itself. */
  weaponDamageBonus?: number;
  weaponFireRateBonus?: number;
}

export type WorldPickupEffect = 'heal' | 'magnetAll' | 'frenzy' | 'gold';

export type ArcanaEffectId =
  | 'seismic_bounce'
  | 'vital_overload'
  | 'crystal_pact'
  | 'temporal_echo'
  | 'gravitational_magnet'
  | 'war_alchemy';

export interface ArcanaConfig {
  id: string;
  name: string;
  description: string;
  effect: ArcanaEffectId;
  accentColor: string;
}

export interface CharacterModifiers {
  damage?: number;
  fireRate?: number;
  maxHp?: number;
  projectileRange?: number;
  pierce?: number;
  ultimateCharge?: number;
}

export interface CharacterUnlockConfig {
  kind: 'default' | 'coinsOrEra' | 'achievement';
  cost?: number;
  eraIndex?: number;
  victory?: boolean;
  endlessWave?: number;
}

/** Class emblem drawn on the hero cards and worn as pauldrons in game. */
export type CharacterClassEmblem = 'chrono' | 'berserker' | 'techno';

export interface CharacterConfig {
  id: string;
  name: string;
  description: string;
  startingWeaponId: string;
  classEmblem?: CharacterClassEmblem;
  tintColor: string;
  auraColor: string;
  modifiers: CharacterModifiers;
  unlock: CharacterUnlockConfig;
}

export type ChestKind = 'gold' | 'final' | 'arcane';

export interface WorldPickupConfig {
  id: string;
  name: string;
  effect: WorldPickupEffect;
  value: number;
  overflowXp?: number;
  durationMs?: number;
  color: string;
  textureKey: string;
  spritePath?: string;
  weight: number;
}

export interface BreakablePropConfig {
  id: string;
  name: string;
  textureKey: string;
  spritePath?: string;
  size: number;
  radius: number;
  maxHp: number;
  color: string;
  hitFlashColor: string;
}

export interface PickupsDataConfig {
  enemyDropChance: number;
  pickupSettings: {
    size: number;
    radius: number;
    magnetSpeed: number;
    despawnDistanceMultiplier: number;
  };
  propsSettings: {
    spawnIntervalMs: number;
    maxActive: number;
    initialCount: number;
    spawnMarginPx: number;
    dropChance: number;
    minorMinCount?: number;
    minorMaxCount?: number;
    minorGemValue?: number;
    minorCoinValue?: number;
    minorCoinChance?: number;
  };
  pickups: Record<string, WorldPickupConfig>;
  propsByEra: Record<string, BreakablePropConfig[]>;
}

export interface RarityStyleConfig {
  label: string;
  borderColor: string;
  badgeColor: string;
}

export interface UpgradesDataConfig {
  rarityWeights: Record<UpgradeRarity, number>;
  chestRarityWeights: Record<UpgradeRarity, number>;
  rarityColors: Record<UpgradeRarity, RarityStyleConfig>;
  upgrades: UpgradeConfig[];
}

export interface StatMultipliers {
  damage: number;
  fireRate: number;
  moveSpeed: number;
  magnetRadius: number;
}

export type ObstacleShape = 'rock' | 'ruin' | 'barrier';

export interface EraObstacleConfig {
  density: number;
  shape: ObstacleShape;
  fillColor: string;
  edgeColor: string;
  accentColor: string;
}

export interface EraConfig {
  id: string;
  /** Elite mini-boss spawned when the era clock reaches 50%. */
  miniBossId?: string;
  name: string;
  durationSeconds: number;
  fastDurationSeconds: number;
  backgroundColor: string;
  gridColor: string;
  majorGridColor: string;
  axisColor: string;
  accentColor: string;
  obstacles?: EraObstacleConfig;
  floorSpritePath?: string;
  playerSpritePath?: string;
  enemyIds: string[];
  bossId: string;
  unlockWeaponIds: string[];
  spawnIntervalMs: number;
  enemiesPerSpawn: number;
}

export type RandomEventKind = 'swarm' | 'elite_squad' | 'firing_line' | 'golden_horde';

export interface RandomEventConfig {
  id: RandomEventKind;
  title: string;
  bannerColor: string;
  count: number;
  hpMultiplier: number;
  speedMultiplier: number;
  xpMultiplier: number;
  coinMultiplier: number;
  guaranteedCoinDrop: boolean;
}

export interface RandomEventsDataConfig {
  minIntervalMs: number;
  maxIntervalMs: number;
  firstEventMinMs: number;
  firstEventMaxMs: number;
  events: Record<RandomEventKind, RandomEventConfig>;
}

export interface RandomEventStartedPayload {
  id: RandomEventKind;
  title: string;
  bannerColor: string;
}

export interface ErasDataConfig {
  debugFastEras: boolean;
  transitionDurationMs: number;
  eras: EraConfig[];
  randomEvents?: RandomEventsDataConfig;
}

export interface GameOverSummary {
  victory: boolean;
  survivedMs: number;
  eraName: string;
  eraIndex: number;
  totalEras: number;
  kills: number;
  level: number;
  coinsEarned: number;
  score?: number;
  bestScore?: number;
  isNewRecord?: boolean;
  fusions?: string[];
  endlessWave?: number;
  bestEndlessWave?: number;
}

export type MetaUpgradeStatType =
  | 'maxHp'
  | 'damage'
  | 'moveSpeed'
  | 'magnetRadius'
  | 'coinGain'
  | 'rerolls'
  | 'skips'
  | 'banishes';

export interface MetaUpgradeConfig {
  id: string;
  title: string;
  description: string;
  stat: MetaUpgradeStatType;
  valuePerLevel: number;
  maxLevel: number;
  baseCost: number;
  costMultiplier: number;
  formatSuffix?: string;
  formatAsPercent?: boolean;
  accentColor: string;
}

export interface MetaUpgradesDataConfig {
  upgrades: MetaUpgradeConfig[];
}

export interface MetaRunBonuses {
  maxHp: number;
  damage: number;
  moveSpeed: number;
  magnetRadius: number;
  coinGain: number;
  startingProjectiles: number;
  fireRate: number;
  /** Level-up actions bought in the Forge; refreshed at the start of each run. */
  rerolls: number;
  skips: number;
  banishes: number;
}

/** Persistent user preferences stored alongside the run save. */
export interface UserSettings {
  musicVolume: number;
  sfxVolume: number;
  showDamageNumbers: boolean;
  screenShake: boolean;
  showFps: boolean;
  devToolsEnabled: boolean;
}

export type EnemyArchetype = 'chaser' | 'shooter' | 'charger' | 'boss';

/** Unique telegraphed attacks used by each era boss. */
export type BossAbilityId =
  | 'seismic_slam'
  | 'magma_rain'
  | 'spore_nova'
  | 'cursed_pools'
  | 'laser_sweep'
  | 'missile_barrage';

/** Era-flavoured enemy shot: jagged spinning rock, steel bolt or plasma dart. */
export type EnemyProjectileStyle = 'stone_shard' | 'crossbow_bolt' | 'plasma_dart';

export interface EnemyConfig {
  id: string;
  name: string;
  archetype?: EnemyArchetype;
  isBoss?: boolean;
  /** Mid-era elite: 1.35x visual size, violet aura and a telegraphed attack. */
  isMiniBoss?: boolean;
  maxConcurrent?: number;
  textureKey: string;
  spritePath?: string;
  size: number;
  radius: number;
  color: string;
  hitFlashColor: string;
  hitFlashDurationMs: number;
  speed: number;
  maxHp: number;
  contactDamage: number;
  xpValue: number;
  coinDropChance?: number;
  coinValue?: number;
  coinDropCount?: number;
  knockbackResistance?: number;
  preferredRange?: number;
  telegraphMs?: number;
  fireCooldownMs?: number;
  projectileSpeed?: number;
  projectileDamage?: number;
  projectileColor?: string;
  projectileRadius?: number;
  projectileSize?: number;
  /** Replaces the generic glowing ball with an era-specific oriented projectile. */
  projectileStyle?: EnemyProjectileStyle;
  triggerRange?: number;
  dashDurationMs?: number;
  dashSpeedMultiplier?: number;
  dashCooldownMs?: number;
  /** Bosses cycle through these attacks in order, each with an 0.85 s ground telegraph. */
  bossAbilities?: BossAbilityId[];
  bossAbilityIntervalMs?: number;
}

export type WeaponKind =
  | 'projectile'
  | 'orbit'
  | 'aura'
  | 'chain'
  | 'nova'
  | 'rain'
  | 'missiles';

export interface WeaponConfig {
  id: string;
  name: string;
  textureKey: string;
  spritePath?: string;
  size: number;
  radius: number;
  color: string;
  damage: number;
  cooldownMs: number;
  projectileSpeed: number;
  range: number;
  lifetimeMs: number;
  pierce: number;
  kind?: WeaponKind;
  /** Orbiting weapons: distance to the player, number of shards and angular speed (rad/s). */
  orbitRadius?: number;
  orbitCount?: number;
  orbitSpeed?: number;
  orbitHitCooldownMs?: number;
  /** Aura weapons: damage radius and tick period. */
  auraRadius?: number;
  auraTickMs?: number;
  /** Chain weapons: extra jumps and jump search radius. */
  chainCount?: number;
  chainRange?: number;
  /** Nova weapons: spears fired at once in a full 360° ring. */
  novaCount?: number;
  /** Arrow rain: arrows per volley, telegraph delay and impact spread. */
  rainArrows?: number;
  rainTelegraphMs?: number;
  rainRadius?: number;
  rainSpread?: number;
  /** Missile salvo: staggered homing shots and their turn rate (rad/s). */
  missileCount?: number;
  missileIntervalMs?: number;
  homingTurnRate?: number;
  /** Area damage dealt where the projectile lands (0 disables it). */
  splashRadius?: number;
  /** Procedural trail size in pixels for high-impact weapons. */
  trailSize?: number;
  /** Keep the generated texture colours instead of tinting with `color`. */
  keepTextureColor?: boolean;
  /** Width/height ratio of elongated weapon sprites (spears, arrows, missiles). */
  projectileAspect?: number;
}

/** A permanent weapon evolution unlocked by owning both ingredients. */
export interface FusionConfig {
  id: string;
  name: string;
  description: string;
  requires: [string, string];
  weaponId: string;
}

export interface ActiveBossSnapshot {
  name: string;
  hp: number;
  maxHp: number;
}

export interface GameConfig {
  /** Mandatory lockout after each Cataclismo cast, in milliseconds. */
  ultimateCooldownMs: number;
  display: {
    width: number;
    height: number;
    backgroundColor: string;
  };
  textures: {
    size: number;
    squareKey: string;
    circleKey: string;
    triangleKey: string;
    diamondKey: string;
    hexagonKey: string;
    boltKey: string;
    chestKey: string;
    coinKey: string;
  };
  world: {
    gridCellSize: number;
    majorGridEvery: number;
    gridColor: string;
    majorGridColor: string;
    axisColor: string;
    gridLineAlpha: number;
    majorGridLineAlpha: number;
  };
  camera: {
    followLerp: number;
    roundPixels: boolean;
    normalZoom: number;
    eventZoom: number;
    bossZoom: number;
    zoomLerp: number;
    designWidth: number;
    designHeight: number;
    minViewportScale: number;
    maxViewportScale: number;
    /** Progressive pull-back from level 1 to the late-game level. */
    levelZoomStart: number;
    levelZoomEnd: number;
    levelZoomStartLevel: number;
    levelZoomEndLevel: number;
    /** Hard floor shared by level and boss/event zoom. */
    minCombinedZoom: number;
  };
  player: {
    spawnX: number;
    spawnY: number;
    speed: number;
    size: number;
    maxHp: number;
    invulnerabilityMs: number;
    color: string;
    hitFlashColor: string;
    hitFlashDurationMs: number;
    textureKey: string;
    spritePath?: string;
    hpBar: {
      width: number;
      height: number;
      offsetY: number;
      bgColor: string;
      borderColor: string;
      highColor: string;
      midColor: string;
      lowColor: string;
    };
  };
  pools: {
    enemies: number;
    projectiles: number;
    enemyProjectiles: number;
    xpGems: number;
    coins: number;
    chests: number;
    breakableProps: number;
    worldPickups: number;
    floatingTexts: number;
  };
  balance: {
    maxMagnetMultiplier: number;
    maxHpCap: number;
    maxMoveSpeedMultiplier: number;
    enemyHpScalingPerMinute: number;
    enemySpeedScalingPerMinute: number;
    eraHpStepBonus: number;
    eraSpeedStepBonus: number;
    lateGameStartMinute: number;
    lateGameHpScalingPerMinute: number;
    maxEnemySpeedScale: number;
    bossHpScalingPerMinute: number;
  };
  spatialGrid: {
    cellSize: number;
  };
  waves: {
    spawnIntervalMs: number;
    enemiesPerSpawn: number;
    spawnMarginPx: number;
    maxAutoEnemies: number;
    debugBurstCount: number;
    despawnDistanceMultiplier: number;
    directionalSpawnBias: number;
  };
  eras: {
    debugFastEras: boolean;
  };
  xpGems: {
    textureKey: string;
    spritePath?: string;
    size: number;
    radius: number;
    color: string;
    mergedColor: string;
    mergeThreshold: number;
    baseMagnetRadius: number;
    magnetSpeed: number;
  };
  coins: {
    textureKey: string;
    spritePath?: string;
    size: number;
    radius: number;
    color: string;
    mergedColor: string;
    mergeThreshold: number;
    magnetSpeed: number;
    defaultDropChance: number;
    defaultValue: number;
  };
  chest: {
    textureKey: string;
    spritePath?: string;
    size: number;
    radius: number;
    color: string;
  };
  joystick: {
    baseRadius: number;
    knobRadius: number;
    maxDistance: number;
    deadZone: number;
    baseColor: string;
    baseAlpha: number;
    strokeColor: string;
    strokeAlpha: number;
    knobColor: string;
    knobAlpha: number;
  };
  ui: {
    hudMargin: number;
    xpBarHeight: number;
    fpsUpdateIntervalMs: number;
  };
}
