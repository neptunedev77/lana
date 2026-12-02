/**
 * Audio engine (spec §7). One shared AudioContext.
 *
 *   AudioBufferSourceNode (playbackRate = ratio, loop)
 *     → PitchShifter worklet (pitch = 1/ratio in Tempo, 1 in Vinyl)
 *     → GainNode (fades) → destination
 */
import type { Mode } from '../../shared/types.ts';
import workletUrl from './pitch-worklet.ts?worker&url';

const SMOOTH = 0.03; // setTargetAtTime constant (spec §5.4)
const FADE_IN = 0.2;
const FADE_OUT = 0.25;

interface Voice {
  src: AudioBufferSourceNode;
  shifter: AudioWorkletNode | null;
  gain: GainNode;
  mode: Mode;
}

class AudioEngine {
  ctx: AudioContext | null = null;
  private workletReady: Promise<boolean> | null = null;
  private voice: Voice | null = null;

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
      this.loadWorklet();
    }
    if (this.ctx.state !== 'running') void this.ctx.resume();
    return this.ctx;
  }

  get running() {
    return this.ctx?.state === 'running';
  }

  loadWorklet(): Promise<boolean> {
    if (!this.ctx) return Promise.resolve(false);
    this.workletReady ??= this.ctx.audioWorklet
      .addModule(workletUrl)
      .then(() => true)
      .catch((e) => {
        console.error('Pitch worklet failed, Tempo mode will fall back to Vinyl', e);
        return false;
      });
    return this.workletReady;
  }

  /** Starts a looping voice at `ratio`, fading in. Any previous voice is faded out. */
  async start(buffer: AudioBuffer, mode: Mode, ratio: number) {
    const ctx = this.unlock();
    this.stop();
    const hasWorklet = await this.loadWorklet();
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = ratio;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE_IN);
    let shifter: AudioWorkletNode | null = null;
    if (hasWorklet) {
      shifter = new AudioWorkletNode(ctx, 'pitch-shifter', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [buffer.numberOfChannels],
      });
      shifter.parameters.get('pitch')!.value = mode === 'tempo' ? 1 / ratio : 1;
      src.connect(shifter).connect(gain);
    } else {
      src.connect(gain);
    }
    gain.connect(ctx.destination);
    // Start at a random point in the loop so rounds don't always open on the same bar.
    src.start(now, Math.random() * buffer.duration * 0.6);
    this.voice = { src, shifter, gain, mode };
  }

  /** Called on every pointer move. Never touches `.value` while playing. */
  setRatio(ratio: number) {
    const v = this.voice;
    if (!v || !this.ctx) return;
    const now = this.ctx.currentTime;
    v.src.playbackRate.cancelScheduledValues(now);
    v.src.playbackRate.setTargetAtTime(ratio, now, SMOOTH);
    if (v.shifter && v.mode === 'tempo') {
      const p = v.shifter.parameters.get('pitch')!;
      p.cancelScheduledValues(now);
      p.setTargetAtTime(1 / ratio, now, SMOOTH);
    }
  }

  /** Reveal glide (spec §4.4 / §7.5): exponential ramp to 1× (log-linear in speed). */
  glideToTrue(from: number, seconds: number) {
    const v = this.voice;
    if (!v || !this.ctx) return;
    const now = this.ctx.currentTime;
    const rate = v.src.playbackRate;
    rate.cancelScheduledValues(now);
    rate.setValueAtTime(from, now);
    rate.exponentialRampToValueAtTime(1, now + seconds);
    if (v.shifter && v.mode === 'tempo') {
      const p = v.shifter.parameters.get('pitch')!;
      p.cancelScheduledValues(now);
      p.setValueAtTime(1 / from, now);
      p.exponentialRampToValueAtTime(1, now + seconds);
    }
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
      v.shifter?.disconnect();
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
