import type { WorldPickupEffect } from '../core/types';

/**
 * Lightweight procedural retro synthesizer built on the browser's native Web Audio API.
 * Uses zero external audio files and applies per-effect rate limits for 60 FPS safety.
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;

  private lastShootTime = -1;
  private lastHitTime = -1;
  private lastPlayerHitTime = -1;
  private lastGemTime = -1;
  private lastCoinTime = -1;
  private lastPropBreakTime = -1;
  private gemStreak = 0;
  private noiseBuffer: AudioBuffer | null = null;

  private readonly masterVolume = 0.22;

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

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.015,
      );
    }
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
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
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

  /** Sharp two-tone tactical warning chime when a periodic random event wave spawns. */
  public playEventAlert(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'sawtooth', 330.0, 440.0, 0.11, 0.15, now);
    this.triggerTone(ctx, 'triangle', 493.88, 659.25, 0.16, 0.18, now + 0.1);
  }

  /** Deep ominous horn chord played when an Era Boss spawns. */
  public playBossSpawn(): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.triggerTone(ctx, 'sawtooth', 130.81, 98.0, 0.35, 0.18, now);
    this.triggerTone(ctx, 'triangle', 196.0, 146.83, 0.38, 0.2, now + 0.08);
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

  public destroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.onUserGesture);
      window.removeEventListener('keydown', this.onUserGesture);
    }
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
    gain.connect(this.masterGain);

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
  ): void {
    if (!this.masterGain) {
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
    gain.connect(this.masterGain);

    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.015);
  }
}
