import type {
  ArcanaConfig,
  CharacterConfig,
  MetaRunBonuses,
  StatMultipliers,
  UpgradeConfig,
  UpgradeRarity,
  UpgradesDataConfig,
} from './types';

const RARITY_ORDER: UpgradeRarity[] = ['common', 'rare', 'legendary'];

/** Fallback level-up odds: mostly common cards, legendaries stay rare. */
const DEFAULT_RARITY_WEIGHTS: Record<UpgradeRarity, number> = {
  common: 72,
  rare: 22,
  legendary: 6,
};

export interface StatCaps {
  maxMagnetMultiplier: number;
  maxHpCap: number;
  maxMoveSpeedMultiplier: number;
}

const DEFAULT_STAT_CAPS: StatCaps = {
  maxMagnetMultiplier: 2.6,
  maxHpCap: 240,
  maxMoveSpeedMultiplier: 2.0,
};

/**
 * Cataclismo Cronológico charge: one kill plus its XP gem moves the meter 1%,
 * so roughly 40 s of active fighting fills it without a passive trickle.
 */
export const ULTIMATE_CHARGE_PER_KILL = 0.6;
export const ULTIMATE_CHARGE_PER_GEM = 0.4;
export const ULTIMATE_CHARGE_PER_BOSS = 6;
export const ULTIMATE_MAX_CHARGE = 100;

/**
 * Mandatory lockout after a Cataclismo cast: a full meter alone is never
 * enough to fire twice in a row, even if a crowd refills it instantly.
 */
export const ULTIMATE_COOLDOWN_MS = 25000;

/** Each weapon climbs from 1 to 5; a fusion needs one ingredient at the cap. */
export const MAX_WEAPON_LEVEL = 5;

/**
 * Computes XP required to advance from `level` to `level + 1`.
 * Brisk early levels (1-8) so clearing event waves accelerates initial builds,
 * followed by steeper mid/late scaling to prevent premature immortality.
 */
export function computeXpForNextLevel(level: number): number {
  if (level <= 1) {
    return 7;
  }
  if (level <= 8) {
    return 7 + (level - 1) * 9;
  }
  return 70 + (level - 8) * 18 + Math.round(Math.pow(level - 8, 1.45) * 6);
}

/**
 * Pure run state tracking player health, level, XP progression, stat multipliers
 * with balance caps, mechanical bonuses, era progression, and rarity rolls.
 */
export class GameState {
  public hp: number;
  public maxHp: number;
  public level: number;
  public xp: number;
  public xpToNextLevel: number;
  public kills: number;
  public coinsEarned: number;
  public coinGainMultiplier: number;
  public frenzyRemainingMs = 0;
  public frenzyDurationMs = 8000;
  public frenzyFireRateBonus = 0;
  public extraProjectiles: number;
  /** Extra Piedras Orbitales granted by dedicated shard upgrades. */
  public extraOrbitStones: number;
  public bonusPierce: number;
  public statMultipliers: StatMultipliers;
  public unlockedWeapons: string[];
  /** Level per owned weapon (1-5). Cards raise it and apply their own bonus. */
  public weaponLevels: Record<string, number> = {};
  /** Per-weapon bonuses earned through weapon-level cards. */
  public weaponDamageMultipliers: Record<string, number> = {};
  public weaponFireRateMultipliers: Record<string, number> = {};
  public unlockedEras: Set<string>;
  public elapsedTimeMs: number;
  /** DEV telemetry only: run time (ms) at which each level was reached. */
  public levelTimestampsMs: Record<number, number> = {};
  public currentEraIndex: number;
  public currentEraName: string;
  public ultimateCharge = 0;
  public readonly ultimateMaxCharge = ULTIMATE_MAX_CHARGE;
  /** Milliseconds left before the Cataclismo can be cast again. */
  public ultimateCooldownRemainingMs = 0;
  public ultimateCooldownDurationMs = ULTIMATE_COOLDOWN_MS;
  public endlessActive = false;
  public endlessWave = 1;
  public endlessElapsedMs = 0;
  public endlessCoinMultiplier = 1;
  /** Character archetype modifiers applied on top of the base run stats. */
  public projectileRangeMultiplier = 1;
  public ultimateChargeMultiplier = 1;
  public arcanas: string[] = [];
  public vitalNovaPending = false;
  public magnetSlowRemainingMs = 0;
  /** Level-up actions bought in the Forge; one consumption each, per run. */
  public rerollsRemaining = 0;
  public skipsRemaining = 0;
  public banishesRemaining = 0;
  /** Card ids retired for the rest of this run. */
  public banishedUpgradeIds = new Set<string>();
  public readonly caps: StatCaps;

