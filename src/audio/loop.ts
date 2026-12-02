/**
 * Pre-baked seamless loop (spec §7.3).
 * Trims preview fades, then crossfades the tail into the head with an equal-power curve,
 * so `loop = true` playback has no runtime splice and no click.
 */

export const FIXED_TRIM_S = 0.3;
export const XFADE_S = 0.4;
const RMS_WIN_S = 0.05;
const MAX_FADE_TRIM_S = 3;

/** Detect where the level comes within 6 dB of the median (fade-in/fade-out trimming). */
export function detectBounds(ch: Float32Array, sampleRate: number): [number, number] {
  const win = Math.max(1, Math.round(RMS_WIN_S * sampleRate));
  const n = Math.floor(ch.length / win);
  if (n < 8) return [0, ch.length];
  const rms = new Float32Array(n);
  for (let w = 0; w < n; w++) {
    let s = 0;
    for (let i = w * win, end = i + win; i < end; i++) s += ch[i] * ch[i];
    rms[w] = Math.sqrt(s / win);
  }
  const median = Float32Array.from(rms).sort()[n >> 1];
  const threshold = median / 2; // −6 dB
  const maxW = Math.round(MAX_FADE_TRIM_S / RMS_WIN_S);
  let a = 0;
  while (a < Math.min(maxW, n - 1) && rms[a] < threshold) a++;
  let b = n - 1;
  while (b > Math.max(n - 1 - maxW, a) && rms[b] < threshold) b--;
  return [a * win, (b + 1) * win];
}

/**
 * Builds the loop from per-channel data. Pure function so it can be unit-tested.
 * Output length = (end - start) - xfade. The first `xfade` samples blend the head
 * (fading in) with the tail (fading out), so out[last] → out[0] is continuous.
 */
export function bakeLoop(channels: Float32Array[], sampleRate: number): Float32Array[] {
  const fixed = Math.round(FIXED_TRIM_S * sampleRate);
  const len = channels[0].length;
  // Use a mono mixdown to find the fades so all channels trim identically.
  const mono = new Float32Array(len);
  for (const ch of channels) for (let i = 0; i < len; i++) mono[i] += ch[i] / channels.length;
  let [start, end] = detectBounds(mono.subarray(fixed, len - fixed), sampleRate);
  start += fixed;
  end += fixed;
  const body = end - start;
  const x = Math.min(Math.round(XFADE_S * sampleRate), Math.floor(body / 4));
  const outLen = body - x;
  return channels.map((ch) => {
    const src = ch.subarray(start, end);
    const out = new Float32Array(outLen);
    out.set(src.subarray(0, outLen));
    for (let i = 0; i < x; i++) {
      const t = (i + 0.5) / x;
      const fadeIn = Math.sin((t * Math.PI) / 2);
      const fadeOut = Math.cos((t * Math.PI) / 2);
      out[i] = src[i] * fadeIn + src[outLen + i] * fadeOut;
    }
    return out;
  });
}

export function buildLoopBuffer(ctx: BaseAudioContext, buf: AudioBuffer): AudioBuffer {
  const chans: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
  const baked = bakeLoop(chans, buf.sampleRate);
  const out = ctx.createBuffer(baked.length, baked[0].length, buf.sampleRate);
  baked.forEach((d, c) => out.copyToChannel(d as Float32Array<ArrayBuffer>, c));
  return out;
}
