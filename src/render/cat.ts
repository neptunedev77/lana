/**
 * The bleedcode black cat with the cherry-red scarf, curled beside the turntable (spec §9.5).
 * Drawn procedurally for now (smooth interpolation between states); sprite art lands in M5.
 */

export type CatMood = 'idle' | 'listening' | 'happy' | 'meh' | 'sad';

const BODY = '#120C10';
const RIM = 'rgba(232,176,98,0.38)';
const SCARF = '#C1121F';
const SCARF_DARK = '#8E0D17';
const EYE = '#E8B062';

const approach = (cur: number, target: number, dt: number, speed: number) => cur + (target - cur) * (1 - Math.exp(-dt * speed));

export class Cat {
  mood: CatMood = 'idle';
  private moodT = 0; // seconds in current mood
  private nextBlink = 2;
  private blink = 0; // 0 open … 1 closed
  private nextCurl = 5;
  private curl = 0;
  // Smoothed pose parameters.
  private ear = 0; // 0 neutral → 1 turned toward record
  private tuck = 0; // head lowered into paws
  private eyesClosed = 0;
  private yawn = 0;
  private swish = 0;
  private slowBlink = 0;

  setMood(m: CatMood) {
    if (m === this.mood) return;
    this.mood = m;
    this.moodT = 0;
  }

  /** Tap on the home screen → slow blink. */
  poke() {
    this.slowBlink = 1;
  }

  /** Static pose for the recap image (no update calls): happy = eyes closed, sad = face tucked in paws. */
  setPose(m: 'happy' | 'sad') {
    this.mood = m;
    this.ear = 0;
    this.yawn = 0;
    this.tuck = m === 'sad' ? 1 : 0;
    this.eyesClosed = 1;
    this.swish = 0;
  }

