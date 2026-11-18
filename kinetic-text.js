/**
 * kinetic-text.js
 * Sub-Frame Kinetic Typography Engine: Per-Character Split, Millisecond Stagger Calculator,
 * 60fps Stage Per-Glyph Evaluator, and CapCut common_keyframes Serializer.
 */

import { solveCubicBezier, clampBezierTuple } from './bezier-editor.js';
import {
  generateUpperUUID,
  serializeChannelToCapCutGroup
} from './capcut-parser.js';

export const DEFAULT_KINETIC_CONFIG = {
  splitMode: 'chars', // 'chars' | 'words'
  staggerMs: 35.0,
  charDurationMs: 185.0,
  dropOffsetY: 0.24,
  style: 'dropBounce', // 'dropBounce' | 'elasticRise' | 'waveCascade'
  bezier: [0.18, 0.89, 0.32, 1.28]
};

/**
 * Splits a text string into per-word or per-character units with evenly spaced
 * horizontal `posX` coordinates and sub-frame microsecond stagger offsets.
 */
export function buildKineticSplitUnits(textStr = 'SAMPLE TEXT', config = {}, baseClip = null) {
  const cfg = { ...DEFAULT_KINETIC_CONFIG, ...config };
  const cleanText = String(textStr || 'TEXT').trim() || 'TEXT';
  const splitMode = cfg.splitMode === 'words' ? 'words' : 'chars';
  const staggerMs = Math.max(5.0, Number(cfg.staggerMs || 35.0));
  const charDurMs = Math.max(40.0, Number(cfg.charDurationMs || 185.0));

  const baseX = Number(baseClip?.transform?.x ?? 0.0);
  const baseY = Number(baseClip?.transform?.y ?? -0.75);
  const baseScaleX = Number(baseClip?.scale?.x ?? 1.0);
  const baseScaleY = Number(baseClip?.scale?.y ?? 1.0);
  const baseAlpha = Number(baseClip?.alpha ?? 1.0);
  const dropMag = Number(cfg.dropOffsetY ?? 0.18);

  const startY = cfg.style === 'elasticRise'
    ? Math.max(-1.0, baseY - dropMag)
    : Math.min(1.0, baseY + dropMag);
  const overshootY = cfg.style === 'elasticRise'
    ? Math.min(1.0, baseY + dropMag * 0.22)
    : Math.max(-1.0, baseY - dropMag * 0.22);

  const bz = clampBezierTuple(cfg.bezier || DEFAULT_KINETIC_CONFIG.bezier);

  const rawUnits = [];
  if (splitMode === 'words') {
    const words = cleanText.split(/\s+/).filter(Boolean);
    let cursor = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const centerChar = cursor + w.length / 2;
      rawUnits.push({ text: w, unitIndex: i, centerChar });
      cursor += w.length + 1;
    }
  } else {
    const chars = Array.from(cleanText);
    let unitIndex = 0;
    for (let i = 0; i < chars.length; i++) {
      if (chars[i] === ' ') continue;
      rawUnits.push({
        text: chars[i],
        unitIndex,
        centerChar: i + 0.5
      });
      unitIndex++;
    }
  }

  if (rawUnits.length === 0) {
    rawUnits.push({ text: cleanText, unitIndex: 0, centerChar: 0.5 });
  }

  const totalCharSpan = Math.max(1, Array.from(cleanText).length);
  const charStepX = Math.min(0.055, 1.35 / totalCharSpan);

  return rawUnits.map((u) => {
    const posX = rawUnits.length === 1
      ? Number(baseX.toFixed(4))
      : Number(Math.max(-0.92, Math.min(0.92, baseX + (u.centerChar - totalCharSpan / 2) * charStepX)).toFixed(4));

    const delayMs = Number((u.unitIndex * staggerMs).toFixed(3));
    const delayUs = Math.round(u.unitIndex * staggerMs * 1000);
    const peakMs = Number((delayMs + charDurMs * 0.58).toFixed(3));
    const endMs = Number((delayMs + charDurMs).toFixed(3));
    const alphaEndMs = Number((delayMs + charDurMs * 0.75).toFixed(3));

    const posYChannel = [
      { id: generateUpperUUID(), timeMs: delayMs, value: Number(startY.toFixed(4)), curveType: 'CubicBezier', bezier: [...bz] },
      { id: generateUpperUUID(), timeMs: peakMs, value: Number(overshootY.toFixed(4)), curveType: 'CubicBezier', bezier: [0.16, 1.0, 0.3, 1.0] },
      { id: generateUpperUUID(), timeMs: endMs, value: Number(baseY.toFixed(4)), curveType: 'Line', bezier: [0.0, 0.0, 1.0, 1.0] }
    ];

    const alphaChannel = [
      { id: generateUpperUUID(), timeMs: delayMs, value: 0.0, curveType: 'CubicBezier', bezier: [0.16, 1.0, 0.3, 1.0] },
      { id: generateUpperUUID(), timeMs: alphaEndMs, value: Number(baseAlpha.toFixed(4)), curveType: 'Line', bezier: [0.0, 0.0, 1.0, 1.0] }
    ];

    const scaleXChannel = [
      { id: generateUpperUUID(), timeMs: delayMs, value: Number((baseScaleX * 0.35).toFixed(4)), curveType: 'CubicBezier', bezier: [...bz] },
      { id: generateUpperUUID(), timeMs: peakMs, value: Number((baseScaleX * 1.08).toFixed(4)), curveType: 'CubicBezier', bezier: [0.16, 1.0, 0.3, 1.0] },
      { id: generateUpperUUID(), timeMs: endMs, value: Number(baseScaleX.toFixed(4)), curveType: 'Line', bezier: [0.0, 0.0, 1.0, 1.0] }
    ];

    const scaleYChannel = [
      { id: generateUpperUUID(), timeMs: delayMs, value: Number((baseScaleY * 0.35).toFixed(4)), curveType: 'CubicBezier', bezier: [...bz] },
      { id: generateUpperUUID(), timeMs: peakMs, value: Number((baseScaleY * 1.08).toFixed(4)), curveType: 'CubicBezier', bezier: [0.16, 1.0, 0.3, 1.0] },
      { id: generateUpperUUID(), timeMs: endMs, value: Number(baseScaleY.toFixed(4)), curveType: 'Line', bezier: [0.0, 0.0, 1.0, 1.0] }
    ];

    return {
      text: u.text,
      unitIndex: u.unitIndex,
      posX,
      posY: Number(baseY.toFixed(4)),
      delayMs,
      delayUs,
      channels: {
        posY: posYChannel,
        alpha: alphaChannel,
        scale: scaleXChannel,
        scaleY: scaleYChannel
      },
      commonKeyframes: [
        serializeChannelToCapCutGroup('KFTypePositionY', posYChannel, false),
        serializeChannelToCapCutGroup('KFTypeAlpha', alphaChannel, false),
        serializeChannelToCapCutGroup('KFTypeScaleX', scaleXChannel, false),
        serializeChannelToCapCutGroup('KFTypeScaleY', scaleYChannel, true)
      ]
    };
  });
}

