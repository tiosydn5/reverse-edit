import { BezierGraphEditor, BEZIER_PRESETS } from './bezier-editor.js';
import { MillisecondTimeline } from './timeline-ms.js';
import { MographCanvasStage } from './canvas-stage.js';
import {
  DEFAULT_SAMPLE_AM_XML,
  transpileAlightMotionXML
} from './am-xml-parser.js';
import {
  DEFAULT_KINETIC_CONFIG,
  generateKineticTextKeyframes
} from './kinetic-text.js';
import {
  msToUs,
  usToMs,
  formatTimecodeMs,
  serializeModelToCapCutKeyframes,
  buildSubframePopInKeyframes,
  apiScanDrafts,
  apiLoadDraft,
  apiCreateBackup,
  apiRestoreBackup,
  apiInjectKeyframes,
  apiInjectKineticText
} from './capcut-parser.js';

const TOTAL_METER_LEDS = 26;

const state = {
  rootPath: '',
  drafts: [],
  activeDraft: null,
  selectedSegmentId: null,
  drawerTab: 'media',     // 'media' | 'bezier' | 'amxml' | 'inspector'
  clipFilter: 'all',      // 'all' | 'video' | 'text' | 'audio'
  unitMode: 'ms',         // 'ms' | 'us'
  activeChannel: 'scale', // 'scale' | 'posX' | 'posY' | 'rotation' | 'alpha'
  playheadMs: 0.0,
  isPlaying: false,
  lastFrameTime: 0,
  activeBezier: [...BEZIER_PRESETS.overshoot],
  kineticSplitMode: 'chars', // 'chars' | 'words'
  toastTimer: null
};

const dom = {
  // Row 1: Top Menubar & Collapsible Root Bar
  btnFolderSwitcher: document.getElementById('btn-folder-switcher'),
  topDraftTitle: document.getElementById('top-draft-title'),
  topDraftSubtitle: document.getElementById('top-draft-subtitle'),
  topBackupBadge: document.getElementById('top-backup-badge'),
  topBackupText: document.getElementById('top-backup-text'),
  btnTopOptions: document.getElementById('btn-top-options'),
  projectRootBar: document.getElementById('project-root-bar'),
  rootPathInput: document.getElementById('root-path-input'),
  btnScan: document.getElementById('btn-scan'),
  btnUnitToggle: document.getElementById('btn-unit-toggle'),

  // Row 2 Left: Stage Viewer & Transport
  btnStageGuides: document.getElementById('btn-stage-guides'),
  stageClipTitle: document.getElementById('stage-clip-title'),
  stageAspectSelect: document.getElementById('stage-aspect-select'),
  stageAspectAutoOpt: document.getElementById('stage-aspect-auto-opt'),
  btnStageToolTransform: document.getElementById('btn-stage-tool-transform'),
  btnStageToolCurve: document.getElementById('btn-stage-tool-curve'),
  btnStageToolColor: document.getElementById('btn-stage-tool-color'),
  stageCanvasContainer: document.getElementById('stage-canvas-container'),
  stageCanvas: document.getElementById('stage-canvas'),
  btnStepBack: document.getElementById('btn-step-back'),
  transportTimecode: document.getElementById('transport-timecode'),
  btnStepFwd: document.getElementById('btn-step-fwd'),
  btnJumpStart: document.getElementById('btn-jump-start'),
  btnStop: document.getElementById('btn-stop'),
  btnPlayToggle: document.getElementById('btn-play-toggle'),
  iconPlayTriangle: document.getElementById('icon-play-triangle'),
  btnJumpEnd: document.getElementById('btn-jump-end'),
  stageFitSelect: document.getElementById('stage-fit-select'),
  btnStageExpand: document.getElementById('btn-stage-expand'),

  // Row 2 Right: Multi-View Drawer
  btnFilterType: document.getElementById('btn-filter-type'),
  btnRefreshDrafts: document.getElementById('btn-refresh-drafts'),
  drawerPaneMedia: document.getElementById('drawer-pane-media'),
  drawerPaneBezier: document.getElementById('drawer-pane-bezier'),
  drawerPaneAmxml: document.getElementById('drawer-pane-amxml'),
  drawerPaneInspector: document.getElementById('drawer-pane-inspector'),
  draftsPillsContainer: document.getElementById('drafts-pills-container'),
  mediaClipsGrid: document.getElementById('media-clips-grid'),

  bezierReadoutBadge: document.getElementById('bezier-readout-badge'),
  bezierCanvasContainer: document.getElementById('bezier-canvas-container'),
  bezierCanvas: document.getElementById('bezier-canvas'),
  bezierP1Readout: document.getElementById('bezier-p1-readout'),
  bezierP2Readout: document.getElementById('bezier-p2-readout'),
  bezierInputX1: document.getElementById('bezier-input-x1'),
  bezierInputY1: document.getElementById('bezier-input-y1'),
  bezierInputX2: document.getElementById('bezier-input-x2'),
  bezierInputY2: document.getElementById('bezier-input-y2'),

  // Fase 3: AM XML Transpiler & Kinetic Typography Controls
  btnLoadSampleAm: document.getElementById('btn-load-sample-am'),
  amXmlDropzone: document.getElementById('am-xml-dropzone'),
  amDropzoneLabel: document.getElementById('am-dropzone-label'),
  amXmlFileInput: document.getElementById('am-xml-file-input'),
  amXmlTextarea: document.getElementById('am-xml-textarea'),
  amParsedSummary: document.getElementById('am-parsed-summary'),
  btnApplyAmPreset: document.getElementById('btn-apply-am-preset'),
  kineticCharBadge: document.getElementById('kinetic-char-badge'),
  kineticStaggerInput: document.getElementById('kinetic-stagger-input'),
  kineticDurationInput: document.getElementById('kinetic-duration-input'),
  kineticStyleSelect: document.getElementById('kinetic-style-select'),
  btnApplyKineticText: document.getElementById('btn-apply-kinetic-text'),

  telemetrySegType: document.getElementById('telemetry-seg-type'),
  telemetryPos: document.getElementById('telemetry-pos'),
  telemetryScale: document.getElementById('telemetry-scale'),
  telemetryRot: document.getElementById('telemetry-rot'),
  telemetryAlpha: document.getElementById('telemetry-alpha'),
  kfTableSummary: document.getElementById('kf-table-summary'),
  kfBreakdownTbody: document.getElementById('kf-breakdown-tbody'),
  inspectorSegId: document.getElementById('inspector-seg-id'),
  keyframeJsonInspector: document.getElementById('keyframe-json-inspector'),

  drawerKfCount: document.getElementById('drawer-kf-count'),
  drawerItemsSummary: document.getElementById('drawer-items-summary'),
  btnDrawerRestore: document.getElementById('btn-drawer-restore'),

  // Row 3: Mid-Screen Contextual Action Bar & Keyframe Authoring
  btnCycleClip: document.getElementById('btn-cycle-clip'),
  btnOpenVelocity: document.getElementById('btn-open-velocity'),
  btnPreviewPopin: document.getElementById('btn-preview-popin'),
  btnImportAmxml: document.getElementById('btn-import-amxml'),
  kfChannelSelect: document.getElementById('kf-channel-select'),
  kfValueInput: document.getElementById('kf-value-input'),
  btnAddKf: document.getElementById('btn-add-kf'),
  btnDeleteKf: document.getElementById('btn-delete-kf'),
  btnBackupNow: document.getElementById('btn-backup-now'),
  btnRestoreOrig: document.getElementById('btn-restore-orig'),
  btnTestInject: document.getElementById('btn-test-inject'),

  // Row 4: Millisecond Timeline & Right Meter
  timelineMainArea: document.getElementById('timeline-main-area'),
  timelineRulerWrapper: document.getElementById('timeline-ruler-wrapper'),
  timelineRulerCanvas: document.getElementById('timeline-ruler-canvas'),
  timelinePlayheadCap: document.getElementById('timeline-playhead-cap'),
  timelinePlayheadLine: document.getElementById('timeline-playhead-line'),
  timelineScrollArea: document.getElementById('timeline-scroll-area'),
  timelineTracksContainer: document.getElementById('timeline-tracks-container'),
  velocityMeterLeft: document.getElementById('velocity-meter-leds-left'),
  velocityMeterRight: document.getElementById('velocity-meter-leds-right'),

  // Row 5: Bottom Mode Dock & Toast
  btnDockHome: document.getElementById('btn-dock-home'),
  btnDockSettings: document.getElementById('btn-dock-settings'),
  statusIndicatorDot: document.getElementById('status-indicator-dot'),
  studioLogMessage: document.getElementById('studio-log-message'),
  timelineZoomRange: document.getElementById('timeline-zoom-range'),
  btnHistoryLog: document.getElementById('btn-history-log'),
  btnUndoLast: document.getElementById('btn-undo-last'),
  btnRedoInject: document.getElementById('btn-redo-inject'),

  injectionToast: document.getElementById('injection-toast'),
  injectionToastTitle: document.getElementById('injection-toast-title'),
  injectionToastDetail: document.getElementById('injection-toast-detail')
};

