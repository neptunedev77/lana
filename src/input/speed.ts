/**
 * Speed model (spec §5): everything lives in semitones of offset from the true speed.
 *   currentSemitones = startOffset + fader + nudge,  ratio = 2^(st/12)
 */
import { FADER_RANGE_ST, TEMPO_MAX_RATIO, TEMPO_MIN_RATIO } from '../../shared/difficulty.ts';
import { ratioToSemitones, semitonesToRatio } from '../../shared/scoring.ts';
import type { Mode } from '../../shared/types.ts';

export class Speed {
  startOffset = 0;
  mode: Mode = 'vinyl';
  fader = 0;
  nudge = 0;
  enabled = false;
  /** Called after every change (audio params update on every pointer move). */
  onChange: () => void = () => {};

  reset(startOffset: number, mode: Mode) {
    this.startOffset = startOffset;
    this.mode = mode;
    this.fader = 0;
    this.nudge = 0;
  }

  /** Allowed range for fader + nudge, relative to the start. */
  private bounds(): [number, number] {
    let lo = -FADER_RANGE_ST;
    let hi = FADER_RANGE_ST;
    if (this.mode === 'tempo') {
      lo = Math.max(lo, ratioToSemitones(TEMPO_MIN_RATIO) - this.startOffset);
      hi = Math.min(hi, ratioToSemitones(TEMPO_MAX_RATIO) - this.startOffset);
    }
    return [lo, hi];
  }

  get relative() {
    return this.fader + this.nudge;
  }
  get semitones() {
    return this.startOffset + this.relative;
  }
  get ratio() {
    return semitonesToRatio(this.semitones);
  }

  setFader(v: number) {
    if (!this.enabled) return;
    const [lo, hi] = this.bounds();
    this.fader = Math.min(Math.max(v, Math.max(-FADER_RANGE_ST, lo - this.nudge)), Math.min(FADER_RANGE_ST, hi - this.nudge));
    this.onChange();
  }

  setNudge(v: number) {
    if (!this.enabled) return;
    const [lo, hi] = this.bounds();
    this.nudge = Math.min(Math.max(v, lo - this.fader), hi - this.fader);
    this.onChange();
  }
}
