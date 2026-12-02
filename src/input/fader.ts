/**
 * The speed fader: one smooth vertical slider, no notches, no clicks.
 * Relative drag that tracks the pointer 1:1: the handle never jumps to the touch point,
 * and then moves exactly as far as the finger or mouse does.
 */

export interface FaderOptions {
  /** Half range, in value units (the centre is 0). */
  range: number;
  get: () => number;
  set: (v: number) => void;
  enabled: () => boolean;
}

/** The cap's centre rides the rail (.fader-track), clear of the labels at the ends. */
function railOf(el: HTMLElement) {
  return (el.querySelector('.fader-track') as HTMLElement | null) ?? el;
}
function travelOf(el: HTMLElement) {
  return railOf(el).offsetHeight;
}

export function bindFader(el: HTMLElement, o: FaderOptions) {
  let pointer: number | null = null;
  let startY = 0;
  let startValue = 0;

  el.addEventListener('pointerdown', (e) => {
    if (!o.enabled() || pointer !== null) return;
    pointer = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events */
    }
    startY = e.clientY;
    startValue = o.get();
    el.classList.add('dragging');
    el.focus({ preventScroll: true });
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return;
    const travel = Math.max(1, travelOf(el));
    o.set(startValue + ((startY - e.clientY) / travel) * o.range * 2); // up = faster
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
      if (!o.enabled()) return;
      e.preventDefault();
      const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? -e.deltaY : e.deltaX;
      o.set(o.get() + Math.max(-1, Math.min(1, d / 100)) * o.range * 0.006);
    },
    { passive: false },
  );
}

/** Position the handle from state. Called from the rAF loop (transform only). */
export function renderFader(el: HTMLElement, handle: HTMLElement, value: number, range: number) {
  const t = (value + range) / (range * 2); // 0 … 1
  const rail = railOf(el);
  const y = rail.offsetTop - handle.offsetHeight / 2 + (1 - t) * rail.offsetHeight;
  handle.style.transform = `translate3d(0, ${y}px, 0)`;
}