let bezierEditor = null;
let timeline = null;
let stage = null;

/* ============================================================================
 * HELPERS, STATUS LOGGING & CONFIRMATION TOAST
 * ========================================================================== */

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function logStatus(level, message) {
  if (dom.studioLogMessage) {
    dom.studioLogMessage.textContent = message;
  }
  if (!dom.statusIndicatorDot) return;
  if (level === 'error') {
    dom.statusIndicatorDot.style.backgroundColor = '#EF4444';
  } else if (level === 'action' || level === 'warn') {
    dom.statusIndicatorDot.style.backgroundColor = '#FACC15';
  } else {
    dom.statusIndicatorDot.style.backgroundColor = '#22C55E';
  }
}

function showInjectionToast(title, detail) {
  if (!dom.injectionToast) return;
  if (dom.injectionToastTitle) dom.injectionToastTitle.textContent = title;
  if (dom.injectionToastDetail) dom.injectionToastDetail.textContent = detail;
  dom.injectionToast.classList.remove('hidden');

  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    dom.injectionToast?.classList.add('hidden');
  }, 4500);
}

function getAllSegmentsFlat(draft = state.activeDraft) {
  if (!draft || !Array.isArray(draft.tracks)) return [];
  const all = [];
  for (const track of draft.tracks) {
    if (!Array.isArray(track.segments)) continue;
    for (const seg of track.segments) {
      all.push(seg);
    }
  }
  return all;
}

function getSelectedSegment() {
  if (!state.activeDraft || !state.selectedSegmentId) return null;
  for (const track of state.activeDraft.tracks) {
    if (!Array.isArray(track.segments)) continue;
    for (const seg of track.segments) {
      if (seg.id === state.selectedSegmentId) return seg;
    }
  }
  return null;
}

function formatClipDurationBadge(durationUs) {
  if (state.unitMode === 'us') {
    return `${Math.round(durationUs)} us`;
  }
  const sec = (Number(durationUs || 0) / 1000000).toFixed(2);
  const ms = Math.round(Number(durationUs || 0) / 1000);
  return `${sec}s (${ms}ms)`;
}

/* ============================================================================
 * RIGHT VERTICAL VELOCITY / SIGNAL LED METER
 * ========================================================================== */

function initVelocityMeter() {
  if (!dom.velocityMeterLeft || !dom.velocityMeterRight) return;
  const makeCol = () => {
    const parts = [];
    for (let i = 0; i < TOTAL_METER_LEDS; i++) {
      parts.push(`<div class="meter-led" data-led-idx="${i}"></div>`);
    }
    return parts.join('');
  };
  dom.velocityMeterLeft.innerHTML = makeCol();
  dom.velocityMeterRight.innerHTML = makeCol();
}

function updateVelocityMeter(levelNormalized = 0.2) {
  if (!dom.velocityMeterLeft || !dom.velocityMeterRight) return;
  const clamped = Math.max(0.06, Math.min(1.0, Number(levelNormalized || 0)));
  const activeCountLeft = Math.round(clamped * TOTAL_METER_LEDS);
  const activeCountRight = Math.max(1, Math.round((clamped * 0.92) * TOTAL_METER_LEDS));

  const updateCol = (container, activeFromBottom) => {
    const leds = container.querySelectorAll('.meter-led');
    leds.forEach((led, idxFromTop) => {
      const idxFromBottom = TOTAL_METER_LEDS - 1 - idxFromTop;
      led.className = 'meter-led';
      if (idxFromBottom < activeFromBottom) {
        if (idxFromTop < 5) {
          led.classList.add('on-red');
        } else if (idxFromTop < 12) {
          led.classList.add('on-yellow');
        } else {
          led.classList.add('on-green');
        }
      }
    });
  };

  updateCol(dom.velocityMeterLeft, activeCountLeft);
  updateCol(dom.velocityMeterRight, activeCountRight);
}

/* ============================================================================
 * RIGHT DRAWER & BOTTOM DOCK TAB SWITCHING (ALL 5 MODES)
 * ========================================================================== */

