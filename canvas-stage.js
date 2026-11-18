/**
 * canvas-stage.js
 * 60fps Live Interpolated 2D Mograph Stage Preview with HiDPI ResizeObserver,
 * Aspect Ratio Framing, Safe-Zone Crosshair Guides, and Interactive Transform Handles.
 */

import { evaluateSegmentModelAtMs } from './capcut-parser.js';
import { evaluateKineticTextPerCharAtMs } from './kinetic-text.js';

export const STAGE_ASPECT_PRESETS = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1':  { width: 1080, height: 1080 },
  '4:5':  { width: 1080, height: 1350 }
};

export class MographCanvasStage {
  constructor({
    canvas,
    container,
    onTransformInput = null,
    onTogglePlay = null
  }) {
    this.canvas = canvas;
    this.container = container;
    this.onTransformInput = onTransformInput;
    this.onTogglePlay = onTogglePlay;

    this.draft = null;
    this.selectedSegment = null;
    this.getModelForSegment = null;
    this.playheadMs = 0.0;
    this.isPlaying = false;
    this.showGuides = true;
    this.aspectPreset = 'auto';
    this.fitMode = 'fit';
    this.kineticPreviewConfig = null; // Active kinetic text config when previewing per-char stagger

    this.logicalWidth = 480;
    this.logicalHeight = 320;

    // Interactive stage bounding-box drag state
    this.dragState = null; // { mode: 'move' | 'scale', startX, startY, initPosX, initPosY, initScale, stageW, stageH }
    this.lastElementBounds = null;

    this._initResizeObserver();
    this._initPointerInteractions();
  }

  getArtboardDimensions() {
    if (this.aspectPreset !== 'auto' && STAGE_ASPECT_PRESETS[this.aspectPreset]) {
      return STAGE_ASPECT_PRESETS[this.aspectPreset];
    }
    return {
      width: this.draft?.canvas_config?.width || 1080,
      height: this.draft?.canvas_config?.height || 1920
    };
  }

