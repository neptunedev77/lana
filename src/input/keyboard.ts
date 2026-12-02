/** Desktop keys (spec §5): ↑/↓ ±0.25 st (Shift ±1), ←/→ ±0.05 st nudge, Enter locks in. */
import type { Speed } from './speed.ts';

export function bindKeyboard(speed: Speed, onLock: () => void) {
  window.addEventListener('keydown', (e) => {
    if (!speed.enabled) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    switch (e.key) {
      case 'ArrowUp':
        speed.setFader(speed.fader + (e.shiftKey ? 1 : 0.25));
        break;
      case 'ArrowDown':
        speed.setFader(speed.fader - (e.shiftKey ? 1 : 0.25));
        break;
      case 'ArrowRight':
        speed.setNudge(speed.nudge + 0.05);
        break;
      case 'ArrowLeft':
        speed.setNudge(speed.nudge - 0.05);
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
