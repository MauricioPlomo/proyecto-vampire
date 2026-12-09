import Phaser from 'phaser';
import { charactersData, gameConfig, metaUpgradesData, parseHexColor } from '../config';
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
import { createMetaUpgradeMedallion } from '../ui/UpgradeIcons';

export interface MenuShopLayoutMetrics {
  width: number;
  height: number;
  margin: number;
  isShort: boolean;
  isVeryShort: boolean;
  inlineTitleWithWallet: boolean;
  walletHeight: number;
  titleY: number;
  titleFontSize: number;
  dividerY: number | null;
  subtitleY: number | null;
  playY: number;
  playW: number;
  playH: number;
  characterY: number;
  characterH: number;
  characterGap: number;
  shopHeaderY: number;
  cardsStartY: number;
  cols: number;
  rows: number;
  cardW: number;
  cardH: number;
  gapX: number;
  gapY: number;
  cardsBottomY: number;
}

/**
 * Computes responsive MenuScene layout bounds on a 4px rhythm guaranteeing
 * that the Play button and all shop cards fit 100% inside viewport height.
 */
export function computeMenuShopLayout(
  width: number,
  height: number,
  itemCount: number,
): MenuShopLayoutMetrics {
  const safeCount = Math.max(1, itemCount);
  const isVeryShort = height < 480;
  const isShort = height < 640;
  const margin = isVeryShort ? 12 : isShort ? 16 : 24;
  const walletHeight = isVeryShort ? 28 : 32;
  const inlineTitleWithWallet = width >= 760 && isShort;

  let titleY: number;
  let titleFontSize: number;
  let dividerY: number | null;
  let subtitleY: number | null;
  let playH: number;
  let playY: number;

  if (inlineTitleWithWallet) {
    titleFontSize = isVeryShort ? 22 : 28;
    titleY = margin + walletHeight / 2;
    dividerY = isVeryShort ? null : titleY + 26;
    subtitleY = dividerY !== null ? dividerY + 18 : null;
    playH = isVeryShort ? 36 : 44;
    const headerBottom = subtitleY !== null ? subtitleY + 10 : titleY + 14;
    playY = headerBottom + (isVeryShort ? 8 : 14) + playH / 2;
  } else if (width >= 760) {
    titleFontSize = 44;
    titleY = margin + 40;
    dividerY = titleY + 38;
    subtitleY = dividerY + 20;
    playH = 52;
    playY = subtitleY + 32 + playH / 2;
  } else {
    titleFontSize = width < 420 ? 22 : 26;
    titleY = margin + walletHeight + (isVeryShort ? 14 : isShort ? 18 : 24);
    dividerY = isVeryShort ? null : titleY + (width < 420 ? 22 : 24);
    subtitleY = dividerY !== null ? dividerY + 18 : null;
    playH = isVeryShort ? 36 : isShort ? 40 : 48;
    const headerBottom = subtitleY !== null ? subtitleY + 10 : titleY + 14;
    playY = headerBottom + (isVeryShort ? 8 : isShort ? 12 : 18) + playH / 2;
  }

  const playW = Math.min(width >= 760 && !isShort ? 360 : 320, Math.max(200, width - margin * 2));
  const characterH = isVeryShort ? 30 : isShort ? 34 : 40;
  const characterGap = width < 480 ? 6 : 10;
  const characterY =
    playY + playH / 2 + (isVeryShort ? 9 : isShort ? 12 : 18) + characterH / 2;
  const shopHeaderY =
    characterY + characterH / 2 + (isVeryShort ? 10 : isShort ? 14 : width >= 760 ? 24 : 18);
  const cardsStartY = shopHeaderY + (isVeryShort ? 14 : isShort ? 16 : 24);
  const availableH = Math.max(80, height - cardsStartY - margin);
  const gapX = width < 640 ? 12 : isShort ? 16 : width >= 1000 ? 24 : 20;
  const gapY = isVeryShort ? 8 : isShort ? 12 : 20;

  let cols = 1;
  if (width >= 660) {
    cols = 3;
  } else if (width >= 480) {
    const twoColRows = Math.ceil(safeCount / 2);
    const twoColCardH = Math.floor((availableH - gapY * (twoColRows - 1)) / twoColRows);
    cols = twoColCardH >= 80 ? 2 : 3;
  } else {
    const oneColCardH = Math.floor((availableH - gapY * (safeCount - 1)) / safeCount);
    cols = oneColCardH >= 52 ? 1 : 2;
  }

  const rows = Math.ceil(safeCount / cols);
  const maxRowWidth =
    cols === 1 ? Math.min(480, width - margin * 2) : Math.min(1232, width - margin * 2);
  const cardW = Math.floor((maxRowWidth - gapX * (cols - 1)) / cols);
  const maxRowH = cols === 1 ? 80 : 196;
  const rawCardH = Math.floor((availableH - gapY * Math.max(0, rows - 1)) / rows);
  const cardH = Math.max(40, Math.min(maxRowH, rawCardH));
  const cardsBottomY = cardsStartY + rows * cardH + Math.max(0, rows - 1) * gapY;

  return {
    width,
    height,
    margin,
    isShort,
    isVeryShort,
    inlineTitleWithWallet,
    walletHeight,
    titleY,
    titleFontSize,
    dividerY,
    subtitleY,
    playY,
    playW,
    playH,
    characterY,
    characterH,
    characterGap,
    shopHeaderY,
    cardsStartY,
    cols,
    rows,
    cardW,
    cardH,
    gapX,
    gapY,
    cardsBottomY,
  };
}

