import Phaser from 'phaser';
import { publicAssets } from 'virtual:public-assets';
import {
  enemiesConfig,
  erasData,
  gameConfig,
  getCustomSpriteKey,
  metaUpgradesData,
  normalizePublicAssetPath,
  pickupsData,
  weaponsConfig,
} from '../config';
import { PLAYER_STONE_WALK, REGISTRY_KEYS, SCENE_KEYS } from '../core/constants';
import { GameState } from '../core/GameState';
import { AudioSystem } from '../systems/AudioSystem';
import { SaveSystem } from '../systems/SaveSystem';

/**
 * Queues real sprite images present in public/assets/ (without 404s for missing ones),
 * generates geometric white 32x32 fallback textures in memory, initializes shared
 * SaveSystem, GameState & AudioSystem, and launches MenuScene.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.BOOT);
  }

  public preload(): void {
    const availableAssets = new Set(publicAssets);
    const queuedKeys = new Set<string>();

    const enqueueSprite = (rawPath?: string): void => {
      const normalized = normalizePublicAssetPath(rawPath);
      if (!normalized || !availableAssets.has(normalized)) {
        return;
      }
      const key = getCustomSpriteKey(normalized);
      if (queuedKeys.has(key) || this.textures.exists(key)) {
        return;
      }
      queuedKeys.add(key);
      this.load.image(key, normalized);
    };

    // The Stone era walks on a real two-frame sheet; idles on frame 0 of it.
    const walkKey = getCustomSpriteKey(PLAYER_STONE_WALK.path);
    if (
      availableAssets.has(PLAYER_STONE_WALK.path) &&
      !queuedKeys.has(walkKey) &&
      !this.textures.exists(walkKey)
    ) {
      queuedKeys.add(walkKey);
      this.load.spritesheet(walkKey, PLAYER_STONE_WALK.path, {
        frameWidth: PLAYER_STONE_WALK.frameWidth,
        frameHeight: PLAYER_STONE_WALK.frameHeight,
      });
    }

    enqueueSprite(gameConfig.player.spritePath);
    enqueueSprite(gameConfig.xpGems.spritePath);
    enqueueSprite(gameConfig.coins.spritePath);
    enqueueSprite(gameConfig.chest.spritePath);
    // Optional hand-painted menu backdrop; the menu falls back to era floors.
    enqueueSprite('public/assets/ui/menu_bg.png');

    for (const era of erasData.eras) {
      enqueueSprite(era.floorSpritePath ?? `public/assets/floors/${era.id}.png`);
      enqueueSprite(era.playerSpritePath ?? `public/assets/entities/player_${era.id}.png`);
    }
    for (const enemy of Object.values(enemiesConfig)) {
      enqueueSprite(enemy.spritePath);
    }
    for (const weapon of Object.values(weaponsConfig)) {
      enqueueSprite(weapon.spritePath);
    }
    for (const pickup of Object.values(pickupsData.pickups)) {
      enqueueSprite(pickup.spritePath);
    }
    for (const propList of Object.values(pickupsData.propsByEra)) {
      for (const prop of propList) {
        enqueueSprite(prop.spritePath);
      }
    }
  }

  public create(): void {
    this.generateTextures();
    this.registerPlayerAnimations();

    const firstEra = erasData.eras[0];
    const audioSystem = new AudioSystem();
    const saveSystem = new SaveSystem();
    const storedSettings = saveSystem.getSettings();
    audioSystem.setVolumes(storedSettings.musicVolume, storedSettings.sfxVolume);
    const metaBonuses = saveSystem.computeRunBonuses(metaUpgradesData.upgrades);
    this.game.events.once(Phaser.Core.Events.DESTROY, () => audioSystem.destroy());

    this.registry.set(REGISTRY_KEYS.VIRTUAL_JOYSTICK, { active: false, x: 0, y: 0 });
    this.registry.set(REGISTRY_KEYS.PLAYER_POSITION, {
      x: gameConfig.player.spawnX,
      y: gameConfig.player.spawnY,
    });
    this.registry.set(REGISTRY_KEYS.ACTIVE_ENEMIES, 0);
    this.registry.set(REGISTRY_KEYS.ACTIVE_BOSS, null);
    this.registry.set(REGISTRY_KEYS.AUDIO_SYSTEM, audioSystem);
    this.registry.set(REGISTRY_KEYS.SAVE_SYSTEM, saveSystem);
    this.registry.set(
      REGISTRY_KEYS.GAME_STATE,
      new GameState(
        gameConfig.player.maxHp,
        'stone',
        firstEra?.id ?? 'stone',
        firstEra?.name ?? 'Era de Piedra',
        gameConfig.balance,
        metaBonuses,
      ),
    );

    this.waitForFontsAndStartMenu();
  }

  /** Registers the Stone-era walk cycle once per page (anims are global). */
  private registerPlayerAnimations(): void {
    const key = getCustomSpriteKey(PLAYER_STONE_WALK.path);
    if (!this.textures.exists(key) || this.anims.exists(PLAYER_STONE_WALK.animationKey)) {
      return;
    }
    // `frameTotal` includes the implicit __BASE frame of the sheet.
    const frameCount = this.textures.get(key).frameTotal - 1;
    if (frameCount < 2) {
      return;
    }
    this.anims.create({
      key: PLAYER_STONE_WALK.animationKey,
      frames: this.anims.generateFrameNumbers(key, { start: 0, end: frameCount - 1 }),
      frameRate: PLAYER_STONE_WALK.frameRate,
      repeat: -1,
    });
  }

  private waitForFontsAndStartMenu(): void {
    const goMenu = (): void => {
      if (!this.scene.isActive(SCENE_KEYS.BOOT)) {
        return;
      }
      this.scene.start(SCENE_KEYS.MENU);
    };

    if (typeof document === 'undefined' || !('fonts' in document)) {
      goMenu();
      return;
    }

    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      goMenu();
    };

    const timeoutId = window.setTimeout(finish, 850);
    void Promise.allSettled([
      document.fonts.load('500 28px "Cinzel"'),
      document.fonts.load('600 28px "Cinzel"'),
      // The UI uses weight 700 for labels and keycaps; load it for real so the
      // browser never synthesizes (smears) a bold face.
      document.fonts.load('700 28px "Cinzel"'),
      document.fonts.load('400 16px "Plus Jakarta Sans"'),
      document.fonts.load('600 16px "Plus Jakarta Sans"'),
      document.fonts.load('700 16px "Plus Jakarta Sans"'),
      document.fonts.ready,
    ]).then(() => {
      window.clearTimeout(timeoutId);
      finish();
    });
  }

  private generateTextures(): void {
    const {
      size,
      squareKey,
      circleKey,
      triangleKey,
      diamondKey,
      hexagonKey,
      boltKey,
      chestKey,
      coinKey,
    } = gameConfig.textures;
    const half = size / 2;

    if (!this.textures.exists(squareKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillRect(0, 0, size, size);
      g.generateTexture(squareKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists(circleKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillCircle(half, half, half);
      g.generateTexture(circleKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists(triangleKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillTriangle(size - 2, half, 2, 3, 2, size - 3);
      g.generateTexture(triangleKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists(diamondKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillPoints(
        [
          { x: size - 2, y: half },
          { x: half, y: 3 },
          { x: 2, y: half },
          { x: half, y: size - 3 },
        ],
        true,
      );
      g.generateTexture(diamondKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists(hexagonKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      const radius = half - 2;
      const points: Phaser.Types.Math.Vector2Like[] = [];
      for (let i = 0; i < 6; i += 1) {
        const angle = (Math.PI / 3) * i;
        points.push({
          x: half + Math.cos(angle) * radius,
          y: half + Math.sin(angle) * radius,
        });
      }
      g.fillPoints(points, true);
      g.generateTexture(hexagonKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists(boltKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillRoundedRect(2, half - 5, size - 4, 10, 5);
      g.generateTexture(boltKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists(chestKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillRoundedRect(3, 6, size - 6, size - 10, 4);
      g.fillStyle(0x92400e, 1);
      g.fillRect(3, 14, size - 6, 3);
      g.fillStyle(0xffffff, 1);
      g.fillRect(half - 2, 12, 4, 7);
      g.generateTexture(chestKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists(coinKey)) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillCircle(half, half, half - 2);
      g.fillStyle(0xd1d5db, 1);
      g.fillCircle(half, half, half - 6);
      g.fillStyle(0xffffff, 1);
      g.fillRect(half - 2, half - 7, 4, 14);
      g.generateTexture(coinKey, size, size);
      g.destroy();
    }

    if (!this.textures.exists('pickup-heal')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 0.96);
      g.fillRoundedRect(3, 3, size - 6, size - 6, 7);
      g.fillStyle(0x0f172a, 0.85);
      g.fillRect(half - 3, 7, 6, size - 14);
      g.fillRect(7, half - 3, size - 14, 6);
      g.generateTexture('pickup-heal', size, size);
      g.destroy();
    }

    if (!this.textures.exists('pickup-magnet')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.lineStyle(5, 0xffffff, 1);
      g.beginPath();
      g.arc(half, half + 2, 9, Math.PI, 0, false);
      g.strokePath();
      g.fillStyle(0xffffff, 1);
      g.fillRect(half - 11.5, half + 1, 5, 7);
      g.fillRect(half + 6.5, half + 1, 5, 7);
      g.fillStyle(0x0f172a, 0.65);
      g.fillRect(half - 11.5, half + 5, 5, 3);
      g.fillRect(half + 6.5, half + 5, 5, 3);
      g.generateTexture('pickup-magnet', size, size);
      g.destroy();
    }

    if (!this.textures.exists('pickup-frenzy')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillPoints(
        [
          { x: half + 4, y: 2 },
          { x: 6, y: half + 2 },
          { x: half, y: half + 2 },
          { x: half - 4, y: size - 2 },
          { x: size - 6, y: half - 2 },
          { x: half, y: half - 2 },
        ],
        true,
      );
      g.generateTexture('pickup-frenzy', size, size);
      g.destroy();
    }

    this.generateProjectileTextures();
    this.generateSpectacleWeaponTextures();
    this.generateMenuVignetteTexture();
  }

  /**
   * Radial darkness for the main menu: one stretched sprite instead of dozens
   * of stacked circles, so the panorama keeps a readable vignette for free.
   */
  private generateMenuVignetteTexture(): void {
    const key = 'menu-vignette';
    if (this.textures.exists(key)) {
      return;
    }
    const canvasTexture = this.textures.createCanvas(key, 512, 512);
    const ctx = canvasTexture?.getContext();
    if (!canvasTexture || !ctx) {
      return;
    }
    const gradient = ctx.createRadialGradient(256, 256, 70, 256, 300, 300);
    gradient.addColorStop(0, 'rgba(7, 6, 12, 0)');
    gradient.addColorStop(0.55, 'rgba(7, 6, 12, 0.42)');
    gradient.addColorStop(1, 'rgba(7, 6, 12, 0.94)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 512);
    canvasTexture.refresh();
  }

  /**
   * High-impact weapon sprites, drawn natively at boot so the spectacle
   * weapons need no external art and stay crisp at any zoom. All of them
   * point towards +X, matching the pooled `Projectile` rotation.
   */
  private generateSpectacleWeaponTextures(): void {
    if (!this.textures.exists('weapon-flint-spear')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      const width = 48;
      const height = 16;
      const mid = height / 2;
      // Wooden shaft
      g.fillStyle(0x8b5a2b, 1);
      g.fillRect(3, mid - 2, 30, 4);
      g.fillStyle(0xb4783f, 1);
      g.fillRect(3, mid - 2, 30, 1.5);
      // Bronze binding
      g.fillStyle(0xd9a45b, 1);
      g.fillRect(27, mid - 3, 5, 6);
      g.fillStyle(0x8a5a1f, 1);
      g.fillRect(29, mid - 3, 1.5, 6);
      // Knapped flint head
      const head: Phaser.Types.Math.Vector2Like[] = [
        { x: 32, y: mid - 3 },
        { x: 40, y: mid - 5 },
        { x: 47, y: mid },
        { x: 40, y: mid + 5 },
        { x: 32, y: mid + 3 },
      ];
      g.fillStyle(0xb9b3a6, 1);
      g.fillPoints(head, true);
      g.lineStyle(1.4, 0xe9e3d4, 0.95);
      g.strokePoints(head, true);
      g.fillStyle(0xf4efe2, 0.95);
      g.fillTriangle(36, mid - 3, 45, mid - 1, 37, mid + 1);
      g.fillStyle(0x6f6a5f, 0.8);
      g.fillTriangle(34, mid + 3, 41, mid + 1, 36, mid + 1);
      // Flint notch at the base
      g.lineStyle(1, 0x7c6a52, 0.9);
      g.lineBetween(6, mid - 2, 3, mid - 5);
      g.generateTexture('weapon-flint-spear', width, height);
      g.destroy();
    }

    if (!this.textures.exists('weapon-flame-arrow')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      const width = 46;
      const height = 14;
      const mid = height / 2;
      g.fillStyle(0x7c4a21, 1);
      g.fillRect(4, mid - 1.5, 30, 3);
      // Dark fletching
      g.fillStyle(0x7f1d1d, 1);
      g.fillTriangle(3, mid, 12, mid - 5, 12, mid);
      g.fillTriangle(3, mid, 9, mid + 5, 13, mid);
      // Ember glow behind the tip
      g.fillStyle(0xff9f43, 0.35);
      g.fillCircle(34, mid, 7);
      // Blazing head
      const flame: Phaser.Types.Math.Vector2Like[] = [
        { x: 30, y: mid - 3 },
        { x: 37, y: mid - 4 },
        { x: 45, y: mid },
        { x: 37, y: mid + 4 },
        { x: 30, y: mid + 3 },
      ];
      g.fillStyle(0xff8c1a, 1);
      g.fillPoints(flame, true);
      g.lineStyle(1.2, 0xffd166, 0.95);
      g.strokePoints(flame, true);
      g.fillStyle(0xfff3c4, 1);
      g.fillTriangle(36, mid - 1.5, 42, mid, 36, mid + 1.5);
      g.generateTexture('weapon-flame-arrow', width, height);
      g.destroy();
    }

    if (!this.textures.exists('weapon-micro-missile')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      const width = 40;
      const height = 14;
      const mid = height / 2;
      // Exhaust glow
      g.fillStyle(0x22d3ee, 0.3);
      g.fillEllipse(5, mid, 12, 8);
      // Hull
      g.fillStyle(0xdbeafe, 1);
      g.fillRoundedRect(8, mid - 3, 20, 6, 2.5);
      g.fillStyle(0x93c5fd, 1);
      g.fillRect(8, mid + 0.5, 20, 2.5);
      // Magenta warhead
      const warhead: Phaser.Types.Math.Vector2Like[] = [
        { x: 27, y: mid - 3.5 },
        { x: 33, y: mid - 2 },
        { x: 38, y: mid },
        { x: 33, y: mid + 2 },
        { x: 27, y: mid + 3.5 },
      ];
      g.fillStyle(0xe879f9, 1);
      g.fillPoints(warhead, true);
      g.lineStyle(1, 0xf5d0fe, 0.9);
      g.strokePoints(warhead, true);
      // Fins
      g.fillStyle(0x22d3ee, 1);
      g.fillTriangle(10, mid - 3, 8, mid - 7, 15, mid - 3);
      g.fillTriangle(10, mid + 3, 8, mid + 7, 15, mid + 3);
      g.fillStyle(0xffffff, 0.95);
      g.fillCircle(24, mid, 1.4);
      g.generateTexture('weapon-micro-missile', width, height);
      g.destroy();
    }
  }

  /**
   * Era-specific enemy projectiles, oriented towards +X so the pooled
   * `Projectile` only has to rotate them along their travel direction.
   */
  private generateProjectileTextures(): void {
    if (!this.textures.exists('enemy-stone-shard')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      const center = 16;
      const radii = [15, 10, 14, 9, 15, 11, 14, 10];
      const shard: Phaser.Types.Math.Vector2Like[] = [];
      for (let i = 0; i < radii.length; i += 1) {
        const angle = (Math.PI * 2 * i) / radii.length - Math.PI / 8;
        shard.push({
          x: center + Math.cos(angle) * radii[i],
          y: center + Math.sin(angle) * radii[i],
        });
      }
      g.fillStyle(0xcbb79a, 1);
      g.fillPoints(shard, true);
      g.lineStyle(2, 0x6f5f49, 1);
      g.strokePoints(shard, true);
      g.fillStyle(0xf3ebdd, 0.85);
      g.fillTriangle(12, 11, 23, 15, 14, 20);
      g.fillStyle(0x8a765c, 0.9);
      g.fillTriangle(16, 27, 22, 21, 18, 18);
      g.generateTexture('enemy-stone-shard', 32, 32);
      g.destroy();
    }

    if (!this.textures.exists('enemy-crossbow-bolt')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      // Shaft
      g.fillStyle(0xd9d4c7, 1);
      g.fillRect(8, 6, 26, 4);
      g.fillStyle(0x9a8f7d, 1);
      g.fillRect(8, 8, 26, 2);
      // Steel head
      g.fillStyle(0xf8fafc, 1);
      g.fillTriangle(48, 8, 32, 1, 32, 15);
      g.fillStyle(0xb6c2d1, 1);
      g.fillTriangle(48, 8, 32, 8, 34, 15);
      // Bronze fletching
      g.fillStyle(0xfbbf24, 1);
      g.fillTriangle(2, 8, 12, 1, 12, 8);
      g.fillTriangle(2, 8, 12, 15, 12, 8);
      g.lineStyle(1, 0x5b4a26, 0.9);
      g.lineBetween(2, 8, 12, 8);
      g.generateTexture('enemy-crossbow-bolt', 48, 16);
      g.destroy();
    }

    if (!this.textures.exists('enemy-plasma-dart')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      // Additive halo
      g.fillStyle(0xa855f7, 0.32);
      g.fillEllipse(26, 7, 48, 12);
      // Elongated plasma body
      const body: Phaser.Types.Math.Vector2Like[] = [
        { x: 2, y: 7 },
        { x: 16, y: 2 },
        { x: 44, y: 4 },
        { x: 50, y: 7 },
        { x: 44, y: 10 },
        { x: 16, y: 12 },
      ];
      g.fillStyle(0xd946ef, 1);
      g.fillPoints(body, true);
      g.lineStyle(1.2, 0xf5d0fe, 0.95);
      g.strokePoints(body, true);
      // Hot core
      g.fillStyle(0xffffff, 0.95);
      g.fillEllipse(28, 7, 26, 3.4);
      g.fillStyle(0x67e8f9, 0.9);
      g.fillCircle(12, 7, 2.6);
      g.generateTexture('enemy-plasma-dart', 52, 14);
      g.destroy();
    }
  }
}
