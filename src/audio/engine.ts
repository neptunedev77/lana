/**
 * Audio engine. One shared AudioContext. Vinyl only: playbackRate moves speed and pitch together.
 *
 *   AudioBufferSourceNode (playbackRate = ratio, loop) → GainNode (fades) → destination
 *                                                                        ↘ AnalyserNode (level bars)
 */

const SMOOTH = 0.03; // setTargetAtTime constant: smooth, no zipper noise
const FADE_IN = 0.2;
const FADE_OUT = 0.25;

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

class AudioEngine {
  ctx: AudioContext | null = null;
  private voice: Voice | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuf: Float32Array<ArrayBuffer> | null = null;

  /** Must be called inside a user gesture (Play tap). */
  unlock(): AudioContext {
    if (!this.ctx) {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) {
        try {
          nav.audioSession.type = 'playback'; // iOS: play even with the silent switch on
        } catch {
          /* ignore */
        }
      }
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    if (this.ctx.state !== 'running') void this.ctx.resume();
    return this.ctx;
  }

  get running() {
    return this.ctx?.state === 'running';
  }

  /**
   * Starts a looping voice at `ratio`, fading in. Any previous voice is faded out.
   * Returns the buffer offset (seconds) it started from.
   */
  start(buffer: AudioBuffer, ratio: number, offset = Math.random() * buffer.duration * 0.6, fadeIn = FADE_IN): number {
    const ctx = this.unlock();
    this.stop();
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = ratio;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + fadeIn);
    src.connect(gain);
    gain.connect(ctx.destination);
    gain.connect(this.getAnalyser(ctx));
    src.start(now, offset);
    this.voice = { src, gain };
    return offset;
  }

  private getAnalyser(ctx: AudioContext): AnalyserNode {
    if (!this.analyser) {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.levelBuf = new Float32Array(this.analyser.fftSize);
    }
    return this.analyser;
  }

  /**
   * Output loudness (RMS, ~0..1). Drives the "now playing" bars. Loudness doesn't change
   * with playback speed, so the bars give no hint about the answer.
   */
  level(): number {
    if (!this.analyser || !this.levelBuf || !this.voice) return 0;
    this.analyser.getFloatTimeDomainData(this.levelBuf);
    let s = 0;
    for (let i = 0; i < this.levelBuf.length; i++) s += this.levelBuf[i] * this.levelBuf[i];
    return Math.min(1, Math.sqrt(s / this.levelBuf.length) * 3.2);
  }

  /** Called on every pointer move. Never touches `.value` while playing. */
  setRatio(ratio: number) {
    const v = this.voice;
    if (!v || !this.ctx) return;
    const now = this.ctx.currentTime;
    v.src.playbackRate.cancelScheduledValues(now);
    v.src.playbackRate.setTargetAtTime(ratio, now, SMOOTH);
  }

  /**
   * Vinyl brake: the record slows down and fades out, like lifting a finger onto the platter.
   * `from` is the current ratio.
   */
  brake(from: number, seconds: number) {
    const v = this.voice;
    if (!v || !this.ctx) return;
    this.voice = null;
    const now = this.ctx.currentTime;
    const rate = v.src.playbackRate;
    rate.cancelScheduledValues(now);
    rate.setValueAtTime(from, now);
    rate.exponentialRampToValueAtTime(Math.max(0.05, from * 0.18), now + seconds);
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(v.gain.gain.value, now);
    v.gain.gain.setTargetAtTime(0, now + seconds * 0.35, seconds * 0.22);
    v.src.stop(now + seconds + 0.1);
    v.src.onended = () => {
      v.src.disconnect();
      v.gain.disconnect();
    };
  }

  stop(fade = FADE_OUT) {
    const v = this.voice;
    if (!v || !this.ctx) return;
    this.voice = null;
    const now = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(v.gain.gain.value, now);
    v.gain.gain.linearRampToValueAtTime(0, now + fade);
    v.src.stop(now + fade + 0.05);
    v.src.onended = () => {
      v.src.disconnect();
      v.gain.disconnect();
    };
  }

  async suspend() {
    if (this.ctx?.state === 'running') await this.ctx.suspend();
  }

  async resume() {
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
  }

  /** Fades the current voice down (visibility hidden) without discarding it. */
  duck(on: boolean) {
    const v = this.voice;
    if (!v || !this.ctx) return;
    const now = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(v.gain.gain.value, now);
    v.gain.gain.linearRampToValueAtTime(on ? 0 : 1, now + (on ? 0.15 : FADE_IN));
  }
}

export const engine = new AudioEngine();