/**
 * Start menu and persistent meta-progression shop scene styled with warm obsidian,
 * bronze, and evolutionary gold tokens, typography pairing, and staggered reveal.
 */
export class MenuScene extends Phaser.Scene {
  private container?: Phaser.GameObjects.Container;
  private gridGraphics?: Phaser.GameObjects.Graphics;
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
    this.container = this.add.container(0, 0).setDepth(5);

    this.rebuildLayout();
    const storedSettings = this.saveSystem?.getSettings();
    if (storedSettings) {
      this.audioSystem?.setVolumes(storedSettings.musicVolume, storedSettings.sfxVolume);
    }
    // Ambient loop: the scheduler waits for the first user gesture before audio starts.
    this.audioSystem?.startMusic('stone');
    // Autoplay policies keep the context suspended until a gesture: resume it
    // here as well, so menu music starts on the first click or key press.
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

  private rebuildLayout(): void {
    if (!this.container || !this.saveSystem) {
      return;
    }

    this.container.removeAll(true);
    const { width, height, dpr } = syncUiCameraForDpr(this);
    const upgrades = metaUpgradesData.upgrades;
    const layout = computeMenuShopLayout(width, height, upgrades.length);
    const cx = layout.width / 2;

    this.drawBackgroundGrid(layout.width, layout.height);

    const coins = this.saveSystem.getCoins();
    const isMuted = this.audioSystem?.isMuted() ?? false;

    // Top-right mute icon + carved coin wallet badge (no emojis)
    const muteSize = layout.walletHeight;
    const muteCenterX = layout.width - layout.margin - muteSize / 2;
    const walletCenterY = layout.margin + layout.walletHeight / 2;
    const muteBtn = createSpeakerToggle(this, muteCenterX, walletCenterY, muteSize, isMuted, () => {
      this.audioSystem?.unlock();
      this.audioSystem?.toggleMute();
      this.rebuildLayout();
    });

    const walletLabel = `${coins} monedas`;
    const walletWidth = Math.max(128, walletLabel.length * 8 + 40);
    const walletRight = layout.width - layout.margin - muteSize - 8;
    const walletCenterX = walletRight - walletWidth / 2;

    const walletSurface = this.add.graphics();
    drawCraftedSurface(walletSurface, walletCenterX, walletCenterY, walletWidth, layout.walletHeight, {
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

    // Persistent best-run badge: a visible target that invites one more run.
    const record = this.saveSystem.getRecord();
    if (record.runs > 0 && layout.width >= 620) {
      const recordSurface = this.add.graphics();
      const recordWidth = Math.min(260, Math.max(190, layout.width * 0.24));
      drawCraftedSurface(
        recordSurface,
        layout.margin + recordWidth / 2,
        walletCenterY,
        recordWidth,
        layout.walletHeight,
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

    // Permanent Crono-Maestro emblem earned at Overload wave 10.
    if (this.saveSystem.hasChronoMasterEmblem() && layout.width >= 620) {
      const emblemW = Math.min(214, Math.max(176, layout.width * 0.2));
      const emblemH = 22;
      const emblemX = walletCenterX;
      const emblemY = walletCenterY + layout.walletHeight / 2 + 14;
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
          fontSize: '10px',
          fontStyle: '700',
          color: UI_THEME.goldBrightHex,
          resolution: dpr,
        })
        .setOrigin(0.5);
      this.container.add([emblemBg, emblemText]);
    }

    // Header block (Display font + signature bronze divider cleanly separated between title and subtitle)
    const headerGroup = this.add.container(0, 0);
    const titleText = this.add
      .text(cx, layout.titleY, 'Proyecto Vampire', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: `${layout.titleFontSize}px`,
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        resolution: dpr,
      })
      .setOrigin(0.5);
    headerGroup.add(titleText);

    if (layout.dividerY !== null) {
      const dividerHalfW = layout.width < 580 ? 84 : 128;
      headerGroup.add(drawBronzeDivider(this, cx, layout.dividerY, dividerHalfW, 0.72));
    }

    if (layout.subtitleY !== null) {
      const subtitleText = this.add
        .text(cx, layout.subtitleY, 'Supervivencia a través de las eras', {
          fontFamily: UI_FONTS.BODY,
          fontSize: layout.width < 580 ? '12px' : '14px',
          fontStyle: '400',
          color: UI_THEME.textSecondary,
          resolution: dpr,
        })
        .setOrigin(0.5);
      headerGroup.add(subtitleText);
    }
    this.container.add(headerGroup);

    // Primary crafted Play CTA with the settings entry beside it.
    const settingsW = layout.isVeryShort ? 100 : 118;
    const rowGap = 10;
    const playW = Math.min(
      layout.playW,
      Math.max(170, layout.width - layout.margin * 2 - settingsW - rowGap),
    );
    const rowW = playW + rowGap + settingsW;
    const playX = cx - rowW / 2 + playW / 2;
    const settingsX = cx + rowW / 2 - settingsW / 2;

    const playButton = createCraftedButton(this, {
      x: playX,
      y: layout.playY,
      width: playW,
      height: layout.playH,
      label: 'Jugar',
      variant: 'primary',
      fontSize: layout.isVeryShort ? 15 : layout.isShort ? 17 : 19,
      radius: 8,
      onClick: () => this.tryStartRun(),
    });
    const settingsButton = createCraftedButton(this, {
      x: settingsX,
      y: layout.playY,
      width: settingsW,
      height: layout.playH,
      label: 'Ajustes',
      variant: 'secondary',
      fontSize: layout.isVeryShort ? 12 : 13,
      radius: 8,
      onClick: () => this.openSettingsModal(),
    });
    this.container.add([playButton, settingsButton]);

    // Character selector: three archetypes with persistent unlocks.
    const selectorW = Math.min(layout.width - layout.margin * 2, 560);
    const charW =
      (selectorW - layout.characterGap * (charactersData.length - 1)) / charactersData.length;
    const selectorStartX =
      cx - (charW * charactersData.length + layout.characterGap * (charactersData.length - 1)) / 2 +
      charW / 2;
    for (let i = 0; i < charactersData.length; i += 1) {
      const button = this.createCharacterButton(
        selectorStartX + i * (charW + layout.characterGap),
        layout.characterY,
        charW,
        layout.characterH,
        charactersData[i],
      );
      this.container.add(button);
    }

    const shopSpanW =
      layout.cols === 1
        ? layout.cardW
        : layout.cols * layout.cardW + (layout.cols - 1) * layout.gapX;
    const shopHeader = this.add
      .text(cx, layout.shopHeaderY, 'Forja permanente', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: layout.isVeryShort ? '13px' : layout.isShort ? '14px' : '15px',
        fontStyle: '600',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const headerBandRules = this.add.graphics();
    const textHalfW = Math.ceil(shopHeader.width * 0.5) + 16;
    const rowLeft = cx - shopSpanW * 0.5;
    const rowRight = cx + shopSpanW * 0.5;
    if (cx - textHalfW - rowLeft > 24) {
      headerBandRules.lineStyle(1, UI_THEME.bronze, 0.35);
      headerBandRules.lineBetween(rowLeft, layout.shopHeaderY, cx - textHalfW, layout.shopHeaderY);
      headerBandRules.lineBetween(cx + textHalfW, layout.shopHeaderY, rowRight, layout.shopHeaderY);
    }
    this.container.add([headerBandRules, shopHeader]);

    // Permanent shop cards
    const cardContainers: Phaser.GameObjects.Container[] = [];
    if (layout.cols === 1) {
      for (let i = 0; i < upgrades.length; i += 1) {
        const cardY = layout.cardsStartY + layout.cardH / 2 + i * (layout.cardH + layout.gapY);
        const card = this.createCompactShopCard(cx, cardY, layout.cardW, layout.cardH, upgrades[i]);
        cardContainers.push(card);
        this.container.add(card);
      }
    } else {
      for (let row = 0; row < layout.rows; row += 1) {
        const startIdx = row * layout.cols;
        const itemsInRow = Math.min(layout.cols, upgrades.length - startIdx);
        const rowTotalW = itemsInRow * layout.cardW + (itemsInRow - 1) * layout.gapX;
        const rowStartX = cx - rowTotalW / 2 + layout.cardW / 2;
        const rowY = layout.cardsStartY + layout.cardH / 2 + row * (layout.cardH + layout.gapY);

        for (let c = 0; c < itemsInRow; c += 1) {
          const upgrade = upgrades[startIdx + c];
          const cardX = rowStartX + c * (layout.cardW + layout.gapX);
          const card = this.createDesktopShopCard(
            cardX,
            rowY,
            layout.cardW,
            layout.cardH,
            upgrade,
          );
          cardContainers.push(card);
          this.container.add(card);
        }
      }
    }

    if (this.animateOnNextRebuild) {
      this.animateOnNextRebuild = false;
      animateStaggeredEntrance(this, [playButton], 0, 40, 0, 180, 0.96);
      animateStaggeredEntrance(this, cardContainers, 30, 35, 0, 180, 0.96);
    }
  }

  private createCharacterButton(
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
    const container = this.add.container(x, y);
    const surface = this.add.graphics();
    const dpr = getRenderDpr();

    const paint = (hovered: boolean): void => {
      drawCraftedSurface(surface, 0, 0, width, height, {
        fillColor: selected ? UI_THEME.raisedBg : UI_THEME.cardBg,
        strokeColor: selected ? accent : hovered && unlocked ? UI_THEME.bronze : UI_THEME.textPrimaryNum,
        strokeAlpha: selected ? 0.9 : hovered && unlocked ? 0.5 : 0.12,
        strokeWidth: selected ? 1.6 : 1,
        radius: 9,
        topHighlightAlpha: selected ? 0.14 : 0.05,
      });
      surface.fillStyle(accent, unlocked ? (selected ? 0.95 : 0.6) : 0.28);
      surface.fillRoundedRect(-width / 2 + 1, -height / 2 + 8, 3, height - 16, 2);
    };
    paint(false);

    const name = this.add
      .text(0, unlocked ? -5 : -6, character.name, {
        fontFamily: UI_FONTS.BODY,
        fontSize: width < 130 ? '10px' : '11px',
        fontStyle: selected ? '700' : '600',
        color: unlocked ? UI_THEME.textPrimary : UI_THEME.textMuted,
        align: 'center',
        wordWrap: { width: width - 12 },
        resolution: dpr,
      })
      .setOrigin(0.5);

    const statusLabel = !unlocked
      ? character.unlock.kind === 'coinsOrEra'
        ? `${character.unlock.cost ?? 300} monedas`
        : 'Jefe final / Oleada 3'
      : selected
        ? 'SELECCIONADO'
        : 'Toca para elegir';
    const status = this.add
      .text(0, height / 2 - 9, statusLabel, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '8px',
        fontStyle: '600',
        color: selected ? character.tintColor : unlocked ? UI_THEME.textSecondary : UI_THEME.bronzeHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const hit = this.add.zone(0, 0, width, height).setInteractive({ useHandCursor: unlocked });
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => paint(true));
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => paint(false));
    hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      this.audioSystem?.unlock();
      if (save.setSelectedCharacter(character.id)) {
        this.audioSystem?.playGemPickup();
        this.rebuildLayout();
        return;
      }
      if (
        character.unlock.kind === 'coinsOrEra' &&
        save.unlockCharacterWithCoins(character.id, character.unlock.cost ?? 300) &&
        save.setSelectedCharacter(character.id)
      ) {
        this.audioSystem?.playLevelUp();
        this.rebuildLayout();
      }
    });