function switchDrawerTab(tabName) {
  const normalizedTab = tabName === 'json' ? 'inspector' : tabName;
  state.drawerTab = normalizedTab;

  document.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
    const t = btn.getAttribute('data-drawer-tab');
    const isActive = t === normalizedTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  document.querySelectorAll('[data-dock-mode]').forEach((btn) => {
    const m = btn.getAttribute('data-dock-mode');
    const isActive = m === tabName || (tabName === 'inspector' && m === 'inspector');
    btn.classList.toggle('active', isActive);
  });

  dom.drawerPaneMedia?.classList.toggle('hidden', normalizedTab !== 'media');
  dom.drawerPaneBezier?.classList.toggle('hidden', normalizedTab !== 'bezier');
  dom.drawerPaneAmxml?.classList.toggle('hidden', normalizedTab !== 'amxml');
  dom.drawerPaneInspector?.classList.toggle('hidden', normalizedTab !== 'inspector');

  if (normalizedTab === 'bezier' && bezierEditor) {
    requestAnimationFrame(() => bezierEditor.render());
  }
  if (normalizedTab === 'amxml') {
    previewAMXmlSummary();
  }
  if (tabName === 'json' && dom.keyframeJsonInspector) {
    requestAnimationFrame(() => dom.keyframeJsonInspector.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }
}

/* ============================================================================
 * HEADER, FOOTER & INSPECTOR UPDATES
 * ========================================================================== */

function updateHeaderAndFooterState() {
  const draft = state.activeDraft;
  const seg = getSelectedSegment();

  if (dom.btnUnitToggle) {
    dom.btnUnitToggle.textContent = state.unitMode === 'ms' ? 'ms (Milliseconds)' : 'us (Microseconds)';
  }

  if (!draft) {
    if (dom.topDraftTitle) dom.topDraftTitle.textContent = 'Draft: None';
    if (dom.topBackupText) dom.topBackupText.textContent = 'Unprotected';
    if (dom.topBackupBadge) dom.topBackupBadge.classList.add('unprotected');
    if (dom.stageClipTitle) dom.stageClipTitle.textContent = 'Timeline 1 - No Draft Loaded';
    if (dom.stageAspectAutoOpt) dom.stageAspectAutoOpt.textContent = 'Auto (1080x1920 || 30 fps)';
    if (dom.drawerKfCount) dom.drawerKfCount.textContent = 'Markers (0 KF)';
    if (dom.drawerItemsSummary) dom.drawerItemsSummary.textContent = '0 Items || Unprotected';
    if (dom.btnBackupNow) dom.btnBackupNow.disabled = true;
    if (dom.btnRestoreOrig) dom.btnRestoreOrig.disabled = true;
    if (dom.btnDrawerRestore) dom.btnDrawerRestore.disabled = true;
    if (dom.btnTestInject) dom.btnTestInject.disabled = true;
    return;
  }

  if (dom.topDraftTitle) {
    dom.topDraftTitle.textContent = `Draft: ${draft.draftName}`;
  }

  const allSegs = getAllSegmentsFlat(draft);
  const cw = draft.canvas_config?.width || 1080;
  const ch = draft.canvas_config?.height || 1920;
  const fps = draft.fps || 30;

  if (dom.stageAspectAutoOpt) {
    dom.stageAspectAutoOpt.textContent = `Auto (${cw}x${ch} || ${fps} fps)`;
  }

  if (dom.stageClipTitle) {
    dom.stageClipTitle.textContent = seg
      ? `Timeline 1 - ${seg.label}`
      : `Timeline 1 - ${draft.draftName}`;
  }

  if (dom.drawerKfCount) {
    dom.drawerKfCount.textContent = `Markers (${seg ? seg.keyframeCount : 0} KF)`;
  }

  const bakStateLabel = draft.hasOrigBak ? 'ORIG_BAK' : 'Unprotected';
  if (dom.drawerItemsSummary) {
    dom.drawerItemsSummary.textContent = `${allSegs.length} Items || ${bakStateLabel}`;
  }

  if (dom.topBackupBadge && dom.topBackupText) {
    if (draft.hasOrigBak) {
      dom.topBackupText.textContent = 'Cloud/Local Protected';
      dom.topBackupBadge.classList.remove('unprotected');
    } else {
      dom.topBackupText.textContent = 'Unprotected (Click to Backup)';
      dom.topBackupBadge.classList.add('unprotected');
    }
  }

  if (dom.btnBackupNow) dom.btnBackupNow.disabled = false;
  if (dom.btnRestoreOrig) dom.btnRestoreOrig.disabled = !draft.hasOrigBak;
  if (dom.btnDrawerRestore) dom.btnDrawerRestore.disabled = !draft.hasOrigBak;
  if (dom.btnTestInject) dom.btnTestInject.disabled = !seg;
}

function renderDraftsAndClipsBin() {
  if (!dom.draftsPillsContainer || !dom.mediaClipsGrid) return;

  if (state.drafts.length === 0) {
    dom.draftsPillsContainer.innerHTML = `<span class="actionbar-label">No drafts found</span>`;
  } else {
    dom.draftsPillsContainer.innerHTML = state.drafts.map((d) => {
      const isActive = state.activeDraft && state.activeDraft.folder === d.folder;
      const dotColor = d.hasOrigBak ? '#22C55E' : '#FACC15';
      return `
        <button
          type="button"
          data-draft-folder="${escapeHtml(d.folder)}"
          class="nle-pill ${isActive ? 'active' : ''}"
          style="height: 24px; padding: 0 9px; font-size: 11px;"
          title="Load Draft ${escapeHtml(d.draftName)} (${d.segmentCount} clips)"
        >
          <span style="width: 6px; height: 6px; border-radius: 9999px; background-color: ${dotColor}; flex-shrink: 0;"></span>
          <span>${escapeHtml(d.draftName)}</span>
          <span class="mono-num" style="color: #9CA3AF; font-size: 10px;">${d.segmentCount}</span>
        </button>
      `;
    }).join('');

    dom.draftsPillsContainer.querySelectorAll('[data-draft-folder]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const folder = btn.getAttribute('data-draft-folder');
        loadDraft(folder);
      });
    });
  }

  const draft = state.activeDraft;
  if (!draft) {
    dom.mediaClipsGrid.innerHTML = `
      <div class="actionbar-label" style="grid-column: 1 / -1; padding: 16px; text-align: center;">
        Select a CapCut draft above to browse its video, text, and audio clips.
      </div>
    `;
    return;
  }

  const allSegs = getAllSegmentsFlat(draft).filter((seg) => {
    if (state.clipFilter === 'all') return true;
    return seg.trackType === state.clipFilter;
  });

  if (allSegs.length === 0) {
    dom.mediaClipsGrid.innerHTML = `
      <div class="actionbar-label" style="grid-column: 1 / -1; padding: 16px; text-align: center;">
        No ${escapeHtml(state.clipFilter)} clips in Draft "${escapeHtml(draft.draftName)}".
      </div>
    `;
    return;
  }

  dom.mediaClipsGrid.innerHTML = allSegs.map((seg, idx) => {
    const isSelected = seg.id === state.selectedSegmentId;
    const durBadge = state.unitMode === 'us'
      ? `${Math.round(seg.target_timerange.durationUs)}us`
      : `${(seg.target_timerange.durationMs / 1000).toFixed(2)}s`;

    let thumbBg = 'linear-gradient(135deg, #1E293B 0%, #0F172A 100%)';
    let centerVisual = '';
    let typeIcon = '';

    if (seg.trackType === 'video') {
      const hue = (idx * 37 + 205) % 360;
      thumbBg = `linear-gradient(135deg, hsl(${hue}, 38%, 22%) 0%, hsl(${(hue + 25) % 360}, 45%, 13%) 100%)`;
      centerVisual = `
        <svg width="20" height="20" style="width: 20px; height: 20px; opacity: 0.78;" viewBox="0 0 24 24" fill="none" stroke="#93C5FD" stroke-width="1.6">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M10 9.5l5 2.5-5 2.5v-5z" fill="#93C5FD" />
        </svg>
      `;
      typeIcon = `<span style="font-size: 9.5px; padding: 1px 4px; border-radius: 3px; background: rgba(0,0,0,0.55); color: #93C5FD;">VID</span>`;
    } else if (seg.trackType === 'text') {
      thumbBg = 'linear-gradient(135deg, #2E1F47 0%, #161426 100%)';
      centerVisual = `
        <span style="padding: 0 8px; font-size: 10.5px; font-weight: 500; color: #F3F4F6; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%;">
          "${escapeHtml(seg.label.slice(0, 22))}"
        </span>
      `;
      typeIcon = `<span style="font-size: 9.5px; padding: 1px 4px; border-radius: 3px; background: rgba(0,0,0,0.55); color: #FACC15;">TXT</span>`;
    } else {
      thumbBg = 'linear-gradient(135deg, #114240 0%, #0B2423 100%)';
      centerVisual = `<span style="font-size: 11px; font-weight: 600; color: #2DD4BF;">♪ AUDIO</span>`;
      typeIcon = `<span style="font-size: 9.5px; padding: 1px 4px; border-radius: 3px; background: rgba(0,0,0,0.55); color: #2DD4BF;">AUD</span>`;
    }

    const kfPill = seg.keyframeCount > 0
      ? `<span style="font-size: 9.5px; padding: 1px 4px; border-radius: 3px; background: #FACC15; color: #121316; font-weight: 700;">◆ ${seg.keyframeCount}</span>`
      : '';

    const barColor = seg.keyframeCount > 0 ? '#FACC15' : '#22C55E';

    return `
      <button
        type="button"
        class="media-card ${isSelected ? 'selected' : ''}"
        data-media-seg-id="${escapeHtml(seg.id)}"
        title="${escapeHtml(seg.label)} (${seg.target_timerange.durationMs}ms)"
      >
        <div class="media-card-thumb" style="background: ${thumbBg};">
          ${centerVisual}
          <div class="media-card-meta">
            <div style="display: flex; align-items: center; gap: 4px;">
              ${typeIcon}
              ${kfPill}
            </div>
            <span class="mono-num" style="font-size: 10px; font-weight: 600; color: #F3F4F6; background: rgba(0,0,0,0.6); padding: 1px 4px; border-radius: 3px;">
              ${durBadge}
            </span>
          </div>
          <div class="media-card-bar">
            <div style="height: 100%; width: ${seg.keyframeCount > 0 ? '100%' : '68%'}; background-color: ${barColor};"></div>
          </div>
        </div>
        <span class="media-card-title">${escapeHtml(seg.label)}</span>
      </button>
    `;
  }).join('');

  dom.mediaClipsGrid.querySelectorAll('[data-media-seg-id]').forEach((card) => {
    card.addEventListener('click', () => {
      const segId = card.getAttribute('data-media-seg-id');
      selectSegment(segId, true);
    });
  });
}

