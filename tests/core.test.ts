import { describe, expect, it, vi } from 'vitest';
import {
  GameState,
  MAX_WEAPON_LEVEL,
  ULTIMATE_CHARGE_PER_BOSS,
  ULTIMATE_CHARGE_PER_GEM,
  ULTIMATE_CHARGE_PER_KILL,
  ULTIMATE_COOLDOWN_MS,
  ULTIMATE_MAX_CHARGE,
  computeXpForNextLevel,
} from '../src/core/GameState';
import { WORLD_DEPTHS } from '../src/core/constants';
import { computeRunScore } from '../src/core/records';
import {
  DEFAULT_OBSTACLE_THEME,
  OBSTACLE_CHUNK_SIZE,
  OBSTACLE_SAFE_RADIUS,
  generateChunkObstacles,
  rectDistanceSquared,
  resolveCircleFromRect,
  type ObstacleRect,
} from '../src/core/obstacles';
import { combineCameraZoom, computeLevelZoomMultiplier } from '../src/core/cameraZoom';
import {
  ENDLESS_WAVE_INTERVAL_MS,
  computeEndlessRewards,
  computeEndlessScaling,
  computeEndlessWave,
} from '../src/core/endless';
import { computeWalkPose, resolveViewportZoomScale } from '../src/core/math';
import { computeForgeGrid, computeHeroGrid, computeMenuLayout } from '../src/ui/menuLayout';
import { collectOrbitPropHits, pruneOrbitHits } from '../src/core/orbitHits';
import {
  ORBIT_FRENZY_SPIN_MULTIPLIER,
  ORBIT_MAX_STONES,
  computeOrbitAngle,
  computeOrbitLayout,
  computeOrbitSlotAngle,
  computeOrbitSpinMultiplier,
  computeOrbitStoneCount,
} from '../src/core/orbitMotion';
import {
  ULTIMATE_BOSS_MAX_HP_RATIO,
  computeUltimateDamage,
  computeUltimateKillCharge,
} from '../src/core/ultimate';
import {
  getActiveEnemyCap,
  getAvailableSpawnSlots,
  getBossAdjustedSpawnInterval,
} from '../src/core/waveScaling';
import type { MetaUpgradeConfig, UpgradeConfig, UpgradesDataConfig } from '../src/core/types';
import { computeNovaSpearCount, findDensestCluster } from '../src/core/weaponMath';
import {
  arcanasData,
  charactersData,
  erasData,
  gameConfig,
  upgradesData,
  weaponsConfig,
} from '../src/config';
import { EraSystem } from '../src/systems/EraSystem';
import {
  DEFAULT_USER_SETTINGS,
  SaveSystem,
  type StorageLike,
} from '../src/systems/SaveSystem';

interface MemoryStorage extends StorageLike {
  data: Map<string, string>;
}

