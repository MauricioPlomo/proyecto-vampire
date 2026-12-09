import type {
  MetaRunBonuses,
  StatMultipliers,
  UpgradeConfig,
  UpgradeRarity,
  UpgradesDataConfig,
} from './types';

const RARITY_ORDER: UpgradeRarity[] = ['common', 'rare', 'legendary'];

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
  public bonusPierce: number;
  public statMultipliers: StatMultipliers;
  public unlockedWeapons: string[];
  public unlockedEras: Set<string>;
  public elapsedTimeMs: number;
  public currentEraIndex: number;
  public currentEraName: string;
  public readonly caps: StatCaps;

  private readonly initialMaxHp: number;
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
  ) {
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

    this.hp = baseMaxHp;
    this.maxHp = baseMaxHp;
    this.level = 1;
    this.xp = 0;
    this.xpToNextLevel = computeXpForNextLevel(1);
    this.kills = 0;
    this.coinsEarned = 0;
    this.coinGainMultiplier = 1;
    this.extraProjectiles = 0;
    this.bonusPierce = 0;
    this.statMultipliers = {
      damage: 1,
      fireRate: 1,
      moveSpeed: 1,
      magnetRadius: 1,
    };
    this.unlockedWeapons = [initialWeaponId];
    this.unlockedEras = new Set<string>([initialEraId]);
    this.elapsedTimeMs = 0;
    this.currentEraIndex = 0;
    this.currentEraName = initialEraName;
    this.applyMetaBonuses(metaBonuses);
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
    const exact = baseAmount * this.coinGainMultiplier + this.coinFractionCarry;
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
    return Math.round(this.hp - prevHp);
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
  }

  /** Toggles a weapon on or off for isolated testing; returns new active state. */
  public toggleWeapon(weaponId: string): boolean {
    const idx = this.unlockedWeapons.indexOf(weaponId);
    if (idx !== -1) {
      this.unlockedWeapons.splice(idx, 1);
      return false;
    }
    this.unlockedWeapons.push(weaponId);
    return true;
  }

  /** Replaces the currently equipped weapons list. */
  public setEquippedWeapons(weaponIds: string[]): void {
    this.unlockedWeapons.length = 0;
    for (let i = 0; i < weaponIds.length; i += 1) {
      if (!this.unlockedWeapons.includes(weaponIds[i])) {
        this.unlockedWeapons.push(weaponIds[i]);
      }
    }
  }

  public isUpgradeEligible(upgrade: UpgradeConfig): boolean {
    if (upgrade.eraId && !this.unlockedEras.has(upgrade.eraId)) {
      return false;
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
   * Picks `count` distinct, eligible upgrades guaranteeing a rarity spread:
   * with three cards this always deals one common, one rare and one legendary
   * (shuffled), so every level-up shows exactly one card of each rarity and
   * never repeats an upgrade id. Missing rarities are backfilled from the
   * remaining pool and then from `repeatable` upgrades so `count` is guaranteed.
   */
  public rollUpgradeChoices(
    count: number,
    config: UpgradesDataConfig,
    rng: () => number = Math.random,
    _weightsOverride?: Record<UpgradeRarity, number>,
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
      // Repeatables also live in their rarity bucket so a run always keeps at
      // least one candidate per rarity even after unique cards are exhausted.
      if (upgrade.repeatable) {
        repeatablePool.push(upgrade);
        buckets[upgrade.rarity].push(upgrade);
      } else {
        buckets[upgrade.rarity].push(upgrade);
      }
    }

    const picked: UpgradeConfig[] = [];
    const pickedIds = new Set<string>();

    const takeRandom = (pool: UpgradeConfig[]): UpgradeConfig | undefined => {
      if (pool.length === 0) {
        return undefined;
      }
      const idx = Math.floor(rng() * pool.length);
      return pool.splice(idx, 1)[0];
    };

    // One card per rarity, in a shuffled order, so the spread is never positional.
    const plan: UpgradeRarity[] = [];
    for (let i = 0; i < count; i += 1) {
      plan.push(RARITY_ORDER[i % RARITY_ORDER.length]);
    }
    for (let i = plan.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const swap = plan[i];
      plan[i] = plan[j];
      plan[j] = swap;
    }

    for (let i = 0; i < plan.length && picked.length < count; i += 1) {
      const chosen = takeRandom(buckets[plan[i]]);
      if (chosen) {
        picked.push(chosen);
        pickedIds.add(chosen.id);
      }
    }

    // Backfill any missing slot with a card of another rarity.
    while (picked.length < count) {
      const remaining = [...buckets.common, ...buckets.rare, ...buckets.legendary];
      if (remaining.length === 0) {
        break;
      }
      const index = Math.floor(rng() * remaining.length);
      const chosen = remaining[index];
      for (let r = 0; r < RARITY_ORDER.length; r += 1) {
        const bucket = buckets[RARITY_ORDER[r]];
        const at = bucket.indexOf(chosen);
        if (at !== -1) {
          bucket.splice(at, 1);
          break;
        }
      }
      if (!pickedIds.has(chosen.id)) {
        picked.push(chosen);
        pickedIds.add(chosen.id);
      }
    }

    // Last resort: repeatable stat boosts, distinct first, then any.
    if (picked.length < count && repeatablePool.length > 0) {
      const unused = repeatablePool.filter((u) => !pickedIds.has(u.id));
      while (picked.length < count && unused.length > 0) {
        const idx = Math.floor(rng() * unused.length);
        const chosen = unused.splice(idx, 1)[0];
        picked.push(chosen);
        pickedIds.add(chosen.id);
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
      case 'pierce':
        this.bonusPierce += Math.max(1, Math.round(upgrade.value));
        return 0;
      case 'unlockWeapon':
        if (upgrade.weaponId) {
          this.unlockWeapon(upgrade.weaponId);
        }
        return 0;
      case 'heal':
        this.heal(upgrade.value);
        return 0;
      case 'coins':
        return this.addCoins(upgrade.value);
    }
  }

  public reset(metaBonuses?: Partial<MetaRunBonuses>): void {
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
    this.bonusPierce = 0;
    this.statMultipliers.damage = 1;
    this.statMultipliers.fireRate = 1;
    this.statMultipliers.moveSpeed = 1;
    this.statMultipliers.magnetRadius = 1;
    this.unlockedWeapons = [this.initialWeaponId];
    this.unlockedEras = new Set<string>([this.initialEraId]);
    this.elapsedTimeMs = 0;
    this.currentEraIndex = 0;
    this.currentEraName = this.initialEraName;
    this.applyMetaBonuses(metaBonuses);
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
  }
}
