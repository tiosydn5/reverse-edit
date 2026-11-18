/**
 * bezier-editor.js
 * True Parametric Cubic-Bezier Velocity Graph Editor & Newton-Raphson / Binary-Subdivision Solver.
 */

export const BEZIER_PRESETS = {
  linear:    [0.00, 0.00, 1.00, 1.00],
  easeOut:   [0.16, 1.00, 0.30, 1.00],
  amSnap:    [0.05, 0.95, 0.15, 1.00],
  overshoot: [0.18, 0.89, 0.32, 1.28],
  easeInOut: [0.65, 0.00, 0.35, 1.00]
};

function sampleBezierX(u, x1, x2) {
  const inv = 1.0 - u;
  return 3.0 * inv * inv * u * x1 + 3.0 * inv * u * u * x2 + u * u * u;
}

function sampleBezierY(u, y1, y2) {
  const inv = 1.0 - u;
  return 3.0 * inv * inv * u * y1 + 3.0 * inv * u * u * y2 + u * u * u;
}

function sampleBezierDerivativeX(u, x1, x2) {
  const inv = 1.0 - u;
  return 3.0 * inv * inv * x1 + 6.0 * inv * u * (x2 - x1) + 3.0 * u * u * (1.0 - x2);
}

function sampleBezierDerivativeY(u, y1, y2) {
  const inv = 1.0 - u;
  return 3.0 * inv * inv * y1 + 6.0 * inv * u * (y2 - y1) + 3.0 * u * u * (1.0 - y2);
}

/**
 * Solves B_x(u) = x for u in [0, 1] using 8 iterations of Newton-Raphson
 * with binary-subdivision fallback when dB_x/du is near zero.
 */
export function solveBezierParameterU(x, x1, x2) {
  const targetX = Math.max(0.0, Math.min(1.0, Number(x || 0)));
  if (targetX <= 0.0) return 0.0;
  if (targetX >= 1.0) return 1.0;

  const cx1 = Math.max(0.0, Math.min(1.0, Number(x1 ?? 0.25)));
  const cx2 = Math.max(0.0, Math.min(1.0, Number(x2 ?? 0.75)));

  let u = targetX;
  for (let i = 0; i < 8; i++) {
    const err = sampleBezierX(u, cx1, cx2) - targetX;
    if (Math.abs(err) < 1e-7) return u;
    const dX = sampleBezierDerivativeX(u, cx1, cx2);
    if (Math.abs(dX) < 1e-6) break;
    u -= err / dX;
    if (u < 0.0 || u > 1.0) break;
  }

  // Binary subdivision fallback for steep/flat tangents
  let low = 0.0;
  let high = 1.0;
  u = Math.max(0.0, Math.min(1.0, targetX));
  for (let i = 0; i < 12; i++) {
    const currX = sampleBezierX(u, cx1, cx2);
    if (Math.abs(currX - targetX) < 1e-7) break;
    if (targetX > currX) {
      low = u;
    } else {
      high = u;
    }
    u = 0.5 * (low + high);
  }
  return u;
}

/**
 * Exact Parametric Cubic-Bezier Solver:
 * Given normalized timeProgress x in [0.0, 1.0], solves B_x(u) = x for u in [0, 1]
 * and returns B_y(u), supporting overshoot (< 0.0 or > 1.0).
 */
export function solveCubicBezier(timeProgress, x1 = 0.18, y1 = 0.89, x2 = 0.32, y2 = 1.28) {
  const x = Math.max(0.0, Math.min(1.0, Number(timeProgress || 0)));
  if (x <= 0.0) return 0.0;
  if (x >= 1.0) return 1.0;

  const cx1 = Math.max(0.0, Math.min(1.0, Number(x1 ?? 0.0)));
  const cy1 = Number(y1 ?? 0.0);
  const cx2 = Math.max(0.0, Math.min(1.0, Number(x2 ?? 1.0)));
  const cy2 = Number(y2 ?? 1.0);

  if (Math.abs(cx1 - cy1) < 1e-6 && Math.abs(cx2 - cy2) < 1e-6) {
    return x;
  }

  const u = solveBezierParameterU(x, cx1, cx2);
  return sampleBezierY(u, cy1, cy2);
}

/**
 * Computes instantaneous velocity |dB_y / dx| at normalized timeProgress in [0.0, 1.0]
 * for driving the 0..50 LED Velocity Meter.
 */