  private readonly baseMaxHp: number;
  private initialMaxHp: number;
  private readonly initialWeaponId: string;
  private readonly initialEraId: string;
  private readonly initialEraName: string;
  private coinFractionCarry = 0;

  constructor(
    baseMaxHp = 100,
    initialWeaponId = 'stone',
    initialEraId = 'stone',
    initialEraName = 'Era de Piedra',
    caps: Partial<StatCaps> = {},
    metaBonuses?: Partial<MetaRunBonuses>,
    character?: CharacterConfig,
  ) {
    this.baseMaxHp = baseMaxHp;
    this.initialMaxHp = baseMaxHp;
    this.initialWeaponId = initialWeaponId;
    this.initialEraId = initialEraId;
    this.initialEraName = initialEraName;
    this.caps = {
      maxMagnetMultiplier: caps.maxMagnetMultiplier ?? DEFAULT_STAT_CAPS.maxMagnetMultiplier,
      maxHpCap: Math.max(baseMaxHp, caps.maxHpCap ?? DEFAULT_STAT_CAPS.maxHpCap),
      maxMoveSpeedMultiplier:
        caps.maxMoveSpeedMultiplier ?? DEFAULT_STAT_CAPS.maxMoveSpeedMultiplier,
    };

    this.hp = this.initialMaxHp;
    this.maxHp = this.initialMaxHp;
    this.level = 1;
    this.xp = 0;
    this.xpToNextLevel = computeXpForNextLevel(1);
    this.kills = 0;
    this.coinsEarned = 0;
    this.coinGainMultiplier = 1;
    this.extraProjectiles = 0;
    this.extraOrbitStones = 0;
    this.bonusPierce = 0;
    this.statMultipliers = {
      damage: 1,
      fireRate: 1,
      moveSpeed: 1,
      magnetRadius: 1,
    };
    this.unlockedWeapons = [initialWeaponId];
    this.weaponLevels = { [initialWeaponId]: 1 };
    this.unlockedEras = new Set<string>([initialEraId]);
    this.elapsedTimeMs = 0;
    this.levelTimestampsMs = {};
    this.currentEraIndex = 0;
    this.currentEraName = initialEraName;
    this.applyCharacter(character);
    this.applyMetaBonuses(metaBonuses);
    this.syncWeaponLevels();
  }

  public addKill(): void {
    this.kills += 1;
  }

  /**
   * Awards gold coins scaled by permanent coinGainMultiplier using fractional carry
   * so small bonuses (e.g. +20% on 1-coin drops) accumulate accurately.
   */
  public addCoins(baseAmount: number): number {
    if (baseAmount <= 0) {
      return 0;
    }
    const exact =
      baseAmount * this.coinGainMultiplier * this.endlessCoinMultiplier +
      this.coinFractionCarry;
    const granted = Math.floor(exact + 1e-6);
    this.coinFractionCarry = Math.max(0, exact - granted);
    this.coinsEarned += granted;
    return granted;
  }

  public addXp(amount: number): void {
    if (amount <= 0) {
      return;
    }
    this.xp += amount;
  }

  /** Feeds the Cataclismo Cronológico meter from kills and XP gems. */
  public addUltimateCharge(amount: number): void {
    if (amount <= 0 || this.isUltimateReady()) {
      return;
    }
    const next = this.ultimateCharge + amount * this.ultimateChargeMultiplier;
    // Float sums of 0.6 + 0.4 must still land exactly on a full, castable meter.
    this.ultimateCharge =
      next >= this.ultimateMaxCharge - 1e-6 ? this.ultimateMaxCharge : next;
  }

