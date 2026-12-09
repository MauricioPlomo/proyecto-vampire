import Phaser from 'phaser';
import { REGISTRY_KEYS, SCENE_KEYS } from '../core/constants';
import type { GameState } from '../core/GameState';
import type { GameOverSummary } from '../core/types';
import type { SaveSystem } from '../systems/SaveSystem';
import {
  animateStaggeredEntrance,
  createCraftedButton,
  drawBronzeDivider,
  drawCraftedSurface,
  syncUiCameraForDpr,
  UI_FONTS,
  UI_THEME,
} from '../ui/theme';
import { formatClock } from './UIScene';

/**
 * End-of-run summary scene styled in warm obsidian, bronze, and evolutionary gold
 * with tabular metrics, fade-in transition, and staggered row reveal.
 */
export class GameOverScene extends Phaser.Scene {
  private summary: GameOverSummary = {
    victory: false,
    survivedMs: 0,
    eraName: 'Era de Piedra',
    eraIndex: 0,
    totalEras: 3,
    kills: 0,
    level: 1,
    coinsEarned: 0,
  };

  private container?: Phaser.GameObjects.Container;
  private openedAtMs = 0;
  private animateOnNextRebuild = true;
  private restartKeyR?: Phaser.Input.Keyboard.Key;
  private restartKeyEnter?: Phaser.Input.Keyboard.Key;
  private menuKeyEsc?: Phaser.Input.Keyboard.Key;
  private menuKeyM?: Phaser.Input.Keyboard.Key;

  constructor() {
    super(SCENE_KEYS.GAME_OVER);
  }

  public init(data?: GameOverSummary): void {
    this.openedAtMs = performance.now();
    this.animateOnNextRebuild = true;
    this.summary = data ?? {
      victory: false,
      survivedMs: 0,
      eraName: 'Era de Piedra',
      eraIndex: 0,
      totalEras: 3,
      kills: 0,
      level: 1,
      coinsEarned: 0,
    };
  }

  public create(): void {
    this.cameras.main.resetFX();
    this.cameras.main.setBackgroundColor(UI_THEME.voidBg);
    this.cameras.main.fadeIn(300, 11, 10, 9);

    this.container = this.add.container(0, 0);
    this.rebuildLayout();

    const keyboard = this.input.keyboard;
    if (keyboard) {
      const { KeyCodes } = Phaser.Input.Keyboard;
      this.restartKeyR = keyboard.addKey(KeyCodes.R, true);
      this.restartKeyEnter = keyboard.addKey(KeyCodes.ENTER, true);
      this.menuKeyEsc = keyboard.addKey(KeyCodes.ESC, true);
      this.menuKeyM = keyboard.addKey(KeyCodes.M, true);

      this.restartKeyR.on(Phaser.Input.Keyboard.Events.DOWN, this.tryQuickRestart, this);
      this.restartKeyEnter.on(Phaser.Input.Keyboard.Events.DOWN, this.tryQuickRestart, this);
      this.menuKeyEsc.on(Phaser.Input.Keyboard.Events.DOWN, this.tryReturnToMenu, this);
      this.menuKeyM.on(Phaser.Input.Keyboard.Events.DOWN, this.tryReturnToMenu, this);
    }

    this.scale.on(Phaser.Scale.Events.RESIZE, this.rebuildLayout, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.onShutdown, this);
  }

  private rebuildLayout(): void {
    if (!this.container) {
      return;
    }
    this.container.removeAll(true);

    const { width, height, dpr } = syncUiCameraForDpr(this);
    const cx = width / 2;
    const cy = height / 2;
    const panelW = Math.min(464, width - 32);
    const panelH = Math.min(476, height - 24);
    const compact = panelH < 410;

    const accentNum = this.summary.victory ? UI_THEME.gold : UI_THEME.negative;
    const titleHex = this.summary.victory ? UI_THEME.goldBrightHex : UI_THEME.negativeHex;
    const titleLabel = this.summary.victory ? 'Victoria' : 'Derrota';
    const subtitleLabel = this.summary.isNewRecord
      ? '¡Nuevo récord personal!'
      : this.summary.victory
        ? 'Has superado todas las eras'
        : 'Tu expedición ha terminado';
    const subtitleColor = this.summary.isNewRecord ? UI_THEME.goldBrightHex : UI_THEME.textSecondary;

    const saveSystem = this.registry.get(REGISTRY_KEYS.SAVE_SYSTEM) as SaveSystem | undefined;
    const totalCoins = saveSystem?.getCoins() ?? this.summary.coinsEarned;

    const panelBg = this.add.graphics();
    drawCraftedSurface(panelBg, cx, cy, panelW, panelH, {
      fillColor: UI_THEME.cardBg,
      strokeColor: accentNum,
      strokeAlpha: 0.35,
      strokeWidth: 1,
      radius: 16,
      topHighlightAlpha: 0.08,
    });
    this.container.add(panelBg);

    const headerGroup = this.add.container(0, 0);
    const titleY = cy - panelH / 2 + (compact ? 28 : 38);
    const dividerY = titleY + (compact ? 22 : 28);
    const subtitleY = dividerY + (compact ? 16 : 20);
    const title = this.add
      .text(cx, titleY, titleLabel, {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: compact ? '26px' : '32px',
        fontStyle: '600',
        color: titleHex,
        resolution: dpr,
      })
      .setOrigin(0.5);

    const divider = drawBronzeDivider(this, cx, dividerY, 76, 0.55);
    const subtitle = this.add
      .text(cx, subtitleY, subtitleLabel, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '13px',
        fontStyle: this.summary.isNewRecord ? '600' : '400',
        color: subtitleColor,
        resolution: dpr,
      })
      .setOrigin(0.5);