export function solveCubicBezierDerivative(timeProgress, x1 = 0.18, y1 = 0.89, x2 = 0.32, y2 = 1.28) {
  const x = Math.max(0.001, Math.min(0.999, Number(timeProgress || 0)));
  const cx1 = Math.max(0.0, Math.min(1.0, Number(x1 ?? 0.0)));
  const cy1 = Number(y1 ?? 0.0);
  const cx2 = Math.max(0.0, Math.min(1.0, Number(x2 ?? 1.0)));
  const cy2 = Number(y2 ?? 1.0);

  const u = solveBezierParameterU(x, cx1, cx2);
  const dx = Math.max(0.04, Math.abs(sampleBezierDerivativeX(u, cx1, cx2)));
  const dy = Math.abs(sampleBezierDerivativeY(u, cy1, cy2));
  return dy / dx;
}

export function clampBezierTuple(tuple = [0.18, 0.89, 0.32, 1.28]) {
  const x1 = Math.max(0.0, Math.min(1.0, Number(tuple[0] ?? 0.18)));
  const y1 = Math.max(-0.35, Math.min(1.35, Number(tuple[1] ?? 0.89)));
  const x2 = Math.max(0.0, Math.min(1.0, Number(tuple[2] ?? 0.32)));
  const y2 = Math.max(-0.35, Math.min(1.35, Number(tuple[3] ?? 1.28)));
  return [
    Number(x1.toFixed(3)),
    Number(y1.toFixed(3)),
    Number(x2.toFixed(3)),
    Number(y2.toFixed(3))
  ];
}

export class BezierGraphEditor {
  constructor({
    canvas,
    container,
    readoutBadge,
    p1Readout,
    p2Readout,
    inputs = {},
    presetButtons = [],
    initialBezier = [0.18, 0.89, 0.32, 1.28],
    onChange = null
  }) {
    this.canvas = canvas;
    this.container = container;
    this.readoutBadge = readoutBadge;
    this.p1Readout = p1Readout;
    this.p2Readout = p2Readout;
    this.inputs = inputs;
    this.presetButtons = Array.from(presetButtons || []);
    this.bezier = clampBezierTuple(initialBezier);
    this.onChange = onChange;

    this.liveProgress = 0.0; // Normalized playhead progress [0..1] along active span
    this.draggingHandle = null; // 'p1' | 'p2' | null
    this.hoverHandle = null;
    this.logicalWidth = 300;
    this.logicalHeight = 220;

    this._initResizeObserver();
    this._initPointerEvents();
    this._initInputsAndPresets();
    this._syncUIControls();
    this.render();
  }

  getBezier() {
    return [...this.bezier];
  }

  setBezier(tuple, emit = false) {
    this.bezier = clampBezierTuple(tuple);
    this._syncUIControls();
    this.render();
    if (emit && typeof this.onChange === 'function') {
      this.onChange([...this.bezier]);
    }
  }

  setLiveProgress(normT) {
    this.liveProgress = Math.max(0.0, Math.min(1.0, Number(normT || 0)));
    this.render();
  }

  _getMetrics(width, height) {
    // 25% vertical padding at top and bottom so y supports [-0.35, 1.35] overshoot/bounce
    const padX = Math.max(34, Math.round(width * 0.12));
    const padY = Math.round(height * 0.25);

    const unitW = Math.max(60, width - padX * 2);
    const unitH = Math.max(50, height - padY * 2);

    const originX = padX;
    const originY = height - padY; // (0,0) bottom-left of unit box

    const toScreen = (nx, ny) => ({
      x: originX + nx * unitW,
      y: originY - ny * unitH
    });

    const fromScreen = (sx, sy) => ({
      x: Math.max(0.0, Math.min(1.0, (sx - originX) / unitW)),
      y: Math.max(-0.35, Math.min(1.35, (originY - sy) / unitH))
    });

    return { originX, originY, unitW, unitH, padX, padY, toScreen, fromScreen };
  }

