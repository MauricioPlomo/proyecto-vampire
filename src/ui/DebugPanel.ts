import Phaser from 'phaser';
import { gameConfig } from '../config';
import { GAME_EVENTS, REGISTRY_KEYS } from '../core/constants';
import type { GameState } from '../core/GameState';
import type { EraStatusSnapshot } from '../systems/EraSystem';
import { getRenderDpr } from './theme';

interface ActionBtnConfig {
  x: number;
  y: number;
  width: number;
  label: string;
  color: string;
  bgColor: string;
  hoverBgColor: string;
  onClick: () => void;
}

/** Formats a run time in milliseconds as `m:ss`, or an em dash when unset. */
function formatRunTime(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) {
    return '—';
  }
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function sampleTelemetryText(): string {
  return `Nv5 — · Nv10 — · Nv15 —\nMonedas 0 · 0:00 de partida`;
}

/**
 * Collapsible in-run developer tab. It lives on the right edge (never over the
 * centred hero), can be enabled in production through Settings, and groups the
 * testing shortcuts into Estado, Progresión and Invocaciones.
 */
export class DebugPanel {
  private readonly scene: Phaser.Scene;
  private readonly toggleButton: Phaser.GameObjects.Text;
  private readonly panelContainer: Phaser.GameObjects.Container;
  private readonly actionButtons: Phaser.GameObjects.Text[] = [];

  private godModeButton?: Phaser.GameObjects.Text;
  private autoSpawnButton?: Phaser.GameObjects.Text;
  private fastErasButton?: Phaser.GameObjects.Text;
  /** DEV-only telemetry readout: milestone level times and run coins. */
  private telemetryText?: Phaser.GameObjects.Text;

  private readonly panelWidth = 304;
  private panelHeight = 0;
  private isOpen = false;

  private lastGodMode?: boolean;
  private lastAutoSpawn?: boolean;
  private lastFastMode?: boolean;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;

    this.toggleButton = scene.add
      .text(0, 0, '[DEV]', {
        fontFamily: 'monospace',
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#fcd34d',
        backgroundColor: '#141210',
        padding: { x: 9, y: 8 },
        resolution: getRenderDpr(),
      })
      .setOrigin(1, 0.5)
      .setDepth(240)
      .setInteractive({ useHandCursor: true });