    headerGroup.add([title, divider, subtitle]);
    this.container.add(headerGroup);

    const rows: { label: string; value: string; valueColor?: string }[] = [
      { label: 'Tiempo sobrevivido', value: formatClock(this.summary.survivedMs) },
      {
        label: 'Era alcanzada',
        value: this.summary.endlessWave
          ? `Sobrecarga · Oleada ${this.summary.endlessWave}`
          : `${this.summary.eraName} (${this.summary.eraIndex + 1}/${this.summary.totalEras})`,
        valueColor: this.summary.endlessWave ? UI_THEME.goldBrightHex : undefined,
      },
      { label: 'Enemigos eliminados', value: `${this.summary.kills}` },
      { label: 'Nivel alcanzado', value: `${this.summary.level}` },
      {
        label: 'Monedas recogidas',
        value: `+${this.summary.coinsEarned} (Total: ${totalCoins})`,
        valueColor: UI_THEME.goldBrightHex,
      },
      {
        label: 'Evoluciones desbloqueadas',
        value: `${this.summary.fusions?.length ?? 0}`,
        valueColor: (this.summary.fusions?.length ?? 0) > 0 ? UI_THEME.goldBrightHex : undefined,
      },
      {
        label: 'Puntuación',
        value: `${this.summary.score ?? 0} pts${this.summary.isNewRecord ? ' · RÉCORD' : ''}`,
        valueColor: this.summary.isNewRecord ? UI_THEME.goldBrightHex : UI_THEME.textPrimary,
      },
      {
        label: 'Mejor marca',
        value: `${this.summary.bestScore ?? 0} pts`,
        valueColor: UI_THEME.textSecondary,
      },
    ];

    const rowGroups: Phaser.GameObjects.Container[] = [];
    const rowSpacing = compact ? 27 : 31;
    const rowH = compact ? 26 : 30;
    const startY = cy - panelH / 2 + (compact ? 98 : 126);

    for (let i = 0; i < rows.length; i += 1) {
      const y = startY + i * rowSpacing;
      const row = rows[i];
      const rowGroup = this.add.container(cx, y);

      const rowBg = this.add.graphics();
      drawCraftedSurface(rowBg, 0, 0, panelW - 48, rowH, {
        fillColor: UI_THEME.raisedBg,
        fillAlpha: 0.7,
        strokeColor: UI_THEME.textPrimaryNum,
        strokeAlpha: 0.06,
        radius: 8,
        topHighlightAlpha: 0,
      });

      const labelText = this.add
        .text(-(panelW - 48) / 2 + 14, 0, row.label, {
          fontFamily: UI_FONTS.BODY,
          fontSize: '13px',
          color: UI_THEME.textSecondary,
          resolution: dpr,
        })
        .setOrigin(0, 0.5);

      const valueText = this.add
        .text((panelW - 48) / 2 - 14, 0, row.value, {
          fontFamily: UI_FONTS.BODY,
          fontSize: '13px',
          fontStyle: '600',
          color: row.valueColor ?? UI_THEME.textPrimary,
          resolution: dpr,
        })
        .setOrigin(1, 0.5);

      rowGroup.add([rowBg, labelText, valueText]);
      rowGroups.push(rowGroup);
      this.container.add(rowGroup);
    }

    const btnW = panelW - 56;
    const btnH = compact ? 38 : 44;
    const replayBtnY = cy + panelH / 2 - (compact ? 74 : 92);
    const menuBtnY = cy + panelH / 2 - (compact ? 30 : 38);

    const replayBtn = createCraftedButton(this, {
      x: cx,
      y: replayBtnY,
      width: btnW,
      height: btnH,
      label: 'Reiniciar partida [R / Enter]',
      variant: 'primary',
      fontSize: 14,
      radius: 8,
      onClick: () => this.tryQuickRestart(),
    });

    const menuBtn = createCraftedButton(this, {
      x: cx,
      y: menuBtnY,
      width: btnW,
      height: compact ? 36 : 42,
      label: 'Menú principal [Esc]',
      variant: 'secondary',
      fontSize: 14,
      radius: 8,
      onClick: () => this.tryReturnToMenu(),
    });

    this.container.add([replayBtn, menuBtn]);

    if (this.animateOnNextRebuild) {
      this.animateOnNextRebuild = false;
      animateStaggeredEntrance(this, [...rowGroups, replayBtn, menuBtn], 20, 30, 0, 170, 0.96);
    }
  }

  private tryQuickRestart(): void {
    if (performance.now() - this.openedAtMs < 250) {
      return;
    }

    const state = this.registry.get(REGISTRY_KEYS.GAME_STATE) as GameState | undefined;
    state?.reset();
    this.scene.start(SCENE_KEYS.GAME);
  }

  private tryReturnToMenu(): void {
    if (performance.now() - this.openedAtMs < 250) {
      return;
    }

    this.scene.start(SCENE_KEYS.MENU);
  }

  private onShutdown(): void {
    this.scale.off(Phaser.Scale.Events.RESIZE, this.rebuildLayout, this);

    for (const key of [this.restartKeyR, this.restartKeyEnter, this.menuKeyEsc, this.menuKeyM]) {
      if (key) {
        key.removeAllListeners();
        this.input.keyboard?.removeKey(key, true, true);
      }
    }
    this.restartKeyR = undefined;
    this.restartKeyEnter = undefined;
    this.menuKeyEsc = undefined;
    this.menuKeyM = undefined;

    this.container?.removeAll(true);
  }
}
