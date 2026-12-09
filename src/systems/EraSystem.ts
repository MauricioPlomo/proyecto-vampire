import Phaser from 'phaser';
import { parseHexColor } from '../config';
import { GAME_EVENTS } from '../core/constants';
import {
  ENDLESS_WAVE_INTERVAL_MS,
  computeEndlessScaling,
  computeEndlessWave,
} from '../core/endless';
import type { GameState } from '../core/GameState';
import { lerpRgbColor } from '../core/math';
import type { EraConfig, ErasDataConfig, GameConfig } from '../core/types';
import type { Player } from '../entities/Player';
import type { InfiniteGridSystem } from './InfiniteGridSystem';
import type { WaveSystem } from './WaveSystem';

interface PaletteState {
  bg: number;
  grid: number;
  majorGrid: number;
  axis: number;
}

export interface EraStatusSnapshot {
  eraIndex: number;
  totalEras: number;
  eraName: string;
  eraAccentColor: string;
  elapsedMs: number;
  totalDurationMs: number;
  fastMode: boolean;
  hpScale: number;
  speedScale: number;
  finalBossActive: boolean;
  bossGateActive: boolean;
  endlessActive: boolean;
  endlessWave: number;
  endlessElapsedMs: number;
}

const REFERENCE_RUN_MINUTES = 15;

/**
 * Computes progressive enemy HP, speed, boss HP, and spawn-interval scaling
 * from normalized run minutes (`0..15`) and current era index.
 */
export function computeDifficultyScaling(
  progressMinutes: number,
  eraIndex: number,
  balance: GameConfig['balance'],
): {
  hpScale: number;
  speedScale: number;
  spawnIntervalFactor: number;
  bossHpScale: number;
} {
  const safeMin = Math.max(0, progressMinutes);
  const lateExtraMinutes = Math.max(0, safeMin - balance.lateGameStartMinute);

  const hpScale =
    1 +
    eraIndex * balance.eraHpStepBonus +
    safeMin * balance.enemyHpScalingPerMinute +
    lateExtraMinutes * balance.lateGameHpScalingPerMinute;

  const rawSpeedScale =
    1 +
    eraIndex * balance.eraSpeedStepBonus +
    safeMin * balance.enemySpeedScalingPerMinute;
  const speedScale = Math.min(balance.maxEnemySpeedScale, rawSpeedScale);

  const finalPushMinutes = Math.max(0, safeMin - 12);
  const spawnIntervalFactor = Math.max(0.76, 1 - (finalPushMinutes / 3) * 0.24);
  const bossHpScale = 1 + safeMin * balance.bossHpScalingPerMinute;

  return { hpScale, speedScale, spawnIntervalFactor, bossHpScale };
}

/**
 * Manages the run survival clock, era progression (Stone -> Medieval -> Future),
 * Era Boss spawning when each era's time completes, progressive enemy scaling,
 * smooth background/grid crossfades, and weapon unlocks.
 */
export class EraSystem {
  private readonly scene: Phaser.Scene;
  private readonly erasData: ErasDataConfig;
  private readonly balanceConfig: GameConfig['balance'];
  private readonly gameState: GameState;
  private readonly gridSystem: InfiniteGridSystem;
  private readonly waveSystem: WaveSystem;
  private readonly player?: Player;

  private fastMode: boolean;
  private currentEraIndex = 0;
  private eraElapsedMs = 0;
  private finalBossSpawned = false;
  private miniBossSpawned = false;
  /** Accumulated real time spent fighting bosses after their era clock expired. */
  private bossFightElapsedMs = 0;
  /** Next era is sealed until the active era boss dies. */
  private pendingAdvance: { eraIndex: number; final: boolean } | null = null;

  private endlessActive = false;
  private endlessElapsedMs = 0;
  private endlessBaseElapsedMs = 0;
  private endlessWave = 1;

  private transitionRemainingMs = 0;
  private fromEra: EraConfig;
  private toEra: EraConfig;
  private fromPalette: PaletteState;
  private toPalette: PaletteState;
  private currentPalette: PaletteState;

  public readonly statusSnapshot: EraStatusSnapshot;

