import Phaser from 'phaser';
import { erasData, gameConfig, weaponsConfig } from '../config';
import { GAME_EVENTS, REGISTRY_KEYS } from '../core/constants';
import type { GameState } from '../core/GameState';
import type { EraStatusSnapshot } from '../systems/EraSystem';
import { getRenderDpr } from './theme';

interface EraButtonRef {
  eraId: string;
  button: Phaser.GameObjects.Text;
}

interface WeaponRowRef {
  weaponId: string;
  weaponName: string;
  toggleBtn: Phaser.GameObjects.Text;
  soloBtn: Phaser.GameObjects.Text;
}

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

/**
 * Development-only 2-column testing overlay loaded exclusively under `import.meta.env.DEV`.
 * Provides simulation toggles, targeted entity/pickup spawners, progression/economy
 * shortcuts, era switching, and per-weapon solo/toggle testing.
 */
export class DebugPanel {
  private readonly scene: Phaser.Scene;
  private readonly toggleButton: Phaser.GameObjects.Text;
  private readonly panelContainer: Phaser.GameObjects.Container;

  private readonly eraButtons: EraButtonRef[] = [];
  private readonly weaponRows: WeaponRowRef[] = [];
  private readonly actionButtons: Phaser.GameObjects.Text[] = [];

  private godModeButton?: Phaser.GameObjects.Text;
  private autoSpawnButton?: Phaser.GameObjects.Text;
  private fastErasButton?: Phaser.GameObjects.Text;

  private readonly panelWidth = 376;
  private panelHeight = 0;
  private isOpen = false;

  private lastEraId?: string;
  private lastWeaponsKey = '';
  private lastGodMode?: boolean;
  private lastAutoSpawn?: boolean;
  private lastFastMode?: boolean;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;

    this.toggleButton = scene.add
      .text(0, 0, '[Dev]', {
        fontFamily: 'monospace',
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#93c5fd',
        backgroundColor: '#0f172a',
        padding: { x: 10, y: 5 },
        resolution: getRenderDpr(),
      })
      .setOrigin(1, 0)
      .setDepth(240)
      .setInteractive({ useHandCursor: true });

