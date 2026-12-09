import Phaser from 'phaser';
import { GAME_EVENTS } from '../core/constants';
import type { UserSettings } from '../core/types';
import type { AudioSystem } from '../systems/AudioSystem';
import type { SaveSystem } from '../systems/SaveSystem';
import {
  createCraftedButton,
  drawBronzeDivider,
  drawCraftedSurface,
  getLogicalViewport,
  getRenderDpr,
  UI_FONTS,
  UI_THEME,
} from './theme';

export interface SettingsModalOptions {
  saveSystem: SaveSystem;
  audioSystem?: AudioSystem;
  depth?: number;
  onClose?: () => void;
  onProgressReset?: () => void;
}

const BASE_WIDTH = 448;
const BASE_HEIGHT = 452;
const PANEL_MARGIN_X = 20;
const RESET_CONFIRM_MS = 4000;

/**
 * Reusable obsidian/bronze/gold settings overlay. Shared by the main menu and
 * the in-run pause screen, with 10% volume steps, ON/OFF switches, a safe
 * two-step progress reset and a developer-tab toggle.
 */
export class SettingsModal {
  private readonly scene: Phaser.Scene;
  private readonly options: SettingsModalOptions;
  private container?: Phaser.GameObjects.Container;
  private settings: Readonly<UserSettings>;
  private musicValueText?: Phaser.GameObjects.Text;
  private sfxValueText?: Phaser.GameObjects.Text;
  private toggleLabels = new Map<keyof UserSettings, Phaser.GameObjects.Text>();
  private resetButton?: Phaser.GameObjects.Container;
  private resetLabel?: Phaser.GameObjects.Text;
  private resetArmedUntilMs = 0;
  private closed = false;

  constructor(scene: Phaser.Scene, options: SettingsModalOptions) {
    this.scene = scene;
    this.options = options;
    this.settings = options.saveSystem.getSettings();
    this.build();
  }

  public isOpen(): boolean {
    return !this.closed && Boolean(this.container?.active);
  }