  public isUltimateReady(): boolean {
    return this.ultimateCharge >= this.ultimateMaxCharge - 1e-6;
  }

  public isUltimateCoolingDown(): boolean {
    return this.ultimateCooldownRemainingMs > 0;
  }

  /** A full meter can still be blocked by the post-cast lockout. */
  public canCastUltimate(): boolean {
    return this.isUltimateReady() && !this.isUltimateCoolingDown();
  }

  /** Whole seconds left on the lockout, rounded up for the HUD. */
  public getUltimateCooldownSeconds(): number {
    return Math.max(0, Math.ceil(this.ultimateCooldownRemainingMs / 1000));
  }

  /**
   * Empties a fully charged Ulti, arms the mandatory cooldown and returns
   * whether it could be cast (false while the lockout is still running).
   */
  public consumeUltimate(): boolean {
    if (!this.canCastUltimate()) {
      return false;
    }
    this.ultimateCharge = 0;
    this.ultimateCooldownRemainingMs = this.ultimateCooldownDurationMs;
    return true;
  }

  /** Fraction of the current level requirement granted by skipping a card. */
  public getSkipXpReward(): number {
    return Math.max(1, Math.round(this.xpToNextLevel * 0.35));
  }

  public consumeReroll(): boolean {
    if (this.rerollsRemaining <= 0) {
      return false;
    }
    this.rerollsRemaining -= 1;
    return true;
  }

  /** Skip: no card, but the level grants a chunk of XP instead. */
  public skipUpgrade(): number {
    if (this.skipsRemaining <= 0) {
      return 0;
    }
    this.skipsRemaining -= 1;
    const xp = this.getSkipXpReward();
    this.addXp(xp);
    return xp;
  }

  /** Banish: retires one card id from every later roll of this run. */
  public banishUpgrade(upgradeId: string): boolean {
    if (this.banishesRemaining <= 0 || !upgradeId) {
      return false;
    }
    this.banishesRemaining -= 1;
    this.banishedUpgradeIds.add(upgradeId);
    return true;
  }

  public hasArcana(id: string): boolean {
    return this.arcanas.includes(id);
  }

  /** Adds a Chronological Pact; returns false when it is already owned. */
  public applyArcana(config: ArcanaConfig): boolean {
    if (this.hasArcana(config.effect)) {
      return false;
    }
    this.arcanas.push(config.effect);

    if (config.effect === 'crystal_pact') {
      this.statMultipliers.damage += 0.55;
      this.statMultipliers.fireRate += 0.55;
      this.maxHp = Math.max(1, Math.round(this.maxHp * 0.7));
      this.hp = Math.min(this.hp, this.maxHp);
    }

    return true;
  }

  /** Alquimia Bélica: +15% damage for every 200 coins earned this run. */
  public getArcanaDamageMultiplier(): number {
    if (!this.hasArcana('war_alchemy')) {
      return 1;
    }
    return 1 + Math.floor(this.coinsEarned / 200) * 0.15;
  }

  public getDamageMultiplier(): number {
    return this.statMultipliers.damage * this.getArcanaDamageMultiplier();
  }

  /** Sobrecarga Vital: consumes the pending nova after a full heal. */
  public consumeVitalNova(): boolean {
    if (!this.vitalNovaPending) {
      return false;
    }
    this.vitalNovaPending = false;
    return true;
  }

  /** Imán Gravitacional: gems being pulled keep the slow field alive. */
  public noteGemAttraction(): void {
    if (this.hasArcana('gravitational_magnet')) {
      this.magnetSlowRemainingMs = 140;
    }
  }

  /** Slows enemies close to the hero while the magnet field is active. */
  public getMagnetSlowMultiplier(
    playerX: number,
    playerY: number,
    enemyX: number,
    enemyY: number,
  ): number {
    if (this.magnetSlowRemainingMs <= 0 || !this.hasArcana('gravitational_magnet')) {
      return 1;
    }
    const dx = enemyX - playerX;
    const dy = enemyY - playerY;
    return dx * dx + dy * dy <= 300 * 300 ? 0.6 : 1;
  }

