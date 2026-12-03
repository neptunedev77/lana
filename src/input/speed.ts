/**
 * Speed model: everything lives in semitones of offset from the true speed.
 *   currentSemitones = startOffset + relative,  ratio = 2^(st/12)
 * One smooth fader moves `relative` continuously, with no steps to count:
 * finding the original speed is down to the ear alone.
 */
import { FADER_RANGE_ST } from '../../shared/difficulty.ts';
import { semitonesToRatio } from '../../shared/scoring.ts';

export class Speed {
  startOffset = 0;
  /** Fader position in semitones from the round's start, in [-FADER_RANGE_ST, FADER_RANGE_ST]. */
  relative = 0;
  enabled = false;
  /** Called after every change. */
  onChange: () => void = () => {};

  reset(startOffset: number) {
    this.startOffset = startOffset;
    this.relative = 0;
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
   * One step up or down, landing on a grid of `step`-sized marks counted from the true speed.
   * After a drag the first step may be shorter, but enough steps always reach the right speed exactly.
   */
  nudge(dir: 1 | -1, step: number) {
    const k = this.semitones / step;
    const next = dir > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - 1e-6) - 1;
    this.setRelative(next * step - this.startOffset);
  }
}
