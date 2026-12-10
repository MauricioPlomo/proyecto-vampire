import Phaser from 'phaser';
import {
  charactersData,
  erasData,
  gameConfig,
  metaUpgradesData,
  parseHexColor,
  resolveSpriteVisual,
  weaponsConfig,
} from '../config';
import { REGISTRY_KEYS, SCENE_KEYS } from '../core/constants';
import type { CharacterConfig, MetaUpgradeConfig } from '../core/types';
import type { AudioSystem } from '../systems/AudioSystem';
import { SaveSystem } from '../systems/SaveSystem';
import {
  animateStaggeredEntrance,
  createCraftedButton,
  createSpeakerToggle,
  drawBronzeDivider,
  drawCraftedSurface,
  getRenderDpr,
  syncUiCameraForDpr,
  UI_EASE,
  UI_FONTS,
  UI_THEME,
} from '../ui/theme';
import { SettingsModal } from '../ui/SettingsModal';
import {
  createClassEmblem,
  createMetaUpgradeMedallion,
  createUpgradeMedallion,
  type UpgradeStatIcon,
} from '../ui/UpgradeIcons';

import {
  computeForgeGrid,
  computeHeroGrid,
  computeMenuLayout,
  type MenuLayoutMetrics,
  type MenuTab,
} from '../ui/menuLayout';

interface AmbientEmber {
  obj: Phaser.GameObjects.Arc;
  speedY: number;
  driftRange: number;
  driftPeriodMs: number;
  phase: number;
  baseAlpha: number;
}

const MODIFIER_LABELS: Record<string, string> = {
  damage: 'Daño',
  maxHp: 'Vida',
  fireRate: 'Cadencia',
  pierce: 'Perforación',
  projectileRange: 'Alcance',
  ultimateCharge: 'Carga Ulti',
  moveSpeed: 'Velocidad',
};

/** Vector emblem drawn beside each modifier line of a hero card. */
const MODIFIER_ICONS: Record<string, UpgradeStatIcon> = {
  damage: 'damage',
  maxHp: 'maxHp',
  fireRate: 'fireRate',
  pierce: 'pierce',
  projectileRange: 'range',
  ultimateCharge: 'ultimate',
  moveSpeed: 'moveSpeed',
};

const AMBIENT_EMBER_COUNT = 26;

/**
 * Start menu with chronological ember ambience, an ornamental obsidian frame
 * and two clear tabs: the hero roster + expedition CTA, and the permanent forge.
 */
export class MenuScene extends Phaser.Scene {
  private container?: Phaser.GameObjects.Container;
  private chromeGraphics?: Phaser.GameObjects.Graphics;
  private gridGraphics?: Phaser.GameObjects.Graphics;
  private ambience: AmbientEmber[] = [];
  private ambienceWidth = 0;
  private ambienceHeight = 0;
  private ambienceTimeMs = 0;
  private ambienceAccent = 0;
  private backgroundLayer?: Phaser.GameObjects.Container;
  private eraStrips: Phaser.GameObjects.TileSprite[] = [];
  private backgroundWidth = 0;
  private backgroundHeight = 0;
  private portalGlow?: Phaser.GameObjects.Graphics;
  private backgroundPulse = 0;
  private activeTab: MenuTab = 'heroes';

  private saveSystem?: SaveSystem;
  private audioSystem?: AudioSystem;
  private settingsModal?: SettingsModal;
  private openedAtMs = 0;
  private animateOnNextRebuild = true;

  private playKeyEnter?: Phaser.Input.Keyboard.Key;
  private playKeySpace?: Phaser.Input.Keyboard.Key;
  private settingsKeyEsc?: Phaser.Input.Keyboard.Key;

  constructor() {
    super(SCENE_KEYS.MENU);
  }

  public init(): void {
    this.openedAtMs = performance.now();
    this.animateOnNextRebuild = true;
    this.settingsModal = undefined;
    this.activeTab = 'heroes';

    const existingSave = this.registry.get(REGISTRY_KEYS.SAVE_SYSTEM) as SaveSystem | undefined;
    if (existingSave) {
      this.saveSystem = existingSave;
    } else {
      this.saveSystem = new SaveSystem();
      this.registry.set(REGISTRY_KEYS.SAVE_SYSTEM, this.saveSystem);
    }

    this.audioSystem = this.registry.get(REGISTRY_KEYS.AUDIO_SYSTEM) as AudioSystem | undefined;
  }

  public create(): void {
    this.cameras.main.resetFX();
    this.cameras.main.setBackgroundColor(UI_THEME.surfaceBg);
    this.cameras.main.fadeIn(240, 18, 16, 14);

    this.gridGraphics = this.add.graphics().setDepth(0);
    this.chromeGraphics = this.add.graphics().setDepth(2);
    this.container = this.add.container(0, 0).setDepth(5);

    this.rebuildLayout();
    const storedSettings = this.saveSystem?.getSettings();
    if (storedSettings) {
      this.audioSystem?.setVolumes(storedSettings.musicVolume, storedSettings.sfxVolume);
    }
    // Ambient loop: the scheduler waits for the first user gesture before audio starts.
    this.audioSystem?.startMusic('stone');
    const resumeAudio = (): void => this.audioSystem?.unlock();
    this.input.once(Phaser.Input.Events.POINTER_DOWN, resumeAudio);
    this.input.keyboard?.once(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, resumeAudio);

    const keyboard = this.input.keyboard;
    if (keyboard) {
      const { KeyCodes } = Phaser.Input.Keyboard;
      this.playKeyEnter = keyboard.addKey(KeyCodes.ENTER, true);
      this.playKeySpace = keyboard.addKey(KeyCodes.SPACE, true);
      this.playKeyEnter.on(Phaser.Input.Keyboard.Events.DOWN, this.tryStartRun, this);
      this.playKeySpace.on(Phaser.Input.Keyboard.Events.DOWN, this.tryStartRun, this);

      this.settingsKeyEsc = keyboard.addKey(KeyCodes.ESC, true);
      this.settingsKeyEsc.on(Phaser.Input.Keyboard.Events.DOWN, () => {
        this.settingsModal?.close();
      });
    }

    this.scale.on(Phaser.Scale.Events.RESIZE, this.rebuildLayout, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.onShutdown, this);
  }

  /** Slow panorama scroll, pulsing portals and ember drift (all allocation-free). */
  public update(_time: number, delta: number): void {
    const dt = Math.min(delta, 50) / 1000;
    this.scrollTraversalBackground(dt);
    if (this.ambience.length === 0) {
      return;
    }
    this.ambienceTimeMs += Math.min(delta, 50);
    for (let i = 0; i < this.ambience.length; i += 1) {
      const ember = this.ambience[i];
      const drift = Math.sin(this.ambienceTimeMs / ember.driftPeriodMs + ember.phase);
      ember.obj.y -= ember.speedY * dt;
      ember.obj.x += drift * ember.driftRange * dt;
      if (ember.obj.y < -10) {
        ember.obj.y = this.ambienceHeight + 10;
        ember.obj.x = Math.random() * this.ambienceWidth;
      }
      ember.obj.setAlpha(
        ember.baseAlpha * (0.65 + 0.35 * Math.sin(this.ambienceTimeMs / 860 + ember.phase)),
      );
    }
  }

