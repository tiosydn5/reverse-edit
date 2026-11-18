const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const url = require('url');

const PORT = Number(process.env.PORT) || 3300;
const PUBLIC_DIR = path.resolve(__dirname);
const DEFAULT_CAPCUT_ROOT = process.env.CAPCUT_ROOT
  || path.join(os.homedir(), 'AppData', 'Local', 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function generateUpperUUID() {
  return crypto.randomUUID().toUpperCase();
}

function usToMs(us) {
  return Number((Number(us || 0) / 1000).toFixed(3));
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function parseRequestBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 50 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function validateDraftStructure(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Draft content is not a valid JSON object');
  }
  const requiredKeys = ['canvas_config', 'duration', 'materials', 'tracks'];
  for (const key of requiredKeys) {
    if (!(key in parsed)) {
      throw new Error(`Draft JSON validation failed: missing required top-level key "${key}"`);
    }
  }
  if (!Array.isArray(parsed.tracks)) {
    throw new Error('Draft JSON validation failed: "tracks" must be an array');
  }
  return true;
}

function resolveDraftPaths(rootPathInput, folderName) {
  const rootDir = path.resolve((rootPathInput && rootPathInput.trim()) ? rootPathInput.trim() : DEFAULT_CAPCUT_ROOT);
  if (!folderName || typeof folderName !== 'string') {
    throw new Error('Draft folder name is required');
  }
  const safeFolder = path.basename(folderName.trim());
  const folderPath = path.join(rootDir, safeFolder);
  const contentPath = path.join(folderPath, 'draft_content.json');
  const metaPath = path.join(folderPath, 'draft_meta_info.json');
  const origBakPath = path.join(folderPath, 'draft_content.json.orig_bak');
  const lastBakPath = path.join(folderPath, 'draft_content.json.last_bak');

  return {
    rootDir,
    folder: safeFolder,
    folderPath,
    contentPath,
    metaPath,
    origBakPath,
    lastBakPath
  };
}

function ensureSafetyBackups(paths) {
  if (!fs.existsSync(paths.contentPath)) {
    throw new Error(`draft_content.json not found in ${paths.folderPath}`);
  }
  const rawCurrent = fs.readFileSync(paths.contentPath, 'utf8');
  const parsedCurrent = JSON.parse(rawCurrent);
  validateDraftStructure(parsedCurrent);

  let origCreatedNow = false;
  if (!fs.existsSync(paths.origBakPath)) {
    fs.writeFileSync(paths.origBakPath, rawCurrent, 'utf8');
    origCreatedNow = true;
  }
  fs.writeFileSync(paths.lastBakPath, rawCurrent, 'utf8');

  return {
    rawCurrent,
    parsedCurrent,
    origCreatedNow,
    hasOrigBak: fs.existsSync(paths.origBakPath),
    hasLastBak: fs.existsSync(paths.lastBakPath)
  };
}

function extractTextMaterialLabel(textMat) {
  if (!textMat) return 'Text Segment';
  if (typeof textMat.content === 'string' && textMat.content.trim()) {
    try {
      const parsedContent = JSON.parse(textMat.content);
      if (parsedContent && typeof parsedContent.text === 'string' && parsedContent.text.trim()) {
        return parsedContent.text.trim();
      }
    } catch (_) {
      return textMat.content.slice(0, 64);
    }
  }
  if (textMat.base_content) return String(textMat.base_content).trim();
  if (textMat.recognize_text) return String(textMat.recognize_text).trim();
  if (textMat.name) return String(textMat.name).trim();
  return 'Text Segment';
}

function buildMaterialLookup(materials = {}) {
  const map = new Map();

  const videos = Array.isArray(materials.videos) ? materials.videos : [];
  for (const v of videos) {
    const fileName = v.material_name || (v.path ? path.basename(v.path) : '') || v.id;
    map.set(v.id, {
      id: v.id,
      category: 'video',
      subtype: v.type || 'video',
      label: fileName,
      filePath: v.path || '',
      width: v.width || null,
      height: v.height || null,
      durationUs: v.duration || 0
    });
  }

  const texts = Array.isArray(materials.texts) ? materials.texts : [];
  for (const t of texts) {
    const textStr = extractTextMaterialLabel(t);
    map.set(t.id, {
      id: t.id,
      category: 'text',
      subtype: t.type || 'text',
      label: textStr,
      textContent: textStr,
      fontSize: t.font_size || t.text_size || 15,
      textColor: t.text_color || '#FFFFFF',
      fontPath: t.font_path || ''
    });
  }

  const audios = Array.isArray(materials.audios) ? materials.audios : [];
  for (const a of audios) {
    const audioName = a.name || (a.path ? path.basename(a.path) : '') || a.id;
    map.set(a.id, {
      id: a.id,
      category: 'audio',
      subtype: a.type || 'audio',
      label: audioName,
      filePath: a.path || '',
      durationUs: a.duration || 0
    });
  }

  const stickers = Array.isArray(materials.stickers) ? materials.stickers : [];
  for (const s of stickers) {
    map.set(s.id, {
      id: s.id,
      category: 'sticker',
      subtype: s.type || 'sticker',
      label: s.name || `Sticker ${s.id.slice(0, 6)}`,
      filePath: s.path || ''
    });
  }

  return map;
}

function scanCapCutDrafts(rootDirInput) {
  const rootDir = path.resolve((rootDirInput && rootDirInput.trim()) ? rootDirInput.trim() : DEFAULT_CAPCUT_ROOT);
  if (!fs.existsSync(rootDir)) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  const drafts = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folderName = entry.name;
    const folderPath = path.join(rootDir, folderName);
    const contentPath = path.join(folderPath, 'draft_content.json');
    if (!fs.existsSync(contentPath)) continue;

    const metaPath = path.join(folderPath, 'draft_meta_info.json');
    const origBakPath = path.join(folderPath, 'draft_content.json.orig_bak');
    const lastBakPath = path.join(folderPath, 'draft_content.json.last_bak');

    let stat;
    try {
      stat = fs.statSync(contentPath);
    } catch (_) {
      continue;
    }

    let draftName = folderName;
    let modifiedTimeMs = stat.mtimeMs;
    let durationUs = 0;
    let fps = 30;
    let canvasRatio = '9:16';
    let trackCount = 0;
    let segmentCount = 0;

    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (meta.draft_name && String(meta.draft_name).trim()) {
          draftName = String(meta.draft_name).trim();
        }
        if (typeof meta.tm_duration === 'number' && meta.tm_duration > 0) {
          durationUs = meta.tm_duration;
        }
        if (typeof meta.tm_draft_modified === 'number' && meta.tm_draft_modified > 0) {
          const maybeMs = meta.tm_draft_modified > 1e14
            ? Math.round(meta.tm_draft_modified / 1000)
            : meta.tm_draft_modified;
          if (maybeMs > 1e11 && maybeMs < 4e12) {
            modifiedTimeMs = Math.max(modifiedTimeMs, maybeMs);
          }
        }
      } catch (_) {
        // Ignore non-critical meta parse errors and fallback to draft_content.json
      }
    }

    try {
      const content = JSON.parse(fs.readFileSync(contentPath, 'utf8'));
      if (typeof content.duration === 'number') {
        durationUs = content.duration;
      }
      if (content.name && String(content.name).trim() && draftName === folderName) {
        draftName = String(content.name).trim();
      }
      if (content.fps) {
        fps = content.fps;
      }
      if (content.canvas_config) {
        const w = content.canvas_config.width || 1080;
        const h = content.canvas_config.height || 1920;
        canvasRatio = `${w}x${h}`;
      }
      if (Array.isArray(content.tracks)) {
        trackCount = content.tracks.length;
        for (const trk of content.tracks) {
          if (Array.isArray(trk.segments)) {
            segmentCount += trk.segments.length;
          }
        }
      }
    } catch (_) {
      // Keep metadata values if draft_content is large or unreadable
    }

    drafts.push({
      folder: folderName,
      folderPath,
      draftName,
      durationUs,
      durationMs: usToMs(durationUs),
      fps,
      canvasRatio,
      trackCount,
      segmentCount,
      modifiedTime: Math.round(modifiedTimeMs),
      fileSize: stat.size,
      hasOrigBak: fs.existsSync(origBakPath),
      hasLastBak: fs.existsSync(lastBakPath)
    });
  }

  drafts.sort((a, b) => b.modifiedTime - a.modifiedTime);
  return { rootPath: rootDir, drafts };
}

