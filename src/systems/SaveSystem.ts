import type { MetaRunBonuses, MetaUpgradeConfig } from '../core/types';

export interface SaveData {
  version: number;
  coins: number;
  metaUpgrades: Record<string, number>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const SAVE_VERSION = 1;
const DEFAULT_STORAGE_KEY = 'proyecto_vampire_save_v1';

/**
 * Pure persistent meta-progression store backed by localStorage.
 * Stores accumulated gold coins and purchased permanent upgrade levels.
 */
export class SaveSystem {
  private readonly storageKey: string;
  private readonly storage: StorageLike | null;
  private data: SaveData;

  constructor(storage?: StorageLike | null, storageKey = DEFAULT_STORAGE_KEY) {
    this.storageKey = storageKey;
    this.storage = storage !== undefined ? storage : this.resolveBrowserStorage();
    this.data = this.load();
  }

  public getCoins(): number {
    return this.data.coins;
  }

  public addCoins(amount: number): number {
    const safeAmount = Math.max(0, Math.floor(amount));
    if (safeAmount <= 0) {
      return this.data.coins;
    }
    this.data.coins += safeAmount;
    this.save();
    return this.data.coins;
  }

  public spendCoins(amount: number): boolean {
    const safeAmount = Math.max(0, Math.floor(amount));
    if (safeAmount <= 0 || this.data.coins < safeAmount) {
      return false;
    }
    this.data.coins -= safeAmount;
    this.save();
    return true;
  }

  public getUpgradeLevel(upgradeId: string): number {
    return this.data.metaUpgrades[upgradeId] ?? 0;
  }

  public getAllUpgradeLevels(): Readonly<Record<string, number>> {
    return this.data.metaUpgrades;
  }

  public isMaxed(config: MetaUpgradeConfig): boolean {
    return this.getUpgradeLevel(config.id) >= config.maxLevel;
  }

  public getNextCost(config: MetaUpgradeConfig): number {
    const level = this.getUpgradeLevel(config.id);
    if (level >= config.maxLevel) {
      return 0;
    }
    return Math.max(1, Math.round(config.baseCost * Math.pow(config.costMultiplier, level)));
  }

  public canAffordUpgrade(config: MetaUpgradeConfig): boolean {
    if (this.isMaxed(config)) {
      return false;
    }
    return this.data.coins >= this.getNextCost(config);
  }

  public purchaseUpgrade(config: MetaUpgradeConfig): boolean {
    if (this.isMaxed(config)) {
      return false;
    }
    const cost = this.getNextCost(config);
    if (this.data.coins < cost) {
      return false;
    }
    this.data.coins -= cost;
    this.data.metaUpgrades[config.id] = this.getUpgradeLevel(config.id) + 1;
    this.save();
    return true;
  }

  /** Aggregates permanent stat bonuses owned for starting a new run. */
  public computeRunBonuses(upgrades: readonly MetaUpgradeConfig[]): MetaRunBonuses {
    const bonuses: MetaRunBonuses = {
      maxHp: 0,
      damage: 0,
      moveSpeed: 0,
      magnetRadius: 0,
      coinGain: 0,
    };

    for (let i = 0; i < upgrades.length; i += 1) {
      const cfg = upgrades[i];
      const level = Math.min(cfg.maxLevel, this.getUpgradeLevel(cfg.id));
      if (level <= 0) {
        continue;
      }
      bonuses[cfg.stat] += cfg.valuePerLevel * level;
    }

    return bonuses;
  }

  public resetSave(): void {
    this.data = this.createEmptySave();
    this.save();
  }

  /** Resets only permanent shop upgrade levels back to 0 so the shop flow can be re-tested. */
  public resetShopUpgrades(): void {
    this.data.metaUpgrades = {};
    this.save();
  }

  private load(): SaveData {
    if (!this.storage) {
      return this.createEmptySave();
    }

    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) {
        return this.createEmptySave();
      }
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      return this.sanitize(parsed);
    } catch {
      return this.createEmptySave();
    }
  }

  private save(): void {
    if (!this.storage) {
      return;
    }

    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.data));
    } catch {
      // Ignore storage quota / restricted iframe errors cleanly.
    }
  }

  private sanitize(raw: Partial<SaveData> | null | undefined): SaveData {
    const coins =
      typeof raw?.coins === 'number' && Number.isFinite(raw.coins)
        ? Math.max(0, Math.floor(raw.coins))
        : 0;

    const cleanUpgrades: Record<string, number> = {};
    if (raw?.metaUpgrades && typeof raw.metaUpgrades === 'object') {
      for (const [id, level] of Object.entries(raw.metaUpgrades)) {
        if (typeof level === 'number' && Number.isFinite(level) && level > 0) {
          cleanUpgrades[id] = Math.floor(level);
        }
      }
    }

    return {
      version: SAVE_VERSION,
      coins,
      metaUpgrades: cleanUpgrades,
    };
  }

  private createEmptySave(): SaveData {
    return {
      version: SAVE_VERSION,
      coins: 0,
      metaUpgrades: {},
    };
  }

  private resolveBrowserStorage(): StorageLike | null {
    try {
      if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
        return globalThis.localStorage;
      }
    } catch {
      return null;
    }
    return null;
  }
}