    this.toggleButton.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
      this.toggleButton.setBackgroundColor('#2a241c');
    });
    this.toggleButton.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
      this.toggleButton.setBackgroundColor(this.isOpen ? '#5c462b' : '#141210');
    });
    this.toggleButton.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      this.isOpen = !this.isOpen;
      this.panelContainer.setVisible(this.isOpen);
      this.toggleButton.setBackgroundColor(this.isOpen ? '#5c462b' : '#141210');
      if (this.isOpen) {
        this.invalidateCache();
        this.update();
      }
    });

    this.panelContainer = scene.add.container(0, 0).setDepth(245).setVisible(false);
    this.buildPanelContents();
  }

  public setLayout(viewportWidth: number, viewportHeight: number): void {
    const margin = gameConfig.ui.hudMargin;
    const topOffset = gameConfig.ui.xpBarHeight + 10;

    this.toggleButton.setPosition(viewportWidth - 2, viewportHeight * 0.56);

    const availW = Math.max(200, viewportWidth - 16);
    const availH = Math.max(180, viewportHeight - topOffset - 12);
    const scale = Math.min(1, availW / this.panelWidth, availH / Math.max(1, this.panelHeight));
    const panelX = Math.max(8, viewportWidth - margin - this.panelWidth * scale);
    const panelY = Math.max(
      6,
      Math.min(viewportHeight - this.panelHeight * scale - 6, (viewportHeight - this.panelHeight * scale) / 2),
    );

    this.panelContainer.setScale(scale);
    this.panelContainer.setPosition(panelX, panelY);
  }

  public update(): void {
    if (!this.isOpen) {
      return;
    }

    const godMode = Boolean(this.scene.registry.get(REGISTRY_KEYS.DEBUG_GOD_MODE));
    if (this.godModeButton && godMode !== this.lastGodMode) {
      this.lastGodMode = godMode;
      this.applyToggleStyle(
        this.godModeButton,
        godMode ? 'Inmortalidad [ON]' : 'Inmortalidad [OFF]',
        godMode,
      );
    }

    const rawAutoSpawn = this.scene.registry.get(REGISTRY_KEYS.DEBUG_AUTO_SPAWN);
    const autoSpawn = rawAutoSpawn === undefined ? true : Boolean(rawAutoSpawn);
    if (this.autoSpawnButton && autoSpawn !== this.lastAutoSpawn) {
      this.lastAutoSpawn = autoSpawn;
      this.applyToggleStyle(
        this.autoSpawnButton,
        autoSpawn ? 'Spawn Enemigos [ON]' : 'Spawn Enemigos [OFF]',
        autoSpawn,
      );
    }

    const state = this.scene.registry.get(REGISTRY_KEYS.GAME_STATE) as GameState | undefined;
    if (this.telemetryText && state) {
      const stamps = state.levelTimestampsMs;
      this.telemetryText.setText(
        `Nv5 ${formatRunTime(stamps[5])} · Nv10 ${formatRunTime(stamps[10])} · Nv15 ${formatRunTime(stamps[15])}\n` +
          `Monedas ${Math.round(state.coinsEarned)} · ${formatRunTime(state.elapsedTimeMs)} de partida`,
      );
    }

    const eraStatus = this.scene.registry.get(REGISTRY_KEYS.ERA_STATUS) as
      | EraStatusSnapshot
      | undefined;
    const fast = eraStatus?.fastMode ?? false;
    if (this.fastErasButton && fast !== this.lastFastMode) {
      this.lastFastMode = fast;
      this.fastErasButton.setText(fast ? 'Reloj Eras: 90s [ON]' : 'Reloj Eras: 15m [OFF]');
      this.fastErasButton.setBackgroundColor(fast ? '#0f766e' : '#1e3a5f');
      this.fastErasButton.setColor(fast ? '#ecfeff' : '#cbd5e1');
    }
  }

  public destroy(): void {
    this.toggleButton.removeAllListeners();
    this.toggleButton.destroy();
    for (let i = 0; i < this.actionButtons.length; i += 1) {
      this.actionButtons[i].removeAllListeners();
    }
    this.actionButtons.length = 0;
    this.panelContainer.destroy(true);
  }

  private invalidateCache(): void {
    this.lastGodMode = undefined;
    this.lastAutoSpawn = undefined;
    this.lastFastMode = undefined;
  }

  private applyToggleStyle(
    button: Phaser.GameObjects.Text,
    label: string,
    active: boolean,
  ): void {
    button.setText(label);
    button.setBackgroundColor(active ? '#14532d' : '#1e293b');
    button.setColor(active ? '#bbf7d0' : '#fca5a5');
  }

  private createSectionHeader(x: number, y: number, title: string): Phaser.GameObjects.Text {
    return this.scene.add.text(x, y, title, {
      fontFamily: 'monospace',
      fontSize: '10px',
      fontStyle: 'bold',
      color: '#dba646',
      resolution: getRenderDpr(),
    });
  }

  private createActionButton(cfg: ActionBtnConfig): Phaser.GameObjects.Text {
    const btn = this.scene.add
      .text(cfg.x, cfg.y, cfg.label, {
        fontFamily: 'monospace',
        fontSize: '11px',
        fontStyle: 'bold',
        color: cfg.color,
        backgroundColor: cfg.bgColor,
        padding: { x: 6, y: 6 },
        fixedWidth: cfg.width,
        align: 'center',
        resolution: getRenderDpr(),
      })
      .setInteractive({ useHandCursor: true });

    btn.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
      btn.setBackgroundColor(cfg.hoverBgColor);
    });
    btn.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
      btn.setBackgroundColor(cfg.bgColor);
    });
    btn.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      cfg.onClick();
    });

    this.actionButtons.push(btn);
    return btn;
  }

  private createToggleButton(
    x: number,
    y: number,
    width: number,
    initialLabel: string,
    onClick: () => void,
  ): Phaser.GameObjects.Text {
    const btn = this.createActionButton({
      x,
      y,
      width,
      label: initialLabel,
      color: '#cbd5e1',
      bgColor: '#1e293b',
      hoverBgColor: '#2a3a52',
      onClick: () => {
        onClick();
        this.invalidateCache();
        this.update();
      },
    });
    return btn;
  }

  private buildPanelContents(): void {
    const pad = 10;
    const width = this.panelWidth - pad * 2;
    const items: Phaser.GameObjects.GameObject[] = [];
    let y = pad;

    const addHeader = (title: string): void => {
      items.push(this.createSectionHeader(pad, y, title));
      y += 16;
    };
    const addAction = (
      label: string,
      color: string,
      bgColor: string,
      hoverBgColor: string,
      onClick: () => void,
    ): void => {
      items.push(
        this.createActionButton({
          x: pad,
          y,
          width,
          label,
          color,
          bgColor,
          hoverBgColor,
          onClick,
        }),
      );
      y += 28;
    };

    addHeader('ESTADO');
    this.godModeButton = this.createToggleButton(
      pad,
      y,
      width,
      'Inmortalidad [OFF]',
      () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_TOGGLE_GODMODE),
    );
    items.push(this.godModeButton);
    y += 28;

    this.autoSpawnButton = this.createToggleButton(
      pad,
      y,
      width,
      'Spawn Enemigos [ON]',
      () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_TOGGLE_AUTO_SPAWN),
    );
    items.push(this.autoSpawnButton);
    y += 28;

    addAction('Curar 100% HP', '#d1fae5', '#0f5132', '#15803d', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_HEAL_PLAYER),
    );

    addAction('Cargar Ulti 100%', '#fef08a', '#78350f', '#a16207', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_CHARGE_ULTIMATE),
    );

    y += 4;
    addHeader('PROGRESIÓN');
    addAction('Subir Nivel (+1)', '#ecfdf5', '#065f46', '#047857', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_LEVEL_UP),
    );

    addAction('Siguiente Era', '#e0f2fe', '#1e3a5f', '#1d4ed8', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_NEXT_ERA),
    );

    this.fastErasButton = this.createToggleButton(
      pad,
      y,
      width,
      'Reloj Eras: 15m [OFF]',
      () => this.scene.game.events.emit(GAME_EVENTS.TOGGLE_FAST_ERAS),
    );
    items.push(this.fastErasButton);
    y += 28;

    addAction('+500 Monedas', '#fef3c7', '#78350f', '#92400e', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_ADD_COINS),
    );

    addAction('Resetear Tienda', '#fee2e2', '#4c1d24', '#7f1d1d', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_RESET_SHOP),
    );

    y += 4;
    addHeader('INVOCACIONES');
    addAction('Objeto Rompible', '#e0f2fe', '#1e3a5f', '#1d4ed8', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_PROP),
    );

    addAction('Perk Aleatoria', '#d1fae5', '#0f5132', '#15803d', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_PERK),
    );

    addAction('Cofre Dorado', '#fef08a', '#713f12', '#a16207', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_CHEST),
    );

    addAction('Jefe Actual', '#fed7aa', '#7c2d12', '#9a3412', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_BOSS),
    );

    addAction('+100 Enemigos', '#fef2f2', '#991b1b', '#b91c1c', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_ENEMIES, 100),
    );

    addAction('Limpiar Enemigos', '#e2e8f0', '#334155', '#475569', () =>
      this.scene.game.events.emit(GAME_EVENTS.DEBUG_CLEAR_ENEMIES),
    );

    y += 4;
    addHeader('TELEMETRÍA');
    this.telemetryText = this.scene.add.text(pad, y, sampleTelemetryText(), {
      fontFamily: 'monospace',
      fontSize: '11px',
      color: '#cbd5e1',
      lineSpacing: 4,
      resolution: getRenderDpr(),
    });
    items.push(this.telemetryText);
    y += 32;

    this.panelHeight = y + pad;

    const bg = this.scene.add
      .rectangle(0, 0, this.panelWidth, this.panelHeight, 0x0b0f19, 0.94)
      .setOrigin(0, 0)
      .setStrokeStyle(1.5, 0xdba646, 0.5)
      .setInteractive();

    this.panelContainer.add([bg, ...items]);
  }
}
