import { describe, expect, it } from 'vitest';
import { FADER_RANGE_ST, generateRounds } from '../../shared/difficulty.ts';
import { mulberry32 } from '../../shared/rng.ts';
import { Speed } from '../../src/input/speed.ts';

describe('speed fader', () => {
  it('has the same range either way for every start offset', () => {
    for (const start of [-7, -4.2, 0, 3.3, 7]) {
      const s = new Speed();
      s.enabled = true;
      s.reset(start);
      s.setRelative(100);
      expect(s.relative).toBe(FADER_RANGE_ST);
      s.setRelative(-100);
      expect(s.relative).toBe(-FADER_RANGE_ST);
    }
  });

  it('can always reach the original speed', () => {
    for (let seed = 1; seed < 500; seed++) {
      for (const r of generateRounds(mulberry32(seed), ['a', 'b', 'c', 'd', 'e'])) {
        const s = new Speed();
        s.enabled = true;
        s.reset(r.startOffset);
        s.setRelative(-r.startOffset);
        expect(Math.abs(s.semitones)).toBeLessThan(1e-9);
      }
    }
  });

  it('ignores input while disabled', () => {
    const s = new Speed();
    s.reset(3);
    s.setRelative(-3);
    expect(s.relative).toBe(0);
  });
});