  public close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.container?.destroy(true);
    this.container = undefined;
    this.options.onClose?.();
  }

  /** Rebuilds the overlay after a viewport resize without losing its state. */
  public layout(): void {
    if (this.closed) {
      return;
    }
    this.settings = this.options.saveSystem.getSettings();
    this.build();
  }

  public destroy(): void {
    this.closed = true;
    this.container?.destroy(true);
    this.container = undefined;
  }

  private build(): void {
    this.container?.destroy(true);
    this.toggleLabels.clear();

    const { width, height, dpr } = getLogicalViewport(this.scene.scale);
    const cx = width / 2;
    const cy = height / 2;
    const scale = Math.min(1, (width - 16) / BASE_WIDTH, (height - 16) / BASE_HEIGHT);

    const root = this.scene.add
      .container(cx, cy)
      .setDepth(this.options.depth ?? 400)
      .setScale(scale);
    this.container = root;

    const scrim = this.scene.add
      .rectangle(0, 0, width / scale, height / scale, UI_THEME.scrimBg, 0.86)
      .setInteractive();
    root.add(scrim);

    const surface = this.scene.add.graphics();
    drawCraftedSurface(surface, 0, 0, BASE_WIDTH, BASE_HEIGHT, {
      fillColor: UI_THEME.cardBg,
      strokeColor: UI_THEME.bronze,
      strokeAlpha: 0.5,
      strokeWidth: 1.5,
      radius: 16,
      topHighlightAlpha: 0.1,
    });
    root.add(surface);

    const title = this.scene.add
      .text(0, -186, 'Ajustes', {
        fontFamily: UI_FONTS.DISPLAY,
        fontSize: '27px',
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        resolution: dpr,
      })
      .setOrigin(0.5);
    root.add(title);
    root.add(drawBronzeDivider(this.scene, 0, -160, 74, 0.6));

    const subtitle = this.scene.add
      .text(0, -142, 'Sonido, legibilidad y herramientas de prueba', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '12px',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);
    root.add(subtitle);

    root.add(
      this.buildVolumeRow(
        -100,
        'Música',
        this.settings.musicVolume,
        () => this.settings.musicVolume,
        (value) => this.apply({ musicVolume: value }, false),
      ),
    );
    root.add(
      this.buildVolumeRow(
        -58,
        'Efectos',
        this.settings.sfxVolume,
        () => this.settings.sfxVolume,
        (value) => this.apply({ sfxVolume: value }, true),
      ),
    );

    const divider = this.scene.add.graphics();
    divider.lineStyle(1, UI_THEME.bronze, 0.24);
    divider.lineBetween(-BASE_WIDTH / 2 + PANEL_MARGIN_X, -28, BASE_WIDTH / 2 - PANEL_MARGIN_X, -28);
    root.add(divider);

    root.add(this.buildToggleRow(-4, 'Números de daño', 'showDamageNumbers'));
    root.add(this.buildToggleRow(34, 'Temblor de cámara', 'screenShake'));
    root.add(this.buildToggleRow(72, 'Mostrar FPS', 'showFps'));
    root.add(this.buildToggleRow(110, 'Pestaña Desarrollador', 'devToolsEnabled'));

    this.resetButton = createCraftedButton(this.scene, {
      x: 0,
      y: 160,
      width: BASE_WIDTH - PANEL_MARGIN_X * 2 - 20,
      height: 34,
      label: 'Resetear progreso',
      variant: 'danger',
      fontSize: 13,
      radius: 8,
      onClick: () => this.onResetProgress(),
    });
    this.resetLabel = this.resetButton.list.find(
      (child): child is Phaser.GameObjects.Text =>
        child instanceof Phaser.GameObjects.Text,
    );
    root.add(this.resetButton);

    const closeButton = createCraftedButton(this.scene, {
      x: 0,
      y: 204,
      width: 156,
      height: 36,
      label: 'Cerrar',
      variant: 'primary',
      fontSize: 14,
      radius: 8,
      onClick: () => this.close(),
    });
    root.add(closeButton);

    this.refreshLabels();
  }

  private buildVolumeRow(
    y: number,
    label: string,
    initialValue: number,
    getValue: () => number,
    onChange: (value: number) => void,
  ): Phaser.GameObjects.Container {
    const row = this.scene.add.container(0, y);
    const dpr = getRenderDpr();

    const labelText = this.scene.add
      .text(-BASE_WIDTH / 2 + PANEL_MARGIN_X, 0, label, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '14px',
        fontStyle: '600',
        color: UI_THEME.textPrimary,
        resolution: dpr,
      })
      .setOrigin(0, 0.5);

    const valueText = this.scene.add
      .text(160, 0, `${Math.round(initialValue * 100)}%`, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '13px',
        fontStyle: '700',
        color: UI_THEME.goldBrightHex,
        resolution: dpr,
      })
      .setOrigin(0.5);
    if (label === 'Música') {
      this.musicValueText = valueText;
    } else {
      this.sfxValueText = valueText;
    }

    const step = (delta: number): void => {
      const next = Math.round((getValue() + delta) * 10) / 10;
      onChange(Math.min(1, Math.max(0, next)));
    };

    const minus = createCraftedButton(this.scene, {
      x: 112,
      y: 0,
      width: 36,
      height: 30,
      label: '−',
      variant: 'secondary',
      fontSize: 18,
      radius: 6,
      onClick: () => step(-0.1),
    });
    const plus = createCraftedButton(this.scene, {
      x: 204,
      y: 0,
      width: 36,
      height: 30,
      label: '+',
      variant: 'secondary',
      fontSize: 18,
      radius: 6,
      onClick: () => step(0.1),
    });

    row.add([labelText, valueText, minus, plus]);
    return row;
  }

  private buildToggleRow(
    y: number,
    label: string,
    key: 'showDamageNumbers' | 'screenShake' | 'showFps' | 'devToolsEnabled',
  ): Phaser.GameObjects.Container {
    const row = this.scene.add.container(0, y);
    const dpr = getRenderDpr();

    const labelText = this.scene.add
      .text(-BASE_WIDTH / 2 + PANEL_MARGIN_X, 0, label, {
        fontFamily: UI_FONTS.BODY,
        fontSize: '14px',
        fontStyle: '500',
        color: UI_THEME.textPrimary,
        resolution: dpr,
      })
      .setOrigin(0, 0.5);

    const stateText = this.scene.add
      .text(190, 0, '', {
        fontFamily: UI_FONTS.BODY,
        fontSize: '12px',
        fontStyle: '700',
        color: UI_THEME.textSecondary,
        resolution: dpr,
      })
      .setOrigin(0.5);
    this.toggleLabels.set(key, stateText);

    const toggle = createCraftedButton(this.scene, {
      x: 190,
      y: 0,
      width: 84,
      height: 30,
      label: '',
      variant: 'secondary',
      fontSize: 12,
      radius: 6,
      onClick: () => this.apply({ [key]: !this.settings[key] } as Partial<UserSettings>, false),
    });
    // The button's own label is replaced by the state text for crisp ON/OFF states.
    const buttonLabel = toggle.list.find(
      (child): child is Phaser.GameObjects.Text => child instanceof Phaser.GameObjects.Text,
    );
    buttonLabel?.setVisible(false);

    row.add([labelText, toggle, stateText]);
    return row;
  }

  private apply(patch: Partial<UserSettings>, playSfxTest: boolean): void {
    this.settings = this.options.saveSystem.updateSettings(patch);
    this.options.audioSystem?.setVolumes(this.settings.musicVolume, this.settings.sfxVolume);
    this.scene.game.events.emit(GAME_EVENTS.SETTINGS_CHANGED, this.settings);
    this.refreshLabels();

    if (playSfxTest) {
      this.options.audioSystem?.playCoinPickup();
    }
  }

  private refreshLabels(): void {
    this.musicValueText?.setText(`${Math.round(this.settings.musicVolume * 100)}%`);
    this.sfxValueText?.setText(`${Math.round(this.settings.sfxVolume * 100)}%`);

    const states: Array<[keyof UserSettings, boolean]> = [
      ['showDamageNumbers', this.settings.showDamageNumbers],
      ['screenShake', this.settings.screenShake],
      ['showFps', this.settings.showFps],
      ['devToolsEnabled', this.settings.devToolsEnabled],
    ];
    for (let i = 0; i < states.length; i += 1) {
      const [key, enabled] = states[i];
      const text = this.toggleLabels.get(key);
      if (!text) {
        continue;
      }
      text.setText(enabled ? '[ON]' : '[OFF]');
      text.setColor(enabled ? UI_THEME.positiveHex : UI_THEME.negativeHex);
    }
  }

  private onResetProgress(): void {
    const now = performance.now();
    if (now > this.resetArmedUntilMs) {
      this.resetArmedUntilMs = now + RESET_CONFIRM_MS;
      this.resetLabel?.setText('¿Seguro? Pulsa otra vez');
      return;
    }

    this.resetArmedUntilMs = 0;
    this.options.saveSystem.resetProgress();
    this.settings = this.options.saveSystem.getSettings();
    this.resetLabel?.setText('Progreso reiniciado');
    this.options.onProgressReset?.();
    this.scene.time.delayedCall(1400, () => {
      if (!this.closed) {
        this.resetLabel?.setText('Resetear progreso');
      }
    });
  }
}