  constructor(
    scene: Phaser.Scene,
    erasData: ErasDataConfig,
    balanceConfig: GameConfig['balance'],
    initialFastMode: boolean,
    gameState: GameState,
    gridSystem: InfiniteGridSystem,
    waveSystem: WaveSystem,
    player?: Player,
  ) {
    this.scene = scene;
    this.erasData = erasData;
    this.balanceConfig = balanceConfig;
    this.fastMode = initialFastMode;
    this.gameState = gameState;
    this.gridSystem = gridSystem;
    this.waveSystem = waveSystem;
    this.player = player;

    const firstEra = erasData.eras[0];
    this.fromEra = firstEra;
    this.toEra = firstEra;
    this.fromPalette = this.toPaletteState(firstEra);
    this.toPalette = this.toPaletteState(firstEra);
    this.currentPalette = this.toPaletteState(firstEra);

    this.statusSnapshot = {
      eraIndex: 0,
      totalEras: erasData.eras.length,
      eraName: firstEra.name,
      eraAccentColor: firstEra.accentColor,
      elapsedMs: 0,
      totalDurationMs: this.computeTotalDurationMs(),
      fastMode: this.fastMode,
      hpScale: 1,
      speedScale: 1,
      finalBossActive: false,
      bossGateActive: false,
      endlessActive: false,
      endlessWave: 1,
      endlessElapsedMs: 0,
    };

    this.applyEraImmediate(firstEra, 0);
    this.syncStatusSnapshot();
  }

  public isFastMode(): boolean {
    return this.fastMode;
  }

  /**
   * Toggles fast test mode (90s total / 30s per era) while preserving the
   * current era's percentage progress.
   */
  public setFastMode(enabled: boolean): void {
    if (this.fastMode === enabled) {
      return;
    }

    const oldEraDuration = this.getEraDurationMs(this.currentEraIndex);
    const ratio = oldEraDuration > 0 ? this.eraElapsedMs / oldEraDuration : 0;

    this.fastMode = enabled;
    const newEraDuration = this.getEraDurationMs(this.currentEraIndex);
    this.eraElapsedMs = ratio * newEraDuration;

    this.syncStatusSnapshot();
  }

  /**
   * Jumps immediately to the specified era (`stone`, `medieval`, `future`),
   * applying its visual palette, rotating wave enemies, and unlocking era pools.
   */
  public setEra(eraId: string): boolean {
    const targetIndex = this.erasData.eras.findIndex((era) => era.id === eraId);
    if (targetIndex === -1) {
      return false;
    }

    this.currentEraIndex = targetIndex;
    this.eraElapsedMs = 0;
    this.finalBossSpawned = false;
    this.miniBossSpawned = false;
    this.bossFightElapsedMs = 0;
    this.pendingAdvance = null;
    this.transitionRemainingMs = 0;

    for (let i = 0; i <= targetIndex; i += 1) {
      const eraItem = this.erasData.eras[i];
      this.gameState.unlockEra(eraItem.id, i, eraItem.name);
    }

    const targetEra = this.erasData.eras[targetIndex];
    this.fromEra = targetEra;
    this.toEra = targetEra;
    this.fromPalette = this.toPaletteState(targetEra);
    this.toPalette = this.toPaletteState(targetEra);
    this.currentPalette = this.toPaletteState(targetEra);

    this.applyEraImmediate(targetEra, targetIndex);
    this.syncStatusSnapshot();
    this.scene.game.events.emit(GAME_EVENTS.ERA_CHANGED, targetEra);
    return true;
  }

  /**
   * Dev helper: skips the era clock and performs the next era transition right
   * away, including its palette, enemy roster, sprite and cinematic event.
   */
  public forceNextEra(): boolean {
    if (this.finalBossSpawned) {
      return false;
    }
    const nextIndex = this.currentEraIndex + 1;
    if (nextIndex >= this.erasData.eras.length) {
      return false;
    }
    this.pendingAdvance = null;
    this.eraElapsedMs = 0;
    this.advanceToEra(nextIndex);
    this.syncStatusSnapshot();
    return true;
  }

  /** Spawns the current era's Boss immediately (used by DebugPanel). */
  public spawnCurrentEraBoss(camera: Phaser.Cameras.Scene2D.Camera): void {
    const era = this.erasData.eras[this.currentEraIndex];
    if (!era) {
      return;
    }
    const boss = this.waveSystem.spawnBoss(era.bossId, camera, false);
    if (boss) {
      this.scene.game.events.emit(GAME_EVENTS.BOSS_SPAWNED, {
        name: boss.name,
        isFinalBoss: false,
      });
    }
  }

