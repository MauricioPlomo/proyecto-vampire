import { computeEndlessRewards } from '../core/endless';
import { computeRunScore, createEmptyRecord, type RunRecord, type RunResult } from '../core/records';
import type { MetaRunBonuses, MetaUpgradeConfig, UserSettings } from '../core/types';

export const DEFAULT_USER_SETTINGS: UserSettings = {
  musicVolume: 0.8,
  sfxVolume: 0.8,
  showDamageNumbers: true,
  screenShake: true,
  showFps: true,
  devToolsEnabled: false,
};

export interface SaveData {
  version: number;
  coins: number;
  metaUpgrades: Record<string, number>;
  record: RunRecord;
  settings: UserSettings;
  /** First-time Cataclismo tutorial, shown once the meter first fills. */
  hasSeenUltiTutorial: boolean;
  /** Best Sobrecarga Temporal wave ever reached. */
  bestEndlessWave: number;
  /** Selected playable archetype. */
  selectedCharacter: string;
  unlockedCharacters: string[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const SAVE_VERSION = 2;
const DEFAULT_STORAGE_KEY = 'proyecto_vampire_save_v1';
const DEFAULT_CHARACTER_ID = 'time_traveler';
const SAVE_DEBOUNCE_MS = 1500;

/**
 * Pure persistent meta-progression store backed by localStorage.
 * Stores accumulated gold coins and purchased permanent upgrade levels.
 */
export class SaveSystem {
  private readonly storageKey: string;
  private readonly storage: StorageLike | null;
  private data: SaveData;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(storage?: StorageLike | null, storageKey = DEFAULT_STORAGE_KEY) {
    this.storageKey = storageKey;
    this.storage = storage !== undefined ? storage : this.resolveBrowserStorage();
    this.data = this.load();
  }

  public getCoins(): number {
    return this.data.coins;
  }

  /** Best-run record used by the menu and game-over screens as a replay hook. */
  public getRecord(): RunRecord {
    return this.data.record;
  }

  /** Current persistent preferences; never mutate the returned object directly. */
  public getSettings(): Readonly<UserSettings> {
    return this.data.settings;
  }

  /**
   * Merges and sanitizes a settings patch (volumes snapped to 10% steps) and
   * writes it immediately, since preferences change rarely and must survive a
   * crash or tab close right after closing the modal.
   */
  public updateSettings(patch: Partial<UserSettings>): Readonly<UserSettings> {
    this.data.settings = this.sanitizeSettings({ ...this.data.settings, ...patch });
    this.flush();
    return this.data.settings;
  }

  public resetSettings(): Readonly<UserSettings> {
    this.data.settings = { ...DEFAULT_USER_SETTINGS };
    this.flush();
    return this.data.settings;
  }

  /**
   * Stores the finished run and returns whether it beat the previous best
   * score. Every run increments `runs`, even if it was not a record.
   */
  public submitRun(result: RunResult): { isNewRecord: boolean; record: RunRecord } {
    const previous = this.data.record ?? createEmptyRecord();
    const score = computeRunScore(result);
    const isNewRecord = score > previous.score;

    this.data.record = {
      score: Math.max(previous.score, score),
      kills: Math.max(previous.kills, Math.max(0, Math.floor(result.kills))),
      level: Math.max(previous.level, Math.max(1, Math.floor(result.level))),
      survivedMs: Math.max(previous.survivedMs, Math.max(0, result.survivedMs)),
      eraIndex: Math.max(previous.eraIndex, Math.max(0, result.eraIndex)),
      victory: previous.victory || result.victory,
      runs: previous.runs + 1,
      victories: previous.victories + (result.victory ? 1 : 0),
    };
    if (result.victory) {
      this.unlockCharacter('technomancer');
    }
    if (result.eraIndex >= 1) {
      this.unlockCharacter('primitive_berserker');
    }
    this.flush();
    return { isNewRecord, record: this.data.record };
  }

  public addCoins(amount: number): number {
    const safeAmount = Math.max(0, Math.floor(amount));
    if (safeAmount <= 0) {
      return this.data.coins;
    }
    this.data.coins += safeAmount;
    this.scheduleSave();
    return this.data.coins;
  }

  public spendCoins(amount: number): boolean {
    const safeAmount = Math.max(0, Math.floor(amount));
    if (safeAmount <= 0 || this.data.coins < safeAmount) {
      return false;
    }
    this.data.coins -= safeAmount;
    this.flush();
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
    this.flush();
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
      startingProjectiles: 0,
      fireRate: 0,
      rerolls: 0,
      skips: 0,
      banishes: 0,
    };

    for (let i = 0; i < upgrades.length; i += 1) {
      const cfg = upgrades[i];
      const level = Math.min(cfg.maxLevel, this.getUpgradeLevel(cfg.id));
      if (level <= 0) {
        continue;
      }
      bonuses[cfg.stat] += cfg.valuePerLevel * level;
    }

    const rewards = computeEndlessRewards(this.data.bestEndlessWave);
    bonuses.coinGain += rewards.goldBonus;
    bonuses.startingProjectiles += rewards.startingProjectiles;
    bonuses.fireRate += rewards.fireRateBonus;

    return bonuses;
  }

  public getBestEndlessWave(): number {
    return this.data.bestEndlessWave;
  }

  /** Stores a new Overload record and reports whether it improved the best. */
  public recordEndlessWave(wave: number): { isNewBest: boolean; best: number } {
    const safeWave = Math.max(0, Math.floor(wave));
    const isNewBest = safeWave > this.data.bestEndlessWave;
    if (isNewBest) {
      this.data.bestEndlessWave = safeWave;
      if (safeWave >= 3) {
        this.unlockCharacter('technomancer');
      }
      this.flush();
    }
    return { isNewBest, best: this.data.bestEndlessWave };
  }

  /** Permanent Crono-Maestro emblem unlocked at Overload wave 10. */
  public hasChronoMasterEmblem(): boolean {
    return computeEndlessRewards(this.data.bestEndlessWave).chronoMasterEmblem;
  }

  public getSelectedCharacter(): string {
    return this.data.selectedCharacter;
  }

  /** Selects an archetype only when it is already unlocked. */
  public setSelectedCharacter(characterId: string): boolean {
    if (!this.isCharacterUnlocked(characterId)) {
      return false;
    }
    this.data.selectedCharacter = characterId;
    this.flush();
    return true;
  }

  public getUnlockedCharacters(): readonly string[] {
    return this.data.unlockedCharacters;
  }

  public isCharacterUnlocked(characterId: string): boolean {
    return this.data.unlockedCharacters.includes(characterId);
  }

  public unlockCharacter(characterId: string): boolean {
    if (this.isCharacterUnlocked(characterId)) {
      return false;
    }
    this.data.unlockedCharacters.push(characterId);
    this.flush();
    return true;
  }

  /** Buys a locked archetype with gold; stops on insufficient funds. */
  public unlockCharacterWithCoins(characterId: string, cost: number): boolean {
    if (this.isCharacterUnlocked(characterId)) {
      return true;
    }
    const safeCost = Math.max(0, Math.floor(cost));
    if (this.data.coins < safeCost) {
      return false;
    }
    this.data.coins -= safeCost;
    this.data.unlockedCharacters.push(characterId);
    this.flush();
    return true;
  }

  public hasSeenUltiTutorial(): boolean {
    return this.data.hasSeenUltiTutorial;
  }

  /** Marks the one-time Ulti tutorial as read and persists it immediately. */
  public markUltiTutorialSeen(): void {
    if (this.data.hasSeenUltiTutorial) {
      return;
    }
    this.data.hasSeenUltiTutorial = true;
    this.flush();
  }

  public resetSave(): void {
    this.data = this.createEmptySave();
    this.flush();
  }

  /** Resets coins, shop upgrades and records while keeping the user's settings. */
  public resetProgress(): void {
    const settings = this.data.settings;
    this.data = this.createEmptySave();
    this.data.settings = settings;
    this.flush();
  }

  private sanitizeSettings(raw?: Partial<UserSettings> | null): UserSettings {
    const source = raw ?? {};

    const volume = (value: unknown, fallback: number): number => {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fallback;
      }
      // Slider steps are 10%, so 0.37 becomes 0.4 and out-of-range values clamp.
      return Math.round(Math.min(1, Math.max(0, value)) * 10) / 10;
    };
    const flag = (value: unknown, fallback: boolean): boolean =>
      typeof value === 'boolean' ? value : fallback;

    return {
      musicVolume: volume(source.musicVolume, DEFAULT_USER_SETTINGS.musicVolume),
      sfxVolume: volume(source.sfxVolume, DEFAULT_USER_SETTINGS.sfxVolume),
      showDamageNumbers: flag(
        source.showDamageNumbers,
        DEFAULT_USER_SETTINGS.showDamageNumbers,
      ),
      screenShake: flag(source.screenShake, DEFAULT_USER_SETTINGS.screenShake),
      showFps: flag(source.showFps, DEFAULT_USER_SETTINGS.showFps),
      devToolsEnabled: flag(source.devToolsEnabled, DEFAULT_USER_SETTINGS.devToolsEnabled),
    };
  }