/**
 * Splits a text string into staggered character descriptors with exact sub-frame timing (in ms)
 */
export function buildCharacterStaggerSchedule(textStr = 'SAMPLE TEXT', config = {}) {
  const cfg = { ...DEFAULT_KINETIC_CONFIG, ...config };
  const cleanText = String(textStr || 'TEXT').trim() || 'TEXT';
  const chars = Array.from(cleanText);
  const staggerMs = Math.max(5.0, Number(cfg.staggerMs || 35.0));
  const charDurMs = Math.max(40.0, Number(cfg.charDurationMs || 185.0));

  let visibleIndex = 0;
  const descriptors = chars.map((ch, rawIdx) => {
    const isSpace = ch === ' ';
    const startMs = Number((visibleIndex * staggerMs).toFixed(2));
    const peakMs = Number((startMs + charDurMs * 0.58).toFixed(2));
    const endMs = Number((startMs + charDurMs).toFixed(2));
    if (!isSpace) visibleIndex++;

    return {
      rawIndex: rawIdx,
      visibleIndex: isSpace ? -1 : visibleIndex - 1,
      char: ch,
      isSpace,
      startMs,
      peakMs,
      endMs
    };
  });

  const totalStaggerSpanMs = descriptors.length > 0
    ? descriptors[descriptors.length - 1].endMs
    : charDurMs;

  return {
    text: cleanText,
    staggerMs,
    charDurationMs: charDurMs,
    totalDurationMs: Number(totalStaggerSpanMs.toFixed(2)),
    visibleCharCount: visibleIndex,
    descriptors
  };
}