function parseDraftDetail(rootPathInput, folderName) {
  const paths = resolveDraftPaths(rootPathInput, folderName);
  if (!fs.existsSync(paths.contentPath)) {
    throw new Error(`draft_content.json not found for draft "${paths.folder}"`);
  }

  const rawContent = fs.readFileSync(paths.contentPath, 'utf8');
  const draft = JSON.parse(rawContent);
  validateDraftStructure(draft);

  let draftName = draft.name || paths.folder;
  if (fs.existsSync(paths.metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8'));
      if (meta.draft_name && String(meta.draft_name).trim()) {
        draftName = String(meta.draft_name).trim();
      }
    } catch (_) {}
  }

  const materialMap = buildMaterialLookup(draft.materials);
  const durationUs = Number(draft.duration || 0);
  const fps = Number(draft.fps || 30);

  const parsedTracks = (draft.tracks || []).map((track, trackIdx) => {
    const trackType = track.type || 'unknown';
    const rawSegments = Array.isArray(track.segments) ? track.segments : [];

    const segments = rawSegments.map((seg, segIdx) => {
      const mat = materialMap.get(seg.material_id) || null;
      const targetStartUs = Number(seg.target_timerange?.start || 0);
      const targetDurationUs = Number(seg.target_timerange?.duration || 0);
      const sourceStartUs = Number(seg.source_timerange?.start || 0);
      const sourceDurationUs = Number(seg.source_timerange?.duration || 0);

      const defaultLabel = `${trackType.toUpperCase()}_${segIdx + 1}`;
      const label = mat ? mat.label : defaultLabel;

      const clip = seg.clip ? {
        alpha: seg.clip.alpha ?? 1.0,
        rotation: seg.clip.rotation ?? 0.0,
        scale: {
          x: seg.clip.scale?.x ?? 1.0,
          y: seg.clip.scale?.y ?? 1.0
        },
        transform: {
          x: seg.clip.transform?.x ?? 0.0,
          y: seg.clip.transform?.y ?? 0.0
        },
        flip: seg.clip.flip || { horizontal: false, vertical: false }
      } : {
        alpha: 1.0,
        rotation: 0.0,
        scale: { x: 1.0, y: 1.0 },
        transform: { x: 0.0, y: 0.0 },
        flip: { horizontal: false, vertical: false }
      };

      const commonKeyframes = Array.isArray(seg.common_keyframes) ? seg.common_keyframes : [];
      let keyframeCount = 0;
      for (const group of commonKeyframes) {
        if (Array.isArray(group.keyframe_list)) {
          keyframeCount += group.keyframe_list.length;
        }
      }

      return {
        id: seg.id,
        trackId: track.id,
        trackIndex: trackIdx,
        trackType,
        segmentIndex: segIdx,
        material_id: seg.material_id || '',
        label,
        textContent: seg.kinetic_source_text || mat?.textContent || null,
        kineticSourceText: seg.kinetic_source_text || null,
        filePath: mat?.filePath || null,
        dimensions: (mat?.width && mat?.height) ? { width: mat.width, height: mat.height } : null,
        speed: seg.speed ?? 1.0,
        volume: seg.volume ?? 1.0,
        visible: seg.visible !== false,
        source_timerange: {
          startUs: sourceStartUs,
          durationUs: sourceDurationUs,
          startMs: usToMs(sourceStartUs),
          durationMs: usToMs(sourceDurationUs)
        },
        target_timerange: {
          startUs: targetStartUs,
          durationUs: targetDurationUs,
          endUs: targetStartUs + targetDurationUs,
          startMs: usToMs(targetStartUs),
          durationMs: usToMs(targetDurationUs),
          endMs: usToMs(targetStartUs + targetDurationUs)
        },
        clip,
        common_keyframes: commonKeyframes,
        keyframeCount
      };
    });

    return {
      id: track.id,
      index: trackIdx,
      type: trackType,
      name: track.name || `${trackType.toUpperCase()} TRACK #${trackIdx + 1}`,
      flag: track.flag ?? 0,
      segmentCount: segments.length,
      segments
    };
  });

  const stat = fs.statSync(paths.contentPath);

  return {
    folder: paths.folder,
    folderPath: paths.folderPath,
    draftId: draft.id || '',
    draftName,
    version: draft.new_version || String(draft.version || ''),
    fps,
    durationUs,
    durationMs: usToMs(durationUs),
    fileSize: stat.size,
    modifiedTime: Math.round(stat.mtimeMs),
    hasOrigBak: fs.existsSync(paths.origBakPath),
    hasLastBak: fs.existsSync(paths.lastBakPath),
    canvas_config: {
      width: draft.canvas_config?.width || 1080,
      height: draft.canvas_config?.height || 1920,
      ratio: draft.canvas_config?.ratio || '9:16'
    },
    tracks: parsedTracks
  };
}

