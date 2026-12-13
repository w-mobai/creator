import { uid, type Board, type BoardNode, type FrameCapture } from './model';

export const DEFAULT_SHOT_FPS = 30;
export const HOLD_INITIAL_DELAY_MS = 220;
export const HOLD_STEP_INTERVAL_MS = 42;

export interface ShotTimelineRange { start: number; span: number }

export function limitShotTimeline(duration: number, fps: number, range?: ShotTimelineRange): ShotTimelineRange {
  if (!Number.isFinite(duration) || duration <= 0) return { start: 0, span: 0 };
  const minSpan = Math.min(duration, 12 / normalizeShotFps(fps));
  const span = Math.max(minSpan, Math.min(duration, range?.span ?? duration));
  return { start: Math.max(0, Math.min(duration - span, range?.start ?? 0)), span };
}

export function zoomShotTimeline(range: ShotTimelineRange, duration: number, fps: number, anchor: number, zoom: number) {
  if (!range.span) return range;
  const ratio = Math.max(0, Math.min(1, (anchor - range.start) / range.span));
  const { span } = limitShotTimeline(duration, fps, { start: 0, span: range.span / zoom });
  return limitShotTimeline(duration, fps, { start: anchor - span * ratio, span });
}

const rulerSteps = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5,
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400,
];

function shotRulerStep(span: number, width: number, spacing: number) {
  const desired = span / Math.max(1, width / spacing);
  return rulerSteps.find(step => step >= desired) ?? Math.ceil(desired / 86400) * 86400;
}

function rulerLabel(time: number, step: number) {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const scale = 10 ** digits;
  const units = Math.round(time * scale);
  const seconds = Math.floor(units / scale);
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const fraction = digits ? `.${String(units % scale).padStart(digits, '0')}` : '';
  return `${hours ? `${pad(hours)}:` : ''}${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}${fraction}`;
}

export function shotTimelineTicks({ start, span }: ShotTimelineRange, width: number) {
  if (!span || !width) return [];
  const major = shotRulerStep(span, width, 94);
  const divisions = major / span * width >= 55 ? 5 : 2;
  const minor = major / divisions;
  const first = Math.ceil(start / minor - 1e-7);
  const last = Math.floor((start + span) / minor + 1e-7);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => {
    const number = first + index;
    const time = number * minor;
    return { time, label: number % divisions === 0 ? rulerLabel(time, major) : undefined };
  });
}

export function shotFilmstripCells({ start, span }: ShotTimelineRange, duration: number, width: number) {
  if (!span || !width) return [];
  const step = shotRulerStep(span, width, 86);
  const first = Math.floor(start / step);
  const last = Math.ceil(Math.min(duration, start + span) / step - 1e-7);
  return Array.from({ length: Math.max(0, last - first) }, (_, index) => {
    const from = (first + index) * step;
    const to = Math.min(duration, from + step);
    const time = Number(((from + to) / 2).toFixed(6));
    return { from, to, time };
  });
}

/** Parse ffprobe rational strings like "24000/1001", "25/1", "30" into sane video FPS [1..240]. */
export function parseRationalFps(raw?: string | number | null): number | undefined {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 1 && raw <= 240 ? Math.round(raw * 1000) / 1000 : undefined;
  }
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const parts = raw.trim().split('/');
  if (parts.length > 2) return undefined;
  const num = Number(parts[0]);
  const den = parts.length === 2 ? Number(parts[1]) : 1;
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return undefined;
  const rate = num / den;
  return rate >= 1 && rate <= 240 ? Math.round(rate * 1000) / 1000 : undefined;
}

export function normalizeShotFps(fps?: number): number {
  return typeof fps === 'number' && Number.isFinite(fps) && fps >= 1 && fps <= 240
    ? fps
    : DEFAULT_SHOT_FPS;
}

