/**
 * am-xml-parser.js
 * Alight Motion (.xml / .amproj) Preset DOM Parser & CapCut Microsecond Transpiler.
 * Implements GEMINI.md Section 5 conversion formulas for normalized time t -> us,
 * center-relative coordinates -> [-1.0, 1.0], and cubicBezier handle mapping.
 */

import { clampBezierTuple } from './bezier-editor.js';
import {
  generateUpperUUID,
  usToMs,
  serializeChannelToCapCutGroup
} from './capcut-parser.js';

export const DEFAULT_SAMPLE_AM_XML = `<scene title="AM_Pop_Overshoot_Preset" width="1080" height="1920" fps="60" totalTime="2000">
  <shape id="101" label="AM Motion Layer" startTime="0" endTime="1500">
    <transform>
      <location value="540.0,960.0,0.0">
        <kf t="0.000000" v="540.0,1180.0,0.0" />
        <kf t="0.220000" v="540.0,940.0,0.0" e="cubicBezier 0.05 0.95 0.15 1.0" />
        <kf t="0.452500" v="540.0,960.0,0.0" e="cubicBezier 0.18 0.89 0.32 1.28" />
      </location>
      <scale value="1.000000,1.000000">
        <kf t="0.000000" v="0.200000,0.200000" />
        <kf t="0.185000" v="1.150000,1.150000" e="cubicBezier 0.18 0.89 0.32 1.28" />
        <kf t="0.360000" v="1.000000,1.000000" e="cubicBezier 0.16 1.0 0.3 1.0" />
      </scale>
      <rotation value="0.000000">
        <kf t="0.000000" v="-12.000000" />
        <kf t="0.280000" v="0.000000" e="cubicBezier 0.0 0.85 0.2 1.0" />
      </rotation>
    </transform>
  </shape>
</scene>`;

/**
 * Parses an Alight Motion easing attribute string such as:
 *   e="cubicBezier 0.18 0.89 0.32 1.28"
 *   e="easeInOut" / e="linear"
 * Returns { curveType: "CubicBezier" | "Line", bezier: [x1, y1, x2, y2] }
 */
export function parseAMEasingString(easingAttr) {
  if (!easingAttr || typeof easingAttr !== 'string' || !easingAttr.trim()) {
    return {
      curveType: 'Line',
      bezier: [0.0, 0.0, 1.0, 1.0]
    };
  }

  const trimmed = easingAttr.trim();
  if (trimmed.toLowerCase().startsWith('cubicbezier')) {
    const parts = trimmed
      .replace(/^cubicBezier/i, '')
      .trim()
      .split(/[\s,]+/)
      .map((n) => parseFloat(n));

    if (parts.length >= 4 && parts.slice(0, 4).every(Number.isFinite)) {
      return {
        curveType: 'CubicBezier',
        bezier: clampBezierTuple(parts.slice(0, 4))
      };
    }
  }

  if (trimmed.toLowerCase().includes('step')) {
    return {
      curveType: 'Line',
      bezier: [0.0, 0.0, 1.0, 1.0]
    };
  }

  return {
    curveType: 'CubicBezier',
    bezier: [0.18, 0.89, 0.32, 1.28]
  };
}

/**
 * Converts Alight Motion <kf> node list into our transition-mapped keyframe array.
 * Note: In Alight Motion XML, the easing attribute `e="cubicBezier x1 y1 x2 y2"` on `KF[i+1]`
 * (or on `KF[i]`) defines the transition between `KF[i]` and `KF[i+1]`.
 * We support both conventions so `KF[i]` carries the outgoing bezier for `KF[i] -> KF[i+1]`.
 */