function renderInspectorPane() {
  const seg = getSelectedSegment();
  if (!seg) {
    if (dom.telemetrySegType) dom.telemetrySegType.textContent = 'None';
    if (dom.telemetryPos) dom.telemetryPos.textContent = '0.000, 0.000';
    if (dom.telemetryScale) dom.telemetryScale.textContent = '1.000, 1.000';
    if (dom.telemetryRot) dom.telemetryRot.textContent = '0.00 deg';
    if (dom.telemetryAlpha) dom.telemetryAlpha.textContent = '1.000';
    if (dom.kfTableSummary) dom.kfTableSummary.textContent = '0 Channels';
    if (dom.kfBreakdownTbody) {
      dom.kfBreakdownTbody.innerHTML = `
        <tr>
          <td colspan="4" style="padding: 8px 6px; color: #9CA3AF;">No segment selected.</td>
        </tr>
      `;
    }
    if (dom.inspectorSegId) dom.inspectorSegId.textContent = 'None';
    if (dom.keyframeJsonInspector) dom.keyframeJsonInspector.textContent = '[]';
    return;
  }

  if (dom.inspectorSegId) dom.inspectorSegId.textContent = seg.id;
  const groups = Array.isArray(seg.common_keyframes) ? seg.common_keyframes : [];
  if (dom.keyframeJsonInspector) {
    dom.keyframeJsonInspector.textContent = JSON.stringify(groups, null, 2);
  }

  let totalKfs = 0;
  const rows = [];
  for (const grp of groups) {
    const list = Array.isArray(grp.keyframe_list) ? grp.keyframe_list : [];
    totalKfs += list.length;
    for (const kf of list) {
      const offsetUs = Number(kf.time_offset || 0);
      const offsetDisplay = state.unitMode === 'us'
        ? `${offsetUs} us`
        : `${(offsetUs / 1000).toFixed(2)} ms`;
      const val = Number(kf.values?.[0] ?? 0).toFixed(3);
      rows.push(`
        <tr style="border-bottom: 1px solid #2A2C32; cursor: pointer;" data-kf-offset-us="${offsetUs}">
          <td style="padding: 5px 6px; color: #FACC15; font-weight: 600;">${escapeHtml(grp.property_type.replace('KFType', ''))}</td>
          <td style="padding: 5px 6px; color: #F3F4F6;">${offsetDisplay}</td>
          <td style="padding: 5px 6px; color: #2DD4BF;">${val}</td>
          <td style="padding: 5px 6px; color: #9CA3AF;">${escapeHtml(kf.curveType || 'Line')}</td>
        </tr>
      `);
    }
  }

  if (dom.kfTableSummary) {
    dom.kfTableSummary.textContent = `${groups.length} Ch || ${totalKfs} KF`;
  }

  if (dom.kfBreakdownTbody) {
    if (rows.length === 0) {
      dom.kfBreakdownTbody.innerHTML = `
        <tr>
          <td colspan="4" style="padding: 8px 6px; color: #9CA3AF;">
            0 keyframes on "${escapeHtml(seg.label)}". Use "+ Add KF", "AM Transpiler", or "Inject Keyframes to CapCut".
          </td>
        </tr>
      `;
    } else {
      dom.kfBreakdownTbody.innerHTML = rows.join('');
      dom.kfBreakdownTbody.querySelectorAll('[data-kf-offset-us]').forEach((row) => {
        row.addEventListener('click', () => {
          const offsetUs = Number(row.getAttribute('data-kf-offset-us') || 0);
          setPlayheadMs(seg.target_timerange.startMs + usToMs(offsetUs));
        });
      });
    }
  }
}

/* ============================================================================
 * FASE 3: ALIGHT MOTION XML TRANSPILER & KINETIC TYPOGRAPHY HANDLERS
 * ========================================================================== */

function previewAMXmlSummary() {
  if (!dom.amXmlTextarea || !dom.amParsedSummary) return;
  const xmlText = dom.amXmlTextarea.value.trim();
  if (!xmlText) {
    dom.amParsedSummary.textContent = 'Paste or drop an Alight Motion .xml preset';
    return null;
  }

  const seg = getSelectedSegment();
  const durUs = seg?.target_timerange?.durationUs || 3000000;

  try {
    const parsed = transpileAlightMotionXML(xmlText, durUs);
    dom.amParsedSummary.style.color = '#2DD4BF';
    dom.amParsedSummary.textContent =
      `${parsed.scene.title} (${parsed.scene.width}x${parsed.scene.height} @ ${parsed.scene.fps}fps) -> ${parsed.totalChannels} Ch / ${parsed.totalKeyframes} KFs`;
    return parsed;
  } catch (err) {
    dom.amParsedSummary.style.color = '#EF4444';
    dom.amParsedSummary.textContent = err.message;
    return null;
  }
}

async function handleApplyAMPresetToSegment() {
  const seg = getSelectedSegment();
  if (!state.activeDraft || !seg) {
    logStatus('warn', 'Select a video or text segment first to apply the Alight Motion preset.');
    return;
  }

  const xmlText = dom.amXmlTextarea?.value?.trim() || DEFAULT_SAMPLE_AM_XML;
  try {
    const parsed = transpileAlightMotionXML(xmlText, seg.target_timerange.durationUs);
    if (parsed.totalChannels === 0) {
      throw new Error('No <location>, <scale>, or <rotation> keyframes found in XML.');
    }

    // Update unified model in timeline
    if (timeline) {
      const model = timeline.getSegmentModel(seg.id);
      if (model) {
        model.channels = {
          ...model.channels,
          ...parsed.channels
        };
        timeline.syncSegmentModelToCapCut(seg);
        timeline.renderLanes();
      }
    }

    // Load first transpiled bezier into BezierGraphEditor
    const firstScaleKf = parsed.channels.scale?.[0] || parsed.channels.posX?.[0];
    if (firstScaleKf?.bezier && bezierEditor) {
      state.activeBezier = [...firstScaleKf.bezier];
      bezierEditor.setBezier(state.activeBezier, false);
    }

    updateHeaderAndFooterState();
    renderDraftsAndClipsBin();
    renderInspectorPane();
    setPlayheadMs(seg.target_timerange.startMs);

    // Inject directly into CapCut draft_content.json
    await handleInjectKeyframesToCapCut();
    logStatus(
      'info',
      `Applied AM Preset "${parsed.scene.title}" (${parsed.totalChannels} channels, ${parsed.totalKeyframes} KFs) to "${seg.label}".`
    );
  } catch (err) {
    logStatus('error', `AM XML Transpile Error: ${err.message}`);
  }
}