function normalizeKeyframeGroups(incomingGroups, segmentDurationUs) {
  if (!Array.isArray(incomingGroups)) {
    throw new Error('commonKeyframes must be an array');
  }

  return incomingGroups.map((group) => {
    if (!group || typeof group.property_type !== 'string' || !group.property_type.trim()) {
      throw new Error('Each common_keyframes group requires a valid property_type');
    }

    const groupId = (typeof group.id === 'string' && /^[0-9A-F-]{36}$/i.test(group.id))
      ? group.id.toUpperCase()
      : generateUpperUUID();

    const rawList = Array.isArray(group.keyframe_list) ? group.keyframe_list : [];
    const normalizedList = rawList.map((kf) => {
      const kfId = (typeof kf.id === 'string' && /^[0-9A-F-]{36}$/i.test(kf.id))
        ? kf.id.toUpperCase()
        : generateUpperUUID();

      let timeOffset = Math.round(Number(kf.time_offset || 0));
      if (timeOffset < 0) timeOffset = 0;
      if (segmentDurationUs > 0 && timeOffset > segmentDurationUs) {
        timeOffset = segmentDurationUs;
      }

      const rawVal = Array.isArray(kf.values) && kf.values.length > 0 ? Number(kf.values[0]) : 0;

      return {
        id: kfId,
        curveType: kf.curveType || 'CubicBezier',
        time_offset: timeOffset,
        left_control: {
          x: Number(kf.left_control?.x ?? 0.0),
          y: Number(kf.left_control?.y ?? 0.0)
        },
        right_control: {
          x: Number(kf.right_control?.x ?? 0.0),
          y: Number(kf.right_control?.y ?? 0.0)
        },
        values: [Number.isFinite(rawVal) ? rawVal : 0.0],
        string_value: typeof kf.string_value === 'string' ? kf.string_value : '',
        graphID: typeof kf.graphID === 'string' ? kf.graphID : ''
      };
    });

    normalizedList.sort((a, b) => a.time_offset - b.time_offset);

    return {
      id: groupId,
      material_id: typeof group.material_id === 'string' ? group.material_id : '',
      property_type: group.property_type.trim(),
      keyframe_list: normalizedList
    };
  });
}

