import Phaser from 'phaser';
import {
  arcanasData,
  fusionsData,
  gameConfig,
  parseHexColor,
  resolveSpriteVisual,
  upgradesData,
  weaponsConfig,
} from '../config';
import { GAME_EVENTS, REGISTRY_KEYS, SCENE_KEYS } from '../core/constants';
import { MAX_WEAPON_LEVEL, type GameState } from '../core/GameState';
import { clamp, computeJoystickOutput } from '../core/math';
import type {
  ActiveBossSnapshot,
  ArcanaConfig,
  ArcanaEffectId,
  ChestKind,
  EraConfig,
  RandomEventKind,
  RandomEventStartedPayload,
  UpgradeConfig,
  UserSettings,
  Vec2,
  VirtualJoystickState,
} from '../core/types';
import type { AudioSystem } from '../systems/AudioSystem';
import type { EraStatusSnapshot } from '../systems/EraSystem';
import type { SaveSystem } from '../systems/SaveSystem';
import type { DebugPanel } from '../ui/DebugPanel';
import { LegendaryCardAura } from '../ui/LegendaryCardAura';
import {
  createArcanaMedallion,
  createCataclysmIcon,
  createUpgradeMedallion,
  createWeaponMedallion,
  paintCataclysmIcon,
  type UpgradeStatIcon,
  type WeaponEmblemId,
} from '../ui/UpgradeIcons';
import { SettingsModal } from '../ui/SettingsModal';
import {
  animateStaggeredEntrance,
  createCraftedButton,
  createSpeakerToggle,
  drawBronzeDivider,
  drawCraftedSurface,
  getLogicalViewport,
  getRenderDpr,
  syncUiCameraForDpr,
  UI_EASE,
  UI_FONTS,
  UI_THEME,
} from '../ui/theme';

type ActiveModal = 'none' | 'pause' | 'levelup' | 'chest' | 'arcana' | 'victory';

const MODAL_SAFETY_LOCK_MS = 400;
const DAMAGE_FLASH_DURATION_MS = 240;
const CHEST_SEQUENCE_DURATION_MS = 900;
const CHEST_BURST_MS = 580;
const CHEST_SPARK_COUNT = 24;
const CHEST_SPARK_TINTS = [0xfef08a, 0xefc368, 0xdba646, 0xffffff] as const;

/** Short tactical readout shown under each event banner title. */
const EVENT_SUBTITLES: Record<RandomEventKind, string> = {
  swarm: 'El enjambre te rodea',
  elite_squad: 'Objetivos de élite en campo',
  firing_line: 'Fuego nutrido en línea',
  golden_horde: 'Oro y muerte en masa',
};

/** Map from card stat to the vector emblem drawn inside the level-up medallion. */
const WEAPON_VECTOR_EMBLEMS: Partial<Record<string, WeaponEmblemId>> = {
  flint_spear: 'flint_spear',
  arrow_rain: 'arrow_rain',
  micro_missiles: 'micro_missiles',
  orbit_stone: 'orbit_stone',
};

const UPGRADE_STAT_ICONS: Partial<Record<UpgradeConfig['stat'], UpgradeStatIcon>> = {
  damage: 'damage',
  fireRate: 'fireRate',
  moveSpeed: 'moveSpeed',
  magnetRadius: 'magnetRadius',
  maxHp: 'maxHp',
  heal: 'heal',
  coins: 'coins',
  pierce: 'pierce',
  extraProjectile: 'projectiles',
  extraOrbitStone: 'orbitStones',
};

interface ModalKeys {
  esc: Phaser.Input.Keyboard.Key;
  p: Phaser.Input.Keyboard.Key;
  m: Phaser.Input.Keyboard.Key;
  w: Phaser.Input.Keyboard.Key;
  s: Phaser.Input.Keyboard.Key;
  a: Phaser.Input.Keyboard.Key;
  d: Phaser.Input.Keyboard.Key;
  up: Phaser.Input.Keyboard.Key;
  down: Phaser.Input.Keyboard.Key;
  left: Phaser.Input.Keyboard.Key;
  right: Phaser.Input.Keyboard.Key;
  enter: Phaser.Input.Keyboard.Key;
  space: Phaser.Input.Keyboard.Key;
  one: Phaser.Input.Keyboard.Key;
  two: Phaser.Input.Keyboard.Key;
  three: Phaser.Input.Keyboard.Key;
  numOne: Phaser.Input.Keyboard.Key;
  numTwo: Phaser.Input.Keyboard.Key;
  numThree: Phaser.Input.Keyboard.Key;
  e: Phaser.Input.Keyboard.Key;
  r: Phaser.Input.Keyboard.Key;
  x: Phaser.Input.Keyboard.Key;
  b: Phaser.Input.Keyboard.Key;
}

interface LevelUpCardVisual {
  container: Phaser.GameObjects.Container;
  paint: (focused: boolean) => void;
  scaleTween?: Phaser.Tweens.Tween;
  legendaryAura?: LegendaryCardAura;
}

/** Weapon evolution recipe shown at the bottom of cards and in the arsenal. */
interface FusionGuideInfo {
  partnerId: string;
  partnerName: string;
  fusionName: string;
  ready: boolean;
}

interface ChestSequenceSpark {
  sprite: Phaser.GameObjects.Sprite;
  vx: number;
  vy: number;
  spin: number;
  lifeMs: number;
  maxLifeMs: number;
  baseSize: number;
}

interface ChestSequenceState {
  container: Phaser.GameObjects.Container;
  chestSprite: Phaser.GameObjects.Sprite;
  haloGlow: Phaser.GameObjects.Arc;
  flashRing: Phaser.GameObjects.Arc;
  flashBackdrop: Phaser.GameObjects.Rectangle;
  sparks: ChestSequenceSpark[];
  elapsedMs: number;
  durationMs: number;
  burstTriggered: boolean;
  baseX: number;
  baseY: number;
  kind: ChestKind;
}

interface PauseOptionVisual {
  container: Phaser.GameObjects.Container;
  action: () => void;
  paint: (focused: boolean) => void;
  scaleTween?: Phaser.Tweens.Tween;
}

export function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * Overlay HUD scene (production) managing the dynamic touch joystick, HUD telemetry,
 * damage edge flash, crafted Pause Menu, and 3-card Level-Up Modal in the
 * Obsidian / Bronze / Evolutionary Gold palette.
 */
export class UIScene extends Phaser.Scene {
  private baseRing?: Phaser.GameObjects.Arc;
  private knobImage?: Phaser.GameObjects.Image;

  private xpBarBg?: Phaser.GameObjects.Rectangle;
  private xpBarFill?: Phaser.GameObjects.Rectangle;
  private xpLabelText?: Phaser.GameObjects.Text;

  private eraClockText?: Phaser.GameObjects.Text;
  private eraBannerText?: Phaser.GameObjects.Text;
  private eraBannerTimerMs = 0;
  private eventBanner?: Phaser.GameObjects.Container;
  private eventBannerTitle?: Phaser.GameObjects.Text;
  private eventBannerSubtitle?: Phaser.GameObjects.Text;
  private eventBannerLine?: Phaser.GameObjects.Rectangle;
  private eventBannerTimerMs = 0;
  private eventBannerExiting = false;
  private frenzyEdgeFlash?: Phaser.GameObjects.Graphics;

  private bossBarBg?: Phaser.GameObjects.Rectangle;
  private bossBarFill?: Phaser.GameObjects.Rectangle;
  private bossBarText?: Phaser.GameObjects.Text;
  private bossGateText?: Phaser.GameObjects.Text;
  private readonly bossBarWidth = 260;

  private fpsText?: Phaser.GameObjects.Text;
  private hpText?: Phaser.GameObjects.Text;
  private enemiesText?: Phaser.GameObjects.Text;
  private coinsText?: Phaser.GameObjects.Text;
  private coordsText?: Phaser.GameObjects.Text;
  private frenzyContainer?: Phaser.GameObjects.Container;
  private frenzyBarFill?: Phaser.GameObjects.Rectangle;
  private frenzyLabelText?: Phaser.GameObjects.Text;
  private readonly frenzyBarWidth = 176;
  private pauseButtonContainer?: Phaser.GameObjects.Container;
  private muteButtonContainer?: Phaser.GameObjects.Container;
  private readonly pauseButtonWidth = 82;
  private readonly topControlHeight = 30;

  private ultimateButton?: Phaser.GameObjects.Container;
  private ultimateRing?: Phaser.GameObjects.Graphics;
  private ultimateGlow?: Phaser.GameObjects.Arc;
  private ultimateHalo?: Phaser.GameObjects.Arc;
  private ultimateIcon?: Phaser.GameObjects.Graphics;
  private ultimateStateText?: Phaser.GameObjects.Text;
  private ultimatePulseTween?: Phaser.Tweens.Tween;
  private ultimateGlowTween?: Phaser.Tweens.Tween;
  private ultimateTutorial?: Phaser.GameObjects.Container;
  private ultimateLightning?: Phaser.GameObjects.Graphics;
  private ultimateArcAccumMs = 0;
  private ultimateWasReady = false;
  private lastUltimateLabelKey = '';
  private readonly ultimateButtonSize = 74;

  private damageVignetteContainer?: Phaser.GameObjects.Container;
  private damageFlashTimerMs = 0;

  private pauseContainer?: Phaser.GameObjects.Container;
  private pauseOptions: PauseOptionVisual[] = [];
  private levelUpContainer?: Phaser.GameObjects.Container;
  private cardVisuals: LevelUpCardVisual[] = [];
  private arcanaContainer?: Phaser.GameObjects.Container;
  private arcanaChoices: ArcanaConfig[] = [];
  private arcanaCardPaints: ((focused: boolean) => void)[] = [];
  private arcanaFocusedIndex = 0;
  private arcanaOrigin: 'start' | 'chest' = 'start';
  private chestSequence?: ChestSequenceState;
  private victoryContainer?: Phaser.GameObjects.Container;

  private debugPanel?: DebugPanel;
  private settingsModal?: SettingsModal;
  private showFps = true;
  private modalKeys?: ModalKeys;
  private activePointerId: number | null = null;
  private originX = 0;
  private originY = 0;
  private fpsAccumulatorMs = 0;
  private activeModal: ActiveModal = 'none';
  private modalOpenedAtMs = 0;
  private focusedCardIndex = 0;
  private focusedPauseIndex = 0;
  private shouldAnimateLevelUp = false;
  private currentUpgradeChoices: UpgradeConfig[] = [];
  private currentRollUsesChestWeights = false;
  private pendingChestPicks = 0;
  private pendingChestTotal = 0;
  private pendingFinalVictory = false;
  private isPlayerDying = false;
  private isShutDown = false;

  private joystickState: VirtualJoystickState = { active: false, x: 0, y: 0 };

  constructor() {
    super(SCENE_KEYS.UI);
  }

  public init(): void {
    this.isShutDown = false;
    this.isPlayerDying = false;
    this.activePointerId = null;
    this.originX = 0;
    this.originY = 0;
    this.fpsAccumulatorMs = gameConfig.ui.fpsUpdateIntervalMs;
    this.activeModal = 'none';
    this.modalOpenedAtMs = 0;
    this.focusedCardIndex = 0;
    this.focusedPauseIndex = 0;
    this.pauseOptions = [];
    this.shouldAnimateLevelUp = false;
    this.eraBannerTimerMs = 0;
    this.eventBannerTimerMs = 0;
    this.damageFlashTimerMs = 0;
    this.currentUpgradeChoices = [];
    this.currentRollUsesChestWeights = false;
    this.pendingChestPicks = 0;
    this.pendingChestTotal = 0;
    this.pendingFinalVictory = false;
    this.cardVisuals = [];
    this.arcanaChoices = [];
    this.arcanaCardPaints = [];
    this.arcanaFocusedIndex = 0;
    this.chestSequence = undefined;
    this.victoryContainer = undefined;
    this.debugPanel = undefined;
    this.joystickState = { active: false, x: 0, y: 0 };
    this.ultimateButton = undefined;
    this.ultimateRing = undefined;
    this.ultimateGlow = undefined;
    this.ultimateHalo = undefined;
    this.ultimateIcon = undefined;
    this.ultimateStateText = undefined;
    this.ultimatePulseTween = undefined;
    this.ultimateGlowTween = undefined;
    this.ultimateTutorial = undefined;
    this.ultimateLightning = undefined;
    this.ultimateArcAccumMs = 0;
    this.ultimateWasReady = false;
    this.lastUltimateLabelKey = '';
    this.settingsModal = undefined;
    this.showFps = true;
  }