  /** Clears only the best-run record, keeping coins and shop upgrades. */
  public resetRecord(): void {
    this.data.record = createEmptyRecord();
    this.flush();
  }

  /** Resets only permanent shop upgrade levels back to 0 so the shop flow can be re-tested. */
  public resetShopUpgrades(): void {
    this.data.metaUpgrades = {};
    this.flush();
  }

  /**
   * Coalesces bursty writes (coins collected mid-run) into one serialization
   * per debounce window instead of writing localStorage on every pickup.
   */
  private scheduleSave(): void {
    if (!this.storage || this.saveTimer !== null) {
      return;
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, SAVE_DEBOUNCE_MS);
  }

  /** Forces pending debounced data to disk (pause, shop purchase, run end). */
  public flush(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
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
    const unlockedCharacters = this.sanitizeCharacters(raw?.unlockedCharacters);
    const selectedRaw =
      typeof raw?.selectedCharacter === 'string' && raw.selectedCharacter
        ? raw.selectedCharacter
        : DEFAULT_CHARACTER_ID;
    const selectedCharacter = unlockedCharacters.includes(selectedRaw)
      ? selectedRaw
      : DEFAULT_CHARACTER_ID;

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

    const emptyRecord = createEmptyRecord();
    const rawRecord = raw?.record;
    const record: RunRecord = rawRecord
      ? {
          score:
            typeof rawRecord.score === 'number' && Number.isFinite(rawRecord.score)
              ? Math.max(0, Math.floor(rawRecord.score))
              : emptyRecord.score,
          kills: Math.max(0, Math.floor(rawRecord.kills ?? 0)),
          level: Math.max(1, Math.floor(rawRecord.level ?? 1)),
          survivedMs: Math.max(0, rawRecord.survivedMs ?? 0),
          eraIndex: Math.max(0, Math.floor(rawRecord.eraIndex ?? 0)),
          victory: Boolean(rawRecord.victory),
          runs: Math.max(0, Math.floor(rawRecord.runs ?? 0)),
          victories: Math.max(0, Math.floor(rawRecord.victories ?? 0)),
        }
      : emptyRecord;

    return {
      version: SAVE_VERSION,
      coins,
      metaUpgrades: cleanUpgrades,
      record,
      settings: this.sanitizeSettings(raw?.settings),
      hasSeenUltiTutorial: raw?.hasSeenUltiTutorial === true,
      bestEndlessWave:
        typeof raw?.bestEndlessWave === 'number' && Number.isFinite(raw.bestEndlessWave)
          ? Math.max(0, Math.floor(raw.bestEndlessWave))
          : 0,
      selectedCharacter,
      unlockedCharacters,
    };
  }

  private createEmptySave(): SaveData {
    return {
      version: SAVE_VERSION,
      coins: 0,
      metaUpgrades: {},
      record: createEmptyRecord(),
      settings: { ...DEFAULT_USER_SETTINGS },
      hasSeenUltiTutorial: false,
      bestEndlessWave: 0,
      selectedCharacter: DEFAULT_CHARACTER_ID,
      unlockedCharacters: [DEFAULT_CHARACTER_ID],
    };
  }

  private sanitizeCharacters(raw?: string[] | null): string[] {
    const unlocked = new Set<string>([DEFAULT_CHARACTER_ID]);
    if (Array.isArray(raw)) {
      for (let i = 0; i < raw.length; i += 1) {
        if (typeof raw[i] === 'string' && raw[i]) {
          unlocked.add(raw[i]);
        }
      }
    }
    return [...unlocked];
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
