import { describe, expect, it } from 'vitest';
import { accuracy, eraPosition, isPerfect, nextRank, points, rankTitle, speedDetail } from '../../shared/scoring.ts';

describe('accuracy curve (spec §6.3)', () => {
  const table: [number, number][] = [
    [1.005, 100], // inside the Perfect zone
    [1.01, 97.5],
    [1.02, 93.9],
    [1.03, 90.0],
    [1.05, 82.1],
    [1.1, 65.0],
    [0.9, 61.9],
    [1.2, 43.6],
  ];
  it.each(table)('%s× → %s%%', (ratio, pct) => {
    expect(Math.abs(accuracy(ratio) - pct)).toBeLessThanOrEqual(0.1);
  });
  it('is 100 at 1× and symmetric in semitones', () => {
    expect(accuracy(1)).toBe(100);
    expect(accuracy(2 ** (1 / 12))).toBeCloseTo(accuracy(2 ** (-1 / 12)), 10);
  });
  it('points are pct × 10, max 1000', () => {
    expect(points(1)).toBe(1000);
    // Inside the Perfect zone is a full score, from either side; just outside it is not.
    expect(points(2 ** (0.09 / 12))).toBe(1000);
    expect(points(2 ** (-0.09 / 12))).toBe(1000);
    expect(points(2 ** (0.11 / 12))).toBeLessThan(1000);
    expect(points(1.03)).toBe(900);
  });
  it('perfect under 0.1 st', () => {
    expect(isPerfect(1.005)).toBe(true);
    expect(isPerfect(1.01)).toBe(false);
    expect(speedDetail(1.032)).toBe('3.2% fast');
    expect(speedDetail(0.96)).toBe('4.0% slow');
  });
  it('rank titles', () => {
    expect(rankTitle(0)).toBe('Sad Girl');
    expect(rankTitle(1999)).toBe('Sad Girl');
    expect(rankTitle(2000)).toBe('Pretty When You Cry');
    expect(rankTitle(3600)).toBe('Brooklyn Baby');
    expect(rankTitle(4799)).toBe('Young and Beautiful');
    expect(rankTitle(5000)).toBe('Born to Die');
  });
  it('next era', () => {
    expect(nextRank(4698)).toEqual({ title: 'Born to Die', points: 102 });
    expect(nextRank(0)).toEqual({ title: 'Pretty When You Cry', points: 2000 });
    expect(nextRank(4800)).toBeNull();
  });
  it('era position', () => {
    expect(eraPosition(0)).toEqual({ index: 0, at: 0 });
    expect(eraPosition(1000)).toEqual({ index: 0, at: 0.5 / 6 });
    expect(eraPosition(4650)).toEqual({ index: 5, at: 5.5 / 6 });
    expect(eraPosition(5000)).toEqual({ index: 6, at: 1 });
  });
});

describe('round grade and verdict', () => {
  it('grades by accuracy', async () => {
    const { roundGrade } = await import('../../shared/scoring.ts');
    expect(roundGrade(1)).toBe('S');
    expect(roundGrade(1.01)).toBe('A+');
    expect(roundGrade(1.03)).toBe('A');
    expect(roundGrade(1.05)).toBe('B');
    expect(roundGrade(1.1)).toBe('C');
    expect(roundGrade(1.2)).toBe('F');
  });
  it('names the direction', async () => {
    const { roundVerdict } = await import('../../shared/scoring.ts');
    expect(roundVerdict(1)).toBe('Right on the groove');
    expect(roundVerdict(0.975)).toBe('So close, a touch slow');
    expect(roundVerdict(1.06)).toBe('A little too fast');
    expect(roundVerdict(0.85)).toBe('Way too slow');
  });
});

describe('game grade', () => {
  it('follows average accuracy', async () => {
    const { gameGrade } = await import('../../shared/scoring.ts');
    expect(gameGrade(5000)).toBe('S');
    expect(gameGrade(4800)).toBe('A+');
    expect(gameGrade(4100)).toBe('B');
    expect(gameGrade(3300)).toBe('C');
    expect(gameGrade(1000)).toBe('F');
  });
});