function extractKeyframesFromTag(propEl) {
  if (!propEl) return [];
  const kfNodes = Array.from(propEl.querySelectorAll('kf'));
  if (kfNodes.length === 0) return [];

  const rawItems = kfNodes.map((node) => {
    const t = parseFloat(node.getAttribute('t') ?? '0');
    const vStr = String(node.getAttribute('v') ?? '0').trim();
    const eStr = node.getAttribute('e') || '';
    const values = vStr.split(',').map((val) => parseFloat(val.trim()));
    return {
      t: Number.isFinite(t) ? Math.max(0.0, Math.min(1.0, t)) : 0.0,
      values,
      eStr
    };
  });

  rawItems.sort((a, b) => a.t - b.t);

  // Resolve transition easing for each segment KF[i] -> KF[i+1]
  return rawItems.map((item, idx) => {
    const nextItem = rawItems[idx + 1] || null;
    // In AM XML, `e` is placed on the destination keyframe `<kf t="0.45" v="..." e="cubicBezier ..." />`
    // or on the source keyframe. Prefer `nextItem.eStr` if present, else `item.eStr`.
    const effectiveEasingStr = (nextItem && nextItem.eStr) ? nextItem.eStr : item.eStr;
    const parsedEasing = nextItem
      ? parseAMEasingString(effectiveEasingStr)
      : { curveType: 'Line', bezier: [0.0, 0.0, 1.0, 1.0] };

    return {
      t: item.t,
      values: item.values,
      curveType: parsedEasing.curveType,
      bezier: parsedEasing.bezier
    };
  });
}

/**
 * Parses an Alight Motion XML string using DOMParser and transpiles its keyframes
 * into both our unified millisecond channel model and CapCut's `common_keyframes` schema.
 */
