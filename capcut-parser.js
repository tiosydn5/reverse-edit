/**
 * capcut-parser.js
 * Bi-Directional CapCut Desktop draft_content.json Microsecond Serializer,
 * Unified 5-Channel Sub-Frame Keyframe Model, and Local Bridge REST API Client.
 */

import {
  solveCubicBezier,
  solveCubicBezierDerivative,
  clampBezierTuple
} from './bezier-editor.js';

export { solveCubicBezier, solveCubicBezierDerivative };

export const msToUs = (ms) => Math.round(parseFloat(ms || 0) * 1000);

export const usToMs = (us) => Number((Number(us || 0) / 1000).toFixed(3));

export function generateUpperUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().toUpperCase();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16).toUpperCase();
  });
}

/**
 * Formats microseconds into tabular timecode string MM:SS.mmm
 */
export function formatTimecodeMs(us) {
  const totalMs = Math.max(0, Math.round(Number(us || 0) / 1000));
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const milliseconds = totalMs % 1000;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const mmm = String(milliseconds).padStart(3, '0');
  return `${mm}:${ss}.${mmm}`;
}

export function formatUnitValue(us, unitMode = 'ms') {
  const safeUs = Math.round(Number(us || 0));
  if (unitMode === 'us') {
    return `${safeUs} us`;
  }
  const ms = (safeUs / 1000).toFixed(2);
  return `${ms} ms`;
}

export const AUTHORED_PROPERTY_TYPES = new Set([
  'KFTypeScaleX',
  'KFTypeScaleY',
  'KFTypePositionX',
  'KFTypePositionY',
  'KFTypeRotation',
  'KFTypeAlpha'
]);

/**
 * Converts a single CapCut common_keyframes keyframe_list into our unified millisecond array:
 * [{ id, timeMs, value, curveType, bezier: [x1, y1, x2, y2] }]
 */
export function parseCapCutKeyframeList(rawList = []) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const sorted = [...rawList].sort((a, b) => Number(a.time_offset || 0) - Number(b.time_offset || 0));

  return sorted.map((kf, idx) => {
    const nextKf = sorted[idx + 1] || null;
    const timeMs = usToMs(kf.time_offset || 0);
    const value = Number(kf.values?.[0] ?? 0.0);
    const curveType = kf.curveType === 'Line' ? 'Line' : 'CubicBezier';

    let x1 = Number(kf.right_control?.x ?? 0.18);
    let y1 = Number(kf.right_control?.y ?? 0.89);
    let x2 = 0.32;
    let y2 = 1.0;

    if (nextKf && nextKf.left_control) {
      const lx = Number(nextKf.left_control.x ?? 0.0);
      const ly = Number(nextKf.left_control.y ?? 0.0);
      // CapCut stores left_control relative to (1,1) as (x2 - 1.0, y2 - 1.0),
      // so ly > 0 represents overshoot (y2 > 1.0) and ly < -1.0 represents undershoot (y2 < 0.0).
      if (lx !== 0 || ly !== 0) {
        x2 = 1.0 + lx;
        y2 = 1.0 + ly;
      }
    }

    if (curveType === 'Line') {
      x1 = 0.0;
      y1 = 0.0;
      x2 = 1.0;
      y2 = 1.0;
    }

    return {
      id: kf.id || generateUpperUUID(),
      timeMs,
      value: Number(value.toFixed(4)),
      curveType,
      bezier: clampBezierTuple([x1, y1, x2, y2])
    };
  });
}

/**
 * Parses a CapCut segment's existing common_keyframes into the unified 5-channel authoring model:
 * channels: { scale, posX, posY, rotation, alpha }
 */
export function parseSegmentKeyframesToModel(segment) {
  const model = {
    segmentId: segment?.id || '',
    unlinkScale: false,
    channels: {
      scale: [],
      scaleY: [],
      posX: [],
      posY: [],
      rotation: [],
      alpha: []
    },
    preservedGroups: []
  };

  const groups = Array.isArray(segment?.common_keyframes) ? segment.common_keyframes : [];
  let parsedScaleX = null;
  let parsedScaleY = null;

  for (const grp of groups) {
    if (!grp || typeof grp.property_type !== 'string') continue;
    switch (grp.property_type) {
      case 'KFTypeScaleX':
        parsedScaleX = parseCapCutKeyframeList(grp.keyframe_list);
        break;
      case 'KFTypeScaleY':
        parsedScaleY = parseCapCutKeyframeList(grp.keyframe_list);
        break;
      case 'KFTypePositionX':
        model.channels.posX = parseCapCutKeyframeList(grp.keyframe_list);
        break;
      case 'KFTypePositionY':
        model.channels.posY = parseCapCutKeyframeList(grp.keyframe_list);
        break;
      case 'KFTypeRotation':
        model.channels.rotation = parseCapCutKeyframeList(grp.keyframe_list);
        break;
      case 'KFTypeAlpha':
        model.channels.alpha = parseCapCutKeyframeList(grp.keyframe_list);
        break;
      default:
        // Preserve unrelated channels (e.g., KFTypeVolume on audio clips)
        model.preservedGroups.push(JSON.parse(JSON.stringify(grp)));
        break;
    }
  }

  if (parsedScaleX && parsedScaleX.length > 0) {
    model.channels.scale = parsedScaleX;
  } else if (parsedScaleY && parsedScaleY.length > 0) {
    model.channels.scale = parsedScaleY;
  }

  if (parsedScaleY && parsedScaleY.length > 0) {
    model.channels.scaleY = parsedScaleY;
  }

  return model;
}

