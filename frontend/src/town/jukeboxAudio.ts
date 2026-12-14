// 街角点歌台纯 WebAudio 轻量合成器：零大音频文件，默认静音，切后台自动暂停

interface TrackPattern {
  bpm: number;
  wave: OscillatorType;
  bassWave: OscillatorType;
  melody: readonly (number | null)[];
  bass: readonly (number | null)[];
  filterHz: number;
}

/** 音符转频率（MIDI 编号） */
function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

const PATTERNS: Record<string, TrackPattern> = {
  'lofi-sunset': {
    bpm: 78,
    wave: 'triangle',
    bassWave: 'sine',
    melody: [64, null, 67, 71, 69, null, 67, 64, 62, null, 64, 67, 64, null, null, null],
    bass: [48, null, null, null, 45, null, null, null, 41, null, null, null, 43, null, null, null],
    filterHz: 1100,
  },
  'neon-rain': {
    bpm: 86,
    wave: 'sine',
    bassWave: 'triangle',
    melody: [69, 72, null, 76, 74, null, 72, 69, 67, null, 71, 74, 72, null, 69, null],
    bass: [45, null, 45, null, 41, null, 41, null, 43, null, 43, null, 40, null, 43, null],
    filterHz: 1400,
  },
  'pixel-breeze': {
    bpm: 108,
    wave: 'square',
    bassWave: 'triangle',
    melody: [72, 74, 76, null, 79, 76, 74, null, 72, 76, 79, 81, 79, null, 76, null],
    bass: [48, null, 55, null, 45, null, 52, null, 41, null, 48, null, 43, null, 50, null],
    filterHz: 1600,
  },
  'midnight-jazz': {
    bpm: 74,
    wave: 'triangle',
    bassWave: 'sine',
    melody: [65, null, 69, 72, 71, null, 67, null, 64, null, 67, 71, 69, null, 65, null],
    bass: [50, null, null, 50, 43, null, null, 43, 48, null, null, 48, 45, null, null, 45],
    filterHz: 950,
  },
  'arcade-pulse': {
    bpm: 122,
    wave: 'square',
    bassWave: 'sawtooth',
    melody: [76, null, 76, 79, 81, null, 79, 76, 74, null, 76, 79, 76, null, 72, null],
    bass: [48, 48, null, 48, 45, 45, null, 45, 41, 41, null, 41, 43, 43, 47, null],
    filterHz: 1850,
  },
  'morning-cafe': {
    bpm: 92,
    wave: 'triangle',
    bassWave: 'sine',
    melody: [67, 71, 74, null, 76, 74, 71, null, 69, 72, 76, null, 74, null, 71, null],
    bass: [43, null, 50, null, 48, null, 55, null, 45, null, 52, null, 50, null, 43, null],
    filterHz: 1250,
  },
};

export class TownJukeboxAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private timer: number | null = null;
  private step = 0;
  private enabled = false;
  private trackId = 'lofi-sunset';
  private pausedByVisibility = false;

  private readonly onVisibility = (): void => {
    if (!this.ctx) return;
    if (document.visibilityState === 'hidden') {
      if (this.enabled) {
        this.pausedByVisibility = true;
        void this.ctx.suspend();
      }
    } else if (this.pausedByVisibility && this.enabled) {
      this.pausedByVisibility = false;
      void this.ctx.resume();
    }
  };

  constructor() {
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getTrackId(): string {
    return this.trackId;
  }

  setTrack(trackId: string): void {
    const next = trackId in PATTERNS ? trackId : 'lofi-sunset';
    if (next === this.trackId) return;
    this.trackId = next;
    this.step = 0;
    if (this.filter && this.ctx) {
      this.filter.frequency.setTargetAtTime(PATTERNS[next].filterHz, this.ctx.currentTime, 0.15);
    }
    if (this.enabled) {
      this.restartLoop();
    }
  }

  async toggle(): Promise<boolean> {
    if (this.enabled) {
      this.mute();
      return false;
    }
    await this.unmute();
    return this.enabled;
  }

  async unmute(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = PATTERNS[this.trackId].filterHz;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.08;

      this.filter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.enabled = true;
    this.pausedByVisibility = false;
    this.restartLoop();
  }

  mute(): void {
    this.enabled = false;
    this.pausedByVisibility = false;
    this.stopLoop();
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend();
    }
  }

  dispose(): void {
    this.mute();
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.filter = null;
    }
  }

  private stopLoop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private restartLoop(): void {
    this.stopLoop();
    const pattern = PATTERNS[this.trackId] ?? PATTERNS['lofi-sunset'];
    const stepMs = Math.round((60 / pattern.bpm / 2) * 1000);
    this.playStep();
    this.timer = window.setInterval(() => this.playStep(), stepMs);
  }

  private playStep(): void {
    if (!this.enabled || !this.ctx || !this.filter || this.ctx.state !== 'running') return;
    const pattern = PATTERNS[this.trackId] ?? PATTERNS['lofi-sunset'];
    const idx = this.step % pattern.melody.length;
    this.step += 1;

    const now = this.ctx.currentTime;
    const dur = 60 / pattern.bpm / 2;

    const mel = pattern.melody[idx];
    if (mel !== null) {
      this.triggerNote(midiToHz(mel), pattern.wave, 0.35, now, dur * 0.9);
    }

    const bass = pattern.bass[idx];
    if (bass !== null) {
      this.triggerNote(midiToHz(bass), pattern.bassWave, 0.45, now, dur * 1.4);
    }
  }

  private triggerNote(
    freq: number,
    type: OscillatorType,
    volume: number,
    startTime: number,
    duration: number,
  ): void {
    if (!this.ctx || !this.filter) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.filter);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }
}
