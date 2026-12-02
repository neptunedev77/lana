/**
 * Turntable canvas (spec §9.4): walnut plinth, record with grooves + label, warm sheen,
 * brass tonearm, and the cat in the bottom-left corner.
 * Static layers are pre-rendered offscreen; per frame only the rotated record, sheen,
 * tonearm and cat are drawn. Backing size changes only inside the rAF callback (spec §8.5).
 */
import { Cat } from './cat.ts';
import type { CoverImage } from './covers.ts';

const DPR_MAX = 2;
const RPM = 100 / 3;

export interface Geometry {
  w: number;
  h: number;
  /** Plinth rectangle (kept close to square, centred vertically). */
  px: number;
  py: number;
  pw: number;
  ph: number;
  cx: number;
  cy: number;
  r: number;
}

export class Turntable {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  readonly cat = new Cat();
  geo: Geometry = { w: 0, h: 0, px: 0, py: 0, pw: 0, ph: 0, cx: 0, cy: 0, r: 0 };
  private dpr = 1;
  private pendingSize: { w: number; h: number } | null = null;
  private plinth: HTMLCanvasElement | null = null;
  private record: HTMLCanvasElement | null = null;
  private sheen: HTMLCanvasElement | null = null;
  private label: CoverImage | null = null;

  /** Record angle in radians. */
  angle = 0;
  /** Visual playback ratio × hidden factor (set by the round). */
  visualRatio = 1;
  /** 0 = stopped, 1 = full speed. Eased on drag release. */
  spin = 1;
  private spinTarget = 1;
  /** Tonearm wobble amount (0..1), symmetric: from change since round start, never from 1×. */
  wobble = 0;
  /** Show a subtle loading shimmer over the label. */
  loading = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d', { alpha: true })!;
    new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      this.pendingSize = { w: r.width, h: r.height };
    }).observe(canvas);
  }

  /** Prepare the label before the round becomes visible (spec §8.5). */
  setLabel(img: CoverImage | null) {
    this.label = img;
    this.record = null; // re-rendered lazily, synchronously, in the next frame or now:
    if (this.geo.r > 0) this.renderRecord();
  }

  holdSpin(hold: boolean) {
    this.spinTarget = hold ? 0 : 1;
    if (hold) this.spin = 0;
  }

  private applySize() {
    const s = this.pendingSize;
    if (!s) return;
    this.pendingSize = null;
    this.dpr = Math.min(DPR_MAX, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(s.w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(s.h * this.dpr));
    const pw = s.w * 0.94;
    const ph = Math.min(s.h * 0.9, pw * 1.12);
    const px = s.w * 0.03;
    const py = (s.h - ph) / 2;
    const r = Math.min(pw * 0.4, ph * 0.4);
    this.geo = { w: s.w, h: s.h, px, py, pw, ph, cx: px + pw * 0.46, cy: py + ph * 0.47, r };
    this.renderPlinth();
    this.renderRecord();
    this.renderSheen();
  }

  private offscreen(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * this.dpr));
    c.height = Math.max(1, Math.round(h * this.dpr));
    const g = c.getContext('2d')!;
    g.scale(this.dpr, this.dpr);
    return [c, g];
  }

  private renderPlinth() {
    const { w, h, cx, cy, r, px: x0, py: y0, pw, ph } = this.geo;
    const [c, g] = this.offscreen(w, h);
    // Soft warm shadow under the plinth.
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.55)';
    g.shadowBlur = 24;
    g.shadowOffsetY = 10;
    g.fillStyle = '#3A2418';
    g.fillRect(x0, y0, pw, ph);
    g.restore();
    // Walnut base + grain.
    const wood = g.createLinearGradient(x0, y0, x0 + pw, y0 + ph);
    wood.addColorStop(0, '#4A2E1F');
    wood.addColorStop(0.5, '#3B2418');
    wood.addColorStop(1, '#2C1A12');
    g.fillStyle = wood;
    g.fillRect(x0, y0, pw, ph);
    g.save();
    g.beginPath();
    g.rect(x0, y0, pw, ph);
    g.clip();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 70; i++) {
      const y = y0 + rnd() * ph;
      g.strokeStyle = `rgba(${rnd() < 0.5 ? '20,10,6' : '110,70,45'},${0.05 + rnd() * 0.08})`;
      g.lineWidth = 0.5 + rnd() * 1.5;
      g.beginPath();
      g.moveTo(x0, y);
      const amp = 2 + rnd() * 6;
      for (let x = x0; x <= x0 + pw; x += 12) g.lineTo(x, y + Math.sin(x * 0.02 + i) * amp * 0.3 + Math.sin(x * 0.004 + i * 3) * amp);
      g.stroke();
    }
    g.restore();
    // Inner bevel + brass hairline.
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.lineWidth = 2;
    g.strokeRect(x0 + 1, y0 + 1, pw - 2, ph - 2);
    g.strokeStyle = 'rgba(184,146,90,0.35)';
    g.lineWidth = 1;
    g.strokeRect(x0 + 6, y0 + 6, pw - 12, ph - 12);
    // Candle glow pooled on the plinth (upper right).
    const glow = g.createRadialGradient(x0 + pw * 0.85, y0 + ph * 0.1, 0, x0 + pw * 0.85, y0 + ph * 0.1, pw * 0.75);
    glow.addColorStop(0, 'rgba(232,176,98,0.22)');
    glow.addColorStop(1, 'rgba(232,176,98,0)');
    g.fillStyle = glow;
    g.fillRect(x0, y0, pw, ph);
    // Platter.
    g.beginPath();
    g.arc(cx, cy, r * 1.05, 0, Math.PI * 2);
    g.fillStyle = '#1A1214';
    g.fill();
    g.strokeStyle = 'rgba(184,146,90,0.55)';
    g.lineWidth = 1.2;
    g.stroke();
    // Tonearm base + rest.
    const [ax, ay] = this.pivot();
    g.beginPath();
    g.arc(ax, ay, r * 0.15, 0, Math.PI * 2);
    g.fillStyle = '#2A1C16';
    g.fill();
    g.strokeStyle = 'rgba(184,146,90,0.6)';
    g.stroke();
    g.fillStyle = '#6B5235';
    g.fillRect(ax + r * 0.02, ay + r * 0.95, r * 0.08, r * 0.14);
    // Two little brass knobs (bottom-right).
    for (const k of [0, 1]) {
      const kx = x0 + pw - r * 0.18 - k * r * 0.26;
      const ky = y0 + ph - r * 0.16;
      g.beginPath();
      g.arc(kx, ky, r * 0.07, 0, Math.PI * 2);
      const kg = g.createRadialGradient(kx - 2, ky - 2, 1, kx, ky, r * 0.07);
      kg.addColorStop(0, '#E2C08A');
      kg.addColorStop(1, '#7A5C34');
      g.fillStyle = kg;
      g.fill();
    }
    this.plinth = c;
  }

  private pivot(): [number, number] {
    const { px, py, pw, ph } = this.geo;
    return [px + pw * 0.88, py + Math.min(ph * 0.12, pw * 0.13)];
  }

  private renderRecord() {
    const { r } = this.geo;
    if (r <= 0) return;
    const size = r * 2;
    const [c, g] = this.offscreen(size, size);
    g.translate(r, r);
    // Vinyl.
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fillStyle = '#0D0A0B';
    g.fill();
    // Grooves.
    for (let rr = r * 0.36; rr < r * 0.97; rr += 1.6) {
      g.beginPath();
      g.arc(0, 0, rr, 0, Math.PI * 2);
      const band = Math.sin(rr * 0.21) * 0.5 + 0.5;
      g.strokeStyle = `rgba(255,235,210,${0.018 + band * 0.022})`;
      g.lineWidth = 0.6;
      g.stroke();
    }
    // Track gaps.
    for (const f of [0.52, 0.66, 0.8]) {
      g.beginPath();
      g.arc(0, 0, r * f, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(0,0,0,0.8)';
      g.lineWidth = 1.5;
      g.stroke();
    }
    // Label.
    const lr = r * 0.33;
    g.save();
    g.beginPath();
    g.arc(0, 0, lr, 0, Math.PI * 2);
    g.clip();
    if (this.label) {
      g.drawImage(this.label, -lr, -lr, lr * 2, lr * 2);
    } else {
      g.fillStyle = '#3B2A2E';
      g.fillRect(-lr, -lr, lr * 2, lr * 2);
    }
    g.restore();
    g.beginPath();
    g.arc(0, 0, lr, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(184,146,90,0.7)';
    g.lineWidth = 1;
    g.stroke();
    // Spindle.
    g.beginPath();
    g.arc(0, 0, r * 0.025, 0, Math.PI * 2);
    g.fillStyle = '#C9A46A';
    g.fill();
    this.record = c;
  }

  private renderSheen() {
    const { r } = this.geo;
    const size = r * 2;
    const [c, g] = this.offscreen(size, size);
    g.translate(r, r);
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.arc(0, 0, r * 0.34, 0, Math.PI * 2, true);
    g.clip('evenodd');
    if ('createConicGradient' in g) {
      const cg = g.createConicGradient(-Math.PI / 4, 0, 0);
      cg.addColorStop(0, 'rgba(232,176,98,0)');
      cg.addColorStop(0.06, 'rgba(232,176,98,0.16)');
      cg.addColorStop(0.13, 'rgba(232,176,98,0)');
      cg.addColorStop(0.5, 'rgba(232,176,98,0)');
      cg.addColorStop(0.56, 'rgba(201,135,154,0.08)');
      cg.addColorStop(0.63, 'rgba(232,176,98,0)');
      cg.addColorStop(1, 'rgba(232,176,98,0)');
      g.fillStyle = cg;
      g.fillRect(-r, -r, size, size);
    }
    this.sheen = c;
  }

  /** Advance and draw. dt in seconds. Called from the single rAF loop. */
  frame(dt: number, time: number, reduced: boolean) {
    this.applySize();
    const { w, h, cx, cy, r } = this.geo;
    if (!w || !this.plinth || !this.record) return;
    // Ease spin back in over ~200ms after a drag.
    this.spin += (this.spinTarget - this.spin) * (1 - Math.exp(-dt / 0.07));
    this.angle += dt * ((RPM / 60) * Math.PI * 2) * this.visualRatio * this.spin;
    this.angle %= Math.PI * 2;
    this.cat.update(dt, reduced);

    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.drawImage(this.plinth, 0, 0, w, h);

    g.save();
    g.translate(cx, cy);
    g.rotate(this.angle);
    g.drawImage(this.record, -r, -r, r * 2, r * 2);
    g.restore();
    if (this.sheen) {
      g.save();
      g.translate(cx, cy);
      g.rotate(Math.sin(time * 0.3) * 0.04);
      g.drawImage(this.sheen, -r, -r, r * 2, r * 2);
      g.restore();
    }
    if (this.loading) {
      const a = 0.25 + 0.2 * Math.sin(time * 4);
      g.beginPath();
      g.arc(cx, cy, r * 0.4, time * 3, time * 3 + 1.2);
      g.strokeStyle = `rgba(232,176,98,${a})`;
      g.lineWidth = 2;
      g.stroke();
    }

    this.drawTonearm(g, time);
    const { px, py, pw, ph } = this.geo;
    const cs = Math.min(pw * 0.3, ph * 0.3);
    this.cat.draw(g, px + cs * 0.38, Math.min(h - 2, py + ph + cs * 0.06), cs, time, reduced);
  }

  private drawTonearm(g: CanvasRenderingContext2D, time: number) {
    const { cx, cy, r } = this.geo;
    const [px, py] = this.pivot();
    // Rest angle so the stylus sits on the outer grooves.
    const tx = cx + r * 0.55;
    const ty = cy - r * 0.62;
    const base = Math.atan2(ty - py, tx - px);
    const len = Math.hypot(tx - px, ty - py);
    const wob = this.wobble * (Math.sin(time * 7.3) * 0.006 + Math.sin(time * 3.1) * 0.004);
    g.save();
    g.translate(px, py);
    g.rotate(base + wob);
    // Shadow.
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = r * 0.05;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(4, 6);
    g.lineTo(len + 4, 6);
    g.stroke();
    // Arm.
    const brass = g.createLinearGradient(0, -r * 0.03, 0, r * 0.03);
    brass.addColorStop(0, '#E2C08A');
    brass.addColorStop(0.5, '#B8925A');
    brass.addColorStop(1, '#6E5230');
    g.strokeStyle = brass;
    g.lineWidth = r * 0.035;
    g.beginPath();
    g.moveTo(-r * 0.12, 0);
    g.lineTo(len, 0);
    g.stroke();
    // Counterweight.
    g.fillStyle = '#5A4128';
    g.fillRect(-r * 0.22, -r * 0.05, r * 0.1, r * 0.1);
    // Headshell.
    g.save();
    g.translate(len, 0);
    g.rotate(0.45);
    g.fillStyle = '#B8925A';
    g.fillRect(-r * 0.02, -r * 0.045, r * 0.13, r * 0.09);
    g.fillStyle = '#2A1C16';
    g.fillRect(r * 0.03, -r * 0.03, r * 0.06, r * 0.06);
    g.restore();
    // Pivot cap.
    g.beginPath();
    g.arc(0, 0, r * 0.07, 0, Math.PI * 2);
    const cap = g.createRadialGradient(-2, -2, 1, 0, 0, r * 0.07);
    cap.addColorStop(0, '#F0D29C');
    cap.addColorStop(1, '#7A5C34');
    g.fillStyle = cap;
    g.fill();
    g.restore();
  }
}
