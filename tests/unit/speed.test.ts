import { describe, expect, it } from 'vitest';
import { FADER_RANGE_ST, generateRounds } from '../../shared/difficulty.ts';
import { mulberry32 } from '../../shared/rng.ts';
import { GRID_JITTER_ST, Speed } from '../../src/input/speed.ts';
import { isPerfect } from '../../shared/scoring.ts';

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

  it('reaches a Perfect with arrow steps, from any start, grid shift and drag', () => {
    for (const start of [-7, -4.2, -0.3, 0.1, 3.3, 7]) {
      for (const shift of [-GRID_JITTER_ST, -0.02, 0, 0.05, GRID_JITTER_ST]) {
        for (const drag of [0, 1.37, -2.91]) {
          for (const step of [0.25, 0.05]) {
            const s = new Speed();
            s.enabled = true;
            s.reset(start);
            s.gridOffset = shift;
            s.setRelative(drag);
            const gap = () => s.semitones - shift;
            const dir = gap() > 0 ? -1 : 1;
            for (let i = 0; i < 400 && Math.abs(gap()) > 1e-9 && Math.sign(gap()) !== dir; i++) s.nudge(dir, step);
            expect(Math.abs(gap())).toBeLessThan(1e-9);
            expect(isPerfect(s.ratio)).toBe(true);
          }
        }
      }
    }
  });

  it('shifts the grid each round, always inside the Perfect zone', () => {
    const s = new Speed();
    const seen = new Set<number>();
    for (let i = 0; i < 50; i++) {
      s.reset(2);
      expect(Math.abs(s.gridOffset)).toBeLessThanOrEqual(GRID_JITTER_ST);
      seen.add(s.gridOffset);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('moves one whole step at a time once on the grid', () => {
    const s = new Speed();
    s.enabled = true;
    s.reset(2);
    s.gridOffset = 0;
    s.nudge(-1, 0.25);
    s.nudge(-1, 0.25);
    expect(s.relative).toBeCloseTo(-0.5, 9);
    s.nudge(1, 0.25);
    expect(s.relative).toBeCloseTo(-0.25, 9);
  });
});