  /** Enters Sobrecarga Temporal with the current build intact. */
  public startEndless(): void {
    this.endlessActive = true;
    this.endlessWave = 1;
    this.endlessElapsedMs = 0;
    this.endlessCoinMultiplier = 1;
  }

  /** Advances the Overload wave and its +25% coin bonus per wave. */
  public setEndlessWave(wave: number): void {
    this.endlessWave = Math.max(1, Math.floor(wave));
    this.endlessCoinMultiplier = 1 + (this.endlessWave - 1) * 0.25;
  }

  public canLevelUp(): boolean {
    return this.xp >= this.xpToNextLevel;
  }

  /** Consumes one level-up step while preserving overflow XP. */
  public consumeLevelUp(): boolean {
    if (!this.canLevelUp()) {
      return false;
    }
    this.xp -= this.xpToNextLevel;
    this.level += 1;
    this.xpToNextLevel = computeXpForNextLevel(this.level);
    this.levelTimestampsMs[this.level] = this.elapsedTimeMs;
    return true;
  }

  public takeDamage(amount: number): void {
    if (amount <= 0) {
      return;
    }
    this.hp = Math.max(0, this.hp - amount);
  }

  /** Restores player HP up to maxHp; returns actual HP gained. */
  public heal(amount: number): number {
    if (amount <= 0 || this.hp <= 0) {
      return 0;
    }
    const prevHp = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    const healed = Math.round(this.hp - prevHp);
    if (healed > 0 && this.hp >= this.maxHp - 1e-6 && this.hasArcana('vital_overload')) {
      this.vitalNovaPending = true;
    }
    return healed;
  }

  /** Activates or refreshes temporary fire-rate overdrive ("Frenesí"). */
  public activateFrenzy(fireRateBonus: number, durationMs: number): void {
    if (fireRateBonus <= 0 || durationMs <= 0) {
      return;
    }
    this.frenzyFireRateBonus = Math.max(this.frenzyFireRateBonus, fireRateBonus);
    this.frenzyDurationMs = durationMs;
    this.frenzyRemainingMs = Math.max(this.frenzyRemainingMs, durationMs);
  }

  /** Advances active timed buffs (e.g., Frenzy fire rate boost). */
  public updateBuffs(dtMs: number): void {
    if (this.ultimateCooldownRemainingMs > 0) {
      this.ultimateCooldownRemainingMs = Math.max(
        0,
        this.ultimateCooldownRemainingMs - Math.max(0, dtMs),
      );
    }
    if (this.magnetSlowRemainingMs > 0) {
      this.magnetSlowRemainingMs = Math.max(0, this.magnetSlowRemainingMs - dtMs);
    }
    if (this.frenzyRemainingMs <= 0) {
      return;
    }
    this.frenzyRemainingMs = Math.max(0, this.frenzyRemainingMs - dtMs);
    if (this.frenzyRemainingMs <= 0) {
      this.frenzyRemainingMs = 0;
      this.frenzyFireRateBonus = 0;
    }
  }

  public getEffectiveFireRateMultiplier(): number {
    return this.statMultipliers.fireRate * (1 + this.frenzyFireRateBonus);
  }

  public unlockEra(eraId: string, eraIndex: number, eraName: string): void {
    this.unlockedEras.add(eraId);
    this.currentEraIndex = eraIndex;
    this.currentEraName = eraName;
  }

  public unlockWeapon(weaponId: string): void {
    if (!this.unlockedWeapons.includes(weaponId)) {
      this.unlockedWeapons.push(weaponId);
    }
    if (this.weaponLevels[weaponId] === undefined) {
      this.weaponLevels[weaponId] = 1;
    }
  }

  public getWeaponLevel(weaponId: string): number {
    return this.weaponLevels[weaponId] ?? 0;
  }

  public isWeaponMaxLevel(weaponId: string): boolean {
    return this.getWeaponLevel(weaponId) >= MAX_WEAPON_LEVEL;
  }

