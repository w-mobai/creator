import { stat } from 'node:fs/promises';
import { runProcess } from '../../electron/media';

const MAX_FRAME_COUNT = 250_000;
const timelineCache = new Map<string, Promise<number[] | null>>();

/** Read display timestamps, including the irregular intervals in variable-frame-rate footage. */
export async function readShotFrameTimes(file: string, ffprobe: string): Promise<number[] | null> {
  const info = await stat(file);
  const key = JSON.stringify([file, ffprobe, info.size, info.mtimeMs]);
  const existing = timelineCache.get(key);
  if (existing) return existing;

  const times: number[] = [];
  let startTime = 0;
  const pending = runProcess(ffprobe, [
    '-v', 'error', '-select_streams', 'V:0', '-show_frames', '-show_format',
    '-show_entries', 'frame=best_effort_timestamp_time:format=start_time',
    '-of', 'compact=p=1:nk=0', file,
  ], {
    signal: AbortSignal.timeout(12_000),
    onLine(line) {
      if (line.startsWith('format|')) {
        const start = Number(/\|start_time=([^|]+)/.exec(line)?.[1]);
        if (Number.isFinite(start)) startTime = start;
        return;
      }
      if (!line.startsWith('frame|')) return;
      const time = Number(/\|best_effort_timestamp_time=([^|]+)/.exec(line)?.[1]);
      if (!Number.isFinite(time) || time <= (times.at(-1) ?? -Infinity) || times.length >= MAX_FRAME_COUNT) {
        throw new Error('无法建立逐帧时间索引');
      }
      times.push(time);
    },
  }).then(() => {
    const relative = times.map(time => Math.max(0, Math.round((time - startTime) * 1e6) / 1e6));
    return relative.length && (relative.length === 1 || relative[1] > relative[0]) ? relative : null;
  }).catch(() => null);

  timelineCache.set(key, pending);
  if (timelineCache.size > 4) {
    const oldest = timelineCache.keys().next().value;
    if (oldest !== undefined) timelineCache.delete(oldest);
  }
  void pending.then(times => {
    if (!times && timelineCache.get(key) === pending) timelineCache.delete(key);
  });
  return pending;
}