  private rebuildLayout(): void {
    if (!this.container || !this.saveSystem) {
      return;
    }

    this.container.removeAll(true);
    const { width, height, dpr } = syncUiCameraForDpr(this);
    const layout = computeMenuLayout(width, height);
    const cx = width / 2;

    this.buildTraversalBackground(width, height);
    this.drawBackgroundGrid(width, height);
    this.drawOrnamentalFrame(layout);
    this.ensureAmbience(width, height);

    const coins = this.saveSystem.getCoins();
    const isMuted = this.audioSystem?.isMuted() ?? false;

    // Top-right mute + coin wallet, top-left best-run badge and emblem.
    const muteSize = layout.isVeryShort ? 28 : 32;
    const muteCenterX = width - layout.margin - muteSize / 2;
    const walletCenterY = layout.margin + muteSize / 2;
    const muteBtn = createSpeakerToggle(this, muteCenterX, walletCenterY, muteSize, isMuted, () => {
      this.audioSystem?.unlock();
      this.audioSystem?.toggleMute();
      this.rebuildLayout();
    });

    const walletLabel = `${coins} monedas`;
    const walletWidth = Math.max(126, walletLabel.length * 8 + 40);
    const walletRight = width - layout.margin - muteSize - 8;
    const walletCenterX = walletRight - walletWidth / 2;

    const walletSurface = this.add.graphics();
    drawCraftedSurface(walletSurface, walletCenterX, walletCenterY, walletWidth, muteSize, {
      fillColor: UI_THEME.cardBg,
      strokeColor: UI_THEME.bronze,
      strokeAlpha: 0.45,
      strokeWidth: 1,
      radius: 8,
      topHighlightAlpha: 0.08,
    });

    const walletIcon = this.add
      .image(walletRight - walletWidth + 16, walletCenterY, gameConfig.textures.coinKey)
      .setDisplaySize(14, 14)
      .setTint(UI_THEME.gold);

    const walletText = this.add
      .text(walletRight - 12, walletCenterY, walletLabel, {
        fontFamily: UI_FONTS.BODY,
        fontSize: layout.isVeryShort ? '12px' : '13px',
        fontStyle: '500',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(1, 0.5);

    this.container.add([muteBtn, walletSurface, walletIcon, walletText]);

    const record = this.saveSystem.getRecord();
    if (record.runs > 0 && width >= 620) {
      const recordSurface = this.add.graphics();
      const recordWidth = Math.min(250, Math.max(186, width * 0.23));
      drawCraftedSurface(
        recordSurface,
        layout.margin + recordWidth / 2,
        walletCenterY,
        recordWidth,
        muteSize,
        {
          fillColor: UI_THEME.cardBg,
          strokeColor: UI_THEME.bronze,
          strokeAlpha: 0.35,
          strokeWidth: 1,
          radius: 8,
          topHighlightAlpha: 0.06,
        },
      );
      const recordText = this.add
        .text(
          layout.margin + recordWidth / 2,
          walletCenterY,
          `Récord ${record.score} · ${record.kills} bajas`,
          {
            fontFamily: UI_FONTS.BODY,
            fontSize: layout.isVeryShort ? '11px' : '12px',
            fontStyle: '600',
            color: UI_THEME.goldBrightHex,
            resolution: dpr,
          },
        )
        .setOrigin(0.5);
      this.container.add([recordSurface, recordText]);
    }

    if (this.saveSystem.hasChronoMasterEmblem() && width >= 620) {
      const emblemW = Math.min(214, Math.max(176, width * 0.2));
      const emblemH = 22;
      const emblemX = walletCenterX;
      const emblemY = walletCenterY + muteSize / 2 + 14;
      const emblemBg = this.add.graphics();
      drawCraftedSurface(emblemBg, emblemX, emblemY, emblemW, emblemH, {
        fillColor: UI_THEME.cardBg,
        strokeColor: UI_THEME.gold,
        strokeAlpha: 0.55,
        strokeWidth: 1,
        radius: 6,
        topHighlightAlpha: 0.08,
      });
      const emblemText = this.add
        .text(emblemX, emblemY, 'EMBLEMA CRONO-MAESTRO', {
          fontFamily: UI_FONTS.BODY,
          fontSize: '11px',
          fontStyle: '700',
          color: UI_THEME.goldBrightHex,
          resolution: dpr,
        })
        .setOrigin(0.5);
      this.container.add([emblemBg, emblemText]);
    }

    // Header
    const titleText = this.add
      .text(cx, layout.titleY, 'Proyecto Vampire', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: `${layout.titleFontSize}px`,
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const divider = drawBronzeDivider(
      this,
      cx,
      layout.dividerY,
      width < 580 ? 90 : 132,
      0.72,
    );

    const subtitle = this.add
      .text(cx, layout.subtitleY, 'Supervivencia a través de las eras', {
        fontFamily: UI_FONTS.BODY,
        fontSize: width < 580 ? '11px' : '13px',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    this.container.add([titleText, divider, subtitle]);

    // Tab rail: two wide tabs plus the settings entry, all on one row.
    const settingsX = layout.tabStartX + layout.tabW * 2 + layout.tabGap + 10 + layout.settingsW / 2;
    const heroesTab = this.createTabButton(
      layout.tabStartX + layout.tabW / 2,
      layout.tabY,
      layout.tabW,
      layout.tabH,
      width < 620 ? 'HÉROES' : '[ HÉROES Y PARTIDA ]',
      this.activeTab === 'heroes',
      () => this.setTab('heroes'),
      dpr,
    );
    const forgeTab = this.createTabButton(
      layout.tabStartX + layout.tabW + layout.tabGap + layout.tabW / 2,
      layout.tabY,
      layout.tabW,
      layout.tabH,
      width < 620 ? 'FORJA' : '[ FORJA PERMANENTE ]',
      this.activeTab === 'forge',
      () => this.setTab('forge'),
      dpr,
    );
    const settingsButton = createCraftedButton(this, {
      x: settingsX,
      y: layout.tabY,
      width: layout.settingsW,
      height: layout.tabH,
      label: 'Ajustes',
      variant: 'secondary',
      fontSize: width < 620 ? 11 : 12,
      radius: 8,
      onClick: () => this.openSettingsModal(),
    });

    this.container.add([heroesTab, forgeTab, settingsButton]);

    if (this.activeTab === 'heroes') {
      const grid = computeHeroGrid(layout.cardsAreaW, layout.cardsAreaH, charactersData.length);
      const gridHeight =
        grid.rows * grid.cardH + (grid.rows - 1) * grid.gapY;
      const gridTop =
        layout.cardsAreaTop + Math.max(0, (layout.cardsAreaH - gridHeight) / 2);
      const heroCards: Phaser.GameObjects.Container[] = [];
      for (let i = 0; i < charactersData.length; i += 1) {
        const col = i % grid.cols;
        const row = Math.floor(i / grid.cols);
        const itemsInRow = Math.min(grid.cols, charactersData.length - row * grid.cols);
        const rowW = itemsInRow * grid.cardW + (itemsInRow - 1) * grid.gapX;
        const rowStartX = cx - rowW / 2 + grid.cardW / 2;
        const card = this.createHeroCard(
          rowStartX + col * (grid.cardW + grid.gapX),
          gridTop + grid.cardH / 2 + row * (grid.cardH + grid.gapY),
          grid.cardW,
          grid.cardH,
          charactersData[i],
        );
        heroCards.push(card);
        this.container.add(card);
      }

      const selectedHero =
        charactersData.find((entry) => entry.id === this.saveSystem?.getSelectedCharacter())
          ?.name ?? charactersData[0].name;
      const ctaSubtitle = this.add
        .text(cx, layout.ctaY - layout.ctaH / 2 - 9, `Héroe: ${selectedHero}`, {
          fontFamily: UI_FONTS.BODY,
          fontSize: '11px',
          fontStyle: '600',
          color: UI_THEME.textMuted,
          resolution: dpr,
        })
        .setOrigin(0.5, 1);
      const cta = createCraftedButton(this, {
        x: cx,
        y: layout.ctaY,
        width: layout.ctaW,
        height: layout.ctaH,
        label: 'INICIAR EXPEDICIÓN',
        variant: 'primary',
        fontSize: layout.isVeryShort ? 14 : 16,
        radius: 9,
        onClick: () => this.tryStartRun(),
      });
      this.container.add([ctaSubtitle, cta]);

      if (this.animateOnNextRebuild) {
        this.animateOnNextRebuild = false;
        animateStaggeredEntrance(this, heroCards, 0, 45, 0, 190, 0.97);
        animateStaggeredEntrance(this, [cta], 60, 0, 0, 190, 0.97);
      }
    } else {
      const upgrades = metaUpgradesData.upgrades;
      const grid = computeForgeGrid(layout.cardsAreaW, layout.cardsAreaH, upgrades.length);
      const forgeCards: Phaser.GameObjects.Container[] = [];
      for (let row = 0; row < grid.rows; row += 1) {
        const startIdx = row * grid.cols;
        const itemsInRow = Math.min(grid.cols, upgrades.length - startIdx);
        const rowW = itemsInRow * grid.cardW + (itemsInRow - 1) * grid.gapX;
        const rowStartX = cx - rowW / 2 + grid.cardW / 2;
        const rowY =
          layout.cardsAreaTop + grid.cardH / 2 + row * (grid.cardH + grid.gapY);
        for (let c = 0; c < itemsInRow; c += 1) {
          const upgrade = upgrades[startIdx + c];
          const cardX = rowStartX + c * (grid.cardW + grid.gapX);
          const card =
            grid.cols === 1
              ? this.createCompactShopCard(cardX, rowY, grid.cardW, grid.cardH, upgrade)
              : this.createDesktopShopCard(cardX, rowY, grid.cardW, grid.cardH, upgrade);
          forgeCards.push(card);
          this.container.add(card);
        }
      }

      const cardsBottom = layout.cardsAreaTop + grid.rows * (grid.cardH + grid.gapY);
      const hintY = cardsBottom + 8;
      const ctaTop = layout.ctaY - layout.ctaH / 2;
      if (hintY + 14 < ctaTop) {
        const forgeHint = this.add
          .text(
            cx,
            hintY,
            'La forja y las monedas se conservan entre expediciones',
            {
              fontFamily: UI_FONTS.BODY,
              fontSize: '11px',
              color: UI_THEME.textMuted,
              resolution: dpr,
            },
          )
          .setOrigin(0.5, 0);
        this.container.add(forgeHint);
      }

      const cta = createCraftedButton(this, {
        x: cx,
        y: layout.ctaY,
        width: layout.ctaW,
        height: layout.ctaH,
        label: 'INICIAR EXPEDICIÓN',
        variant: 'primary',
        fontSize: layout.isVeryShort ? 14 : 16,
        radius: 9,
        onClick: () => this.tryStartRun(),
      });
              this.container.add(cta);

      if (this.animateOnNextRebuild) {
        this.animateOnNextRebuild = false;
        animateStaggeredEntrance(this, forgeCards, 0, 30, 0, 180, 0.97);
        animateStaggeredEntrance(this, [cta], 50, 0, 0, 180, 0.97);
      }
    }
  }

  private setTab(tab: MenuTab): void {
    if (this.activeTab === tab) {
      return;
    }
    this.activeTab = tab;
    this.animateOnNextRebuild = true;
    this.audioSystem?.playCardSelect();
    this.rebuildLayout();
  }

  private createTabButton(
    x: number,
    y: number,
    width: number,
    height: number,
    label: string,
    active: boolean,
    onClick: () => void,
    dpr: number,
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y);
    const surface = this.add.graphics();

    const paint = (hovered: boolean): void => {
      drawCraftedSurface(surface, 0, 0, width, height, {
        fillColor: active ? UI_THEME.gold : hovered ? UI_THEME.activeBg : UI_THEME.raisedBg,
        strokeColor: active ? UI_THEME.goldHover : UI_THEME.bronze,
        strokeAlpha: active ? 0.95 : hovered ? 0.6 : 0.32,
        strokeWidth: 1,
        radius: 8,
        topHighlightAlpha: active ? 0.3 : 0.07,
      });
    };
    paint(false);

    const text = this.add
      .text(0, 0, label, {
        fontFamily: UI_FONTS.BODY,
        fontSize: width < 140 ? '10px' : '11px',
        fontStyle: '700',
        color: active ? UI_THEME.textDark : UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const hit = this.add.zone(0, 0, width, height).setInteractive({ useHandCursor: true });
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => paint(true));
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => paint(false));
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      this.audioSystem?.unlock();
      onClick();
    });

    container.add([surface, text, hit]);
    return container;
  }

  /**
   * Hero card. Tall layout: class emblem and portrait centred on top — the copy
   * always starts below the art — 22-24 px name, wide 15-16 px description, a
   * highlighted starting-weapon plate and one icon stat line per modifier.
   * Phones fall back to a compact horizontal card with the class medallion.
   */
  private createHeroCard(
    x: number,
    y: number,
    width: number,
    height: number,
    character: CharacterConfig,
  ): Phaser.GameObjects.Container {
    const save = this.saveSystem!;
    const unlocked = save.isCharacterUnlocked(character.id);
    const selected = save.getSelectedCharacter() === character.id;
    const accent = parseHexColor(character.tintColor);
    const aura = parseHexColor(character.auraColor);
    const emblem = character.classEmblem ?? 'chrono';
    const dpr = getRenderDpr();
    const compact = height < 210 || width < 250;

    const container = this.add.container(x, y);
    const surface = this.add.graphics();
    const paint = (hovered: boolean): void => {
      drawCraftedSurface(surface, 0, 0, width, height, {
        fillColor: selected ? UI_THEME.raisedBg : UI_THEME.cardBg,
        strokeColor: selected
          ? accent
          : hovered && unlocked
            ? UI_THEME.bronze
            : UI_THEME.textPrimaryNum,
        strokeAlpha: selected ? 0.9 : hovered && unlocked ? 0.5 : 0.12,
        strokeWidth: selected ? 1.8 : 1,
        radius: 12,
        topHighlightAlpha: selected ? 0.14 : 0.05,
      });
      surface.fillStyle(accent, unlocked ? (selected ? 0.95 : 0.62) : 0.22);
      surface.fillRoundedRect(-width / 2 + 1, -height / 2 + 12, 3, height - 24, 2);
      if (selected) {
        surface.lineStyle(1, UI_THEME.gold, 0.5);
        surface.lineBetween(-width / 2 + 14, height / 2 - 1, width / 2 - 14, height / 2 - 1);
      }
    };
    paint(false);

    const children: Phaser.GameObjects.GameObject[] = [surface];
    const weapon = weaponsConfig[character.startingWeaponId];
    const weaponVisual = weapon
      ? resolveSpriteVisual(this.textures, weapon.textureKey, weapon.spritePath)
      : undefined;

    const portraitSize = compact ? 0 : Math.min(92, height * 0.26);
    const portraitY = -height / 2 + 16 + portraitSize / 2;
    let copyLeft = -width / 2 + 16;
    let copyWidth = width - 32;

    if (compact) {
      const badge = createClassEmblem(
        this,
        -width / 2 + 38,
        -height / 2 + height * 0.44,
        44,
        emblem,
        unlocked ? aura : UI_THEME.textMutedNum,
      );
      children.push(badge);
      copyLeft = -width / 2 + 66;
      copyWidth = width - 82;
    } else {
      const eraSprite = erasData.eras[0]?.playerSpritePath;
      const visual = resolveSpriteVisual(
        this.textures,
        gameConfig.textures.squareKey,
        eraSprite ?? gameConfig.player.spritePath,
      );
      const heroAura = this.add
        .circle(
          0,
          portraitY,
          portraitSize * 0.62,
          unlocked ? aura : UI_THEME.textMutedNum,
          unlocked ? 0.16 : 0.06,
        )
        .setStrokeStyle(1.5, unlocked ? aura : UI_THEME.textMutedNum, unlocked ? 0.5 : 0.2)
        .setBlendMode(Phaser.BlendModes.ADD);
      const heroSprite = this.add
        .image(0, portraitY, visual.textureKey)
        .setDisplaySize(portraitSize, portraitSize)
        .setTint(unlocked ? accent : 0x6f665a);
      const classEmblem = createClassEmblem(
        this,
        portraitSize * 0.4,
        portraitY + portraitSize * 0.32,
        34,
        emblem,
        unlocked ? aura : UI_THEME.textMutedNum,
      );
      children.push(heroAura, heroSprite, classEmblem);
    }

    const nameY = compact ? -height / 2 + 9 : portraitY + portraitSize / 2 + 12;
    const name = this.add
      .text(compact ? copyLeft : 0, nameY, character.name, {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: compact ? '16px' : width >= 300 ? '24px' : '22px',
        fontStyle: '700',
        color: unlocked ? UI_THEME.textPrimary : UI_THEME.textSecondary,
        align: compact ? 'left' : 'center',
        wordWrap: { width: compact ? copyWidth : width - 32 },
        resolution: dpr,
      })
      .setOrigin(compact ? 0 : 0.5, 0);

    const description = this.add
      .text(
        compact ? copyLeft : 0,
        nameY + (compact ? 20 : name.height + 6),
        character.description,
        {
          fontFamily: UI_FONTS.BODY,
          fontSize: compact ? '9.5px' : width >= 300 ? '15px' : '14px',
          color: UI_THEME.textMuted,
          align: compact ? 'left' : 'center',
          wordWrap: { width: compact ? copyWidth : width - 44 },
          lineSpacing: compact ? 1 : 3,
          resolution: dpr,
        },
      )
      .setOrigin(compact ? 0 : 0.5, 0);

    children.push(name, description);

    const modifierEntries = Object.entries(character.modifiers ?? {}).filter(
      ([, value]) => typeof value === 'number' && value !== 0,
    );
    const stripY = height / 2 - (compact ? 12 : 16);
    const hasBuyButton = !unlocked && character.unlock.kind === 'coinsOrEra' && !compact;

    if (!compact) {
      let statLineH = 19;
      let weaponH = 44;
      let statsBottom = stripY - (hasBuyButton ? 42 : 20);
      const statCount = Math.max(1, modifierEntries.length);
      let statsTop = statsBottom - statCount * statLineH;
      let weaponTop = statsTop - 12 - weaponH;

      // Never let the copy collide with the weapon plate: tighten, then shrink.
      if (weaponTop < description.y + description.height + 8) {
        statLineH = 16;
        weaponH = 38;
        statsTop = statsBottom - statCount * statLineH;
        weaponTop = statsTop - 10 - weaponH;
      }
      if (weaponTop < description.y + description.height + 6) {
        description.setFontSize('13px');
        description.setPosition(description.x, description.y);
        statsTop = statsBottom - statCount * statLineH;
        weaponTop = statsTop - 10 - weaponH;
      }

      const panelLeft = -width / 2 + 16;
      const panelWidth = width - 32;
      const weaponPanel = this.add.graphics();
      weaponPanel.fillStyle(UI_THEME.raisedBg, 0.6);
      weaponPanel.fillRoundedRect(panelLeft, weaponTop, panelWidth, weaponH, 8);
      weaponPanel.lineStyle(1, UI_THEME.bronze, 0.24);
      weaponPanel.strokeRoundedRect(panelLeft, weaponTop, panelWidth, weaponH, 8);
      weaponPanel.fillStyle(accent, 0.85);
      weaponPanel.fillRoundedRect(panelLeft + 9, weaponTop + weaponH / 2 - 9, 3, 18, 1.5);

      const weaponIcon = this.add
        .image(
          panelLeft + 28,
          weaponTop + weaponH / 2,
          weaponVisual?.textureKey ?? gameConfig.textures.circleKey,
        )
        .setDisplaySize(25, 25);
      if (!weaponVisual?.isCustomSprite && !weapon?.keepTextureColor) {
        weaponIcon.setTint(weapon ? parseHexColor(weapon.color) : UI_THEME.gold);
      }

      const weaponCaption = this.add
        .text(panelLeft + 46, weaponTop + 4, 'ARMA INICIAL', {
          fontFamily: UI_FONTS.BODY,
          fontSize: '11px',
          fontStyle: '700',
          color: UI_THEME.bronzeHex,
          resolution: dpr,
        })
        .setOrigin(0, 0);

      const weaponText = this.add
        .text(panelLeft + 46, weaponTop + 19, weapon?.name ?? '—', {
          fontFamily: UI_FONTS.BODY,
          fontSize: weaponH < 42 ? '14px' : '15px',
          fontStyle: '600',
          color: UI_THEME.textPrimary,
          wordWrap: { width: panelWidth - 62 },
          resolution: dpr,
        })
        .setOrigin(0, 0);

      children.push(weaponPanel, weaponIcon, weaponCaption, weaponText);

      // One stat line per modifier, each with its vector emblem.
      const statLeft = -width / 2 + 26;
      const statY0 = statsTop + statLineH / 2;
      if (modifierEntries.length === 0) {
        const neutral = this.add
          .text(0, statY0, 'Sin penalizaciones · build libre', {
            fontFamily: UI_FONTS.BODY,
            fontSize: '13px',
            fontStyle: '600',
            color: UI_THEME.positiveHex,
            resolution: dpr,
          })
          .setOrigin(0.5);
        children.push(neutral);
      } else {
        for (let i = 0; i < modifierEntries.length; i += 1) {
          const [key, rawValue] = modifierEntries[i];
          const value = Number(rawValue);
          const amount =
            key === 'pierce'
              ? `${Math.abs(Math.round(value))}`
              : `${Math.abs(Math.round(value * 100))}%`;
          const label = `${value > 0 ? '+' : '−'}${amount} ${MODIFIER_LABELS[key] ?? key}`;
          const lineY = statY0 + i * statLineH;
          const icon = createUpgradeMedallion(
            this,
            statLeft + 8,
            lineY,
            Math.max(15, statLineH - 2),
            MODIFIER_ICONS[key] ?? 'damage',
            value > 0 ? UI_THEME.positive : UI_THEME.negative,
          );
          const line = this.add
            .text(statLeft + 21, lineY, label, {
              fontFamily: UI_FONTS.BODY,
              fontSize: `${Math.max(12, statLineH - 4)}px`,
              fontStyle: '600',
              color: value > 0 ? UI_THEME.positiveHex : UI_THEME.negativeHex,
              resolution: dpr,
            })
            .setOrigin(0, 0.5);
          children.push(icon, line);
        }
      }
    } else {
      const weaponLine = this.add
        .text(copyLeft, 0, `Arma: ${weapon?.name ?? '—'}`, {
          fontFamily: UI_FONTS.BODY,
          fontSize: '11px',
          fontStyle: '600',
          color: UI_THEME.textSecondary,
          resolution: dpr,
        })
        .setOrigin(0, 1);
      const summary =
        modifierEntries.length === 0
          ? 'Sin penalizaciones'
          : modifierEntries
              .map(([key, rawValue]) => {
                const value = Number(rawValue);
                const amount =
                  key === 'pierce'
                    ? `${Math.abs(Math.round(value))}`
                    : `${Math.abs(Math.round(value * 100))}%`;
                return `${value > 0 ? '+' : '−'}${amount} ${MODIFIER_LABELS[key] ?? key}`;
              })
              .join(' · ');
      const statsLine = this.add
        .text(copyLeft, 0, summary, {
          fontFamily: UI_FONTS.BODY,
          fontSize: '11px',
          fontStyle: '600',
          color: UI_THEME.textMuted,
          wordWrap: { width: copyWidth },
          resolution: dpr,
        })
        .setOrigin(0, 1);
      // Bottom-up stack: a wrapped stat summary can never run into the status
      // and unlock row that shares the card's lower edge.
      statsLine.setPosition(copyLeft, stripY - 15);
      weaponLine.setPosition(copyLeft, statsLine.y - statsLine.height - 3);
      children.push(weaponLine, statsLine);
    }

    const statusLabel = selected
      ? 'SELECCIONADO'
      : unlocked
        ? 'DISPONIBLE'
        : 'BLOQUEADO';
    const statusColor = selected
      ? UI_THEME.goldBrightHex
      : unlocked
        ? UI_THEME.positiveHex
        : UI_THEME.bronzeHex;
    const status = this.add
      .text(width / 2 - 14, stripY, statusLabel, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '700',
        color: statusColor,
        resolution: dpr,
      })
      .setOrigin(1, 0.5);
    children.push(status);

    const unlockText =
      character.unlock.kind === 'default'
        ? 'Disponible desde el inicio'
        : character.unlock.kind === 'coinsOrEra'
          ? unlocked
            ? 'Desbloqueado · Era Medieval'
            : compact
              ? `Toca y paga ${character.unlock.cost ?? 300} monedas`
              : `Bloqueado · ${character.unlock.cost ?? 300} monedas o llega a la Era Medieval`
          : unlocked
            ? 'Desbloqueado · logro cumplido'
            : 'Gana la run final u Oleada 3 de Sobrecarga';
    const unlock = this.add
      .text(compact ? copyLeft : -width / 2 + 16, stripY, unlockText, {
        fontFamily: UI_FONTS.BODY,
        fontSize: compact ? '8.5px' : '11px',
        color: unlocked ? UI_THEME.textMuted : UI_THEME.bronzeHex,
        wordWrap: { width: Math.max(80, width - 32 - (compact ? 96 : 108)) },
        resolution: dpr,
      })
      .setOrigin(0, 0.5);
    children.push(unlock);

    let buyButton: Phaser.GameObjects.Container | undefined;
    if (hasBuyButton) {
      const cost = character.unlock.cost ?? 300;
      const canAfford = save.getCoins() >= cost;
      buyButton = createCraftedButton(this, {
        x: width / 2 - 16 - 62,
        y: stripY - 26,
        width: 124,
        height: 26,
        label: canAfford ? `Desbloquear · ${cost}` : `${cost} monedas`,
        variant: canAfford ? 'primary' : 'secondary',
        fontSize: 11,
        radius: 6,
        onClick: () => {
          this.audioSystem?.unlock();
          if (
            this.saveSystem?.unlockCharacterWithCoins(character.id, cost) &&
            this.saveSystem.setSelectedCharacter(character.id)
          ) {
            this.audioSystem?.playLevelUp();
            this.rebuildLayout();
          }
        },
      });
    }

    const canBuy = !unlocked && character.unlock.kind === 'coinsOrEra' && !buyButton;
    const hit = this.add.zone(0, 0, width, height).setInteractive({
      useHandCursor: unlocked || canBuy,
    });
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => paint(true));
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => paint(false));
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      this.audioSystem?.unlock();
      if (!unlocked) {
        const cost = character.unlock.kind === 'coinsOrEra' ? character.unlock.cost ?? 300 : 0;
        if (
          canBuy &&
          this.saveSystem?.unlockCharacterWithCoins(character.id, cost) &&
          this.saveSystem.setSelectedCharacter(character.id)
        ) {
          this.audioSystem?.playLevelUp();
          this.animateOnNextRebuild = false;
          this.rebuildLayout();
        }
        return;
      }
      if (selected) {
        return;
      }
      if (save.setSelectedCharacter(character.id)) {
        this.audioSystem?.playCardSelect();
        this.animateOnNextRebuild = false;
        this.rebuildLayout();
      }
    });
    children.push(hit);
    if (buyButton) {
      children.push(buyButton);
    }

    container.add(children);
    return container;
  }

  private createDesktopShopCard(
    x: number,
    y: number,
    width: number,
    height: number,
    upgrade: MetaUpgradeConfig,
  ): Phaser.GameObjects.Container {
    const save = this.saveSystem!;
    const level = save.getUpgradeLevel(upgrade.id);
    const maxed = save.isMaxed(upgrade);
    const cost = save.getNextCost(upgrade);
    const affordable = save.canAffordUpgrade(upgrade);
    const accentNum = parseHexColor(upgrade.accentColor);

    const narrowCard = width < 240;
    const compactHeight = height < 112;
    const showDescription = height >= 132;
    const showPips = height >= 92;
    const padX = narrowCard ? 10 : 18;
    const padY = compactHeight ? 8 : 14;
    const medallionSize = compactHeight || narrowCard ? 24 : 34;
    const titleFont = narrowCard || compactHeight ? '12px' : width >= 340 ? '16px' : '15px';
    const levelFont = narrowCard || compactHeight ? '11px' : '12px';

    const card = this.add.container(x, y);
    const surface = this.add.graphics();
    const paintCard = (hovered: boolean) => {
      drawCraftedSurface(surface, 0, 0, width, height, {
        fillColor: hovered ? UI_THEME.raisedBg : UI_THEME.cardBg,
        strokeColor: maxed
          ? UI_THEME.positive
          : hovered && affordable
            ? UI_THEME.gold
            : affordable
              ? UI_THEME.bronze
              : UI_THEME.textPrimaryNum,
        strokeAlpha: maxed ? 0.42 : hovered && affordable ? 0.65 : affordable ? 0.28 : 0.08,
        strokeWidth: 1,
        radius: 12,
        topHighlightAlpha: 0.07,
      });
      surface.fillStyle(accentNum, maxed ? 0.9 : affordable ? 0.72 : 0.35);
      surface.fillRoundedRect(-width / 2 + 12, -height / 2 + 1, width - 24, 2, 1);
    };
    paintCard(false);

    const medallionX = -width / 2 + padX + medallionSize / 2;
    const medallionY = -height / 2 + padY + medallionSize / 2;
    const medallion = createMetaUpgradeMedallion(
      this,
      medallionX,
      medallionY,
      medallionSize,
      upgrade.stat,
      accentNum,
    );

    const titleX = -width / 2 + padX + medallionSize + (narrowCard ? 8 : 12);
    const textResolution = getRenderDpr();
    const title = this.add
      .text(titleX, medallionY, upgrade.title, {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: titleFont,
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        resolution: textResolution,
      })
      .setOrigin(0, 0.5);

    const levelLabel = this.add
      .text(width / 2 - padX, medallionY, `Nv. ${level}/${upgrade.maxLevel}`, {
        fontFamily: UI_FONTS.BODY,
        fontSize: levelFont,
        fontStyle: '600',
        color: maxed ? UI_THEME.positiveHex : UI_THEME.textSecondary,
        resolution: textResolution,
      })
      .setOrigin(1, 0.5);

    const children: Phaser.GameObjects.GameObject[] = [surface, medallion, title, levelLabel];

    let nextY = -height / 2 + padY + medallionSize + (compactHeight ? 6 : 12);
    if (showPips) {
      const pips = this.buildLevelPips(
        -width / 2 + padX,
        nextY,
        width - padX * 2,
        level,
        upgrade.maxLevel,
        accentNum,
      );
      children.push(pips);
      nextY += compactHeight ? 10 : 14;
    }

    const bonusText = this.add
      .text(-width / 2 + padX, nextY, this.formatBonusLine(upgrade, level), {
        fontFamily: UI_FONTS.BODY,
        fontSize: narrowCard || compactHeight ? '11px' : '13px',
        fontStyle: '600',
        color: upgrade.accentColor,
        resolution: textResolution,
      })
      .setOrigin(0, 0);
    children.push(bonusText);

    const btnW = width - padX * 2;
    const btnH = height < 96 ? 24 : height >= 164 ? 36 : 30;
    const btnBottomMargin = compactHeight ? 8 : 14;
    const btnY = height / 2 - (btnH / 2 + btnBottomMargin);

    if (showDescription) {
      const descTop = nextY + 20;
      const descText = this.add
        .text(-width / 2 + padX, descTop, upgrade.description, {
          fontFamily: UI_FONTS.BODY,
          fontSize: '12px',
          lineSpacing: 3,
          color: UI_THEME.textMuted,
          wordWrap: { width: width - padX * 2 },
          resolution: textResolution,
        })
        .setOrigin(0, 0);
      // Keep the copy only when it really fits above the action button.
      if (descText.height <= btnY - btnH / 2 - 6 - descTop) {
        children.push(descText);
      } else {
        descText.destroy();
      }
    }
    const buyBtn = this.buildShopActionButton(
      0,
      btnY,
      btnW,
      btnH,
      upgrade,
      maxed,
      affordable,
      cost,
      paintCard,
    );
    children.push(...buyBtn);

    card.add(children);
    return card;
  }

  private createCompactShopCard(
    x: number,
    y: number,
    width: number,
    height: number,
    upgrade: MetaUpgradeConfig,
  ): Phaser.GameObjects.Container {
    const save = this.saveSystem!;
    const level = save.getUpgradeLevel(upgrade.id);
    const maxed = save.isMaxed(upgrade);
    const cost = save.getNextCost(upgrade);
    const affordable = save.canAffordUpgrade(upgrade);
    const accentNum = parseHexColor(upgrade.accentColor);

    const card = this.add.container(x, y);
    const surface = this.add.graphics();
    const paintCard = (hovered: boolean) => {
      drawCraftedSurface(surface, 0, 0, width, height, {
        fillColor: hovered ? UI_THEME.raisedBg : UI_THEME.cardBg,
        strokeColor: maxed ? UI_THEME.positive : affordable ? UI_THEME.bronze : UI_THEME.textPrimaryNum,
        strokeAlpha: maxed ? 0.35 : affordable ? 0.3 : 0.08,
        radius: 12,
        topHighlightAlpha: 0.06,
      });
      surface.fillStyle(accentNum, affordable || maxed ? 0.85 : 0.4);
      surface.fillRoundedRect(-width / 2 + 2, -height / 2 + 8, 3, height - 16, 2);
    };
    paintCard(false);

    const medallionSize = Math.min(34, Math.max(24, height - 14));
    const medallionX = -width / 2 + 12 + medallionSize / 2;
    const medallion = createMetaUpgradeMedallion(
      this,
      medallionX,
      0,
      medallionSize,
      upgrade.stat,
      accentNum,
    );

    const textLeft = medallionX + medallionSize / 2 + 10;
    const textResolution = getRenderDpr();
    const lineSpread = Math.min(12, Math.max(9, Math.floor(height * 0.2)));
    const title = this.add
      .text(textLeft, -lineSpread, `${upgrade.title}  Nv. ${level}/${upgrade.maxLevel}`, {
        fontFamily: UI_FONTS.BODY,
        fontSize: height < 56 ? '12px' : '13px',
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        resolution: textResolution,
      })
      .setOrigin(0, 0.5);

    const bonusText = this.add
      .text(textLeft, lineSpread, this.formatBonusLine(upgrade, level), {
        fontFamily: UI_FONTS.BODY,
        fontSize: height < 56 ? '11px' : '12px',
        color: upgrade.accentColor,
        resolution: textResolution,
      })
      .setOrigin(0, 0.5);

    const btnW = 92;
    const btnH = Math.max(28, height - 16);
    const buyBtn = this.buildShopActionButton(
      width / 2 - btnW / 2 - 10,
      0,
      btnW,
      btnH,
      upgrade,
      maxed,
      affordable,
      cost,
      paintCard,
    );

    card.add([surface, medallion, title, bonusText, ...buyBtn]);
    return card;
  }

  private buildLevelPips(
    startX: number,
    y: number,
    totalWidth: number,
    level: number,
    maxLevel: number,
    accentNum: number,
  ): Phaser.GameObjects.Graphics {
    const g = this.add.graphics();
    const gap = 4;
    const pipW = Math.floor((totalWidth - gap * Math.max(0, maxLevel - 1)) / maxLevel);
    for (let i = 0; i < maxLevel; i += 1) {
      const filled = i < level;
      const px = startX + i * (pipW + gap);
      g.fillStyle(filled ? accentNum : UI_THEME.voidBg, filled ? 0.94 : 0.9);
      g.fillRoundedRect(px, y - 3, pipW, 5, 2);
      if (!filled) {
        g.lineStyle(1, UI_THEME.textPrimaryNum, 0.1);
        g.strokeRoundedRect(px, y - 3, pipW, 5, 2);
      }
    }
    return g;
  }

  private buildShopActionButton(
    x: number,
    y: number,
    width: number,
    height: number,
    upgrade: MetaUpgradeConfig,
    maxed: boolean,
    affordable: boolean,
    cost: number,
    onHoverCard: (hovered: boolean) => void,
  ): Phaser.GameObjects.GameObject[] {
    const wideLabel = width >= 170;
    const baseFill = maxed ? 0x16291f : affordable ? UI_THEME.gold : UI_THEME.surfaceBg;
    const hoverFill = affordable ? UI_THEME.goldHover : baseFill;
    const stroke = maxed ? UI_THEME.positive : affordable ? UI_THEME.goldHover : UI_THEME.textPrimaryNum;
    const strokeAlpha = maxed ? 0.42 : affordable ? 0.9 : 0.08;
    const labelText = maxed
      ? wideLabel
        ? 'Nivel máximo'
        : 'Máximo'
      : wideLabel
        ? `Mejorar · ${cost} monedas`
        : `${cost} mon`;
    const labelColor = maxed
      ? UI_THEME.positiveHex
      : affordable
        ? UI_THEME.textDark
        : UI_THEME.textMuted;

    const btnSurface = this.add.graphics();
    const paintBtn = (fill: number, sAlpha: number) => {
      drawCraftedSurface(btnSurface, x, y, width, height, {
        fillColor: fill,
        strokeColor: stroke,
        strokeAlpha: sAlpha,
        strokeWidth: 1,
        radius: 6,
        topHighlightAlpha: affordable ? 0.24 : 0,
      });
    };
    paintBtn(baseFill, strokeAlpha);

    const items: Phaser.GameObjects.GameObject[] = [btnSurface];

    if (affordable && !maxed) {
      const hit = this.add.zone(x, y, width, height).setInteractive({ useHandCursor: true });
      hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
        paintBtn(hoverFill, 1);
        onHoverCard(true);
      });
      hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
        paintBtn(baseFill, strokeAlpha);
        onHoverCard(false);
      });
      hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        this.audioSystem?.unlock();
        if (this.saveSystem?.purchaseUpgrade(upgrade)) {
          if (this.saveSystem.isMaxed(upgrade)) {
            this.audioSystem?.playLevelUp();
          } else {
            this.audioSystem?.playCoinPickup();
          }
          this.tweens.add({
            targets: btnSurface,
            alpha: 0.72,
            duration: 90,
            yoyo: true,
            ease: UI_EASE,
          });
          this.animateOnNextRebuild = false;
          this.rebuildLayout();
        }
      });
      items.push(hit);
    }

    const btnLabel = this.add
      .text(x, y, labelText, {
        fontFamily: UI_FONTS.BODY,
        fontSize: wideLabel ? '13px' : '12px',
        fontStyle: affordable ? '700' : '600',
        color: labelColor,
        resolution: getRenderDpr(),
      })
      .setOrigin(0.5);
    items.push(btnLabel);

    return items;
  }

  private formatBonusLine(upgrade: MetaUpgradeConfig, level: number): string {
    const currentTotal = upgrade.valuePerLevel * level;
    const step = upgrade.valuePerLevel;
    if (upgrade.formatAsPercent) {
      const curPct = Math.round(currentTotal * 100);
      const stepPct = Math.round(step * 100);
      return `Actual +${curPct}% (+${stepPct}%/nv)`;
    }
    const suffix = upgrade.formatSuffix ?? '';
    return `Actual +${Math.round(currentTotal)}${suffix} (+${Math.round(step)}${suffix}/nv)`;
  }

  /**
   * Living chronological panorama behind the UI: one slowly scrolling era
   * floor band per era, soft fades at every seam, a dark veil plus a radial
   * vignette for contrast, and subtle time cracks/portals. The optional
   * `menu_bg.png` sits underneath as a base plate when present.
   */
  private buildTraversalBackground(width: number, height: number): void {
    if (
      this.backgroundLayer &&
      this.backgroundWidth === width &&
      this.backgroundHeight === height
    ) {
      return;
    }
    this.backgroundWidth = width;
    this.backgroundHeight = height;
    this.backgroundLayer?.destroy(true);
    this.eraStrips = [];
    this.portalGlow = undefined;

    const layer = this.add.container(0, 0).setDepth(-4);
    this.backgroundLayer = layer;
    const veilColor = 0x07060c;
    const eras = erasData.eras;

    const base = resolveSpriteVisual(
      this.textures,
      gameConfig.textures.squareKey,
      'public/assets/ui/menu_bg.png',
    );
    if (base.isCustomSprite) {
      const image = this.add.image(width / 2, height / 2, base.textureKey);
      const cover = Math.max(width / Math.max(1, image.width), height / Math.max(1, image.height));
      image.setScale(cover).setAlpha(0.55);
      layer.add(image);
    }

    const bandCount = Math.max(1, eras.length);
    const bandH = height / bandCount;
    for (let i = 0; i < bandCount; i += 1) {
      const era = eras[i];
      const centerY = bandH * i + bandH / 2;
      const floor = resolveSpriteVisual(
        this.textures,
        gameConfig.textures.squareKey,
        era.floorSpritePath ?? `public/assets/floors/${era.id}.png`,
      );
      if (floor.isCustomSprite) {
        const strip = this.add
          .tileSprite(width / 2, centerY, width, bandH + 2, floor.textureKey)
          .setAlpha(0.6);
        strip.tileScaleX = 1.5;
        strip.tileScaleY = 1.5;
        layer.add(strip);
        this.eraStrips.push(strip);
      } else {
        layer.add(
          this.add.rectangle(
            width / 2,
            centerY,
            width,
            bandH + 2,
            parseHexColor(era.backgroundColor ?? '#12141f'),
            0.55,
          ),
        );
      }
    }

    // Soft chronological crossfade at each seam and at the screen edges.
    const fade = this.add.graphics();
    const fadeH = bandH * 0.5;
    for (let i = 1; i < bandCount; i += 1) {
      const y = bandH * i;
      fade.fillGradientStyle(veilColor, veilColor, veilColor, veilColor, 0, 0, 0.9, 0.9);
      fade.fillRect(0, y - fadeH, width, fadeH);
      fade.fillGradientStyle(veilColor, veilColor, veilColor, veilColor, 0.9, 0.9, 0, 0);
      fade.fillRect(0, y, width, fadeH);
    }
    fade.fillGradientStyle(veilColor, veilColor, veilColor, veilColor, 0.88, 0.88, 0, 0);
    fade.fillRect(0, 0, width, height * 0.16);
    fade.fillGradientStyle(veilColor, veilColor, veilColor, veilColor, 0, 0, 0.92, 0.92);
    fade.fillRect(0, height * 0.84, width, height * 0.16);
    layer.add(fade);

    layer.add(this.add.rectangle(width / 2, height / 2, width, height, veilColor, 0.6));
    if (this.textures.exists('menu-vignette')) {
      layer.add(
        this.add
          .image(width / 2, height / 2, 'menu-vignette')
          .setDisplaySize(width, height)
          .setAlpha(0.95),
      );
    }

    layer.add(this.createTimeCracks(width, height, eras.length));
    const portal = this.add.graphics();
    this.drawChronologicalPortals(portal, width, height);
    layer.add(portal);
    this.portalGlow = portal;
    this.backgroundPulse = 0.8;
  }

  /** Static, low-alpha hairline cracks that hint at fractured time. */
  private createTimeCracks(
    width: number,
    height: number,
    eraCount: number,
  ): Phaser.GameObjects.Graphics {
    const gfx = this.add.graphics();
    gfx.lineStyle(1, 0x8ff5ea, 0.1);
    for (let i = 0; i < eraCount; i += 1) {
      const y = (height / (eraCount + 1)) * (i + 1);
      const startX = width * (i === 1 ? 0.06 : 0.62);
      const segments = 7;
      let x = startX;
      let pointY = y - 26;
      for (let s = 0; s < segments; s += 1) {
        const nextX = x + (width * 0.05 + ((i * 7 + s * 13) % 17)) / 2;
        const nextY = pointY + (s % 2 === 0 ? 18 : 9);
        gfx.lineBetween(x, pointY, nextX, nextY);
        x = nextX;
        pointY = nextY;
      }
    }
    gfx.lineStyle(1, UI_THEME.gold, 0.07);
    gfx.lineBetween(width * 0.32, 0, width * 0.36, height);
    gfx.lineBetween(width * 0.7, 0, width * 0.66, height);
    return gfx;
  }

  /** Two faint era rings behind the title area, pulsing with the selection. */
  private drawChronologicalPortals(
    gfx: Phaser.GameObjects.Graphics,
    width: number,
    height: number,
  ): void {
    const cx = width / 2;
    const cy = height * 0.46;
    const radius = Math.min(width, height) * 0.42;
    gfx.lineStyle(1.4, 0x8ff5ea, 0.16);
    gfx.strokeEllipse(cx, cy, radius * 1.9, radius * 0.94);
    gfx.lineStyle(1, UI_THEME.gold, 0.13);
    gfx.strokeEllipse(cx, cy, radius * 2.25, radius * 1.12);
    gfx.lineStyle(1, 0xc084fc, 0.12);
    gfx.strokeEllipse(cx, cy, radius * 1.25, radius * 0.62);
  }

  /** Parallel, era-paced scroll plus a slow portal shimmer and selection pulse. */
  private scrollTraversalBackground(dt: number): void {
    for (let i = 0; i < this.eraStrips.length; i += 1) {
      const strip = this.eraStrips[i];
      strip.tilePositionX += (7 + i * 6) * dt;
      strip.tilePositionY += (i % 2 === 0 ? -2 : 3) * dt;
    }
    if (this.backgroundPulse > 0) {
      this.backgroundPulse = Math.max(0, this.backgroundPulse - dt * 0.7);
    }
    if (this.portalGlow) {
      const shimmer = 0.5 + 0.5 * Math.sin(this.ambienceTimeMs / 1500);
      this.portalGlow.setAlpha(0.55 + shimmer * 0.25 + this.backgroundPulse * 0.35);
    }
  }

  /** Ambient palette biased by the selected archetype (embers, dust or sparks). */
  private getAmbientMood(): { accent: number; tints: number[]; lift: number } {
    const selected = charactersData.find(
      (entry) => entry.id === this.saveSystem?.getSelectedCharacter(),
    );
    const accent = parseHexColor(selected?.auraColor ?? charactersData[0].auraColor ?? '#fbbf24');
    if (selected?.id === 'primitive_berserker') {
      return { accent, tints: [0xf97316, 0xdc2626, 0xfbbf24], lift: 1.25 };
    }
    if (selected?.id === 'technomancer') {
      return { accent, tints: [0x22d3ee, 0x67e8f9, 0xa855f7], lift: 0.8 };
    }
    return { accent, tints: [0xfbbf24, 0xf5e6c8, 0x8ff5ea], lift: 1 };
  }

  private drawBackgroundGrid(width: number, height: number): void {
    if (!this.gridGraphics) {
      return;
    }
    this.gridGraphics.clear();
    const cell = gameConfig.world.gridCellSize;
    this.gridGraphics.lineStyle(1, 0x2c241b, 0.24);

    for (let x = 0; x <= width; x += cell) {
      this.gridGraphics.lineBetween(x, 0, x, height);
    }
    for (let y = 0; y <= height; y += cell) {
      this.gridGraphics.lineBetween(0, y, width, y);
    }
  }

  /** Obsidian frame with bronze hairlines and carved gold corner ticks. */
  private drawOrnamentalFrame(layout: MenuLayoutMetrics): void {
    const frame = this.chromeGraphics;
    if (!frame) {
      return;
    }
    frame.clear();
    const { width, height, margin } = layout;
    const outerInset = Math.max(6, margin - 8);

    frame.lineStyle(1, UI_THEME.bronzeMuted, 0.55);
    frame.strokeRoundedRect(
      outerInset,
      outerInset,
      width - outerInset * 2,
      height - outerInset * 2,
      14,
    );
    frame.lineStyle(1, UI_THEME.gold, 0.16);
    frame.strokeRoundedRect(
      outerInset + 5,
      outerInset + 5,
      width - (outerInset + 5) * 2,
      height - (outerInset + 5) * 2,
      11,
    );

    const tick = 26;
    const corner = outerInset + 5;
    const corners: Array<[number, number, number, number]> = [
      [corner, corner, 1, 1],
      [width - corner, corner, -1, 1],
      [corner, height - corner, 1, -1],
      [width - corner, height - corner, -1, -1],
    ];
    frame.lineStyle(1.4, UI_THEME.bronze, 0.7);
    for (let i = 0; i < corners.length; i += 1) {
      const [x, y, sx, sy] = corners[i];
      frame.lineBetween(x, y, x + tick * sx, y);
      frame.lineBetween(x, y, x, y + tick * sy);
    }
    frame.fillStyle(UI_THEME.gold, 0.75);
    frame.fillCircle(width / 2, outerInset + 5, 2.4);
  }

  /**
   * Floating embers/pollen drifting upward. Rebuilt on resize or when the
   * selected archetype changes, so the ambience visibly answers the choice.
   */
  private ensureAmbience(width: number, height: number): void {
    const mood = this.getAmbientMood();
    const accentChanged = this.ambienceAccent !== mood.accent;
    if (
      !accentChanged &&
      this.ambienceWidth === width &&
      this.ambienceHeight === height &&
      this.ambience.length > 0
    ) {
      return;
    }
    this.ambienceAccent = mood.accent;
    this.ambienceWidth = width;
    this.ambienceHeight = height;
    if (accentChanged) {
      this.backgroundPulse = Math.max(this.backgroundPulse, 0.9);
    }
    for (let i = 0; i < this.ambience.length; i += 1) {
      this.ambience[i].obj.destroy();
    }
    this.ambience = [];

    const tints = mood.tints;
    for (let i = 0; i < AMBIENT_EMBER_COUNT; i += 1) {
      const radius = 1.1 + Math.random() * 1.9;
      const obj = this.add
        .circle(
          Math.random() * width,
          Math.random() * height,
          radius,
          tints[i % tints.length],
          0.2,
        )
        .setDepth(1)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.ambience.push({
        obj,
        speedY: (5 + Math.random() * 12) * mood.lift,
        driftRange: 2 + Math.random() * 4,
        driftPeriodMs: 1600 + Math.random() * 1800,
        phase: Math.random() * Math.PI * 2,
        baseAlpha: 0.12 + Math.random() * 0.22,
      });
    }
  }

  private openSettingsModal(): void {
    if (!this.saveSystem) {
      return;
    }
    this.audioSystem?.unlock();
    this.settingsModal?.destroy();
    this.settingsModal = new SettingsModal(this, {
      saveSystem: this.saveSystem,
      audioSystem: this.audioSystem,
      depth: 120,
      onClose: () => {
        this.settingsModal = undefined;
        this.animateOnNextRebuild = false;
        this.rebuildLayout();
      },
      onProgressReset: () => {
        this.animateOnNextRebuild = false;
        this.rebuildLayout();
      },
    });
  }

  private tryStartRun(): void {
    if (this.settingsModal) {
      return;
    }
    if (performance.now() - this.openedAtMs < 220) {
      return;
    }
    this.audioSystem?.unlock();
    this.scene.start(SCENE_KEYS.GAME);
  }

  private onShutdown(): void {
    this.settingsModal?.destroy();
    this.settingsModal = undefined;
    this.scale.off(Phaser.Scale.Events.RESIZE, this.rebuildLayout, this);

    for (const key of [this.playKeyEnter, this.playKeySpace, this.settingsKeyEsc]) {
      if (key) {
        key.removeAllListeners();
        this.input.keyboard?.removeKey(key, true, true);
      }
    }
    this.playKeyEnter = undefined;
    this.playKeySpace = undefined;
    this.settingsKeyEsc = undefined;

    for (let i = 0; i < this.ambience.length; i += 1) {
      this.ambience[i].obj.destroy();
    }
    this.ambience = [];
    this.ambienceWidth = 0;
    this.ambienceHeight = 0;
    this.ambienceAccent = 0;

    this.backgroundLayer?.destroy(true);
    this.backgroundLayer = undefined;
    this.eraStrips = [];
    this.portalGlow = undefined;
    this.backgroundWidth = 0;
    this.backgroundHeight = 0;
    this.backgroundPulse = 0;

    this.gridGraphics?.destroy();
    this.gridGraphics = undefined;
    this.chromeGraphics?.destroy();
    this.chromeGraphics = undefined;
    this.container?.removeAll(true);
    this.container = undefined;
  }
}
