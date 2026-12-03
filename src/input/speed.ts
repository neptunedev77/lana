/**
 * Speed model: everything lives in semitones of offset from the true speed.
 *   currentSemitones = startOffset + relative,  ratio = 2^(st/12)
 * One smooth fader moves `relative` continuously, with no steps to count:
 * finding the original speed is down to the ear alone.
 */
import { FADER_RANGE_ST } from '../../shared/difficulty.ts';
import { PERFECT_ST, semitonesToRatio } from '../../shared/scoring.ts';

/** How far the arrow grid may sit from the true speed: well inside the Perfect zone. */
export const GRID_JITTER_ST = PERFECT_ST * 0.7;

export class Speed {
  startOffset = 0;
  /** Fader position in semitones from the round's start, in [-FADER_RANGE_ST, FADER_RANGE_ST]. */
  relative = 0;
  enabled = false;
  /** Called after every change. */
  onChange: () => void = () => {};
  /**
   * Where the arrow steps' grid sits, in semitones from the true speed. A small random shift each round,
   * always inside the Perfect zone: the right tap still lands a Perfect, but a near miss isn't the same
   * round number every time (one step off would otherwise always read exactly 96.0%).
   */
  gridOffset = 0;

  reset(startOffset: number) {
    this.startOffset = startOffset;
    this.relative = 0;
    this.gridOffset = (Math.random() * 2 - 1) * GRID_JITTER_ST;
  }

  get semitones() {
    return this.startOffset + this.relative;
  }
  get ratio() {
    return semitonesToRatio(this.semitones);
  }

  setRelative(v: number) {
    if (!this.enabled) return;
    const n = Math.max(-FADER_RANGE_ST, Math.min(FADER_RANGE_ST, v));
    if (n === this.relative) return;
    this.relative = n;
    this.onChange();
  }

  /**
   * One step up or down, landing on a grid of `step`-sized marks that passes through the Perfect zone.
   * After a drag the first step may be shorter, but enough steps always reach a Perfect.
   */
  nudge(dir: 1 | -1, step: number) {
    const k = (this.semitones - this.gridOffset) / step;
    const next = dir > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - 1e-6) - 1;
    this.setRelative(this.gridOffset + next * step - this.startOffset);
  }
}