    this.toggleButton.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
      this.toggleButton.setBackgroundColor('#1e293b');
    });
    this.toggleButton.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
      this.toggleButton.setBackgroundColor(this.isOpen ? '#1d4ed8' : '#0f172a');
    });
    this.toggleButton.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      this.isOpen = !this.isOpen;
      this.panelContainer.setVisible(this.isOpen);
      this.toggleButton.setBackgroundColor(this.isOpen ? '#1d4ed8' : '#0f172a');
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

    this.toggleButton.setPosition(viewportWidth - margin, topOffset + 34);

    const panelY = topOffset + 64;
    const availW = Math.max(200, viewportWidth - 16);
    const availH = Math.max(180, viewportHeight - panelY - 8);
    const scale = Math.min(1, availW / this.panelWidth, availH / Math.max(1, this.panelHeight));
    const panelX = Math.max(8, viewportWidth - margin - this.panelWidth * scale);

    this.panelContainer.setScale(scale);
    this.panelContainer.setPosition(panelX, panelY);
  }

  public update(): void {
    if (!this.isOpen) {
      return;
    }

    const eraStatus = this.scene.registry.get(REGISTRY_KEYS.ERA_STATUS) as
      | EraStatusSnapshot
      | undefined;
    const activeEraId = erasData.eras[eraStatus?.eraIndex ?? 0]?.id;
    if (activeEraId !== this.lastEraId) {
      this.lastEraId = activeEraId;
      for (let i = 0; i < this.eraButtons.length; i += 1) {
        const ref = this.eraButtons[i];
        const isCurrent = ref.eraId === activeEraId;
        ref.button.setBackgroundColor(isCurrent ? '#0f766e' : '#1e293b');
        ref.button.setColor(isCurrent ? '#ffffff' : '#cbd5e1');
      }
    }

    const gameState = this.scene.registry.get(REGISTRY_KEYS.GAME_STATE) as GameState | undefined;
    const unlocked = gameState?.unlockedWeapons ?? [];
    const weaponsKey = unlocked.join(',');
    if (weaponsKey !== this.lastWeaponsKey) {
      this.lastWeaponsKey = weaponsKey;
      for (let i = 0; i < this.weaponRows.length; i += 1) {
        const row = this.weaponRows[i];
        const enabled = unlocked.includes(row.weaponId);
        const isSolo = enabled && unlocked.length === 1;
        row.toggleBtn.setText(`${enabled ? '[ON]' : '[OFF]'} ${row.weaponName}`);
        row.toggleBtn.setBackgroundColor(enabled ? '#14532d' : '#1e293b');
        row.toggleBtn.setColor(enabled ? '#bbf7d0' : '#94a3b8');
        row.soloBtn.setBackgroundColor(isSolo ? '#0284c7' : '#334155');
      }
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

    for (let i = 0; i < this.eraButtons.length; i += 1) {
      this.eraButtons[i].button.removeAllListeners();
    }
    for (let i = 0; i < this.weaponRows.length; i += 1) {
      this.weaponRows[i].toggleBtn.removeAllListeners();
      this.weaponRows[i].soloBtn.removeAllListeners();
    }
    for (let i = 0; i < this.actionButtons.length; i += 1) {
      this.actionButtons[i].removeAllListeners();
    }

    this.eraButtons.length = 0;
    this.weaponRows.length = 0;
    this.actionButtons.length = 0;
    this.panelContainer.destroy(true);
  }

  private invalidateCache(): void {
    this.lastEraId = undefined;
    this.lastWeaponsKey = '__dirty__';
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
      color: '#94a3b8',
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
        padding: { x: 6, y: 5 },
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
    const btn = this.scene.add
      .text(x, y, initialLabel, {
        fontFamily: 'monospace',
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#cbd5e1',
        backgroundColor: '#1e293b',
        padding: { x: 6, y: 5 },
        fixedWidth: width,
        align: 'center',
        resolution: getRenderDpr(),
      })
      .setInteractive({ useHandCursor: true });

    btn.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      onClick();
      this.invalidateCache();
      this.update();
    });

    this.actionButtons.push(btn);
    return btn;
  }

  private buildPanelContents(): void {
    const pad = 10;
    const innerW = this.panelWidth - pad * 2;
    const colGap = 8;
    const colW = Math.floor((innerW - colGap) / 2);
    const colX0 = pad;
    const colX1 = pad + colW + colGap;
    const items: Phaser.GameObjects.GameObject[] = [];
    let y = pad;

    // 1. Direct Era Jump (full-width 3 buttons)
    items.push(this.createSectionHeader(pad, y, 'ERA DIRECTA'));
    y += 14;

    const eras = erasData.eras;
    const eraGap = 6;
    const eraBtnW = Math.floor((innerW - eraGap * (eras.length - 1)) / eras.length);
    for (let i = 0; i < eras.length; i += 1) {
      const era = eras[i];
      const shortName = era.name.replace(/^Era (de |del )?/i, '');
      const btn = this.scene.add
        .text(pad + i * (eraBtnW + eraGap), y, shortName, {
          fontFamily: 'monospace',
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#cbd5e1',
          backgroundColor: '#1e293b',
          padding: { x: 4, y: 5 },
          fixedWidth: eraBtnW,
          align: 'center',
          resolution: getRenderDpr(),
        })
        .setInteractive({ useHandCursor: true });

      btn.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        this.scene.game.events.emit(GAME_EVENTS.SET_ERA, era.id);
        this.invalidateCache();
        this.update();
      });

      this.eraButtons.push({ eraId: era.id, button: btn });
      items.push(btn);
    }
    y += 28;

    // 2. Weapon Tester (2-column compact rows)
    items.push(this.createSectionHeader(pad, y, 'PROBADOR DE ARMAS'));
    y += 14;

    const allWeapons = Object.values(weaponsConfig);
    const soloW = 38;
    const toggleW = colW - soloW - 4;
    const weaponRows = Math.ceil(allWeapons.length / 2);

    for (let i = 0; i < allWeapons.length; i += 1) {
      const weapon = allWeapons[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const cellX = col === 0 ? colX0 : colX1;
      const cellY = y + row * 25;

      const toggleBtn = this.scene.add
        .text(cellX, cellY, `[ON] ${weapon.name}`, {
          fontFamily: 'monospace',
          fontSize: '10px',
          fontStyle: 'bold',
          color: '#bbf7d0',
          backgroundColor: '#14532d',
          padding: { x: 5, y: 5 },
          fixedWidth: toggleW,
          resolution: getRenderDpr(),
        })
        .setInteractive({ useHandCursor: true });

      toggleBtn.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        const state = this.scene.registry.get(REGISTRY_KEYS.GAME_STATE) as
          | GameState
          | undefined;
        state?.toggleWeapon(weapon.id);
        this.lastWeaponsKey = '__dirty__';
        this.update();
      });

      const soloBtn = this.scene.add
        .text(cellX + toggleW + 4, cellY, 'Solo', {
          fontFamily: 'monospace',
          fontSize: '10px',
          fontStyle: 'bold',
          color: '#f8fafc',
          backgroundColor: '#334155',
          padding: { x: 3, y: 5 },
          fixedWidth: soloW,
          align: 'center',
          resolution: getRenderDpr(),
        })
        .setInteractive({ useHandCursor: true });

      soloBtn.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        const state = this.scene.registry.get(REGISTRY_KEYS.GAME_STATE) as
          | GameState
          | undefined;
        state?.setEquippedWeapons([weapon.id]);
        this.lastWeaponsKey = '__dirty__';
        this.update();
      });

      this.weaponRows.push({
        weaponId: weapon.id,
        weaponName: weapon.name,
        toggleBtn,
        soloBtn,
      });
      items.push(toggleBtn, soloBtn);
    }
    y += weaponRows * 25 + 6;

    // 3. Lower 2-column grid: Left = Simulation + Progression, Right = Test Spawners
    let leftY = y;
    let rightY = y;

    // Left column: Simulation toggles
    items.push(this.createSectionHeader(colX0, leftY, 'SIMULACIÓN'));
    leftY += 14;

    this.godModeButton = this.createToggleButton(
      colX0,
      leftY,
      colW,
      'Inmortalidad [OFF]',
      () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_TOGGLE_GODMODE),
    );
    items.push(this.godModeButton);
    leftY += 26;

    this.autoSpawnButton = this.createToggleButton(
      colX0,
      leftY,
      colW,
      'Spawn Enemigos [ON]',
      () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_TOGGLE_AUTO_SPAWN),
    );
    items.push(this.autoSpawnButton);
    leftY += 26;

    this.fastErasButton = this.createToggleButton(
      colX0,
      leftY,
      colW,
      'Reloj Eras: 15m [OFF]',
      () => this.scene.game.events.emit(GAME_EVENTS.TOGGLE_FAST_ERAS),
    );
    items.push(this.fastErasButton);
    leftY += 32;

    // Left column: Progression & Economy
    items.push(this.createSectionHeader(colX0, leftY, 'PROGRESIÓN'));
    leftY += 14;

    items.push(
      this.createActionButton({
        x: colX0,
        y: leftY,
        width: colW,
        label: 'Subir Nivel (+1)',
        color: '#ecfdf5',
        bgColor: '#065f46',
        hoverBgColor: '#047857',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_LEVEL_UP),
      }),
    );
    leftY += 26;

    items.push(
      this.createActionButton({
        x: colX0,
        y: leftY,
        width: colW,
        label: '+500 Monedas',
        color: '#fef3c7',
        bgColor: '#78350f',
        hoverBgColor: '#92400e',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_ADD_COINS),
      }),
    );
    leftY += 26;

    items.push(
      this.createActionButton({
        x: colX0,
        y: leftY,
        width: colW,
        label: 'Resetear Tienda',
        color: '#fee2e2',
        bgColor: '#4c1d24',
        hoverBgColor: '#7f1d1d',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_RESET_SHOP),
      }),
    );
    leftY += 26;

    // Right column: Entity / Pickup / Wave Spawners
    items.push(this.createSectionHeader(colX1, rightY, 'SPAWNERS'));
    rightY += 14;

    const burstCount = gameConfig.waves.debugBurstCount;
    const spawners: Array<Omit<ActionBtnConfig, 'x' | 'y' | 'width'>> = [
      {
        label: 'Invocar Caja Rompible',
        color: '#e0f2fe',
        bgColor: '#1e3a5f',
        hoverBgColor: '#1d4ed8',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_PROP),
      },
      {
        label: 'Soltar Perk Aleatoria',
        color: '#d1fae5',
        bgColor: '#0f5132',
        hoverBgColor: '#15803d',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_PERK),
      },
      {
        label: 'Invocar Cofre Dorado',
        color: '#fef08a',
        bgColor: '#713f12',
        hoverBgColor: '#a16207',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_CHEST),
      },
      {
        label: 'Invocar Jefe',
        color: '#fed7aa',
        bgColor: '#7c2d12',
        hoverBgColor: '#9a3412',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_BOSS),
      },
      {
        label: `+${burstCount} Enemigos`,
        color: '#fef2f2',
        bgColor: '#991b1b',
        hoverBgColor: '#b91c1c',
        onClick: () => this.scene.game.events.emit(GAME_EVENTS.DEBUG_SPAWN_ENEMIES, burstCount),
      },
    ];

    for (let i = 0; i < spawners.length; i += 1) {
      items.push(
        this.createActionButton({
          x: colX1,
          y: rightY,
          width: colW,
          ...spawners[i],
        }),
      );
      rightY += 26;
    }

    this.panelHeight = Math.max(leftY, rightY) + pad;
    const bg = this.scene.add
      .rectangle(0, 0, this.panelWidth, this.panelHeight, 0x0b0f19, 0.94)
      .setOrigin(0, 0)
      .setStrokeStyle(1.5, 0x3b82f6, 0.65)
      .setInteractive();

    const separator = this.scene.add.graphics();
    separator.lineStyle(1, 0x334155, 0.65);
    separator.lineBetween(pad + colW + Math.floor(colGap / 2), y, pad + colW + Math.floor(colGap / 2), this.panelHeight - pad);

    this.panelContainer.add([bg, separator, ...items]);
  }
}