/**
 * Converts a single unified channel array [{ id, timeMs, value, curveType, bezier }]
 * into CapCut's exact common_keyframes group object for propertyType.
 */
export function serializeChannelToCapCutGroup(propertyType, channelKfs = [], distinctIds = false) {
  const sorted = [...channelKfs].sort((a, b) => Number(a.timeMs || 0) - Number(b.timeMs || 0));

  const keyframeList = sorted.map((kf, idx) => {
    const prevKf = idx > 0 ? sorted[idx - 1] : null;
    const isLast = idx === sorted.length - 1;
    const [x1, y1] = clampBezierTuple(kf.bezier || [0.18, 0.89, 0.32, 1.28]);

    let leftControl = { x: 0.0, y: 0.0 };
    if (prevKf) {
      const prevBezier = clampBezierTuple(prevKf.bezier || [0.18, 0.89, 0.32, 1.28]);
      const prevX2 = prevBezier[2];
      const prevY2 = prevBezier[3];
      leftControl = {
        x: Number((prevX2 - 1.0).toFixed(4)),
        y: Number((prevY2 - 1.0).toFixed(4))
      };
    }

    const rightControl = isLast
      ? { x: 0.0, y: 0.0 }
      : {
          x: Number(x1.toFixed(4)),
          y: Number(y1.toFixed(4))
        };

    const curveType = isLast ? 'Line' : (kf.curveType || 'CubicBezier');

    return {
      id: (!distinctIds && typeof kf.id === 'string' && /^[0-9A-F-]{36}$/i.test(kf.id))
        ? kf.id.toUpperCase()
        : generateUpperUUID(),
      time_offset: Math.max(0, Math.round(Number(kf.timeMs || 0) * 1000)),
      values: [Number(Number(kf.value ?? 1.0).toFixed(4))],
      curveType,
      graphID: '',
      string_value: '',
      left_control: leftControl,
      right_control: rightControl
    };
  });

  return {
    id: generateUpperUUID(),
    material_id: '',
    property_type: propertyType,
    keyframe_list: keyframeList
  };
}

/**
 * Serializes the full 5-channel segment model into CapCut's common_keyframes array,
 * generating BOTH KFTypeScaleX and KFTypeScaleY when scale is authored and preserving unrelated channels.
 */
export function serializeModelToCapCutKeyframes(model, existingCommonKeyframes = []) {
  const resultGroups = [];

  // Preserve any non-transform channels (like KFTypeVolume) from existingCommonKeyframes
  const existing = Array.isArray(existingCommonKeyframes) ? existingCommonKeyframes : [];
  for (const grp of existing) {
    if (grp && grp.property_type && !AUTHORED_PROPERTY_TYPES.has(grp.property_type)) {
      resultGroups.push(JSON.parse(JSON.stringify(grp)));
    }
  }

  if (!model || !model.channels) return resultGroups;

  const { scale = [], scaleY = [], posX = [], posY = [], rotation = [], alpha = [] } = model.channels;

  if (scale.length > 0) {
    resultGroups.push(serializeChannelToCapCutGroup('KFTypeScaleX', scale, false));
    if (model.unlinkScale && scaleY.length > 0) {
      resultGroups.push(serializeChannelToCapCutGroup('KFTypeScaleY', scaleY, true));
    } else {
      // Uniform proportional scale: generate KFTypeScaleY with distinct UUIDs
      resultGroups.push(serializeChannelToCapCutGroup('KFTypeScaleY', scale, true));
    }
  }

  if (posX.length > 0) {
    resultGroups.push(serializeChannelToCapCutGroup('KFTypePositionX', posX, false));
  }
  if (posY.length > 0) {
    resultGroups.push(serializeChannelToCapCutGroup('KFTypePositionY', posY, false));
  }
  if (rotation.length > 0) {
    resultGroups.push(serializeChannelToCapCutGroup('KFTypeRotation', rotation, false));
  }
  if (alpha.length > 0) {
    resultGroups.push(serializeChannelToCapCutGroup('KFTypeAlpha', alpha, false));
  }

  return resultGroups;
}

