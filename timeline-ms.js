/**
 * timeline-ms.js
 * Sub-Frame Millisecond Timeline Ruler, Track Lanes, Keyframe Authoring Engine,
 * and Interactive Draggable Diamond Nodes (◆).
 */

import {
  msToUs,
  usToMs,
  generateUpperUUID,
  parseSegmentKeyframesToModel,
  serializeModelToCapCutKeyframes
} from './capcut-parser.js';

export const TIMELINE_LEFT_GUTTER = 16;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function generateAudioWaveformSvg() {
  const heights = [
    4, 8, 12, 6, 14, 18, 9, 15, 7, 5, 11, 16, 13, 6, 9, 17, 12, 8, 14, 19,
    10, 6, 13, 15, 8, 11, 17, 9, 5, 12, 16, 10, 7, 14, 18, 11, 6, 9, 13, 8
  ];
  const bars = heights.map((h, i) => {
    const x = i * 5 + 2;
    const y = 20 - h;
    return `<rect x="${x}" y="${y}" width="2.5" height="${h}" rx="1" fill="#2DD4BF" opacity="0.65" />`;
  }).join('');

  return `
    <svg class="audio-waveform-svg" viewBox="0 0 200 20" preserveAspectRatio="none">
      ${bars}
    </svg>
  `;
}

export class MillisecondTimeline {
  constructor({
    rulerWrapper,
    rulerCanvas,
    playheadCap,
    playheadLine,
    scrollArea,
    tracksContainer,
    zoomRange,
    onScrub = null,
    onSelectSegment = null,
    onSelectKeyframe = null,
    onKeyframesChanged = null
  }) {
    this.rulerWrapper = rulerWrapper;
    this.rulerCanvas = rulerCanvas;
    this.playheadCap = playheadCap;
    this.playheadLine = playheadLine;
    this.scrollArea = scrollArea;
    this.tracksContainer = tracksContainer;
    this.zoomRange = zoomRange;

    this.onScrub = onScrub;
    this.onSelectSegment = onSelectSegment;
    this.onSelectKeyframe = onSelectKeyframe;
    this.onKeyframesChanged = onKeyframesChanged;

    this.draft = null;
    this.selectedSegmentId = null;
    this.activeChannel = 'scale'; // 'scale' | 'posX' | 'posY' | 'rotation' | 'alpha'
    this.selectedKeyframeId = null;
    this.unitMode = 'ms';
    this.zoom = 1.0;
    this.currentTimeMs = 0.0;

    // Map<segmentId, model>
    this.segmentModels = new Map();

    // Drag state for diamond keyframe nodes
    this.draggingDiamond = null; // { segment, channel, kfId, startClientX, origTimeMs, clipWidthPx }

    this._initResizeObserver();
    this._initInteractions();
  }

  setDraft(draft) {
    this.draft = draft;
    this.segmentModels.clear();
    if (draft && Array.isArray(draft.tracks)) {
      for (const track of draft.tracks) {
        if (!Array.isArray(track.segments)) continue;
        for (const seg of track.segments) {
          this.segmentModels.set(seg.id, parseSegmentKeyframesToModel(seg));
        }
      }
    }
    this.selectedKeyframeId = null;
    this.renderLanes();
    this.renderRuler();
    this.updatePlayheadPosition();
  }

  getSegmentModel(segmentId) {
    if (!segmentId) return null;
    return this.segmentModels.get(segmentId) || null;
  }

  syncSegmentModelToCapCut(segment) {
    if (!segment) return;
    const model = this.segmentModels.get(segment.id);
    if (!model) return;
    segment.common_keyframes = serializeModelToCapCutKeyframes(model, segment.common_keyframes);

    let count = 0;
    for (const grp of segment.common_keyframes) {
      if (Array.isArray(grp.keyframe_list)) {
        count += grp.keyframe_list.length;
      }
    }
    segment.keyframeCount = count;
  }

  setSelectedSegment(segmentId) {
    this.selectedSegmentId = segmentId;
    const model = this.getSegmentModel(segmentId);
    const chList = model?.channels?.[this.activeChannel] || [];
    this.selectedKeyframeId = chList[0]?.id || null;
    this.renderLanes();
    this.renderRuler();
    this.updatePlayheadPosition();
  }