/** Format human-friendly FPS badge (e.g. 23.976 -> "23.98 fps", 24 -> "24 fps", 29.97 -> "29.97 fps"). */
export function formatFpsLabel(fps?: number): string {
  const safe = normalizeShotFps(fps);
  const roundedInt = Math.round(safe);
  if (Math.abs(safe - roundedInt) < 0.005) return `${roundedInt} fps`;
  return `${safe.toFixed(2).replace(/0$/, '')} fps`;
}

/** Convert video playback timestamp (seconds) to 0-based frame index. */
export function timeToFrameIndex(seconds: number, fps = DEFAULT_SHOT_FPS): number {
  const safeFps = normalizeShotFps(fps);
  const clamped = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return Math.max(0, Math.floor(clamped * safeFps + 1e-4));
}

/**
 * Convert 0-based frame index back to a stable seek timestamp inside `[frame/fps, (frame+1)/fps)`
 * so video decoders land deterministically on `frame` without float-boundary rollback.
 */
export function frameIndexToTime(frame: number, fps = DEFAULT_SHOT_FPS, duration?: number): number {
  const safeFps = normalizeShotFps(fps);
  const index = Math.max(0, Math.floor(Number.isFinite(frame) ? frame : 0));
  const raw = index === 0 ? 0 : (index + 0.18) / safeFps;
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    const ceiling = Math.max(0, duration - Math.min(0.002, 0.25 / safeFps));
    return Math.min(raw, ceiling);
  }
  return raw;
}

/** Compute maximum 0-based frame index for a known duration. */
export function totalVideoFrames(duration: number | undefined, fps = DEFAULT_SHOT_FPS): number {
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return 0;
  const safeFps = normalizeShotFps(fps);
  return Math.max(1, Math.ceil(duration * safeFps));
}

/** Locate the frame displayed at this time, including gaps between irregular frame timestamps. */
export function indexedShotFrame(times: readonly number[], time: number): number {
  let first = 0;
  let last = times.length;
  while (first < last) {
    const middle = (first + last) >>> 1;
    if (times[middle] <= time + 0.000001) first = middle + 1;
    else last = middle;
  }
  return Math.max(0, first - 1);
}

/** Seek just inside a frame's interval so boundary rounding cannot pick its predecessor. */
export function indexedShotTime(times: readonly number[], frame: number, duration: number): number {
  const start = times[frame];
  const end = times[frame + 1] ?? duration;
  return start + Math.min(0.004, Math.max(0, (end - start) / 4));
}

/** FFmpeg takes the first frame at or after its input seek. Allow for timestamp rounding. */
export function nativeShotSeekTime(time: number, fps: number, times?: readonly number[]): number {
  const frame = times?.length ? indexedShotFrame(times, time) : timeToFrameIndex(time, fps);
  const start = times?.[frame] ?? frame / normalizeShotFps(fps);
  const previous = times?.[frame - 1] ?? start - 1 / normalizeShotFps(fps);
  return Math.max(0, start - Math.min(0.0005, (start - previous) / 4));
}

/**
 * Deterministic frame-accurate stepping (`deltaFrames = -1 | +1 | -10 | +10`).
 * Stepping +1 then -1 always returns to the exact starting frame index.
 */
export function stepVideoFrame(
  currentTime: number,
  deltaFrames: number,
  fps = DEFAULT_SHOT_FPS,
  duration?: number,
): { frame: number; time: number } {
  const safeFps = normalizeShotFps(fps);
  const currentFrame = timeToFrameIndex(currentTime, safeFps);
  const total = totalVideoFrames(duration, safeFps);
  const maxFrame = total > 0 ? total - 1 : Number.MAX_SAFE_INTEGER;
  const delta = Number.isFinite(deltaFrames) ? Math.trunc(deltaFrames) : 0;
  const nextFrame = Math.max(0, Math.min(maxFrame, currentFrame + delta));
  return {
    frame: nextFrame,
    time: frameIndexToTime(nextFrame, safeFps, duration),
  };
}