  /**
   * Next level card this weapon can still take. Banishment must not wall a
   * weapon off: skipping a tier offers the next unbanished one instead, so the
   * weapon still reaches level 5 (and the fusion gate stays reachable) at the
   * cost of never collecting the skipped tier's bonus.
   */
  public getNextWeaponLevelTarget(weaponId: string): number {
    const current = this.getWeaponLevel(weaponId);
    for (let level = current + 1; level <= MAX_WEAPON_LEVEL; level += 1) {
      if (!this.banishedUpgradeIds.has(`weapon_${weaponId}_lvl${level}`)) {
        return level;
      }
    }
    return MAX_WEAPON_LEVEL + 1;
  }

  public getWeaponDamageMultiplier(weaponId: string): number {
    return this.weaponDamageMultipliers[weaponId] ?? 1;
  }

  public getWeaponFireRateMultiplier(weaponId: string): number {
    return this.weaponFireRateMultipliers[weaponId] ?? 1;
  }

  /**
   * Anachronistic fusion gate: both ingredients must be equipped and at least
   * one of them must sit at max weapon level, so fusions demand a real build.
   */
  public canFuseWeapon(requires: readonly string[]): boolean {
    if (requires.length < 2) {
      return false;
    }
    let atMax = false;
    for (let i = 0; i < requires.length; i += 1) {
      if (!this.unlockedWeapons.includes(requires[i])) {
        return false;
      }
      if (this.isWeaponMaxLevel(requires[i])) {
        atMax = true;
      }
    }
    return atMax;
  }

  /** Toggles a weapon on or off for isolated testing; returns new active state. */
  public toggleWeapon(weaponId: string): boolean {
    const idx = this.unlockedWeapons.indexOf(weaponId);
    if (idx !== -1) {
      this.unlockedWeapons.splice(idx, 1);
      return false;
    }
    this.unlockedWeapons.push(weaponId);
    if (this.weaponLevels[weaponId] === undefined) {
      this.weaponLevels[weaponId] = 1;
    }
    return true;
  }

  /** Replaces the currently equipped weapons list. */
  public setEquippedWeapons(weaponIds: string[]): void {
    this.unlockedWeapons.length = 0;
    for (let i = 0; i < weaponIds.length; i += 1) {
      if (!this.unlockedWeapons.includes(weaponIds[i])) {
        this.unlockedWeapons.push(weaponIds[i]);
      }
      if (this.weaponLevels[weaponIds[i]] === undefined) {
        this.weaponLevels[weaponIds[i]] = 1;
      }
    }
  }

  public isUpgradeEligible(upgrade: UpgradeConfig): boolean {
    if (this.banishedUpgradeIds.has(upgrade.id)) {
      return false;
    }
    if (upgrade.eraId && !this.unlockedEras.has(upgrade.eraId)) {
      return false;
    }
    if (upgrade.stat === 'weaponLevel') {
      const weaponId = upgrade.weaponId;
      if (!weaponId || !this.unlockedWeapons.includes(weaponId)) {
        return false;
      }
      const current = this.getWeaponLevel(weaponId);
      const target = upgrade.weaponLevel ?? MAX_WEAPON_LEVEL;
      // Only the next reachable level is offered; a maxed weapon has no card left.
      return current < MAX_WEAPON_LEVEL && target === this.getNextWeaponLevelTarget(weaponId);
    }
    if (
      upgrade.stat === 'unlockWeapon' &&
      upgrade.weaponId &&
      this.unlockedWeapons.includes(upgrade.weaponId)
    ) {
      return false;
    }
    if (
      upgrade.stat === 'magnetRadius' &&
      this.statMultipliers.magnetRadius >= this.caps.maxMagnetMultiplier - 1e-4
    ) {
      return false;
    }
    if (upgrade.stat === 'maxHp' && this.maxHp >= this.caps.maxHpCap) {
      return false;
    }
    if (
      upgrade.stat === 'moveSpeed' &&
      this.statMultipliers.moveSpeed >= this.caps.maxMoveSpeedMultiplier - 1e-4
    ) {
      return false;
    }
    return true;
  }

