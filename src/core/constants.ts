export const SCENE_KEYS = {
  BOOT: 'BootScene',
  MENU: 'MenuScene',
  GAME: 'GameScene',
  UI: 'UIScene',
  GAME_OVER: 'GameOverScene',
} as const;

export const REGISTRY_KEYS = {
  VIRTUAL_JOYSTICK: 'virtualJoystick',
  PLAYER_POSITION: 'playerPosition',
  ACTIVE_ENEMIES: 'activeEnemies',
  GAME_STATE: 'gameState',
  ERA_STATUS: 'eraStatus',
  AUDIO_SYSTEM: 'audioSystem',
  SAVE_SYSTEM: 'saveSystem',
  ACTIVE_BOSS: 'activeBoss',
  DEBUG_GOD_MODE: 'debugGodMode',
  DEBUG_AUTO_SPAWN: 'debugAutoSpawn',
} as const;

/**
 * World render depths: loot stays above the floor/props but strictly below
 * enemy shadows (4) and the player (9+), so nothing ever floats over a body.
 */
/**
 * Stone-era walk spritesheet: two 64x64 caveman frames packed side by side.
 * Shared by BootScene (loader + animation) and Player (era sprite swap).
 */
export const PLAYER_STONE_WALK = {
  path: 'assets/entities/player_stone_walk.png',
  /** Static Stone-era body that the sheet replaces in game. */
  idlePath: 'assets/entities/player_stone.png',
  frameWidth: 64,
  frameHeight: 64,
  animationKey: 'player_stone_walk',
  frameRate: 7.5,
} as const;

export const WORLD_DEPTHS = {
  obstacle: 1.6,
  breakableProp: 2.2,
  xpGem: 2.4,
  coin: 2.5,
  worldPickupRing: 2.55,
  worldPickup: 2.6,
  chestRing: 2.65,
  chest: 2.7,
  groundMarker: 3,
} as const;

export const GAME_EVENTS = {
  DEBUG_SPAWN_ENEMIES: 'debug-spawn-enemies',
  DEBUG_SPAWN_BOSS: 'debug-spawn-boss',
  DEBUG_TOGGLE_GODMODE: 'debug-toggle-godmode',
  DEBUG_TOGGLE_AUTO_SPAWN: 'debug-toggle-auto-spawn',
  DEBUG_SPAWN_PROP: 'debug-spawn-prop',
  DEBUG_SPAWN_PERK: 'debug-spawn-perk',
  DEBUG_SPAWN_CHEST: 'debug-spawn-chest',
  DEBUG_LEVEL_UP: 'debug-level-up',
  DEBUG_ADD_COINS: 'debug-add-coins',
  DEBUG_RESET_SHOP: 'debug-reset-shop',
  DEBUG_HEAL_PLAYER: 'debug-heal-player',
  DEBUG_NEXT_ERA: 'debug-next-era',
  DEBUG_CLEAR_ENEMIES: 'debug-clear-enemies',
  SETTINGS_CHANGED: 'settings-changed',
  TOGGLE_FAST_ERAS: 'toggle-fast-eras',
  SET_ERA: 'set-era',
  RESET_INPUTS: 'reset-inputs',
  REQUEST_PAUSE: 'request-pause',
  RESUME_GAME: 'resume-game',
  RESTART_GAME: 'restart-game',
  PLAYER_DAMAGED: 'player-damaged',
  PLAYER_DYING: 'player-dying',
  LEVEL_UP: 'level-up',
  CHEST_OPENED: 'chest-opened',
  FINAL_CHEST_COMPLETED: 'final-chest-completed',
  CLAIM_VICTORY: 'claim-victory',
  START_ENDLESS: 'start-endless',
  ENDLESS_STARTED: 'endless-started',
  ENDLESS_WAVE_STARTED: 'endless-wave-started',
  BOSS_SPAWNED: 'boss-spawned',
  MINI_BOSS_SPAWNED: 'mini-boss-spawned',
  EVENT_WAVE_STARTED: 'event-wave-started',
  UPGRADE_SELECTED: 'upgrade-selected',
  ERA_CHANGED: 'era-changed',
  WEAPON_FUSED: 'weapon-fused',
  ULTIMATE_REQUESTED: 'ultimate-requested',
  FRENZY_ACTIVATED: 'frenzy-activated',
  DEBUG_CHARGE_ULTIMATE: 'debug-charge-ultimate',
  ULTIMATE_FIRED: 'ultimate-fired',
} as const;