  /**
   * Enters Sobrecarga Temporal: the era clock stops, every era's roster and
   * bosses are mixed, and a new wave starts every 45 s.
   */
  public startEndless(camera: Phaser.Cameras.Scene2D.Camera): void {
    if (this.endlessActive) {
      return;
    }

    this.endlessBaseElapsedMs = this.computeElapsedMs();
    this.endlessActive = true;
    this.endlessElapsedMs = 0;
    this.endlessWave = 1;
    this.pendingAdvance = null;
    this.finalBossSpawned = true;
    this.miniBossSpawned = true;

    const enemyIds: string[] = [];
    const bossIds: string[] = [];
    for (let i = 0; i < this.erasData.eras.length; i += 1) {
      const era = this.erasData.eras[i];
      for (let e = 0; e < era.enemyIds.length; e += 1) {
        if (!enemyIds.includes(era.enemyIds[e])) {
          enemyIds.push(era.enemyIds[e]);
        }
      }
      if (era.bossId && !bossIds.includes(era.bossId)) {
        bossIds.push(era.bossId);
      }
    }

    this.waveSystem.setEndlessPools(enemyIds, bossIds);
    this.gameState.startEndless();
    this.applyEndlessWave(1, camera);
    this.syncStatusSnapshot();
    this.scene.game.events.emit(GAME_EVENTS.ENDLESS_STARTED, { wave: 1 });
  }

  public isEndlessActive(): boolean {
    return this.endlessActive;
  }

  /**
   * Advances era clock, spawns era bosses when an era finishes, updates scaling,
   * and interpolates era palettes. The era is sealed while its boss is alive so
   * bosses from different eras can never stack.
   */
  public update(dtMs: number, camera: Phaser.Cameras.Scene2D.Camera): void {
    this.updateColorTransition(dtMs);

    if (this.endlessActive) {
      this.updateEndless(dtMs, camera);
      return;
    }

    if (this.finalBossSpawned) {
      this.syncStatusSnapshot();
      return;
    }

    if (this.pendingAdvance) {
      if (this.waveSystem.getActiveBoss() !== null) {
        this.bossFightElapsedMs += dtMs;
        this.syncStatusSnapshot();
        return;
      }

      const pending = this.pendingAdvance;
      this.pendingAdvance = null;
      this.eraElapsedMs = 0;

      if (pending.final) {
        this.spawnFinalBoss(camera);
        this.syncStatusSnapshot();
        return;
      }

      this.advanceToEra(pending.eraIndex);
      this.syncStatusSnapshot();
      return;
    }

    this.eraElapsedMs += dtMs;
    const currentDuration = this.getEraDurationMs(this.currentEraIndex);

    // Halfway through the era, a violet elite enters with a telegraphed attack.
    if (!this.miniBossSpawned) {
      const era = this.erasData.eras[this.currentEraIndex];
      if (era.miniBossId && this.eraElapsedMs >= currentDuration * 0.5) {
        const miniBoss = this.waveSystem.spawnMiniBoss(era.miniBossId, camera);
        if (miniBoss) {
          this.miniBossSpawned = true;
          this.scene.game.events.emit(GAME_EVENTS.MINI_BOSS_SPAWNED, {
            name: miniBoss.name,
          });
        }
      }
    }

    if (this.eraElapsedMs < currentDuration) {
      this.syncStatusSnapshot();
      return;
    }

    this.eraElapsedMs = currentDuration;
    const completedEra = this.erasData.eras[this.currentEraIndex];
    const nextIndex = this.currentEraIndex + 1;
    const isFinalEra = nextIndex >= this.erasData.eras.length;

    if (this.waveSystem.getActiveBoss() === null) {
      const boss = this.waveSystem.spawnBoss(completedEra.bossId, camera, isFinalEra);
      if (boss) {
        this.scene.game.events.emit(GAME_EVENTS.BOSS_SPAWNED, {
          name: boss.name,
          isFinalBoss: isFinalEra,
        });
      }
    }

    const activeBoss = this.waveSystem.getActiveBoss();
    if (isFinalEra) {
      if (activeBoss?.isFinalBoss) {
        this.finalBossSpawned = true;
      } else if (activeBoss) {
        // Wait for a leftover era boss before revealing the true final boss.
        this.pendingAdvance = { eraIndex: nextIndex, final: true };
      } else {
        this.spawnFinalBoss(camera);
      }
    } else if (activeBoss !== null) {
      this.pendingAdvance = { eraIndex: nextIndex, final: false };
    } else {
      // Enemy pool exhausted: never deadlock the era clock.
      this.advanceToEra(nextIndex);
    }

    this.syncStatusSnapshot();
  }

  private updateEndless(dtMs: number, camera: Phaser.Cameras.Scene2D.Camera): void {
    this.endlessElapsedMs += dtMs;
    this.gameState.endlessElapsedMs = this.endlessElapsedMs;

    const wave = computeEndlessWave(this.endlessElapsedMs);
    if (wave !== this.endlessWave) {
      this.endlessWave = wave;
      this.applyEndlessWave(wave, camera);
    }

    this.syncStatusSnapshot();
  }