/**
 * Evaluates each character's individual transform (offsetY in normalized stage units,
 * scale multiplier, alpha [0..1], and rotation deg) at localMs for 60fps stage preview.
 */
export function evaluateKineticTextPerCharAtMs(textStr, config = {}, localMs = 0.0) {
  const cfg = { ...DEFAULT_KINETIC_CONFIG, ...config };
  const schedule = buildCharacterStaggerSchedule(textStr, cfg);
  const [x1, y1, x2, y2] = clampBezierTuple(cfg.bezier || DEFAULT_KINETIC_CONFIG.bezier);
  const dropMag = Number(cfg.dropOffsetY ?? 0.24);

  const glyphStates = schedule.descriptors.map((desc) => {
    if (desc.isSpace) {
      return {
        ...desc,
        progress: 1.0,
        offsetY: 0.0,
        scale: 1.0,
        alpha: 1.0,
        rotation: 0.0
      };
    }

    if (localMs <= desc.startMs) {
      const startY = cfg.style === 'elasticRise' ? -dropMag : dropMag;
      return {
        ...desc,
        progress: 0.0,
        offsetY: startY,
        scale: 0.35,
        alpha: 0.0,
        rotation: cfg.style === 'waveCascade' ? -8.0 : 0.0
      };
    }

    if (localMs >= desc.endMs) {
      return {
        ...desc,
        progress: 1.0,
        offsetY: 0.0,
        scale: 1.0,
        alpha: 1.0,
        rotation: 0.0
      };
    }

    const normT = (localMs - desc.startMs) / Math.max(1.0, desc.endMs - desc.startMs);
    const eased = solveCubicBezier(normT, x1, y1, x2, y2);
    const alphaEased = Math.max(0.0, Math.min(1.0, solveCubicBezier(Math.min(1.0, normT * 1.45), 0.16, 1.0, 0.3, 1.0)));

    const startY = cfg.style === 'elasticRise' ? -dropMag : dropMag;
    const offsetY = startY * (1.0 - eased);
    const scale = 0.35 + (1.0 - 0.35) * eased;
    const rotation = cfg.style === 'waveCascade' ? -8.0 * (1.0 - eased) : 0.0;

    return {
      ...desc,
      progress: normT,
      offsetY,
      scale,
      alpha: alphaEased,
      rotation
    };
  });

  return {
    ...schedule,
    glyphStates
  };
}

/**
 * Generates sub-frame staggered keyframes (posY, alpha, and scale) for the segment's
 * unified keyframe model and CapCut `common_keyframes` array.
 */