export function transpileAlightMotionXML(xmlString, targetSegmentDurationUs = 3000000) {
  if (!xmlString || typeof xmlString !== 'string' || !xmlString.trim()) {
    throw new Error('Alight Motion XML content is empty.');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString.trim(), 'text/xml');
  const parserError = doc.querySelector('parsererror');
  if (parserError) {
    throw new Error('Invalid XML syntax in Alight Motion preset.');
  }

  const sceneEl = doc.querySelector('scene') || doc.documentElement;
  const sceneTitle = sceneEl.getAttribute('title') || 'AM_Preset';
  const sceneWidth = parseFloat(sceneEl.getAttribute('width') || '1080') || 1080;
  const sceneHeight = parseFloat(sceneEl.getAttribute('height') || '1920') || 1920;
  const sceneFps = parseFloat(sceneEl.getAttribute('fps') || '60') || 60;
  const sceneTotalTimeMs = parseFloat(sceneEl.getAttribute('totalTime') || '2000') || 2000;

  // Locate primary animated node (<shape>, <null>, <image>, <text>, <embedScene>, or <transform>)
  const layerEl =
    doc.querySelector('shape, null, image, text, embedScene, group') ||
    sceneEl;
  const transformEl = layerEl.querySelector('transform') || layerEl;

  const locationEl = transformEl.querySelector('location');
  const scaleEl = transformEl.querySelector('scale');
  const rotationEl = transformEl.querySelector('rotation');
  const opacityEl = transformEl.querySelector('opacity, alpha');

  const safeDurUs = Math.max(100000, Number(targetSegmentDurationUs || 3000000));
  const halfW = sceneWidth / 2;
  const halfH = sceneHeight / 2;

  const channels = {
    scale: [],
    scaleY: [],
    posX: [],
    posY: [],
    rotation: [],
    alpha: []
  };

  // 1. Location -> KFTypePositionX & KFTypePositionY
  const locKfs = extractKeyframesFromTag(locationEl);
  for (const kf of locKfs) {
    const timeOffsetUs = Math.round(kf.t * safeDurUs);
    const timeMs = usToMs(timeOffsetUs);
    const amX = Number.isFinite(kf.values[0]) ? kf.values[0] : halfW;
    const amY = Number.isFinite(kf.values[1]) ? kf.values[1] : halfH;

    // GEMINI.md Section 5.2 Coordinate Math:
    const capcutPosX = Number(((amX - halfW) / halfW).toFixed(4));
    const capcutPosY = Number(((halfH - amY) / halfH).toFixed(4));

    channels.posX.push({
      id: generateUpperUUID(),
      timeMs,
      value: capcutPosX,
      curveType: kf.curveType,
      bezier: [...kf.bezier]
    });

    channels.posY.push({
      id: generateUpperUUID(),
      timeMs,
      value: capcutPosY,
      curveType: kf.curveType,
      bezier: [...kf.bezier]
    });
  }

  // 2. Scale -> KFTypeScaleX & KFTypeScaleY
  const scaleKfs = extractKeyframesFromTag(scaleEl);
  for (const kf of scaleKfs) {
    const timeOffsetUs = Math.round(kf.t * safeDurUs);
    const timeMs = usToMs(timeOffsetUs);
    const sx = Number.isFinite(kf.values[0]) ? Number(kf.values[0].toFixed(4)) : 1.0;
    const sy = Number.isFinite(kf.values[1]) ? Number(kf.values[1].toFixed(4)) : sx;

    channels.scale.push({
      id: generateUpperUUID(),
      timeMs,
      value: sx,
      curveType: kf.curveType,
      bezier: [...kf.bezier]
    });

    channels.scaleY.push({
      id: generateUpperUUID(),
      timeMs,
      value: sy,
      curveType: kf.curveType,
      bezier: [...kf.bezier]
    });
  }

  // 3. Rotation -> KFTypeRotation
  const rotKfs = extractKeyframesFromTag(rotationEl);
  for (const kf of rotKfs) {
    const timeOffsetUs = Math.round(kf.t * safeDurUs);
    const timeMs = usToMs(timeOffsetUs);
    const deg = Number.isFinite(kf.values[0]) ? Number(kf.values[0].toFixed(4)) : 0.0;

    channels.rotation.push({
      id: generateUpperUUID(),
      timeMs,
      value: deg,
      curveType: kf.curveType,
      bezier: [...kf.bezier]
    });
  }

  // 4. Opacity / Alpha -> KFTypeAlpha
  const alphaKfs = extractKeyframesFromTag(opacityEl);
  for (const kf of alphaKfs) {
    const timeOffsetUs = Math.round(kf.t * safeDurUs);
    const timeMs = usToMs(timeOffsetUs);
    const alphaVal = Number.isFinite(kf.values[0]) ? Math.max(0.0, Math.min(1.0, Number(kf.values[0].toFixed(4)))) : 1.0;

    channels.alpha.push({
      id: generateUpperUUID(),
      timeMs,
      value: alphaVal,
      curveType: kf.curveType,
      bezier: [...kf.bezier]
    });
  }

  // Build CapCut common_keyframes groups
  const commonKeyframes = [];
  if (channels.posX.length > 0) {
    commonKeyframes.push(serializeChannelToCapCutGroup('KFTypePositionX', channels.posX, false));
  }
  if (channels.posY.length > 0) {
    commonKeyframes.push(serializeChannelToCapCutGroup('KFTypePositionY', channels.posY, false));
  }
  if (channels.scale.length > 0) {
    commonKeyframes.push(serializeChannelToCapCutGroup('KFTypeScaleX', channels.scale, false));
    commonKeyframes.push(
      serializeChannelToCapCutGroup(
        'KFTypeScaleY',
        channels.scaleY.length > 0 ? channels.scaleY : channels.scale,
        true
      )
    );
  }
  if (channels.rotation.length > 0) {
    commonKeyframes.push(serializeChannelToCapCutGroup('KFTypeRotation', channels.rotation, false));
  }
  if (channels.alpha.length > 0) {
    commonKeyframes.push(serializeChannelToCapCutGroup('KFTypeAlpha', channels.alpha, false));
  }

  let totalKeyframes = 0;
  for (const grp of commonKeyframes) {
    totalKeyframes += grp.keyframe_list.length;
  }

  return {
    scene: {
      title: sceneTitle,
      width: sceneWidth,
      height: sceneHeight,
      fps: sceneFps,
      totalTimeMs: sceneTotalTimeMs
    },
    channels,
    commonKeyframes,
    totalChannels: commonKeyframes.length,
    totalKeyframes
  };
}