  update(dt: number, reduced: boolean) {
    this.moodT += dt;
    const m = this.mood;
    // Timed returns to calmer moods.
    if (m === 'sad' && this.moodT > 1.5 + 2) this.setMood('idle');
    if ((m === 'happy' || m === 'meh') && this.moodT > 4) this.setMood('idle');

    this.ear = approach(this.ear, m === 'listening' ? 1 : 0, dt, 5);
    this.tuck = approach(this.tuck, m === 'sad' && this.moodT < 1.5 + 0.3 ? 1 : 0, dt, 4);
    const yawnOn = m === 'meh' && this.moodT > 0.3 && this.moodT < 2.2;
    this.yawn = approach(this.yawn, yawnOn ? 1 : 0, dt, 3.5);
    this.swish = m === 'happy' ? this.moodT : this.swish * Math.exp(-dt * 2);

    // Slow blink: happy and on poke.
    if (m === 'happy' && this.moodT < 0.05) this.slowBlink = 1;
    const slow = this.slowBlink > 0 ? Math.sin(Math.min(1, 1 - this.slowBlink) * Math.PI) : 0;
    this.slowBlink = Math.max(0, this.slowBlink - dt / 1.6);

    if (!reduced) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) {
        this.blink = 1;
        this.nextBlink = 4 + Math.random() * 3;
      }
      this.blink = Math.max(0, this.blink - dt * 6);
      this.nextCurl -= dt;
      if (this.nextCurl <= 0) {
        this.curl = 1;
        this.nextCurl = 4 + Math.random() * 3;
      }
      this.curl = Math.max(0, this.curl - dt / 1.4);
    }
    const quickBlink = this.blink > 0 ? Math.sin(this.blink * Math.PI) : 0;
    const closedTarget = Math.max(this.tuck, this.yawn * 0.9, slow, quickBlink);
    this.eyesClosed = approach(this.eyesClosed, closedTarget, dt, 18);
  }

  /** Draw with (x, y) = centre of the body bottom, s = body width. */
  draw(g: CanvasRenderingContext2D, x: number, y: number, s: number, time: number, reduced: boolean) {
    const breathe = reduced ? 0 : Math.sin(time * 1.6) * 0.012;
    g.save();
    g.translate(x, y);

    // Tail: curls around the front of the body.
    const curlA = Math.sin(this.curl * Math.PI) * 0.25 + Math.sin(this.swish * 5) * 0.22 * Math.min(1, this.swish);
    g.save();
    g.lineCap = 'round';
    g.strokeStyle = BODY;
    g.lineWidth = s * 0.11;
    g.beginPath();
    g.moveTo(s * 0.42, -s * 0.12);
    g.bezierCurveTo(s * 0.62, s * 0.02, s * 0.35, s * 0.12, s * 0.05, s * 0.1);
    g.quadraticCurveTo(-s * 0.12 + curlA * s * 0.1, s * 0.09, -s * 0.2, -s * 0.0 - curlA * s * 0.12);
    g.stroke();
    g.restore();

    // Body: curled loaf.
    g.save();
    g.scale(1, 1 + breathe);
    g.beginPath();
    g.ellipse(s * 0.08, -s * 0.24, s * 0.42, s * 0.26, 0, 0, Math.PI * 2);
    g.fillStyle = BODY;
    g.fill();
    // Warm rim light from the candles (upper-right).
    g.beginPath();
    g.ellipse(s * 0.08, -s * 0.24, s * 0.42, s * 0.26, 0, -1.4, 0.2);
    g.strokeStyle = RIM;
    g.lineWidth = s * 0.012;
    g.stroke();
    g.restore();

    // Paws at front.
    g.fillStyle = BODY;
    g.beginPath();
    g.ellipse(-s * 0.22, -s * 0.035, s * 0.12, s * 0.05, 0, 0, Math.PI * 2);
    g.ellipse(-s * 0.04, -s * 0.03, s * 0.11, s * 0.045, 0, 0, Math.PI * 2);
    g.fill();

    // Head: front-left, lowers into paws when sad.
    const hx = -s * 0.24 + this.tuck * s * 0.04;
    const hy = -s * 0.3 + this.tuck * s * 0.15 - this.yawn * s * 0.03;
    const tilt = -0.08 + this.ear * 0.12 - this.tuck * 0.25 - this.yawn * 0.15;
    const hr = s * 0.17;
    g.save();
    g.translate(hx, hy);
    g.rotate(tilt);

    // Ears (turn toward the record when listening).
    const earTurn = this.ear * 0.35;
    for (const side of [-1, 1]) {
      g.save();
      g.translate(side * hr * 0.55, -hr * 0.6);
      g.rotate(side * 0.25 + earTurn - this.tuck * side * 0.4);
      g.beginPath();
      g.moveTo(-hr * 0.38, hr * 0.1);
      g.lineTo(0, -hr * 0.72);
      g.lineTo(hr * 0.38, hr * 0.1);
      g.closePath();
      g.fillStyle = BODY;
      g.fill();
      g.beginPath();
      g.moveTo(-hr * 0.18, 0);
      g.lineTo(0, -hr * 0.45);
      g.lineTo(hr * 0.18, 0);
      g.fillStyle = '#3A2026';
      g.fill();
      g.restore();
    }
    g.beginPath();
    g.ellipse(0, 0, hr * 1.05, hr * 0.92, 0, 0, Math.PI * 2);
    g.fillStyle = BODY;
    g.fill();
    g.beginPath();
    g.ellipse(0, 0, hr * 1.05, hr * 0.92, 0, -1.3, -0.1);
    g.strokeStyle = RIM;
    g.lineWidth = s * 0.01;
    g.stroke();

    // Eyes.
    const open = 1 - this.eyesClosed;
    for (const side of [-1, 1]) {
      const ex = side * hr * 0.42;
      const ey = -hr * 0.05;
      if (open > 0.12) {
        g.beginPath();
        g.ellipse(ex, ey, hr * 0.2, hr * 0.16 * open, side * 0.15, 0, Math.PI * 2);
        g.fillStyle = EYE;
        g.fill();
        g.beginPath();
        g.ellipse(ex + this.ear * hr * 0.05, ey, hr * 0.05, hr * 0.14 * open, 0, 0, Math.PI * 2);
        g.fillStyle = '#1A0E0A';
        g.fill();
      } else {
        g.beginPath();
        g.arc(ex, ey - hr * 0.06, hr * 0.17, 0.35 * Math.PI, 0.65 * Math.PI);
        g.strokeStyle = '#7A5A3A';
        g.lineWidth = s * 0.012;
        g.stroke();
      }
    }
    // Nose + mouth (yawn).
    g.fillStyle = '#5A2A33';
    g.beginPath();
    g.moveTo(-hr * 0.07, hr * 0.22);
    g.lineTo(hr * 0.07, hr * 0.22);
    g.lineTo(0, hr * 0.31);
    g.fill();
    if (this.yawn > 0.05) {
      g.beginPath();
      g.ellipse(0, hr * 0.48, hr * 0.15, hr * 0.2 * this.yawn, 0, 0, Math.PI * 2);
      g.fillStyle = '#4A1820';
      g.fill();
    }
    g.restore();

    // Scarf: cherry band at the neck with a hanging tail.
    g.save();
    g.translate(hx + s * 0.03, hy + hr * 0.78);
    g.rotate(tilt * 0.6);
    g.fillStyle = SCARF;
    g.beginPath();
    g.ellipse(0, 0, hr * 0.95, hr * 0.24, 0.05, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = SCARF_DARK;
    g.beginPath();
    g.moveTo(hr * 0.35, hr * 0.05);
    g.lineTo(hr * 0.62, hr * 0.62);
    g.lineTo(hr * 0.36, hr * 0.68);
    g.lineTo(hr * 0.14, hr * 0.12);
    g.fill();
    g.fillStyle = SCARF;
    g.beginPath();
    g.moveTo(hr * 0.2, hr * 0.05);
    g.lineTo(hr * 0.3, hr * 0.7);
    g.lineTo(hr * 0.06, hr * 0.66);
    g.lineTo(hr * 0.0, hr * 0.1);
    g.fill();
    g.restore();

    g.restore();
  }
}