/**
 * Evaluates a unified millisecond channel array [{ timeMs, value, curveType, bezier }] at localMs
 */
export function evaluateUnifiedChannelAtMs(channelKfs, localMs, fallbackValue) {
  if (!Array.isArray(channelKfs) || channelKfs.length === 0) {
    return {
      value: fallbackValue,
      progress: 0.0,
      derivative: 0.0,
      activeBezier: null
    };
  }

  const sorted = [...channelKfs].sort((a, b) => a.timeMs - b.timeMs);
  if (localMs <= sorted[0].timeMs) {
    return {
      value: Number(sorted[0].value ?? fallbackValue),
      progress: 0.0,
      derivative: 0.0,
      activeBezier: sorted[0].bezier || [0.18, 0.89, 0.32, 1.28]
    };
  }

  const last = sorted[sorted.length - 1];
  if (localMs >= last.timeMs) {
    return {
      value: Number(last.value ?? fallbackValue),
      progress: 1.0,
      derivative: 0.0,
      activeBezier: sorted[Math.max(0, sorted.length - 2)].bezier || [0.18, 0.89, 0.32, 1.28]
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (localMs >= k0.timeMs && localMs <= k1.timeMs) {
      const spanMs = k1.timeMs - k0.timeMs;
      if (spanMs <= 0.0001) {
        return {
          value: Number(k1.value ?? fallbackValue),
          progress: 1.0,
          derivative: 0.0,
          activeBezier: k0.bezier || [0.18, 0.89, 0.32, 1.28]
        };
      }

      const t = (localMs - k0.timeMs) / spanMs;
      const v0 = Number(k0.value ?? fallbackValue);
      const v1 = Number(k1.value ?? fallbackValue);
      const bz = k0.bezier || [0.18, 0.89, 0.32, 1.28];

      if (k0.curveType === 'Line') {
        return {
          value: v0 + (v1 - v0) * t,
          progress: t,
          derivative: 1.0,
          activeBezier: [0.0, 0.0, 1.0, 1.0]
        };
      }

      const solvedY = solveCubicBezier(t, bz[0], bz[1], bz[2], bz[3]);
      const deriv = solveCubicBezierDerivative(t, bz[0], bz[1], bz[2], bz[3]);
      return {
        value: v0 + (v1 - v0) * solvedY,
        progress: t,
        derivative: deriv,
        activeBezier: bz
      };
    }
  }

  return {
    value: fallbackValue,
    progress: 0.0,
    derivative: 0.0,
    activeBezier: null
  };
}

/**
 * Evaluates all transform channels of a segment at localMs using its unified model
 */
export function evaluateSegmentModelAtMs(segment, model, localMs) {
  const baseClip = segment?.clip || {};
  const defaultPosX = Number(baseClip.transform?.x ?? 0.0);
  const defaultPosY = Number(baseClip.transform?.y ?? 0.0);
  const defaultScaleX = Number(baseClip.scale?.x ?? 1.0);
  const defaultScaleY = Number(baseClip.scale?.y ?? 1.0);
  const defaultRot = Number(baseClip.rotation ?? 0.0);
  const defaultAlpha = Number(baseClip.alpha ?? 1.0);

  if (!model || !model.channels) {
    const legacy = evaluateSegmentTransformAtOffsetUs(segment, msToUs(localMs));
    return {
      ...legacy,
      progress: 0.0,
      velocityNormalized: 0.15,
      velocityMeterValue: 8
    };
  }

  const evalScaleX = evaluateUnifiedChannelAtMs(model.channels.scale, localMs, defaultScaleX);
  const evalScaleY = model.unlinkScale && model.channels.scaleY?.length > 0
    ? evaluateUnifiedChannelAtMs(model.channels.scaleY, localMs, defaultScaleY)
    : evalScaleX;
  const evalPosX = evaluateUnifiedChannelAtMs(model.channels.posX, localMs, defaultPosX);
  const evalPosY = evaluateUnifiedChannelAtMs(model.channels.posY, localMs, defaultPosY);
  const evalRot = evaluateUnifiedChannelAtMs(model.channels.rotation, localMs, defaultRot);
  const evalAlpha = evaluateUnifiedChannelAtMs(model.channels.alpha, localMs, defaultAlpha);

  const maxDeriv = Math.max(
    evalScaleX.derivative,
    evalPosX.derivative,
    evalPosY.derivative,
    evalRot.derivative * 0.5,
    evalAlpha.derivative * 0.5
  );

  const activeProgress =
    evalScaleX.progress ||
    evalPosX.progress ||
    evalPosY.progress ||
    evalRot.progress ||
    evalAlpha.progress ||
    0.0;

  const velocityNormalized = Math.min(1.0, Math.max(0.08, maxDeriv / 3.2));
  const velocityMeterValue = Math.min(50, Math.round(velocityNormalized * 50));

  return {
    posX: evalPosX.value,
    posY: evalPosY.value,
    scaleX: evalScaleX.value,
    scaleY: evalScaleY.value,
    rotation: evalRot.value,
    alpha: Math.max(0.0, Math.min(1.0, evalAlpha.value)),
    progress: activeProgress,
    velocityNormalized,
    velocityMeterValue
  };
}

/**
 * Legacy helper for evaluating raw CapCut common_keyframes directly at localOffsetUs
 */
export function evaluateSegmentTransformAtOffsetUs(segment, localOffsetUs) {
  const model = parseSegmentKeyframesToModel(segment);
  const localMs = Number(localOffsetUs || 0) / 1000;
  const res = evaluateSegmentModelAtMs(segment, model, localMs);
  return {
    posX: res.posX,
    posY: res.posY,
    scaleX: res.scaleX,
    scaleY: res.scaleY,
    rotation: res.rotation,
    alpha: res.alpha
  };
}

/**
 * Builds the sub-frame millisecond (0ms -> 85.5ms -> 165.2ms) Cubic-Bezier Pop-In
 * for KFTypeScaleX and KFTypeScaleY.
 */
export function buildSubframePopInKeyframes(bezierTuple = [0.18, 0.89, 0.32, 1.28]) {
  const bz = clampBezierTuple(bezierTuple);
  const popInChannel = [
    {
      id: generateUpperUUID(),
      timeMs: 0.0,
      value: 0.22,
      curveType: 'CubicBezier',
      bezier: bz
    },
    {
      id: generateUpperUUID(),
      timeMs: 85.5,
      value: 1.14,
      curveType: 'CubicBezier',
      bezier: [0.22, 1.0, 0.82, 1.0]
    },
    {
      id: generateUpperUUID(),
      timeMs: 165.2,
      value: 1.0,
      curveType: 'Line',
      bezier: [0.0, 0.0, 1.0, 1.0]
    }
  ];

  return [
    serializeChannelToCapCutGroup('KFTypeScaleX', popInChannel, false),
    serializeChannelToCapCutGroup('KFTypeScaleY', popInChannel, true)
  ];
}

/* ============================================================================
 * REST API CLIENT FOR SERVER.JS LOCAL BRIDGE
 * ========================================================================== */

export async function apiScanDrafts(rootPath) {
  const query = rootPath ? `?rootPath=${encodeURIComponent(rootPath)}` : '';
  const res = await fetch(`/api/drafts${query}`);
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Failed to scan drafts (HTTP ${res.status})`);
  }
  return data;
}

export async function apiLoadDraft(folder, rootPath) {
  const params = new URLSearchParams({ folder });
  if (rootPath) params.set('rootPath', rootPath);
  const res = await fetch(`/api/draft?${params.toString()}`);
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Failed to load draft "${folder}"`);
  }
  return data.draft;
}

export async function apiCreateBackup(folder, rootPath) {
  const res = await fetch('/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder, rootPath })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Backup creation failed');
  }
  return data;
}

export async function apiRestoreBackup(folder, source = 'orig', rootPath) {
  const res = await fetch('/api/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder, source, rootPath })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Restore backup failed');
  }
  return data;
}

export async function apiInjectKeyframes({ folder, rootPath, segmentId, commonKeyframes, mode = 'merge', clipOverride = null }) {
  const res = await fetch('/api/inject', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder, rootPath, segmentId, commonKeyframes, mode, clipOverride })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Keyframe injection failed');
  }
  return data;
}

export async function apiInjectKineticText({
  folder,
  rootPath,
  segmentId,
  splitMode = 'chars',
  staggerMs = 35,
  charDurationMs = 185,
  style = 'dropBounce',
  bezier = [0.18, 0.89, 0.32, 1.28]
}) {
  const res = await fetch('/api/inject-kinetic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      folder,
      rootPath,
      segmentId,
      splitMode,
      staggerMs,
      charDurationMs,
      style,
      bezier
    })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Kinetic typography split injection failed');
  }
  return data;
}