/**
 * SMPTE-style frame-accurate timecode:
 * - Under 1 hour: `MM:SS:FF` (e.g. `01:23:14`)
 * - 1 hour and above: `HH:MM:SS:FF` (e.g. `01:02:03:14`)
 */
export function formatFrameTimecode(seconds: number, fps = DEFAULT_SHOT_FPS, frame = timeToFrameIndex(seconds, fps)): string {
  const safeFps = normalizeShotFps(fps);
  const nominalFps = Math.max(1, Math.round(safeFps));
  const totalFrame = frame;
  const totalWholeSeconds = Math.floor(totalFrame / nominalFps);
  const subFrame = totalFrame % nominalFps;
  const pad2 = (n: number) => String(Math.max(0, n)).padStart(2, '0');
  const frameDigits = nominalFps >= 100 ? 3 : 2;
  const ff = String(subFrame).padStart(frameDigits, '0');
  const ss = pad2(totalWholeSeconds % 60);
  const mm = pad2(Math.floor(totalWholeSeconds / 60) % 60);
  const hh = Math.floor(totalWholeSeconds / 3600);
  return hh > 0 ? `${pad2(hh)}:${mm}:${ss}:${ff}` : `${mm}:${ss}:${ff}`;
}

/** Build a clean post-production filename containing source video name, timecode, and frame number. */
export function buildShotCaptureFilename(
  sourceTitle: string,
  timecodeText: string,
  frame: number,
  ext = 'jpg',
): string {
  const cleanTitle = (sourceTitle || '未命名视频')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || '视频';
  const cleanTimecode = timecodeText.replace(/:/g, '-').replace(/[^0-9-]/g, '');
  const paddedFrame = String(Math.max(0, Math.floor(frame))).padStart(5, '0');
  return `${cleanTitle}_${cleanTimecode}_F${paddedFrame}.${ext}`;
}

/** Insert a new `FrameCapture` in ascending timeline order (`time`, then `frame`, then `createdAt`). */
export function insertFrameCapture(
  existing: readonly FrameCapture[] | undefined,
  capture: FrameCapture,
): FrameCapture[] {
  const list = existing ? [...existing, capture] : [capture];
  return list.sort((a, b) => a.time - b.time || a.frame - b.frame || a.createdAt.localeCompare(b.createdAt));
}

/** Remove one `FrameCapture` by ID. */
export function removeFrameCapture(
  existing: readonly FrameCapture[] | undefined,
  captureId: string,
): FrameCapture[] {
  if (!existing?.length) return [];
  return existing.filter(item => item.id !== captureId);
}

export function shotCaptureTags(board: Board): string[] {
  const tags = new Set(board.shotTags);
  for (const { data } of board.nodes) {
    for (const capture of data.frameCaptures ?? []) {
      const tag = capture.tag?.trim();
      if (tag) tags.add(tag);
    }
  }
  for (const row of board.videoBreakdown ?? []) {
    for (const frame of row.frames) {
      const tag = frame.tag?.trim();
      if (tag) tags.add(tag);
    }
  }
  return [...tags];
}