function createMemoryStorage(): MemoryStorage {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function createUpgrade(partial: Partial<UpgradeConfig> & Pick<UpgradeConfig, 'id'>): UpgradeConfig {
  return {
    title: partial.id,
    description: '',
    rarity: 'common',
    stat: 'damage',
    value: 0.1,
    ...partial,
  };
}

function createUpgradesConfig(upgrades: UpgradeConfig[]): UpgradesDataConfig {
  const style = { label: 'x', borderColor: '#ffffff', badgeColor: '#000000' };
  return {
    rarityWeights: { common: 72, rare: 22, legendary: 6 },
    chestRarityWeights: { common: 10, rare: 55, legendary: 35 },
    rarityColors: { common: style, rare: style, legendary: style },
    upgrades,
  };
}

describe('computeXpForNextLevel', () => {
  it('starts at 7 XP and never decreases', () => {
    expect(computeXpForNextLevel(1)).toBe(7);
    for (let level = 2; level <= 30; level += 1) {
      expect(computeXpForNextLevel(level)).toBeGreaterThan(computeXpForNextLevel(level - 1));
    }
  });
});

describe('GameState', () => {
  it('consumes a level up while preserving overflow XP', () => {
    const state = new GameState(100);
    state.addXp(20);

    expect(state.canLevelUp()).toBe(true);
    expect(state.consumeLevelUp()).toBe(true);
    expect(state.level).toBe(2);
    // Level 1 costs 7 XP, so 20 XP leaves 13 carried into level 2.
    expect(state.xp).toBe(13);
    expect(state.xpToNextLevel).toBe(computeXpForNextLevel(2));
  });

  it('carries fractional coin bonuses between grants', () => {
    const state = new GameState(100);
    state.coinGainMultiplier = 1.5;

    const granted = state.addCoins(1) + state.addCoins(1) + state.addCoins(1);

    expect(granted).toBe(4);
    expect(state.coinsEarned).toBe(4);
  });

  it('always returns the requested number of upgrade cards', () => {
    const state = new GameState(100);
    const config = createUpgradesConfig([
      createUpgrade({ id: 'damage_up', rarity: 'common', stat: 'damage' }),
      createUpgrade({ id: 'fire_rate_up', rarity: 'rare', stat: 'fireRate' }),
      createUpgrade({ id: 'coins_up', rarity: 'common', stat: 'coins', value: 5, repeatable: true }),
    ]);

    const picks = state.rollUpgradeChoices(3, config, () => 0.5);

    expect(picks).toHaveLength(3);
    expect(new Set(picks.map((pick) => pick.id)).size).toBe(3);
  });

  it('rolls rarities by configured weight instead of guaranteeing one of each', () => {
    const state = new GameState(100);
    // One distinct effect per card so this measures rarity weights, not dedupe.
    const config = createUpgradesConfig([
      createUpgrade({ id: 'c1', rarity: 'common', stat: 'damage' }),
      createUpgrade({ id: 'c2', rarity: 'common', stat: 'fireRate' }),
      createUpgrade({ id: 'r1', rarity: 'rare', stat: 'moveSpeed' }),
      createUpgrade({ id: 'r2', rarity: 'rare', stat: 'magnetRadius' }),
      createUpgrade({ id: 'l1', rarity: 'legendary', stat: 'maxHp' }),
      createUpgrade({ id: 'l2', rarity: 'legendary', stat: 'pierce' }),
    ]);

    // rng 0 lands on the heaviest rarity every time: both commons, then the
    // weights re-normalize over the rarities that still have cards.
    const picks = state.rollUpgradeChoices(3, config, () => 0);

    expect(picks.map((pick) => pick.rarity)).toEqual(['common', 'common', 'rare']);
    expect(new Set(picks.map((pick) => pick.id)).size).toBe(3);
  });

  it('honors weight overrides such as the richer chest table', () => {
    const state = new GameState(100);
    const config = createUpgradesConfig([
      createUpgrade({ id: 'c1', rarity: 'common' }),
      createUpgrade({ id: 'r1', rarity: 'rare' }),
      createUpgrade({ id: 'r2', rarity: 'rare' }),
      createUpgrade({ id: 'l1', rarity: 'legendary' }),
    ]);

    const legendaryOnly = state.rollUpgradeChoices(1, config, () => 0, {
      common: 0,
      rare: 0,
      legendary: 100,
    });
    expect(legendaryOnly[0]?.rarity).toBe('legendary');

    // 0.5 of the chest table (10 common / 55 rare / 35 legendary) is rare.
    const chestRoll = state.rollUpgradeChoices(1, config, () => 0.5, config.chestRarityWeights);
    expect(chestRoll[0]?.rarity).toBe('rare');
  });

  it('fills the ultimate meter from kills and gems, then consumes it once', () => {
    const state = new GameState(100);

    for (let i = 0; i < 70; i += 1) {
      state.addUltimateCharge(ULTIMATE_CHARGE_PER_KILL);
      state.addUltimateCharge(ULTIMATE_CHARGE_PER_GEM);
    }
    expect(state.isUltimateReady()).toBe(false);
    expect(Math.round(state.ultimateCharge)).toBe(70);

    for (let i = 0; i < 30; i += 1) {
      state.addUltimateCharge(ULTIMATE_CHARGE_PER_KILL);
      state.addUltimateCharge(ULTIMATE_CHARGE_PER_GEM);
    }
    expect(state.ultimateCharge).toBe(ULTIMATE_MAX_CHARGE);
    expect(state.isUltimateReady()).toBe(true);

    state.addUltimateCharge(500);
    expect(state.ultimateCharge).toBe(ULTIMATE_MAX_CHARGE);

    expect(state.consumeUltimate()).toBe(true);
    expect(state.ultimateCharge).toBe(0);
    expect(state.consumeUltimate()).toBe(false);
  });

  it('enforces the 25 s Cataclismo cooldown even with a full meter', () => {
    const state = new GameState(100);
    expect(gameConfig.ultimateCooldownMs).toBe(25000);
    expect(state.ultimateCooldownDurationMs).toBe(ULTIMATE_COOLDOWN_MS);

    state.addUltimateCharge(ULTIMATE_MAX_CHARGE);
    expect(state.canCastUltimate()).toBe(true);
    expect(state.consumeUltimate()).toBe(true);
    expect(state.ultimateCooldownRemainingMs).toBe(ULTIMATE_COOLDOWN_MS);
    expect(state.getUltimateCooldownSeconds()).toBe(25);

    // A crowd wipe refills the meter instantly, but the lockout still blocks it.
    state.addUltimateCharge(ULTIMATE_MAX_CHARGE);
    expect(state.isUltimateReady()).toBe(true);
    expect(state.canCastUltimate()).toBe(false);
    expect(state.consumeUltimate()).toBe(false);

    state.updateBuffs(7000);
    expect(state.getUltimateCooldownSeconds()).toBe(18);
    expect(state.canCastUltimate()).toBe(false);

    state.updateBuffs(18000);
    expect(state.ultimateCooldownRemainingMs).toBe(0);
    expect(state.canCastUltimate()).toBe(true);
    expect(state.consumeUltimate()).toBe(true);
  });

  it('grants no Ulti charge for kills scored by the Cataclismo itself', () => {
    expect(
      computeUltimateKillCharge(
        ULTIMATE_CHARGE_PER_KILL,
        ULTIMATE_CHARGE_PER_BOSS,
        false,
        true,
      ),
    ).toBe(0);
    expect(
      computeUltimateKillCharge(
        ULTIMATE_CHARGE_PER_KILL,
        ULTIMATE_CHARGE_PER_BOSS,
        true,
        true,
      ),
    ).toBe(0);
    expect(
      computeUltimateKillCharge(
        ULTIMATE_CHARGE_PER_KILL,
        ULTIMATE_CHARGE_PER_BOSS,
        false,
        false,
      ),
    ).toBe(ULTIMATE_CHARGE_PER_KILL);
    expect(
      computeUltimateKillCharge(
        ULTIMATE_CHARGE_PER_KILL,
        ULTIMATE_CHARGE_PER_BOSS,
        true,
        false,
      ),
    ).toBe(ULTIMATE_CHARGE_PER_BOSS);
  });

  it('clears the ultimate charge (and cooldown) when a new run resets the state', () => {
    const state = new GameState(100);
    state.addUltimateCharge(60);
    state.addUltimateCharge(100);
    expect(state.isUltimateReady()).toBe(true);

    state.reset();
    expect(state.ultimateCharge).toBe(0);
    expect(state.isUltimateReady()).toBe(false);

    // The meter charges again from zero after the reset.
    state.addUltimateCharge(ULTIMATE_CHARGE_PER_GEM);
    expect(state.ultimateCharge).toBeCloseTo(ULTIMATE_CHARGE_PER_GEM);
  });

  it('never offers two cards of the same effect in one roll', () => {
    const state = new GameState(100);
    const config = createUpgradesConfig([
      createUpgrade({ id: 'damage_common', rarity: 'common', stat: 'damage' }),
      createUpgrade({ id: 'damage_rare', rarity: 'rare', stat: 'damage' }),
      createUpgrade({ id: 'damage_legendary', rarity: 'legendary', stat: 'damage' }),
      createUpgrade({ id: 'cadence_common', rarity: 'common', stat: 'fireRate' }),
      createUpgrade({ id: 'cadence_rare', rarity: 'rare', stat: 'fireRate' }),
      createUpgrade({ id: 'hp_common', rarity: 'common', stat: 'maxHp' }),
      createUpgrade({
        id: 'unlock_crossbow',
        rarity: 'rare',
        stat: 'unlockWeapon',
        weaponId: 'crossbow',
      }),
      createUpgrade({ id: 'unlock_laser', rarity: 'rare', stat: 'unlockWeapon', weaponId: 'laser' }),
    ]);

    const picks = state.rollUpgradeChoices(3, config, () => 0);
    const effectKeys = picks.map((pick) =>
      pick.weaponId ? `${pick.stat}:${pick.weaponId}` : pick.stat,
    );

    expect(picks).toHaveLength(3);
    expect(new Set(effectKeys).size).toBe(3);
  });

  it('only repeats an effect when the pool has nothing else', () => {
    const state = new GameState(100);
    const config = createUpgradesConfig([
      createUpgrade({ id: 'damage_common', rarity: 'common', stat: 'damage' }),
      createUpgrade({
        id: 'damage_repeatable',
        rarity: 'common',
        stat: 'damage',
        repeatable: true,
      }),
    ]);

    const picks = state.rollUpgradeChoices(3, config, () => 0);

    expect(picks).toHaveLength(3);
    expect(new Set(picks.map((pick) => pick.id))).toEqual(
      new Set(['damage_common', 'damage_repeatable']),
    );
  });

  it('still fills three cards when a rarity has no eligible option', () => {
    const state = new GameState(100);
    const config = createUpgradesConfig([
      createUpgrade({ id: 'c1', rarity: 'common', stat: 'damage' }),
      createUpgrade({ id: 'c2', rarity: 'common', stat: 'fireRate' }),
      createUpgrade({ id: 'r1', rarity: 'rare', stat: 'moveSpeed' }),
      createUpgrade({ id: 'r2', rarity: 'rare', stat: 'magnetRadius' }),
    ]);

    const picks = state.rollUpgradeChoices(3, config, () => 0.5);

    expect(picks).toHaveLength(3);
    expect(new Set(picks.map((pick) => pick.id)).size).toBe(3);
  });
});

describe('weapon levels', () => {
  const levelCard = (level: number, weaponId = 'stone'): UpgradeConfig =>
    createUpgrade({
      id: `weapon_${weaponId}_lvl${level}`,
      stat: 'weaponLevel',
      weaponId,
      weaponLevel: level,
      weaponDamageBonus: 0.1,
      weaponFireRateBonus: level === 5 ? 0.12 : 0,
    });

  it('ships level cards for every weapon up to level 5', () => {
    for (const weaponId of Object.keys(weaponsConfig)) {
      for (let level = 2; level <= MAX_WEAPON_LEVEL; level += 1) {
        const card = upgradesData.upgrades.find(
          (entry) =>
            entry.stat === 'weaponLevel' &&
            entry.weaponId === weaponId &&
            entry.weaponLevel === level,
        );
        expect(card, `${weaponId} nivel ${level}`).toBeDefined();
      }
    }
  });

  it('starts equipped weapons at level 1 and applies the card bonus to that weapon', () => {
    const state = new GameState(100);
    expect(state.getWeaponLevel('stone')).toBe(1);
    expect(state.getWeaponDamageMultiplier('stone')).toBe(1);

    expect(state.isUpgradeEligible(levelCard(2))).toBe(true);
    state.applyUpgrade(levelCard(2));

    expect(state.getWeaponLevel('stone')).toBe(2);
    expect(state.getWeaponDamageMultiplier('stone')).toBeCloseTo(1.1);
    expect(state.getWeaponDamageMultiplier('laser')).toBe(1);
  });

  it('offers only the next level and stops at the cap', () => {
    const state = new GameState(100);
    expect(state.isUpgradeEligible(levelCard(3))).toBe(false);
    expect(state.isUpgradeEligible(levelCard(2, 'laser'))).toBe(false);

    for (let level = 2; level <= MAX_WEAPON_LEVEL; level += 1) {
      const card = levelCard(level);
      expect(state.isUpgradeEligible(card)).toBe(true);
      state.applyUpgrade(card);
    }

    expect(state.getWeaponLevel('stone')).toBe(MAX_WEAPON_LEVEL);
    expect(state.isWeaponMaxLevel('stone')).toBe(true);
    expect(state.isUpgradeEligible(levelCard(MAX_WEAPON_LEVEL))).toBe(false);
    expect(state.getWeaponDamageMultiplier('stone')).toBeCloseTo(1.4);
    expect(state.getWeaponFireRateMultiplier('stone')).toBeCloseTo(1.12);
  });

  it('requires both fusion ingredients and one of them at max level', () => {
    const state = new GameState(100);
    expect(state.canFuseWeapon(['stone', 'laser'])).toBe(false);

    state.unlockWeapon('laser');
    expect(state.getWeaponLevel('laser')).toBe(1);
    expect(state.canFuseWeapon(['stone', 'laser'])).toBe(false);

    for (let level = 2; level <= MAX_WEAPON_LEVEL; level += 1) {
      state.applyUpgrade(levelCard(level));
    }
    expect(state.canFuseWeapon(['stone', 'laser'])).toBe(true);
    expect(state.canFuseWeapon(['stone', 'crossbow'])).toBe(false);
  });

  // Regression: a banished level card used to wall the weapon off forever,
  // because only `current + 1` was ever offered and that tier was retired.
  it('skips a banished level card instead of blocking the weapon forever', () => {
    const state = new GameState(100);
    state.reset({ banishes: 3 });
    state.unlockWeapon('laser');

    expect(state.banishUpgrade('weapon_stone_lvl2')).toBe(true);
    expect(state.isUpgradeEligible(levelCard(2))).toBe(false);
    expect(state.getNextWeaponLevelTarget('stone')).toBe(3);
    expect(state.isUpgradeEligible(levelCard(3))).toBe(true);

    state.applyUpgrade(levelCard(3));
    expect(state.getWeaponLevel('stone')).toBe(3);
    // The skipped tier pays nothing: only the level 3 bonus lands.
    expect(state.getWeaponDamageMultiplier('stone')).toBeCloseTo(1.1);

    state.applyUpgrade(levelCard(4));
    expect(state.isUpgradeEligible(levelCard(5))).toBe(true);
    state.applyUpgrade(levelCard(5));

    expect(state.getWeaponLevel('stone')).toBe(MAX_WEAPON_LEVEL);
    expect(state.canFuseWeapon(['stone', 'laser'])).toBe(true);
  });

  it('keeps level 5 reachable when three tiers are banished', () => {
    const state = new GameState(100);
    state.reset({ banishes: 3 });
    for (const level of [2, 3, 4]) {
      expect(state.banishUpgrade(`weapon_stone_lvl${level}`)).toBe(true);
    }

    expect(state.getNextWeaponLevelTarget('stone')).toBe(5);
    expect(state.isUpgradeEligible(levelCard(5))).toBe(true);
    state.applyUpgrade(levelCard(5));
    expect(state.isWeaponMaxLevel('stone')).toBe(true);
  });

  it('clears levels and per-weapon bonuses when the state resets', () => {
    const state = new GameState(100);
    state.applyUpgrade(levelCard(2));
    state.unlockWeapon('laser');
    expect(state.getWeaponLevel('stone')).toBe(2);

    state.reset();

    expect(state.getWeaponLevel('stone')).toBe(1);
    expect(state.getWeaponLevel('laser')).toBe(0);
    expect(state.getWeaponDamageMultiplier('stone')).toBe(1);
    expect(state.unlockedWeapons).not.toContain('laser');
  });
});

describe('level-up telemetry', () => {
  it('records the run time of each level and clears it on reset', () => {
    const state = new GameState(100);
    state.elapsedTimeMs = 12345;
    state.addXp(state.xpToNextLevel);
    expect(state.levelTimestampsMs[2]).toBeUndefined();

    expect(state.consumeLevelUp()).toBe(true);
    expect(state.levelTimestampsMs[2]).toBe(12345);

    state.elapsedTimeMs = 90000;
    state.addXp(state.xpToNextLevel);
    state.consumeLevelUp();
    expect(state.levelTimestampsMs[3]).toBe(90000);

    state.reset();
    expect(state.levelTimestampsMs).toEqual({});
  });
});

describe('level-up economy', () => {
  it('starts each run without actions and keeps the Forge counters', () => {
    const state = new GameState(100);
    expect(state.consumeReroll()).toBe(false);
    expect(state.skipUpgrade()).toBe(0);
    expect(state.banishUpgrade('damage_common')).toBe(false);

    state.reset({ rerolls: 2, skips: 1, banishes: 3 });
    expect(state.rerollsRemaining).toBe(2);
    expect(state.skipsRemaining).toBe(1);
    expect(state.banishesRemaining).toBe(3);

    state.reset();
    expect(state.rerollsRemaining).toBe(0);
    expect(state.banishedUpgradeIds.size).toBe(0);
  });

  it('spends one reroll per new roll', () => {
    const state = new GameState(100);
    state.reset({ rerolls: 2 });
    expect(state.consumeReroll()).toBe(true);
    expect(state.consumeReroll()).toBe(true);
    expect(state.rerollsRemaining).toBe(0);
    expect(state.consumeReroll()).toBe(false);
  });

  it('skips without a card and grants XP instead', () => {
    const state = new GameState(100);
    state.reset({ skips: 1 });
    const reward = state.getSkipXpReward();
    expect(reward).toBeGreaterThan(0);

    expect(state.skipUpgrade()).toBe(reward);
    expect(state.xp).toBe(reward);
    expect(state.skipsRemaining).toBe(0);
    expect(state.skipUpgrade()).toBe(0);
  });

  it('banishes a card from every later roll and restores it on reset', () => {
    const state = new GameState(100);
    state.reset({ banishes: 1 });
    const config = createUpgradesConfig([
      createUpgrade({ id: 'a', stat: 'damage' }),
      createUpgrade({ id: 'b', stat: 'fireRate' }),
      createUpgrade({ id: 'c', stat: 'moveSpeed' }),
      createUpgrade({ id: 'd', stat: 'maxHp' }),
    ]);

    expect(state.banishUpgrade('a')).toBe(true);
    expect(state.isUpgradeEligible(config.upgrades[0])).toBe(false);
    for (let i = 0; i < 20; i += 1) {
      const picks = state.rollUpgradeChoices(3, config, () => 0.5);
      expect(picks.some((pick) => pick.id === 'a')).toBe(false);
    }
    expect(state.banishUpgrade('b')).toBe(false);

    state.reset();
    expect(state.isUpgradeEligible(config.upgrades[0])).toBe(true);
  });

  it('turns Forge levels into per-run counters', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'economy-save');
    save.addCoins(5000);
    const metaConfig = (id: string, stat: 'rerolls' | 'skips' | 'banishes'): MetaUpgradeConfig => ({
      id,
      title: id,
      description: '',
      stat,
      valuePerLevel: 1,
      maxLevel: 3,
      baseCost: 10,
      costMultiplier: 1,
      accentColor: '#ffffff',
    });
    const upgrades = [
      metaConfig('meta_reroll', 'rerolls'),
      metaConfig('meta_skip', 'skips'),
      metaConfig('meta_banish', 'banishes'),
    ];

    for (let i = 0; i < 2; i += 1) {
      for (const upgrade of upgrades) {
        expect(save.purchaseUpgrade(upgrade)).toBe(true);
      }
    }

    const bonuses = save.computeRunBonuses(upgrades);
    expect(bonuses.rerolls).toBe(2);
    expect(bonuses.skips).toBe(2);
    expect(bonuses.banishes).toBe(2);
  });
});