  setActiveChannel(channelName) {
    this.activeChannel = channelName || 'scale';
    const model = this.getSegmentModel(this.selectedSegmentId);
    const chList = model?.channels?.[this.activeChannel] || [];
    this.selectedKeyframeId = chList[0]?.id || null;
    this.renderLanes();
  }

  setUnitMode(unitMode) {
    this.unitMode = unitMode === 'us' ? 'us' : 'ms';
    this.renderRuler();
  }

  setCurrentTimeMs(timeMs) {
    const maxMs = this.getTotalDurationMs();
    this.currentTimeMs = Number(Math.max(0.0, Math.min(maxMs, Number(timeMs || 0))).toFixed(3));
    this.updatePlayheadPosition();
    this.renderRuler();
  }

  getTotalDurationMs() {
    const draftDurMs = this.draft?.durationMs || usToMs(this.draft?.durationUs || 0);
    return Math.max(1000.0, draftDurMs);
  }

  getContentWidthPx() {
    const viewW = (this.rulerWrapper?.clientWidth || 900) - TIMELINE_LEFT_GUTTER * 2;
    return Math.max(300, Math.round(viewW * this.zoom));
  }

  getSelectedKeyframeObject() {
    const model = this.getSegmentModel(this.selectedSegmentId);
    if (!model || !this.selectedKeyframeId) return null;
    for (const [chName, list] of Object.entries(model.channels)) {
      if (!Array.isArray(list)) continue;
      const found = list.find((k) => k.id === this.selectedKeyframeId);
      if (found) return { channel: chName, keyframe: found };
    }
    return null;
  }

  /**
   * Inserts a new keyframe or updates an existing keyframe within 1.0 ms of playhead
   */
  addOrUpdateKeyframeAtPlayhead({ segment, channel, value, bezier = [0.18, 0.89, 0.32, 1.28], curveType = 'CubicBezier' }) {
    if (!segment) return null;
    let model = this.getSegmentModel(segment.id);
    if (!model) {
      model = parseSegmentKeyframesToModel(segment);
      this.segmentModels.set(segment.id, model);
    }

    const chName = channel || this.activeChannel || 'scale';
    if (!Array.isArray(model.channels[chName])) {
      model.channels[chName] = [];
    }

    const segStartMs = Number(segment.target_timerange?.startMs ?? usToMs(segment.target_timerange?.startUs || 0));
    const segDurMs = Number(segment.target_timerange?.durationMs ?? usToMs(segment.target_timerange?.durationUs || 1000));
    const localMs = Number(Math.max(0.0, Math.min(segDurMs, this.currentTimeMs - segStartMs)).toFixed(1));

    const list = model.channels[chName];
    const existing = list.find((k) => Math.abs(k.timeMs - localMs) <= 1.0);

    let targetKf;
    if (existing) {
      existing.timeMs = localMs;
      existing.value = Number(Number(value).toFixed(4));
      existing.curveType = curveType || existing.curveType || 'CubicBezier';
      existing.bezier = [...bezier];
      targetKf = existing;
    } else {
      targetKf = {
        id: generateUpperUUID(),
        timeMs: localMs,
        value: Number(Number(value).toFixed(4)),
        curveType: curveType || 'CubicBezier',
        bezier: [...bezier]
      };
      list.push(targetKf);
    }

    list.sort((a, b) => a.timeMs - b.timeMs);
    this.selectedKeyframeId = targetKf.id;
    this.syncSegmentModelToCapCut(segment);
    this.renderLanes();

    if (typeof this.onKeyframesChanged === 'function') {
      this.onKeyframesChanged({ segment, model, keyframe: targetKf, action: existing ? 'updated' : 'added', channel: chName });
    }
    return targetKf;
  }