  _initResizeObserver() {
    if (!this.container || !this.canvas) return;
    const updateSize = () => {
      const rect = this.container.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;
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

  _hitTestHandles(sx, sy) {
    if (!this.lastElementBounds) return null;
    const { drawX, drawY, scaledW, scaledH } = this.lastElementBounds;
    const halfW = scaledW / 2;
    const halfH = scaledH / 2;

    const corners = [
      { x: drawX - halfW, y: drawY - halfH },
      { x: drawX + halfW, y: drawY - halfH },
      { x: drawX - halfW, y: drawY + halfH },
      { x: drawX + halfW, y: drawY + halfH }
    ];

    for (const c of corners) {
      if (Math.hypot(sx - c.x, sy - c.y) <= 10) {
        return 'scale';
      }
    }

    if (
      sx >= drawX - halfW &&
      sx <= drawX + halfW &&
      sy >= drawY - halfH &&
      sy <= drawY + halfH
    ) {
      return 'move';
    }
    return null;
  }

  _initPointerInteractions() {
    if (!this.canvas) return;

    let pointerDownPos = null;
    let hitOnDown = null;

    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      pointerDownPos = { x: sx, y: sy };

      const hit = this._hitTestHandles(sx, sy);
      hitOnDown = hit;
      if (hit && this.selectedSegment && this.lastElementBounds) {
        this.dragState = {
          mode: hit,
          startX: sx,
          startY: sy,
          moved: false,
          initPosX: this.lastElementBounds.posX,
          initPosY: this.lastElementBounds.posY,
          initScale: this.lastElementBounds.scaleX,
          stageW: this.lastElementBounds.stageW,
          stageH: this.lastElementBounds.stageH,
          centerX: this.lastElementBounds.drawX,
          centerY: this.lastElementBounds.drawY
        };
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch (_) {}
        e.preventDefault();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (!this.dragState) {
        const hit = this._hitTestHandles(sx, sy);
        if (hit === 'scale') {
          this.canvas.style.cursor = 'nwse-resize';
        } else if (hit === 'move') {
          this.canvas.style.cursor = 'move';
        } else {
          this.canvas.style.cursor = 'pointer';
        }
        return;
      }

      const dx = sx - this.dragState.startX;
      const dy = sy - this.dragState.startY;
      if (Math.hypot(dx, dy) > 2) {
        this.dragState.moved = true;
      }

      if (this.dragState.mode === 'move') {
        const nextPosX = Math.max(-1.5, Math.min(1.5, this.dragState.initPosX + dx / (this.dragState.stageW / 2)));
        const nextPosY = Math.max(-1.5, Math.min(1.5, this.dragState.initPosY - dy / (this.dragState.stageH / 2)));
        if (typeof this.onTransformInput === 'function') {
          this.onTransformInput({
            mode: 'move',
            posX: Number(nextPosX.toFixed(3)),
            posY: Number(nextPosY.toFixed(3))
          });
        }
      } else if (this.dragState.mode === 'scale') {
        const d0 = Math.max(20, Math.hypot(this.dragState.startX - this.dragState.centerX, this.dragState.startY - this.dragState.centerY));
        const d1 = Math.max(5, Math.hypot(sx - this.dragState.centerX, sy - this.dragState.centerY));
        const nextScale = Math.max(0.05, Math.min(3.5, this.dragState.initScale * (d1 / d0)));
        if (typeof this.onTransformInput === 'function') {
          this.onTransformInput({
            mode: 'scale',
            scale: Number(nextScale.toFixed(3))
          });
        }
      }
    });

    const finishPointer = (e) => {
      const wasDragging = Boolean(this.dragState && this.dragState.moved);
      if (this.dragState) {
        try {
          this.canvas.releasePointerCapture(e.pointerId);
        } catch (_) {}
        this.dragState = null;
      }

      if (!wasDragging && !hitOnDown && pointerDownPos) {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        if (Math.hypot(sx - pointerDownPos.x, sy - pointerDownPos.y) < 4) {
          if (typeof this.onTogglePlay === 'function') {
            this.onTogglePlay();
          }
        }
      }
      pointerDownPos = null;
      hitOnDown = null;
    };

    this.canvas.addEventListener('pointerup', finishPointer);
    this.canvas.addEventListener('pointercancel', finishPointer);
  }

  /**
   * Renders the 2D artboard, safe-zone ticks, crosshair center (0.0, 0.0),
   * and live-interpolated segment(s) at this.playheadMs.
   * Returns telemetry object for Inspector & LED Meter.
   */
  render() {
    if (!this.canvas) return null;
    const width = this.logicalWidth;
    const height = this.logicalHeight;
    if (width < 20 || height < 20) return null;

    const dpr = window.devicePixelRatio || 1;
    const ctx = this.canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);

    // Stage Well Backdrop (#0D0E11)
    ctx.fillStyle = '#0D0E11';
    ctx.fillRect(0, 0, width, height);

    const { width: cw, height: ch } = this.getArtboardDimensions();
    const targetAspect = cw / ch;

    const pad = this.fitMode === 'fill' ? 6 : 16;
    const availW = Math.max(60, width - pad * 2);
    const availH = Math.max(60, height - pad * 2);

    let stageW = availW;
    let stageH = stageW / targetAspect;
    if (stageH > availH) {
      stageH = availH;
      stageW = stageH * targetAspect;
    }
    if (this.fitMode === '100') {
      stageW = Math.min(availW, cw * 0.35);
      stageH = stageW / targetAspect;
    }

    const stageX = (width - stageW) / 2;
    const stageY = (height - stageH) / 2;
    const centerX = stageX + stageW / 2;
    const centerY = stageY + stageH / 2;

    // Artboard Surface
    const stageGrad = ctx.createLinearGradient(stageX, stageY, stageX, stageY + stageH);
    stageGrad.addColorStop(0, '#181B24');
    stageGrad.addColorStop(1, '#101218');
    ctx.fillStyle = stageGrad;
    ctx.fillRect(stageX, stageY, stageW, stageH);

    // Guides: Rule of Thirds, Safe-Zone Ticks & Center Crosshair (0.0, 0.0)
    if (this.showGuides) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i <= 2; i++) {
        const gx = stageX + (stageW * i) / 3;
        const gy = stageY + (stageH * i) / 3;
        ctx.moveTo(gx, stageY);
        ctx.lineTo(gx, stageY + stageH);
        ctx.moveTo(stageX, gy);
        ctx.lineTo(stageX + stageW, gy);
      }
      ctx.stroke();