  /**
   * Picks `count` distinct, eligible upgrades by rolling each card's rarity
   * against the configured weights (`rarityWeights` on level-up, the stronger
   * `chestRarityWeights` on boss chests), so legendaries are no longer handed
   * out once per level. Rarities whose bucket is exhausted are re-normalized
   * away instead of forcing a card of that rarity, and `repeatable` upgrades
   * only backfill as a last resort. Ids never repeat inside a single roll, and
   * neither do effect keys (`stat` + `weaponId`), so a roll can never offer two
   * damage cards or two cards for the same weapon unless the pool is exhausted.
   */
  public rollUpgradeChoices(
    count: number,
    config: UpgradesDataConfig,
    rng: () => number = Math.random,
    weightsOverride?: Record<UpgradeRarity, number>,
  ): UpgradeConfig[] {
    const buckets: Record<UpgradeRarity, UpgradeConfig[]> = {
      common: [],
      rare: [],
      legendary: [],
    };
    const repeatablePool: UpgradeConfig[] = [];

    for (let i = 0; i < config.upgrades.length; i += 1) {
      const upgrade = config.upgrades[i];
      if (!this.isUpgradeEligible(upgrade)) {
        continue;
      }
      buckets[upgrade.rarity].push(upgrade);
      if (upgrade.repeatable) {
        repeatablePool.push(upgrade);
      }
    }

    const weights = weightsOverride ?? config.rarityWeights ?? DEFAULT_RARITY_WEIGHTS;
    const picked: UpgradeConfig[] = [];
    const pickedIds = new Set<string>();
    // Cards that grant the same effect would waste a slot, so track the effect
    // key (stat + weaponId) alongside the ids.
    const pickedEffectKeys = new Set<string>();
    const effectKey = (upgrade: UpgradeConfig): string =>
      upgrade.weaponId ? `${upgrade.stat}:${upgrade.weaponId}` : upgrade.stat;

    const hasUnusedEffect = (pool: UpgradeConfig[]): boolean =>
      pool.some((upgrade) => !pickedEffectKeys.has(effectKey(upgrade)));

    const takeRandom = (pool: UpgradeConfig[]): UpgradeConfig | undefined => {
      const available: number[] = [];
      for (let i = 0; i < pool.length; i += 1) {
        if (!pickedEffectKeys.has(effectKey(pool[i]))) {
          available.push(i);
        }
      }
      if (available.length === 0) {
        return undefined;
      }
      const slot = Math.min(available.length - 1, Math.floor(rng() * available.length));
      const chosen = pool.splice(available[slot], 1)[0];
      pickedEffectKeys.add(effectKey(chosen));
      return chosen;
    };

    // Roll among the rarities that still have cards with an unused effect and
    // re-normalize their weights, so an empty bucket never feeds a forced slot.
    const rollRarity = (): UpgradeRarity | null => {
      const eligible = RARITY_ORDER.filter((rarity) => hasUnusedEffect(buckets[rarity]));
      if (eligible.length === 0) {
        return null;
      }

      let total = 0;
      for (let i = 0; i < eligible.length; i += 1) {
        total += Math.max(0, weights[eligible[i]] ?? 0);
      }
      if (total <= 0) {
        return eligible[Math.min(eligible.length - 1, Math.floor(rng() * eligible.length))];
      }

      let roll = rng() * total;
      for (let i = 0; i < eligible.length; i += 1) {
        roll -= Math.max(0, weights[eligible[i]] ?? 0);
        if (roll < 0) {
          return eligible[i];
        }
      }
      return eligible[eligible.length - 1];
    };

    for (let i = 0; i < count; i += 1) {
      const rarity = rollRarity();
      if (!rarity) {
        break;
      }
      const chosen = takeRandom(buckets[rarity]);
      if (chosen) {
        picked.push(chosen);
        pickedIds.add(chosen.id);
      }
    }

    // Last resort: repeatable stat boosts with a fresh effect and id first,
    // then fresh ids only, and finally any repeatable card.
    if (picked.length < count && repeatablePool.length > 0) {
      const unusedEffects = repeatablePool.filter(
        (upgrade) => !pickedIds.has(upgrade.id) && !pickedEffectKeys.has(effectKey(upgrade)),
      );
      while (picked.length < count && unusedEffects.length > 0) {
        const idx = Math.floor(rng() * unusedEffects.length);
        const chosen = unusedEffects.splice(idx, 1)[0];
        picked.push(chosen);
        pickedIds.add(chosen.id);
        pickedEffectKeys.add(effectKey(chosen));
      }

      const unusedIds = repeatablePool.filter((upgrade) => !pickedIds.has(upgrade.id));
      while (picked.length < count && unusedIds.length > 0) {
        const idx = Math.floor(rng() * unusedIds.length);
        const chosen = unusedIds.splice(idx, 1)[0];
        picked.push(chosen);
        pickedIds.add(chosen.id);
        pickedEffectKeys.add(effectKey(chosen));
      }

      while (picked.length < count) {
        const idx = Math.floor(rng() * repeatablePool.length);
        picked.push(repeatablePool[idx]);
      }
    }

    return picked;
  }

