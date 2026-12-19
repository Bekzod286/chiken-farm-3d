// Procedural Web Audio API synthesizer for alpine ambience & chicken game SFX.
// Unlocks gracefully on first user gesture; zero external audio asset dependencies.

import type { SimEvent } from '../core/state';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  public muted = false;
  private externalDuck = false;

  private updateMasterGain(): void {
    if (this.masterGain && this.ctx) {
      const target = this.muted || this.externalDuck ? 0 : 0.35;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    }
  }

  public setExternalDuck(ducked: boolean): void {
    this.externalDuck = ducked;
    this.updateMasterGain();
  }

  public unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted || this.externalDuck ? 0 : 0.35;
        this.masterGain.connect(this.ctx.destination);
        this.startAlpineBreeze();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } catch {
      // Ignore audio failures gracefully in locked-down/headless environments
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.updateMasterGain();
    return this.muted;
  }

  private startAlpineBreeze(): void {
    if (!this.ctx || !this.masterGain) return;
    const bufferSize = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.7;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.04;

    noise.connect(filter);
    filter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    noise.start();
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainVal = 0.25,
    delay = 0,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted || this.externalDuck || this.ctx.state !== 'running') return;
    try {
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignore individual synth hiccups
    }
  }

  public handleEvent(ev: SimEvent): void {
    switch (ev.type) {
      case 'EGG_CRACK':
        this.playTone(900, 260, 0.08, 'square', 0.14);
        this.playTone(420, 180, 0.06, 'triangle', 0.18, 0.02);
        break;
      case 'HATCH_COMPLETE':
        this.playTone(392, 392, 0.18, 'triangle', 0.26, 0);
        this.playTone(523.25, 523.25, 0.22, 'triangle', 0.26, 0.1);
        this.playTone(659.25, 783.99, 0.45, 'sine', 0.28, 0.22);
        break;
      case 'PICKUP':
        this.playTone(580, 920, 0.12, 'sine', 0.2);
        if (ev.resourceType === 'GOLD_SEED') {
          this.playTone(784, 1175, 0.35, 'triangle', 0.26, 0.08);
        }
        break;
      case 'ATTACK':
        this.playTone(320, 140, 0.11, 'sawtooth', 0.18);
        break;
      case 'HIT':
        this.playTone(170, 62, 0.16, 'triangle', 0.32);
        break;
      case 'JUMP':
        this.playTone(290, 560, 0.14, 'sine', 0.16);
        break;
      case 'RECRUIT':
        // Cheerful chicken peep + warm chime
        this.playTone(760, 1080, 0.12, 'sine', 0.2, 0);
        this.playTone(880, 1280, 0.18, 'triangle', 0.22, 0.12);
        break;
      case 'EVOLVE':
      case 'CAMP_FOUNDED':
        // Warm Swiss Alpine horn-like triad
        this.playTone(261.63, 261.63, 0.5, 'sawtooth', 0.12, 0);
        this.playTone(329.63, 329.63, 0.55, 'triangle', 0.16, 0.14);
        this.playTone(392.0, 523.25, 0.72, 'sine', 0.22, 0.28);
        break;
      case 'QUEST_ADVANCE':
        this.playTone(523.25, 659.25, 0.18, 'sine', 0.22, 0);
        this.playTone(783.99, 783.99, 0.28, 'sine', 0.22, 0.12);
        break;
      case 'THREAT_WARN':
        this.playTone(460, 210, 0.22, 'sawtooth', 0.2, 0);
        this.playTone(520, 240, 0.2, 'square', 0.12, 0.12);
        break;
      case 'SUBMIT':
        this.playTone(340, 220, 0.26, 'sine', 0.18);
        break;
      case 'FEED':
        this.playTone(620, 860, 0.1, 'triangle', 0.18, 0);
        this.playTone(740, 980, 0.12, 'sine', 0.15, 0.08);
        break;
      case 'FORGE':
        this.playTone(880, 440, 0.22, 'square', 0.16, 0);
        this.playTone(1320, 660, 0.28, 'triangle', 0.16, 0.1);
        break;
      case 'TRADE':
        this.playTone(523, 659, 0.14, 'sine', 0.2, 0);
        this.playTone(784, 1046, 0.22, 'triangle', 0.22, 0.1);
        break;
      case 'DESERTION':
        this.playTone(392, 261, 0.28, 'sawtooth', 0.16, 0);
        this.playTone(293, 196, 0.4, 'triangle', 0.18, 0.2);
        break;
      case 'VICTORY':
        this.playTone(392, 392, 0.24, 'triangle', 0.26, 0);
        this.playTone(493.88, 493.88, 0.24, 'triangle', 0.26, 0.18);
        this.playTone(587.33, 587.33, 0.28, 'triangle', 0.26, 0.36);
        this.playTone(783.99, 783.99, 0.65, 'sine', 0.28, 0.56);
        break;
      case 'FOOTSTEP':
        this.playTone(125, 78, 0.045, 'triangle', 0.055);
        break;
      default:
        break;
    }
  }
}
