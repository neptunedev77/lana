/**
 * Background scene (spec §9.3): a dark nook at night — window with rain and a faint moon,
 * a shelf with old books and a trailing plant, candles on the table, dust motes in the light.
 * Procedural placeholder for the layered illustration (M5). Static parts are pre-rendered;
 * per frame only rain (≤ 60 drops), candle glow and motes (≤ 25) are drawn.
 */

const DPR_MAX = 2;

interface Drop {
  x: number;
  y: number;
  v: number;
  l: number;
}
interface Mote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  p: number;
}

export class Scene {
  private g: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private pending: { w: number; h: number } | null = null;
  private staticLayer: HTMLCanvasElement | null = null;
  private drops: Drop[] = [];
  private motes: Mote[] = [];
  private win = { x: 0, y: 0, w: 0, h: 0 };
  private candles: { x: number; y: number; s: number; flare: number }[] = [];
  private noise = [0, 0, 0];

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d', { alpha: false })!;
    new ResizeObserver((e) => {
      const r = e[0].contentRect;
      this.pending = { w: r.width, h: r.height };
    }).observe(canvas);
  }

  /** Tap on a candle (home screen easter egg). */
  flareAt(x: number, y: number): boolean {
    for (const c of this.candles) {
      if (Math.hypot(x - c.x, y - (c.y - c.s * 0.6)) < c.s * 0.9) {
        c.flare = 1;
        return true;
      }
    }
    return false;
  }

  private layout() {
    const { w, h } = this;
    const cw = Math.min(w, 480);
    const colX = (w - cw) / 2;
    // Window: upper area, slightly left of centre on wide screens.
    const ww = Math.min(cw * 0.62, 300);
    const wh = ww * 1.25;
    this.win = { x: w / 2 - ww * 0.95, y: h * 0.06, w: ww, h: wh };
    if (w < 600) this.win.x = colX + cw * 0.06;
    const tableY = h * 0.86;
    const cs = Math.min(48, cw * 0.1);
    this.candles = [
      { x: Math.max(colX - cs * 1.4, cs * 0.8), y: tableY, s: cs, flare: 0 },
      { x: Math.min(colX + cw + cs * 1.4, w - cs * 0.8), y: tableY + 4, s: cs * 0.8, flare: 0 },
    ];
    if (w < 600) {
      // Narrow screens: candles tuck in at the edges beside the record, mostly a warm glow.
      this.candles[0].x = cs * 0.2;
      this.candles[1].x = w - cs * 0.2;
      this.candles[0].y = h * 0.62;
      this.candles[1].y = h * 0.58;
    }
    this.drops = Array.from({ length: 60 }, () => this.newDrop(true));
    this.motes = Array.from({ length: 25 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 4,
      vy: -1 - Math.random() * 3,
      r: 0.6 + Math.random() * 1.2,
      p: Math.random() * 10,
    }));
  }

  private newDrop(anywhere: boolean): Drop {
    const { x, y, w, h } = this.win;
    return { x: x + Math.random() * w, y: anywhere ? y + Math.random() * h : y - 10, v: 60 + Math.random() * 90, l: 6 + Math.random() * 12 };
  }

  private renderStatic() {
    const { w, h } = this;
    const c = document.createElement('canvas');
    c.width = Math.round(w * this.dpr);
    c.height = Math.round(h * this.dpr);
    const g = c.getContext('2d')!;
    g.scale(this.dpr, this.dpr);

    // Wall: warm plum-brown, never cold.
    const wall = g.createLinearGradient(0, 0, 0, h);
    wall.addColorStop(0, '#1F1419');
    wall.addColorStop(0.6, '#1B1216');
    wall.addColorStop(1, '#140D10');
    g.fillStyle = wall;
    g.fillRect(0, 0, w, h);
    // Wallpaper stripes, barely there.
    g.fillStyle = 'rgba(234,219,200,0.018)';
    for (let x = 0; x < w; x += 28) g.fillRect(x, 0, 10, h);

    // Window with night sky and moon.
    const { x: wx, y: wy, w: ww, h: wh } = this.win;
    const sky = g.createLinearGradient(0, wy, 0, wy + wh);
    sky.addColorStop(0, '#2A1C2A');
    sky.addColorStop(1, '#1A1220');
    g.fillStyle = '#3A2418';
    g.fillRect(wx - 10, wy - 10, ww + 20, wh + 20);
    g.fillStyle = sky;
    g.fillRect(wx, wy, ww, wh);
    const mx = wx + ww * 0.7;
    const my = wy + wh * 0.22;
    const moon = g.createRadialGradient(mx, my, 0, mx, my, ww * 0.35);
    moon.addColorStop(0, 'rgba(234,219,200,0.22)');
    moon.addColorStop(1, 'rgba(234,219,200,0)');
    g.fillStyle = moon;
    g.fillRect(wx, wy, ww, wh);
    g.beginPath();
    g.arc(mx, my, ww * 0.07, 0, Math.PI * 2);
    g.fillStyle = 'rgba(234,219,200,0.55)';
    g.fill();
    // Mullions.
    g.fillStyle = '#3A2418';
    g.fillRect(wx + ww / 2 - 3, wy, 6, wh);
    g.fillRect(wx, wy + wh * 0.45 - 3, ww, 6);
    // Sill.
    g.fillStyle = '#4A2E1F';
    g.fillRect(wx - 18, wy + wh + 8, ww + 36, 10);

    // Shelf with books on the opposite side.
    const sx = this.w < 600 ? wx + ww + 14 : w / 2 + ww * 0.15;
    const sw = this.w < 600 ? Math.max(0, w - sx - 6) : ww * 1.1;
    const sy = wy + wh * 0.55;
    if (sw > 40) {
      g.fillStyle = '#3A2418';
      g.fillRect(sx, sy, sw, 8);
      const colors = ['#5A2230', '#3E2A22', '#5E6B4F', '#7A2234', '#4A3A2A', '#2E2430', '#6B4A2E'];
      let bx = sx + 6;
      let i = 0;
      while (bx < sx + sw - 18) {
        const bw = 9 + ((i * 7) % 9);
        const bh = 34 + ((i * 13) % 22);
        g.fillStyle = colors[i % colors.length];
        g.fillRect(bx, sy - bh, bw, bh);
        g.fillStyle = 'rgba(184,146,90,0.35)';
        g.fillRect(bx + 2, sy - bh + 6, bw - 4, 2);
        bx += bw + 2;
        i++;
        if (i === 5) bx += 22; // gap for the bell jar
      }
      // Small bell jar curio.
      const jx = sx + 6 + 5 * 13 + 4;
      g.strokeStyle = 'rgba(234,219,200,0.25)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(jx, sy);
      g.lineTo(jx, sy - 18);
      g.arc(jx + 8, sy - 18, 8, Math.PI, 0);
      g.lineTo(jx + 16, sy);
      g.stroke();
      // Trailing plant from the shelf.
      g.strokeStyle = '#5E6B4F';
      g.lineWidth = 2;
      const px = sx + sw - 16;
      g.fillStyle = '#4A2E1F';
      g.fillRect(px - 9, sy - 16, 18, 16);
      for (let k = 0; k < 3; k++) {
        g.beginPath();
        g.moveTo(px - 4 + k * 4, sy);
        let vx = px - 4 + k * 4;
        let vy = sy;
        for (let s = 0; s < 6; s++) {
          vx += Math.sin(s + k) * 5;
          vy += 12;
          g.lineTo(vx, vy);
          g.save();
          g.fillStyle = '#5E6B4F';
          g.beginPath();
          g.ellipse(vx + (s % 2 ? 5 : -5), vy, 5, 3, s % 2 ? 0.5 : -0.5, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
        g.stroke();
      }
    }

    // Table edge at the bottom.
    const ty = h * 0.86;
    const table = g.createLinearGradient(0, ty, 0, h);
    table.addColorStop(0, '#3B2418');
    table.addColorStop(1, '#1E120C');
    g.fillStyle = table;
    g.fillRect(0, ty, w, h - ty);
    g.fillStyle = 'rgba(232,176,98,0.12)';
    g.fillRect(0, ty, w, 1.5);

    // Candle bodies.
    for (const c of this.candles) {
      g.fillStyle = '#EADBC8';
      g.fillRect(c.x - c.s * 0.22, c.y - c.s * 1.1, c.s * 0.44, c.s * 1.1);
      g.fillStyle = 'rgba(0,0,0,0.15)';
      g.fillRect(c.x + c.s * 0.08, c.y - c.s * 1.1, c.s * 0.14, c.s * 1.1);
      g.fillStyle = '#B8925A';
      g.fillRect(c.x - c.s * 0.34, c.y - c.s * 0.08, c.s * 0.68, c.s * 0.12);
      g.fillStyle = '#2A1C16';
      g.fillRect(c.x - 1, c.y - c.s * 1.22, 2, c.s * 0.14);
    }

    // Grain.
    const img = g.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 7;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    this.staticLayer = c;
  }

  frame(dt: number, time: number, reduced: boolean) {
    const p = this.pending;
    if (p) {
      this.pending = null;
      this.dpr = Math.min(DPR_MAX, window.devicePixelRatio || 1);
      this.w = p.w;
      this.h = p.h;
      this.canvas.width = Math.round(p.w * this.dpr);
      this.canvas.height = Math.round(p.h * this.dpr);
      this.layout();
      this.renderStatic();
    }
    if (!this.staticLayer) return;
    const g = this.g;
    const { w, h } = this;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.staticLayer, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Rain on the window only.
    if (!reduced) {
      const { x, y, w: ww, h: wh } = this.win;
      g.save();
      g.beginPath();
      g.rect(x, y, ww, wh);
      g.clip();
      g.strokeStyle = 'rgba(234,219,200,0.16)';
      g.lineWidth = 1;
      g.beginPath();
      for (const d of this.drops) {
        d.y += d.v * dt;
        d.x -= d.v * dt * 0.08;
        if (d.y > y + wh) Object.assign(d, this.newDrop(false));
        g.moveTo(d.x, d.y);
        g.lineTo(d.x + d.l * 0.08, d.y - d.l);
      }
      g.stroke();
      g.restore();
    }

    // Smoothed noise for candle breathing (never a strobe).
    for (let i = 0; i < this.noise.length; i++) {
      const target = Math.random() * 2 - 1;
      this.noise[i] += (target - this.noise[i]) * Math.min(1, dt * (2 + i * 2));
    }

    // Candle flames + glow.
    this.candles.forEach((c, i) => {
      c.flare = Math.max(0, c.flare - dt * 0.8);
      const n = reduced ? 0 : this.noise[i % 3] * 0.5 + Math.sin(time * (2.1 + i)) * 0.25;
      const f = 1 + c.flare * 0.8;
      const fx = c.x + (reduced ? 0 : this.noise[(i + 1) % 3] * 1.2);
      const fy = c.y - c.s * 1.25;
      const glowR = c.s * (3.4 + n * 0.25) * f;
      const glow = g.createRadialGradient(fx, fy, 0, fx, fy, glowR);
      glow.addColorStop(0, `rgba(232,176,98,${0.2 + n * 0.03 + c.flare * 0.12})`);
      glow.addColorStop(1, 'rgba(232,176,98,0)');
      g.fillStyle = glow;
      g.fillRect(fx - glowR, fy - glowR, glowR * 2, glowR * 2);
      g.beginPath();
      g.ellipse(fx, fy - c.s * 0.12 * f, c.s * 0.09 * f, c.s * (0.22 + n * 0.02) * f, n * 0.08, 0, Math.PI * 2);
      g.fillStyle = '#F4C77E';
      g.fill();
      g.beginPath();
      g.ellipse(fx, fy - c.s * 0.06, c.s * 0.04, c.s * 0.09, 0, 0, Math.PI * 2);
      g.fillStyle = '#FFF1D6';
      g.fill();
    });

    // Dust motes drifting in the lamp light.
    if (!reduced) {
      g.fillStyle = 'rgba(232,176,98,0.35)';
      for (const m of this.motes) {
        m.p += dt;
        m.x += (m.vx + Math.sin(m.p * 0.7) * 3) * dt;
        m.y += m.vy * dt;
        if (m.y < -5) {
          m.y = h + 5;
          m.x = Math.random() * w;
        }
        g.globalAlpha = 0.4 + 0.4 * Math.sin(m.p * 1.3);
        g.beginPath();
        g.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    // Warm vignette.
    const v = g.createRadialGradient(w / 2, h * 0.5, Math.min(w, h) * 0.3, w / 2, h * 0.5, Math.max(w, h) * 0.75);
    v.addColorStop(0, 'rgba(10,5,8,0)');
    v.addColorStop(1, 'rgba(10,5,8,0.7)');
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
  }
}