  /** Applies the chosen upgrade and returns any immediate gold coins granted. */
  public applyUpgrade(upgrade: UpgradeConfig): number {
    switch (upgrade.stat) {
      case 'damage':
        this.statMultipliers.damage += upgrade.value;
        return 0;
      case 'fireRate':
        this.statMultipliers.fireRate += upgrade.value;
        return 0;
      case 'moveSpeed':
        this.statMultipliers.moveSpeed = Math.min(
          this.caps.maxMoveSpeedMultiplier,
          this.statMultipliers.moveSpeed + upgrade.value,
        );
        return 0;
      case 'magnetRadius':
        this.statMultipliers.magnetRadius = Math.min(
          this.caps.maxMagnetMultiplier,
          this.statMultipliers.magnetRadius + upgrade.value,
        );
        return 0;
      case 'maxHp': {
        const nextMax = Math.min(this.caps.maxHpCap, this.maxHp + upgrade.value);
        const gained = Math.max(0, nextMax - this.maxHp);
        this.maxHp = nextMax;
        this.hp = Math.min(this.maxHp, this.hp + gained);
        return 0;
      }
      case 'extraProjectile':
        this.extraProjectiles += Math.max(1, Math.round(upgrade.value));
        return 0;
      case 'extraOrbitStone':
        this.extraOrbitStones += Math.max(1, Math.round(upgrade.value));
        return 0;
      case 'pierce':
        this.bonusPierce += Math.max(1, Math.round(upgrade.value));
        return 0;
      case 'unlockWeapon':
        if (upgrade.weaponId) {
          this.unlockWeapon(upgrade.weaponId);
        }
        return 0;
      case 'weaponLevel': {
        const weaponId = upgrade.weaponId;
        if (!weaponId || !this.unlockedWeapons.includes(weaponId)) {
          return 0;
        }
        const current = this.getWeaponLevel(weaponId);
        const target = Math.min(
          MAX_WEAPON_LEVEL,
          Math.max(current, Math.round(upgrade.weaponLevel ?? current + 1)),
        );
        this.weaponLevels[weaponId] = target;
        this.weaponDamageMultipliers[weaponId] =
          this.getWeaponDamageMultiplier(weaponId) + Math.max(0, upgrade.weaponDamageBonus ?? 0);
        this.weaponFireRateMultipliers[weaponId] =
          this.getWeaponFireRateMultiplier(weaponId) + Math.max(0, upgrade.weaponFireRateBonus ?? 0);
        return 0;
      }
      case 'heal':
        this.heal(upgrade.value);
        return 0;
      case 'coins':
        return this.addCoins(upgrade.value);
    }
  }