function injectKeyframesIntoDraft({ rootPath, folder, segmentId, commonKeyframes, mode = 'merge', clipOverride = null }) {
  if (!segmentId) {
    throw new Error('segmentId is required for injection');
  }

  const paths = resolveDraftPaths(rootPath, folder);
  // MANDATORY PRE-WRITE BACKUP SAFETY PROTOCOL
  const backupResult = ensureSafetyBackups(paths);
  const draft = backupResult.parsedCurrent;

  let targetSegment = null;
  let targetTrack = null;

  for (const track of draft.tracks) {
    if (!Array.isArray(track.segments)) continue;
    for (const seg of track.segments) {
      if (seg.id === segmentId) {
        targetSegment = seg;
        targetTrack = track;
        break;
      }
    }
    if (targetSegment) break;
  }

  if (!targetSegment) {
    throw new Error(`Segment "${segmentId}" not found in draft "${paths.folder}"`);
  }

  const segDurationUs = Number(targetSegment.target_timerange?.duration || 0);
  const normalizedIncoming = normalizeKeyframeGroups(commonKeyframes, segDurationUs);

  if (!Array.isArray(targetSegment.common_keyframes)) {
    targetSegment.common_keyframes = [];
  }

  if (mode === 'replace') {
    targetSegment.common_keyframes = normalizedIncoming;
  } else {
    // Merge by property_type: update existing property channel or append new one
    const existingByProp = new Map();
    for (const grp of targetSegment.common_keyframes) {
      existingByProp.set(grp.property_type, grp);
    }
    for (const incomingGrp of normalizedIncoming) {
      existingByProp.set(incomingGrp.property_type, incomingGrp);
    }
    targetSegment.common_keyframes = Array.from(existingByProp.values());
  }

  if (clipOverride && typeof clipOverride === 'object' && targetSegment.clip) {
    if (clipOverride.scale) {
      targetSegment.clip.scale = {
        x: Number(clipOverride.scale.x ?? targetSegment.clip.scale?.x ?? 1.0),
        y: Number(clipOverride.scale.y ?? targetSegment.clip.scale?.y ?? 1.0)
      };
    }
    if (clipOverride.transform) {
      targetSegment.clip.transform = {
        x: Number(clipOverride.transform.x ?? targetSegment.clip.transform?.x ?? 0.0),
        y: Number(clipOverride.transform.y ?? targetSegment.clip.transform?.y ?? 0.0)
      };
    }
    if (typeof clipOverride.rotation === 'number') {
      targetSegment.clip.rotation = clipOverride.rotation;
    }
    if (typeof clipOverride.alpha === 'number') {
      targetSegment.clip.alpha = clipOverride.alpha;
    }
  }

  // Strict JSON validation before writing to disk
  const serialized = JSON.stringify(draft);
  const revalidated = JSON.parse(serialized);
  validateDraftStructure(revalidated);

  fs.writeFileSync(paths.contentPath, serialized, 'utf8');

  let totalKeyframesOnSegment = 0;
  for (const grp of targetSegment.common_keyframes) {
    totalKeyframesOnSegment += Array.isArray(grp.keyframe_list) ? grp.keyframe_list.length : 0;
  }

  return {
    ok: true,
    folder: paths.folder,
    segmentId: targetSegment.id,
    trackType: targetTrack.type,
    injectedChannels: normalizedIncoming.map((g) => g.property_type),
    totalChannelsOnSegment: targetSegment.common_keyframes.length,
    totalKeyframesOnSegment,
    origCreatedNow: backupResult.origCreatedNow,
    hasOrigBak: backupResult.hasOrigBak,
    hasLastBak: backupResult.hasLastBak,
    common_keyframes: targetSegment.common_keyframes,
    timestamp: Date.now()
  };
}