async function handleApplyKineticTypography() {
  const seg = getSelectedSegment();
  if (!state.activeDraft || !seg) {
    logStatus('warn', 'Select a segment first to generate sub-frame kinetic typography.');
    return;
  }

  const staggerMs = parseFloat(dom.kineticStaggerInput?.value ?? '35') || 35.0;
  const charDurationMs = parseFloat(dom.kineticDurationInput?.value ?? '185') || 185.0;
  const style = dom.kineticStyleSelect?.value || 'dropBounce';
  const splitMode = state.kineticSplitMode === 'words' ? 'words' : 'chars';

  if (dom.kineticCharBadge) {
    dom.kineticCharBadge.textContent = `${staggerMs}ms (${splitMode.toUpperCase()})`;
  }

  const kineticResult = generateKineticTextKeyframes(seg, {
    splitMode,
    staggerMs,
    charDurationMs,
    style,
    bezier: state.activeBezier
  });

  if (timeline) {
    const model = timeline.getSegmentModel(seg.id);
    if (model) {
      model.channels.posY = kineticResult.channels.posY;
      model.channels.alpha = kineticResult.channels.alpha;
      model.channels.scale = kineticResult.channels.scale;
      model.channels.scaleY = kineticResult.channels.scaleY;
      timeline.syncSegmentModelToCapCut(seg);
      timeline.renderLanes();
    }
  }

  const previewConfig = {
    enabled: true,
    splitMode,
    staggerMs,
    charDurationMs,
    style,
    previewText: seg.kineticSourceText || seg.textContent || seg.label || 'KINETIC TEXT',
    bezier: [...state.activeBezier]
  };

  if (stage) {
    stage.kineticPreviewConfig = previewConfig;
  }

  updateHeaderAndFooterState();
  renderDraftsAndClipsBin();
  renderInspectorPane();

  const folder = state.activeDraft.folder;
  const rootPath = dom.rootPathInput ? dom.rootPathInput.value.trim() : state.rootPath;

  logStatus('action', `Splitting & injecting kinetic ${splitMode} into CapCut draft "${folder}"...`);
  try {
    const res = await apiInjectKineticText({
      folder,
      rootPath,
      segmentId: seg.id,
      splitMode,
      staggerMs,
      charDurationMs,
      style,
      bezier: state.activeBezier
    });

    previewConfig.previewText = res.sourceText || previewConfig.previewText;
    await loadDraft(folder, res.firstSegmentId || seg.id);
    await scanDrafts(false);

    if (stage) {
      stage.kineticPreviewConfig = previewConfig;
    }

    const updatedSeg = getSelectedSegment();
    setPlayheadMs(updatedSeg ? updatedSeg.target_timerange.startMs : 0.0);
    if (!state.isPlaying) {
      togglePlayback();
    } else {
      syncStageAndTelemetry();
    }

    const summaryMsg = `Injected Kinetic Typography (${res.unitCount} ${res.splitMode}, ${staggerMs}ms stagger, ${res.totalKeyframesInjected} KFs) -> "${res.sourceText}". ORIG_BAK LOCKED.`;
    logStatus('info', summaryMsg);
    showInjectionToast(
      `Kinetic Split Injected (${res.unitCount} ${res.splitMode.toUpperCase()} / ${res.totalKeyframesInjected} KFs)`,
      `"${res.sourceText}" @ ${staggerMs}ms stagger || ORIG_BAK LOCKED`
    );
  } catch (err) {
    logStatus('error', `Kinetic injection failed: ${err.message}`);
  }
}

function setupAMXmlDropzone() {
  if (dom.amXmlTextarea && !dom.amXmlTextarea.value.trim()) {
    dom.amXmlTextarea.value = DEFAULT_SAMPLE_AM_XML;
  }
  previewAMXmlSummary();

  dom.amXmlTextarea?.addEventListener('input', () => previewAMXmlSummary());

  dom.btnLoadSampleAm?.addEventListener('click', () => {
    if (dom.amXmlTextarea) {
      dom.amXmlTextarea.value = DEFAULT_SAMPLE_AM_XML;
    }
    if (dom.amDropzoneLabel) {
      dom.amDropzoneLabel.textContent = 'Loaded AM_Pop_Overshoot_Preset.xml';
    }
    previewAMXmlSummary();
    logStatus('info', 'Loaded sample Alight Motion XML preset (AM_Pop_Overshoot_Preset.xml)');
  });

  const readXmlFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (dom.amXmlTextarea) {
        dom.amXmlTextarea.value = String(reader.result || '');
      }
      if (dom.amDropzoneLabel) {
        dom.amDropzoneLabel.textContent = `Loaded: ${file.name}`;
      }
      previewAMXmlSummary();
      logStatus('info', `Loaded Alight Motion preset file "${file.name}"`);
    };
    reader.readAsText(file);
  };

  dom.amXmlDropzone?.addEventListener('click', () => {
    dom.amXmlFileInput?.click();
  });

  dom.amXmlFileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) readXmlFile(file);
  });

  dom.amXmlDropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dom.amXmlDropzone.classList.add('dragover');
  });

  dom.amXmlDropzone?.addEventListener('dragleave', () => {
    dom.amXmlDropzone.classList.remove('dragover');
  });

  dom.amXmlDropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dom.amXmlDropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) readXmlFile(file);
  });

  dom.btnApplyAmPreset?.addEventListener('click', handleApplyAMPresetToSegment);
  dom.btnApplyKineticText?.addEventListener('click', handleApplyKineticTypography);
  if (dom.kineticCharBadge) {
    dom.kineticCharBadge.style.cursor = 'pointer';
    dom.kineticCharBadge.title = 'Click to toggle split mode between CHARS and WORDS';
    dom.kineticCharBadge.addEventListener('click', () => {
      state.kineticSplitMode = state.kineticSplitMode === 'chars' ? 'words' : 'chars';
      const staggerMs = parseFloat(dom.kineticStaggerInput?.value ?? '35') || 35.0;
      dom.kineticCharBadge.textContent = `${staggerMs}ms (${state.kineticSplitMode.toUpperCase()})`;
      logStatus('info', `Kinetic typography split mode set to ${state.kineticSplitMode.toUpperCase()}`);
    });
  }
}

/* ============================================================================
 * PLAYHEAD SYNCHRONIZATION & 60FPS STAGE RENDER
 * ========================================================================== */

function syncStageAndTelemetry() {
  if (!stage) return;
  const seg = getSelectedSegment();
  stage.draft = state.activeDraft;
  stage.selectedSegment = seg;
  stage.playheadMs = state.playheadMs;
  stage.isPlaying = state.isPlaying;

  const telemetry = stage.render();
  if (telemetry) {
    if (dom.telemetrySegType) {
      dom.telemetrySegType.textContent = `${seg.trackType.toUpperCase()} (${telemetry.localMs.toFixed(1)}ms)`;
    }
    if (dom.telemetryPos) {
      dom.telemetryPos.textContent = `${telemetry.posX.toFixed(3)}, ${telemetry.posY.toFixed(3)}`;
    }
    if (dom.telemetryScale) {
      dom.telemetryScale.textContent = `${telemetry.scaleX.toFixed(3)}, ${telemetry.scaleY.toFixed(3)}`;
    }
    if (dom.telemetryRot) {
      dom.telemetryRot.textContent = `${telemetry.rotation.toFixed(2)} deg`;
    }
    if (dom.telemetryAlpha) {
      dom.telemetryAlpha.textContent = `${telemetry.alpha.toFixed(3)}`;
    }

    if (dom.kfValueInput && document.activeElement !== dom.kfValueInput) {
      const ch = state.activeChannel;
      const valMap = {
        scale: telemetry.scaleX,
        posX: telemetry.posX,
        posY: telemetry.posY,
        rotation: telemetry.rotation,
        alpha: telemetry.alpha
      };
      if (ch in valMap) {
        dom.kfValueInput.value = Number(valMap[ch]).toFixed(2);
      }
    }

    if (bezierEditor) {
      bezierEditor.setLiveProgress(telemetry.progress);
    }
    updateVelocityMeter(telemetry.velocityNormalized);
  } else {
    updateVelocityMeter(0.12);
  }
}

function setPlayheadMs(nextMs) {
  const maxMs = timeline ? timeline.getTotalDurationMs() : 1000.0;
  state.playheadMs = Number(Math.max(0.0, Math.min(maxMs, Number(nextMs || 0))).toFixed(3));

  const playheadUs = msToUs(state.playheadMs);
  if (dom.transportTimecode) {
    dom.transportTimecode.textContent = state.unitMode === 'us'
      ? `${playheadUs} us`
      : formatTimecodeMs(playheadUs);
  }

  if (timeline) {
    timeline.setCurrentTimeMs(state.playheadMs);
  }
  syncStageAndTelemetry();
}

function selectSegment(segmentId, jumpPlayheadToSegment = false) {
  state.selectedSegmentId = segmentId;
  const seg = getSelectedSegment();

  if (timeline) {
    timeline.setSelectedSegment(segmentId);
  }

  if (seg && jumpPlayheadToSegment) {
    state.playheadMs = Number(seg.target_timerange.startMs || 0);
  }

  if (seg && timeline && bezierEditor) {
    const model = timeline.getSegmentModel(seg.id);
    const chList = model?.channels?.[state.activeChannel] || model?.channels?.scale || [];
    if (chList.length > 0 && chList[0].bezier) {
      state.activeBezier = [...chList[0].bezier];
      bezierEditor.setBezier(state.activeBezier, false);
    }
  }

  updateHeaderAndFooterState();
  renderDraftsAndClipsBin();
  renderInspectorPane();
  previewAMXmlSummary();
  setPlayheadMs(state.playheadMs);

  if (seg) {
    logStatus(
      'info',
      `Selected [${seg.trackType.toUpperCase()}] "${seg.label}" (${formatClipDurationBadge(seg.target_timerange.durationUs)}, ${seg.keyframeCount} KF)`
    );
  }
}

