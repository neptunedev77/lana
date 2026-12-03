import { describe, expect, it } from 'vitest';
import { FADER_RANGE_ST, generateRounds } from '../../shared/difficulty.ts';
import { mulberry32 } from '../../shared/rng.ts';
import { Speed } from '../../src/input/speed.ts';
import { points } from '../../shared/scoring.ts';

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

  it('reaches the true speed exactly with arrow steps, from any start and after any drag', () => {
    for (const start of [-7, -4.2, -0.3, 0.1, 3.3, 7]) {
      for (const drag of [0, 1.37, -2.91]) {
        for (const step of [0.25, 0.05]) {
          const s = new Speed();
          s.enabled = true;
          s.reset(start);
          s.setRelative(drag);
          const dir = s.semitones > 0 ? -1 : 1;
          for (let i = 0; i < 400 && Math.abs(s.semitones) > 1e-9 && Math.sign(s.semitones) !== dir; i++) s.nudge(dir, step);
          expect(Math.abs(s.semitones)).toBeLessThan(1e-9);
          expect(points(s.ratio)).toBe(1000);
        }
      }
    }
  });

  it('moves one whole step at a time once on the grid', () => {
    const s = new Speed();
    s.enabled = true;
    s.reset(2);
    s.nudge(-1, 0.25);
    s.nudge(-1, 0.25);
    expect(s.relative).toBeCloseTo(-0.5, 9);
    s.nudge(1, 0.25);
    expect(s.relative).toBeCloseTo(-0.25, 9);
  });
});
