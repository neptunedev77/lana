/**
 * Vertical pitch fader (spec §5.1): relative drag (the handle never jumps to the touch point),
 * linear in semitones, ±10 st around the round's start. No ticks, no numbers.
 */
import { FADER_RANGE_ST } from '../../shared/difficulty.ts';
import type { Speed } from './speed.ts';

export function bindFader(el: HTMLElement, handle: HTMLElement, speed: Speed) {
  let pointer: number | null = null;
  let startY = 0;
  let startValue = 0;

  el.addEventListener('pointerdown', (e) => {
    if (!speed.enabled || pointer !== null) return;
    pointer = e.pointerId;
    el.setPointerCapture(e.pointerId);
    startY = e.clientY;
    startValue = speed.fader;
    el.classList.add('dragging');
    el.focus({ preventScroll: true });
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return;
    const travel = el.clientHeight - handle.offsetHeight;
    const dSt = (-(e.clientY - startY) / Math.max(1, travel)) * FADER_RANGE_ST * 2;
    speed.setFader(startValue + dSt);
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    el.classList.remove('dragging');
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener(
    'wheel',
    (e) => {
      if (!speed.enabled) return;
      e.preventDefault();
      speed.setFader(speed.fader + (e.deltaY < 0 ? 0.1 : -0.1));
    },
    { passive: false },
  );
}

/** Position the handle from state. Called from the rAF loop (transform only). */
export function renderFader(el: HTMLElement, handle: HTMLElement, speed: Speed) {
  const travel = el.clientHeight - handle.offsetHeight;
  const t = (speed.fader + FADER_RANGE_ST) / (FADER_RANGE_ST * 2); // 0 bottom … 1 top
  handle.style.transform = `translate3d(0, ${(1 - t) * travel}px, 0)`;
}