describe('world render depths', () => {
  it('keeps loot above the floor but below enemies and the player', () => {
    const loot = [
      WORLD_DEPTHS.xpGem,
      WORLD_DEPTHS.coin,
      WORLD_DEPTHS.worldPickupRing,
      WORLD_DEPTHS.worldPickup,
      WORLD_DEPTHS.chestRing,
      WORLD_DEPTHS.chest,
    ];
    for (const depth of loot) {
      expect(depth).toBeGreaterThan(WORLD_DEPTHS.obstacle);
      // Enemy shadows already start at depth 4, so nothing may reach that layer.
      expect(depth).toBeLessThan(4);
    }
    expect(WORLD_DEPTHS.xpGem).toBeLessThan(WORLD_DEPTHS.coin);
    expect(WORLD_DEPTHS.worldPickupRing).toBeLessThan(WORLD_DEPTHS.worldPickup);
    expect(WORLD_DEPTHS.chestRing).toBeLessThan(WORLD_DEPTHS.chest);
  });
});

describe('boss wave budget', () => {
  it('cuts the normal-enemy cap to 25% and slows spawns while a boss lives', () => {
    expect(getActiveEnemyCap(80, false)).toBe(80);
    expect(getActiveEnemyCap(80, true)).toBe(20);
    expect(getActiveEnemyCap(3, true)).toBe(1);

    expect(getAvailableSpawnSlots(80, 18, true)).toBe(2);
    expect(getAvailableSpawnSlots(80, 30, true)).toBe(0);

    expect(getBossAdjustedSpawnInterval(1000, false)).toBe(1000);
    expect(getBossAdjustedSpawnInterval(1000, true)).toBe(1500);
  });
});