/* ============================================================================
 * 60FPS PLAYBACK LOOP (performance.now() DELTA TIMING)
 * ========================================================================== */

function togglePlayback() {
  state.isPlaying = !state.isPlaying;
  if (dom.iconPlayTriangle) {
    dom.iconPlayTriangle.innerHTML = state.isPlaying
      ? '<rect x="5" y="4" width="4.5" height="16" rx="1"/><rect x="14.5" y="4" width="4.5" height="16" rx="1"/>'
      : '<path d="M6 4.75L19.25 12 6 19.25V4.75z" />';
  }
  if (state.isPlaying) {
    state.lastFrameTime = performance.now();
    requestAnimationFrame(tickPlayback);
  } else {
    syncStageAndTelemetry();
  }
}

function stopPlayback() {
  state.isPlaying = false;
  if (dom.iconPlayTriangle) {
    dom.iconPlayTriangle.innerHTML = '<path d="M6 4.75L19.25 12 6 19.25V4.75z" />';
  }
  const seg = getSelectedSegment();
  setPlayheadMs(seg ? seg.target_timerange.startMs : 0.0);
}

function tickPlayback(now) {
  if (!state.isPlaying) return;
  const dtMs = now - state.lastFrameTime;
  state.lastFrameTime = now;

  const totalDurMs = timeline ? timeline.getTotalDurationMs() : 1000.0;
  let nextMs = state.playheadMs + dtMs;
  if (nextMs >= totalDurMs) {
    nextMs = 0.0;
  }

  setPlayheadMs(nextMs);
  requestAnimationFrame(tickPlayback);
}

/* ============================================================================
 * KEYFRAME AUTHORING ACTIONS (+ ADD KF, DELETE KF)
 * ========================================================================== */

function handleAddOrUpdateKeyframe() {
  const seg = getSelectedSegment();
  if (!seg || !timeline) {
    logStatus('warn', 'Select a segment first before adding a keyframe.');
    return;
  }

  const channel = dom.kfChannelSelect?.value || state.activeChannel || 'scale';
  state.activeChannel = channel;
  timeline.setActiveChannel(channel);

  const rawVal = parseFloat(dom.kfValueInput?.value ?? '1.0');
  const value = Number.isFinite(rawVal) ? rawVal : 1.0;

  const kf = timeline.addOrUpdateKeyframeAtPlayhead({
    segment: seg,
    channel,
    value,
    bezier: state.activeBezier,
    curveType: 'CubicBezier'
  });

  if (kf) {
    updateHeaderAndFooterState();
    renderDraftsAndClipsBin();
    renderInspectorPane();
    syncStageAndTelemetry();
    logStatus(
      'info',
      `Keyframe ${channel.toUpperCase()} @ ${kf.timeMs.toFixed(1)}ms (${msToUs(kf.timeMs)}us) = ${kf.value} [cubicBezier(${kf.bezier.join(', ')})]`
    );
  }
}

function handleDeleteKeyframe() {
  const seg = getSelectedSegment();
  if (!seg || !timeline) return;

  const removed = timeline.deleteSelectedKeyframe(seg);
  if (removed) {
    updateHeaderAndFooterState();
    renderDraftsAndClipsBin();
    renderInspectorPane();
    syncStageAndTelemetry();
    logStatus('info', `Deleted keyframe @ ${removed.timeMs.toFixed(1)}ms on "${seg.label}".`);
  } else {
    logStatus('warn', 'No selected keyframe diamond to delete.');
  }
}

/* ============================================================================
 * API ACTIONS: SCAN, LOAD DRAFT, BACKUP, RESTORE, INJECT TO CAPCUT
 * ========================================================================== */

async function scanDrafts(autoSelectFirst = false) {
  const rootPath = dom.rootPathInput ? dom.rootPathInput.value.trim() : state.rootPath;
  state.rootPath = rootPath;
  logStatus('action', rootPath ? `Scanning CapCut drafts in ${rootPath}...` : 'Scanning default CapCut drafts directory...');

  try {
    const res = await apiScanDrafts(rootPath);
    if (res.rootPath) {
      state.rootPath = res.rootPath;
      if (dom.rootPathInput && !dom.rootPathInput.value.trim()) {
        dom.rootPathInput.value = res.rootPath;
      }
    }
    state.drafts = res.drafts || [];
    renderDraftsAndClipsBin();
    logStatus('info', `Discovered ${state.drafts.length} CapCut draft(s)`);

    if (autoSelectFirst && state.drafts.length > 0 && !state.activeDraft) {
      await loadDraft(state.drafts[0].folder);
    } else {
      updateHeaderAndFooterState();
    }
  } catch (err) {
    state.drafts = [];
    renderDraftsAndClipsBin();
    updateHeaderAndFooterState();
    logStatus('error', `Scan failed: ${err.message}`);
  }
}

async function loadDraft(folder, preserveSegmentId = null) {
  const rootPath = dom.rootPathInput ? dom.rootPathInput.value.trim() : state.rootPath;
  logStatus('action', `Loading draft "${folder}"...`);

  try {
    const draft = await apiLoadDraft(folder, rootPath);
    state.activeDraft = draft;

    if (timeline) {
      timeline.setDraft(draft);
    }

    let nextSegId = preserveSegmentId;
    if (!nextSegId) {
      for (const t of draft.tracks) {
        if ((t.type === 'video' || t.type === 'text') && t.segments.length > 0) {
          nextSegId = t.segments[0].id;
          break;
        }
      }
      if (!nextSegId && draft.tracks[0]?.segments[0]) {
        nextSegId = draft.tracks[0].segments[0].id;
      }
    }

    state.selectedSegmentId = nextSegId || null;
    selectSegment(state.selectedSegmentId, !preserveSegmentId);
    logStatus(
      'info',
      `Loaded Draft "${draft.draftName}" (${draft.canvas_config.width}x${draft.canvas_config.height}, ${draft.tracks.length} tracks)`
    );
  } catch (err) {
    logStatus('error', `Load failed: ${err.message}`);
  }
}

async function handleBackupNow() {
  if (!state.activeDraft) return;
  const folder = state.activeDraft.folder;
  const rootPath = dom.rootPathInput ? dom.rootPathInput.value.trim() : state.rootPath;

  logStatus('action', `Creating safety backup (.orig_bak & .last_bak) for "${folder}"...`);
  try {
    const res = await apiCreateBackup(folder, rootPath);
    state.activeDraft.hasOrigBak = res.hasOrigBak;
    state.activeDraft.hasLastBak = res.hasLastBak;

    const item = state.drafts.find((d) => d.folder === folder);
    if (item) {
      item.hasOrigBak = res.hasOrigBak;
      item.hasLastBak = res.hasLastBak;
    }

    updateHeaderAndFooterState();
    renderDraftsAndClipsBin();
    logStatus(
      'info',
      res.origCreatedNow
        ? `Golden backup (.orig_bak) created & locked for Draft "${folder}".`
        : `Verified untouched .orig_bak and updated rolling .last_bak for Draft "${folder}".`
    );
  } catch (err) {
    logStatus('error', `Backup error: ${err.message}`);
  }
}

async function handleRestoreBackup(source = 'orig') {
  if (!state.activeDraft) return;
  const folder = state.activeDraft.folder;
  const rootPath = dom.rootPathInput ? dom.rootPathInput.value.trim() : state.rootPath;

  logStatus('action', `Restoring ${source === 'orig' ? 'golden .orig_bak' : 'rolling .last_bak'} for "${folder}"...`);
  try {
    if (stage) stage.kineticPreviewConfig = null;
    await apiRestoreBackup(folder, source, rootPath);
    await loadDraft(folder, state.selectedSegmentId);
    await scanDrafts(false);
    logStatus(
      'info',
      `Restored "${folder}/draft_content.json" from ${source === 'orig' ? 'golden backup (.orig_bak)' : 'rolling backup (.last_bak)'}.`
    );
  } catch (err) {
    logStatus('error', `Restore error: ${err.message}`);
  }
}

