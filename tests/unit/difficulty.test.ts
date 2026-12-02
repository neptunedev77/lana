import { describe, expect, it } from 'vitest';
import { DIFFICULTY, generateRounds, pickDirections, pickSongs } from '../../shared/difficulty.ts';
import { mulberry32 } from '../../shared/rng.ts';

const ids = ['a', 'b', 'c', 'd', 'e'];

describe('difficulty generator (spec §6.2)', () => {
  it('offsets stay in their round range', () => {
    for (let seed = 1; seed < 2000; seed++) {
      const rounds = generateRounds(mulberry32(seed), ids);
      rounds.forEach((r, i) => {
        const d = DIFFICULTY[i];
        const mag = Math.abs(r.startOffset);
        expect(mag).toBeLessThanOrEqual(d.maxOffset + 1e-9);
        expect(mag).toBeGreaterThanOrEqual(d.minOffset - 1e-9);
        expect(r.hiddenFactor).toBeGreaterThanOrEqual(0.85);
        expect(r.hiddenFactor).toBeLessThanOrEqual(1.15);
      });
    }
  });
  it('never the same direction three rounds in a row', () => {
    for (let seed = 1; seed < 2000; seed++) {
      const d = pickDirections(mulberry32(seed), 5);
      for (let i = 2; i < d.length; i++) expect(d[i] === d[i - 1] && d[i] === d[i - 2]).toBe(false);
    }
  });
  it('picks unique songs and avoids recent ones when the pool allows', () => {
    const pool = Array.from({ length: 50 }, (_, i) => `s${i}`);
    const recent = pool.slice(0, 10);
    const { songs, spares } = pickSongs(mulberry32(3), pool, recent, 5, 3);
    expect(new Set([...songs, ...spares]).size).toBe(8);
    for (const s of songs) expect(recent).not.toContain(s);
  });
});