describe('orbital shard collisions', () => {
  it('hits breakable props once per cooldown and ignores out-of-range ones', () => {
    const urn = { id: 7, x: 0, y: 0, radius: 14, active: true };
    const hits: (typeof urn)[] = [];
    const hitUntil = new Map<string, number>();

    collectOrbitPropHits(10, 0, 12, [urn], hitUntil, 'orbit_stone', 1000, 420, hits);
    expect(hits).toEqual([urn]);

    hits.length = 0;
    collectOrbitPropHits(10, 0, 12, [urn], hitUntil, 'orbit_stone', 1200, 420, hits);
    expect(hits).toHaveLength(0);

    collectOrbitPropHits(10, 0, 12, [urn], hitUntil, 'orbit_stone', 1420, 420, hits);
    expect(hits).toEqual([urn]);

    hits.length = 0;
    collectOrbitPropHits(400, 0, 12, [urn], hitUntil, 'orbit_stone', 3000, 420, hits);
    expect(hits).toHaveLength(0);

    urn.active = false;
    collectOrbitPropHits(0, 0, 12, [urn], hitUntil, 'orbit_stone', 4000, 420, hits);
    expect(hits).toHaveLength(0);
  });

  it('keeps separate cooldowns per prop and prunes expired keys', () => {
    const barrel = { id: 1, x: 0, y: 0, radius: 12, active: true };
    const capsule = { id: 2, x: 20, y: 0, radius: 12, active: true };
    const hits: (typeof barrel)[] = [];
    const hitUntil = new Map<string, number>();

    collectOrbitPropHits(10, 0, 14, [barrel, capsule], hitUntil, 'orbit_stone', 500, 300, hits);
    expect(hits).toHaveLength(2);

    hits.length = 0;
    collectOrbitPropHits(10, 0, 14, [barrel, capsule], hitUntil, 'orbit_stone', 700, 300, hits);
    expect(hits).toHaveLength(0);

    for (let i = 0; i < 700; i += 1) {
      hitUntil.set(`orbit_stone:prop:${1000 + i}`, 0);
    }
    pruneOrbitHits(hitUntil, 1000);
    expect(hitUntil.size).toBeLessThan(700);
  });
});

describe('orbital stone motion', () => {
  it('spins faster with the cadence multiplier and gets a 1.65x Frenzy kick', () => {
    const base = computeOrbitAngle(1000, 2.5, 1, false);
    expect(base).toBeCloseTo(2.5, 5);

    const faster = computeOrbitAngle(1000, 2.5, 1.8, false);
    expect(faster).toBeCloseTo(base * 1.8, 5);

    const frenzied = computeOrbitAngle(1000, 2.5, 1.8, true);
    expect(frenzied).toBeCloseTo(faster * ORBIT_FRENZY_SPIN_MULTIPLIER, 5);
    expect(computeOrbitSpinMultiplier(1, false)).toBe(1);
    expect(computeOrbitSpinMultiplier(1, true)).toBeCloseTo(1.65, 5);

    // A broken/absent multiplier never freezes or reverses the ring.
    expect(computeOrbitSpinMultiplier(0, false)).toBeCloseTo(0.1, 5);
    expect(computeOrbitSpinMultiplier(Number.NaN, false)).toBe(1);
  });

  it('grows from 2 to 5 stones with projectile and shard upgrades', () => {
    expect(computeOrbitStoneCount(2, 0, 0)).toBe(2);
    expect(computeOrbitStoneCount(2, 1, 0)).toBe(3);
    expect(computeOrbitStoneCount(2, 2, 0)).toBe(4);
    expect(computeOrbitStoneCount(2, 2, 1)).toBe(5);
    expect(computeOrbitStoneCount(2, 6, 6)).toBe(ORBIT_MAX_STONES);
    expect(computeOrbitStoneCount(1, 0, 0)).toBe(2);
  });

  it('adds an inner counter-rotating ring from four stones on', () => {
    const three = computeOrbitLayout(3, 88);
    expect(three).toHaveLength(3);
    expect(three.every((slot) => slot.ring === 'outer' && slot.direction === 1)).toBe(true);
    expect(three.every((slot) => slot.radius === 88)).toBe(true);
    // Three stones stay evenly spread around the orbit.
    expect(three[1].angleOffset - three[0].angleOffset).toBeCloseTo(
      (Math.PI * 2) / 3,
      5,
    );

    const five = computeOrbitLayout(5, 88);
    expect(five).toHaveLength(5);
    const inner = five.filter((slot) => slot.ring === 'inner');
    expect(inner).toHaveLength(2);
    expect(inner.every((slot) => slot.direction === -1)).toBe(true);
    expect(inner[0].radius).toBeLessThan(88);

    const spin = computeOrbitAngle(1000, 2.5, 1, false);
    const outerAngle = computeOrbitSlotAngle(spin, five[0]);
    const innerAngle = computeOrbitSlotAngle(spin, inner[0]);
    expect(outerAngle).toBeGreaterThan(0);
    expect(innerAngle).toBe(-spin);
  });
});