/** Keep the tag on the screenshot and on copies already selected for breakdown. */
export function setShotCaptureTag(board: Board, mediaId: string, tag: string): Board {
  const value = tag.trim() || undefined;
  const captures = board.nodes.flatMap(node => node.data.frameCaptures ?? []);
  const oldTag = captures.find(frame => frame.mediaId === mediaId)?.tag?.trim();
  const moveNotes = oldTag && value && oldTag !== value
    && !board.videoBreakdown?.some(row => row.captureTag === value)
    && !captures.some(frame => frame.mediaId !== mediaId && (frame.tag?.trim() === oldTag || frame.tag?.trim() === value));
  function update<T extends Pick<FrameCapture, 'mediaId' | 'tag'>>(frames: T[]): T[] {
    if (!frames.some(frame => frame.mediaId === mediaId && frame.tag !== value)) return frames;
    return frames.map(frame => frame.mediaId === mediaId ? { ...frame, tag: value } : frame);
  }
  let changed = false;
  const nodes = board.nodes.map(node => {
    if (!node.data.frameCaptures) return node;
    const frames = update(node.data.frameCaptures);
    if (frames === node.data.frameCaptures) return node;
    changed = true;
    return { ...node, data: { ...node.data, frameCaptures: frames } };
  });
  const rows = board.videoBreakdown?.map(row => {
    if (moveNotes && row.captureTag === oldTag) {
      changed = true;
      return { ...row, captureTag: value };
    }
    const updated = update(row.frames);
    const frames = !value && row.frames.some(frame => frame.mediaId === mediaId && frame.tag?.trim())
      ? updated.filter(frame => frame.mediaId !== mediaId)
      : updated;
    if (frames === row.frames) return row;
    changed = true;
    return { ...row, frames };
  });
  if (!changed) return board;
  const tags = shotCaptureTags(board);
  const shotTags = value ? [value, ...tags.filter(tag => tag !== value)] : tags;
  return { ...board, nodes, ...(rows && { videoBreakdown: rows }), shotTags };
}

export function clearShotTagFromNode(node: BoardNode, tag: string): BoardNode {
  const captures = node.data.frameCaptures;
  if (!captures?.some(capture => capture.tag?.trim() === tag)) return node;
  const frameCaptures = captures.map(capture => (
    capture.tag?.trim() === tag ? { ...capture, tag: undefined } : capture
  ));
  return { ...node, data: { ...node.data, frameCaptures } };
}

export function removeShotCaptureTag(board: Board, tag: string): Board {
  const tags = shotCaptureTags(board);
  if (!tags.includes(tag)) return board;
  const nodes = board.nodes.map(node => clearShotTagFromNode(node, tag));
  const videoBreakdown = board.videoBreakdown?.map(row => {
    const frames = row.frames.filter(frame => frame.tag?.trim() !== tag);
    return frames.length === row.frames.length ? row : { ...row, frames };
  });
  return { ...board, nodes, videoBreakdown, shotTags: tags.filter(value => value !== tag) };
}

/** Capture the currently decoded `<video>` frame into a high-quality JPEG Blob via `<canvas>`. */
export async function captureHtmlVideoFrameBlob(
  video: HTMLVideoElement,
  quality = 0.92,
): Promise<{ blob: Blob; width: number; height: number } | null> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height || video.readyState < 2 || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  const blob = await new Promise<Blob | null>(resolve => {
    try {
      canvas.toBlob(result => resolve(result), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
  if (!blob || !blob.size) return null;
  return { blob, width, height };
}

/** Build a persisted `FrameCapture` metadata record. */
export function createFrameCaptureRecord(input: {
  mediaId: string;
  time: number;
  fps: number;
  frame?: number;
  sourceTitle: string;
  width?: number;
  height?: number;
  createdAt?: string;
}): FrameCapture {
  const fps = normalizeShotFps(input.fps);
  const time = Math.max(0, Math.round(input.time * 1000000) / 1000000);
  const frame = input.frame ?? timeToFrameIndex(time, fps);
  const timecode = formatFrameTimecode(time, fps, frame);
  return {
    id: uid(),
    mediaId: input.mediaId,
    time,
    timecode,
    frame,
    fps: Math.round(fps * 1000) / 1000,
    sourceTitle: (input.sourceTitle || '未命名视频').trim() || '未命名视频',
    ...(input.width && input.width > 0 ? { width: Math.round(input.width) } : {}),
    ...(input.height && input.height > 0 ? { height: Math.round(input.height) } : {}),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

/** Cross-origin attribute needed when drawing `media://` or `field-media://` onto `<canvas>` over dev HTTP. */
export function videoCrossOriginForCanvas(source?: string): 'anonymous' | undefined {
  if (!source || typeof window === 'undefined') return undefined;
  if (/^(?:media|field-media):/i.test(source) && window.location.protocol.startsWith('http')) {
    return 'anonymous';
  }
  return undefined;
}