      // Safe-Zone 90% Ticks
      const safeX = stageX + stageW * 0.06;
      const safeY = stageY + stageH * 0.06;
      const safeW = stageW * 0.88;
      const safeH = stageH * 0.88;
      const tickLen = 6;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.beginPath();
      // Top-left
      ctx.moveTo(safeX, safeY + tickLen); ctx.lineTo(safeX, safeY); ctx.lineTo(safeX + tickLen, safeY);
      // Top-right
      ctx.moveTo(safeX + safeW - tickLen, safeY); ctx.lineTo(safeX + safeW, safeY); ctx.lineTo(safeX + safeW, safeY + tickLen);
      // Bottom-left
      ctx.moveTo(safeX, safeY + safeH - tickLen); ctx.lineTo(safeX, safeY + safeH); ctx.lineTo(safeX + tickLen, safeY + safeH);
      // Bottom-right
      ctx.moveTo(safeX + safeW - tickLen, safeY + safeH); ctx.lineTo(safeX + safeW, safeY + safeH); ctx.lineTo(safeX + safeW, safeY + safeH - tickLen);
      ctx.stroke();

      // Center Crosshair (0.0, 0.0)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.moveTo(centerX - 8, centerY);
      ctx.lineTo(centerX + 8, centerY);
      ctx.moveTo(centerX, centerY - 8);
      ctx.lineTo(centerX, centerY + 8);
      ctx.stroke();
    }

    // Artboard Outer Frame
    ctx.strokeStyle = '#2A2C32';
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(stageX) + 0.5, Math.round(stageY) + 0.5, Math.round(stageW) - 1, Math.round(stageH) - 1);

    let telemetry = null;
    this.lastElementBounds = null;

    // Evaluate and draw active segment
    const seg = this.selectedSegment;
    if (seg) {
      const segStartMs = Number(seg.target_timerange?.startMs ?? 0);
      const segDurMs = Number(seg.target_timerange?.durationMs ?? 1000);
      const localMs = Math.max(0.0, Math.min(segDurMs, this.playheadMs - segStartMs));
      const model = typeof this.getModelForSegment === 'function'
        ? this.getModelForSegment(seg.id)
        : null;

      const evalTf = evaluateSegmentModelAtMs(seg, model, localMs);
      telemetry = {
        ...evalTf,
        localMs,
        segment: seg
      };

      const drawX = centerX + evalTf.posX * (stageW / 2);
      const drawY = centerY - evalTf.posY * (stageH / 2);
      const baseBoxW = seg.trackType === 'text' ? stageW * 0.78 : stageW * 0.76;
      const baseBoxH = seg.trackType === 'text' ? stageH * 0.17 : stageH * 0.68;

      this.lastElementBounds = {
        drawX,
        drawY,
        scaledW: baseBoxW * evalTf.scaleX,
        scaledH: baseBoxH * evalTf.scaleY,
        posX: evalTf.posX,
        posY: evalTf.posY,
        scaleX: evalTf.scaleX,
        stageW,
        stageH
      };

      ctx.save();
      ctx.translate(drawX, drawY);
      ctx.rotate((evalTf.rotation * Math.PI) / 180);
      ctx.scale(evalTf.scaleX, evalTf.scaleY);
      ctx.globalAlpha = Math.max(0.06, Math.min(1.0, evalTf.alpha));

      if (seg.trackType === 'text') {
        // Render Text Layer Card & Crisp Typography (with Per-Character Kinetic Stagger when active)
        const cardGrad = ctx.createLinearGradient(-baseBoxW / 2, -baseBoxH / 2, baseBoxW / 2, baseBoxH / 2);
        cardGrad.addColorStop(0, 'rgba(37, 99, 235, 0.28)');
        cardGrad.addColorStop(1, 'rgba(147, 51, 234, 0.24)');
        ctx.fillStyle = cardGrad;
        ctx.fillRect(-baseBoxW / 2, -baseBoxH / 2, baseBoxW, baseBoxH);

        const textStr = (
          (this.kineticPreviewConfig?.enabled && this.kineticPreviewConfig?.previewText) ||
          seg.textContent ||
          seg.label ||
          'Text Layer'
        ).slice(0, 28);
        ctx.font = '600 12.5px "Inter", -apple-system, sans-serif';
        ctx.textBaseline = 'middle';

        if (this.kineticPreviewConfig && this.kineticPreviewConfig.enabled) {
          const kineticEval = evaluateKineticTextPerCharAtMs(textStr, this.kineticPreviewConfig, localMs);
          const glyphs = kineticEval.glyphStates;
          const charWidths = glyphs.map((g) => ctx.measureText(g.char).width);
          const totalTextW = charWidths.reduce((acc, w) => acc + w, 0);
          let cursorX = -totalTextW / 2;

          for (let i = 0; i < glyphs.length; i++) {
            const g = glyphs[i];
            const cw = charWidths[i];
            const charCenterX = cursorX + cw / 2;
            const charOffsetY = -g.offsetY * (baseBoxH * 1.35);

            ctx.save();
            ctx.translate(charCenterX, charOffsetY);
            ctx.rotate((g.rotation * Math.PI) / 180);
            ctx.scale(g.scale, g.scale);
            ctx.globalAlpha = Math.max(0.0, Math.min(1.0, evalTf.alpha * g.alpha));
            ctx.fillStyle = g.progress < 1.0 && g.progress > 0.0 ? '#FACC15' : '#F3F4F6';
            ctx.textAlign = 'center';
            ctx.fillText(g.char, 0, 0);
            ctx.restore();

            cursorX += cw;
          }
        } else {
          ctx.fillStyle = '#F3F4F6';
          ctx.textAlign = 'center';
          ctx.fillText(textStr, 0, 0);
        }
      } else {
        // Render Video / Media Preview Card
        const cardGrad = ctx.createLinearGradient(-baseBoxW / 2, -baseBoxH / 2, baseBoxW / 2, baseBoxH / 2);
        cardGrad.addColorStop(0, 'rgba(37, 99, 235, 0.24)');
        cardGrad.addColorStop(1, 'rgba(20, 184, 166, 0.18)');
        ctx.fillStyle = cardGrad;
        ctx.fillRect(-baseBoxW / 2, -baseBoxH / 2, baseBoxW, baseBoxH);

        ctx.fillStyle = '#F3F4F6';
        ctx.font = '600 12px "Inter", -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((seg.label || 'Video Clip').slice(0, 26), 0, -8);

        ctx.fillStyle = '#9CA3AF';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillText(`${(evalTf.scaleX * 100).toFixed(1)}%`, 0, 10);
      }

      // Transform Bounding Box (#FACC15) & 4 Corner Scale Handles
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-baseBoxW / 2, -baseBoxH / 2, baseBoxW, baseBoxH);

      const hs = 5.5;
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(-baseBoxW / 2 - hs / 2, -baseBoxH / 2 - hs / 2, hs, hs);
      ctx.fillRect(baseBoxW / 2 - hs / 2, -baseBoxH / 2 - hs / 2, hs, hs);
      ctx.fillRect(-baseBoxW / 2 - hs / 2, baseBoxH / 2 - hs / 2, hs, hs);
      ctx.fillRect(boxHalf(baseBoxW) - hs / 2, boxHalf(baseBoxH) - hs / 2, hs, hs);

      ctx.restore();
    }

    // Translucent Play Emblem when paused
    if (!this.isPlaying) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.arc(centerX, centerY, 21, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      ctx.moveTo(centerX - 5, centerY - 8);
      ctx.lineTo(centerX + 9, centerY);
      ctx.lineTo(centerX - 5, centerY + 8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
    return telemetry;
  }
}

function boxHalf(v) {
  return v / 2;
}