function updateClonedTextMaterialContent(clonedMat, unitText) {
  if (typeof clonedMat.content === 'string' && clonedMat.content.trim()) {
    try {
      const parsed = JSON.parse(clonedMat.content);
      if (parsed && typeof parsed === 'object') {
        parsed.text = unitText;
        if (Array.isArray(parsed.styles)) {
          for (const st of parsed.styles) {
            if (st && Array.isArray(st.range)) {
              st.range = [0, unitText.length];
            }
          }
        }
        clonedMat.content = JSON.stringify(parsed);
      } else {
        clonedMat.content = JSON.stringify({ text: unitText });
      }
    } catch (_) {
      clonedMat.content = JSON.stringify({ text: unitText });
    }
  } else {
    clonedMat.content = JSON.stringify({ text: unitText });
  }

  if ('base_content' in clonedMat) clonedMat.base_content = unitText;
  if ('recognize_text' in clonedMat) clonedMat.recognize_text = unitText;
  if ('name' in clonedMat && clonedMat.name) clonedMat.name = unitText;
}

function buildKineticUnitKeyframes({
  unitIndex,
  staggerMs,
  charDurationMs,
  style,
  bezier,
  baseClip,
  segmentDurationUs
}) {
  const safeStaggerMs = Math.max(5.0, Number(staggerMs || 35.0));
  const safeCharDurMs = Math.max(40.0, Number(charDurationMs || 185.0));
  const delayUs = Math.round(unitIndex * safeStaggerMs * 1000);
  const charDurUs = Math.round(safeCharDurMs * 1000);
  const peakOffsetUs = Math.round(charDurUs * 0.58);
  const alphaOffsetUs = Math.round(charDurUs * 0.75);

  const tStartUs = delayUs;
  const tPeakUs = delayUs + peakOffsetUs;
  const tEndUs = delayUs + charDurUs;
  const tAlphaEndUs = delayUs + alphaOffsetUs;

  const rawBz = Array.isArray(bezier) && bezier.length >= 4 ? bezier : [0.18, 0.89, 0.32, 1.28];
  const x1 = Number(Math.max(0.0, Math.min(1.0, Number(rawBz[0] ?? 0.18))).toFixed(4));
  const y1 = Number(Math.max(-0.35, Math.min(1.35, Number(rawBz[1] ?? 0.89))).toFixed(4));
  const x2 = Number(Math.max(0.0, Math.min(1.0, Number(rawBz[2] ?? 0.32))).toFixed(4));
  const y2 = Number(Math.max(-0.35, Math.min(1.35, Number(rawBz[3] ?? 1.28))).toFixed(4));

  const baseY = Number(baseClip?.transform?.y ?? -0.75);
  const baseScaleX = Number(baseClip?.scale?.x ?? 1.0);
  const baseScaleY = Number(baseClip?.scale?.y ?? 1.0);
  const baseAlpha = Number(baseClip?.alpha ?? 1.0);
  const dropMag = 0.18;

  const startY = style === 'elasticRise'
    ? Math.max(-1.0, baseY - dropMag)
    : Math.min(1.0, baseY + dropMag);
  const overshootY = style === 'elasticRise'
    ? Math.min(1.0, baseY + dropMag * 0.22)
    : Math.max(-1.0, baseY - dropMag * 0.22);

  const makeThreePointGroup = (propertyType, vStart, vPeak, vEnd) => ({
    id: generateUpperUUID(),
    material_id: '',
    property_type: propertyType,
    keyframe_list: [
      {
        id: generateUpperUUID(),
        time_offset: tStartUs,
        values: [Number(vStart.toFixed(4))],
        curveType: 'CubicBezier',
        graphID: '',
        string_value: '',
        left_control: { x: 0.0, y: 0.0 },
        right_control: { x: x1, y: y1 }
      },
      {
        id: generateUpperUUID(),
        time_offset: tPeakUs,
        values: [Number(vPeak.toFixed(4))],
        curveType: 'CubicBezier',
        graphID: '',
        string_value: '',
        left_control: { x: Number((x2 - 1.0).toFixed(4)), y: Number((y2 - 1.0).toFixed(4)) },
        right_control: { x: 0.16, y: 1.0 }
      },
      {
        id: generateUpperUUID(),
        time_offset: tEndUs,
        values: [Number(vEnd.toFixed(4))],
        curveType: 'Line',
        graphID: '',
        string_value: '',
        left_control: { x: -0.7, y: 0.0 },
        right_control: { x: 0.0, y: 0.0 }
      }
    ]
  });

  const alphaGroup = {
    id: generateUpperUUID(),
    material_id: '',
    property_type: 'KFTypeAlpha',
    keyframe_list: [
      {
        id: generateUpperUUID(),
        time_offset: tStartUs,
        values: [0.0],
        curveType: 'CubicBezier',
        graphID: '',
        string_value: '',
        left_control: { x: 0.0, y: 0.0 },
        right_control: { x: 0.16, y: 1.0 }
      },
      {
        id: generateUpperUUID(),
        time_offset: tAlphaEndUs,
        values: [Number(baseAlpha.toFixed(4))],
        curveType: 'Line',
        graphID: '',
        string_value: '',
        left_control: { x: -0.7, y: 0.0 },
        right_control: { x: 0.0, y: 0.0 }
      }
    ]
  };

  const groups = [
    makeThreePointGroup('KFTypePositionY', startY, overshootY, baseY),
    alphaGroup,
    makeThreePointGroup('KFTypeScaleX', baseScaleX * 0.35, baseScaleX * 1.08, baseScaleX),
    makeThreePointGroup('KFTypeScaleY', baseScaleY * 0.35, baseScaleY * 1.08, baseScaleY)
  ];

  return normalizeKeyframeGroups(groups, segmentDurationUs);
}

