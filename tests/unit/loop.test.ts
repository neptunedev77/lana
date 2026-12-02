import { describe, expect, it } from 'vitest';
import { bakeLoop } from '../../src/audio/loop.ts';

describe('loop baking (spec §7.3)', () => {
  it('has no discontinuity at the loop point or the crossfade edges', () => {
    const sr = 8000;
    const n = sr * 10;
    const ch = new Float32Array(n);
    // A sine whose phase is unrelated to the length → a naive loop would click.
    for (let i = 0; i < n; i++) ch[i] = 0.5 * Math.sin((2 * Math.PI * 220.7 * i) / sr);
    const [out] = bakeLoop([ch], sr);
    const maxStep = (2 * Math.PI * 220.7 * 0.5) / sr; // largest natural sample-to-sample step
    let worst = 0;
    for (let i = 1; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] - out[i - 1]));
    const wrap = Math.abs(out[0] - out[out.length - 1]);
    expect(wrap).toBeLessThan(maxStep * 1.6);
    expect(worst).toBeLessThan(maxStep * 1.6);
  });
});
