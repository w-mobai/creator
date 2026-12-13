import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import type { FrameCapture } from './model';
import ShotFilmstrip from './ShotFilmstrip';
import { limitShotTimeline, shotTimelineTicks, zoomShotTimeline, type ShotTimelineRange } from './shot-workbench';

const fitEpsilon = 0.000001;
const clampRatio = (value: number) => Math.max(0, Math.min(1, value));

export default function ShotTimeline({
  duration, fps, source, crossOrigin, currentTime, currentFrame, currentTimecode, playing,
  captures, activeCaptureId, formatPosition, getMediaUrl, readPlaybackTime, onSeek, onCapture,
}: {
  duration: number;
  fps: number;
  source?: string;
  crossOrigin?: 'anonymous';
  currentTime: number;
  currentFrame: number;
  currentTimecode: string;
  playing: boolean;
  captures: readonly FrameCapture[];
  activeCaptureId: string | null;
  formatPosition: (time: number) => string;
  getMediaUrl: (mediaId: string) => string | undefined;
  readPlaybackTime: () => number;
  onSeek: (time: number) => void;
  onCapture: (capture: FrameCapture) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  const [width, setWidth] = useState(0);
  const [windowRange, setWindowRange] = useState<ShotTimelineRange>();
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const previousTime = useRef(currentTime);
  const range = useMemo(() => limitShotTimeline(duration, fps, windowRange), [duration, fps, windowRange]);
  const end = range.start + range.span;
  const canPan = duration - range.span > fitEpsilon;
  const canZoom = range.span - 12 / fps > fitEpsilon;
  const pausedTime = playing ? null : currentTime;

  useEffect(() => {
    const element = surface.current;
    const view = element?.ownerDocument.defaultView;
    if (!element || !view) return;
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width));
    measure();
    const resize = new view.ResizeObserver(measure);
    resize.observe(element);
    return () => resize.disconnect();
  }, []);

  // Media timeupdate is too sparse to draw a playhead. Repaint only the line at
  // display cadence, while leaving the readout and markers on the normal event path.
  useLayoutEffect(() => {
    const element = playhead.current;
    const view = element?.ownerDocument.defaultView;
    if (!element || !view) return;
    const draw = (time: number) => {
      const visible = width > 0 && range.span > 0 && time >= range.start - fitEpsilon && time <= end + fitEpsilon;
      element.style.visibility = visible ? 'visible' : 'hidden';
      if (visible) {
        const x = (time - range.start) * width / range.span;
        element.style.transform = `translateX(${Math.max(1, Math.min(width - 1, x))}px)`;
      }
    };
    if (pausedTime !== null) { draw(pausedTime); return; }
    let frame: number;
    const refresh = () => {
      draw(readPlaybackTime());
      frame = view.requestAnimationFrame(refresh);
    };
    refresh();
    return () => view.cancelAnimationFrame(frame);
  }, [end, pausedTime, range, readPlaybackTime, width]);

  useEffect(() => {
    const previous = previousTime.current;
    previousTime.current = currentTime;
    if (previous === currentTime) return;
    setWindowRange(value => {
      if (!value) return value;
      const view = limitShotTimeline(duration, fps, value);
      const right = view.start + view.span;
      if (currentTime >= view.start && currentTime <= right) return value;
      if (playing && (previous < view.start || previous > right)) return value;
      const offset = playing ? 0.12 : 0.5;
      return limitShotTimeline(duration, fps, { start: currentTime - view.span * offset, span: view.span });
    });
  }, [currentTime, duration, fps, playing]);

  useEffect(() => {
    const element = surface.current;
    if (!element || !duration) return;
    const onWheel = (event: WheelEvent) => {
      const zooming = event.ctrlKey || event.metaKey;
      const pan = (event.shiftKey && event.deltaY) || event.deltaX;
      if (!zooming && (!pan || !canPan)) return;
      const rect = element.getBoundingClientRect();
      if (!rect.width) return;
      event.preventDefault();
      setHoveredId(null);
      setHoverTime(null);
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.width : 1;
      setWindowRange(value => {
        const view = limitShotTimeline(duration, fps, value);
        if (zooming) {
          const time = view.start + view.span * clampRatio((event.clientX - rect.left) / rect.width);
          const zoom = Math.exp(Math.max(-1, Math.min(1, -event.deltaY * scale * 0.008)));
          const next = zoomShotTimeline(view, duration, fps, time, zoom);
          return duration - next.span <= fitEpsilon ? undefined : next;
        }
        return limitShotTimeline(duration, fps, { start: view.start + pan * scale / rect.width * view.span, span: view.span });
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [canPan, duration, fps]);

  const position = (time: number) => range.span ? (time - range.start) / range.span * 100 : 0;
  const ticks = useMemo(() => shotTimelineTicks(range, width), [range, width]);
  const visibleCaptures = useMemo(() => range.span ? captures.filter(capture => capture.time >= range.start - fitEpsilon && capture.time <= end + fitEpsilon) : [], [captures, end, range]);
  const hoveredCapture = visibleCaptures.find(capture => capture.id === hoveredId);
  const previewUrl = hoveredCapture && getMediaUrl(hoveredCapture.mediaId);

  const changeZoom = (factor?: number) => {
    setHoveredId(null);
    setHoverTime(null);
    if (!factor) { setWindowRange(undefined); return; }
    const anchor = currentTime >= range.start && currentTime <= end ? currentTime : range.start + range.span / 2;
    const next = zoomShotTimeline(range, duration, fps, anchor, factor);
    setWindowRange(duration - next.span <= fitEpsilon ? undefined : next);
  };

  const pointerTime = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return range.start + range.span * clampRatio((event.clientX - rect.left) / (rect.width || 1));
  };

  return (
    <section className="shot-timeline" aria-label="拉片时间轴">
      <div className="shot-timeline__viewport">
        {hoveredCapture ? (
          <div className="shot-timeline__preview" style={{ '--shot-tip-x': `${position(hoveredCapture.time)}%` } as CSSProperties} role="tooltip">
            {previewUrl && <img src={previewUrl} alt="" draggable={false} />}
            <div className="shot-timeline__preview-meta tabular"><strong>{hoveredCapture.timecode}</strong><span>#{hoveredCapture.frame}</span></div>
          </div>
        ) : hoverTime !== null && hoverTime >= range.start && hoverTime <= end && (
          <div className="shot-timeline__cursor-tip tabular" style={{ '--shot-tip-x': `${position(hoverTime)}%` } as CSSProperties}>
            {formatPosition(hoverTime)}
          </div>
        )}
        <div
          className="shot-timeline__surface"
          ref={surface}
          onPointerDown={event => {
            if (event.button !== 0 || !range.span || (event.target as Element).closest('button')) return;
            event.preventDefault();
            slider.current?.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            dragging.current = event.pointerId;
            onSeek(pointerTime(event));
          }}
          onPointerMove={event => {
            if (!range.span) return;
            const time = pointerTime(event);
            if (event.pointerType !== 'touch') setHoverTime(time);
            if (dragging.current === event.pointerId) onSeek(time);
          }}
          onLostPointerCapture={() => { dragging.current = null; }}
          onPointerLeave={() => { setHoverTime(null); setHoveredId(null); }}
        >
          <div className="shot-timeline__ruler" aria-hidden="true">
            {ticks.map(({ time, label }) => {
              const x = position(time);
              const atLeft = x * width / 100 < 14;
              const atRight = (100 - x) * width / 100 < 14;
              const nearEdge = Math.min(x, 100 - x) * width / 100 < 36;
              return <div key={time} className={`shot-timeline__tick${label ? ' is-major' : ''}`} style={{ left: `${x}%` }}>
                {label && (!nearEdge || atLeft || atRight) && <span className={atLeft ? 'is-at-left' : atRight ? 'is-at-right' : ''}>{label}</span>}
              </div>;
            })}
          </div>
          <ShotFilmstrip key={source} source={source} crossOrigin={crossOrigin} duration={duration} range={range} width={width} />
          <div
            ref={slider} className="shot-timeline__scrubber" role="slider" tabIndex={duration > 0 ? 0 : -1}
            aria-label="拉片进度" aria-valuemin={0} aria-valuemax={duration || 0} aria-valuenow={Math.max(0, Math.min(duration || 0, currentTime))}
            aria-valuetext={`${currentTimecode}，第${currentFrame}帧`}
            onKeyDown={event => {
              if (!range.span || (event.key !== 'Home' && event.key !== 'End')) return;
              event.preventDefault();
              onSeek(event.key === 'Home' ? 0 : duration);
            }}
          />
          {visibleCaptures.map(capture => (
            <button key={capture.id} type="button" data-timeline-navigation
              className={`shot-timeline__marker${activeCaptureId === capture.id || capture.frame === currentFrame ? ' is-active' : ''}`}
              style={{ left: `clamp(8px, ${position(capture.time)}%, calc(100% - 8px))` }}
              aria-label={`跳回截帧 ${capture.timecode}（第${capture.frame}帧）`}
              onPointerEnter={() => setHoveredId(capture.id)}
              onPointerLeave={() => setHoveredId(current => current === capture.id ? null : current)}
              onClick={() => onCapture(capture)}
            />
          ))}
          <div ref={playhead} className="shot-timeline__playhead" aria-hidden="true" />
        </div>
      </div>
      <div className="shot-timeline__toolbar">
        <input
          className="shot-timeline__scroll" data-timeline-navigation type="range" min={0} max={Math.max(0, duration - range.span)}
          step="any" value={range.start} disabled={!canPan} aria-label="横移时间轴"
          title="拖动浏览其他片段，按住Shift滚动也可横移"
          style={{ '--shot-window-share': `${duration ? range.span / duration * 100 : 100}%` } as CSSProperties}
          onChange={event => setWindowRange({ start: Number(event.currentTarget.value), span: range.span })}
        />
        <div className="shot-timeline__zoom" role="group" aria-label="时间轴缩放" data-timeline-navigation>
          <button type="button" onClick={() => changeZoom(1 / 1.7)} disabled={!canPan} aria-label="缩小时间轴" title="缩小时间轴"><Minus size={14} aria-hidden="true" /></button>
          <button type="button" onClick={() => changeZoom()} disabled={!canPan} aria-label="适合整段视频" title="适合整段视频"><Maximize size={13} aria-hidden="true" /><span>适合</span></button>
          <button type="button" onClick={() => changeZoom(1.7)} disabled={!canZoom} aria-label="放大时间轴" title="放大时间轴，也可以捏合触控板或按住⌘／Ctrl滚动"><Plus size={14} aria-hidden="true" /></button>
        </div>
      </div>
    </section>
  );
}