export function generateKineticTextKeyframes(segment, config = {}) {
  const cfg = { ...DEFAULT_KINETIC_CONFIG, ...config };
  const textLabel = segment?.textContent || segment?.label || 'KINETIC TEXT';
  const schedule = buildCharacterStaggerSchedule(textLabel, cfg);

  const baseY = Number(segment?.clip?.transform?.y ?? -0.75);
  const dropMag = Number(cfg.dropOffsetY ?? 0.18);
  const startY = cfg.style === 'elasticRise'
    ? Math.max(-1.0, baseY - dropMag)
    : Math.min(1.0, baseY + dropMag);
  const overshootY = cfg.style === 'elasticRise'
    ? Math.min(1.0, baseY + dropMag * 0.22)
    : Math.max(-1.0, baseY - dropMag * 0.22);

  const bz = clampBezierTuple(cfg.bezier || DEFAULT_KINETIC_CONFIG.bezier);
  const segDurMs = Number(segment?.target_timerange?.durationMs || 3000.0);

  // Build sub-frame Position Y drop-in + stagger ripples across character entries
  const posYChannel = [];
  const alphaChannel = [];
  const scaleChannel = [];

  const t0 = 0.0;
  const tPeak = Number(Math.min(segDurMs * 0.45, Math.max(65.0, schedule.charDurationMs * 0.55)).toFixed(1));
  const tSettle = Number(Math.min(segDurMs * 0.85, Math.max(140.0, schedule.totalDurationMs)).toFixed(1));

  // Position Y Sub-Frame Drop-In & Stagger Bounce
  posYChannel.push(
    {
      id: generateUpperUUID(),
      timeMs: t0,
      value: Number(startY.toFixed(4)),
      curveType: 'CubicBezier',
      bezier: [...bz]
    },
    {
      id: generateUpperUUID(),
      timeMs: tPeak,
      value: Number(overshootY.toFixed(4)),
      curveType: 'CubicBezier',
      bezier: [0.16, 1.0, 0.3, 1.0]
    }
  );

  // Add per-character micro-stagger pulse keyframes at character start times (up to 6 visible chars to keep timeline clean)
  const visibleDescs = schedule.descriptors.filter((d) => !d.isSpace).slice(1, 6);
  for (let i = 0; i < visibleDescs.length; i++) {
    const d = visibleDescs[i];
    if (d.peakMs > tPeak + 12 && d.peakMs < tSettle - 12) {
      const microPulse = (i % 2 === 0 ? 1 : -1) * (dropMag * 0.08 * (1 - i / visibleDescs.length));
      posYChannel.push({
        id: generateUpperUUID(),
        timeMs: Number(d.peakMs.toFixed(1)),
        value: Number((baseY + microPulse).toFixed(4)),
        curveType: 'CubicBezier',
        bezier: [...bz]
      });
    }
  }

  posYChannel.push({
    id: generateUpperUUID(),
    timeMs: tSettle,
    value: Number(baseY.toFixed(4)),
    curveType: 'Line',
    bezier: [0.0, 0.0, 1.0, 1.0]
  });
  posYChannel.sort((a, b) => a.timeMs - b.timeMs);

  // Alpha Sub-Frame Ramp (0.0 -> 1.0 across first character stagger window)
  const alphaEndMs = Number(Math.min(segDurMs * 0.5, Math.max(85.0, schedule.charDurationMs * 0.75)).toFixed(1));
  alphaChannel.push(
    {
      id: generateUpperUUID(),
      timeMs: 0.0,
      value: 0.0,
      curveType: 'CubicBezier',
      bezier: [0.16, 1.0, 0.3, 1.0]
    },
    {
      id: generateUpperUUID(),
      timeMs: alphaEndMs,
      value: 1.0,
      curveType: 'Line',
      bezier: [0.0, 0.0, 1.0, 1.0]
    }
  );

  // Scale Sub-Frame Pop-In Envelope
  scaleChannel.push(
    {
      id: generateUpperUUID(),
      timeMs: 0.0,
      value: 0.72,
      curveType: 'CubicBezier',
      bezier: [...bz]
    },
    {
      id: generateUpperUUID(),
      timeMs: tPeak,
      value: 1.08,
      curveType: 'CubicBezier',
      bezier: [0.16, 1.0, 0.3, 1.0]
    },
    {
      id: generateUpperUUID(),
      timeMs: tSettle,
      value: 1.0,
      curveType: 'Line',
      bezier: [0.0, 0.0, 1.0, 1.0]
    }
  );

  const commonKeyframes = [
    serializeChannelToCapCutGroup('KFTypePositionY', posYChannel, false),
    serializeChannelToCapCutGroup('KFTypeAlpha', alphaChannel, false),
    serializeChannelToCapCutGroup('KFTypeScaleX', scaleChannel, false),
    serializeChannelToCapCutGroup('KFTypeScaleY', scaleChannel, true)
  ];

  const splitUnits = buildKineticSplitUnits(textLabel, cfg, segment?.clip);

  return {
    schedule,
    config: cfg,
    splitUnits,
    channels: {
      posY: posYChannel,
      alpha: alphaChannel,
      scale: scaleChannel,
      scaleY: scaleChannel
    },
    commonKeyframes
  };
}