  public create(): void {
    this.cameras.main.setAlpha(1);
    syncUiCameraForDpr(this);
    this.createDamageVignette();
    this.createJoystickVisuals();
    this.createXpBar();
    this.createEraHud();
    this.createHudText();
    this.createTopRightControls();
    this.createUltimateButton();
    this.createPauseMenu();
    this.createLevelUpModalContainer();
    this.createArcanaModalContainer();

    this.registry.set(REGISTRY_KEYS.VIRTUAL_JOYSTICK, this.joystickState);

    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onPointerDown, this);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, this.onPointerMove, this);
    this.input.on(Phaser.Input.Events.POINTER_UP, this.onPointerUp, this);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onPointerUp, this);
    this.input.on(Phaser.Input.Events.GAME_OUT, this.resetJoystick, this);
    this.game.events.on(Phaser.Core.Events.BLUR, this.resetJoystick, this);
    this.game.events.on(GAME_EVENTS.RESET_INPUTS, this.resetJoystick, this);
    this.game.events.on(GAME_EVENTS.REQUEST_PAUSE, this.onRequestPause, this);
    this.game.events.on(GAME_EVENTS.PLAYER_DAMAGED, this.onPlayerDamaged, this);
    this.game.events.on(GAME_EVENTS.PLAYER_DYING, this.onPlayerDying, this);
    this.game.events.on(GAME_EVENTS.LEVEL_UP, this.onLevelUpTriggered, this);
    this.game.events.on(GAME_EVENTS.CHEST_OPENED, this.onChestOpened, this);
    this.game.events.on(GAME_EVENTS.ERA_CHANGED, this.onEraChanged, this);
    this.game.events.on(GAME_EVENTS.BOSS_SPAWNED, this.onBossSpawned, this);
    this.game.events.on(GAME_EVENTS.MINI_BOSS_SPAWNED, this.onMiniBossSpawned, this);
    this.game.events.on(GAME_EVENTS.EVENT_WAVE_STARTED, this.onEventWaveStarted, this);
    this.game.events.on(GAME_EVENTS.ENDLESS_WAVE_STARTED, this.onEndlessWaveStarted, this);
    this.game.events.on(GAME_EVENTS.WEAPON_FUSED, this.onWeaponFused, this);
    this.game.events.on(GAME_EVENTS.ULTIMATE_FIRED, this.onUltimateFired, this);
    this.game.events.on(GAME_EVENTS.SETTINGS_CHANGED, this.onSettingsChanged, this);
    this.game.events.on(GAME_EVENTS.FRENZY_ACTIVATED, this.flashFrenzyEdges, this);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);

    this.bindKeyboardShortcuts();

    const initialSettings = this.getSaveSystem()?.getSettings();
    if (initialSettings) {
      this.showFps = initialSettings.showFps;
      this.fpsText?.setVisible(this.showFps);
      this.getAudioSystem()?.setVolumes(
        initialSettings.musicVolume,
        initialSettings.sfxVolume,
      );
    }
    this.syncDebugPanel();

    // The first Pact is chosen right after pressing Play, before the era clock
    // has meaningfully advanced, so every run opens with a build decision.
    this.time.delayedCall(650, () => this.maybeOpenStartingArcana());

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.onShutdown, this);
  }

  public update(_time: number, delta: number): void {
    const dtMs = Math.min(delta, 50);
    const dtSeconds = dtMs / 1000;
    if (this.activeModal === 'chest') {
      this.updateChestSequence(dtMs, dtSeconds);
    } else if (this.activeModal === 'levelup') {
      for (let i = 0; i < this.cardVisuals.length; i += 1) {
        this.cardVisuals[i].legendaryAura?.update(dtSeconds);
      }
    }

    const activeEnemies =
      (this.registry.get(REGISTRY_KEYS.ACTIVE_ENEMIES) as number | undefined) ?? 0;
    this.enemiesText?.setText(`Enemigos: ${activeEnemies}`);

    this.updateProgressionHud();
    this.updateUltimateHud();
    this.updateUltimateLightning(dtMs);
    this.updateEraHud(delta);
    this.updateDamageVignette(delta);
    this.debugPanel?.update();

    this.fpsAccumulatorMs += delta;
    if (this.fpsAccumulatorMs < gameConfig.ui.fpsUpdateIntervalMs) {
      return;
    }
    this.fpsAccumulatorMs = 0;

    if (this.fpsText && this.showFps) {
      const fps = Math.round(this.game.loop.actualFps);
      this.fpsText.setText(`${fps} FPS`);
      this.fpsText.setColor(this.getFpsColor(fps));
    }

    if (this.coordsText) {
      const pos = this.registry.get(REGISTRY_KEYS.PLAYER_POSITION) as Vec2 | undefined;
      if (pos) {
        this.coordsText.setText(`Pos ${Math.round(pos.x)}, ${Math.round(pos.y)}`);
      }
    }
  }

  private getGameState(): GameState | undefined {
    return this.registry.get(REGISTRY_KEYS.GAME_STATE) as GameState | undefined;
  }

  private getEraStatus(): EraStatusSnapshot | undefined {
    return this.registry.get(REGISTRY_KEYS.ERA_STATUS) as EraStatusSnapshot | undefined;
  }

  private createDamageVignette(): void {
    this.damageVignetteContainer = this.add
      .container(0, 0)
      .setDepth(195)
      .setAlpha(0)
      .setVisible(false);
    this.rebuildDamageVignetteLayout();
  }

  private rebuildDamageVignetteLayout(): void {
    if (!this.damageVignetteContainer) {
      return;
    }
    this.damageVignetteContainer.removeAll(true);

    const { width, height } = getLogicalViewport(this.scale);
    const outer = 22;
    const inner = 26;
    const insetWidthOuter = Math.max(0, width - outer * 2);
    const insetHeightOuter = Math.max(0, height - outer * 2);
    const insetHeightInner = Math.max(0, height - (outer + inner) * 2);

    const strips: Phaser.GameObjects.Rectangle[] = [
      this.add.rectangle(0, 0, width, outer, 0xd9534f, 0.56).setOrigin(0, 0),
      this.add.rectangle(0, height - outer, width, outer, 0xd9534f, 0.56).setOrigin(0, 0),
      this.add.rectangle(0, outer, outer, insetHeightOuter, 0xd9534f, 0.56).setOrigin(0, 0),
      this.add
        .rectangle(width - outer, outer, outer, insetHeightOuter, 0xd9534f, 0.56)
        .setOrigin(0, 0),
      this.add.rectangle(outer, outer, insetWidthOuter, inner, 0xb83834, 0.24).setOrigin(0, 0),
      this.add
        .rectangle(outer, height - outer - inner, insetWidthOuter, inner, 0xb83834, 0.24)
        .setOrigin(0, 0),
      this.add
        .rectangle(outer, outer + inner, inner, insetHeightInner, 0xb83834, 0.24)
        .setOrigin(0, 0),
      this.add
        .rectangle(width - outer - inner, outer + inner, inner, insetHeightInner, 0xb83834, 0.24)
        .setOrigin(0, 0),
    ];

    this.damageVignetteContainer.add(strips);
  }

  private onPlayerDamaged(): void {
    this.damageFlashTimerMs = DAMAGE_FLASH_DURATION_MS;
    this.damageVignetteContainer?.setAlpha(1).setVisible(true);
  }

  private onPlayerDying(): void {
    this.isPlayerDying = true;
    this.hideUltimateTutorial(false);
    this.clearModalsAndInputs();
    this.debugPanel?.destroy();
    this.debugPanel = undefined;
    this.tweens.add({
      targets: this.cameras.main,
      alpha: 0,
      duration: 300,
      ease: UI_EASE,
    });
  }

  private updateDamageVignette(deltaMs: number): void {
    if (this.damageFlashTimerMs <= 0 || !this.damageVignetteContainer) {
      return;
    }
    this.damageFlashTimerMs = Math.max(0, this.damageFlashTimerMs - deltaMs);
    const ratio = this.damageFlashTimerMs / DAMAGE_FLASH_DURATION_MS;
    this.damageVignetteContainer.setAlpha(ratio * ratio);
    if (this.damageFlashTimerMs <= 0) {
      this.damageVignetteContainer.setVisible(false);
    }
  }

  private createJoystickVisuals(): void {
    const {
      baseRadius,
      knobRadius,
      baseColor,
      baseAlpha,
      strokeColor,
      strokeAlpha,
      knobColor,
      knobAlpha,
    } = gameConfig.joystick;

    this.baseRing = this.add
      .circle(0, 0, baseRadius, parseHexColor(baseColor), baseAlpha)
      .setStrokeStyle(2, parseHexColor(strokeColor), strokeAlpha)
      .setDepth(100)
      .setVisible(false);

    this.knobImage = this.add
      .image(0, 0, gameConfig.textures.circleKey)
      .setDisplaySize(knobRadius * 2, knobRadius * 2)
      .setTint(parseHexColor(knobColor))
      .setAlpha(knobAlpha)
      .setDepth(101)
      .setVisible(false);
  }

  private createXpBar(): void {
    const { width, dpr } = getLogicalViewport(this.scale);
    const barHeight = gameConfig.ui.xpBarHeight;

    this.xpBarBg = this.add
      .rectangle(0, 0, width, barHeight, UI_THEME.voidBg, 0.94)
      .setOrigin(0, 0)
      .setStrokeStyle(1, UI_THEME.bronze, 0.4)
      .setDepth(210);

    this.xpBarFill = this.add
      .rectangle(0, 0, 0, barHeight, UI_THEME.gold, 1)
      .setOrigin(0, 0)
      .setDepth(211);

    this.xpLabelText = this.add
      .text(width / 2, barHeight / 2, 'Nv. 1 • 0 / 7 XP', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        stroke: UI_THEME.voidBgHex,
        strokeThickness: 3,
        resolution: dpr,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(212);
  }

  private createEraHud(): void {
    const { width, dpr } = getLogicalViewport(this.scale);
    const topOffset = gameConfig.ui.xpBarHeight + 10;
    const centerX = width / 2;

    this.eraClockText = this.add
      .text(centerX, topOffset, 'Era de Piedra • 00:00 / 15:00', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '13px',
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        backgroundColor: 'rgba(18, 16, 14, 0.82)',
        padding: { x: 12, y: 5 },
        resolution: dpr,
      })
      .setOrigin(0.5, 0)
      .setDepth(200);

    this.eraBannerText = this.add
      .text(centerX, topOffset + 62, '', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: '20px',
        fontStyle: '600',
        color: UI_THEME.goldBrightHex,
        backgroundColor: 'rgba(18, 16, 14, 0.9)',
        padding: { x: 16, y: 8 },
        resolution: dpr,
      })
      .setOrigin(0.5, 0)
      .setDepth(205)
      .setVisible(false);

    // Tactical event banner: forged plate in the upper third, clear of the hero.
    const bannerWidth = Math.min(420, width - 48);
    this.eventBanner = this.add
      .container(centerX, topOffset + 104)
      .setDepth(205)
      .setVisible(false)
      .setAlpha(0);

    const plate = this.add.graphics();
    plate.fillStyle(0x0d0b09, 0.92);
    plate.fillRoundedRect(-bannerWidth / 2, -32, bannerWidth, 64, 9);
    plate.lineStyle(1.5, UI_THEME.bronze, 0.85);
    plate.strokeRoundedRect(-bannerWidth / 2, -32, bannerWidth, 64, 9);
    plate.fillStyle(UI_THEME.gold, 0.8);
    plate.fillTriangle(-bannerWidth / 2, -32, -bannerWidth / 2 - 16, -12, -bannerWidth / 2, 0);
    plate.fillTriangle(bannerWidth / 2, -32, bannerWidth / 2 + 16, -12, bannerWidth / 2, 0);

    this.eventBannerTitle = this.add
      .text(0, -13, '', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: '18px',
        fontStyle: '600',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    this.eventBannerSubtitle = this.add
      .text(0, 12, '', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '600',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const track = this.add.rectangle(0, 28, bannerWidth - 40, 2, 0x3a2f22, 0.9);
    this.eventBannerLine = this.add
      .rectangle(0, 28, bannerWidth - 40, 2, UI_THEME.gold, 1)
      .setScale(0, 1);
    const ruby = this.add.rectangle(0, 28, 7, 7, 0xdc2626, 1).setAngle(45);
    this.eventBanner.add([
      plate,
      this.eventBannerTitle,
      this.eventBannerSubtitle,
      track,
      this.eventBannerLine,
      ruby,
    ]);

    const bossY = topOffset + 38;
    const barW = Math.min(this.bossBarWidth, Math.max(160, width - 200));
    this.bossBarBg = this.add
      .rectangle(centerX, bossY, barW, 14, UI_THEME.voidBg, 0.92)
      .setOrigin(0.5, 0)
      .setStrokeStyle(1, UI_THEME.negative, 0.7)
      .setDepth(200)
      .setVisible(false);

    this.bossBarFill = this.add
      .rectangle(centerX - barW / 2, bossY, barW, 14, UI_THEME.negative, 1)
      .setOrigin(0, 0)
      .setDepth(201)
      .setVisible(false);

    this.bossBarText = this.add
      .text(centerX, bossY + 7, '', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        stroke: UI_THEME.voidBgHex,
        strokeThickness: 3,
        resolution: dpr,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(202)
      .setVisible(false);

    this.bossGateText = this.add
      .text(centerX, topOffset + 112, 'DERROTA AL JEFE', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '12px',
        fontStyle: '700',
        color: UI_THEME.negativeHex,
        backgroundColor: 'rgba(18, 16, 14, 0.88)',
        padding: { x: 12, y: 4 },
        resolution: dpr,
      })
      .setOrigin(0.5, 0)
      .setDepth(206)
      .setVisible(false);
  }

  private createHudText(): void {
    const margin = gameConfig.ui.hudMargin;
    const topOffset = gameConfig.ui.xpBarHeight + 10;
    const dpr = getRenderDpr();

    this.fpsText = this.add
      .text(margin, topOffset, '-- FPS', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '13px',
        fontStyle: '600',
        color: UI_THEME.positiveHex,
        backgroundColor: 'rgba(18, 16, 14, 0.82)',
        padding: { x: 8, y: 4 },
        resolution: dpr,
      })
      .setDepth(200);

    this.hpText = this.add
      .text(margin, topOffset + 28, 'HP 100 / 100', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '13px',
        fontStyle: '600',
        color: UI_THEME.positiveHex,
        backgroundColor: 'rgba(18, 16, 14, 0.82)',
        padding: { x: 8, y: 4 },
        resolution: dpr,
      })
      .setDepth(200);

    this.enemiesText = this.add
      .text(margin, topOffset + 56, 'Enemigos: 0', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '12px',
        fontStyle: '500',
        color: UI_THEME.textSecondary,
        backgroundColor: 'rgba(18, 16, 14, 0.82)',
        padding: { x: 8, y: 4 },
        resolution: dpr,
      })
      .setDepth(200);

    this.coinsText = this.add
      .text(margin, topOffset + 84, 'Monedas: 0', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '12px',
        fontStyle: '600',
        color: UI_THEME.goldBrightHex,
        backgroundColor: 'rgba(18, 16, 14, 0.82)',
        padding: { x: 8, y: 4 },
        resolution: dpr,
      })
      .setDepth(200);

    this.coordsText = this.add
      .text(margin, topOffset + 112, 'Pos 0, 0', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        color: UI_THEME.textMuted,
        backgroundColor: 'rgba(18, 16, 14, 0.7)',
        padding: { x: 8, y: 3 },
        resolution: dpr,
      })
      .setDepth(200);

    const frenzyW = this.frenzyBarWidth;
    const frenzyH = 24;
    this.frenzyContainer = this.add
      .container(margin + frenzyW / 2, topOffset + 150)
      .setDepth(200)
      .setVisible(false);

    const frenzyBg = this.add.graphics();
    drawCraftedSurface(frenzyBg, 0, 0, frenzyW, frenzyH, {
      fillColor: UI_THEME.cardBg,
      fillAlpha: 0.9,
      strokeColor: UI_THEME.gold,
      strokeAlpha: 0.7,
      strokeWidth: 1,
      radius: 6,
      topHighlightAlpha: 0.08,
    });

    const frenzyTrack = this.add
      .rectangle(-frenzyW / 2 + 4, 0, frenzyW - 8, frenzyH - 6, UI_THEME.voidBg, 0.72)
      .setOrigin(0, 0.5);

    this.frenzyBarFill = this.add
      .rectangle(-frenzyW / 2 + 4, 0, frenzyW - 8, frenzyH - 6, 0xd97706, 0.48)
      .setOrigin(0, 0.5);

    this.frenzyLabelText = this.add
      .text(0, 0, 'Frenesí +50% · 8.0s', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '600',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    this.frenzyContainer.add([frenzyBg, frenzyTrack, this.frenzyBarFill, this.frenzyLabelText]);
  }

  private createTopRightControls(): void {
    this.pauseButtonContainer?.destroy();
    this.muteButtonContainer?.destroy();

    const { width } = getLogicalViewport(this.scale);
    const margin = gameConfig.ui.hudMargin;
    const topOffset = gameConfig.ui.xpBarHeight + 10;
    const controlCenterY = topOffset + this.topControlHeight / 2;
    const pauseCenterX = width - margin - this.pauseButtonWidth / 2;

    this.pauseButtonContainer = createCraftedButton(this, {
      x: pauseCenterX,
      y: controlCenterY,
      width: this.pauseButtonWidth,
      height: this.topControlHeight,
      label: 'Pausa',
      variant: 'secondary',
      fontSize: 13,
      radius: 8,
      onClick: () => this.togglePauseMenu(),
    }).setDepth(200);

    const muted = this.getAudioSystem()?.isMuted() ?? false;
    const muteCenterX = width - margin - this.pauseButtonWidth - 8 - this.topControlHeight / 2;
    this.muteButtonContainer = createSpeakerToggle(
      this,
      muteCenterX,
      controlCenterY,
      this.topControlHeight,
      muted,
      () => this.toggleAudioMute(),
    ).setDepth(200);
  }

  private getAudioSystem(): AudioSystem | undefined {
    return this.registry.get(REGISTRY_KEYS.AUDIO_SYSTEM) as AudioSystem | undefined;
  }

  private getSaveSystem(): SaveSystem | undefined {
    return this.registry.get(REGISTRY_KEYS.SAVE_SYSTEM) as SaveSystem | undefined;
  }

  private syncDebugPanel(): void {
    const enabled =
      import.meta.env.DEV || (this.getSaveSystem()?.getSettings().devToolsEnabled ?? false);
    if (!enabled) {
      this.debugPanel?.destroy();
      this.debugPanel = undefined;
      return;
    }
    if (this.debugPanel) {
      return;
    }
    void import('../ui/DebugPanel').then(({ DebugPanel: DevPanel }) => {
      if (this.isShutDown || this.debugPanel || !this.scene.isActive(SCENE_KEYS.UI)) {
        return;
      }
      this.debugPanel = new DevPanel(this);
      const vp = getLogicalViewport(this.scale);
      this.debugPanel.setLayout(vp.width, vp.height);
    });
  }

  private onSettingsChanged(settings: UserSettings): void {
    this.showFps = settings.showFps;
    this.fpsText?.setVisible(settings.showFps);
    this.getAudioSystem()?.setVolumes(settings.musicVolume, settings.sfxVolume);
    this.syncDebugPanel();
  }

  private openSettingsModal(): void {
    const save = this.getSaveSystem();
    if (!save) {
      return;
    }
    this.pauseContainer?.setVisible(false);
    this.settingsModal?.destroy();
    this.settingsModal = new SettingsModal(this, {
      saveSystem: save,
      audioSystem: this.getAudioSystem(),
      depth: 340,
      onClose: () => {
        this.settingsModal = undefined;
        if (this.activeModal === 'pause') {
          this.pauseContainer?.setVisible(true);
        }
      },
      onProgressReset: () => this.createTopRightControls(),
    });
  }

  private toggleAudioMute(): void {
    const audio = this.getAudioSystem();
    if (!audio) {
      return;
    }
    audio.toggleMute();
    this.createTopRightControls();
  }

  /**
   * Bottom-right Cataclismo medallion: a ring that fills with the stored meter,
   * pulses at 100% and can be triggered by pointer, touch or the E key.
   */
  private createUltimateButton(): void {
    this.ultimatePulseTween?.stop();
    this.ultimatePulseTween = undefined;
    this.ultimateGlowTween?.stop();
    this.ultimateGlowTween = undefined;
    this.ultimateTutorial?.destroy();
    this.ultimateTutorial = undefined;
    this.ultimateButton?.destroy();

    const { dpr } = getLogicalViewport(this.scale);
    const size = this.ultimateButtonSize;
    const center = this.getUltimateButtonCenter(size);
    const container = this.add.container(center.x, center.y).setDepth(215);

    const glow = this.add.circle(0, 0, size * 0.62, UI_THEME.gold, 0.1);
    const halo = this.add
      .circle(0, 0, size * 0.5, 0x000000, 0)
      .setStrokeStyle(2, 0x8ff5ea, 0.9)
      .setAlpha(0);
    const backdrop = this.add
      .circle(0, 0, size * 0.5, UI_THEME.voidBg, 0.94)
      .setStrokeStyle(1.5, UI_THEME.bronze, 0.75);
    const ring = this.add.graphics();
    // Additive electric mantle drawn only while the Ulti is castable.
    const lightning = this.add
      .graphics()
      .setBlendMode(Phaser.BlendModes.ADD)
      .setVisible(false);

    // Cataclismo crest: core + eight spikes + double shockwave ring.
    const iconSize = size * 0.44;
    const icon = createCataclysmIcon(this, 0, -size * 0.16, iconSize, false, false);

    // One centred state line: charge percentage or remaining cooldown seconds.
    const stateText = this.add
      .text(0, size * 0.17, '0%', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '14px',
        fontStyle: '700',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const keyLabel = this.add
      .text(0, size * 0.32, '[E]', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '700',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const hitZone = this.add
      .zone(0, 0, size, size)
      .setInteractive({ useHandCursor: true });
    hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => this.tryActivateUltimate());

    container.add([glow, halo, backdrop, ring, lightning, icon, stateText, keyLabel, hitZone]);

    this.ultimateButton = container;
    this.ultimateRing = ring;
    this.ultimateGlow = glow;
    this.ultimateHalo = halo;
    this.ultimateLightning = lightning;
    this.ultimateArcAccumMs = 0;
    this.ultimateIcon = icon;
    this.ultimateStateText = stateText;
    this.ultimateWasReady = false;
    this.lastUltimateLabelKey = '';
  }

  /**
   * Bottom-centre anchor for the Cataclismo button with comfortable clearance
   * from the screen edge, leaving its icon, percent and [E] label uncut.
   */
  private getUltimateButtonCenter(size: number): { x: number; y: number } {
    const { width, height } = getLogicalViewport(this.scale);
    const margin = gameConfig.ui.hudMargin;
    return { x: width / 2, y: height - margin - size / 2 - 4 };
  }

  private updateUltimateHud(): void {
    const state = this.getGameState();
    if (!state || !this.ultimateButton) {
      return;
    }

    const percent = Math.round((state.ultimateCharge / state.ultimateMaxCharge) * 100);
    const cooldownSeconds = state.getUltimateCooldownSeconds();
    const cooling = cooldownSeconds > 0;
    const ready = state.canCastUltimate();
    this.ultimateButton.setVisible(!this.isPlayerDying && this.activeModal === 'none');

    // The label must refresh every second while the lockout runs, not only
    // when the charge percentage changes.
    const label = cooling ? `${cooldownSeconds}s` : `${percent}%`;
    const labelKey = `${label}:${ready}`;
    if (labelKey !== this.lastUltimateLabelKey) {
      this.lastUltimateLabelKey = labelKey;
      this.drawUltimateRing(percent / 100, ready, cooling);
      if (this.ultimateIcon) {
        paintCataclysmIcon(
          this.ultimateIcon,
          this.ultimateButtonSize * 0.44,
          ready,
          cooling,
        );
      }
      this.ultimateStateText?.setText(label);
      this.ultimateStateText?.setColor(
        ready
          ? UI_THEME.goldBrightHex
          : cooling
            ? UI_THEME.textMuted
            : UI_THEME.textSecondary,
      );
      this.ultimateGlow?.setFillStyle(
        ready ? UI_THEME.gold : UI_THEME.verdigris,
        ready ? 0.32 : cooling ? 0.05 : 0.1,
      );
    }

    if (ready && !this.ultimateWasReady) {
      this.ultimateWasReady = true;
      this.getAudioSystem()?.playUltiReady();
      this.startUltimateReadyFx();
      if (!this.getSaveSystem()?.hasSeenUltiTutorial()) {
        this.showUltimateTutorial();
      }
    } else if (!ready && this.ultimateWasReady) {
      this.ultimateWasReady = false;
      this.stopUltimateReadyFx();
      this.hideUltimateTutorial(false);
    }
  }

  /** Continuous gold/cyan flash plus the scale pulse while the Ulti is ready. */
  private startUltimateReadyFx(): void {
    this.ultimateArcAccumMs = 0;
    if (this.ultimateLightning) {
      this.ultimateLightning.setVisible(true).setAlpha(1);
      this.drawUltimateLightning();
    }

    this.ultimatePulseTween?.stop();
    this.ultimatePulseTween = this.tweens.add({
      targets: this.ultimateButton,
      scaleX: 1.09,
      scaleY: 1.09,
      duration: 420,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    this.ultimateGlowTween?.stop();
    if (this.ultimateGlow && this.ultimateHalo) {
      this.ultimateGlow.setAlpha(0.2);
      this.ultimateHalo.setAlpha(0.2);
      this.ultimateGlowTween = this.tweens.add({
        targets: [this.ultimateGlow, this.ultimateHalo],
        alpha: 0.7,
        duration: 620,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
    }
  }

  private stopUltimateReadyFx(): void {
    this.ultimatePulseTween?.stop();
    this.ultimatePulseTween = undefined;
    this.ultimateGlowTween?.stop();
    this.ultimateGlowTween = undefined;
    this.ultimateButton?.setScale(1);
    this.ultimateGlow?.setAlpha(1);
    this.ultimateHalo?.setAlpha(0);
    this.ultimateLightning?.clear().setVisible(false);
  }

  /** Redraw cadence for the ready arcs: ~14 Hz is smooth and cheap at 60 FPS. */
  private updateUltimateLightning(dtMs: number): void {
    const g = this.ultimateLightning;
    if (!g || !g.visible || !this.ultimateWasReady) {
      return;
    }
    this.ultimateArcAccumMs += dtMs;
    if (this.ultimateArcAccumMs < 70) {
      return;
    }
    this.ultimateArcAccumMs = 0;
    this.drawUltimateLightning();
  }

  /**
   * Cyan/blue electric mantle around the Cataclismo medallion: a pulsing halo,
   * jagged rim arcs and radiating bolts, all additive and redrawn with fresh
   * random segments so the discharge keeps crackling while the Ulti is ready.
   */
  private drawUltimateLightning(): void {
    const g = this.ultimateLightning;
    if (!g) {
      return;
    }
    const size = this.ultimateButtonSize;
    const rim = size * 0.5;
    const pulse = 0.5 + 0.5 * Math.sin(this.time.now / 190);
    g.clear();

    g.fillStyle(0x1d4ed8, 0.07 + 0.11 * pulse);
    g.fillCircle(0, 0, size * 0.74);
    g.lineStyle(2, 0x38bdf8, 0.22 + 0.35 * pulse);
    g.strokeCircle(0, 0, size * 0.58);

    const strokeBolt = (
      points: Array<{ x: number; y: number }>,
      width: number,
      color: number,
      alpha: number,
    ): void => {
      g.lineStyle(width, color, alpha);
      g.beginPath();
      g.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i += 1) {
        g.lineTo(points[i].x, points[i].y);
      }
      g.strokePath();
    };

    const jaggedBolt = (
      angle: number,
      r0: number,
      r1: number,
      jitter: number,
      segments: number,
    ): Array<{ x: number; y: number }> => {
      const points: Array<{ x: number; y: number }> = [
        { x: Math.cos(angle) * r0, y: Math.sin(angle) * r0 },
      ];
      for (let i = 1; i <= segments; i += 1) {
        const a = angle + (Math.random() - 0.5) * jitter;
        const r = r0 + ((r1 - r0) * i) / segments;
        points.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      }
      return points;
    };

    // Radiating discharges that lash out from the button rim.
    for (let i = 0; i < 9; i += 1) {
      const angle = (i / 9) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const points = jaggedBolt(angle, rim * 0.96, size * (0.62 + Math.random() * 0.24), 0.55, 4);
      strokeBolt(points, 4, 0x1d4ed8, 0.22);
      strokeBolt(points, 1.4, 0xdbeafe, 0.9);
    }

    // Crackling arcs running along the medallion border.
    for (let i = 0; i < 3; i += 1) {
      const start = Math.random() * Math.PI * 2;
      const span = 0.8 + Math.random() * 0.7;
      const points: Array<{ x: number; y: number }> = [];
      for (let s = 0; s <= 10; s += 1) {
        const a = start + (span * s) / 10;
        const r = rim * (1.02 + (Math.random() - 0.5) * 0.1);
        points.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      }
      strokeBolt(points, 4, 0x1d4ed8, 0.2);
      strokeBolt(points, 1.6, 0x7dd3fc, 0.95);
    }
  }

  /** Floating, non-blocking first-time hint anchored above the Ulti button. */
  private showUltimateTutorial(): void {
    if (this.ultimateTutorial) {
      return;
    }
    const { width, dpr } = getLogicalViewport(this.scale);
    const margin = gameConfig.ui.hudMargin;
    const size = this.ultimateButtonSize;
    const boxWidth = Math.min(252, width - margin * 2);
    const boxHeight = 54;
    const buttonCenter = this.getUltimateButtonCenter(size);
    const x = width / 2;
    const y = buttonCenter.y - size / 2 - boxHeight / 2 - 12;

    const container = this.add.container(x, y).setDepth(216).setAlpha(0);
    const bg = this.add
      .rectangle(0, 0, boxWidth, boxHeight, UI_THEME.voidBg, 0.95)
      .setStrokeStyle(1.5, UI_THEME.gold, 0.85);
    const title = this.add
      .text(0, -13, '¡CATACLISMO LISTO!', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: '12px',
        fontStyle: '700',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);
    const body = this.add
      .text(0, 8, 'Pulsa [E] o toca aquí para desatar\nuna onda devastadora', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        color: UI_THEME.textSecondary,
        align: 'center',
        resolution: dpr,
      })
      .setOrigin(0.5);

    container.add([bg, title, body]);
    this.ultimateTutorial = container;
    this.tweens.add({
      targets: container,
      alpha: 1,
      y: y - 6,
      duration: 220,
      ease: 'Quad.easeOut',
    });
  }

  private hideUltimateTutorial(markSeen: boolean): void {
    if (markSeen) {
      this.getSaveSystem()?.markUltiTutorialSeen();
    }
    this.ultimateTutorial?.destroy();
    this.ultimateTutorial = undefined;
  }

  private drawUltimateRing(ratio: number, ready: boolean, dimmed = false): void {
    const ring = this.ultimateRing;
    if (!ring) {
      return;
    }
    ring.clear();
    const radius = this.ultimateButtonSize * 0.42;
    ring.lineStyle(5, UI_THEME.voidBg, 0.95);
    ring.strokeCircle(0, 0, radius);
    if (ratio <= 0) {
      return;
    }
    ring.lineStyle(5, ready ? 0xffe9a8 : 0x8ff5ea, dimmed ? 0.35 : 0.95);
    ring.beginPath();
    const start = -Math.PI / 2;
    ring.arc(0, 0, radius, start, start + Math.PI * 2 * Math.min(1, ratio), false);
    ring.strokePath();
  }

  private tryActivateUltimate(): void {
    if (this.isPlayerDying || this.activeModal !== 'none') {
      return;
    }
    if (!this.getGameState()?.canCastUltimate()) {
      return;
    }
    this.game.events.emit(GAME_EVENTS.ULTIMATE_REQUESTED);
  }

  private onUltimateFired(): void {
    this.stopUltimateReadyFx();
    this.hideUltimateTutorial(true);
    this.ultimateWasReady = false;
    this.lastUltimateLabelKey = '';
    if (!this.ultimateButton) {
      return;
    }
    this.ultimateButton.setScale(1);
    this.tweens.add({
      targets: this.ultimateButton,
      scaleX: 1.16,
      scaleY: 1.16,
      duration: 110,
      yoyo: true,
      ease: 'Quad.easeOut',
      onComplete: () => this.ultimateButton?.setScale(1),
    });
  }

  private createPauseMenu(): void {
    this.pauseContainer = this.add.container(0, 0).setDepth(300).setVisible(false);
    this.rebuildPauseMenuLayout();
  }

  private rebuildPauseMenuLayout(animate = false): void {
    if (!this.pauseContainer) {
      return;
    }
    this.pauseContainer.removeAll(true);
    this.pauseOptions = [];

    const { width, height, dpr } = getLogicalViewport(this.scale);
    // Expanded expedition sheet: 960x660 on desktop, 520x500 on phones.
    const wide = width >= 840 && height >= 620;
    const panelWidth = Math.min(wide ? 960 : 520, width - 16);
    // Taller phone sheet: the pact row and the weapon recipes need the room.
    const panelHeight = Math.min(wide ? 660 : 560, height - 16);
    const compact = !wide;
    const cx = width / 2;
    const cy = height / 2;
    const top = cy - panelHeight / 2;
    const left = cx - panelWidth / 2;
    const pad = wide ? 28 : 16;
    const state = this.getGameState();
    const titleSize = compact ? 22 : 28;

    const backdrop = this.add
      .rectangle(0, 0, width, height, UI_THEME.scrimBg, 0.8)
      .setOrigin(0, 0)
      .setInteractive();

    const panelBg = this.add.graphics();
    drawCraftedSurface(panelBg, cx, cy, panelWidth, panelHeight, {
      fillColor: UI_THEME.cardBg,
      strokeColor: UI_THEME.bronze,
      strokeAlpha: 0.45,
      strokeWidth: 1,
      radius: 16,
      topHighlightAlpha: 0.08,
    });

    // Ornamental double hairline with carved gold corner ticks.
    const frame = this.add.graphics();
    const inset = 7;
    frame.lineStyle(1, UI_THEME.bronze, 0.42);
    frame.strokeRoundedRect(
      left + inset,
      top + inset,
      panelWidth - inset * 2,
      panelHeight - inset * 2,
      12,
    );
    frame.lineStyle(1, UI_THEME.gold, 0.28);
    const corners: Array<[number, number, number, number]> = [
      [left + inset, top + inset, 1, 1],
      [left + panelWidth - inset, top + inset, -1, 1],
      [left + inset, top + panelHeight - inset, 1, -1],
      [left + panelWidth - inset, top + panelHeight - inset, -1, -1],
    ];
    for (let i = 0; i < corners.length; i += 1) {
      const [fx, fy, sx, sy] = corners[i];
      frame.lineBetween(fx, fy, fx + 20 * sx, fy);
      frame.lineBetween(fx, fy, fx, fy + 14 * sy);
    }

    const eyebrow = this.add
      .text(cx, top + (compact ? 20 : 24), 'FICHA DE EXPEDICIÓN', {
        fontFamily: UI_FONTS.BODY,
        fontSize: compact ? '9px' : '10px',
        fontStyle: '700',
        color: UI_THEME.bronzeHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const title = this.add
      .text(cx, top + (compact ? 42 : 50), 'Pausa', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: `${titleSize}px`,
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const divider = drawBronzeDivider(this, cx, top + (compact ? 64 : 74), compact ? 62 : 78, 0.6);

    const hint = this.add
      .text(cx, top + (compact ? 80 : 90), 'W/S o flechas • Enter para confirmar', {
        fontFamily: UI_FONTS.BODY,
        fontSize: compact ? '10px' : '11px',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    // Action rail: stacked on desktop, a single compact row on phones.
    const actionsWidth = wide ? 320 : panelWidth - pad * 2;
    const actionsCenterX = wide ? left + pad + actionsWidth / 2 : cx;
    // Narrow phones wrap the four actions into a 2x2 grid so no label is cut.
    const compactCols = !wide && panelWidth < 440 ? 2 : 4;
    const compactGapX = 8;
    const compactGapY = 8;
    const btnW = wide
      ? actionsWidth
      : Math.floor((actionsWidth - compactGapX * (compactCols - 1)) / compactCols);
    const btnH = wide ? 46 : 36;
    const btnGap = wide ? 58 : 0;
    const firstBtnY = top + (wide ? 170 : 112);
    const optionDefs: Array<{
      y: number;
      label: string;
      variant: 'primary' | 'danger' | 'secondary';
      fontSize: number;
      action: () => void;
    }> = [
      {
        y: firstBtnY,
        label: 'Reanudar',
        variant: 'primary',
        fontSize: 15,
        action: () => this.resumeFromPause(),
      },
      {
        y: firstBtnY + btnGap,
        label: 'Ajustes',
        variant: 'secondary',
        fontSize: 14,
        action: () => this.openSettingsModal(),
      },
      {
        y: firstBtnY + btnGap * 2,
        label: 'Reiniciar partida',
        variant: 'danger',
        fontSize: 14,
        action: () => this.restartGame(),
      },
      {
        y: firstBtnY + btnGap * 3,
        label: 'Menú principal',
        variant: 'secondary',
        fontSize: 14,
        action: () => this.returnToMenu(),
      },
    ];

    const optionContainers: Phaser.GameObjects.Container[] = [];
    const gridW = compactCols * btnW + (compactCols - 1) * compactGapX;
    for (let i = 0; i < optionDefs.length; i += 1) {
      const def = optionDefs[i];
      const col = i % compactCols;
      const row = Math.floor(i / compactCols);
      const option = this.createPauseOptionVisual(
        wide
          ? actionsCenterX
          : cx - gridW / 2 + btnW / 2 + col * (btnW + compactGapX),
        wide ? def.y : firstBtnY + row * (btnH + compactGapY),
        btnW,
        btnH,
        def.label,
        def.variant,
        compact ? 12 : def.fontSize,
        i,
        def.action,
      );
      this.pauseOptions.push(option);
      optionContainers.push(option.container);
    }

    // --- Expedition Sheet blocks: Progreso, Atributos and Arsenal. ---
    const clock = formatClock(state?.elapsedTimeMs ?? 0);
    const level = state?.level ?? 1;
    const kills = state?.kills ?? 0;
    const eraName = state?.currentEraName ?? 'Era de Piedra';
    const damage = state?.statMultipliers.damage ?? 1;
    const cadence = state?.getEffectiveFireRateMultiplier() ?? 1;
    const speed = state?.statMultipliers.moveSpeed ?? 1;
    const magnet = state?.statMultipliers.magnetRadius ?? 1;
    const activeArcana = arcanasData.find((arcana) => state?.arcanas.includes(arcana.effect));
    const pactName = activeArcana?.name ?? 'Sin pacto';

    const weaponRows = (state?.unlockedWeapons ?? []).map((id) => {
      const cfg = weaponsConfig[id];
      const visual = cfg
        ? resolveSpriteVisual(this.textures, cfg.textureKey, cfg.spritePath)
        : undefined;
      const isFusion = fusionsData.some((fusion) => fusion.weaponId === id);
      const vectorEmblem = WEAPON_VECTOR_EMBLEMS[id];
      const weaponLevel = state?.getWeaponLevel(id) ?? 1;
      const recipe = fusionsData.find((fusion) => fusion.requires.includes(id));
      const partnerId = recipe?.requires.find((req) => req !== id);
      const partnerName = partnerId ? weaponsConfig[partnerId]?.name : undefined;
      const partnerOwned = partnerId
        ? (state?.unlockedWeapons ?? []).includes(partnerId)
        : false;
      return {
        label: cfg?.name ?? id,
        value: isFusion ? `Fusión · Nv ${weaponLevel}` : `Nv ${weaponLevel}`,
        valueColor: isFusion ? UI_THEME.goldBrightHex : UI_THEME.textSecondary,
        // Compact evolution recipe: green once both ingredient weapons are owned.
        sub: recipe && partnerId ? `+ ${partnerName ?? partnerId} → ${recipe.name}` : undefined,
        subColor: partnerOwned ? UI_THEME.positiveHex : UI_THEME.textMuted,
        // Vector crests replace the generic fallback diamond entirely.
        iconKey: vectorEmblem
          ? undefined
          : (visual?.textureKey ?? gameConfig.textures.circleKey),
        iconTint:
          visual?.isCustomSprite || cfg?.keepTextureColor
            ? 0xffffff
            : cfg
              ? parseHexColor(cfg.color)
              : UI_THEME.gold,
        weaponEmblem: vectorEmblem,
      };
    });

    type PauseRow = {
      label: string;
      value: string;
      valueColor?: string;
      iconKey?: string;
      iconTint?: number;
      emblem?: UpgradeStatIcon;
      weaponEmblem?: WeaponEmblemId;
      arcana?: ArcanaEffectId;
      /** Second line with the fusion recipe of a base weapon. */
      sub?: string;
      subColor?: string;
      /** Put the value on its own line so long names never collide. */
      stack?: boolean;
    };
    type PauseBlockDef = {
      title: string;
      height: number;
      accent: number;
      rows: PauseRow[];
    };

    const attributeRows: PauseRow[] = [
      { label: 'Daño', value: `x${damage.toFixed(2)}`, emblem: 'damage' },
      { label: 'Cadencia', value: `x${cadence.toFixed(2)}`, emblem: 'fireRate' },
      { label: 'Velocidad', value: `x${speed.toFixed(2)}`, emblem: 'moveSpeed' },
      { label: 'Imán', value: `x${magnet.toFixed(2)}`, emblem: 'magnetRadius' },
      {
        label: 'Pacto activo',
        value: pactName,
        valueColor: '#e9d5ff',
        arcana: activeArcana?.effect,
      },
    ];

    // Narrow panels stack the pact: its name is far longer than the label.
    const compactAttributeRows: PauseRow[] = attributeRows.map((row) =>
      row.arcana ? { ...row, label: 'Pacto', stack: true } : row,
    );

    const infoBlockDefs: PauseBlockDef[] = wide
      ? [
          {
            title: 'Progreso',
            height: 118,
            accent: UI_THEME.verdigris,
            rows: [
              { label: 'Nivel', value: `${level}` },
              { label: 'Tiempo', value: clock },
              { label: 'Bajas', value: `${kills}` },
              { label: 'Era', value: eraName },
            ],
          },
          {
            title: 'Atributos activos',
            height: 152,
            accent: UI_THEME.gold,
            rows: attributeRows,
          },
          {
            title: 'Arsenal equipado',
            height: 196,
            accent: UI_THEME.bronze,
            rows: weaponRows.slice(0, 5),
          },
        ]
      : [
          {
            title: 'Progreso',
            height: 120,
            accent: UI_THEME.verdigris,
            rows: [
              { label: 'Nivel', value: `${level}` },
              { label: 'Tiempo', value: clock },
              { label: 'Bajas', value: `${kills}` },
              { label: 'Era', value: eraName },
            ],
          },
          {
            title: 'Atributos',
            height: 150,
            accent: UI_THEME.gold,
            rows: compactAttributeRows,
          },
          {
            title: 'Arsenal equipado',
            height: 150,
            accent: UI_THEME.bronze,
            rows: weaponRows.slice(0, 5),
          },
        ];

    const blocks: Phaser.GameObjects.Container[] = [];
    if (wide) {
      const infoLeft = left + pad + actionsWidth + 26;
      const infoWidth = left + panelWidth - pad - infoLeft;
      let infoY = top + 150;
      for (let i = 0; i < infoBlockDefs.length; i += 1) {
        const def = infoBlockDefs[i];
        const block = this.createPauseInfoBlock(
          infoLeft + infoWidth / 2,
          infoY + def.height / 2,
          infoWidth,
          def.height,
          def.title,
          def.accent,
          def.rows,
          dpr,
        );
        blocks.push(block);
        infoY += def.height + 12;
      }
    } else {
      const gap = 8;
      const halfW = (panelWidth - pad * 2 - gap) / 2;
      const infoTop = top + (compactCols === 2 ? 204 : 146);
      const leftX = left + pad + halfW / 2;
      const rightX = cx + gap / 2 + halfW / 2;
      const available = Math.max(200, top + panelHeight - pad - infoTop);
      const rowHeight = Math.max(110, Math.min(152, Math.round(available * 0.5)));
      // Extra height for the stacked pact row on phones.
      const infoRowHeight = rowHeight + 16;
      blocks.push(
        this.createPauseInfoBlock(
          leftX,
          infoTop + infoRowHeight / 2,
          halfW,
          infoRowHeight,
          infoBlockDefs[0].title,
          infoBlockDefs[0].accent,
          infoBlockDefs[0].rows,
          dpr,
        ),
        this.createPauseInfoBlock(
          rightX,
          infoTop + infoRowHeight / 2,
          halfW,
          infoRowHeight,
          infoBlockDefs[1].title,
          infoBlockDefs[1].accent,
          infoBlockDefs[1].rows,
          dpr,
        ),
      );
      const arsenal = infoBlockDefs[2];
      const arsenalHeight = Math.max(64, available - infoRowHeight - gap);
      blocks.push(
        this.createPauseInfoBlock(
          cx,
          infoTop + infoRowHeight + gap + arsenalHeight / 2,
          panelWidth - pad * 2,
          arsenalHeight,
          arsenal.title,
          arsenal.accent,
          arsenal.rows,
          dpr,
        ),
      );
    }

    this.pauseContainer.add([
      backdrop,
      panelBg,
      frame,
      eyebrow,
      title,
      divider,
      hint,
      ...optionContainers,
      ...blocks,
    ]);

    const clampedIndex = Math.max(0, Math.min(this.focusedPauseIndex, this.pauseOptions.length - 1));
    this.focusedPauseIndex = clampedIndex;
    this.refreshPauseFocusVisuals(false);

    if (animate) {
      animateStaggeredEntrance(this, optionContainers, 0, 30, 0, 150, 0.96);
    }
  }

  /**
   * Clean information block of the pause Expedition Sheet: carved header rule,
   * optional weapon sprite and right-aligned values that never overlap.
   */
  private createPauseInfoBlock(
    cx: number,
    cy: number,
    width: number,
    height: number,
    title: string,
    accent: number,
    rows: Array<{
      label: string;
      value: string;
      valueColor?: string;
      iconKey?: string;
      iconTint?: number;
      emblem?: UpgradeStatIcon;
      weaponEmblem?: WeaponEmblemId;
      arcana?: ArcanaEffectId;
      sub?: string;
      subColor?: string;
      stack?: boolean;
    }>,
    dpr: number,
  ): Phaser.GameObjects.Container {
    const container = this.add.container(cx, cy);
    const surface = this.add.graphics();
    drawCraftedSurface(surface, 0, 0, Math.max(40, width), Math.max(30, height), {
      fillColor: UI_THEME.cardBg,
      fillAlpha: 0.95,
      strokeColor: UI_THEME.bronze,
      strokeAlpha: 0.28,
      strokeWidth: 1,
      radius: 10,
      topHighlightAlpha: 0.05,
    });
    surface.fillStyle(accent, 0.9);
    surface.fillRoundedRect(-width / 2 + 12, -height / 2 + 10, 3, 16, 1.5);

    // 30% larger block typography than the original pause sheet.
    // Half-width phone blocks (≈178 px) need the smaller type to keep a full
    // era or pact name on one line.
    const narrow = width < 210;
    // Half-of-a-phone blocks cannot fit an icon plus a label and its value.
    const tiny = width < 160;
    const headingSize = narrow ? 12 : 13;
    const bodySize = tiny ? 11 : narrow ? 12 : 14;
    const iconSize = tiny ? 0 : narrow ? 16 : 20;

    const heading = this.add
      .text(-width / 2 + 22, -height / 2 + 18, title.toUpperCase(), {
        fontFamily: UI_FONTS.BODY,
        fontSize: `${headingSize}px`,
        fontStyle: '700',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0, 0.5);

    const rule = this.add.graphics();
    rule.lineStyle(1, UI_THEME.bronze, 0.24);
    rule.lineBetween(-width / 2 + 14, -height / 2 + 31, width / 2 - 14, -height / 2 + 31);
    container.add([surface, heading, rule]);

    if (rows.length === 0) {
      const empty = this.add
        .text(0, 2, 'Sin datos', {
          fontFamily: UI_FONTS.BODY,
          fontSize: `${bodySize}px`,
          color: UI_THEME.textMuted,
          resolution: dpr,
        })
        .setOrigin(0.5);
      container.add(empty);
      return container;
    }

    const rowTop = -height / 2 + 40;
    const usable = Math.max(13 * rows.length, height - 48);
    const stackedRows = rows.filter((row) => row.stack).length;
    const canStack = stackedRows > 0 && usable >= 32 + (rows.length - stackedRows) * 19;
    const stackCount = canStack ? stackedRows : 0;
    const stackH = stackCount > 0 ? 32 : 0;
    // Rows with a fusion recipe reserve a second line; the rest stay compact.
    const flowRows = rows.filter((row) => !(row.stack && canStack));
    const desiredHeight = flowRows.reduce((sum, row) => sum + (row.sub ? 34 : 20), 0);
    const flowUsable = usable - stackH * stackCount;
    const flowScale = desiredHeight > 0 ? Math.min(1, Math.max(0.5, flowUsable / desiredHeight)) : 1;
    let rowCursor = rowTop;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const isStacked = Boolean(row.stack) && canStack;
      const rowH = isStacked ? stackH : Math.max(14, (row.sub ? 34 : 20) * flowScale);
      const showSub = Boolean(row.sub) && !isStacked && rowH >= 32;
      const y = rowCursor + rowH / 2;
      rowCursor += rowH;
      let labelX = -width / 2 + (tiny ? 14 : 16);
      const iconY = y;
      if (row.iconKey && iconSize > 0) {
        const icon = this.add
          .image(labelX + iconSize / 2, iconY, row.iconKey)
          .setDisplaySize(iconSize, iconSize)
          .setTint(row.iconTint ?? UI_THEME.gold);
        container.add(icon);
        labelX += iconSize + 6;
      } else if (row.emblem && iconSize > 0) {
        const emblem = createUpgradeMedallion(
          this,
          labelX + iconSize / 2,
          iconY,
          iconSize,
          row.emblem,
          accent,
        );
        container.add(emblem);
        labelX += iconSize + 6;
      } else if (row.weaponEmblem && iconSize > 0) {
        const medallion = createWeaponMedallion(
          this,
          labelX + iconSize / 2,
          iconY,
          iconSize,
          row.weaponEmblem,
          accent,
        );
        container.add(medallion);
        labelX += iconSize + 6;
      } else if (row.arcana && iconSize > 0) {
        const medallion = createArcanaMedallion(
          this,
          labelX + iconSize / 2,
          iconY,
          iconSize,
          row.arcana,
          0xa855f7,
        );
        container.add(medallion);
        labelX += iconSize + 6;
      }
      const rowSize = isStacked ? bodySize - 2 : bodySize;
      const lineY = isStacked ? y - 8 : showSub ? y - 8 : y;
      const label = this.add
        .text(labelX, lineY, row.label, {
          fontFamily: UI_FONTS.BODY,
          fontSize: `${rowSize}px`,
          color: UI_THEME.textSecondary,
          resolution: dpr,
          wordWrap: {
            width: Math.max(40, tiny ? width - 70 : isStacked ? width - 40 : width - 96),
          },
        })
        .setOrigin(0, 0.5);
      // The value gets every pixel the label leaves free, so a long pact name
      // wraps inside its own column instead of running under the label.
      const valueWrap = isStacked
        ? width - 28
        : Math.max(44, width / 2 - 14 - (labelX + label.width + 8));
      const value = this.add
        .text(width / 2 - 14, isStacked ? y + 8 : lineY, row.value, {
          fontFamily: UI_FONTS.BODY,
          fontSize: `${rowSize}px`,
          fontStyle: '600',
          color: row.valueColor ?? UI_THEME.textPrimary,
          align: 'right',
          wordWrap: { width: valueWrap },
          resolution: dpr,
        })
        .setOrigin(1, 0.5);
      container.add([label, value]);

      // Second line with the full recipe, green once both halves are owned.
      if (showSub && row.sub) {
        const sub = this.add
          .text(labelX, y + 9, row.sub, {
            fontFamily: UI_FONTS.BODY,
            fontSize: `${narrow ? 10 : 11}px`,
            fontStyle: '600',
            color: row.subColor ?? UI_THEME.textMuted,
            resolution: dpr,
            wordWrap: { width: width - 34 },
            maxLines: 1,
          })
          .setOrigin(0, 0.5);
        container.add(sub);
      }
    }

    return container;
  }

  private createPauseOptionVisual(
    x: number,
    y: number,
    width: number,
    height: number,
    label: string,
    variant: 'primary' | 'danger' | 'secondary',
    fontSize: number,
    index: number,
    action: () => void,
  ): PauseOptionVisual {
    const container = this.add.container(x, y);
    const surface = this.add.graphics();

    const baseFill =
      variant === 'primary'
        ? UI_THEME.gold
        : variant === 'danger'
          ? 0x2d1717
          : UI_THEME.raisedBg;
    const focusedFill =
      variant === 'primary'
        ? UI_THEME.goldHover
        : variant === 'danger'
          ? 0x3f2020
          : UI_THEME.activeBg;
    const accentColor = variant === 'danger' ? UI_THEME.negative : UI_THEME.gold;
    const labelColor =
      variant === 'primary'
        ? UI_THEME.textDark
        : variant === 'danger'
          ? '#f09490'
          : UI_THEME.textPrimary;

    const pip = this.add
      .rectangle(-width / 2 + 16, 0, 6, 6, variant === 'primary' ? UI_THEME.voidBg : accentColor, 1)
      .setRotation(Math.PI / 4)
      .setVisible(false);

    const paint = (focused: boolean): void => {
      drawCraftedSurface(surface, 0, 0, width, height, {
        fillColor: focused ? focusedFill : baseFill,
        strokeColor: focused ? accentColor : variant === 'danger' ? UI_THEME.negative : UI_THEME.textPrimaryNum,
        strokeAlpha: focused ? 0.92 : variant === 'primary' ? 0.25 : 0.16,
        strokeWidth: focused ? 1.5 : 1,
        radius: 8,
        topHighlightAlpha: focused ? 0.18 : 0.08,
      });
      pip.setVisible(focused);
    };

    const text = this.add
      .text(0, 0, label, {
        fontFamily: UI_FONTS.BODY,
        fontSize: `${fontSize}px`,
        fontStyle: '600',
        color: labelColor,
        resolution: getRenderDpr(),
      })
      .setOrigin(0.5);

    const hitZone = this.add
      .zone(0, 0, width, height)
      .setInteractive({ useHandCursor: true });

    hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
      if (this.activeModal === 'pause' && this.focusedPauseIndex !== index) {
        this.focusedPauseIndex = index;
        this.refreshPauseFocusVisuals(true);
      }
    });

    hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
      if (this.activeModal === 'pause' && !this.isWithinSafetyLock()) {
        action();
      }
    });

    paint(false);
    container.add([surface, pip, text, hitZone]);
    return { container, action, paint };
  }

  private refreshPauseFocusVisuals(animateScale: boolean): void {
    for (let i = 0; i < this.pauseOptions.length; i += 1) {
      const option = this.pauseOptions[i];
      const focused = i === this.focusedPauseIndex;
      option.paint(focused);
      const targetScale = focused ? 1.02 : 1;
      if (animateScale) {
        option.scaleTween?.stop();
        option.scaleTween = this.tweens.add({
          targets: option.container,
          scaleX: targetScale,
          scaleY: targetScale,
          duration: 120,
          ease: UI_EASE,
        });
      } else {
        option.scaleTween?.stop();
        option.container.setScale(targetScale);
      }
    }
  }

  private createLevelUpModalContainer(): void {
    this.levelUpContainer = this.add.container(0, 0).setDepth(310).setVisible(false);
  }

  private createArcanaModalContainer(): void {
    this.arcanaContainer = this.add.container(0, 0).setDepth(315).setVisible(false);
  }

  private rebuildLevelUpModalLayout(): void {
    if (!this.levelUpContainer || this.currentUpgradeChoices.length === 0) {
      return;
    }
    this.destroyLevelUpModalContents();

    const { width, height, dpr } = getLogicalViewport(this.scale);
    const cx = width / 2;
    const isWide = width >= 760;
    const state = this.getGameState();
    const levelNumber = state?.level ?? 1;

    const backdrop = this.add
      .rectangle(0, 0, width, height, UI_THEME.scrimBg, 0.84)
      .setOrigin(0, 0)
      .setInteractive();

    const titleY = isWide ? Math.max(56, height * 0.2) : Math.max(38, height * 0.09);
    const dividerY = titleY + (isWide ? 28 : 22);
    const subtitleY = dividerY + (isWide ? 18 : 16);
    const isChestModal = this.pendingChestPicks > 0;
    const chestStep = this.pendingChestTotal - this.pendingChestPicks + 1;
    const modalHeading = isChestModal ? 'Cofre del jefe' : 'Subida de nivel';
    const metaSubtitle = isChestModal
      ? `Recompensa ${chestStep} de ${this.pendingChestTotal} • Elige una mejora`
      : isWide
        ? `Nivel ${levelNumber} alcanzado • Elige con clic, 1-3 o W/S + Enter`
        : `Nivel ${levelNumber} • Toca una mejora`;

    const title = this.add
      .text(cx, titleY, modalHeading, {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: isWide ? '28px' : '22px',
        fontStyle: '600',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const divider = drawBronzeDivider(this, cx, dividerY, isWide ? 88 : 68, 0.6);

    const subtitle = this.add
      .text(cx, subtitleY, metaSubtitle, {
        fontFamily: UI_FONTS.BODY,
        fontSize: isWide ? '13px' : '11px',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    this.levelUpContainer.add([backdrop, title, divider, subtitle]);

    const choices = this.currentUpgradeChoices;
    let actionsY = 0;
    if (isWide) {
      const cardW = Math.min(236, Math.floor((width - 96) / 3));
      const cardH = height < 560 ? 178 : 204;
      const gap = 20;
      const totalW = cardW * choices.length + gap * (choices.length - 1);
      const startX = cx - totalW / 2 + cardW / 2;
      const cardY = Math.max(subtitleY + 120, height * 0.54);

      for (let i = 0; i < choices.length; i += 1) {
        const card = this.createUpgradeCard(
          startX + i * (cardW + gap),
          cardY,
          cardW,
          cardH,
          choices[i],
          i,
          false,
        );
        this.cardVisuals.push(card);
        this.levelUpContainer.add(card.container);
      }
      actionsY = Math.min(height - 34, cardY + cardH / 2 + 36);
    } else {
      const cardW = Math.min(360, width - 32);
      // Reserve a strip at the bottom for reroll / skip / banish. Cards get
      // enough height for the evolution hint row under the copy.
      const cardH = Math.max(78, Math.min(132, Math.floor((height - subtitleY - 116) / 3)));
      const gap = 12;
      const startY = subtitleY + 24 + cardH / 2;

      for (let i = 0; i < choices.length; i += 1) {
        const card = this.createUpgradeCard(
          cx,
          startY + i * (cardH + gap),
          cardW,
          cardH,
          choices[i],
          i,
          true,
        );
        this.cardVisuals.push(card);
        this.levelUpContainer.add(card.container);
      }
      actionsY = height - 34;
    }

    this.addLevelUpActionRow(cx, actionsY, Math.min(400, width - 32));
    this.refreshCardFocusVisuals(false);

    if (this.shouldAnimateLevelUp) {
      this.shouldAnimateLevelUp = false;
      const cards = this.cardVisuals.map((c) => c.container);
      animateStaggeredEntrance(this, cards, 0, 35, 0, 160, 0.96);
    }
  }

  private createUpgradeCard(
    x: number,
    y: number,
    width: number,
    height: number,
    upgrade: UpgradeConfig,
    index: number,
    compact: boolean,
  ): LevelUpCardVisual {
    const rarityStyle = upgradesData.rarityColors[upgrade.rarity];
    const borderNum = parseHexColor(rarityStyle.borderColor);

    const cardContainer = this.add.container(x, y);
    const legendaryAura =
      upgrade.rarity === 'legendary'
        ? new LegendaryCardAura(this, cardContainer, width, height, index)
        : undefined;
    const surface = this.add.graphics();

    const paint = (focused: boolean): void => {
      drawCraftedSurface(surface, 0, 0, width, height, {
        fillColor: focused ? UI_THEME.raisedBg : UI_THEME.cardBg,
        strokeColor: focused ? borderNum : UI_THEME.textPrimaryNum,
        strokeAlpha: focused ? 0.78 : 0.1,
        strokeWidth: focused ? 1.5 : 1,
        radius: 12,
        topHighlightAlpha: focused ? 0.14 : 0.06,
      });

      surface.fillStyle(borderNum, focused ? 0.95 : 0.72);
      if (compact) {
        surface.fillRoundedRect(-width / 2 + 2, -height / 2 + 10, 3, height - 20, 2);
      } else {
        surface.fillRoundedRect(-width / 2 + 12, -height / 2 + 2, width - 24, 3, 2);
      }
    };
    paint(false);

    // Top-center medallion: real weapon sprite with a glow, or a vector stat emblem.
    const medallionSize = compact ? 30 : 54;
    const medallionY = compact ? -height / 2 + 22 : -height / 2 + 50;
    const medallionItems = this.createUpgradeMedallionVisual(
      upgrade,
      medallionY,
      medallionSize,
      borderNum,
    );

    const hitZone = this.add
      .zone(0, 0, width, height)
      .setInteractive({ useHandCursor: true });

    // Keycap badge ([1], [2], [3] with nested 6px radius)
    const keyX = compact ? -width / 2 + 26 : -width / 2 + 26;
    const keyY = compact ? -height / 2 + 18 : -height / 2 + 22;
    const keycapBg = this.add.graphics();
    drawCraftedSurface(keycapBg, keyX, keyY, 24, 20, {
      fillColor: UI_THEME.raisedBg,
      strokeColor: UI_THEME.textPrimaryNum,
      strokeAlpha: 0.12,
      radius: 6,
      topHighlightAlpha: 0.05,
    });

    const textResolution = getRenderDpr();
    const keyLabel = this.add
      .text(keyX, keyY, `${index + 1}`, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '600',
        color: UI_THEME.textSecondary,
        resolution: textResolution,
      })
      .setOrigin(0.5);

    // Every weapon card states the level it reaches; maxed weapons get no card.
    const weaponLevelTag =
      upgrade.stat === 'weaponLevel'
        ? ` · Nv ${upgrade.weaponLevel ?? MAX_WEAPON_LEVEL}`
        : upgrade.stat === 'unlockWeapon'
          ? ' · Nv 1'
          : '';
    const rarityBadge = this.add
      .text(
        width / 2 - 14,
        compact ? -height / 2 + 18 : -height / 2 + 22,
        `${rarityStyle.label}${weaponLevelTag}`,
        {
          fontFamily: UI_FONTS.BODY,
          fontSize: '11px',
          fontStyle: '600',
          color: rarityStyle.badgeColor,
          resolution: textResolution,
        },
      )
      .setOrigin(1, 0.5);

    // Only weapon cards advertise a recipe; stat cards never do.
    const fusionGuide =
      upgrade.stat === 'unlockWeapon' || upgrade.stat === 'weaponLevel'
        ? this.findFusionGuide(upgrade.weaponId)
        : undefined;
    // Tiny compact cards fold the hint into the description instead of a row.
    const inlineFusion = compact && fusionGuide !== undefined && height < 100;
    const fusionHintText = fusionGuide
      ? fusionGuide.ready
        ? `¡FUSIÓN LISTA! → ${fusionGuide.fusionName}`
        : `Combina con: ${fusionGuide.partnerName}`
      : '';

    const cardTitle = this.add
      .text(compact ? -width / 2 + 16 : 0, compact ? -height / 2 + 50 : -6, upgrade.title, {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: compact ? '15px' : '17px',
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        wordWrap: { width: width - 32 },
        align: compact ? 'left' : 'center',
        resolution: textResolution,
      })
      .setOrigin(compact ? 0 : 0.5, 0.5);

    // Compact copy starts right under the real title box (weapon cards can wrap
    // to two lines) and stops short of the evolution row.
    const compactDescTop = cardTitle.y + cardTitle.height / 2 + 6;
    const compactDescBottom = fusionGuide && !inlineFusion ? height / 2 - 22 : height / 2 - 6;
    const compactDescLines = Math.max(
      1,
      Math.min(2, Math.floor((compactDescBottom - compactDescTop) / 15)),
    );
    const descriptionY = compact ? compactDescTop + 8 : fusionGuide ? 30 : 34;
    const description = this.add
      .text(
        compact ? -width / 2 + 16 : 0,
        descriptionY,
        inlineFusion ? `${upgrade.description}\n${fusionHintText}` : upgrade.description,
        {
          fontFamily: UI_FONTS.BODY,
          fontSize: compact ? '11px' : '12px',
          color: UI_THEME.textSecondary,
          wordWrap: { width: width - 32 },
          align: compact ? 'left' : 'center',
          lineSpacing: fusionGuide ? 3 : 4,
          // The evolution row owns the bottom of the card: never let the copy
          // grow into it.
          ...(fusionGuide && !inlineFusion
            ? { maxLines: compact ? compactDescLines : 3 }
            : {}),
          resolution: textResolution,
        },
      )
      .setOrigin(compact ? 0 : 0.5, 0.5);

    // Copy starts under the real title box on every layout, so a wrapped
    // weapon title can never run into the description.
    description.setY(
      compact
        ? compactDescTop + description.height / 2
        : cardTitle.y + cardTitle.height / 2 + 6 + description.height / 2,
    );

    const fusionItems =
      fusionGuide && !inlineFusion
        ? this.buildFusionGuideVisuals(
            fusionGuide,
            width,
            compact ? height / 2 - 11 : height / 2 - 14,
            compact,
          )
        : [];

    cardContainer.add([
      surface,
      hitZone,
      ...medallionItems,
      keycapBg,
      keyLabel,
      rarityBadge,
      cardTitle,
      description,
      ...fusionItems,
    ]);

    hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
      if (this.activeModal !== 'levelup') {
        return;
      }
      this.focusedCardIndex = index;
      this.refreshCardFocusVisuals();
    });
    hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      if (this.isWithinSafetyLock()) {
        return;
      }
      this.selectUpgrade(index);
    });

    return { container: cardContainer, paint, legendaryAura };
  }

  private createUpgradeMedallionVisual(
    upgrade: UpgradeConfig,
    y: number,
    size: number,
    accentColor: number,
  ): Phaser.GameObjects.GameObject[] {
    if (upgrade.stat === 'unlockWeapon' && upgrade.weaponId) {
      const emblem = WEAPON_VECTOR_EMBLEMS[upgrade.weaponId];
      if (emblem) {
        return [createWeaponMedallion(this, 0, y, size, emblem, accentColor)];
      }

      const weapon = weaponsConfig[upgrade.weaponId];
      const visual = resolveSpriteVisual(
        this.textures,
        weapon?.textureKey ?? gameConfig.textures.circleKey,
        weapon?.spritePath,
      );

      const halo = this.add.graphics();
      halo.fillStyle(accentColor, 0.08);
      halo.fillCircle(0, y, size * 0.66);
      halo.fillStyle(accentColor, 0.16);
      halo.fillCircle(0, y, size * 0.48);
      halo.fillStyle(UI_THEME.voidBg, 0.96);
      halo.fillCircle(0, y, size * 0.4);
      halo.lineStyle(1.5, accentColor, 0.92);
      halo.strokeCircle(0, y, size * 0.4);

      const sprite = this.add.image(0, y, visual.textureKey);
      if (visual.isCustomSprite) {
        sprite.setDisplaySize(size * 0.7, size * 0.7);
      } else {
        sprite.setDisplaySize(size * 0.34, size * 0.34).setTint(accentColor);
      }
      return [halo, sprite];
    }

    const icon = UPGRADE_STAT_ICONS[upgrade.stat] ?? 'damage';
    return [createUpgradeMedallion(this, 0, y, size, icon, accentColor)];
  }

  /** Finds the evolution recipe a weapon belongs to, if any. */
  private findFusionGuide(weaponId: string | undefined): FusionGuideInfo | undefined {
    if (!weaponId) {
      return undefined;
    }
    const fusion = fusionsData.find((entry) => entry.requires.includes(weaponId));
    if (!fusion) {
      return undefined;
    }
    const partnerId = fusion.requires.find((id) => id !== weaponId) ?? fusion.requires[0];
    if (!partnerId) {
      return undefined;
    }
    const owned = this.getGameState()?.unlockedWeapons ?? [];
    return {
      partnerId,
      partnerName: weaponsConfig[partnerId]?.name ?? partnerId,
      fusionName: fusion.name,
      ready: owned.includes(weaponId) && owned.includes(partnerId),
    };
  }

  /**
   * Evolution hint at the bottom of a weapon card: partner icon plus
   * "Combina con" while the other ingredient is missing, gold/cyan once the
   * player already owns both halves of the recipe.
   */
  private buildFusionGuideVisuals(
    guide: FusionGuideInfo,
    width: number,
    y: number,
    compact: boolean,
  ): Phaser.GameObjects.GameObject[] {
    const dpr = getRenderDpr();
    const iconSize = compact ? 14 : 16;
    const textSize = compact ? 10 : 11;
    const label = compact
      ? guide.ready
        ? `¡FUSIÓN LISTA! → ${guide.fusionName}`
        : `Combina con: ${guide.partnerName}`
      : guide.ready
        ? `→ ${guide.fusionName}`
        : guide.partnerName;

    const text = this.add
      .text(0, y, label, {
        fontFamily: UI_FONTS.BODY,
        fontSize: `${textSize}px`,
        fontStyle: guide.ready ? '700' : '500',
        color: guide.ready ? '#7dd3fc' : UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0, 0.5);

    const total = iconSize + 6 + text.width;
    const left = compact ? -width / 2 + 16 : -total / 2;
    text.setX(left + iconSize + 6);

    const partner = weaponsConfig[guide.partnerId];
    const visual = partner
      ? resolveSpriteVisual(this.textures, partner.textureKey, partner.spritePath)
      : undefined;
    const icon = this.add
      .image(left + iconSize / 2, y, visual?.textureKey ?? gameConfig.textures.circleKey)
      .setDisplaySize(iconSize, iconSize);
    if (!visual?.isCustomSprite) {
      icon.setTint(partner ? parseHexColor(partner.color) : UI_THEME.gold);
    }

    const items: Phaser.GameObjects.GameObject[] = [icon, text];
    if (!compact) {
      items.push(
        this.add
          .text(0, y - 14, guide.ready ? '¡FUSIÓN LISTA!' : 'Combina con:', {
            fontFamily: UI_FONTS.BODY,
            fontSize: '11px',
            fontStyle: '700',
            color: guide.ready ? UI_THEME.goldBrightHex : UI_THEME.textMuted,
            resolution: dpr,
          })
          .setOrigin(0.5),
      );
    }
    return items;
  }

  private refreshCardFocusVisuals(_animateScale = false): void {
    for (let i = 0; i < this.cardVisuals.length; i += 1) {
      const card = this.cardVisuals[i];
      const isFocused = i === this.focusedCardIndex;
      // Focus is expressed with the border, never a resting scale: scaling a
      // card by 1.03 resamples every glyph inside it.
      card.paint(isFocused);
      card.container.setAlpha(1);
      card.scaleTween?.stop();
      this.tweens.killTweensOf(card.container);
      card.container.setScale(1);
    }

    const activeCard = this.cardVisuals[this.focusedCardIndex];
    if (activeCard && this.levelUpContainer) {
      this.levelUpContainer.bringToTop(activeCard.container);
    }
  }

  private bindKeyboardShortcuts(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) {
      return;
    }

    const { KeyCodes } = Phaser.Input.Keyboard;
    this.modalKeys = {
      esc: keyboard.addKey(KeyCodes.ESC, true),
      p: keyboard.addKey(KeyCodes.P, true),
      m: keyboard.addKey(KeyCodes.M, true),
      w: keyboard.addKey(KeyCodes.W, true),
      s: keyboard.addKey(KeyCodes.S, true),
      a: keyboard.addKey(KeyCodes.A, true),
      d: keyboard.addKey(KeyCodes.D, true),
      up: keyboard.addKey(KeyCodes.UP, true),
      down: keyboard.addKey(KeyCodes.DOWN, true),
      left: keyboard.addKey(KeyCodes.LEFT, true),
      right: keyboard.addKey(KeyCodes.RIGHT, true),
      enter: keyboard.addKey(KeyCodes.ENTER, true),
      space: keyboard.addKey(KeyCodes.SPACE, true),
      one: keyboard.addKey(KeyCodes.ONE, true),
      two: keyboard.addKey(KeyCodes.TWO, true),
      three: keyboard.addKey(KeyCodes.THREE, true),
      numOne: keyboard.addKey(KeyCodes.NUMPAD_ONE, true),
      numTwo: keyboard.addKey(KeyCodes.NUMPAD_TWO, true),
      numThree: keyboard.addKey(KeyCodes.NUMPAD_THREE, true),
      e: keyboard.addKey(KeyCodes.E, true),
      r: keyboard.addKey(KeyCodes.R, true),
      x: keyboard.addKey(KeyCodes.X, true),
      b: keyboard.addKey(KeyCodes.B, true),
    };

    this.modalKeys.esc.on(Phaser.Input.Keyboard.Events.DOWN, this.togglePauseMenu, this);
    this.modalKeys.p.on(Phaser.Input.Keyboard.Events.DOWN, this.togglePauseMenu, this);
    this.modalKeys.m.on(Phaser.Input.Keyboard.Events.DOWN, this.toggleAudioMute, this);
    this.modalKeys.e.on(Phaser.Input.Keyboard.Events.DOWN, this.tryActivateUltimate, this);
    this.modalKeys.r.on(Phaser.Input.Keyboard.Events.DOWN, this.performReroll, this);
    this.modalKeys.x.on(Phaser.Input.Keyboard.Events.DOWN, this.performSkip, this);
    this.modalKeys.b.on(Phaser.Input.Keyboard.Events.DOWN, this.performBanish, this);

    this.modalKeys.w.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveModalFocus(-1));
    this.modalKeys.up.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveModalFocus(-1));
    this.modalKeys.a.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveCardFocus(-1));
    this.modalKeys.left.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveCardFocus(-1));

    this.modalKeys.s.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveModalFocus(1));
    this.modalKeys.down.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveModalFocus(1));
    this.modalKeys.d.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveCardFocus(1));
    this.modalKeys.right.on(Phaser.Input.Keyboard.Events.DOWN, () => this.moveCardFocus(1));

    this.modalKeys.enter.on(Phaser.Input.Keyboard.Events.DOWN, this.confirmModalSelection, this);
    this.modalKeys.space.on(Phaser.Input.Keyboard.Events.DOWN, this.confirmModalSelection, this);

    this.modalKeys.one.on(Phaser.Input.Keyboard.Events.DOWN, () => this.onNumberKey(0));
    this.modalKeys.two.on(Phaser.Input.Keyboard.Events.DOWN, () => this.onNumberKey(1));
    this.modalKeys.three.on(Phaser.Input.Keyboard.Events.DOWN, () => this.onNumberKey(2));
    this.modalKeys.numOne.on(Phaser.Input.Keyboard.Events.DOWN, () => this.onNumberKey(0));
    this.modalKeys.numTwo.on(Phaser.Input.Keyboard.Events.DOWN, () => this.onNumberKey(1));
    this.modalKeys.numThree.on(Phaser.Input.Keyboard.Events.DOWN, () => this.onNumberKey(2));
  }

  private moveModalFocus(delta: number): void {
    if (this.activeModal === 'pause') {
      this.movePauseFocus(delta);
      return;
    }
    if (this.activeModal === 'levelup') {
      this.moveLevelUpFocus(delta);
      return;
    }
    if (this.activeModal === 'arcana') {
      this.moveArcanaFocus(delta);
    }
  }

  private movePauseFocus(delta: number): void {
    if (this.activeModal !== 'pause' || this.pauseOptions.length === 0) {
      return;
    }
    const count = this.pauseOptions.length;
    this.focusedPauseIndex = (this.focusedPauseIndex + delta + count) % count;
    this.refreshPauseFocusVisuals(true);
  }

  /**
   * Horizontal card navigation: A/D and ←/→ work on every card modal
   * (Subida de Nivel, Cofres and Pacto Cronológico), not just vertically.
   */
  private moveCardFocus(delta: number): void {
    if (this.activeModal === 'arcana') {
      this.moveArcanaFocus(delta);
      return;
    }
    this.moveLevelUpFocus(delta);
  }

  private moveLevelUpFocus(delta: number): void {
    if (this.activeModal !== 'levelup' || this.cardVisuals.length === 0) {
      return;
    }
    const count = this.cardVisuals.length;
    this.focusedCardIndex = (this.focusedCardIndex + delta + count) % count;
    this.refreshCardFocusVisuals();
  }

  private confirmModalSelection(): void {
    if (this.settingsModal) {
      return;
    }
    if (this.isWithinSafetyLock()) {
      return;
    }
    if (this.activeModal === 'pause') {
      const option = this.pauseOptions[this.focusedPauseIndex];
      option?.action();
      return;
    }
    if (this.activeModal === 'levelup') {
      this.selectUpgrade(this.focusedCardIndex);
      return;
    }
    if (this.activeModal === 'arcana') {
      this.selectArcana(this.arcanaFocusedIndex);
    }
  }

  private onNumberKey(index: number): void {
    if (this.activeModal === 'arcana') {
      this.selectArcana(index);
    } else {
      this.onUpgradeKey(index);
    }
  }

  private isWithinSafetyLock(): boolean {
    return performance.now() - this.modalOpenedAtMs < MODAL_SAFETY_LOCK_MS;
  }

  private updateProgressionHud(): void {
    const state = this.getGameState();
    if (!state) {
      return;
    }

    if (this.hpText) {
      const hpRatio = state.maxHp > 0 ? state.hp / state.maxHp : 0;
      this.hpText.setText(`HP ${Math.ceil(state.hp)} / ${state.maxHp}`);
      this.hpText.setColor(
        hpRatio > 0.5
          ? UI_THEME.positiveHex
          : hpRatio > 0.25
            ? UI_THEME.goldBrightHex
            : UI_THEME.negativeHex,
      );
    }

    this.coinsText?.setText(`Monedas: ${state.coinsEarned}`);

    const { width } = getLogicalViewport(this.scale);

    if (this.xpBarFill && this.xpLabelText) {
      const ratio = state.xpToNextLevel > 0 ? clamp(state.xp / state.xpToNextLevel, 0, 1) : 0;
      this.xpBarFill.width = width * ratio;
      this.xpLabelText.setText(
        `Nv. ${state.level} • ${Math.floor(state.xp)} / ${state.xpToNextLevel} XP`,
      );
    }

    if (this.frenzyContainer && this.frenzyBarFill && this.frenzyLabelText) {
      if (state.frenzyRemainingMs > 0) {
        const ratio =
          state.frenzyDurationMs > 0
            ? clamp(state.frenzyRemainingMs / state.frenzyDurationMs, 0, 1)
            : 0;
        const bonusPct = Math.round(state.frenzyFireRateBonus * 100);
        const secs = (state.frenzyRemainingMs / 1000).toFixed(1);
        this.frenzyContainer.setVisible(true);
        this.frenzyBarFill.width = Math.max(0, (this.frenzyBarWidth - 8) * ratio);
        this.frenzyLabelText.setText(`Frenesí +${bonusPct}% · ${secs}s`);
      } else {
        this.frenzyContainer.setVisible(false);
      }
    }
  }

  private updateEraHud(deltaMs: number): void {
    const { width } = getLogicalViewport(this.scale);
    const status = this.getEraStatus();
    if (status && this.eraClockText) {
      const compact = width < 680;
      if (status.endlessActive) {
        const waveLabel = `Sobrecarga • Oleada ${status.endlessWave}`;
        const elapsedStr = formatClock(status.endlessElapsedMs);
        this.eraClockText.setText(
          compact ? `${waveLabel}\n${elapsedStr}` : `${waveLabel} • ${elapsedStr}`,
        );
        this.eraClockText.setColor(UI_THEME.goldBrightHex);
        this.eraClockText.setAlign('center');
      } else {
        const elapsedStr = formatClock(status.elapsedMs);
        const totalStr = formatClock(status.totalDurationMs);
        const fastTag = status.fastMode ? ' · Rápido' : '';
        const bossTag = status.finalBossActive ? ' · Jefe Final' : '';
        this.eraClockText.setText(
          compact
            ? `${status.eraName}\n${elapsedStr} / ${totalStr}${fastTag}${bossTag}`
            : `${status.eraName} • ${elapsedStr} / ${totalStr}${fastTag}${bossTag}`,
        );
        this.eraClockText.setColor(status.eraAccentColor);
        this.eraClockText.setAlign('center');
      }
    }

    const activeBoss = this.registry.get(REGISTRY_KEYS.ACTIVE_BOSS) as
      | ActiveBossSnapshot
      | null
      | undefined;
    if (activeBoss && this.bossBarBg && this.bossBarFill && this.bossBarText) {
      const barW = Math.min(this.bossBarWidth, Math.max(160, width - 200));
      const ratio = activeBoss.maxHp > 0 ? clamp(activeBoss.hp / activeBoss.maxHp, 0, 1) : 0;
      const centerX = width / 2;
      const bossY = gameConfig.ui.xpBarHeight + 48;

      this.bossBarBg.setPosition(centerX, bossY).setSize(barW, 14).setVisible(true);
      this.bossBarFill
        .setPosition(centerX - barW / 2, bossY)
        .setSize(barW * ratio, 14)
        .setVisible(true);
      this.bossBarText
        .setPosition(centerX, bossY + 7)
        .setText(`${activeBoss.name} · ${Math.ceil(activeBoss.hp)} / ${activeBoss.maxHp}`)
        .setVisible(true);
    } else {
      this.bossBarBg?.setVisible(false);
      this.bossBarFill?.setVisible(false);
      this.bossBarText?.setVisible(false);
    }

    if (this.bossGateText) {
      const gateActive = status?.bossGateActive === true && Boolean(activeBoss);
      this.bossGateText.setVisible(gateActive);
      if (gateActive) {
        // Pulse so the locked era reads as an objective, not a stuck timer.
        this.bossGateText.setAlpha(0.7 + 0.3 * Math.abs(Math.sin(this.time.now / 320)));
      }
    }

    if (this.eraBannerTimerMs > 0 && this.eraBannerText) {
      this.eraBannerTimerMs = Math.max(0, this.eraBannerTimerMs - deltaMs);
      const alpha = this.eraBannerTimerMs < 600 ? this.eraBannerTimerMs / 600 : 1;
      this.eraBannerText.setAlpha(alpha);
      if (this.eraBannerTimerMs <= 0) {
        this.eraBannerText.setVisible(false);
      }
    }

    if (this.eventBannerTimerMs > 0) {
      this.eventBannerTimerMs = Math.max(0, this.eventBannerTimerMs - deltaMs);
      if (this.eventBannerTimerMs <= 0) {
        this.hideEventBanner();
      }
    }
  }

  private onEraChanged(era: EraConfig): void {
    if (!this.eraBannerText) {
      return;
    }
    this.eraBannerText.setText(era.name);
    this.eraBannerText.setColor(era.accentColor);
    this.eraBannerText.setAlpha(1).setVisible(true);
    this.eraBannerTimerMs = 2600;
  }

  private onMiniBossSpawned(payload: { name: string }): void {
    if (!this.eraBannerText) {
      return;
    }
    this.eraBannerText.setText(`Mini-jefe: ${payload.name}`);
    this.eraBannerText.setColor('#d8b4fe');
    this.eraBannerText.setAlpha(1).setVisible(true);
    this.eraBannerTimerMs = 2600;
  }

  private onBossSpawned(payload: { name: string; isFinalBoss: boolean }): void {
    if (!this.eraBannerText) {
      return;
    }
    const prefix = payload.isFinalBoss ? 'Jefe final' : 'Jefe de era';
    this.eraBannerText.setText(`${prefix}: ${payload.name}`);
    this.eraBannerText.setColor(UI_THEME.negativeHex);
    this.eraBannerText.setAlpha(1).setVisible(true);
    this.eraBannerTimerMs = 3000;
  }

  private onEventWaveStarted(payload: RandomEventStartedPayload): void {
    const banner = this.eventBanner;
    if (!banner || !this.eventBannerTitle || !this.eventBannerSubtitle) {
      return;
    }

    this.eventBannerTitle.setText(payload.title.toUpperCase());
    this.eventBannerTitle.setColor(UI_THEME.goldBrightHex);
    this.eventBannerSubtitle.setText(EVENT_SUBTITLES[payload.id] ?? 'Oleada hostil detectada');
    // Forged gold line with a crimson ruby: the tactical warning reads at a glance.
    this.eventBannerLine?.setFillStyle(UI_THEME.gold, 1);
    this.eventBannerTimerMs = 1800;
    this.eventBannerExiting = false;

    this.tweens.killTweensOf(banner);
    banner.setVisible(true).setAlpha(0).setScale(0.84, 0.84);
    this.tweens.add({
      targets: banner,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      duration: 250,
      ease: 'Back.easeOut',
    });

    const line = this.eventBannerLine;
    if (line) {
      this.tweens.killTweensOf(line);
      line.setScale(0, 1);
      this.tweens.add({
        targets: line,
        scaleX: 1,
        duration: 560,
        delay: 80,
        ease: 'Cubic.easeOut',
      });
    }
  }

  private onEndlessWaveStarted(payload: { wave: number }): void {
    if (!this.eraBannerText) {
      return;
    }
    this.eraBannerText.setText(`SOBRECARGA · Oleada ${payload.wave}`);
    this.eraBannerText.setColor(UI_THEME.goldBrightHex);
    this.eraBannerText.setAlpha(1).setVisible(true);
    this.eraBannerTimerMs = 2600;
    if (payload.wave > 1) {
      this.getAudioSystem()?.playEventAlert();
    }
  }

  private hideEventBanner(): void {
    if (!this.eventBanner || this.eventBannerExiting) {
      return;
    }
    this.eventBannerExiting = true;
    const banner = this.eventBanner;
    this.tweens.add({
      targets: banner,
      alpha: 0,
      scaleX: 0.96,
      scaleY: 0.96,
      duration: 220,
      ease: 'Cubic.easeIn',
      onComplete: () => banner.setVisible(false),
    });
  }

  /** Brief golden screen-edge pulse when the Frenzy pickup is collected. */
  private flashFrenzyEdges(): void {
    const { width, height } = getLogicalViewport(this.scale);
    if (!this.frenzyEdgeFlash) {
      this.frenzyEdgeFlash = this.add.graphics().setDepth(198);
    }
    const gfx = this.frenzyEdgeFlash;
    gfx.clear();
    gfx.lineStyle(16, 0xffc04d, 0.55);
    gfx.strokeRect(8, 8, Math.max(1, width - 16), Math.max(1, height - 16));
    gfx.setAlpha(1).setVisible(true);
    this.tweens.killTweensOf(gfx);
    this.tweens.add({
      targets: gfx,
      alpha: 0,
      duration: 330,
      ease: 'Cubic.easeOut',
      onComplete: () => gfx.setVisible(false),
    });
  }

  private onWeaponFused(payload: { name: string; description: string }): void {
    if (!this.eraBannerText) {
      return;
    }
    this.eraBannerText.setText(`Evolución: ${payload.name}`);
    this.eraBannerText.setColor(UI_THEME.goldBrightHex);
    this.eraBannerText.setAlpha(1).setVisible(true);
    this.eraBannerTimerMs = 3400;
  }

  private togglePauseMenu(): void {
    if (this.settingsModal) {
      this.settingsModal.close();
      return;
    }
    if (
      this.isPlayerDying ||
      this.activeModal === 'levelup' ||
      this.activeModal === 'chest' ||
      this.activeModal === 'victory'
    ) {
      return;
    }
    if (this.activeModal === 'pause') {
      this.resumeFromPause();
    } else {
      this.openPauseMenu();
    }
  }

  private onRequestPause(): void {
    if (!this.isPlayerDying && this.activeModal === 'none') {
      this.openPauseMenu();
    }
  }

  private openPauseMenu(): void {
    if (this.isPlayerDying) {
      return;
    }
    this.activeModal = 'pause';
    this.focusedPauseIndex = 0;
    this.modalOpenedAtMs = performance.now();
    this.resetAllInputs();
    (this.registry.get(REGISTRY_KEYS.SAVE_SYSTEM) as SaveSystem | undefined)?.flush();

    if (!this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.pause(SCENE_KEYS.GAME);
    }
    this.rebuildPauseMenuLayout(true);
    this.pauseContainer?.setVisible(true);
  }

  private resumeFromPause(): void {
    if (this.activeModal !== 'pause') {
      return;
    }
    this.activeModal = 'none';
    this.pauseContainer?.setVisible(false);
    this.resetAllInputs();

    if (this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.resume(SCENE_KEYS.GAME);
    }
  }

  private restartGame(): void {
    this.clearModalsAndInputs();
    this.getGameState()?.reset();
    this.scene.get(SCENE_KEYS.GAME).scene.restart();
  }

  private returnToMenu(): void {
    this.clearModalsAndInputs();
    this.scene.stop(SCENE_KEYS.GAME);
    this.scene.start(SCENE_KEYS.MENU);
  }

  private clearModalsAndInputs(): void {
    this.activeModal = 'none';
    this.currentUpgradeChoices = [];
    this.currentRollUsesChestWeights = false;
    this.pendingChestPicks = 0;
    this.pendingChestTotal = 0;
    this.pendingFinalVictory = false;
    this.arcanaChoices = [];
    this.destroyArcanaModalContents();
    this.destroyChestSequence();
    this.destroyVictoryModal();
    this.destroyLevelUpModalContents();
    this.pauseOptions = [];
    this.pauseContainer?.setVisible(false);
    this.levelUpContainer?.setVisible(false);
    this.settingsModal?.destroy();
    this.settingsModal = undefined;
    this.resetAllInputs();
  }

  private onLevelUpTriggered(): void {
    if (this.isPlayerDying || this.activeModal === 'chest' || this.activeModal === 'levelup') {
      return;
    }
    const state = this.getGameState();
    if (!state || !state.consumeLevelUp()) {
      return;
    }

    this.openLevelUpModal(false);
  }

  private onChestOpened(kind: ChestKind): void {
    if (this.isPlayerDying || this.activeModal === 'chest') {
      return;
    }
    if (kind === 'arcane') {
      this.pendingChestPicks = 0;
      this.pendingChestTotal = 0;
      this.pendingFinalVictory = false;
      this.startChestSequence('arcane');
      return;
    }
    this.pendingChestPicks = 2;
    this.pendingChestTotal = 2;
    this.pendingFinalVictory = kind === 'final';
    this.startChestSequence(kind);
  }

  private startChestSequence(kind: ChestKind = 'gold'): void {
    this.activeModal = 'chest';
    this.pauseContainer?.setVisible(false);
    this.destroyLevelUpModalContents();
    this.levelUpContainer?.setVisible(false);
    this.destroyChestSequence();
    this.resetAllInputs();

    if (!this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.pause(SCENE_KEYS.GAME);
    }

    const { width, height, dpr } = getLogicalViewport(this.scale);
    const cx = width / 2;
    const cy = height / 2;

    const container = this.add.container(0, 0).setDepth(355);
    const backdrop = this.add
      .rectangle(0, 0, width, height, UI_THEME.scrimBg, 0.82)
      .setOrigin(0, 0)
      .setInteractive();

    const isArcane = kind === 'arcane';
    const heading = this.add
      .text(cx, cy - 118, isArcane ? 'Cofre Arcano' : 'Reliquia de Era', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: width < 640 ? '21px' : '26px',
        fontStyle: '600',
        color: isArcane ? '#d8b4fe' : UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const haloGlow = this.add
      .circle(cx, cy, 42, isArcane ? 0x7c3aed : UI_THEME.gold, 0.24)
      .setStrokeStyle(2.5, isArcane ? 0xd8b4fe : 0xfef08a, 0.78)
      .setBlendMode(Phaser.BlendModes.ADD);

    const flashBackdrop = this.add
      .rectangle(0, 0, width, height, isArcane ? 0xa855f7 : 0xfef08a, 0)
      .setOrigin(0, 0)
      .setBlendMode(Phaser.BlendModes.ADD);

    const flashRing = this.add
      .circle(cx, cy, 32, isArcane ? 0xc084fc : 0xfef08a, 0.85)
      .setStrokeStyle(4, 0xffffff, 0.96)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setVisible(false);

    const visual = resolveSpriteVisual(
      this.textures,
      gameConfig.chest.textureKey,
      gameConfig.chest.spritePath,
    );
    const chestSprite = this.add
      .sprite(cx, cy, visual.textureKey)
      .setDisplaySize(44, 44);
    if (isArcane) {
      chestSprite.setTint(0xa855f7);
    } else if (!visual.isCustomSprite) {
      chestSprite.setTint(parseHexColor(gameConfig.chest.color));
    }

    container.add([backdrop, flashBackdrop, haloGlow, heading, chestSprite, flashRing]);

    const { diamondKey, circleKey, squareKey } = gameConfig.textures;
    const sparkKeys = [diamondKey, circleKey, squareKey];
    const sparkTints = isArcane
      ? ([0xe9d5ff, 0xc084fc, 0xa855f7, 0xffffff] as const)
      : CHEST_SPARK_TINTS;
    const sparks: ChestSequenceSpark[] = [];
    for (let i = 0; i < CHEST_SPARK_COUNT; i += 1) {
      const angle = (Math.PI * 2 * i) / CHEST_SPARK_COUNT + (Math.random() - 0.5) * 0.24;
      const speed = 175 + Math.random() * 230;
      const baseSize = 5 + Math.random() * 8;
      const sparkSprite = this.add
        .sprite(cx, cy, sparkKeys[i % sparkKeys.length])
        .setDisplaySize(baseSize, baseSize)
        .setTint(sparkTints[i % sparkTints.length])
        .setBlendMode(Phaser.BlendModes.ADD)
        .setVisible(false);
      container.add(sparkSprite);
      sparks.push({
        sprite: sparkSprite,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        spin: (Math.random() - 0.5) * 12,
        lifeMs: 0,
        maxLifeMs: 300 + Math.random() * 140,
        baseSize,
      });
    }

    this.chestSequence = {
      container,
      chestSprite,
      haloGlow,
      flashRing,
      flashBackdrop,
      sparks,
      elapsedMs: 0,
      durationMs: CHEST_SEQUENCE_DURATION_MS,
      burstTriggered: false,
      baseX: cx,
      baseY: cy,
      kind,
    };
  }

  private updateChestSequence(dtMs: number, dtSeconds: number): void {
    const seq = this.chestSequence;
    if (!seq) {
      return;
    }

    seq.elapsedMs += dtMs;

    if (!seq.burstTriggered) {
      const preT = clamp(seq.elapsedMs / CHEST_BURST_MS, 0, 1);
      const easedSize = 44 + 78 * (1 - Math.pow(1 - preT, 2));
      const amp = 1.2 + preT * preT * 11;
      const shakeX = Math.sin(seq.elapsedMs * 0.14) * amp;
      const shakeY = Math.cos(seq.elapsedMs * 0.19) * amp * 0.75;
      const rotJitter = Math.sin(seq.elapsedMs * 0.11) * (0.04 + preT * 0.14);

      seq.chestSprite
        .setPosition(seq.baseX + shakeX, seq.baseY + shakeY)
        .setDisplaySize(easedSize, easedSize)
        .setRotation(rotJitter);
      seq.haloGlow
        .setPosition(seq.baseX, seq.baseY)
        .setScale(1 + preT * 1.35)
        .setAlpha(0.24 + preT * 0.45);

      if (seq.elapsedMs >= CHEST_BURST_MS) {
        this.triggerChestBurst(seq);
      }
      return;
    }

    const postMs = seq.elapsedMs - CHEST_BURST_MS;
    const postDuration = Math.max(1, seq.durationMs - CHEST_BURST_MS);
    const postT = clamp(postMs / postDuration, 0, 1);

    const chestSize = 134 - 18 * postT;
    seq.chestSprite
      .setPosition(seq.baseX, seq.baseY)
      .setDisplaySize(chestSize, chestSize)
      .setRotation(0);

    seq.flashRing
      .setScale(0.4 + postT * 12)
      .setAlpha(0.95 * (1 - postT));
    seq.flashBackdrop.setAlpha(0.26 * Math.max(0, 1 - postT * 2.2));
    seq.haloGlow.setScale(2.35 + postT * 1.4).setAlpha(0.68 * (1 - postT));

    for (let i = 0; i < seq.sparks.length; i += 1) {
      const spark = seq.sparks[i];
      spark.lifeMs += dtMs;
      const lifeRatio = clamp(spark.lifeMs / spark.maxLifeMs, 0, 1);
      spark.sprite.x += spark.vx * dtSeconds;
      spark.sprite.y += spark.vy * dtSeconds;
      spark.vx *= 0.96;
      spark.vy *= 0.96;
      spark.sprite.rotation += spark.spin * dtSeconds;
      const s = spark.baseSize * Math.max(0.2, 1 - lifeRatio * 0.7);
      spark.sprite.setDisplaySize(s, s).setAlpha(1 - lifeRatio);
    }

    if (seq.elapsedMs >= seq.durationMs) {
      const kind = seq.kind;
      this.destroyChestSequence();
      if (kind === 'arcane') {
        this.openArcanaModal('chest');
      } else {
        this.openLevelUpModal(true);
      }
    }
  }

  private triggerChestBurst(seq: ChestSequenceState): void {
    seq.burstTriggered = true;
    seq.flashRing.setPosition(seq.baseX, seq.baseY).setScale(0.4).setAlpha(0.95).setVisible(true);
    seq.flashBackdrop.setAlpha(seq.kind === 'arcane' ? 0.4 : 0.28);

    if (this.getSaveSystem()?.getSettings().screenShake ?? true) {
      this.cameras.main.shake(220, 0.0065);
      const gameScene = this.scene.get(SCENE_KEYS.GAME) as Phaser.Scene | undefined;
      gameScene?.cameras?.main?.shake(220, 0.0055);
    }

    for (let i = 0; i < seq.sparks.length; i += 1) {
      seq.sparks[i].sprite
        .setPosition(seq.baseX, seq.baseY)
        .setAlpha(1)
        .setVisible(true);
    }
  }

  private destroyChestSequence(): void {
    if (!this.chestSequence) {
      return;
    }
    this.chestSequence.container.removeAll(true);
    this.chestSequence.container.destroy();
    this.chestSequence = undefined;
  }

  private destroyLevelUpModalContents(): void {
    for (let i = 0; i < this.cardVisuals.length; i += 1) {
      this.cardVisuals[i].scaleTween?.stop();
      this.cardVisuals[i].legendaryAura?.destroy();
    }
    this.cardVisuals = [];
    this.levelUpContainer?.removeAll(true);
  }

  private maybeOpenStartingArcana(): void {
    if (this.isShutDown || this.isPlayerDying) {
      return;
    }
    const state = this.getGameState();
    if (!state || state.arcanas.length > 0) {
      return;
    }
    this.openArcanaModal('start');
  }

  /** Offers three unowned violet Pacts; the chosen one applies immediately. */
  private openArcanaModal(origin: 'start' | 'chest'): void {
    const state = this.getGameState();
    if (!state || this.isPlayerDying) {
      return;
    }

    const available = arcanasData.filter((arcana) => !state.hasArcana(arcana.effect));
    if (available.length === 0) {
      this.activeModal = 'none';
      if (this.scene.isPaused(SCENE_KEYS.GAME)) {
        this.scene.resume(SCENE_KEYS.GAME);
      }
      return;
    }

    for (let i = available.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = available[i];
      available[i] = available[j];
      available[j] = tmp;
    }

    this.arcanaOrigin = origin;
    this.arcanaChoices = available.slice(0, 3);
    this.arcanaFocusedIndex = 0;
    this.activeModal = 'arcana';
    this.modalOpenedAtMs = performance.now();
    this.getAudioSystem()?.playArcanaOpen();
    this.pauseContainer?.setVisible(false);
    this.destroyLevelUpModalContents();
    this.levelUpContainer?.setVisible(false);
    this.resetAllInputs();

    if (!this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.pause(SCENE_KEYS.GAME);
    }

    this.rebuildArcanaModalLayout();
    this.arcanaContainer?.setVisible(true);
  }

  private rebuildArcanaModalLayout(): void {
    const container = this.arcanaContainer;
    if (!container || this.arcanaChoices.length === 0) {
      return;
    }
    this.destroyArcanaModalContents();

    const { width, height, dpr } = getLogicalViewport(this.scale);
    const cx = width / 2;
    const isWide = width >= 760;
    const titleY = isWide ? Math.max(52, height * 0.16) : Math.max(34, height * 0.07);
    const subtitleY = titleY + (isWide ? 26 : 20);
    const subtitle =
      this.arcanaOrigin === 'start'
        ? 'Elige tu primer Pacto Cronológico'
        : 'El Cofre Arcano revela un nuevo Pacto';

    const backdrop = this.add
      .rectangle(0, 0, width, height, 0x0b0414, 0.88)
      .setOrigin(0, 0)
      .setInteractive();
    const mysticVeil = this.add
      .circle(cx, height * 0.55, Math.min(width, height) * 0.44, 0x7c3aed, 0.1)
      .setBlendMode(Phaser.BlendModes.ADD);

    const title = this.add
      .text(cx, titleY, 'PACTO CRONOLÓGICO', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: isWide ? '27px' : '21px',
        fontStyle: '600',
        color: '#e9d5ff',
        resolution: dpr,
      })
      .setOrigin(0.5);

    const hint = this.add
      .text(cx, subtitleY, subtitle, {
        fontFamily: UI_FONTS.BODY,
        fontSize: isWide ? '13px' : '11px',
        color: '#c4b5fd',
        resolution: dpr,
      })
      .setOrigin(0.5);

    container.add([backdrop, mysticVeil, title, hint]);

    const choices = this.arcanaChoices;
    if (isWide) {
      const cardW = Math.min(240, Math.floor((width - 96) / 3));
      const cardH = 272;
      const gap = 20;
      const totalW = cardW * choices.length + gap * (choices.length - 1);
      const startX = cx - totalW / 2 + cardW / 2;
      const cardY = Math.max(subtitleY + 152, height * 0.52);
      for (let i = 0; i < choices.length; i += 1) {
        this.addArcanaCard(
          startX + i * (cardW + gap),
          cardY,
          cardW,
          cardH,
          choices[i],
          i,
          false,
          container,
        );
      }
    } else {
      const cardW = Math.min(360, width - 28);
      const gap = 10;
      const availableH = height - subtitleY - 52;
      const cardH = Math.max(104, Math.min(136, Math.floor(availableH / 3) - gap));
      const startY = subtitleY + 22 + cardH / 2;
      for (let i = 0; i < choices.length; i += 1) {
        this.addArcanaCard(
          cx,
          startY + i * (cardH + gap),
          cardW,
          cardH,
          choices[i],
          i,
          true,
          container,
        );
      }
    }

    this.refreshArcanaFocusVisuals();
    container.setVisible(true);
  }

  private addArcanaCard(
    x: number,
    y: number,
    width: number,
    height: number,
    arcana: ArcanaConfig,
    index: number,
    compact: boolean,
    parent: Phaser.GameObjects.Container,
  ): void {
    const card = this.add.container(x, y);
    const accent = parseHexColor(arcana.accentColor);
    const glow = this.add
      .circle(0, 0, Math.max(width, height) * 0.46, 0x7c3aed, 0.16)
      .setBlendMode(Phaser.BlendModes.ADD);
    const surface = this.add.graphics();

    const paint = (focused: boolean): void => {
      surface.clear();
      surface.fillStyle(0x170a2b, 0.97);
      surface.fillRoundedRect(-width / 2, -height / 2, width, height, 14);
      surface.lineStyle(focused ? 3 : 1.6, focused ? 0xe9d5ff : accent, focused ? 1 : 0.8);
      surface.strokeRoundedRect(-width / 2, -height / 2, width, height, 14);
      surface.lineStyle(1, 0xa855f7, focused ? 0.44 : 0.2);
      surface.strokeRoundedRect(-width / 2 + 6, -height / 2 + 6, width - 12, height - 12, 10);
      surface.fillStyle(accent, focused ? 0.24 : 0.12);
      surface.fillRoundedRect(-width / 2 + 1, -height / 2 + 16, 3, height - 32, 2);
    };
    paint(false);
    this.arcanaCardPaints.push(paint);

    this.tweens.add({
      targets: glow,
      alpha: { from: 0.1, to: 0.32 },
      scaleX: { from: 1, to: 1.08 },
      scaleY: { from: 1, to: 1.08 },
      duration: 1500,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    const motes: Phaser.GameObjects.Arc[] = [];
    for (let i = 0; i < 3; i += 1) {
      const mote = this.add
        .circle((i - 1) * width * 0.24, height * 0.12, 2 + i, 0xe9d5ff, 0.7)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({
        targets: mote,
        y: mote.y - 24,
        alpha: 0,
        duration: 1500 + i * 260,
        delay: i * 280,
        repeat: -1,
        ease: 'Sine.easeOut',
      });
      motes.push(mote);
    }

    // Violet medallion with a dedicated vector emblem for this Pact.
    const medallionSize = compact
      ? Math.max(22, Math.min(28, height * 0.22))
      : 62;
    const medallionY = compact
      ? -height / 2 + medallionSize / 2 + 4
      : -height / 2 + 62;
    const medallion = createArcanaMedallion(
      this,
      0,
      medallionY,
      medallionSize,
      arcana.effect,
      accent,
    );

    // Cascading text block: every line starts where the previous one ends.
    // A fixed offset made two-line names ("Imán Gravitacional") overlap the
    // PACTO MORADO label and pushed the description onto the name.
    const label = this.add
      .text(
        0,
        compact ? medallionY + medallionSize / 2 + 6 : -height / 2 + 100,
        'PACTO MORADO',
        {
          fontFamily: UI_FONTS.BODY,
          fontSize: compact ? '9px' : '10px',
          fontStyle: '700',
          color: '#c4b5fd',
          resolution: getRenderDpr(),
        },
      )
      .setOrigin(0.5, 0);

    const name = this.add
      .text(0, label.y + label.height + (compact ? 2 : 4), arcana.name, {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: compact ? '14px' : '21px',
        fontStyle: '700',
        color: '#ffffff',
        wordWrap: { width: width - 32 },
        align: 'center',
        lineSpacing: compact ? 1 : 2,
        resolution: getRenderDpr(),
      })
      .setOrigin(0.5, 0);

    const descriptionTop = name.y + name.height + (compact ? 3 : 6);
    const descriptionBottomLimit = height / 2 - (compact ? 6 : 10);
    let descriptionSize = compact ? 10 : 13;
    const description = this.add
      .text(0, descriptionTop, arcana.description, {
        fontFamily: UI_FONTS.BODY,
        fontSize: `${descriptionSize}px`,
        fontStyle: '500',
        color: '#e4d4ff',
        wordWrap: { width: width - 34 },
        align: 'center',
        lineSpacing: compact ? 2 : 3,
        resolution: getRenderDpr(),
      })
      .setOrigin(0.5, 0);

    // Reserve the remaining card space: shrink the copy instead of spilling
    // it over the border on short landscape screens.
    while (
      description.height > descriptionBottomLimit - descriptionTop &&
      descriptionSize > 9
    ) {
      descriptionSize -= 1;
      description.setFontSize(descriptionSize);
    }

    // Keycap [1] / [2] / [3] in the top-left corner, matching the level-up cards.
    const keyX = -width / 2 + 26;
    const keyY = -height / 2 + 20;
    const keycapBg = this.add.graphics();
    drawCraftedSurface(keycapBg, keyX, keyY, 32, 22, {
      fillColor: 0x2a1044,
      strokeColor: accent,
      strokeAlpha: 0.5,
      strokeWidth: 1,
      radius: 6,
      topHighlightAlpha: 0.08,
    });
    const key = this.add
      .text(keyX, keyY, `[${index + 1}]`, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '700',
        color: '#ede9fe',
        resolution: getRenderDpr(),
      })
      .setOrigin(0.5);

    const hitZone = this.add
      .zone(0, 0, width, height)
      .setInteractive({ useHandCursor: true });
    hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
      this.arcanaFocusedIndex = index;
      this.refreshArcanaFocusVisuals();
    });
    hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => this.selectArcana(index));

    card.add([
      glow,
      surface,
      ...motes,
      medallion,
      label,
      name,
      description,
      keycapBg,
      key,
      hitZone,
    ]);
    // The copy must never cover the keycap or leave the card.
    const textBottom = description.y + description.height;
    if (textBottom > descriptionBottomLimit + 2) {
      description.setVisible(false);
    }
    parent.add(card);
  }

  private refreshArcanaFocusVisuals(): void {
    for (let i = 0; i < this.arcanaCardPaints.length; i += 1) {
      this.arcanaCardPaints[i](i === this.arcanaFocusedIndex);
    }
  }

  private moveArcanaFocus(delta: number): void {
    if (this.activeModal !== 'arcana' || this.arcanaChoices.length === 0) {
      return;
    }
    const count = this.arcanaChoices.length;
    this.arcanaFocusedIndex = (this.arcanaFocusedIndex + delta + count) % count;
    this.refreshArcanaFocusVisuals();
  }

  private selectArcana(index: number): void {
    const state = this.getGameState();
    const chosen = this.arcanaChoices[index];
    if (
      this.activeModal !== 'arcana' ||
      this.isPlayerDying ||
      this.isWithinSafetyLock() ||
      !state ||
      !chosen ||
      !state.applyArcana(chosen)
    ) {
      return;
    }

    this.getAudioSystem()?.playCardSelect();
    this.updateProgressionHud();
    this.currentUpgradeChoices = [];
    this.arcanaChoices = [];
    this.destroyArcanaModalContents();
    this.activeModal = 'none';
    this.resetAllInputs();

    if (this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.resume(SCENE_KEYS.GAME);
    }
  }

  private destroyArcanaModalContents(): void {
    this.arcanaCardPaints = [];
    this.arcanaContainer?.removeAll(true);
    this.arcanaContainer?.setVisible(false);
  }

  /** Post-victory choice: close the run or keep the build in Overload. */
  private openVictoryDecisionModal(): void {
    this.destroyVictoryModal();
    this.activeModal = 'victory';
    this.modalOpenedAtMs = performance.now();
    this.pauseContainer?.setVisible(false);
    this.levelUpContainer?.setVisible(false);
    this.resetAllInputs();

    if (!this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.pause(SCENE_KEYS.GAME);
    }

    const { width, height, dpr } = getLogicalViewport(this.scale);
    const cx = width / 2;
    const cy = height / 2;
    const panelW = Math.min(460, width - 32);
    const panelH = Math.min(360, height - 32);

    const container = this.add.container(0, 0).setDepth(360);
    const backdrop = this.add
      .rectangle(0, 0, width, height, UI_THEME.scrimBg, 0.86)
      .setOrigin(0, 0)
      .setInteractive();
    const panelBg = this.add.graphics();
    drawCraftedSurface(panelBg, cx, cy, panelW, panelH, {
      fillColor: UI_THEME.cardBg,
      strokeColor: UI_THEME.gold,
      strokeAlpha: 0.45,
      strokeWidth: 1,
      radius: 16,
      topHighlightAlpha: 0.1,
    });

    const title = this.add
      .text(cx, cy - 118, 'El Núcleo Omega ha caído', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: '24px',
        fontStyle: '600',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);
    const subtitle = this.add
      .text(cx, cy - 84, 'Elige el destino de tu build', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '13px',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const claim = createCraftedButton(this, {
      x: cx,
      y: cy + 4,
      width: panelW - 64,
      height: 46,
      label: 'Reclamar Victoria',
      variant: 'primary',
      fontSize: 16,
      onClick: () => this.claimVictory(),
    });
    const endless = createCraftedButton(this, {
      x: cx,
      y: cy + 62,
      width: panelW - 64,
      height: 46,
      label: 'Sobrecarga Infinita',
      variant: 'secondary',
      fontSize: 15,
      onClick: () => this.startEndlessFromModal(),
    });
    const hint = this.add
      .text(cx, cy + 112, 'Cada 45 s sube una oleada: enemigos y jefes de todas las eras.', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        color: UI_THEME.textMuted,
        align: 'center',
        wordWrap: { width: panelW - 64 },
        resolution: dpr,
      })
      .setOrigin(0.5);

    container.add([backdrop, panelBg, title, subtitle, claim, endless, hint]);
    this.victoryContainer = container;
  }

  private claimVictory(): void {
    if (this.activeModal !== 'victory') {
      return;
    }
    this.destroyVictoryModal();
    this.activeModal = 'none';
    this.resetAllInputs();
    this.game.events.emit(GAME_EVENTS.CLAIM_VICTORY);
  }

  private startEndlessFromModal(): void {
    if (this.activeModal !== 'victory') {
      return;
    }
    this.destroyVictoryModal();
    this.activeModal = 'none';
    this.resetAllInputs();
    if (this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.resume(SCENE_KEYS.GAME);
    }
    this.game.events.emit(GAME_EVENTS.START_ENDLESS);
  }

  private destroyVictoryModal(): void {
    this.victoryContainer?.destroy();
    this.victoryContainer = undefined;
  }

  private openLevelUpModal(useChestWeights: boolean): void {
    if (this.isPlayerDying) {
      return;
    }
    this.activeModal = 'levelup';
    this.focusedCardIndex = 0;
    this.shouldAnimateLevelUp = true;
    this.modalOpenedAtMs = performance.now();
    this.pauseContainer?.setVisible(false);
    this.resetAllInputs();

    if (!this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.pause(SCENE_KEYS.GAME);
    }

    const state = this.getGameState();
    this.currentRollUsesChestWeights = useChestWeights;
    const weightOverride = useChestWeights ? upgradesData.chestRarityWeights : undefined;
    this.currentUpgradeChoices = state
      ? state.rollUpgradeChoices(3, upgradesData, Math.random, weightOverride)
      : [];
    if (this.currentUpgradeChoices.length === 0) {
      this.destroyLevelUpModalContents();
      this.activeModal = 'none';
      this.pendingChestPicks = 0;
      this.pendingChestTotal = 0;
      this.pendingFinalVictory = false;
      this.levelUpContainer?.setVisible(false);
      if (this.scene.isPaused(SCENE_KEYS.GAME)) {
        this.scene.resume(SCENE_KEYS.GAME);
      }
      return;
    }
    this.rebuildLevelUpModalLayout();
    this.levelUpContainer?.setVisible(true);
    this.updateProgressionHud();

    if (this.currentUpgradeChoices.some((choice) => choice.rarity === 'legendary')) {
      this.getAudioSystem()?.playLegendaryAppear();
    }
  }

  private onUpgradeKey(index: number): void {
    if (this.isPlayerDying || this.activeModal !== 'levelup' || this.isWithinSafetyLock()) {
      return;
    }
    this.selectUpgrade(index);
  }

  private selectUpgrade(index: number): void {
    const chosen = this.currentUpgradeChoices[index];
    const state = this.getGameState();
    if (!chosen || !state) {
      return;
    }

    this.getAudioSystem()?.playCardSelect();
    const coinsGranted = state.applyUpgrade(chosen);
    if (coinsGranted > 0) {
      const saveSystem = this.registry.get(REGISTRY_KEYS.SAVE_SYSTEM) as SaveSystem | undefined;
      saveSystem?.addCoins(coinsGranted);
      this.getAudioSystem()?.playCoinPickup();
    }
    this.game.events.emit(GAME_EVENTS.UPGRADE_SELECTED, chosen);
    this.updateProgressionHud();
    this.advanceLevelUpFlow();
  }

  /** Shared tail of any level-up step: card picked, skipped or banished. */
  private advanceLevelUpFlow(): void {
    const state = this.getGameState();
    if (!state) {
      return;
    }

    if (this.pendingChestPicks > 1) {
      this.pendingChestPicks -= 1;
      this.getAudioSystem()?.playChestStep();
      this.openLevelUpModal(true);
      return;
    }

    if (this.pendingChestPicks === 1) {
      this.pendingChestPicks = 0;
      this.pendingChestTotal = 0;
      if (this.pendingFinalVictory) {
        this.pendingFinalVictory = false;
        this.currentUpgradeChoices = [];
        this.destroyLevelUpModalContents();
        this.levelUpContainer?.setVisible(false);
        this.openVictoryDecisionModal();
        return;
      }
    }

    if (state.consumeLevelUp()) {
      this.getAudioSystem()?.playLevelUp();
      this.openLevelUpModal(false);
      return;
    }

    this.currentUpgradeChoices = [];
    this.destroyLevelUpModalContents();
    this.levelUpContainer?.setVisible(false);
    this.activeModal = 'none';
    this.resetAllInputs();

    if (this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.resume(SCENE_KEYS.GAME);
    }
  }

  /** Rolls a fresh set with the same rarity table as the current modal. */
  private rerollLevelUpChoices(): boolean {
    const state = this.getGameState();
    if (!state) {
      return false;
    }
    const weightOverride = this.currentRollUsesChestWeights
      ? upgradesData.chestRarityWeights
      : undefined;
    this.currentUpgradeChoices = state.rollUpgradeChoices(
      3,
      upgradesData,
      Math.random,
      weightOverride,
    );
    if (this.currentUpgradeChoices.length === 0) {
      return false;
    }
    this.focusedCardIndex = Math.min(this.focusedCardIndex, this.currentUpgradeChoices.length - 1);
    this.rebuildLevelUpModalLayout();
    return true;
  }

  private performReroll(): void {
    if (this.activeModal !== 'levelup' || this.isPlayerDying || this.isWithinSafetyLock()) {
      return;
    }
    const state = this.getGameState();
    if (!state || !state.consumeReroll()) {
      return;
    }
    this.getAudioSystem()?.playCardSelect();
    // Re-arm the lock so a held key cannot burn both a reroll and a banish.
    this.modalOpenedAtMs = performance.now();
    this.focusedCardIndex = 0;
    if (!this.rerollLevelUpChoices()) {
      this.closeLevelUpWithoutCard();
      return;
    }
    if (this.currentUpgradeChoices.some((choice) => choice.rarity === 'legendary')) {
      this.getAudioSystem()?.playLegendaryAppear();
    }
  }

  private performSkip(): void {
    if (this.activeModal !== 'levelup' || this.isPlayerDying || this.isWithinSafetyLock()) {
      return;
    }
    const state = this.getGameState();
    if (!state || state.skipUpgrade() <= 0) {
      return;
    }
    this.getAudioSystem()?.playCardSelect();
    this.updateProgressionHud();
    this.advanceLevelUpFlow();
  }

  private performBanish(): void {
    if (this.activeModal !== 'levelup' || this.isPlayerDying || this.isWithinSafetyLock()) {
      return;
    }
    const state = this.getGameState();
    const chosen = this.currentUpgradeChoices[this.focusedCardIndex];
    if (!state || !chosen || !state.banishUpgrade(chosen.id)) {
      return;
    }
    this.getAudioSystem()?.playCardSelect();
    this.modalOpenedAtMs = performance.now();
    this.focusedCardIndex = 0;
    if (!this.rerollLevelUpChoices()) {
      this.closeLevelUpWithoutCard();
    }
  }

  private closeLevelUpWithoutCard(): void {
    this.currentUpgradeChoices = [];
    this.destroyLevelUpModalContents();
    this.levelUpContainer?.setVisible(false);
    this.activeModal = 'none';
    this.resetAllInputs();
    if (this.scene.isPaused(SCENE_KEYS.GAME)) {
      this.scene.resume(SCENE_KEYS.GAME);
    }
  }

  /** Bottom strip of the level-up sheet: one button per Forge action. */
  private addLevelUpActionRow(cx: number, y: number, width: number): void {
    const state = this.getGameState();
    const gap = 8;
    const buttonW = (width - gap * 2) / 3;
    const rerolls = state?.rerollsRemaining ?? 0;
    const skips = state?.skipsRemaining ?? 0;
    const banishes = state?.banishesRemaining ?? 0;
    const defs = [
      {
        label: 'Recambiar [R]',
        detail: `${rerolls} restantes`,
        enabled: rerolls > 0,
        action: () => this.performReroll(),
      },
      {
        label: 'Saltar [X]',
        detail: `+${state?.getSkipXpReward() ?? 0} XP`,
        enabled: skips > 0,
        action: () => this.performSkip(),
      },
      {
        label: 'Desterrar [B]',
        detail: `${banishes} restantes`,
        enabled: banishes > 0,
        action: () => this.performBanish(),
      },
    ];

    for (let i = 0; i < defs.length; i += 1) {
      const def = defs[i];
      const button = this.createLevelUpActionButton(
        cx - width / 2 + buttonW / 2 + i * (buttonW + gap),
        y,
        buttonW,
        34,
        def.label,
        def.detail,
        def.enabled,
        def.action,
      );
      this.levelUpContainer?.add(button);
    }
  }

  private createLevelUpActionButton(
    x: number,
    y: number,
    width: number,
    height: number,
    label: string,
    detail: string,
    enabled: boolean,
    onClick: () => void,
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y);
    const surface = this.add.graphics();
    drawCraftedSurface(surface, 0, 0, width, height, {
      fillColor: enabled ? UI_THEME.raisedBg : UI_THEME.cardBg,
      strokeColor: enabled ? UI_THEME.bronze : UI_THEME.textPrimaryNum,
      strokeAlpha: enabled ? 0.55 : 0.12,
      strokeWidth: 1,
      radius: 8,
      topHighlightAlpha: enabled ? 0.08 : 0.02,
    });
    const labelText = this.add
      .text(0, -5, label, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        fontStyle: '600',
        color: enabled ? UI_THEME.textPrimary : UI_THEME.textMuted,
        resolution: getRenderDpr(),
      })
      .setOrigin(0.5);
    const detailText = this.add
      .text(0, 9, detail, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '11px',
        color: UI_THEME.textMuted,
        resolution: getRenderDpr(),
      })
      .setOrigin(0.5);
    container.add([surface, labelText, detailText]);

    if (enabled) {
      const zone = this.add
        .zone(0, 0, width, height)
        .setInteractive({ useHandCursor: true });
      zone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        if (!this.isWithinSafetyLock()) {
          onClick();
        }
      });
      container.add(zone);
    } else {
      container.setAlpha(0.6);
    }
    return container;
  }

  private resetAllInputs(): void {
    this.resetJoystick();
    this.input.keyboard?.resetKeys();
    const pointers = this.input.manager?.pointers;
    if (pointers) {
      for (let i = 0; i < pointers.length; i += 1) {
        pointers[i].reset();
      }
    }
  }

  private onResize(): void {
    const { width, height } = syncUiCameraForDpr(this);
    const margin = gameConfig.ui.hudMargin;
    const barHeight = gameConfig.ui.xpBarHeight;
    const topOffset = barHeight + 10;
    const controlCenterY = topOffset + this.topControlHeight / 2;

    this.xpBarBg?.setSize(width, barHeight);
    this.xpLabelText?.setPosition(width / 2, barHeight / 2);

    this.eraClockText?.setPosition(width / 2, topOffset);
    this.eraBannerText?.setPosition(width / 2, topOffset + 62);
    this.eventBanner?.setPosition(width / 2, topOffset + 104);

    this.pauseButtonContainer?.setPosition(
      width - margin - this.pauseButtonWidth / 2,
      controlCenterY,
    );
    this.muteButtonContainer?.setPosition(
      width - margin - this.pauseButtonWidth - 8 - this.topControlHeight / 2,
      controlCenterY,
    );
    const ultimateCenter = this.getUltimateButtonCenter(this.ultimateButtonSize);
    this.ultimateButton?.setPosition(ultimateCenter.x, ultimateCenter.y);
    if (this.ultimateTutorial) {
      this.hideUltimateTutorial(false);
      if (this.getGameState()?.canCastUltimate()) {
        this.showUltimateTutorial();
      }
    }
    this.debugPanel?.setLayout(width, height);
    this.settingsModal?.layout();

    if (this.activeModal === 'pause') {
      this.rebuildPauseMenuLayout(false);
    } else if (this.activeModal === 'levelup') {
      this.rebuildLevelUpModalLayout();
    } else if (this.activeModal === 'chest' && this.chestSequence) {
      this.chestSequence.baseX = width / 2;
      this.chestSequence.baseY = height / 2;
    } else if (this.activeModal === 'arcana') {
      this.rebuildArcanaModalLayout();
    } else if (this.activeModal === 'victory') {
      this.openVictoryDecisionModal();
    }
    this.rebuildDamageVignetteLayout();
  }

  private onPointerDown(
    pointer: Phaser.Input.Pointer,
    currentlyOver: Phaser.GameObjects.GameObject[],
  ): void {
    if (
      this.isPlayerDying ||
      this.activeModal !== 'none' ||
      currentlyOver.length > 0 ||
      this.activePointerId !== null
    ) {
      return;
    }

    const dpr = getRenderDpr();
    this.activePointerId = pointer.id;
    this.originX = pointer.x / dpr;
    this.originY = pointer.y / dpr;

    this.baseRing?.setPosition(this.originX, this.originY).setVisible(true);
    this.knobImage?.setPosition(this.originX, this.originY).setVisible(true);

    this.joystickState.active = true;
    this.joystickState.x = 0;
    this.joystickState.y = 0;
  }

  private onPointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.isPlayerDying || this.activeModal !== 'none' || pointer.id !== this.activePointerId) {
      return;
    }
    if (!pointer.isDown) {
      this.resetJoystick();
      return;
    }

    const dpr = getRenderDpr();
    const { maxDistance, deadZone } = gameConfig.joystick;
    const output = computeJoystickOutput(
      this.originX,
      this.originY,
      pointer.x / dpr,
      pointer.y / dpr,
      maxDistance,
      deadZone,
    );

    this.knobImage?.setPosition(output.knobX, output.knobY);
    this.joystickState.active = true;
    this.joystickState.x = output.vector.x;
    this.joystickState.y = output.vector.y;
  }

  private onPointerUp(pointer: Phaser.Input.Pointer): void {
    if (pointer.id !== this.activePointerId) {
      return;
    }
    this.resetJoystick();
  }

  private resetJoystick(): void {
    this.activePointerId = null;
    this.baseRing?.setVisible(false);
    this.knobImage?.setVisible(false);
    this.joystickState.active = false;
    this.joystickState.x = 0;
    this.joystickState.y = 0;
  }

  private getFpsColor(fps: number): string {
    if (fps >= 50) return UI_THEME.positiveHex;
    if (fps >= 30) return UI_THEME.goldBrightHex;
    return UI_THEME.negativeHex;
  }

  private onShutdown(): void {
    this.isShutDown = true;

    this.input.off(Phaser.Input.Events.POINTER_DOWN, this.onPointerDown, this);
    this.input.off(Phaser.Input.Events.POINTER_MOVE, this.onPointerMove, this);
    this.input.off(Phaser.Input.Events.POINTER_UP, this.onPointerUp, this);
    this.input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onPointerUp, this);
    this.input.off(Phaser.Input.Events.GAME_OUT, this.resetJoystick, this);
    this.game.events.off(Phaser.Core.Events.BLUR, this.resetJoystick, this);
    this.game.events.off(GAME_EVENTS.RESET_INPUTS, this.resetJoystick, this);
    this.game.events.off(GAME_EVENTS.REQUEST_PAUSE, this.onRequestPause, this);
    this.game.events.off(GAME_EVENTS.PLAYER_DAMAGED, this.onPlayerDamaged, this);
    this.game.events.off(GAME_EVENTS.PLAYER_DYING, this.onPlayerDying, this);
    this.game.events.off(GAME_EVENTS.LEVEL_UP, this.onLevelUpTriggered, this);
    this.game.events.off(GAME_EVENTS.CHEST_OPENED, this.onChestOpened, this);
    this.game.events.off(GAME_EVENTS.ERA_CHANGED, this.onEraChanged, this);
    this.game.events.off(GAME_EVENTS.BOSS_SPAWNED, this.onBossSpawned, this);
    this.game.events.off(GAME_EVENTS.MINI_BOSS_SPAWNED, this.onMiniBossSpawned, this);
    this.game.events.off(GAME_EVENTS.EVENT_WAVE_STARTED, this.onEventWaveStarted, this);
    this.game.events.off(GAME_EVENTS.ENDLESS_WAVE_STARTED, this.onEndlessWaveStarted, this);
    this.game.events.off(GAME_EVENTS.WEAPON_FUSED, this.onWeaponFused, this);
    this.game.events.off(GAME_EVENTS.ULTIMATE_FIRED, this.onUltimateFired, this);
    this.game.events.off(GAME_EVENTS.SETTINGS_CHANGED, this.onSettingsChanged, this);
    this.game.events.off(GAME_EVENTS.FRENZY_ACTIVATED, this.flashFrenzyEdges, this);
    this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);

    this.settingsModal?.destroy();
    this.settingsModal = undefined;

    this.ultimatePulseTween?.stop();
    this.ultimatePulseTween = undefined;
    this.ultimateGlowTween?.stop();
    this.ultimateGlowTween = undefined;
    this.ultimateTutorial?.destroy();
    this.ultimateTutorial = undefined;
    this.ultimateButton?.destroy();
    this.ultimateButton = undefined;
    this.destroyVictoryModal();

    if (this.modalKeys) {
      for (const key of Object.values(this.modalKeys)) {
        key.removeAllListeners();
        this.input.keyboard?.removeKey(key, true, false);
      }
      this.modalKeys = undefined;
    }

    this.debugPanel?.destroy();
    this.debugPanel = undefined;

    this.pauseButtonContainer?.destroy();
    this.muteButtonContainer?.destroy();
    this.frenzyContainer?.destroy();
    this.frenzyContainer = undefined;
    this.frenzyBarFill = undefined;
    this.frenzyLabelText = undefined;
    this.damageVignetteContainer?.removeAll(true);
    this.pauseContainer?.removeAll(true);
    this.destroyChestSequence();
    this.destroyLevelUpModalContents();
    this.destroyArcanaModalContents();
    this.pauseOptions = [];
    this.resetJoystick();
  }
}