describe('main menu layout', () => {
  it('keeps the tab rail and the CTA inside every viewport', () => {
    const viewports: Array<[number, number]> = [
      [320, 568],
      [390, 844],
      [768, 1024],
      [1280, 720],
      [1920, 1080],
    ];
    for (const [width, height] of viewports) {
      const layout = computeMenuLayout(width, height);
      expect(layout.tabStartX).toBeGreaterThanOrEqual(4);
      const railRight =
        layout.tabStartX +
        layout.tabW * 2 +
        layout.tabGap +
        10 +
        layout.settingsW;
      expect(railRight).toBeLessThanOrEqual(width - 4);
      expect(layout.ctaY + layout.ctaH / 2).toBeLessThanOrEqual(height);
      expect(layout.cardsAreaH).toBeGreaterThan(0);
      expect(layout.cardsAreaW).toBeLessThanOrEqual(width);
      // The wallet/mute row sits above the title on every density.
      expect(layout.titleY - layout.titleFontSize / 2).toBeGreaterThanOrEqual(
        layout.margin + 28,
      );
      // The "Héroe: ..." caption owns the strip above the CTA.
      expect(layout.cardsAreaTop + layout.cardsAreaH).toBeLessThanOrEqual(
        layout.ctaY - layout.ctaH / 2 - 26,
      );
    }
  });

  it('stacks hero cards on phones and uses three tall columns on desktop', () => {
    const phone = computeHeroGrid(320, 360, 3);
    expect(phone.cols).toBe(1);
    expect(phone.cardW).toBe(320);
    expect(phone.cardH * 3 + phone.gapY * 2).toBeLessThanOrEqual(360);

    const desktop = computeHeroGrid(1100, 420, 3);
    expect(desktop.cols).toBe(3);
    expect(desktop.cardW * 3 + desktop.gapX * 2).toBeLessThanOrEqual(1100);
    expect(desktop.cardH).toBeLessThanOrEqual(420);
  });

  it('fits the forge grid in the content area', () => {
    const single = computeForgeGrid(320, 300, 3);
    expect(single.cols).toBe(1);
    expect(single.rows).toBe(3);
    expect(single.cardH * single.rows + single.gapY * (single.rows - 1)).toBeLessThanOrEqual(300);

    const wide = computeForgeGrid(1100, 420, 7);
    expect(wide.cols).toBe(3);
    expect(wide.rows).toBe(3);
    expect(wide.cardW * wide.cols + wide.gapX * (wide.cols - 1)).toBeLessThanOrEqual(1100);
  });
});

describe('viewport zoom', () => {
  it('magnifies larger windows so the visible world keeps the design width', () => {
    const scale = resolveViewportZoomScale(1920, 1080, 1280, 720, 0.85, 1.6);

    expect(scale).toBeCloseTo(1.5);
    expect(1920 / scale).toBeCloseTo(1280);
  });

  it('clamps tiny and oversized viewports', () => {
    expect(resolveViewportZoomScale(360, 640, 1280, 720, 0.85, 1.6)).toBe(0.85);
    expect(resolveViewportZoomScale(3840, 2160, 1280, 720, 0.85, 1.6)).toBe(1.6);
  });

  it('stays neutral at the design resolution', () => {
    expect(resolveViewportZoomScale(1280, 720, 1280, 720, 0.85, 1.6)).toBeCloseTo(1);
  });
});

describe('procedural walk pose', () => {
  it('stays neutral while idle and keeps the current phase', () => {
    expect(computeWalkPose(1.2, 0, 24, 32, false)).toEqual({
      phase: 1.2,
      bobY: 0,
      scaleX: 1,
      scaleY: 1,
      lean: 0,
    });
  });

  it('bobs upward and squashes when covered distance advances the phase', () => {
    const pose = computeWalkPose(0, 6, 24, 32, true);

    expect(pose.phase).toBeGreaterThan(0);
    expect(pose.bobY).toBeLessThan(0);
    expect(pose.scaleY).toBeGreaterThan(1);
    expect(pose.scaleX).toBeLessThan(1);
    expect(Math.abs(pose.lean)).toBeLessThan(0.1);
  });
});

describe('run records', () => {
  it('scores survival, kills, level and era progress', () => {
    const score = computeRunScore({
      kills: 10,
      level: 3,
      survivedMs: 60_000,
      eraIndex: 1,
      victory: false,
    });

    expect(score).toBe(285);
  });

  it('pays a large bonus for completing every era', () => {
    const base = computeRunScore({
      kills: 40,
      level: 12,
      survivedMs: 900_000,
      eraIndex: 2,
      victory: true,
    });
    const defeat = computeRunScore({
      kills: 40,
      level: 12,
      survivedMs: 900_000,
      eraIndex: 2,
      victory: false,
    });

    expect(base).toBeGreaterThan(defeat);
  });
});

describe('obstacle scenery', () => {
  it('generates the same chunk layout for the same seed', () => {
    const theme = { ...DEFAULT_OBSTACLE_THEME, density: 1 };
    const first = generateChunkObstacles(3, -2, 4242, theme);
    const second = generateChunkObstacles(3, -2, 4242, theme);

    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });

  it('never walls in the spawn area and stays inside its own chunk', () => {
    const theme = { ...DEFAULT_OBSTACLE_THEME, density: 1 };

    for (let chunkY = -3; chunkY <= 3; chunkY += 1) {
      for (let chunkX = -3; chunkX <= 3; chunkX += 1) {
        const obstacles = generateChunkObstacles(chunkX, chunkY, 7, theme);
        for (const rect of obstacles) {
          expect(rectDistanceSquared(0, 0, rect)).toBeGreaterThanOrEqual(
            OBSTACLE_SAFE_RADIUS * OBSTACLE_SAFE_RADIUS,
          );
          expect(rect.cx - rect.halfW).toBeGreaterThanOrEqual(chunkX * OBSTACLE_CHUNK_SIZE);
          expect(rect.cx + rect.halfW).toBeLessThanOrEqual(
            (chunkX + 1) * OBSTACLE_CHUNK_SIZE,
          );
          expect(rect.cy - rect.halfH).toBeGreaterThanOrEqual(chunkY * OBSTACLE_CHUNK_SIZE);
          expect(rect.cy + rect.halfH).toBeLessThanOrEqual(
            (chunkY + 1) * OBSTACLE_CHUNK_SIZE,
          );
        }
      }
    }
  });

  it('pushes a circle back out of a wall along the shortest axis', () => {
    const wall: ObstacleRect = {
      cx: 0,
      cy: 0,
      halfW: 50,
      halfH: 10,
      shape: 'rock',
      variant: 0,
    };

    expect(resolveCircleFromRect(0, 40, 12, wall)).toBeNull();

    const fixed = resolveCircleFromRect(0, 16, 12, wall);
    expect(fixed).not.toBeNull();
    expect(fixed?.x).toBe(0);
    expect(fixed?.y).toBeCloseTo(22);

    // A circle whose center is inside the wall exits through the closest face.
    const inside = resolveCircleFromRect(0, 4, 12, wall);
    expect(inside?.y).toBeCloseTo(22);
  });
});

