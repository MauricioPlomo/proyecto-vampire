import rawArcanas from './arcanas.json';
import rawCharacters from './characters.json';
import rawEnemies from './enemies.json';
import rawEras from './eras.json';
import rawFusions from './fusions.json';
import rawConfig from './game.json';
import rawMetaUpgrades from './metaUpgrades.json';
import rawPickups from './pickups.json';
import rawUpgrades from './upgrades.json';
import rawWeapons from './weapons.json';
import type {
  ArcanaConfig,
  CharacterConfig,
  EnemyConfig,
  ErasDataConfig,
  FusionConfig,
  GameConfig,
  MetaUpgradesDataConfig,
  PickupsDataConfig,
  UpgradesDataConfig,
  WeaponConfig,
} from '../core/types';

export const gameConfig: GameConfig = rawConfig;

export const enemiesConfig: Record<string, EnemyConfig> =
  rawEnemies as Record<string, EnemyConfig>;

export const weaponsConfig: Record<string, WeaponConfig> =
  rawWeapons as unknown as Record<string, WeaponConfig>;

export const upgradesData: UpgradesDataConfig = rawUpgrades as UpgradesDataConfig;

export const erasData: ErasDataConfig = rawEras as ErasDataConfig;

export const metaUpgradesData: MetaUpgradesDataConfig =
  rawMetaUpgrades as MetaUpgradesDataConfig;

export const pickupsData: PickupsDataConfig = rawPickups as PickupsDataConfig;

export const fusionsData: FusionConfig[] = rawFusions as FusionConfig[];

export const arcanasData: ArcanaConfig[] = rawArcanas as ArcanaConfig[];

export const charactersData: CharacterConfig[] = rawCharacters as CharacterConfig[];

/**
 * Converts a CSS hex color string (e.g. "#4fd1c5") into a numeric 0xRRGGBB value.
 */
export function parseHexColor(hex: string): number {
  const normalized = hex.startsWith('#') ? hex.slice(1) : hex;
  const parsed = Number.parseInt(normalized, 16);
  return Number.isNaN(parsed) ? 0xffffff : parsed;
}

/**
 * Normalizes an optional spritePath (e.g. "enemies/slime.png", "/assets/...", "public/assets/...")
 * into a relative public asset path starting with "assets/".
 */
export function normalizePublicAssetPath(spritePath?: string): string | null {
  if (!spritePath) {
    return null;
  }
  let clean = spritePath.trim().replace(/\\/g, '/').replace(/^\.?\/+/, '');
  if (clean.startsWith('public/')) {
    clean = clean.slice('public/'.length);
  }
  if (!clean) {
    return null;
  }
  if (!clean.startsWith('assets/')) {
    clean = `assets/${clean}`;
  }
  return clean;
}

/** Returns the deterministic Phaser texture cache key for a custom loaded sprite path. */
export function getCustomSpriteKey(normalizedPath: string): string {
  return `sprite:${normalizedPath}`;
}

/**
 * Resolves whether a real loaded custom sprite exists in cache; otherwise returns
 * the procedural geometric fallback textureKey so entities stay 404-free.
 */
export function resolveSpriteVisual(
  textures: { exists(key: string): boolean },
  fallbackTextureKey: string,
  spritePath?: string,
): { textureKey: string; isCustomSprite: boolean } {
  const normalized = normalizePublicAssetPath(spritePath);
  if (normalized) {
    const customKey = getCustomSpriteKey(normalized);
    if (textures.exists(customKey)) {
      return { textureKey: customKey, isCustomSprite: true };
    }
  }
  return { textureKey: fallbackTextureKey, isCustomSprite: false };
}