function injectKineticTextIntoDraft({
  rootPath,
  folder,
  segmentId,
  splitMode = 'chars',
  staggerMs = 35,
  charDurationMs = 185,
  style = 'dropBounce',
  bezier = [0.18, 0.89, 0.32, 1.28]
}) {
  if (!segmentId) {
    throw new Error('segmentId is required for kinetic text injection');
  }

  const paths = resolveDraftPaths(rootPath, folder);
  // MANDATORY PRE-WRITE BACKUP SAFETY PROTOCOL
  const backupResult = ensureSafetyBackups(paths);
  const draft = backupResult.parsedCurrent;

  let targetSegment = null;
  let targetTrack = null;

  for (const track of draft.tracks) {
    if (!Array.isArray(track.segments)) continue;
    for (const seg of track.segments) {
      if (seg.id === segmentId) {
        targetSegment = seg;
        targetTrack = track;
        break;
      }
    }
    if (targetSegment) break;
  }

  if (!targetSegment || !targetTrack) {
    throw new Error(`Segment "${segmentId}" not found in draft "${paths.folder}"`);
  }

  if (!draft.materials || typeof draft.materials !== 'object') {
    draft.materials = {};
  }
  if (!Array.isArray(draft.materials.texts)) {
    draft.materials.texts = [];
  }

  const sourceTextMat = draft.materials.texts.find((m) => m.id === targetSegment.material_id) || null;
  const rawPhrase = (
    targetSegment.kinetic_source_text ||
    (sourceTextMat ? extractTextMaterialLabel(sourceTextMat) : '') ||
    'KINETIC TEXT'
  ).trim() || 'KINETIC TEXT';

  const normalizedSplitMode = splitMode === 'words' ? 'words' : 'chars';
  const units = [];

  if (normalizedSplitMode === 'words') {
    const words = rawPhrase.split(/\s+/).filter(Boolean);
    let cursor = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      units.push({
        text: w,
        unitIndex: i,
        centerChar: cursor + w.length / 2
      });
      cursor += w.length + 1;
    }
  } else {
    const chars = Array.from(rawPhrase);
    let unitIndex = 0;
    for (let i = 0; i < chars.length; i++) {
      if (chars[i] === ' ') continue;
      units.push({
        text: chars[i],
        unitIndex,
        centerChar: i + 0.5
      });
      unitIndex++;
    }
  }

  if (units.length === 0) {
    units.push({ text: rawPhrase, unitIndex: 0, centerChar: 0.5 });
  }

  const baseClip = targetSegment.clip ? JSON.parse(JSON.stringify(targetSegment.clip)) : {
    alpha: 1.0,
    rotation: 0.0,
    scale: { x: 1.0, y: 1.0 },
    transform: { x: 0.0, y: -0.75 },
    flip: { horizontal: false, vertical: false }
  };

  const baseX = typeof targetSegment.kinetic_base_x === 'number'
    ? targetSegment.kinetic_base_x
    : Number(baseClip.transform?.x ?? 0.0);

  const totalCharSpan = Math.max(1, Array.from(rawPhrase).length);
  const charStepX = Math.min(0.055, 1.35 / totalCharSpan);
  const segDurationUs = Number(targetSegment.target_timerange?.duration || 3000000);
  const kineticGroupId = targetSegment.kinetic_group_id || generateUpperUUID();

  const templateMat = sourceTextMat ? JSON.parse(JSON.stringify(sourceTextMat)) : {
    id: generateUpperUUID(),
    type: 'text',
    content: JSON.stringify({ text: rawPhrase }),
    base_content: rawPhrase,
    font_size: 15,
    text_color: '#FFFFFF'
  };

  let totalKeyframesInjected = 0;
  const createdSegments = units.map((u) => {
    const matClone = JSON.parse(JSON.stringify(templateMat));
    matClone.id = generateUpperUUID();
    updateClonedTextMaterialContent(matClone, u.text);
    draft.materials.texts.push(matClone);

    const segClone = JSON.parse(JSON.stringify(targetSegment));
    segClone.id = generateUpperUUID();
    segClone.material_id = matClone.id;
    segClone.kinetic_group_id = kineticGroupId;
    segClone.kinetic_source_text = rawPhrase;
    segClone.kinetic_base_x = baseX;

    const unitPosX = units.length === 1
      ? Number(baseX.toFixed(4))
      : Number(Math.max(-0.92, Math.min(0.92, baseX + (u.centerChar - totalCharSpan / 2) * charStepX)).toFixed(4));

    segClone.clip = {
      ...baseClip,
      scale: {
        x: Number(baseClip.scale?.x ?? 1.0),
        y: Number(baseClip.scale?.y ?? 1.0)
      },
      transform: {
        x: unitPosX,
        y: Number(baseClip.transform?.y ?? -0.75)
      }
    };

    const unitKfs = buildKineticUnitKeyframes({
      unitIndex: u.unitIndex,
      staggerMs,
      charDurationMs,
      style,
      bezier,
      baseClip: segClone.clip,
      segmentDurationUs: segDurationUs
    });

    segClone.common_keyframes = unitKfs;
    for (const grp of unitKfs) {
      totalKeyframesInjected += Array.isArray(grp.keyframe_list) ? grp.keyframe_list.length : 0;
    }

    return segClone;
  });

  let destinationTrack = targetTrack;
  if (targetTrack.type === 'text') {
    const existingGroupId = targetSegment.kinetic_group_id;
    if (existingGroupId) {
      const firstIdx = targetTrack.segments.findIndex((s) => s.kinetic_group_id === existingGroupId);
      const filtered = targetTrack.segments.filter((s) => s.kinetic_group_id !== existingGroupId);
      filtered.splice(Math.max(0, firstIdx), 0, ...createdSegments);
      targetTrack.segments = filtered;
    } else {
      const segIdx = targetTrack.segments.findIndex((s) => s.id === segmentId);
      targetTrack.segments.splice(segIdx >= 0 ? segIdx : 0, 1, ...createdSegments);
    }
  } else {
    destinationTrack = {
      id: generateUpperUUID(),
      type: 'text',
      name: `KINETIC_${normalizedSplitMode.toUpperCase()}`,
      flag: 0,
      segments: createdSegments
    };
    draft.tracks.push(destinationTrack);
  }

  // Strict JSON validation before writing to disk
  const serialized = JSON.stringify(draft);
  const revalidated = JSON.parse(serialized);
  validateDraftStructure(revalidated);

  fs.writeFileSync(paths.contentPath, serialized, 'utf8');

  return {
    ok: true,
    folder: paths.folder,
    trackId: destinationTrack.id,
    trackType: destinationTrack.type,
    splitMode: normalizedSplitMode,
    sourceText: rawPhrase,
    unitCount: createdSegments.length,
    firstSegmentId: createdSegments[0]?.id || segmentId,
    segmentIds: createdSegments.map((s) => s.id),
    injectedChannels: ['KFTypePositionY', 'KFTypeAlpha', 'KFTypeScaleX', 'KFTypeScaleY'],
    totalKeyframesInjected,
    origCreatedNow: backupResult.origCreatedNow,
    hasOrigBak: backupResult.hasOrigBak,
    hasLastBak: backupResult.hasLastBak,
    timestamp: Date.now()
  };
}