  _initResizeObserver() {
    if (!this.container || !this.canvas) return;
    const updateSize = () => {
      const rect = this.container.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const dpr = window.devicePixelRatio || 1;
      this.logicalWidth = Math.floor(rect.width);
      this.logicalHeight = Math.floor(rect.height);
      const targetW = Math.round(this.logicalWidth * dpr);
      const targetH = Math.round(this.logicalHeight * dpr);

      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
        this.canvas.style.width = `${this.logicalWidth}px`;
        this.canvas.style.height = `${this.logicalHeight}px`;
      }
      this.render();
    };

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => updateSize());
      this.resizeObserver.observe(this.container);
    }
    window.addEventListener('resize', updateSize);
    updateSize();
  }

  _pickHandle(sx, sy) {
    const { toScreen } = this._getMetrics(this.logicalWidth, this.logicalHeight);
    const [x1, y1, x2, y2] = this.bezier;
    const p1 = toScreen(x1, y1);
    const p2 = toScreen(x2, y2);

    const d1 = Math.hypot(sx - p1.x, sy - p1.y);
    const d2 = Math.hypot(sx - p2.x, sy - p2.y);
    const hitRadius = 15;

    if (d1 <= hitRadius && d1 <= d2) return 'p1';
    if (d2 <= hitRadius) return 'p2';
    return null;
  }

  _initPointerEvents() {
    if (!this.canvas) return;

    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const picked = this._pickHandle(sx, sy);
      if (!picked) return;

      this.draggingHandle = picked;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      e.preventDefault();
      this.render();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (!this.draggingHandle) {
        const hovered = this._pickHandle(sx, sy);
        if (hovered !== this.hoverHandle) {
          this.hoverHandle = hovered;
          this.canvas.style.cursor = hovered ? 'grab' : 'default';
          this.render();
        }
        return;
      }

      this.canvas.style.cursor = 'grabbing';
      const { fromScreen } = this._getMetrics(this.logicalWidth, this.logicalHeight);
      const pt = fromScreen(sx, sy);

      if (this.draggingHandle === 'p1') {
        this.bezier[0] = Number(pt.x.toFixed(3));
        this.bezier[1] = Number(pt.y.toFixed(3));
      } else if (this.draggingHandle === 'p2') {
        this.bezier[2] = Number(pt.x.toFixed(3));
        this.bezier[3] = Number(pt.y.toFixed(3));
      }

      this._syncUIControls();
      this.render();
      if (typeof this.onChange === 'function') {
        this.onChange([...this.bezier], { dragging: true });
      }
    });

    const endDrag = (e) => {
      if (!this.draggingHandle) return;
      this.draggingHandle = null;
      this.canvas.style.cursor = this.hoverHandle ? 'grab' : 'default';
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
      this.render();
      if (typeof this.onChange === 'function') {
        this.onChange([...this.bezier], { dragging: false });
      }
    };

    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }

  _initInputsAndPresets() {
    const { x1, y1, x2, y2 } = this.inputs;
    const handleInput = () => {
      const next = clampBezierTuple([
        parseFloat(x1?.value ?? this.bezier[0]),
        parseFloat(y1?.value ?? this.bezier[1]),
        parseFloat(x2?.value ?? this.bezier[2]),
        parseFloat(y2?.value ?? this.bezier[3])
      ]);
      this.bezier = next;
      this._syncUIControls(false);
      this.render();
      if (typeof this.onChange === 'function') {
        this.onChange([...this.bezier], { source: 'input' });
      }
    };

    [x1, y1, x2, y2].forEach((inp) => {
      if (!inp) return;
      inp.addEventListener('input', handleInput);
      inp.addEventListener('change', handleInput);
    });

    this.presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.getAttribute('data-bezier-preset') || '0.18,0.89,0.32,1.28';
        const parts = raw.split(',').map((n) => parseFloat(n));
        if (parts.length === 4 && parts.every(Number.isFinite)) {
          this.setBezier(parts, true);
        }
      });
    });
  }

  _syncUIControls(updateInputs = true) {
    const [x1, y1, x2, y2] = this.bezier;
    if (this.readoutBadge) {
      this.readoutBadge.textContent = `cubicBezier(${x1.toFixed(2)}, ${y1.toFixed(2)}, ${x2.toFixed(2)}, ${y2.toFixed(2)})`;
    }
    if (this.p1Readout) {
      this.p1Readout.textContent = `${x1.toFixed(3)}, ${y1.toFixed(3)}`;
    }
    if (this.p2Readout) {
      this.p2Readout.textContent = `${x2.toFixed(3)}, ${y2.toFixed(3)}`;
    }

    if (updateInputs) {
      if (this.inputs.x1 && document.activeElement !== this.inputs.x1) this.inputs.x1.value = x1.toFixed(2);
      if (this.inputs.y1 && document.activeElement !== this.inputs.y1) this.inputs.y1.value = y1.toFixed(2);
      if (this.inputs.x2 && document.activeElement !== this.inputs.x2) this.inputs.x2.value = x2.toFixed(2);
      if (this.inputs.y2 && document.activeElement !== this.inputs.y2) this.inputs.y2.value = y2.toFixed(2);
    }

    this.presetButtons.forEach((btn) => {
      const raw = btn.getAttribute('data-bezier-preset') || '';
      const parts = raw.split(',').map((n) => parseFloat(n));
      const matches = parts.length === 4 &&
        Math.abs(parts[0] - x1) < 0.015 &&
        Math.abs(parts[1] - y1) < 0.015 &&
        Math.abs(parts[2] - x2) < 0.015 &&
        Math.abs(parts[3] - y2) < 0.015;
      btn.classList.toggle('active', matches);
    });
  }

  render() {
    if (!this.canvas) return;
    const width = this.logicalWidth;
    const height = this.logicalHeight;
    if (width < 20 || height < 20) return;

    const dpr = window.devicePixelRatio || 1;
    const ctx = this.canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear dark canvas
    ctx.fillStyle = '#0D0E11';
    ctx.fillRect(0, 0, width, height);

    const { toScreen } = this._getMetrics(width, height);
    const p0 = toScreen(0.0, 0.0);
    const p3 = toScreen(1.0, 1.0);
    const topLeft = toScreen(0.0, 1.0);
    const bottomRight = toScreen(1.0, 0.0);
    const topOvershoot = toScreen(0.0, 1.35);
    const bottomUndershoot = toScreen(0.0, -0.35);

    // Overshoot & Undershoot subtle bands
    ctx.fillStyle = 'rgba(59, 130, 246, 0.04)';
    ctx.fillRect(topLeft.x, topOvershoot.y, bottomRight.x - topLeft.x, topLeft.y - topOvershoot.y);
    ctx.fillRect(p0.x, p0.y, bottomRight.x - p0.x, bottomUndershoot.y - p0.y);

    // [0,0] -> [1,1] Unit Box Fill
    ctx.fillStyle = '#13161C';
    ctx.fillRect(topLeft.x, topLeft.y, bottomRight.x - topLeft.x, p0.y - topLeft.y);

    // Subtle Gridlines (25% steps inside unit square + overshoot bounds)
    ctx.strokeStyle = '#1F232D';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i <= 3; i++) {
      const step = i * 0.25;
      const gx = toScreen(step, 0).x;
      const gy = toScreen(0, step).y;
      ctx.moveTo(gx, topOvershoot.y);
      ctx.lineTo(gx, bottomUndershoot.y);
      ctx.moveTo(p0.x, gy);
      ctx.lineTo(bottomRight.x, gy);
    }
    ctx.stroke();

    // 0.0 and 1.0 Baseline Bounds
    ctx.strokeStyle = '#2E3340';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      Math.round(topLeft.x) + 0.5,
      Math.round(topLeft.y) + 0.5,
      Math.round(bottomRight.x - topLeft.x) - 1,
      Math.round(p0.y - topLeft.y) - 1
    );

    // Linear Reference Diagonal (0,0) -> (1,1)
    ctx.strokeStyle = '#2B303C';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Axis Labels
    ctx.fillStyle = '#6B7280';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText('0.0', p0.x - 22, p0.y + 3);
    ctx.fillText('1.0', topLeft.x - 22, topLeft.y + 3);
    ctx.fillText('+1.35', topLeft.x - 32, topOvershoot.y + 8);
    ctx.fillText('-0.35', p0.x - 32, bottomUndershoot.y);

    const [x1, y1, x2, y2] = this.bezier;
    const p1 = toScreen(x1, y1);
    const p2 = toScreen(x2, y2);

    // Dashed Tangent Lines: (0,0)->(x1,y1) and (1,1)->(x2,y2)
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1.5;

    ctx.strokeStyle = 'rgba(0, 229, 255, 0.8)';
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
    ctx.beginPath();
    ctx.moveTo(p3.x, p3.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    ctx.restore();

    // Smooth Parametric Bezier Curve (#3B82F6) sampled with exact solver
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    const steps = 64;
    for (let i = 1; i <= steps; i++) {
      const tx = i / steps;
      const ty = solveCubicBezier(tx, x1, y1, x2, y2);
      const pt = toScreen(tx, ty);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();

    // Live Glowing Dot showing current playhead position along the curve
    const progX = this.liveProgress;
    const progY = solveCubicBezier(progX, x1, y1, x2, y2);
    const livePt = toScreen(progX, progY);

    ctx.save();
    ctx.fillStyle = 'rgba(59, 130, 246, 0.28)';
    ctx.beginPath();
    ctx.arc(livePt.x, livePt.y, 8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(livePt.x, livePt.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // Fixed Endpoints P0(0,0) and P3(1,1)
    ctx.fillStyle = '#F3F4F6';
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 3.5, 0, Math.PI * 2);
    ctx.arc(p3.x, p3.y, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Handle P1 (x1, y1) — Cyan (#00E5FF)
    const p1Radius = this.draggingHandle === 'p1' || this.hoverHandle === 'p1' ? 7 : 5.5;
    ctx.fillStyle = '#00E5FF';
    ctx.beginPath();
    ctx.arc(p1.x, p1.y, p1Radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0D0E11';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Handle P2 (x2, y2) — Yellow (#FACC15)
    const p2Radius = this.draggingHandle === 'p2' || this.hoverHandle === 'p2' ? 7 : 5.5;
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(p2.x, p2.y, p2Radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0D0E11';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.restore();
  }
}