  private applyEndlessWave(wave: number, camera: Phaser.Cameras.Scene2D.Camera): void {
    const scaling = computeEndlessScaling(wave);
    this.waveSystem.setDifficultyScaling(
      scaling.hpScale,
      scaling.speedScale,
      scaling.spawnIntervalFactor,
      scaling.bossHpScale,
    );
    this.gameState.setEndlessWave(wave);

    const boss = this.waveSystem.spawnEndlessBoss(wave, camera);
    if (boss) {
      this.scene.game.events.emit(GAME_EVENTS.BOSS_SPAWNED, {
        name: boss.name,
        isFinalBoss: false,
      });
    }
    this.scene.game.events.emit(GAME_EVENTS.ENDLESS_WAVE_STARTED, { wave });
  }

  private spawnFinalBoss(camera: Phaser.Cameras.Scene2D.Camera): void {
    const lastEra = this.erasData.eras[this.erasData.eras.length - 1];
    this.finalBossSpawned = true;
    const finalBoss = this.waveSystem.spawnBoss(lastEra.bossId, camera, true);
    if (finalBoss) {
      this.scene.game.events.emit(GAME_EVENTS.BOSS_SPAWNED, {
        name: finalBoss.name,
        isFinalBoss: true,
      });
    }
  }

  public reset(fastMode: boolean): void {
    this.fastMode = fastMode;
    this.currentEraIndex = 0;
    this.eraElapsedMs = 0;
    this.finalBossSpawned = false;
    this.miniBossSpawned = false;
    this.bossFightElapsedMs = 0;
    this.pendingAdvance = null;
    this.transitionRemainingMs = 0;
    this.endlessActive = false;
    this.endlessElapsedMs = 0;
    this.endlessBaseElapsedMs = 0;
    this.endlessWave = 1;
    this.waveSystem.clearEndlessPools();

    const firstEra = this.erasData.eras[0];
    this.fromEra = firstEra;
    this.toEra = firstEra;
    this.fromPalette = this.toPaletteState(firstEra);
    this.toPalette = this.toPaletteState(firstEra);
    this.currentPalette = this.toPaletteState(firstEra);
    this.applyEraImmediate(firstEra, 0);
    this.syncStatusSnapshot();
  }

  private advanceToEra(nextIndex: number): void {
    this.currentEraIndex = nextIndex;
    const era = this.erasData.eras[nextIndex];
    this.pendingAdvance = null;
    this.miniBossSpawned = false;

    this.gameState.unlockEra(era.id, nextIndex, era.name);
    this.waveSystem.setEraWaveConfig(era.enemyIds, era.spawnIntervalMs, era.enemiesPerSpawn);
    this.player?.applyEraSprite(era.playerSpritePath);

    this.fromEra = this.toEra;
    this.toEra = era;
    this.fromPalette = { ...this.currentPalette };
    this.toPalette = this.toPaletteState(era);
    this.transitionRemainingMs = Math.max(1, this.erasData.transitionDurationMs);
    this.gridSystem.setEraFloor(
      this.fromEra.id,
      this.toEra.id,
      0,
      this.fromEra.floorSpritePath,
      this.toEra.floorSpritePath,
    );

    this.syncStatusSnapshot();
    this.scene.game.events.emit(GAME_EVENTS.ERA_CHANGED, era);
  }

  private applyEraImmediate(era: EraConfig, index: number): void {
    this.gameState.unlockEra(era.id, index, era.name);
    this.waveSystem.setEraWaveConfig(era.enemyIds, era.spawnIntervalMs, era.enemiesPerSpawn);
    this.player?.applyEraSprite(era.playerSpritePath);
    this.scene.cameras.main.setBackgroundColor(this.currentPalette.bg);
    this.gridSystem.setEraFloorImmediate(era.id, era.floorSpritePath);
    this.gridSystem.setPalette(
      this.currentPalette.grid,
      this.currentPalette.majorGrid,
      this.currentPalette.axis,
    );
    this.gridSystem.update(this.scene.cameras.main);
  }