describe('SaveSystem', () => {
  const hpUpgrade: MetaUpgradeConfig = {
    id: 'hp',
    title: 'Vida Base',
    description: '',
    stat: 'maxHp',
    valuePerLevel: 10,
    maxLevel: 3,
    baseCost: 100,
    costMultiplier: 1.5,
  };

  it('persists coins and purchased upgrade levels', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'test-save');

    save.addCoins(500);
    expect(save.purchaseUpgrade(hpUpgrade)).toBe(true);
    expect(save.getCoins()).toBe(400);
    expect(save.getUpgradeLevel('hp')).toBe(1);

    const reloaded = new SaveSystem(storage, 'test-save');
    expect(reloaded.getCoins()).toBe(400);
    expect(reloaded.getUpgradeLevel('hp')).toBe(1);
  });

  it('falls back to an empty save when stored data is corrupt', () => {
    const storage = createMemoryStorage();
    storage.setItem('broken-save', '{not json');

    const save = new SaveSystem(storage, 'broken-save');

    expect(save.getCoins()).toBe(0);
    expect(save.getAllUpgradeLevels()).toEqual({});
    expect(save.getRecord().runs).toBe(0);
  });

  it('keeps the best score and counts runs and victories', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'record-save');

    const weak = save.submitRun({
      kills: 3,
      level: 2,
      survivedMs: 20_000,
      eraIndex: 0,
      victory: false,
    });
    expect(weak.isNewRecord).toBe(true);

    const strong = save.submitRun({
      kills: 30,
      level: 9,
      survivedMs: 240_000,
      eraIndex: 2,
      victory: true,
    });
    expect(strong.isNewRecord).toBe(true);
    expect(strong.record.kills).toBe(30);
    expect(strong.record.runs).toBe(2);
    expect(strong.record.victories).toBe(1);

    const worse = save.submitRun({
      kills: 1,
      level: 2,
      survivedMs: 5_000,
      eraIndex: 0,
      victory: false,
    });
    expect(worse.isNewRecord).toBe(false);
    expect(worse.record.score).toBe(strong.record.score);
    expect(worse.record.runs).toBe(3);

    const reloaded = new SaveSystem(storage, 'record-save');
    expect(reloaded.getRecord().runs).toBe(3);
    expect(reloaded.getRecord().victories).toBe(1);
  });

  it('starts with the default settings and sanitizes stored values', () => {
    const storage = createMemoryStorage();
    const fresh = new SaveSystem(storage, 'settings-defaults');
    expect(fresh.getSettings()).toEqual(DEFAULT_USER_SETTINGS);

    storage.setItem(
      'settings-corrupt',
      JSON.stringify({
        version: 2,
        coins: 10,
        metaUpgrades: {},
        settings: {
          musicVolume: 1.7,
          sfxVolume: -0.2,
          showDamageNumbers: 'yes',
          screenShake: false,
          devToolsEnabled: true,
        },
      }),
    );

    const sanitized = new SaveSystem(storage, 'settings-corrupt').getSettings();
    expect(sanitized.musicVolume).toBe(1);
    expect(sanitized.sfxVolume).toBe(0);
    expect(sanitized.showDamageNumbers).toBe(true);
    expect(sanitized.screenShake).toBe(false);
    expect(sanitized.showFps).toBe(true);
    expect(sanitized.devToolsEnabled).toBe(true);
  });

  it('snaps volume settings to 10% steps and persists them', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'settings-update');

    save.updateSettings({ musicVolume: 0.37, sfxVolume: 0.52, showFps: false });
    expect(save.getSettings().musicVolume).toBe(0.4);
    expect(save.getSettings().sfxVolume).toBe(0.5);
    expect(save.getSettings().showFps).toBe(false);

    const reloaded = new SaveSystem(storage, 'settings-update');
    expect(reloaded.getSettings()).toMatchObject({
      musicVolume: 0.4,
      sfxVolume: 0.5,
      showFps: false,
      showDamageNumbers: true,
    });
  });

  it('coalesces coin saves and flushes them on demand', () => {
    vi.useFakeTimers();
    try {
      const storage = createMemoryStorage();
      const save = new SaveSystem(storage, 'debounce-save');

      save.addCoins(3);
      save.addCoins(4);
      expect(storage.data.has('debounce-save')).toBe(false);

      vi.advanceTimersByTime(1499);
      expect(storage.data.has('debounce-save')).toBe(false);

      vi.advanceTimersByTime(1);
      expect(new SaveSystem(storage, 'debounce-save').getCoins()).toBe(7);

      save.addCoins(5);
      save.flush();
      expect(new SaveSystem(storage, 'debounce-save').getCoins()).toBe(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it('serializes a burst of coin pickups once per debounce window', () => {
    vi.useFakeTimers();
    try {
      const storage = createMemoryStorage();
      const setItem = vi.spyOn(storage, 'setItem');
      const save = new SaveSystem(storage, 'burst-save');

      for (let i = 0; i < 25; i += 1) {
        save.addCoins(1);
      }
      expect(setItem).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1500);
      expect(setItem).toHaveBeenCalledTimes(1);
      expect(new SaveSystem(storage, 'burst-save').getCoins()).toBe(25);

      // flush() (pause, shop, run end) cancels the pending timer and writes now.
      save.addCoins(5);
      save.flush();
      expect(setItem).toHaveBeenCalledTimes(2);
      expect(new SaveSystem(storage, 'burst-save').getCoins()).toBe(30);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('era boss gate', () => {
  it('seals the next era until the era boss dies', () => {
    const state = new GameState(100);
    let boss: { name: string; isFinalBoss: boolean } | null = null;
    const wave = {
      getActiveBoss: () => boss,
      spawnBoss: vi.fn(() => {
        if (boss) {
          return null;
        }
        boss = { name: 'Jefe de era', isFinalBoss: false };
        return boss;
      }),
      spawnMiniBoss: vi.fn(() => null),
      setEraWaveConfig: vi.fn(),
      setDifficultyScaling: vi.fn(),
    };
    const grid = {
      setEraFloor: vi.fn(),
      setEraFloorImmediate: vi.fn(),
      setPalette: vi.fn(),
      update: vi.fn(),
    };
    const scene = {
      cameras: { main: { setBackgroundColor: vi.fn() } },
      game: { events: { emit: vi.fn() } },
    };

    type EraArgs = ConstructorParameters<typeof EraSystem>;
    const era = new EraSystem(
      scene as unknown as EraArgs[0],
      erasData,
      gameConfig.balance,
      true,
      state,
      grid as unknown as EraArgs[5],
      wave as unknown as EraArgs[6],
    );
    const camera = {} as unknown as EraArgs[1];

    // Fast eras last 30s, so the era boss appears after thirty 1s ticks.
    for (let i = 0; i < 30; i += 1) {
      era.update(1000, camera);
    }

    expect(wave.spawnBoss).toHaveBeenCalledTimes(1);
    expect(era.statusSnapshot.eraIndex).toBe(0);
    expect(era.statusSnapshot.bossGateActive).toBe(true);

    // Two more minutes of clock: the era stays sealed while the boss lives.
    for (let i = 0; i < 120; i += 1) {
      era.update(1000, camera);
    }
    expect(era.statusSnapshot.eraIndex).toBe(0);
    expect(era.statusSnapshot.bossGateActive).toBe(true);
    expect(state.unlockedEras.has('medieval')).toBe(false);

    boss = null;
    era.update(16, camera);

    expect(era.statusSnapshot.eraIndex).toBe(1);
    expect(era.statusSnapshot.bossGateActive).toBe(false);
    expect(state.unlockedEras.has('medieval')).toBe(true);
  });
});

describe('ultimate boss balance', () => {
  it('caps boss damage at 22% of max HP while mobs take the full hit', () => {
    expect(ULTIMATE_BOSS_MAX_HP_RATIO).toBe(0.22);
    expect(computeUltimateDamage(5000, 10_000, true)).toBe(2200);
    expect(computeUltimateDamage(5000, 2000, true)).toBe(440);
    expect(computeUltimateDamage(5000, 10_000, false)).toBe(5000);
  });

  it('never turns a small flat hit into extra boss damage', () => {
    expect(computeUltimateDamage(620, 10_000, true)).toBe(620);
    expect(computeUltimateDamage(0, 10_000, true)).toBe(0);
  });
});

describe('progressive camera zoom', () => {
  const cameraCfg = gameConfig.camera;

  it('starts at 1x and reaches 0.82x from level 20 onward', () => {
    expect(computeLevelZoomMultiplier(1, cameraCfg)).toBeCloseTo(1);
    expect(computeLevelZoomMultiplier(20, cameraCfg)).toBeCloseTo(0.82);
    expect(computeLevelZoomMultiplier(45, cameraCfg)).toBeCloseTo(0.82);
  });

  it('pulls back smoothly between the configured levels', () => {
    const mid = computeLevelZoomMultiplier(10, cameraCfg);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(0.82);
  });

  it('keeps the combined boss + level zoom above the safe floor', () => {
    const levelZoom = computeLevelZoomMultiplier(20, cameraCfg);
    expect(combineCameraZoom(cameraCfg.bossZoom, levelZoom, cameraCfg.minCombinedZoom)).toBeCloseTo(
      0.75,
    );
    expect(combineCameraZoom(1, levelZoom, cameraCfg.minCombinedZoom)).toBeCloseTo(0.82);
  });
});

describe('Sobrecarga Temporal', () => {
  it('advances one wave every 45 seconds', () => {
    expect(ENDLESS_WAVE_INTERVAL_MS).toBe(45_000);
    expect(computeEndlessWave(0)).toBe(1);
    expect(computeEndlessWave(44_999)).toBe(1);
    expect(computeEndlessWave(45_000)).toBe(2);
    expect(computeEndlessWave(135_000)).toBe(4);
  });

  it('scales hp, speed, boss hp and coins per wave', () => {
    const first = computeEndlessScaling(1);
    expect(first.hpScale).toBe(1);
    expect(first.coinMultiplier).toBe(1);

    const third = computeEndlessScaling(3);
    expect(third.hpScale).toBeCloseTo(1.36);
    expect(third.bossHpScale).toBeCloseTo(1.44);
    expect(third.coinMultiplier).toBeCloseTo(1.5);
    expect(third.speedScale).toBeGreaterThan(first.speedScale);
    expect(computeEndlessScaling(50).speedScale).toBe(1.9);
  });

  it('grants permanent rewards at waves 3, 5 and 10', () => {
    expect(computeEndlessRewards(2).goldBonus).toBe(0);
    expect(computeEndlessRewards(3).goldBonus).toBe(0.15);
    expect(computeEndlessRewards(5).startingProjectiles).toBe(1);
    expect(computeEndlessRewards(9).chronoMasterEmblem).toBe(false);
    expect(computeEndlessRewards(10).chronoMasterEmblem).toBe(true);
  });

  it('applies the +25% coin bonus per wave to collected gold', () => {
    const state = new GameState(100);
    state.startEndless();
    state.setEndlessWave(3);
    state.addCoins(4);

    expect(state.coinsEarned).toBe(6);
  });

  it('persists the best wave and derives its permanent bonuses', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'endless-save');

    expect(save.getBestEndlessWave()).toBe(0);
    expect(save.hasChronoMasterEmblem()).toBe(false);
    expect(save.recordEndlessWave(4)).toEqual({ isNewBest: true, best: 4 });
    expect(save.recordEndlessWave(2)).toEqual({ isNewBest: false, best: 4 });

    const bonuses = save.computeRunBonuses([]);
    expect(bonuses.coinGain).toBeCloseTo(0.15);
    expect(bonuses.startingProjectiles).toBe(0);

    save.recordEndlessWave(5);
    expect(save.computeRunBonuses([]).startingProjectiles).toBe(1);

    save.recordEndlessWave(10);
    const reloaded = new SaveSystem(storage, 'endless-save');
    expect(reloaded.getBestEndlessWave()).toBe(10);
    expect(reloaded.hasChronoMasterEmblem()).toBe(true);
  });
});

describe('Chronological Pacts', () => {
  const arcana = (id: string) => {
    const found = arcanasData.find((entry) => entry.id === id);
    if (!found) {
      throw new Error(`Missing arcana ${id}`);
    }
    return found;
  };

  it('applies Crystal Pact once and never duplicates it', () => {
    const state = new GameState(100);

    expect(state.applyArcana(arcana('crystal_pact'))).toBe(true);
    expect(state.applyArcana(arcana('crystal_pact'))).toBe(false);
    expect(state.statMultipliers.damage).toBeCloseTo(1.55);
    expect(state.statMultipliers.fireRate).toBeCloseTo(1.55);
    expect(state.maxHp).toBe(70);
    expect(state.hp).toBe(70);
  });

  it('scales War Alchemy damage with every 200 coins earned', () => {
    const state = new GameState(100);
    state.addCoins(450);
    state.applyArcana(arcana('war_alchemy'));

    expect(state.getArcanaDamageMultiplier()).toBeCloseTo(1.3);
    expect(state.getDamageMultiplier()).toBeCloseTo(1.3);
  });

  it('arms Vital Overload only after a full heal', () => {
    const state = new GameState(100);
    state.applyArcana(arcana('vital_overload'));
    state.hp = 80;

    state.heal(10);
    expect(state.consumeVitalNova()).toBe(false);

    state.heal(50);
    expect(state.hp).toBe(state.maxHp);
    expect(state.consumeVitalNova()).toBe(true);
    expect(state.consumeVitalNova()).toBe(false);
  });

  it('slows nearby enemies while gem magnetism is active', () => {
    const state = new GameState(100);
    state.applyArcana(arcana('gravitational_magnet'));
    state.noteGemAttraction();

    expect(state.getMagnetSlowMultiplier(0, 0, 120, 0)).toBeCloseTo(0.6);
    expect(state.getMagnetSlowMultiplier(0, 0, 400, 0)).toBe(1);

    state.updateBuffs(200);
    expect(state.getMagnetSlowMultiplier(0, 0, 120, 0)).toBe(1);
  });
});

describe('character archetypes', () => {
  const character = (id: string) => {
    const found = charactersData.find((entry) => entry.id === id);
    if (!found) {
      throw new Error(`Missing character ${id}`);
    }
    return found;
  };

  it('applies the Berserker flint spear, damage, health and range modifiers', () => {
    const state = new GameState(
      100,
      'stone',
      'stone',
      'Era de Piedra',
      {},
      undefined,
      character('primitive_berserker'),
    );

    expect(state.unlockedWeapons).toEqual(['flint_spear']);
    expect(state.maxHp).toBe(120);
    expect(state.hp).toBe(120);
    expect(state.statMultipliers.damage).toBeCloseTo(1.35);
    expect(state.projectileRangeMultiplier).toBeCloseTo(0.8);
  });

  it('applies the Technomancer cadence, pierce, ulti and health modifiers', () => {
    const state = new GameState(
      100,
      'stone',
      'stone',
      'Era de Piedra',
      {},
      undefined,
      character('technomancer'),
    );

    expect(state.maxHp).toBe(75);
    expect(state.statMultipliers.fireRate).toBeCloseTo(1.25);
    expect(state.bonusPierce).toBe(1);
    expect(state.ultimateChargeMultiplier).toBeCloseTo(1.25);
    state.addUltimateCharge(10);
    expect(state.ultimateCharge).toBeCloseTo(12.5);
  });

  it('recomputes base stats when resetting into another archetype', () => {
    const state = new GameState(
      100,
      'stone',
      'stone',
      'Era de Piedra',
      {},
      undefined,
      character('primitive_berserker'),
    );

    state.reset(undefined, character('technomancer'));

    expect(state.maxHp).toBe(75);
    expect(state.hp).toBe(75);
    expect(state.statMultipliers.damage).toBe(1);
    expect(state.unlockedWeapons).toEqual(['laser']);
    expect(state.bonusPierce).toBe(1);
  });
});

describe('character unlocks', () => {
  it('starts with the Time Traveler and buys the Berserker for 300 coins', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'character-save');

    expect(save.getSelectedCharacter()).toBe('time_traveler');
    expect(save.isCharacterUnlocked('time_traveler')).toBe(true);
    expect(save.isCharacterUnlocked('primitive_berserker')).toBe(false);
    expect(save.setSelectedCharacter('primitive_berserker')).toBe(false);
    expect(save.unlockCharacterWithCoins('primitive_berserker', 300)).toBe(false);

    save.addCoins(300);
    expect(save.unlockCharacterWithCoins('primitive_berserker', 300)).toBe(true);
    expect(save.getCoins()).toBe(0);
    expect(save.setSelectedCharacter('primitive_berserker')).toBe(true);

    const reloaded = new SaveSystem(storage, 'character-save');
    expect(reloaded.getSelectedCharacter()).toBe('primitive_berserker');
    expect(reloaded.isCharacterUnlocked('primitive_berserker')).toBe(true);
  });

  it('unlocks the Berserker on reaching the Medieval era', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'era-unlock');

    save.submitRun({ kills: 0, level: 1, survivedMs: 1000, eraIndex: 1, victory: false });

    expect(save.isCharacterUnlocked('primitive_berserker')).toBe(true);
    expect(save.isCharacterUnlocked('technomancer')).toBe(false);
  });

  it('unlocks the Technomancer with a final victory or Overload wave 3', () => {
    const victoryStorage = createMemoryStorage();
    const victorySave = new SaveSystem(victoryStorage, 'victory-unlock');
    victorySave.submitRun({
      kills: 0,
      level: 1,
      survivedMs: 1000,
      eraIndex: 2,
      victory: true,
    });
    expect(victorySave.isCharacterUnlocked('technomancer')).toBe(true);

    const waveStorage = createMemoryStorage();
    const waveSave = new SaveSystem(waveStorage, 'wave-unlock');
    waveSave.recordEndlessWave(3);
    expect(waveSave.isCharacterUnlocked('technomancer')).toBe(true);
  });
});