  public reset(
    metaBonuses?: Partial<MetaRunBonuses>,
    character?: CharacterConfig,
  ): void {
    this.initialMaxHp = this.baseMaxHp;
    this.hp = this.initialMaxHp;
    this.maxHp = this.initialMaxHp;
    this.level = 1;
    this.xp = 0;
    this.xpToNextLevel = computeXpForNextLevel(1);
    this.kills = 0;
    this.coinsEarned = 0;
    this.coinGainMultiplier = 1;
    this.coinFractionCarry = 0;
    this.frenzyRemainingMs = 0;
    this.frenzyDurationMs = 8000;
    this.frenzyFireRateBonus = 0;
    this.extraProjectiles = 0;
    this.extraOrbitStones = 0;
    this.bonusPierce = 0;
    this.ultimateCharge = 0;
    this.ultimateCooldownRemainingMs = 0;
    this.endlessActive = false;
    this.endlessWave = 1;
    this.endlessElapsedMs = 0;
    this.endlessCoinMultiplier = 1;
    this.statMultipliers.damage = 1;
    this.statMultipliers.fireRate = 1;
    this.statMultipliers.moveSpeed = 1;
    this.statMultipliers.magnetRadius = 1;
    this.projectileRangeMultiplier = 1;
    this.ultimateChargeMultiplier = 1;
    this.arcanas = [];
    this.vitalNovaPending = false;
    this.magnetSlowRemainingMs = 0;
    this.rerollsRemaining = 0;
    this.skipsRemaining = 0;
    this.banishesRemaining = 0;
    this.banishedUpgradeIds = new Set<string>();
    this.weaponLevels = {};
    this.weaponDamageMultipliers = {};
    this.weaponFireRateMultipliers = {};
    this.unlockedWeapons = [this.initialWeaponId];
    this.unlockedEras = new Set<string>([this.initialEraId]);
    this.elapsedTimeMs = 0;
    this.levelTimestampsMs = {};
    this.currentEraIndex = 0;
    this.currentEraName = this.initialEraName;
    this.applyCharacter(character);
    this.applyMetaBonuses(metaBonuses);
    this.syncWeaponLevels();
  }

  /** Gives every equipped weapon a level 1 entry after a character swap. */
  private syncWeaponLevels(): void {
    for (let i = 0; i < this.unlockedWeapons.length; i += 1) {
      const id = this.unlockedWeapons[i];
      if (this.weaponLevels[id] === undefined) {
        this.weaponLevels[id] = 1;
      }
    }
  }

  /** Applies the selected archetype's starting weapon and stat modifiers. */
  private applyCharacter(character?: CharacterConfig): void {
    if (!character) {
      return;
    }
    const mods = character.modifiers;
    this.unlockedWeapons = [character.startingWeaponId];
    this.statMultipliers.damage += mods.damage ?? 0;
    this.statMultipliers.fireRate += mods.fireRate ?? 0;
    this.projectileRangeMultiplier = 1 + (mods.projectileRange ?? 0);
    this.bonusPierce += Math.max(0, Math.round(mods.pierce ?? 0));
    this.ultimateChargeMultiplier = 1 + (mods.ultimateCharge ?? 0);
    this.initialMaxHp = Math.max(1, Math.round(this.baseMaxHp * (1 + (mods.maxHp ?? 0))));
    this.maxHp = this.initialMaxHp;
    this.hp = this.maxHp;
  }

  private applyMetaBonuses(metaBonuses?: Partial<MetaRunBonuses>): void {
    if (!metaBonuses) {
      return;
    }

    const hpBonus = metaBonuses.maxHp ?? 0;
    if (hpBonus > 0) {
      this.maxHp = Math.min(this.caps.maxHpCap, this.initialMaxHp + hpBonus);
      this.hp = this.maxHp;
    }
    this.statMultipliers.damage += metaBonuses.damage ?? 0;
    this.statMultipliers.moveSpeed = Math.min(
      this.caps.maxMoveSpeedMultiplier,
      this.statMultipliers.moveSpeed + (metaBonuses.moveSpeed ?? 0),
    );
    this.statMultipliers.magnetRadius = Math.min(
      this.caps.maxMagnetMultiplier,
      this.statMultipliers.magnetRadius + (metaBonuses.magnetRadius ?? 0),
    );
    this.coinGainMultiplier = Math.max(1, 1 + (metaBonuses.coinGain ?? 0));
    this.extraProjectiles += Math.max(0, Math.round(metaBonuses.startingProjectiles ?? 0));
    this.statMultipliers.fireRate += Math.max(0, metaBonuses.fireRate ?? 0);
    this.rerollsRemaining = Math.max(0, Math.round(metaBonuses.rerolls ?? 0));
    this.skipsRemaining = Math.max(0, Math.round(metaBonuses.skips ?? 0));
    this.banishesRemaining = Math.max(0, Math.round(metaBonuses.banishes ?? 0));
  }
}