  /**
   * Updates the active keyframe's bezier curve tuple in state
   */
  updateSelectedKeyframeBezier(segment, bezierTuple) {
    if (!segment) return null;
    const model = this.getSegmentModel(segment.id);
    if (!model) return null;

    let target = this.getSelectedKeyframeObject();
    if (!target) {
      const chList = model.channels[this.activeChannel] || [];
      if (chList.length > 0) {
        target = { channel: this.activeChannel, keyframe: chList[0] };
        this.selectedKeyframeId = chList[0].id;
      }
    }

    if (!target) return null;
    target.keyframe.bezier = [...bezierTuple];
    target.keyframe.curveType = 'CubicBezier';
    this.syncSegmentModelToCapCut(segment);
    return target.keyframe;
  }

  /**
   * Deletes the currently selected keyframe (or keyframe nearest playhead)
   */
  deleteSelectedKeyframe(segment) {
    if (!segment) return null;
    const model = this.getSegmentModel(segment.id);
    if (!model) return null;

    let removed = null;
    let removedChannel = this.activeChannel;

    for (const [chName, list] of Object.entries(model.channels)) {
      if (!Array.isArray(list)) continue;
      const idx = list.findIndex((k) => k.id === this.selectedKeyframeId);
      if (idx !== -1) {
        removed = list.splice(idx, 1)[0];
        removedChannel = chName;
        break;
      }
    }

    // If no keyframe was explicitly selected, delete the one at playhead on activeChannel
    if (!removed && Array.isArray(model.channels[this.activeChannel])) {
      const segStartMs = Number(segment.target_timerange?.startMs ?? 0);
      const localMs = this.currentTimeMs - segStartMs;
      const list = model.channels[this.activeChannel];
      const idx = list.findIndex((k) => Math.abs(k.timeMs - localMs) <= 5.0);
      if (idx !== -1) {
        removed = list.splice(idx, 1)[0];
      }
    }

    if (!removed) return null;

    const remaining = model.channels[removedChannel] || [];
    this.selectedKeyframeId = remaining[0]?.id || null;
    this.syncSegmentModelToCapCut(segment);
    this.renderLanes();

    if (typeof this.onKeyframesChanged === 'function') {
      this.onKeyframesChanged({ segment, model, keyframe: removed, action: 'deleted', channel: removedChannel });
    }
    return removed;
  }