    container.add([surface, name, status, hit]);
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
    const padX = narrowCard ? 10 : 20;
    const padY = compactHeight ? 8 : 16;
    const medallionSize = compactHeight || narrowCard ? 24 : 38;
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

    if (showDescription) {
      const descText = this.add
        .text(-width / 2 + padX, nextY + 20, upgrade.description, {
          fontFamily: UI_FONTS.BODY,
          fontSize: '12px',
          lineSpacing: 3,
          color: UI_THEME.textMuted,
          wordWrap: { width: width - padX * 2 },
          resolution: textResolution,
        })
        .setOrigin(0, 0);
      children.push(descText);
    }

    const btnW = width - padX * 2;
    const btnH = height < 96 ? 24 : height >= 164 ? 36 : 30;
    const btnBottomMargin = compactHeight ? 8 : 14;
    const btnY = height / 2 - (btnH / 2 + btnBottomMargin);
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

  private drawBackgroundGrid(width: number, height: number): void {
    if (!this.gridGraphics) {
      return;
    }
    this.gridGraphics.clear();
    const cell = gameConfig.world.gridCellSize;
    this.gridGraphics.lineStyle(1, 0x2c241b, 0.28);

    for (let x = 0; x <= width; x += cell) {
      this.gridGraphics.lineBetween(x, 0, x, height);
    }
    for (let y = 0; y <= height; y += cell) {
      this.gridGraphics.lineBetween(0, y, width, y);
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

    this.gridGraphics?.destroy();
    this.gridGraphics = undefined;
    this.container?.removeAll(true);
  }
}
