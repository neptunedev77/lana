/**
 * Record nudge (spec §5.2): drag around the centre to rotate the record.
 * One full turn = ±0.6 st, clockwise is faster. 1:1 follow, no inertia, 18% dead zone.
 */
import type { Turntable } from '../render/turntable.ts';
import type { Speed } from './speed.ts';

const ST_PER_TURN = 0.6;
const DEAD_ZONE = 0.18;

export function bindSpin(canvas: HTMLCanvasElement, table: Turntable, speed: Speed) {
  let pointer: number | null = null;
  let last = 0;

  const angleAt = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const { cx, cy } = table.geo;
    return { a: Math.atan2(e.clientY - rect.top - cy, e.clientX - rect.left - cx), d: Math.hypot(e.clientX - rect.left - cx, e.clientY - rect.top - cy) };
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (!speed.enabled || pointer !== null) return;
    const { a, d } = angleAt(e);
    const r = table.geo.r;
    if (d < r * DEAD_ZONE || d > r * 1.08) return;
    pointer = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    last = a;
    table.holdSpin(true);
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return;
    const { a } = angleAt(e);
    let da = a - last;
    if (da > Math.PI) da -= Math.PI * 2;
    if (da < -Math.PI) da += Math.PI * 2;
    last = a;
    const before = speed.nudge;
    speed.setNudge(speed.nudge + (da / (Math.PI * 2)) * ST_PER_TURN);
    // Follow the finger 1:1, but stop at the clamp so the record never lies about the speed.
    const applied = ((speed.nudge - before) / ST_PER_TURN) * Math.PI * 2;
    table.angle += applied;
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    table.holdSpin(false);
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  return {
    cancel() {
      pointer = null;
      table.holdSpin(false);
    },
  };
}