  _initResizeObserver() {
    if (!this.rulerWrapper || !this.rulerCanvas) return;
    const updateSize = () => {
      const rect = this.rulerWrapper.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 10) return;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      if (this.rulerCanvas.width !== Math.round(w * dpr) || this.rulerCanvas.height !== Math.round(h * dpr)) {
        this.rulerCanvas.width = Math.round(w * dpr);
        this.rulerCanvas.height = Math.round(h * dpr);
        this.rulerCanvas.style.width = `${w}px`;
        this.rulerCanvas.style.height = `${h}px`;
      }
      this.renderRuler();
      this.updatePlayheadPosition();
    };

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => updateSize());
      this.resizeObserver.observe(this.rulerWrapper);
    }
    window.addEventListener('resize', updateSize);
    updateSize();
  }

  _initInteractions() {
    let isScrubbing = false;

    const scrubFromClientX = (clientX) => {
      if (!this.rulerWrapper) return;
      const rect = this.rulerWrapper.getBoundingClientRect();
      const localX = clientX - rect.left;
      const scrollLeft = this.scrollArea?.scrollLeft || 0;
      const contentWidthPx = this.getContentWidthPx();
      const totalDurMs = this.getTotalDurationMs();

      const ratio = (localX + scrollLeft - TIMELINE_LEFT_GUTTER) / contentWidthPx;
      const nextMs = Number(Math.max(0.0, Math.min(totalDurMs, ratio * totalDurMs)).toFixed(1));
      this.currentTimeMs = nextMs;
      this.updatePlayheadPosition();
      this.renderRuler();

      if (typeof this.onScrub === 'function') {
        this.onScrub(nextMs);
      }
    };

    if (this.rulerWrapper) {
      this.rulerWrapper.addEventListener('pointerdown', (e) => {
        isScrubbing = true;
        try {
          this.rulerWrapper.setPointerCapture(e.pointerId);
        } catch (_) {}
        scrubFromClientX(e.clientX);
      });

      this.rulerWrapper.addEventListener('pointermove', (e) => {
        if (!isScrubbing) return;
        scrubFromClientX(e.clientX);
      });

      const stopScrub = (e) => {
        if (!isScrubbing) return;
        isScrubbing = false;
        try {
          this.rulerWrapper.releasePointerCapture(e.pointerId);
        } catch (_) {}
      };
      this.rulerWrapper.addEventListener('pointerup', stopScrub);
      this.rulerWrapper.addEventListener('pointercancel', stopScrub);
    }

    // Global pointermove / pointerup for dragging diamond keyframe nodes
    window.addEventListener('pointermove', (e) => {
      if (!this.draggingDiamond) return;
      const { segment, model, kf, startClientX, origTimeMs, clipWidthPx } = this.draggingDiamond;
      const dxPx = e.clientX - startClientX;
      const segDurMs = Number(segment.target_timerange?.durationMs || 1000);
      const deltaMs = (dxPx / Math.max(24, clipWidthPx)) * segDurMs;
      const nextTimeMs = Number(Math.max(0.0, Math.min(segDurMs, origTimeMs + deltaMs)).toFixed(1));

      kf.timeMs = nextTimeMs;
      const chList = model.channels[this.draggingDiamond.channel];
      if (Array.isArray(chList)) {
        chList.sort((a, b) => a.timeMs - b.timeMs);
      }

      this.syncSegmentModelToCapCut(segment);

      // Move playhead along with dragged keyframe for live stage feedback
      const segStartMs = Number(segment.target_timerange?.startMs || 0);
      this.currentTimeMs = Number((segStartMs + nextTimeMs).toFixed(1));
      this.updatePlayheadPosition();
      this.renderRuler();
      this.renderLanes();

      if (typeof this.onScrub === 'function') {
        this.onScrub(this.currentTimeMs);
      }
      if (typeof this.onKeyframesChanged === 'function') {
        this.onKeyframesChanged({
          segment,
          model,
          keyframe: kf,
          action: 'dragged',
          channel: this.draggingDiamond.channel
        });
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.draggingDiamond) {
        this.draggingDiamond = null;
      }
    });

    if (this.scrollArea) {
      this.scrollArea.addEventListener('scroll', () => {
        this.renderRuler();
        this.updatePlayheadPosition();
      });
    }

    if (this.zoomRange) {
      this.zoomRange.addEventListener('input', () => {
        this.zoom = parseFloat(this.zoomRange.value) || 1.0;
        this.renderLanes();
        this.renderRuler();
        this.updatePlayheadPosition();
      });
    }
  }

  updatePlayheadPosition() {
    const totalDurMs = this.getTotalDurationMs();
    const contentWidthPx = this.getContentWidthPx();
    const scrollLeft = this.scrollArea?.scrollLeft || 0;
    const msPerPx = totalDurMs / contentWidthPx;

    const playheadX = Math.round(TIMELINE_LEFT_GUTTER + this.currentTimeMs / msPerPx - scrollLeft);
    if (this.playheadLine) {
      this.playheadLine.style.left = `${playheadX}px`;
    }
    if (this.playheadCap) {
      this.playheadCap.style.left = `${playheadX}px`;
    }
  }

  renderRuler() {
    if (!this.rulerCanvas || !this.rulerWrapper) return;
    const rect = this.rulerWrapper.getBoundingClientRect();
    const width = Math.floor(rect.width);
    const height = Math.floor(rect.height);
    if (width < 20 || height < 10) return;

    const dpr = window.devicePixelRatio || 1;
    const ctx = this.rulerCanvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#15161A';
    ctx.fillRect(0, 0, width, height);

    const totalDurMs = this.getTotalDurationMs();
    const contentWidthPx = this.getContentWidthPx();
    const scrollLeft = this.scrollArea?.scrollLeft || 0;
    const msPerPx = totalDurMs / contentWidthPx;

    const targetSpacingPx = 110;
    const rawStepMs = msPerPx * targetSpacingPx;
    const niceStepsMs = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000];
    let majorStepMs = niceStepsMs[niceStepsMs.length - 1];
    for (const s of niceStepsMs) {
      if (s >= rawStepMs) {
        majorStepMs = s;
        break;
      }
    }
    const minorStepMs = majorStepMs / 10;

    const startMs = Math.max(0, Math.floor(((scrollLeft - TIMELINE_LEFT_GUTTER) * msPerPx) / minorStepMs) * minorStepMs);
    const endMs = (scrollLeft + width) * msPerPx;

    ctx.strokeStyle = '#383B44';
    ctx.fillStyle = '#9CA3AF';
    ctx.font = '10px "Inter", -apple-system, sans-serif';

    for (let ms = startMs; ms <= endMs; ms += minorStepMs) {
      const x = Math.round(TIMELINE_LEFT_GUTTER + ms / msPerPx - scrollLeft) + 0.5;
      if (x < 0 || x > width) continue;

      const isMajor = Math.abs(ms % majorStepMs) < 0.01 || Math.abs((ms % majorStepMs) - majorStepMs) < 0.01;
      const isHalf = Math.abs(ms % (majorStepMs / 2)) < 0.01;

      ctx.beginPath();
      if (isMajor) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 7);
        ctx.stroke();

        let label;
        if (this.unitMode === 'us') {
          label = `${msToUs(ms)}us`;
        } else if (majorStepMs >= 1000) {
          label = `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s`;
        } else {
          label = `${Math.round(ms)}ms`;
        }
        ctx.fillText(label, x - 6, 18);
      } else if (isHalf) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 5);
        ctx.stroke();
      } else {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 3);
        ctx.stroke();
      }
    }

    // Purple Active-Range Bars underneath the ruler ticks
    if (this.draft && Array.isArray(this.draft.tracks)) {
      ctx.fillStyle = '#9333EA';
      for (const track of this.draft.tracks) {
        if (track.type === 'audio' || !Array.isArray(track.segments)) continue;
        for (const seg of track.segments) {
          const sx = TIMELINE_LEFT_GUTTER + seg.target_timerange.startMs / msPerPx - scrollLeft;
          const sw = Math.max(4, seg.target_timerange.durationMs / msPerPx - 3);
          if (sx + sw < 0 || sx > width) continue;
          ctx.fillRect(sx, height - 3, sw, 2);
        }
      }
    }

    ctx.restore();
  }

  _collectSegmentKeyframeNodes(seg) {
    const model = this.getSegmentModel(seg.id);
    if (!model || !model.channels) return [];
    const nodes = [];
    // Prioritize activeChannel nodes, then include other authored channels
    const order = [this.activeChannel, 'scale', 'posX', 'posY', 'rotation', 'alpha'];
    const seenIds = new Set();

    for (const chName of order) {
      const list = model.channels[chName];
      if (!Array.isArray(list)) continue;
      for (const kf of list) {
        if (seenIds.has(kf.id)) continue;
        seenIds.add(kf.id);
        nodes.push({ channel: chName, kf });
      }
    }
    return nodes;
  }

  renderLanes() {
    if (!this.tracksContainer) return;
    if (!this.draft || !Array.isArray(this.draft.tracks)) {
      this.tracksContainer.innerHTML = '';
      return;
    }

    const totalDurMs = this.getTotalDurationMs();
    const contentWidthPx = this.getContentWidthPx();
    const totalRowWidth = contentWidthPx + TIMELINE_LEFT_GUTTER * 2;

    const allSegs = [];
    for (const t of this.draft.tracks) {
      if (Array.isArray(t.segments)) allSegs.push(...t.segments);
    }

    // 1. Top Keyframe / Effect Purple Pill Lane with Draggable Diamond Nodes (◆)
    const effectSegs = allSegs.filter(
      (s) => s.keyframeCount > 0 || s.id === this.selectedSegmentId
    );

    const effectPillsHtml = effectSegs.map((seg) => {
      const leftPx = TIMELINE_LEFT_GUTTER + (seg.target_timerange.startMs / totalDurMs) * contentWidthPx;
      const widthPx = Math.max(95, (seg.target_timerange.durationMs / totalDurMs) * contentWidthPx);
      const nodes = this._collectSegmentKeyframeNodes(seg);
      const label = seg.keyframeCount > 0
        ? `CubicBezier Keyframes (${seg.keyframeCount})`
        : `Ready for Keyframes`;

      const diamondsHtml = nodes.map(({ channel, kf }) => {
        const relPct = seg.target_timerange.durationMs > 0
          ? Math.max(4, Math.min(96, (kf.timeMs / seg.target_timerange.durationMs) * 100))
          : 10;
        const isSel = kf.id === this.selectedKeyframeId;
        return `
          <span
            role="button"
            tabindex="0"
            class="tl-kf-diamond ${isSel ? 'selected' : ''}"
            data-kf-node-id="${escapeHtml(kf.id)}"
            data-kf-seg-id="${escapeHtml(seg.id)}"
            data-kf-channel="${escapeHtml(channel)}"
            style="left: ${relPct}%;"
            title="[${escapeHtml(channel.toUpperCase())}] ${kf.timeMs.toFixed(1)}ms = ${kf.value} (Drag to adjust sub-frame timing)"
          >◆</span>
        `;
      }).join('');

      return `
        <div
          data-tl-seg-id="${escapeHtml(seg.id)}"
          class="tl-effect-pill"
          style="left: ${leftPx}px; width: ${widthPx}px; cursor: pointer;"
          title="Cubic-Bezier keyframes on ${escapeHtml(seg.label)}"
        >
          <span style="color: #FACC15; font-size: 10px; pointer-events: none;">◆</span>
          <span style="overflow: hidden; text-overflow: ellipsis; pointer-events: none; opacity: ${nodes.length > 0 ? '0.45' : '0.95'};">
            ${escapeHtml(label)}
          </span>
          ${diamondsHtml}
        </div>
      `;
    }).join('');

    const lanesHtml = [];
    lanesHtml.push(`
      <div class="tl-lane" style="height: 26px; width: ${totalRowWidth}px;">
        ${effectPillsHtml}
      </div>
    `);

    // 2. Video, Text, and Audio Track Lanes
    for (const track of this.draft.tracks) {
      const isAudio = track.type === 'audio';

      const clipsHtml = (track.segments || []).map((seg) => {
        const leftPx = TIMELINE_LEFT_GUTTER + (seg.target_timerange.startMs / totalDurMs) * contentWidthPx;
        const widthPx = Math.max(24, (seg.target_timerange.durationMs / totalDurMs) * contentWidthPx - 2);
        const isSelected = seg.id === this.selectedSegmentId;

        if (isAudio) {
          return `
            <button
              type="button"
              data-tl-seg-id="${escapeHtml(seg.id)}"
              class="tl-audio-card ${isSelected ? 'selected' : ''}"
              style="left: ${leftPx}px; width: ${widthPx}px;"
              title="${escapeHtml(seg.label)} (${seg.target_timerange.durationMs}ms)"
            >
              <div style="display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 500; overflow: hidden;">
                <span style="width: 15px; height: 15px; border-radius: 3px; background: #0F766E; display: inline-flex; align-items: center; justify-content: center; font-size: 9.5px; flex-shrink: 0;">♪</span>
                <span style="overflow: hidden; text-overflow: ellipsis;">${escapeHtml(seg.label)}</span>
              </div>
              ${generateAudioWaveformSvg()}
            </button>
          `;
        }

        const nodes = this._collectSegmentKeyframeNodes(seg);
        const kfNodesHtml = nodes.map(({ channel, kf }) => {
          const relPct = seg.target_timerange.durationMs > 0
            ? Math.max(6, Math.min(94, (kf.timeMs / seg.target_timerange.durationMs) * 100))
            : 15;
          const isSel = kf.id === this.selectedKeyframeId;
          return `
            <span
              role="button"
              tabindex="0"
              class="tl-clip-kf-node ${isSel ? 'selected' : ''}"
              data-kf-node-id="${escapeHtml(kf.id)}"
              data-kf-seg-id="${escapeHtml(seg.id)}"
              data-kf-channel="${escapeHtml(channel)}"
              style="left: ${relPct}%;"
              title="[${escapeHtml(channel.toUpperCase())}] ${kf.timeMs.toFixed(1)}ms (${msToUs(kf.timeMs)}us) | Val: ${kf.value}"
            >◆</span>
          `;
        }).join('');

        const kfLineHtml = (nodes.length > 0 || isSelected) ? `<div class="tl-kf-line"></div>` : '';
        const thumbBg = track.type === 'text' ? '#3B2654' : '#1E293B';
        const badgeGlyph = track.type === 'text' ? 'T' : '▣';

        return `
          <div
            role="button"
            tabindex="0"
            data-tl-seg-id="${escapeHtml(seg.id)}"
            class="tl-clip-card ${isSelected ? 'selected' : ''}"
            style="left: ${leftPx}px; width: ${widthPx}px;"
            title="${escapeHtml(seg.label)} | Start: ${seg.target_timerange.startMs}ms | Dur: ${seg.target_timerange.durationMs}ms"
          >
            <div class="tl-trim-handle tl-trim-handle-left"><span class="tl-trim-grip"></span></div>
            <div class="tl-trim-handle tl-trim-handle-right"><span class="tl-trim-grip"></span></div>

            <span style="width: 22px; height: 18px; border-radius: 4px; background: ${thumbBg}; border: 1px solid rgba(255,255,255,0.15); display: inline-flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 600; color: #F3F4F6; flex-shrink: 0; pointer-events: none;">
              ${badgeGlyph}
            </span>

            <span style="font-size: 11.5px; font-weight: 500; color: #F3F4F6; overflow: hidden; text-overflow: ellipsis; padding-bottom: 2px; pointer-events: none;">
              ${escapeHtml(seg.label)}
            </span>

            ${kfLineHtml}
            ${kfNodesHtml}
          </div>
        `;
      }).join('');

      lanesHtml.push(`
        <div class="tl-lane" style="height: 37px; width: ${totalRowWidth}px;">
          ${clipsHtml}
        </div>
      `);
    }

    this.tracksContainer.innerHTML = lanesHtml.join('');

    // Wire segment selection clicks
    this.tracksContainer.querySelectorAll('[data-tl-seg-id]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-kf-node-id]')) return;
        const segId = el.getAttribute('data-tl-seg-id');
        if (typeof this.onSelectSegment === 'function') {
          this.onSelectSegment(segId, true);
        }
      });
    });

    // Wire interactive diamond node selection & horizontal dragging
    this.tracksContainer.querySelectorAll('[data-kf-node-id]').forEach((nodeEl) => {
      nodeEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();

        const kfId = nodeEl.getAttribute('data-kf-node-id');
        const segId = nodeEl.getAttribute('data-kf-seg-id');
        const channel = nodeEl.getAttribute('data-kf-channel') || 'scale';

        if (segId !== this.selectedSegmentId && typeof this.onSelectSegment === 'function') {
          this.onSelectSegment(segId, false);
        }

        this.selectedKeyframeId = kfId;
        this.activeChannel = channel;

        const seg = allSegs.find((s) => s.id === segId);
        const model = this.getSegmentModel(segId);
        const chList = model?.channels?.[channel] || [];
        const kf = chList.find((k) => k.id === kfId);

        if (seg && kf) {
          const clipEl = nodeEl.closest('.tl-clip-card, .tl-effect-pill');
          const clipWidthPx = clipEl ? clipEl.getBoundingClientRect().width : 120;

          this.draggingDiamond = {
            segment: seg,
            model,
            channel,
            kf,
            startClientX: e.clientX,
            origTimeMs: kf.timeMs,
            clipWidthPx
          };

          const segStartMs = Number(seg.target_timerange?.startMs || 0);
          this.currentTimeMs = Number((segStartMs + kf.timeMs).toFixed(1));
          this.updatePlayheadPosition();
          this.renderRuler();
          this.renderLanes();

          if (typeof this.onSelectKeyframe === 'function') {
            this.onSelectKeyframe({ segment: seg, channel, keyframe: kf });
          }
        }
      });
    });
  }
}