async function handleInjectKeyframesToCapCut() {
  const seg = getSelectedSegment();
  if (!state.activeDraft || !seg) {
    logStatus('warn', 'Select a clip first to inject sub-frame keyframes.');
    return;
  }

  if (stage?.kineticPreviewConfig?.enabled && seg.trackType === 'text') {
    await handleApplyKineticTypography();
    return;
  }

  const folder = state.activeDraft.folder;
  const rootPath = dom.rootPathInput ? dom.rootPathInput.value.trim() : state.rootPath;
  const model = timeline ? timeline.getSegmentModel(seg.id) : null;

  let hasAuthoredChannels = false;
  if (model && model.channels) {
    for (const list of Object.values(model.channels)) {
      if (Array.isArray(list) && list.length > 0) {
        hasAuthoredChannels = true;
        break;
      }
    }
  }

  let commonKeyframes;
  if (hasAuthoredChannels && model) {
    commonKeyframes = serializeModelToCapCutKeyframes(model, seg.common_keyframes);
  } else {
    commonKeyframes = buildSubframePopInKeyframes(state.activeBezier);
  }

  logStatus('action', `Injecting keyframes into "${seg.label}"...`);
  try {
    const res = await apiInjectKeyframes({
      folder,
      rootPath,
      segmentId: seg.id,
      commonKeyframes,
      mode: 'replace',
      clipOverride: seg.clip
    });

    await loadDraft(folder, seg.id);
    await scanDrafts(false);

    const updatedSeg = getSelectedSegment();
    if (updatedSeg) {
      setPlayheadMs(updatedSeg.target_timerange.startMs + 85.5);
    }

    const summaryMsg = `Injected [${res.injectedChannels.join(', ')}] into "${seg.label}" (${res.totalKeyframesOnSegment} KFs). ORIG_BAK LOCKED.`;
    logStatus('info', summaryMsg);
    showInjectionToast(
      `Injected ${res.injectedChannels.length} Channels (${res.totalKeyframesOnSegment} KFs) -> "${seg.label}"`,
      `Channels: ${res.injectedChannels.join(', ')} || ORIG_BAK LOCKED`
    );
  } catch (err) {
    logStatus('error', `Injection failed: ${err.message}`);
  }
}

/* ============================================================================
 * INITIALIZATION & EVENT WIRING
 * ========================================================================== */

function toggleRootPathBar() {
  if (!dom.projectRootBar) return;
  dom.projectRootBar.classList.toggle('hidden');
}