const ALLOWED_STATIC_EXTS = new Set(Object.keys(MIME_TYPES));
const BLOCKED_STATIC_FILES = new Set(['server.js']);

function isAllowedHost(hostHeader) {
  if (!hostHeader) return true;
  const host = String(hostHeader).toLowerCase();
  return (
    host === `127.0.0.1:${PORT}` ||
    host === `localhost:${PORT}` ||
    host === '127.0.0.1' ||
    host === 'localhost'
  );
}

function isAllowedOrigin(originHeader) {
  if (!originHeader) return true;
  const origin = String(originHeader).toLowerCase();
  return (
    origin === `http://127.0.0.1:${PORT}` ||
    origin === `http://localhost:${PORT}`
  );
}

function serveStaticFile(reqPath, res) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(reqPath === '/' ? '/index.html' : reqPath);
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('Bad Request');
    return;
  }

  const relSegments = decodedPath.split(/[\\/]+/).filter(Boolean);
  if (relSegments.some((seg) => seg === '.' || seg === '..' || seg.startsWith('.'))) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  const fullPath = path.resolve(PUBLIC_DIR, ...relSegments);
  const ext = path.extname(fullPath).toLowerCase();
  const baseName = path.basename(fullPath).toLowerCase();

  if (
    !fullPath.startsWith(PUBLIC_DIR + path.sep) ||
    BLOCKED_STATIC_FILES.has(baseName) ||
    !ALLOWED_STATIC_EXTS.has(ext)
  ) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
    return;
  }

  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stream = fs.createReadStream(fullPath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache'
  });
  stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
  if (!isAllowedHost(req.headers.host) || !isAllowedOrigin(req.headers.origin)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden host or origin' });
  }

  if (req.method === 'POST') {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      return sendJson(res, 415, { ok: false, error: 'Content-Type must be application/json' });
    }
  }

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname || '/';
  const query = parsedUrl.query || {};

  try {
    if (req.method === 'GET' && pathname === '/api/drafts') {
      const result = scanCapCutDrafts(query.rootPath);
      return sendJson(res, 200, {
        ok: true,
        rootPath: result.rootPath,
        count: result.drafts.length,
        drafts: result.drafts
      });
    }

    if (req.method === 'GET' && (pathname === '/api/draft' || pathname.startsWith('/api/draft/'))) {
      const folderFromPath = pathname.startsWith('/api/draft/')
        ? decodeURIComponent(pathname.slice('/api/draft/'.length))
        : null;
      const folder = query.folder || folderFromPath;
      const draftData = parseDraftDetail(query.rootPath, folder);
      return sendJson(res, 200, {
        ok: true,
        draft: draftData
      });
    }

    if (req.method === 'POST' && pathname === '/api/backup') {
      const body = await parseRequestBody(req);
      const paths = resolveDraftPaths(body.rootPath, body.folder);
      const result = ensureSafetyBackups(paths);
      return sendJson(res, 200, {
        ok: true,
        folder: paths.folder,
        origCreatedNow: result.origCreatedNow,
        hasOrigBak: result.hasOrigBak,
        hasLastBak: result.hasLastBak,
        timestamp: Date.now()
      });
    }

    if (req.method === 'POST' && pathname === '/api/restore') {
      const body = await parseRequestBody(req);
      const source = body.source === 'last' ? 'last' : 'orig';
      const paths = resolveDraftPaths(body.rootPath, body.folder);
      const sourcePath = source === 'last' ? paths.lastBakPath : paths.origBakPath;

      if (!fs.existsSync(sourcePath)) {
        return sendJson(res, 404, {
          ok: false,
          error: `Backup file (${source === 'last' ? 'draft_content.json.last_bak' : 'draft_content.json.orig_bak'}) does not exist for draft "${paths.folder}".`
        });
      }

      const rawBackup = fs.readFileSync(sourcePath, 'utf8');
      const parsedBackup = JSON.parse(rawBackup);
      validateDraftStructure(parsedBackup);

      fs.writeFileSync(paths.contentPath, rawBackup, 'utf8');

      return sendJson(res, 200, {
        ok: true,
        folder: paths.folder,
        restoredFrom: source,
        hasOrigBak: fs.existsSync(paths.origBakPath),
        hasLastBak: fs.existsSync(paths.lastBakPath),
        timestamp: Date.now()
      });
    }

    if (req.method === 'POST' && pathname === '/api/inject') {
      const body = await parseRequestBody(req);
      const result = injectKeyframesIntoDraft({
        rootPath: body.rootPath,
        folder: body.folder,
        segmentId: body.segmentId,
        commonKeyframes: body.commonKeyframes,
        mode: body.mode || 'merge',
        clipOverride: body.clipOverride || null
      });
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/inject-kinetic') {
      const body = await parseRequestBody(req);
      const result = injectKineticTextIntoDraft({
        rootPath: body.rootPath,
        folder: body.folder,
        segmentId: body.segmentId,
        splitMode: body.splitMode || 'chars',
        staggerMs: body.staggerMs ?? 35,
        charDurationMs: body.charDurationMs ?? 185,
        style: body.style || 'dropBounce',
        bezier: body.bezier || [0.18, 0.89, 0.32, 1.28]
      });
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET') {
      return serveStaticFile(pathname, res);
    }

    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      error: err.message || 'Internal Server Error'
    });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[HYBRID MOGRAPH STUDIO] Local Bridge listening on http://127.0.0.1:${PORT}`);
  console.log(`[CAPCUT DEFAULT ROOT]   ${DEFAULT_CAPCUT_ROOT}`);
});
