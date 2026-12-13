import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { shotFilmstripCells, type ShotTimelineRange } from './shot-workbench';

function waitForVideo(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', signal: AbortSignal, start?: () => void) {
  return new Promise<boolean>(resolve => {
    function complete(success: boolean) {
      window.clearTimeout(timeout);
      video.removeEventListener(event, ready);
      video.removeEventListener('error', stop);
      signal.removeEventListener('abort', stop);
      resolve(success);
    }
    const ready = () => complete(true);
    const stop = () => complete(false);
    const timeout = window.setTimeout(stop, 4000);
    if (signal.aborted || video.error) { stop(); return; }
    video.addEventListener(event, ready, { once: true });
    video.addEventListener('error', stop, { once: true });
    signal.addEventListener('abort', stop, { once: true });
    try { start?.(); } catch { stop(); }
  });
}

export default memo(function ShotFilmstrip({ source, crossOrigin, duration, range, width }: {
  source?: string;
  crossOrigin?: 'anonymous';
  duration: number;
  range: ShotTimelineRange;
  width: number;
}) {
  const decoder = useRef<HTMLVideoElement>(null);
  const thumbnails = useRef(new Map<number, string>());
  const [, refresh] = useState(0);
  const cells = useMemo(() => shotFilmstripCells(range, duration, width), [duration, range.start, range.span, width]);
  const samples = useMemo(() => cells.map(cell => cell.time).join(','), [cells]);

  useEffect(() => {
    const video = decoder.current;
    if (!video || !samples) return;
    const controller = new AbortController();
    const { signal } = controller;
    const times = samples.split(',').map(Number);
    const load = async () => {
      if (times.every(time => thumbnails.current.has(time))) return;
      if (video.readyState < 2 && !await waitForVideo(video, 'loadeddata', signal)) return;
      if (!video.videoWidth || !video.videoHeight) return;
      const canvas = video.ownerDocument.createElement('canvas');
      const scale = Math.min(176 / video.videoWidth, 112 / video.videoHeight);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) return;

      for (const time of times) {
        if (signal.aborted) return;
        if (thumbnails.current.has(time)) continue;
        const target = Math.min(time, video.duration);
        if (video.seeking || Math.abs(video.currentTime - target) > 0.000001) {
          if (!await waitForVideo(video, 'seeked', signal, () => { video.currentTime = target; })) return;
        }
        if (signal.aborted) return;
        try {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          thumbnails.current.set(time, canvas.toDataURL('image/jpeg', 0.68));
        } catch { return; }
        if (thumbnails.current.size > Math.max(120, times.length * 2)) {
          const stale = [...thumbnails.current.keys()].find(key => !times.includes(key));
          if (stale !== undefined) thumbnails.current.delete(stale);
        }
        refresh(count => count + 1);
      }
    };
    // Rapid panning should let the existing thumbnails move without seeking the decoder on each pointer event.
    const timer = window.setTimeout(() => void load(), 100);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [samples, source]);

  return (
    <div className="shot-timeline__filmstrip" aria-hidden="true">
      {source && <video ref={decoder} src={source} crossOrigin={crossOrigin} preload="auto" muted playsInline hidden />}
      {cells.map(({ from, to, time }) => {
        const image = thumbnails.current.get(time);
        return (
          <div key={from} className="shot-timeline__cell" style={{ left: `${(from - range.start) / range.span * 100}%`, width: `${(to - from) / range.span * 100}%` }}>
            {image && <img src={image} alt="" draggable={false} />}
          </div>
        );
      })}
    </div>
  );
});