function initStudio() {
  initVelocityMeter();
  updateVelocityMeter(0.24);

  // 1. Initialize Parametric Cubic-Bezier Graph Editor
  bezierEditor = new BezierGraphEditor({
    canvas: dom.bezierCanvas,
    container: dom.bezierCanvasContainer,
    readoutBadge: dom.bezierReadoutBadge,
    p1Readout: dom.bezierP1Readout,
    p2Readout: dom.bezierP2Readout,
    inputs: {
      x1: dom.bezierInputX1,
      y1: dom.bezierInputY1,
      x2: dom.bezierInputX2,
      y2: dom.bezierInputY2
    },
    presetButtons: document.querySelectorAll('[data-bezier-preset]'),
    initialBezier: state.activeBezier,
    onChange: (nextBezier) => {
      state.activeBezier = [...nextBezier];
      const seg = getSelectedSegment();
      if (seg && timeline) {
        const updatedKf = timeline.updateSelectedKeyframeBezier(seg, nextBezier);
        if (updatedKf) {
          renderInspectorPane();
        }
      }
      syncStageAndTelemetry();
      logStatus('info', `Velocity curve: cubicBezier(${nextBezier.map((n) => n.toFixed(2)).join(', ')})`);
    }
  });

  // 2. Initialize Millisecond Timeline & Keyframe Diamond Engine
  timeline = new MillisecondTimeline({
    rulerWrapper: dom.timelineRulerWrapper,
    rulerCanvas: dom.timelineRulerCanvas,
    playheadCap: dom.timelinePlayheadCap,
    playheadLine: dom.timelinePlayheadLine,
    scrollArea: dom.timelineScrollArea,
    tracksContainer: dom.timelineTracksContainer,
    zoomRange: dom.timelineZoomRange,
    onScrub: (nextTimeMs) => {
      setPlayheadMs(nextTimeMs);
    },
    onSelectSegment: (segId, jumpPlayhead) => {
      selectSegment(segId, jumpPlayhead);
    },
    onSelectKeyframe: ({ channel, keyframe }) => {
      state.activeChannel = channel;
      if (dom.kfChannelSelect) dom.kfChannelSelect.value = channel;
      if (dom.kfValueInput) dom.kfValueInput.value = Number(keyframe.value).toFixed(2);
      if (keyframe.bezier && bezierEditor) {
        state.activeBezier = [...keyframe.bezier];
        bezierEditor.setBezier(state.activeBezier, false);
      }
      logStatus(
        'info',
        `Selected Keyframe [${channel.toUpperCase()}] @ ${keyframe.timeMs.toFixed(1)}ms (${msToUs(keyframe.timeMs)}us) = ${keyframe.value}`
      );
    },
    onKeyframesChanged: ({ keyframe, action, channel }) => {
      updateHeaderAndFooterState();
      renderDraftsAndClipsBin();
      renderInspectorPane();
      syncStageAndTelemetry();
      if (action === 'dragged' && keyframe) {
        logStatus(
          'action',
          `Dragged [${channel.toUpperCase()}] keyframe to ${keyframe.timeMs.toFixed(1)}ms (${msToUs(keyframe.timeMs)}us)`
        );
      }
    }
  });

  // 3. Initialize 60fps Live Mograph Stage Preview
  stage = new MographCanvasStage({
    canvas: dom.stageCanvas,
    container: dom.stageCanvasContainer,
    onTogglePlay: () => togglePlayback(),
    onTransformInput: (change) => {
      const seg = getSelectedSegment();
      if (!seg) return;
      if (!seg.clip) {
        seg.clip = { alpha: 1.0, rotation: 0.0, scale: { x: 1.0, y: 1.0 }, transform: { x: 0.0, y: 0.0 } };
      }

      if (change.mode === 'move') {
        seg.clip.transform.x = change.posX;
        seg.clip.transform.y = change.posY;
        const model = timeline?.getSegmentModel(seg.id);
        if (model?.channels?.posX?.length > 0) {
          timeline.addOrUpdateKeyframeAtPlayhead({ segment: seg, channel: 'posX', value: change.posX, bezier: state.activeBezier });
        }
        if (model?.channels?.posY?.length > 0) {
          timeline.addOrUpdateKeyframeAtPlayhead({ segment: seg, channel: 'posY', value: change.posY, bezier: state.activeBezier });
        }
      } else if (change.mode === 'scale') {
        seg.clip.scale.x = change.scale;
        seg.clip.scale.y = change.scale;
        const model = timeline?.getSegmentModel(seg.id);
        if (model?.channels?.scale?.length > 0) {
          timeline.addOrUpdateKeyframeAtPlayhead({ segment: seg, channel: 'scale', value: change.scale, bezier: state.activeBezier });
        }
      }

      renderInspectorPane();
      syncStageAndTelemetry();
    }
  });
  stage.getModelForSegment = (segId) => timeline.getSegmentModel(segId);

  // 4. Initialize Alight Motion XML Transpiler & Kinetic Typography
  setupAMXmlDropzone();

  // Row 1 Menubar & Root Bar
  dom.btnFolderSwitcher?.addEventListener('click', toggleRootPathBar);
  dom.btnTopOptions?.addEventListener('click', toggleRootPathBar);
  dom.btnDockSettings?.addEventListener('click', toggleRootPathBar);
  dom.topBackupBadge?.addEventListener('click', handleBackupNow);

  dom.btnScan?.addEventListener('click', () => scanDrafts(true));
  dom.btnRefreshDrafts?.addEventListener('click', () => scanDrafts(false));
  dom.rootPathInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') scanDrafts(true);
  });

  document.querySelectorAll('[data-menu-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-menu-action');
      if (act === 'file') {
        toggleRootPathBar();
      } else if (act === 'edit') {
        switchDrawerTab('inspector');
      } else if (act === 'keyframes') {
        switchDrawerTab('bezier');
      } else if (act === 'presets') {
        switchDrawerTab('amxml');
      } else if (act === 'view') {
        state.unitMode = state.unitMode === 'ms' ? 'us' : 'ms';
        timeline?.setUnitMode(state.unitMode);
        updateHeaderAndFooterState();
        renderDraftsAndClipsBin();
        renderInspectorPane();
        setPlayheadMs(state.playheadMs);
        logStatus('info', `Switched time readout unit to ${state.unitMode.toUpperCase()}`);
      }
    });
  });

  dom.btnUnitToggle?.addEventListener('click', () => {
    state.unitMode = state.unitMode === 'ms' ? 'us' : 'ms';
    timeline?.setUnitMode(state.unitMode);
    updateHeaderAndFooterState();
    renderDraftsAndClipsBin();
    renderInspectorPane();
    setPlayheadMs(state.playheadMs);
    logStatus('info', `Switched time readout unit to ${state.unitMode.toUpperCase()}`);
  });

  // Stage Sub-Header & Transport
  dom.btnStageGuides?.addEventListener('click', () => {
    stage.showGuides = !stage.showGuides;
    dom.btnStageGuides.classList.toggle('active', stage.showGuides);
    syncStageAndTelemetry();
  });

  dom.stageAspectSelect?.addEventListener('change', () => {
    stage.aspectPreset = dom.stageAspectSelect.value || 'auto';
    syncStageAndTelemetry();
    const dims = stage.getArtboardDimensions();
    logStatus('info', `Stage aspect ratio preset set to ${stage.aspectPreset.toUpperCase()} (${dims.width}x${dims.height})`);
  });

  dom.btnStageToolTransform?.addEventListener('click', () => switchDrawerTab('media'));
  dom.btnStageToolCurve?.addEventListener('click', () => switchDrawerTab('bezier'));
  dom.btnStageToolColor?.addEventListener('click', () => switchDrawerTab('inspector'));

  dom.btnStepBack?.addEventListener('click', () => setPlayheadMs(state.playheadMs - 10.0));
  dom.btnStepFwd?.addEventListener('click', () => setPlayheadMs(state.playheadMs + 10.0));
  dom.btnJumpStart?.addEventListener('click', () => {
    const seg = getSelectedSegment();
    setPlayheadMs(seg ? seg.target_timerange.startMs : 0.0);
  });
  dom.btnJumpEnd?.addEventListener('click', () => {
    const seg = getSelectedSegment();
    setPlayheadMs(seg ? seg.target_timerange.endMs : timeline.getTotalDurationMs());
  });
  dom.btnStop?.addEventListener('click', stopPlayback);
  dom.btnPlayToggle?.addEventListener('click', togglePlayback);

  dom.stageFitSelect?.addEventListener('change', () => {
    stage.fitMode = dom.stageFitSelect.value || 'fit';
    syncStageAndTelemetry();
  });
  dom.btnStageExpand?.addEventListener('click', () => {
    stage.fitMode = 'fit';
    if (dom.stageFitSelect) dom.stageFitSelect.value = 'fit';
    stage.aspectPreset = 'auto';
    if (dom.stageAspectSelect) dom.stageAspectSelect.value = 'auto';
    syncStageAndTelemetry();
  });

  // Right Drawer Tabs & Filter
  document.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchDrawerTab(btn.getAttribute('data-drawer-tab'));
    });
  });

  dom.btnFilterType?.addEventListener('click', () => {
    const order = ['all', 'video', 'text', 'audio'];
    const idx = order.indexOf(state.clipFilter);
    state.clipFilter = order[(idx + 1) % order.length];
    dom.btnFilterType.classList.toggle('active', state.clipFilter !== 'all');
    renderDraftsAndClipsBin();
    logStatus('info', `Clip bin filter: ${state.clipFilter.toUpperCase()}`);
  });

  // Row 3: Mid Action Bar & Keyframe Authoring
  dom.btnCycleClip?.addEventListener('click', () => {
    const allSegs = getAllSegmentsFlat();
    if (allSegs.length === 0) return;
    const curIdx = allSegs.findIndex((s) => s.id === state.selectedSegmentId);
    const nextSeg = allSegs[(curIdx + 1) % allSegs.length];
    selectSegment(nextSeg.id, true);
  });

  dom.btnOpenVelocity?.addEventListener('click', () => switchDrawerTab('bezier'));

  dom.btnPreviewPopin?.addEventListener('click', () => {
    bezierEditor?.setBezier(BEZIER_PRESETS.overshoot, true);
    const seg = getSelectedSegment();
    if (seg && timeline) {
      const model = timeline.getSegmentModel(seg.id);
      if (model) {
        model.channels.scale = [
          { id: 'KF-POP-0', timeMs: 0.0, value: 0.22, curveType: 'CubicBezier', bezier: [...BEZIER_PRESETS.overshoot] },
          { id: 'KF-POP-1', timeMs: 85.5, value: 1.14, curveType: 'CubicBezier', bezier: [0.22, 1.0, 0.82, 1.0] },
          { id: 'KF-POP-2', timeMs: 165.2, value: 1.0, curveType: 'Line', bezier: [0.0, 0.0, 1.0, 1.0] }
        ];
        timeline.syncSegmentModelToCapCut(seg);
        timeline.renderLanes();
        updateHeaderAndFooterState();
        renderDraftsAndClipsBin();
        renderInspectorPane();
        setPlayheadMs(seg.target_timerange.startMs + 85.5);
      }
    }
    switchDrawerTab('bezier');
    logStatus('info', 'Loaded Sub-Frame MS Pop-In keyframes (0ms -> 85.5ms -> 165.2ms) into active clip preview');
  });

  dom.btnImportAmxml?.addEventListener('click', () => {
    switchDrawerTab('amxml');
    logStatus('info', 'Opened Alight Motion XML Transpiler & Kinetic Typography Engine');
  });

  dom.kfChannelSelect?.addEventListener('change', () => {
    state.activeChannel = dom.kfChannelSelect.value || 'scale';
    timeline?.setActiveChannel(state.activeChannel);
    syncStageAndTelemetry();
    logStatus('info', `Active authoring channel: ${state.activeChannel.toUpperCase()}`);
  });

  dom.btnAddKf?.addEventListener('click', handleAddOrUpdateKeyframe);
  dom.btnDeleteKf?.addEventListener('click', handleDeleteKeyframe);

  dom.btnBackupNow?.addEventListener('click', handleBackupNow);
  dom.btnRestoreOrig?.addEventListener('click', () => handleRestoreBackup('orig'));
  dom.btnDrawerRestore?.addEventListener('click', () => handleRestoreBackup('orig'));
  dom.btnTestInject?.addEventListener('click', handleInjectKeyframesToCapCut);

  // Row 5: Bottom Mode Dock
  dom.btnDockHome?.addEventListener('click', () => setPlayheadMs(0.0));

  document.querySelectorAll('[data-dock-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchDrawerTab(btn.getAttribute('data-dock-mode'));
    });
  });

  dom.btnHistoryLog?.addEventListener('click', () => handleRestoreBackup('last'));
  dom.btnUndoLast?.addEventListener('click', () => handleRestoreBackup('last'));
  dom.btnRedoInject?.addEventListener('click', handleInjectKeyframesToCapCut);

  // Studio Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayback();
    } else if (e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      handleAddOrUpdateKeyframe();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      handleDeleteKeyframe();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPlayheadMs(state.playheadMs - (e.shiftKey ? 1.0 : 10.0));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPlayheadMs(state.playheadMs + (e.shiftKey ? 1.0 : 10.0));
    }
  });

  // Auto-scan local CapCut drafts on startup
  scanDrafts(true);
}

initStudio();