describe('spectacle weapons', () => {
  it('configures one high-impact weapon per era', () => {
    const spear = weaponsConfig.flint_spear;
    expect(spear.kind).toBe('nova');
    expect(spear.novaCount).toBe(8);
    expect(spear.pierce).toBe(3);
    expect(spear.keepTextureColor).toBe(true);

    const rain = weaponsConfig.arrow_rain;
    expect(rain.kind).toBe('rain');
    expect(rain.rainArrows).toBe(14);
    expect(rain.rainTelegraphMs).toBe(350);
    expect(rain.splashRadius).toBeGreaterThan(0);

    const missiles = weaponsConfig.micro_missiles;
    expect(missiles.kind).toBe('missiles');
    expect(missiles.missileCount).toBe(6);
    expect(missiles.homingTurnRate).toBeGreaterThan(0);
    expect(missiles.splashRadius).toBeGreaterThan(0);
  });

  it('grows the spear nova from 8 to 12 spears with projectile upgrades', () => {
    expect(computeNovaSpearCount(8, 0)).toBe(8);
    expect(computeNovaSpearCount(8, 1)).toBe(10);
    expect(computeNovaSpearCount(8, 2)).toBe(12);
    expect(computeNovaSpearCount(8, 9)).toBe(12);
  });

  it('picks the densest enemy cluster for the arrow rain', () => {
    const cluster = findDensestCluster(
      [
        { x: 100, y: 100 },
        { x: 112, y: 104 },
        { x: 96, y: 118 },
        { x: 420, y: 380 },
      ],
      96,
    );
    expect(cluster?.x).toBe(100);
    expect(cluster?.y).toBe(100);
    expect(findDensestCluster([], 96)).toBeNull();
  });

  it('unlocks each spectacle weapon only in its own era', () => {
    const upgrade = (id: string) => {
      const found = upgradesData.upgrades.find((entry) => entry.id === id);
      if (!found) {
        throw new Error(`Missing upgrade ${id}`);
      }
      return found;
    };
    const state = new GameState(100);

    expect(state.isUpgradeEligible(upgrade('unlock_flint_spear'))).toBe(true);
    expect(state.isUpgradeEligible(upgrade('unlock_arrow_rain'))).toBe(false);
    expect(state.isUpgradeEligible(upgrade('unlock_micro_missiles'))).toBe(false);

    state.unlockEra('medieval', 1, 'Era Medieval');
    expect(state.isUpgradeEligible(upgrade('unlock_arrow_rain'))).toBe(true);
    expect(state.isUpgradeEligible(upgrade('unlock_micro_missiles'))).toBe(false);

    state.unlockEra('future', 2, 'Era del Futuro');
    expect(state.isUpgradeEligible(upgrade('unlock_micro_missiles'))).toBe(true);
  });

  it('equips the unlocked spectacle weapon and stops offering its card', () => {
    const rainUpgrade = upgradesData.upgrades.find(
      (entry) => entry.id === 'unlock_arrow_rain',
    );
    if (!rainUpgrade) {
      throw new Error('Missing unlock_arrow_rain upgrade');
    }
    const state = new GameState(100);
    state.unlockEra('medieval', 1, 'Era Medieval');

    state.applyUpgrade(rainUpgrade);
    expect(state.unlockedWeapons).toContain('arrow_rain');
    expect(state.isUpgradeEligible(rainUpgrade)).toBe(false);
  });
});

describe('ultimate tutorial flag', () => {
  it('is false on a fresh save and persists once marked', () => {
    const storage = createMemoryStorage();
    const save = new SaveSystem(storage, 'ulti-tutorial');

    expect(save.hasSeenUltiTutorial()).toBe(false);
    save.markUltiTutorialSeen();
    expect(save.hasSeenUltiTutorial()).toBe(true);
    expect(new SaveSystem(storage, 'ulti-tutorial').hasSeenUltiTutorial()).toBe(true);
  });
});
