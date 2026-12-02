/**
 * Pitch shifter AudioWorklet (spec §7.2, Tempo mode).
 * Two Hann-windowed read taps on a delay line, half a window apart, whose read speed
 * equals `pitch`. Accepts a smoothly varying a-rate `pitch` parameter with no clicks.
 * At pitch ≈ 1 the phase settles where one tap has full weight, so the output is a
 * clean delayed copy (no comb filtering) — Vinyl mode passes through untouched.
 */

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const SIZE = 1 << 14;
const MASK = SIZE - 1;

class PitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'pitch', defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: 'a-rate' }];
  }

  private buf: Float32Array[] = [];
  private w = 0;
  private phase = 0; // tap B at full weight, 2-sample delay: Vinyl mode adds no latency
  private win = Math.round(0.07 * sampleRate);

  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>) {
    const input = inputs[0];
    const output = outputs[0];
    const nCh = output.length;
    while (this.buf.length < nCh) this.buf.push(new Float32Array(SIZE));
    const pitchArr = params.pitch;
    const W = this.win;
    const frames = output[0].length;
    for (let i = 0; i < frames; i++) {
      const p = pitchArr.length > 1 ? pitchArr[i] : pitchArr[0];
      for (let c = 0; c < nCh; c++) {
        const inp = input[c] ?? input[0];
        this.buf[c][this.w] = inp ? inp[i] : 0;
      }
      // Phase drives the delay of the taps: delay = frac * W. Read speed = pitch.
      let dp = (1 - p) / W;
      if (Math.abs(1 - p) < 0.002) {
        // Settle where one tap has weight 1 (phase 0 or 0.5) at an inaudible rate.
        const target = Math.round(this.phase * 2) / 2;
        const diff = target - this.phase;
        dp = Math.abs(diff) < 1e-6 ? 0 : Math.sign(diff) * Math.min(Math.abs(diff), 0.002 / W);
      }
      this.phase += dp;
      this.phase -= Math.floor(this.phase);
      const fa = this.phase;
      const fb = fa + 0.5 - (fa >= 0.5 ? 1 : 0);
      const wa = Math.sin(Math.PI * fa) ** 2;
      const wb = 1 - wa;
      const da = 2 + fa * W;
      const db = 2 + fb * W;
      for (let c = 0; c < nCh; c++) {
        const b = this.buf[c];
        output[c][i] = read(b, this.w - da) * wa + read(b, this.w - db) * wb;
      }
      this.w = (this.w + 1) & MASK;
    }
    return true;
  }
}

function read(b: Float32Array, pos: number): number {
  const i = Math.floor(pos);
  const f = pos - i;
  const a = b[i & MASK];
  return a + (b[(i + 1) & MASK] - a) * f;
}

registerProcessor('pitch-shifter', PitchShifter);
