/** Desktop keys: ↑/↓ move the fader (hold Shift for fine moves), Enter locks in. */
import type { Speed } from './speed.ts';

/** One arrow key or one tap on a nudge button: a quarter semitone (about 1.5% speed). */
export const STEP = 0.25; // semitones
const FINE_STEP = 0.05;

export function bindKeyboard(speed: Speed, onLock: () => void) {
  window.addEventListener('keydown', (e) => {
    if (!speed.enabled) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const step = e.shiftKey ? FINE_STEP : STEP;
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        speed.nudge(1, step);
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        speed.nudge(-1, step);
        break;
      case 'Enter':
        if (t?.tagName === 'BUTTON' || t?.tagName === 'A') return; // let the focused control act
        onLock();
        break;
      default:
        return;
    }
    e.preventDefault();
  });
}
