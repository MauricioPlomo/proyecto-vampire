import type { WorldPickupEffect } from '../core/types';

/**
 * Lightweight procedural retro synthesizer built on the browser's native Web Audio API.
 * Uses zero external audio files and applies per-effect rate limits for 60 FPS safety.
 */
interface MusicScale {
  root: number;
  intervals: number[];
  stepSeconds: number;
}

/** Per-era procedural loops: same synth, different mode, tempo and register. */
const MUSIC_SCALES: Record<string, MusicScale> = {
  stone: { root: 110, intervals: [0, 3, 5, 7, 10, 12, 15], stepSeconds: 0.3 },
  medieval: { root: 130.81, intervals: [0, 2, 3, 5, 7, 10, 12], stepSeconds: 0.26 },
  future: { root: 98, intervals: [0, 1, 5, 7, 8, 12, 13], stepSeconds: 0.215 },
};

const MUSIC_ARP_PATTERN = [0, 2, 4, 1, 3, 5, 4, 2, 0, 3, 6, 4, 2, 5, 3, 1];

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  private musicRunning = false;
  private musicEraId = 'stone';
  private musicStep = 0;
  private musicNextTime = 0;
  private muted = false;

  private lastShootTime = -1;
  private lastHitTime = -1;
  private lastPlayerHitTime = -1;
  private lastGemTime = -1;
  private lastCoinTime = -1;
  private lastPropBreakTime = -1;
  private lastKillTime = -1;
  /** Fast-kill streak feeding the rising kill pitch; resets by time window. */
  private killStreak = 0;
  private lastCardSelectTime = -1;
  private lastUltiReadyTime = -1;
  private lastSpearTime = -1;
  private lastArrowRainTime = -1;
  private lastMissileTime = -1;
  private lastSpectacleTime = -1;
  private gemStreak = 0;
  private noiseBuffer: AudioBuffer | null = null;

  // Loud enough to reach the player over phone speakers; the master
  // compressor below keeps the summed buses from clipping at this level.
  private readonly masterVolume = 0.72;
  // Music bus headroom: the user setting multiplies this level (0.8 → 0.6).
  private readonly musicBusLevel = 0.75;
  private musicLevel = 0.8;
  private sfxLevel = 0.8;

  private readonly onUserGesture = (): void => {
    this.unlock();
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.onUserGesture, { passive: true });
      window.addEventListener('keydown', this.onUserGesture, { passive: true });
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /** Single switch for both buses: SFX through master and the era music loop. */
  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMuteGains();
  }

  private applyMuteGains(): void {
    if (!this.ctx) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.masterVolume,
        now,
        0.015,
      );
    }
    this.applyBusGains();
  }

  /** Applies the independent music/SFX settings on top of the global mute. */
  private applyBusGains(): void {
    if (!this.ctx) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.musicGain) {
      this.musicGain.gain.cancelScheduledValues(now);
      this.musicGain.gain.setTargetAtTime(
        this.muted ? 0 : this.musicLevel * this.musicBusLevel,
        now,
        0.015,
      );
    }
    if (this.sfxGain) {
      this.sfxGain.gain.cancelScheduledValues(now);
      this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : this.sfxLevel, now, 0.015);
    }
  }

  /** Sets both independent buses; values are clamped to 0..1. */
  public setVolumes(musicVolume: number, sfxVolume: number): void {
    this.musicLevel = Math.min(1, Math.max(0, Number.isFinite(musicVolume) ? musicVolume : 0.8));
    this.sfxLevel = Math.min(1, Math.max(0, Number.isFinite(sfxVolume) ? sfxVolume : 0.8));
    this.applyBusGains();
  }

  public getVolumes(): { musicVolume: number; sfxVolume: number } {
    return { musicVolume: this.musicLevel, sfxVolume: this.sfxLevel };
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Lazily initializes and resumes AudioContext inside a user gesture when possible. */
  public unlock(): void {
    if (typeof window === 'undefined') {
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtx) {
      return;
    }

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;

      // Master compressor before the speakers: the high master gain stays
      // loud while transients and stacked SFX are tamed instead of clipping.
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -8;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.22;
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.muted ? 0 : this.sfxLevel;
      this.sfxGain.connect(this.masterGain);
    }

    if (this.ctx.state === 'suspended') {
      // Browsers keep the context suspended until a gesture; resync the music
      // scheduler right after resuming so the era loop starts on that gesture.
      void this.ctx
        .resume()
        .then(() => this.syncMusicAfterResume())
        .catch(() => {});
      return;
    }

    this.syncMusicAfterResume();
  }

  /** Restarts the music clock from "now" once the audio context is running. */
  private syncMusicAfterResume(): void {
    if (!this.ctx || !this.musicRunning) {
      return;
    }
    // Never schedule notes in the past after a long suspension.
    this.musicNextTime = Math.max(this.musicNextTime, this.ctx.currentTime + 0.06);
  }

  public playShoot(weaponId: string): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastShootTime < 0.055) {
      return;
    }
    this.lastShootTime = now;

    if (weaponId === 'laser') {
      this.triggerTone(ctx, 'sawtooth', 880, 260, 0.075, 0.16, now);
    } else if (weaponId === 'crossbow') {
      this.triggerTone(ctx, 'triangle', 520, 210, 0.065, 0.2, now);
    } else {
      this.triggerTone(ctx, 'triangle', 320, 145, 0.055, 0.18, now);
    }
  }

  public playHit(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastHitTime < 0.045) {
      return;
    }
    this.lastHitTime = now;

    this.triggerTone(ctx, 'square', 165, 72, 0.045, 0.12, now);
    this.triggerNoiseBurst(ctx, 2600, 1100, 0.9, 0.03, 0.05, now);
  }

  /**
   * Satisfying kill pop. Consecutive kills inside 0.85 s climb in pitch up to
   * six steps, then the streak restarts, so a crowd wipe reads as a rising run
   * without turning into a wall of high tones.
   */
  public playKill(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastKillTime < 0.03) {
      return;
    }
    const gap = now - this.lastKillTime;
    this.killStreak = gap <= 0.85 ? Math.min(this.killStreak + 1, 6) : 0;
    this.lastKillTime = now;

    const pitch = Math.min(720, Math.round(300 * Math.pow(1.09, this.killStreak)));
    const sparkle = Math.round(Math.min(1800, 880 * Math.pow(1.035, this.killStreak)));
    this.triggerNoiseBurst(ctx, 2400 + this.killStreak * 120, 650, 1.1, 0.055, 0.11, now);
    this.triggerTone(ctx, 'triangle', pitch, Math.round(pitch * 0.5), 0.06, 0.15, now);
    this.triggerTone(ctx, 'sine', sparkle, 1400, 0.07, 0.07, now + 0.02);
  }

  /** Electric crackle for chain-lightning jumps and orbital shard hits. */
  public playChainZap(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerNoiseBurst(ctx, 3400, 900, 1.4, 0.09, 0.1, now);
    this.triggerTone(ctx, 'sawtooth', 1240, 220, 0.1, 0.13, now);
    this.triggerTone(ctx, 'triangle', 620, 1240, 0.08, 0.08, now + 0.01);
  }

  /** Flint Spear nova: stone whoosh over a low wooden thump. */
  public playSpearNova(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastSpearTime < 0.1) {
      return;
    }
    this.lastSpearTime = now;

    this.triggerNoiseBurst(ctx, 3200, 700, 0.9, 0.22, 0.075, now);
    this.triggerTone(ctx, 'triangle', 380, 120, 0.2, 0.13, now);
    this.triggerTone(ctx, 'sawtooth', 150, 70, 0.16, 0.06, now + 0.01);
  }

  /** Arrow rain: a whistling descent followed by a volley of wooden impacts. */
  public playArrowRain(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastArrowRainTime < 0.25) {
      return;
    }
    this.lastArrowRainTime = now;

    this.triggerTone(ctx, 'sine', 1900, 620, 0.35, 0.09, now);
    this.triggerNoiseBurst(ctx, 4200, 1400, 0.7, 0.3, 0.05, now);
    for (let i = 0; i < 4; i += 1) {
      this.triggerNoiseBurst(ctx, 1400, 380, 0.9, 0.05, 0.05, now + 0.36 + i * 0.035);
    }
  }

  /** Micro-missile salvo: a rising saw under six staggered launch pops. */
  public playMissileVolley(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastMissileTime < 0.3) {
      return;
    }
    this.lastMissileTime = now;

    this.triggerTone(ctx, 'sawtooth', 220, 900, 0.42, 0.1, now);
    for (let i = 0; i < 6; i += 1) {
      this.triggerTone(ctx, 'triangle', 520 + i * 60, 260, 0.09, 0.07, now + i * 0.07);
    }
    this.triggerNoiseBurst(ctx, 5200, 1800, 0.8, 0.32, 0.05, now + 0.02);
  }

  /** Shared area impact for arrow landings and missile explosions. */
  public playSpectacleImpact(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastSpectacleTime < 0.06) {
      return;
    }
    this.lastSpectacleTime = now;

    this.triggerTone(ctx, 'sawtooth', 130, 42, 0.18, 0.16, now);
    this.triggerNoiseBurst(ctx, 1100, 240, 0.8, 0.16, 0.08, now);
  }

  /** Mythic fanfare when two era weapons fuse into their evolved form. */
  public playFusion(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'sawtooth', 98, 196, 0.5, 0.16, now);
    this.triggerNoiseBurst(ctx, 1200, 5200, 0.6, 0.35, 0.09, now);
    const chord = [261.63, 329.63, 392.0, 523.25, 659.25, 783.99];
    for (let i = 0; i < chord.length; i += 1) {
      const t = now + 0.05 + i * 0.055;
      this.triggerTone(ctx, 'triangle', chord[i], chord[i] * 1.01, 0.5, 0.14, t);
      this.triggerTone(ctx, 'sine', chord[i] * 2, chord[i] * 2, 0.36, 0.07, t + 0.015);
    }
  }

  /** Devastating Cataclismo Cronológico: sub drop, metallic blast and chord. */
  public playUltimate(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerNoiseBurst(ctx, 5200, 120, 1.1, 0.85, 0.16, now);
    this.triggerNoiseBurst(ctx, 240, 4200, 0.7, 0.55, 0.1, now + 0.02);
    this.triggerTone(ctx, 'sawtooth', 58, 240, 0.7, 0.24, now);
    this.triggerTone(ctx, 'sine', 44, 26, 1.15, 0.3, now);

    const chord = [130.81, 196.0, 261.63, 392.0, 523.25];
    for (let i = 0; i < chord.length; i += 1) {
      const t = now + 0.03 + i * 0.03;
      this.triggerTone(ctx, 'triangle', chord[i] * 2, chord[i] * 2.02, 0.8, 0.13, t);
      this.triggerTone(ctx, 'sine', chord[i] * 4, chord[i] * 4, 0.5, 0.05, t + 0.01);
    }
  }

  /**
   * Crystalline, unmistakable chime when the Cataclismo meter hits 100%:
   * a bright four-note arpeggio with a glassy octave sparkle.
   */
  public playUltiReady(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // One cue per readiness window: a scene rebuild must not stack the arpeggio.
    if (now - this.lastUltiReadyTime < 0.6) {
      return;
    }
    this.lastUltiReadyTime = now;

    // Electric ascent: a filtered noise sweep climbing into the crystal chime.
    this.triggerTone(ctx, 'triangle', 620, 2480, 0.34, 0.1, now);
    this.triggerNoiseBurst(ctx, 900, 6400, 1.2, 0.3, 0.07, now);

    const notes = [1046.5, 1318.51, 1567.98, 2093.0];
    for (let i = 0; i < notes.length; i += 1) {
      const t = now + 0.1 + i * 0.075;
      this.triggerTone(ctx, 'sine', notes[i], notes[i] * 1.004, 0.55, 0.15, t);
      this.triggerTone(ctx, 'triangle', notes[i] * 2, notes[i] * 2, 0.32, 0.06, t + 0.012);
    }
    this.triggerNoiseBurst(ctx, 7200, 3200, 0.32, 0.16, 0.05, now + 0.1);
  }

  /** Rising charge sweep layered under the ~1.3 s era transformation. */
  public playEvolutionCharge(durationSec = 1.3): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'sawtooth', 70, 660, durationSec * 0.92, 0.12, now);
    this.triggerTone(ctx, 'triangle', 110, 880, durationSec * 0.9, 0.09, now);
    this.triggerNoiseBurst(ctx, 300, 5200, 1.2, durationSec * 0.85, 0.06, now);
  }

  /** Golden climax crack + chord when the evolved era form appears. */
  public playEvolutionClimax(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerNoiseBurst(ctx, 6000, 220, 0.9, 0.7, 0.18, now);
    this.triggerTone(ctx, 'sawtooth', 62, 28, 0.8, 0.3, now);
    const chord = [261.63, 329.63, 392.0, 523.25, 659.25];
    for (let i = 0; i < chord.length; i += 1) {
      const t = now + i * 0.035;
      this.triggerTone(ctx, 'triangle', chord[i], chord[i] * 1.01, 0.9, 0.15, t);
      this.triggerTone(ctx, 'sine', chord[i] * 2, chord[i] * 2, 0.6, 0.06, t + 0.015);
    }
  }

  /** Reward jingle for beating the stored best run. */
  public playNewRecord(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    for (let i = 0; i < notes.length; i += 1) {
      const t = now + i * 0.07;
      this.triggerTone(ctx, 'triangle', notes[i], notes[i] * 1.02, 0.24, 0.16, t);
      this.triggerTone(ctx, 'sine', notes[i] * 2, notes[i] * 2, 0.18, 0.06, t + 0.02);
    }
  }

  /** Deep low thud played when the player takes damage. */
  public playPlayerHit(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastPlayerHitTime < 0.14) {
      return;
    }
    this.lastPlayerHitTime = now;

    this.triggerTone(ctx, 'sawtooth', 138, 46, 0.15, 0.28, now);
    this.triggerTone(ctx, 'triangle', 92, 36, 0.18, 0.3, now);
  }

  /** Plays a short chime whose pitch rises chromatically on rapid consecutive pickups. */
  public playGemPickup(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastGemTime < 0.035) {
      return;
    }

    if (this.lastGemTime >= 0 && now - this.lastGemTime <= 0.45) {
      this.gemStreak = Math.min(16, this.gemStreak + 1);
    } else {
      this.gemStreak = 0;
    }
    this.lastGemTime = now;

    const freq = 523.25 * Math.pow(1.059463, this.gemStreak);
    this.triggerTone(ctx, 'sine', freq, freq * 1.12, 0.075, 0.22, now);
  }

  /** Crisp golden double-chime played when collecting coins. */
  public playCoinPickup(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastCoinTime < 0.04) {
      return;
    }
    this.lastCoinTime = now;

    this.triggerTone(ctx, 'triangle', 987.77, 1318.51, 0.06, 0.2, now);
    this.triggerTone(ctx, 'sine', 1567.98, 1760, 0.085, 0.16, now + 0.045);
  }

  public playLevelUp(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i += 1) {
      this.triggerTone(ctx, 'triangle', notes[i], notes[i] * 1.02, 0.11, 0.22, now + i * 0.065);
    }
  }

  public playEraChange(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [220, 329.63, 440, 659.25];
    for (let i = 0; i < notes.length; i += 1) {
      this.triggerTone(ctx, 'sawtooth', notes[i], notes[i] * 1.06, 0.16, 0.13, now + i * 0.075);
    }
  }

  /** Crisp dry crack + low thud played when a breakable world prop shatters. */
  public playPropBreak(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastPropBreakTime < 0.04) {
      return;
    }
    this.lastPropBreakTime = now;

    this.triggerNoiseBurst(ctx, 1150, 320, 1.3, 0.095, 0.24, now);
    this.triggerTone(ctx, 'square', 210, 58, 0.065, 0.14, now);
    this.triggerTone(ctx, 'triangle', 140, 48, 0.09, 0.2, now + 0.015);
  }

  /** Epic multi-beat treasure fanfare synchronized with the 0.9 s chest reveal. */
  public playChestOpen(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Beat 1–4: rising anticipation buildup during chest vibration
    const buildup = [293.66, 369.99, 440.0, 587.33];
    for (let i = 0; i < buildup.length; i += 1) {
      const t = now + i * 0.135;
      this.triggerTone(ctx, 'triangle', buildup[i], buildup[i] * 1.02, 0.18, 0.18, t);
      this.triggerTone(ctx, 'sine', buildup[i] * 0.5, buildup[i] * 0.5, 0.15, 0.12, t);
    }

    // Impact climax (~0.60 s): bright celebratory gold chord
    const burstTime = now + 0.58;
    const chord = [587.33, 739.99, 880.0, 1174.66];
    for (let i = 0; i < chord.length; i += 1) {
      this.triggerTone(ctx, 'triangle', chord[i], chord[i] * 1.015, 0.38, 0.18, burstTime + i * 0.018);
      this.triggerTone(ctx, 'sine', chord[i] * 1.5, chord[i] * 1.5, 0.3, 0.09, burstTime + 0.03);
    }
  }

  /** Crisp ascending reveal chime played when advancing from chest reward 1 to reward 2. */
  public playChestStep(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [739.99, 880.0, 1108.73, 1479.98];
    for (let i = 0; i < notes.length; i += 1) {
      const t = now + i * 0.045;
      this.triggerTone(ctx, 'triangle', notes[i], notes[i] * 1.02, 0.16, 0.18, t);
      this.triggerTone(ctx, 'sine', notes[i] * 1.5, notes[i] * 1.5, 0.12, 0.08, t + 0.015);
    }
  }

  /** Mythic resonant chord flourish played when a Legendary card appears in the modal. */
  public playLegendaryAppear(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'sawtooth', 146.83, 293.66, 0.24, 0.12, now);
    const shimmer = [587.33, 739.99, 880.0, 1174.66, 1760.0];
    for (let i = 0; i < shimmer.length; i += 1) {
      const t = now + 0.03 + i * 0.038;
      this.triggerTone(ctx, 'triangle', shimmer[i], shimmer[i] * 1.015, 0.42, 0.16, t);
      this.triggerTone(ctx, 'sine', shimmer[i] * 2, shimmer[i] * 2, 0.34, 0.07, t + 0.02);
    }
  }

  /**
   * Violet Pacto Cronológico reveal: a low, mystical swell under a crystalline
   * chord, so the purple modal has its own unmistakable entrance.
   */
  public playArcanaOpen(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'sine', 87.31, 65.41, 1.15, 0.26, now);
    this.triggerTone(ctx, 'triangle', 130.81, 110.0, 0.98, 0.16, now + 0.02);
    this.triggerNoiseBurst(ctx, 5200, 1400, 0.55, 0.42, 0.05, now);

    const crystal = [261.63, 329.63, 392.0, 523.25, 783.99];
    for (let i = 0; i < crystal.length; i += 1) {
      const t = now + 0.06 + i * 0.062;
      this.triggerTone(ctx, 'sine', crystal[i], crystal[i] * 1.004, 0.9, 0.11, t);
      this.triggerTone(ctx, 'triangle', crystal[i] * 2, crystal[i] * 2, 0.6, 0.045, t + 0.02);
    }
  }

  /** Crisp, dry confirmation played when any card is chosen in a modal. */
  public playCardSelect(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastCardSelectTime < 0.04) {
      return;
    }
    this.lastCardSelectTime = now;

    this.triggerNoiseBurst(ctx, 4800, 2400, 0.9, 0.045, 0.08, now);
    this.triggerTone(ctx, 'triangle', 1318.51, 1975.53, 0.07, 0.15, now);
    this.triggerTone(ctx, 'sine', 1975.53, 2637.02, 0.06, 0.09, now + 0.05);
  }

  /**
   * Cinematic warning for random event waves: a descending sub-bass slam under
   * a detuned war-horn chord, loud enough to cut through music and gunfire.
   */
  public playEventAlert(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Sub-bass impact + felt low thud.
    this.triggerTone(ctx, 'sine', 104, 28, 0.6, 0.4, now);
    this.triggerTone(ctx, 'triangle', 58, 22, 0.72, 0.26, now + 0.015);
    this.triggerNoiseBurst(ctx, 3600, 420, 0.9, 0.3, 0.16, now);

    // Filtered metallic war-horn chord, slightly detuned and falling away.
    const horn = [164.81, 220.0, 246.94, 329.63];
    for (let i = 0; i < horn.length; i += 1) {
      const t = now + 0.035 + i * 0.018;
      this.triggerTone(ctx, 'sawtooth', horn[i], horn[i] * 0.93, 0.66, 0.17, t);
      this.triggerTone(ctx, 'square', horn[i] * 0.5, horn[i] * 0.47, 0.5, 0.08, t);
    }
  }

  /** Deep ominous horn chord played when an Era Boss spawns. */
  public playBossSpawn(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'sawtooth', 130.81, 98.0, 0.35, 0.18, now);
    this.triggerTone(ctx, 'triangle', 196.0, 146.83, 0.38, 0.2, now + 0.08);
  }

  /**
   * Triumphant boss-kill fanfare. The era music ducks to 30% for 1.2 s so the
   * brass call and final chord land cleanly over the mix.
   */
  public playBossDefeat(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.duckMusic(1.2);

    // Timpani impact under a rising brass call.
    this.triggerTone(ctx, 'sine', 62, 30, 0.9, 0.3, now);
    this.triggerNoiseBurst(ctx, 3200, 260, 0.9, 0.7, 0.14, now);
    const call = [261.63, 329.63, 392.0, 523.25];
    for (let i = 0; i < call.length; i += 1) {
      const t = now + 0.12 + i * 0.14;
      this.triggerTone(ctx, 'sawtooth', call[i], call[i] * 1.01, 0.3, 0.2, t);
      this.triggerTone(ctx, 'triangle', call[i] * 2, call[i] * 2, 0.26, 0.1, t + 0.01);
    }

    // Final heroic chord with a high sparkle.
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    for (let i = 0; i < chord.length; i += 1) {
      const t = now + 0.72 + i * 0.02;
      this.triggerTone(ctx, 'triangle', chord[i], chord[i] * 1.005, 0.85, 0.2, t);
      this.triggerTone(ctx, 'sine', chord[i] * 2, chord[i] * 2, 0.6, 0.07, t + 0.015);
    }
  }

  /** Briefly lowers the music bus so a victory fanfare can shine through. */
  private duckMusic(durationSec: number): void {
    if (!this.ctx || !this.musicGain || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const level = Math.max(0.0001, this.musicLevel * this.musicBusLevel);
    const gain = this.musicGain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(level, now);
    gain.linearRampToValueAtTime(level * 0.3, now + 0.08);
    gain.setValueAtTime(level * 0.3, now + durationSec);
    gain.linearRampToValueAtTime(level, now + durationSec + 0.35);
  }

  /** Heavy descending bass sweep played during the player death sequence. */
  public playPlayerDeath(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'triangle', 148, 34, 0.9, 0.34, now);
    this.triggerTone(ctx, 'sawtooth', 196, 44, 0.78, 0.22, now + 0.04);
    this.triggerTone(ctx, 'sine', 98, 28, 0.98, 0.26, now + 0.12);
  }

  /** Distinct procedural audio cues per WorldPickup effect. */
  public playWorldPickup(effect: WorldPickupEffect): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (effect === 'heal') {
      // Warm ascending major chord arpeggio
      const chord = [523.25, 659.25, 783.99, 1046.5];
      for (let i = 0; i < chord.length; i += 1) {
        const t = now + i * 0.048;
        this.triggerTone(ctx, 'triangle', chord[i], chord[i] * 1.01, 0.22, 0.17, t);
        this.triggerTone(ctx, 'sine', chord[i] * 0.5, chord[i] * 0.5, 0.24, 0.11, t);
      }
    } else if (effect === 'magnetAll') {
      // Electromagnetic harmonic sweep
      this.triggerTone(ctx, 'sine', 240, 1480, 0.36, 0.24, now);
      this.triggerTone(ctx, 'sawtooth', 180, 960, 0.32, 0.1, now + 0.02);
      this.triggerTone(ctx, 'triangle', 660, 1980, 0.26, 0.14, now + 0.08);
    } else if (effect === 'frenzy') {
      // Rapid high-energy overdrive pulse stabs
      const stabs = [392.0, 523.25, 659.25, 880.0, 1174.66];
      for (let i = 0; i < stabs.length; i += 1) {
        const t = now + i * 0.032;
        this.triggerTone(ctx, 'sawtooth', stabs[i], stabs[i] * 1.18, 0.075, 0.14, t);
        this.triggerTone(ctx, 'square', stabs[i] * 0.5, stabs[i] * 0.6, 0.06, 0.08, t);
      }
    } else {
      // Rich gold treasure shimmer
      const goldNotes = [1174.66, 1479.98, 1760.0, 2349.32];
      for (let i = 0; i < goldNotes.length; i += 1) {
        const t = now + i * 0.042;
        this.triggerTone(ctx, 'triangle', goldNotes[i], goldNotes[i] * 1.02, 0.12, 0.18, t);
        this.triggerTone(ctx, 'sine', goldNotes[i] * 1.5, goldNotes[i] * 1.5, 0.14, 0.09, t);
      }
    }
  }

  /** Starts (or switches) the procedural era loop inside the current run. */
  public startMusic(eraId: string): void {
    if (typeof window === 'undefined') {
      return;
    }
    this.unlock();
    if (!this.ctx || !this.masterGain) {
      return;
    }

    if (!this.musicGain) {
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.muted ? 0 : this.musicLevel * this.musicBusLevel;
      this.musicGain.connect(this.masterGain);
    }

    this.musicEraId = MUSIC_SCALES[eraId] ? eraId : 'stone';
    if (this.musicRunning) {
      this.syncMusicAfterResume();
      return;
    }

    this.musicRunning = true;
    this.musicStep = 0;
    this.musicNextTime = this.ctx.currentTime + 0.08;
    this.musicTimer = setInterval(this.tickMusic, 180);
  }

  /** Crossfades the loop to another era without stopping the scheduler. */
  public setMusicEra(eraId: string): void {
    this.musicEraId = MUSIC_SCALES[eraId] ? eraId : 'stone';
  }

  public stopMusic(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.musicRunning = false;
  }

  private readonly tickMusic = (): void => {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) {
      return;
    }
    if (ctx.state !== 'running') {
      this.musicNextTime = ctx.currentTime + 0.1;
      return;
    }
    // Skipping scheduling while muted avoids a backlog of silent notes and
    // lets the loop resume cleanly from the current moment on unmute.
    if (this.muted) {
      this.musicNextTime = ctx.currentTime + 0.1;
      return;
    }

    const scale = MUSIC_SCALES[this.musicEraId] ?? MUSIC_SCALES.stone;
    // Do not try to catch up after a tab was suspended.
    if (this.musicNextTime < ctx.currentTime - 0.4) {
      this.musicNextTime = ctx.currentTime + 0.05;
    }

    while (this.musicNextTime < ctx.currentTime + 0.65) {
      this.scheduleMusicStep(scale, this.musicStep, this.musicNextTime);
      this.musicStep += 1;
      this.musicNextTime += scale.stepSeconds;
    }
  };

  private scheduleMusicStep(scale: MusicScale, step: number, time: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) {
      return;
    }

    const pattern = MUSIC_ARP_PATTERN;
    const degree = pattern[step % pattern.length];
    const interval = scale.intervals[degree % scale.intervals.length];
    const octave = step % 16 < 8 ? 2 : 4;
    const freq = scale.root * 2 ** (interval / 12) * (octave / 2);

    // Soft triangle arpeggio.
    this.triggerTone(ctx, 'triangle', freq, freq * 1.005, 0.19, 0.16, time, this.musicGain);

    // Sub bass every four steps.
    if (step % 4 === 0) {
      this.triggerTone(
        ctx,
        'sine',
        scale.root / 2,
        scale.root / 2,
        0.55,
        0.2,
        time,
        this.musicGain,
      );
    }

    // Wide pad every eight steps: root + fifth, slowly decaying.
    if (step % 8 === 0) {
      const fifth = scale.root * 2 ** (7 / 12);
      this.triggerTone(ctx, 'sine', scale.root, scale.root, 1.6, 0.08, time, this.musicGain);
      this.triggerTone(ctx, 'sine', fifth, fifth, 1.5, 0.05, time + 0.02, this.musicGain);
    }
  }

  public destroy(): void {
    this.stopMusic();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.onUserGesture);
      window.removeEventListener('keydown', this.onUserGesture);
    }
    this.musicGain = null;
    this.sfxGain = null;
    this.compressor = null;
    this.noiseBuffer = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }

  private ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 0.12));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      channel[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private triggerNoiseBurst(
    ctx: AudioContext,
    startFreq: number,
    endFreq: number,
    q: number,
    durationSec: number,
    peakGain: number,
    startTime: number,
  ): void {
    if (!this.masterGain) {
      return;
    }
    const source = ctx.createBufferSource();
    source.buffer = this.ensureNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(q, startTime);
    filter.frequency.setValueAtTime(Math.max(60, startFreq), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + durationSec);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain ?? this.masterGain);

    source.start(startTime);
    source.stop(startTime + durationSec + 0.01);
  }

  private readyContext(): AudioContext | null {
    if (this.muted) {
      return null;
    }
    if (!this.ctx) {
      this.unlock();
    }
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') {
      return null;
    }
    return this.ctx;
  }

  private triggerTone(
    ctx: AudioContext,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    peakGain: number,
    startTime: number,
    destination: AudioNode | null = null,
  ): void {
    const target = destination ?? this.sfxGain ?? this.masterGain;
    if (!target) {
      return;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(target);

    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.015);
  }
}