  private updateColorTransition(dtMs: number): void {
    if (this.transitionRemainingMs <= 0) {
      return;
    }

    this.transitionRemainingMs = Math.max(0, this.transitionRemainingMs - dtMs);
    const duration = Math.max(1, this.erasData.transitionDurationMs);
    const t = 1 - this.transitionRemainingMs / duration;

    this.currentPalette.bg = lerpRgbColor(this.fromPalette.bg, this.toPalette.bg, t);
    this.currentPalette.grid = lerpRgbColor(this.fromPalette.grid, this.toPalette.grid, t);
    this.currentPalette.majorGrid = lerpRgbColor(
      this.fromPalette.majorGrid,
      this.toPalette.majorGrid,
      t,
    );
    this.currentPalette.axis = lerpRgbColor(this.fromPalette.axis, this.toPalette.axis, t);

    this.scene.cameras.main.setBackgroundColor(this.currentPalette.bg);
    this.gridSystem.setEraFloor(
      this.fromEra.id,
      this.toEra.id,
      t,
      this.fromEra.floorSpritePath,
      this.toEra.floorSpritePath,
    );
    this.gridSystem.setPalette(
      this.currentPalette.grid,
      this.currentPalette.majorGrid,
      this.currentPalette.axis,
    );
  }

  private getEraDurationMs(index: number): number {
    const era = this.erasData.eras[index];
    if (!era) {
      return 300_000;
    }
    const seconds = this.fastMode ? era.fastDurationSeconds : era.durationSeconds;
    return Math.max(1000, seconds * 1000);
  }

  private computeTotalDurationMs(): number {
    let total = 0;
    for (let i = 0; i < this.erasData.eras.length; i += 1) {
      total += this.getEraDurationMs(i);
    }
    return total;
  }

  private computeElapsedMs(): number {
    let completed = 0;
    for (let i = 0; i < this.currentEraIndex; i += 1) {
      completed += this.getEraDurationMs(i);
    }
    return completed + this.eraElapsedMs + this.bossFightElapsedMs;
  }

  private syncStatusSnapshot(): void {
    if (this.endlessActive) {
      const elapsedMs = this.endlessBaseElapsedMs + this.endlessElapsedMs;
      const scaling = computeEndlessScaling(this.endlessWave);
      this.statusSnapshot.eraIndex = this.currentEraIndex;
      this.statusSnapshot.totalEras = this.erasData.eras.length;
      this.statusSnapshot.eraName = 'Sobrecarga Temporal';
      this.statusSnapshot.eraAccentColor = '#efc368';
      this.statusSnapshot.elapsedMs = elapsedMs;
      this.statusSnapshot.totalDurationMs = elapsedMs + ENDLESS_WAVE_INTERVAL_MS;
      this.statusSnapshot.fastMode = this.fastMode;
      this.statusSnapshot.hpScale = scaling.hpScale;
      this.statusSnapshot.speedScale = scaling.speedScale;
      this.statusSnapshot.finalBossActive = false;
      this.statusSnapshot.bossGateActive = false;
      this.statusSnapshot.endlessActive = true;
      this.statusSnapshot.endlessWave = this.endlessWave;
      this.statusSnapshot.endlessElapsedMs = this.endlessElapsedMs;
      this.gameState.elapsedTimeMs = elapsedMs;
      return;
    }

    const era = this.erasData.eras[this.currentEraIndex];
    const elapsedMs = this.computeElapsedMs();
    const totalDurationMs = this.computeTotalDurationMs();
    const progressMinutes =
      totalDurationMs > 0 ? (elapsedMs / totalDurationMs) * REFERENCE_RUN_MINUTES : 0;

    const scaling = computeDifficultyScaling(
      progressMinutes,
      this.currentEraIndex,
      this.balanceConfig,
    );
    this.waveSystem.setDifficultyScaling(
      scaling.hpScale,
      scaling.speedScale,
      scaling.spawnIntervalFactor,
      scaling.bossHpScale,
    );

    this.gameState.elapsedTimeMs = elapsedMs;
    this.statusSnapshot.eraIndex = this.currentEraIndex;
    this.statusSnapshot.totalEras = this.erasData.eras.length;
    this.statusSnapshot.eraName = era.name;
    this.statusSnapshot.eraAccentColor = era.accentColor;
    this.statusSnapshot.elapsedMs = elapsedMs;
    this.statusSnapshot.totalDurationMs = totalDurationMs;
    this.statusSnapshot.fastMode = this.fastMode;
    this.statusSnapshot.hpScale = scaling.hpScale;
    this.statusSnapshot.speedScale = scaling.speedScale;
    this.statusSnapshot.finalBossActive = this.finalBossSpawned;
    this.statusSnapshot.bossGateActive = this.pendingAdvance !== null;
    this.statusSnapshot.endlessActive = false;
    this.statusSnapshot.endlessWave = 1;
    this.statusSnapshot.endlessElapsedMs = 0;
  }

  private toPaletteState(era: EraConfig): PaletteState {
    return {
      bg: parseHexColor(era.backgroundColor),
      grid: parseHexColor(era.gridColor),
      majorGrid: parseHexColor(era.majorGridColor),
      axis: parseHexColor(era.axisColor),
    };
  }
}
