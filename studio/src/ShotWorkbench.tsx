import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Film,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { ShotCaptureActions, ShotCaptureTag } from './ShotCaptureActions';
import ShotTimeline from './ShotTimeline';
import type { BoardNode, FrameCapture } from './model';
import { saveMedia } from './storage';
import { isNative } from './native';
import { openNativeShotWindow } from './native-shot-window';
import type { ToastOptions } from './shell/Toasts';
import {
  DEFAULT_SHOT_FPS,
  HOLD_INITIAL_DELAY_MS,
  HOLD_STEP_INTERVAL_MS,
  buildShotCaptureFilename,
  captureHtmlVideoFrameBlob,
  createFrameCaptureRecord,
  formatFpsLabel,
  formatFrameTimecode,
  indexedShotFrame,
  indexedShotTime,
  nativeShotSeekTime,
  stepVideoFrame,
  timeToFrameIndex,
  totalVideoFrames,
  videoCrossOriginForCanvas,
} from './shot-workbench';

export interface ShotWorkbenchProps {
  node: BoardNode;
  source?: string;
  initialTime?: number;
  readOnly: boolean;
  getMediaUrl: (mediaId?: string) => string | undefined;
  onAddCapture: (nodeId: string, capture: FrameCapture) => boolean;
  tagOptions: string[];
  onTagCapture: (nodeId: string, captureId: string, tag: string) => void;
  onDeleteTag: (nodeId: string, tag: string) => void;
  onDeleteCapture: (nodeId: string, captureId: string) => void;
  onDeleteAllCaptures: (nodeId: string) => boolean;
  onSyncPlaybackTime?: (nodeId: string, time: number) => void;
  onClose: () => void;
  minimized: boolean;
  onMinimizedChange: (minimized: boolean) => void;
  toastHostRef: Ref<HTMLDivElement>;
  notify: (message: string, options?: ToastOptions) => void;
}

const SHOT_PLAYBACK_RATES = [0.25, 0.5, 1, 1.5, 2] as const;

export default function ShotWorkbench({
  node,
  source,
  initialTime = 0,
  readOnly,
  getMediaUrl,
  onAddCapture,
  tagOptions,
  onTagCapture,
  onDeleteTag,
  onDeleteCapture,
  onDeleteAllCaptures,
  onSyncPlaybackTime,
  onClose,
  minimized,
  onMinimizedChange,
  toastHostRef,
  notify,
}: ShotWorkbenchProps) {
  const workbenchRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const latestCaptureIdRef = useRef<string | null>(null);

  const [fps, setFps] = useState<number>(() => node.data.frameCaptures?.[0]?.fps || DEFAULT_SHOT_FPS);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [duration, setDuration] = useState<number>(() => node.data.duration || 0);
  const [currentTime, setCurrentTime] = useState<number>(() => Math.max(0, initialTime));
  const [playing, setPlaying] = useState(false);
  const [shutterFlash, setShutterFlash] = useState<{ frame: number; timecode: string; key: number } | null>(null);
  const [activeCaptureId, setActiveCaptureId] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [tagFilter, setTagFilter] = useState<string>('__all__');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [nativeHost, setNativeHost] = useState<HTMLElement | null | undefined>(() => isNative() ? undefined : null);
  const captureLock = useRef(false);
  const pendingFrameTimes = useRef<Promise<number[] | null> | undefined>(undefined);
  const [frameTimes, setFrameTimes] = useState<number[] | null>(null);
  const [fpsVerified, setFpsVerified] = useState(false);

  const captures = useMemo(() => node.data.frameCaptures ?? [], [node.data.frameCaptures]);
  const sourceTitle = (node.data.title || '未命名视频').trim() || '未命名视频';
  const crossOrigin = videoCrossOriginForCanvas(source);

  useLayoutEffect(() => {
    const opener = document.activeElement;
    return () => {
      requestAnimationFrame(() => {
        if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body) {
          opener.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  useLayoutEffect(() => {
    const root = workbenchRef.current;
    if (!root) return;
    if (nativeHost) {
      headerRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!(root instanceof HTMLDialogElement)) return;
    if (minimized) {
      restoreRef.current?.focus({ preventScroll: true });
      return;
    }
    root.showModal();
    headerRef.current?.focus({ preventScroll: true });
    return () => root.close();
  }, [minimized, nativeHost]);

  const stateRef = useRef({
    fps,
    frameTimes,
    duration,
    currentTime,
    readOnly,
    node,
    sourceTitle,
    onSyncPlaybackTime,
  });
  stateRef.current = {
    fps,
    frameTimes,
    duration,
    currentTime,
    readOnly,
    node,
    sourceTitle,
    onSyncPlaybackTime,
  };

  // Index the original timestamps in the background. The viewer can open immediately.
  useEffect(() => {
    let alive = true;
    const api = window.fieldVideoImports;
    const asset = {
      nativeProjectId: node.data.nativeProjectId,
      nativeAssetId: node.data.nativeAssetId,
      url: node.data.url,
    };
    if (!asset.nativeAssetId && !asset.url?.startsWith('field-media://')) return;
    const indexing = api?.readVideoFrameTimes?.(asset).catch(() => null);
    pendingFrameTimes.current = indexing;
    void indexing?.then(times => { if (alive) setFrameTimes(times); });
    void api?.probeVideoMeta?.(asset).then(meta => {
      if (!alive || !meta) return;
      if (meta.fps && meta.fps >= 1 && meta.fps <= 240) { setFps(meta.fps); setFpsVerified(true); }
      if (meta.width && meta.height) setDimensions({ width: meta.width, height: meta.height });
      if (meta.duration && meta.duration > 0) setDuration(prev => (prev > 0 ? prev : meta.duration!));
    }).catch(() => {});
    return () => { alive = false; pendingFrameTimes.current = undefined; };
  }, [node.id, node.data.nativeProjectId, node.data.nativeAssetId, node.data.url]);

  // Keep canvas playback position updated when leaving the workbench.
  const pauseAndSync = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      video.pause();
      if (video.readyState >= 1 && Number.isFinite(video.currentTime)) {
        stateRef.current.onSyncPlaybackTime?.(stateRef.current.node.id, video.currentTime);
      }
    }
  }, []);
  const handleClose = useCallback(() => {
    pauseAndSync();
    onClose();
  }, [onClose, pauseAndSync]);

  useLayoutEffect(() => {
    if (!isNative()) return;
    const nativeWindow = openNativeShotWindow(handleClose, pauseAndSync);
    setNativeHost(nativeWindow?.host ?? null);
    return nativeWindow?.dispose;
  }, [handleClose, pauseAndSync]);

  useEffect(() => {
    if (nativeHost) nativeHost.ownerDocument.title = `拉片工作台 · ${sourceTitle}`;
  }, [nativeHost, sourceTitle]);

  const seekToTime = useCallback((targetTime: number, pauseFirst = true) => {
    const video = videoRef.current;
    const maxDur = stateRef.current.duration;
    const clamped = Math.max(0, maxDur > 0 ? Math.min(targetTime, maxDur) : targetTime);
    setCurrentTime(clamped);
    if (!video) return;
    if (pauseFirst && !video.paused) video.pause();
    try {
      video.currentTime = clamped;
    } catch {
      // Media still opening; loadedmetadata will apply initialTime
    }
  }, []);

  const readPlaybackTime = useCallback(() => videoRef.current?.currentTime ?? stateRef.current.currentTime, []);

  const stepByFrames = useCallback((deltaFrames: number) => {
    const video = videoRef.current;
    if (video && !video.paused) video.pause();
    const liveTime = video && Number.isFinite(video.currentTime) ? video.currentTime : stateRef.current.currentTime;
    const liveDur = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : stateRef.current.duration;
    const times = stateRef.current.frameTimes;
    const frame = times?.length ? Math.max(0, Math.min(times.length - 1, indexedShotFrame(times, liveTime) + deltaFrames)) : 0;
    const next = times?.length ? { frame, time: indexedShotTime(times, frame, liveDur) }
      : stepVideoFrame(liveTime, deltaFrames, stateRef.current.fps, liveDur);
    setCurrentTime(next.time);
    setActiveCaptureId(null);
    if (video) {
      try {
        video.currentTime = next.time;
      } catch {
        // Ignore transient seek error before metadata
      }
    }
    return next;
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      if (video.ended) video.currentTime = 0;
      video.playbackRate = playbackRate;
      void Promise.resolve(video.play()).catch(() => setPlaying(false));
    } else {
      video.pause();
    }
  }, [playbackRate]);

  const applyPlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, []);

  const jumpRelativeCapture = useCallback((direction: -1 | 1) => {
    if (!captures.length) return;
    const liveTime = videoRef.current?.currentTime ?? stateRef.current.currentTime;
    const eps = 0.04;
    let target: FrameCapture | undefined;
    if (direction > 0) {
      target = captures.find(item => item.time > liveTime + eps) ?? captures[0];
    } else {
      for (let i = captures.length - 1; i >= 0; i--) {
        if (captures[i].time < liveTime - eps) { target = captures[i]; break; }
      }
      target ??= captures[captures.length - 1];
    }
    if (!target) return;
    setActiveCaptureId(target.id);
    seekToTime(target.time, true);
    listRef.current?.querySelector<HTMLElement>(`[data-capture-id="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [captures, seekToTime]);

  // Silent, zero-dialog frame capture (`S` key or button click)
  const captureCurrentFrame = useCallback(async () => {
    if (stateRef.current.readOnly) {
      notify('当前窗口为只读状态，无法保存截帧');
      return;
    }
    const video = videoRef.current;
    if (!video || !source) {
      notify('视频尚未就绪，无法截取画面');
      return;
    }
    const snapTime = Number.isFinite(video.currentTime) ? Math.max(0, video.currentTime) : stateRef.current.currentTime;
    const snapTitle = stateRef.current.sourceTitle;
    const snapNode = stateRef.current.node;

    if (captureLock.current) return;
    captureLock.current = true;
    setCapturing(true);
    try {
      let blob: Blob | null = null;
      let width: number | undefined;
      let height: number | undefined;
      const nativeCapture = window.fieldVideoImports?.captureVideoFrame;
      const hasNativeOriginal = !!snapNode.data.nativeAssetId || snapNode.data.url?.startsWith('field-media://');
      let snapFps = stateRef.current.fps;
      let frame = timeToFrameIndex(snapTime, snapFps);
      let captureTime = snapTime;

      if (nativeCapture && hasNativeOriginal) {
        const times = stateRef.current.frameTimes ?? await pendingFrameTimes.current;
        snapFps = stateRef.current.fps;
        if (times?.length) {
          frame = indexedShotFrame(times, snapTime);
          captureTime = indexedShotTime(times, frame, stateRef.current.duration);
        } else {
          const total = totalVideoFrames(stateRef.current.duration, snapFps);
          frame = Math.min(total ? total - 1 : Infinity, timeToFrameIndex(snapTime, snapFps));
        }
        const result = await nativeCapture({
          nativeProjectId: snapNode.data.nativeProjectId,
          nativeAssetId: snapNode.data.nativeAssetId,
          url: snapNode.data.url,
          timeSeconds: nativeShotSeekTime(times?.length ? captureTime : frame / snapFps, snapFps, times ?? undefined),
        });
        if (!result?.bytes?.byteLength) {
          notify('无法从原视频截帧，请检查原视频是否可用');
          return;
        }
        blob = new Blob([new Uint8Array(result.bytes)], { type: result.mime || 'image/jpeg' });
        // Read the exported image itself: rotation and non-square pixels can change its dimensions.
        try {
          const image = await createImageBitmap(blob);
          width = image.width;
          height = image.height;
          image.close();
        } catch {
          width = result.width;
          height = result.height;
        }
      } else {
        if (video.seeking) {
          await new Promise<void>(resolve => {
            const finish = () => {
              video.removeEventListener('seeked', finish);
              window.clearTimeout(timeout);
              resolve();
            };
            const timeout = window.setTimeout(finish, 1500);
            video.addEventListener('seeked', finish, { once: true });
          });
          if (video.seeking || Math.abs(video.currentTime - snapTime) > 0.005) {
            notify('画面仍在定位，请稍候再截帧');
            return;
          }
        }
        const htmlCapture = await captureHtmlVideoFrameBlob(video, 0.92).catch(() => null);
        if (htmlCapture) {
          blob = htmlCapture.blob;
          width = htmlCapture.width;
          height = htmlCapture.height;
        }
      }

      if (!blob || !blob.size) {
        notify('当前画面尚未加载完成，请稍候再试');
        return;
      }

      const tc = formatFrameTimecode(captureTime, snapFps, frame);
      const filename = buildShotCaptureFilename(snapTitle, tc, frame, 'jpg');
      const mediaRecord = await saveMedia(blob, filename);
      const captureRecord = createFrameCaptureRecord({
        mediaId: mediaRecord.id,
        time: captureTime,
        fps: snapFps,
        frame,
        sourceTitle: snapTitle,
        width,
        height,
      });

      if (!onAddCapture(snapNode.id, captureRecord)) {
        notify('截图未写入项目，请确认视频卡片仍可编辑');
        return;
      }
      latestCaptureIdRef.current = captureRecord.id;
      setActiveCaptureId(captureRecord.id);
      setShutterFlash(prev => ({ frame: captureRecord.frame, timecode: captureRecord.timecode, key: (prev?.key ?? 0) + 1 }));
    } catch (error) {
      notify(`截帧保存失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      captureLock.current = false;
      setCapturing(false);
    }
  }, [notify, onAddCapture, source]);

  // Auto-scroll right rail to newly captured frame
  useEffect(() => {
    const latestId = latestCaptureIdRef.current;
    if (!latestId || !listRef.current) return;
    if (!captures.some(item => item.id === latestId)) return;
    latestCaptureIdRef.current = null;
    const cardEl = listRef.current.querySelector<HTMLElement>(`[data-capture-id="${CSS.escape(latestId)}"]`);
    cardEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [captures]);

  // Clear shutter badge after 1.1s without interrupting rapid captures
  useEffect(() => {
    if (!shutterFlash) return;
    const timer = window.setTimeout(() => setShutterFlash(null), 1100);
    return () => window.clearTimeout(timer);
  }, [shutterFlash]);

  // Decode-aware hold-to-step controller (for both keyboard Arrow hold and UI button pointer hold)
  const holdCleanupRef = useRef<(() => void) | null>(null);
  const stopHoldStep = useCallback(() => {
    holdCleanupRef.current?.();
    holdCleanupRef.current = null;
  }, []);

  const startHoldStep = useCallback((deltaFrames: number) => {
    stopHoldStep();
    stepByFrames(deltaFrames);
    const view = workbenchRef.current?.ownerDocument.defaultView ?? window;

    let cancelled = false;
    let delayTimer = 0;
    let stepTimer = 0;

    const scheduleNext = () => {
      if (cancelled) return;
      stepTimer = view.setTimeout(() => {
        if (cancelled) return;
        const video = videoRef.current;
        if (video?.seeking) {
          let settled = false;
          const proceed = () => {
            if (settled || cancelled) return;
            settled = true;
            video.removeEventListener('seeked', proceed);
            stepByFrames(deltaFrames);
            scheduleNext();
          };
          video.addEventListener('seeked', proceed, { once: true });
          view.setTimeout(proceed, 85);
          return;
        }
        stepByFrames(deltaFrames);
        scheduleNext();
      }, HOLD_STEP_INTERVAL_MS);
    };

    delayTimer = view.setTimeout(scheduleNext, HOLD_INITIAL_DELAY_MS);
    holdCleanupRef.current = () => {
      cancelled = true;
      view.clearTimeout(delayTimer);
      view.clearTimeout(stepTimer);
    };
  }, [stepByFrames, stopHoldStep]);

  useEffect(() => () => stopHoldStep(), [stopHoldStep]);

  // Dedicated keyboard shortcuts inside ShotWorkbench:
  // S captures, arrows step, and Space toggles playback. Escape is handled by the native dialog.
  useEffect(() => {
    const root = workbenchRef.current;
    const view = root?.ownerDocument.defaultView;
    if (!root || !view || minimized) return;
    let heldKey: 'ArrowLeft' | 'ArrowRight' | null = null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (!nativeHost && !root.matches(':modal')) return;
      const target = event.target instanceof view.Element ? event.target : null;
      if (target?.closest('dialog[open]:not(.shot-workbench)')) return;
      if (target?.closest('[data-shot-tag-picker], .toast-stack')) return;
      if (target?.closest('input:not([type="range"]), textarea, select, [contenteditable="true"]')) return;
      if (target?.closest('[data-timeline-navigation]') && event.key.startsWith('Arrow')) return;

      if (nativeHost && event.key === 'Escape' && !root.querySelector(':popover-open')) {
        event.preventDefault();
        handleClose();
        return;
      }

      if ((event.code === 'Space' || event.key === ' ') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (target?.closest('[data-shot-window-controls]')) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) togglePlay();
        return;
      }

      if ((event.key === 's' || event.key === 'S') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void captureCurrentFrame();
        return;
      }

      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        const lower = event.key.toLowerCase();
        if (lower === 'k') {
          event.preventDefault();
          event.stopPropagation();
          videoRef.current?.pause();
          return;
        }
        if (lower === 'l') {
          event.preventDefault();
          event.stopPropagation();
          const video = videoRef.current;
          if (!video) return;
          if (video.paused || video.ended) {
            if (video.ended) video.currentTime = 0;
            video.playbackRate = playbackRate;
            void Promise.resolve(video.play()).catch(() => setPlaying(false));
          } else {
            const idx = SHOT_PLAYBACK_RATES.findIndex(r => r > playbackRate + 0.01);
            if (idx >= 0) applyPlaybackRate(SHOT_PLAYBACK_RATES[idx]);
          }
          return;
        }
        if (lower === 'j') {
          event.preventDefault();
          event.stopPropagation();
          const video = videoRef.current;
          if (!video) return;
          if (!video.paused && playbackRate > 0.5) {
            const slower = [...SHOT_PLAYBACK_RATES].reverse().find(r => r < playbackRate - 0.01) ?? 0.25;
            applyPlaybackRate(slower);
          } else {
            seekToTime(Math.max(0, (video.currentTime || 0) - 1), true);
          }
          return;
        }
        if (event.key === '[') {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) jumpRelativeCapture(-1);
          return;
        }
        if (event.key === ']') {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) jumpRelativeCapture(1);
          return;
        }
      }

      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat || heldKey === event.key) return;
        heldKey = event.key;
        const base = event.key === 'ArrowLeft' ? -1 : 1;
        startHoldStep(event.shiftKey ? base * 10 : base);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === heldKey) {
        heldKey = null;
        stopHoldStep();
      }
    };

    const onBlur = () => {
      heldKey = null;
      stopHoldStep();
    };

    // Clicking a non-focusable part of the window can send subsequent keys to its body.
    view.addEventListener('keydown', onKeyDown, true);
    view.addEventListener('keyup', onKeyUp, true);
    view.addEventListener('blur', onBlur);
    return () => {
      view.removeEventListener('keydown', onKeyDown, true);
      view.removeEventListener('keyup', onKeyUp, true);
      view.removeEventListener('blur', onBlur);
      stopHoldStep();
    };
  }, [applyPlaybackRate, captureCurrentFrame, handleClose, jumpRelativeCapture, minimized, nativeHost, playbackRate, seekToTime, startHoldStep, stopHoldStep, togglePlay]);

  const captureTagStats = useMemo(() => {
    const counts = new Map<string, number>();
    let untagged = 0;
    for (const capture of captures) {
      const t = capture.tag?.trim();
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
      else untagged++;
    }
    return { counts: [...counts.entries()], untagged };
  }, [captures]);

  const effectiveFilter = tagFilter === '__all__' || tagFilter === '__untagged__' || captureTagStats.counts.some(([t]) => t === tagFilter)
    ? tagFilter
    : '__all__';

  const visibleCaptures = useMemo(() => {
    if (effectiveFilter === '__all__') return captures;
    if (effectiveFilter === '__untagged__') return captures.filter(c => !c.tag?.trim());
    return captures.filter(c => c.tag?.trim() === effectiveFilter);
  }, [captures, effectiveFilter]);

  const totalFrames = frameTimes?.length ?? totalVideoFrames(duration, fps);
  const frameAtTime = (time: number) => frameTimes?.length ? indexedShotFrame(frameTimes, time)
    : Math.min(totalFrames ? totalFrames - 1 : Infinity, timeToFrameIndex(time, fps));
  const currentFrame = frameAtTime(currentTime);
  const currentTimecode = formatFrameTimecode(currentTime, fps, currentFrame);
  const totalTimecode = formatFrameTimecode(duration, fps, totalFrames);
  if (nativeHost === undefined) return null;
  const Surface = nativeHost ? 'div' : 'dialog';
  const workbench = (
    <Surface ref={(element: HTMLElement | null) => { workbenchRef.current = element; }}
      className={`shot-workbench${nativeHost ? ' is-native' : maximized ? ' is-maximized' : ''}`}
      data-shot-overlay={minimized ? undefined : ''} aria-label={`拉片工作台：${sourceTitle}`}
      onCancel={event => { event.preventDefault(); handleClose(); }}>
      <header ref={headerRef} className="shot-workbench__header" tabIndex={-1}>
        {!nativeHost && <div className="shot-window__controls" role="group" aria-label="窗口控制" data-shot-window-controls>
          <button type="button" className="shot-window__control"
            onClick={handleClose} aria-label="关闭拉片工作台" title="关闭（Esc）">
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
          <button type="button" className="shot-window__control"
            onClick={() => { stopHoldStep(); pauseAndSync(); onMinimizedChange(true); }} aria-label="收起拉片工作台" title="收起">
            <Minus size={14} strokeWidth={2} aria-hidden="true" />
          </button>
          <button type="button" className="shot-window__control"
            onClick={() => setMaximized(value => !value)} aria-label={`${maximized ? '还原' : '放大'}拉片工作台`} title={maximized ? '还原' : '放大'}>
            {maximized ? <Minimize2 size={14} strokeWidth={2} aria-hidden="true" /> : <Maximize2 size={14} strokeWidth={2} aria-hidden="true" />}
          </button>
        </div>}
        <div className="shot-workbench__title-group">
          <Film size={16} strokeWidth={1.75} className="shot-workbench__film-icon" aria-hidden="true" />
          <h2 className="shot-workbench__title" title={sourceTitle}>{sourceTitle}</h2>
          <span className="shot-workbench__spec tabular">
            {formatFpsLabel(fps)}{!fpsVerified ? '（估算）' : !frameTimes ? '（步进估算）' : ''}
          </span>
          {dimensions && (
            <span className="shot-workbench__spec tabular">{dimensions.width}×{dimensions.height}</span>
          )}
        </div>

        <div className="shot-workbench__shortcuts" aria-label="快捷键提示">
          <span className="shot-shortcut-pill"><kbd>S</kbd> 截帧</span>
          <span className="shot-shortcut-pill"><kbd>←</kbd><kbd>→</kbd> 逐帧（Shift×10）</span>
          <span className="shot-shortcut-pill"><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> 变速播放</span>
          <span className="shot-shortcut-pill"><kbd>[</kbd><kbd>]</kbd> 切截帧</span>
          <span className="shot-shortcut-pill"><kbd>Esc</kbd> 退出</span>
        </div>
      </header>

      <div className="shot-workbench__body">
        <section className="shot-stage" aria-label="视频逐帧监视器">
          <div className="shot-stage__viewport" onClick={togglePlay}>
            {source ? (
              <video
                ref={videoRef}
                className="shot-stage__video"
                src={source}
                crossOrigin={crossOrigin}
                playsInline
                preload="auto"
                onLoadedMetadata={event => {
                  const player = event.currentTarget;
                  if (Number.isFinite(player.duration) && player.duration > 0) {
                    setDuration(player.duration);
                  }
                  if (player.videoWidth && player.videoHeight) {
                    setDimensions(prev => prev ?? { width: player.videoWidth, height: player.videoHeight });
                  }
                  if (initialTime > 0 && Math.abs(player.currentTime - initialTime) > 0.000001) {
                    try {
                      player.currentTime = Math.min(initialTime, player.duration || initialTime);
                    } catch { /* ignore */ }
                  }
                  setCurrentTime(player.currentTime || 0);
                }}
                onTimeUpdate={event => setCurrentTime(event.currentTarget.currentTime)}
                onSeeked={event => setCurrentTime(event.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={event => {
                  setPlaying(false);
                  setCurrentTime(event.currentTarget.currentTime);
                }}
                onEnded={() => setPlaying(false)}
              />
            ) : (
              <div className="shot-stage__empty">视频文件暂不可用</div>
            )}

            {shutterFlash && (
              <div key={shutterFlash.key} className="shot-stage__shutter" aria-live="polite">
                <div className="shot-stage__shutter-ring" />
                <span className="shot-stage__shutter-badge tabular">
                  <Camera size={13} strokeWidth={2.1} aria-hidden="true" />
                  已存 #{shutterFlash.frame} · {shutterFlash.timecode}
                </span>
              </div>
            )}
            <div ref={toastHostRef} className="shot-workbench__notifications" onClick={event => event.stopPropagation()} />
          </div>

          <div className="shot-controls">
            <div className="shot-transport">
              <div className="shot-readout tabular" aria-label="当前时间码与总时长">
                <span className="shot-readout__label">时间码</span>
                <strong className="shot-readout__value">{currentTimecode}</strong>
                <span className="shot-readout__sub">/ {totalTimecode}</span>
              </div>

              <div className="shot-transport__buttons" role="group" aria-label="逐帧与播放控制">
                <button
                  type="button"
                  className="shot-transport__btn"
                  aria-label="后退一帧"
                  title="后退一帧 (←，长按连续后退)"
                  onPointerDown={event => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    startHoldStep(-1);
                  }}
                  onPointerUp={stopHoldStep}
                  onPointerLeave={stopHoldStep}
                  onPointerCancel={stopHoldStep}
                  onClick={event => {
                    if (event.detail === 0) stepByFrames(-1);
                  }}
                >
                  <ChevronLeft size={18} strokeWidth={2} aria-hidden="true" />
                  <span>上一帧</span>
                </button>

                <button
                  type="button"
                  className="shot-transport__play"
                  onClick={togglePlay}
                  aria-label={playing ? '暂停' : '播放'}
                  title={playing ? '暂停 (Space)' : '播放 (Space)'}
                >
                  {playing
                    ? <Pause size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                    : <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />}
                </button>

                <button
                  type="button"
                  className="shot-transport__btn"
                  aria-label="前进一帧"
                  title="前进一帧 (→，长按连续前进)"
                  onPointerDown={event => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    startHoldStep(1);
                  }}
                  onPointerUp={stopHoldStep}
                  onPointerLeave={stopHoldStep}
                  onPointerCancel={stopHoldStep}
                  onClick={event => {
                    if (event.detail === 0) stepByFrames(1);
                  }}
                >
                  <span>下一帧</span>
                  <ChevronRight size={18} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              <div className="shot-transport__right">
                <div className="shot-speed-group" role="group" aria-label="播放倍速">
                  {SHOT_PLAYBACK_RATES.map(rate => (
                    <button
                      key={rate}
                      type="button"
                      className={`shot-speed-btn tabular${Math.abs(playbackRate - rate) < 0.01 ? ' is-active' : ''}`}
                      aria-pressed={Math.abs(playbackRate - rate) < 0.01}
                      title={`${rate}倍速播放`}
                      onClick={() => applyPlaybackRate(rate)}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="shot-capture-btn"
                  disabled={readOnly || !source || capturing}
                  onClick={() => void captureCurrentFrame()}
                  title="截取当前画面 (S)"
                >
                  <Camera size={15} strokeWidth={2} aria-hidden="true" />
                  <span>截帧保存 (S)</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <aside className="shot-rail" aria-label="截图">
          <div className="shot-rail__head">
            <div className="shot-rail__head-title">
              <h3 className="tabular">截图（{captures.length}）</h3>
              {confirmClearAll ? (
                <div className="shot-rail__confirm">
                  <button
                    type="button"
                    className="shot-rail__delete-all"
                    onClick={() => setConfirmClearAll(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="shot-rail__delete-all is-confirm"
                    disabled={readOnly || capturing}
                    onClick={() => {
                      const prevCount = captures.length;
                      setConfirmClearAll(false);
                      if (onDeleteAllCaptures(node.id)) {
                        setActiveCaptureId(null);
                        notify(`已删除全部 ${prevCount} 张截图`);
                      }
                    }}
                  >
                    确认清空
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="shot-rail__delete-all"
                  disabled={readOnly || capturing || captures.length === 0}
                  onClick={() => setConfirmClearAll(true)}
                >
                  全部删除
                </button>
              )}
            </div>
            {captures.length > 0 && (captureTagStats.counts.length > 0 || captureTagStats.untagged > 0) && (
              <div className="shot-rail__filters" role="group" aria-label="按标签筛选截图">
                <button
                  type="button"
                  className={`shot-rail__filter${effectiveFilter === '__all__' ? ' is-active' : ''}`}
                  aria-pressed={effectiveFilter === '__all__'}
                  onClick={() => setTagFilter('__all__')}
                >
                  全部 <span className="tabular">{captures.length}</span>
                </button>
                {captureTagStats.untagged > 0 && captureTagStats.counts.length > 0 && (
                  <button
                    type="button"
                    className={`shot-rail__filter${effectiveFilter === '__untagged__' ? ' is-active' : ''}`}
                    aria-pressed={effectiveFilter === '__untagged__'}
                    onClick={() => setTagFilter('__untagged__')}
                  >
                    未标记 <span className="tabular">{captureTagStats.untagged}</span>
                  </button>
                )}
                {captureTagStats.counts.map(([tag, count]) => (
                  <button
                    key={tag}
                    type="button"
                    className={`shot-rail__filter${effectiveFilter === tag ? ' is-active' : ''}`}
                    aria-pressed={effectiveFilter === tag}
                    onClick={() => setTagFilter(tag)}
                  >
                    {tag} <span className="tabular">{count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div ref={listRef} className="shot-rail__list" role="list">
            {captures.length === 0 ? (
              <div className="shot-rail__empty">
                <Camera size={24} strokeWidth={1.5} aria-hidden="true" />
                <p>还没有截取画面</p>
                <span>用 <kbd>←</kbd> <kbd>→</kbd> 停在想要的画面，按 <kbd>S</kbd> 即可无感保存</span>
              </div>
            ) : visibleCaptures.length === 0 ? (
              <div className="shot-rail__empty">
                <p>当前筛选下暂无截图</p>
                <button type="button" className="btn btn--line btn--sm" onClick={() => setTagFilter('__all__')}>查看全部</button>
              </div>
            ) : (
              visibleCaptures.map((capture, index) => {
                const thumbUrl = getMediaUrl(capture.mediaId);
                const selected = activeCaptureId === capture.id || Math.abs(capture.frame - currentFrame) === 0;
                return (
                  <article
                    key={capture.id}
                    role="listitem"
                    data-capture-id={capture.id}
                    className={`shot-item${selected ? ' is-current' : ''}`}
                    onClick={() => {
                      setActiveCaptureId(capture.id);
                      seekToTime(capture.time, true);
                    }}
                  >
                    <div className="shot-item__thumb">
                      {thumbUrl ? (
                        <img src={thumbUrl} alt={`${capture.sourceTitle} ${capture.timecode}`} loading="lazy" draggable={false} />
                      ) : (
                        <div className="shot-item__thumb-placeholder" />
                      )}
                      <span className="shot-item__index tabular">{index + 1}</span>
                      <ShotCaptureTag capture={capture} tags={tagOptions}
                        onSave={readOnly ? undefined : tag => onTagCapture(node.id, capture.id, tag)}
                        onDelete={readOnly ? undefined : tag => onDeleteTag(node.id, tag)} />
                    </div>

                    <div className="shot-item__meta">
                      <div className="shot-item__meta-row tabular">
                        <strong className="shot-item__timecode">{capture.timecode}</strong>
                        {capture.width && capture.height && (
                          <span className="shot-item__dim">{capture.width}×{capture.height}</span>
                        )}
                      </div>
                      <div className="shot-item__footer">
                        <p className="shot-item__source" title={capture.sourceTitle}>{capture.sourceTitle}</p>
                        <ShotCaptureActions
                          capture={capture}
                          url={thumbUrl}
                          notify={notify}
                          onDelete={readOnly ? undefined : () => {
                            const removed = capture;
                            if (activeCaptureId === capture.id) setActiveCaptureId(null);
                            onDeleteCapture(node.id, capture.id);
                            notify(`已删除截帧 ${removed.timecode}`, {
                              undo: () => {
                                onAddCapture(node.id, removed);
                                setActiveCaptureId(removed.id);
                              },
                            });
                          }}
                        />
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </aside>
      </div>
      <ShotTimeline
        duration={duration}
        fps={fps}
        source={source}
        crossOrigin={crossOrigin}
        currentTime={currentTime}
        currentFrame={currentFrame}
        currentTimecode={currentTimecode}
        playing={playing}
        captures={captures}
        activeCaptureId={activeCaptureId}
        formatPosition={time => {
          const frame = frameAtTime(time);
          return `${formatFrameTimecode(time, fps, frame)} · #${frame}`;
        }}
        getMediaUrl={getMediaUrl}
        readPlaybackTime={readPlaybackTime}
        onSeek={time => {
          setActiveCaptureId(null);
          seekToTime(time);
        }}
        onCapture={capture => {
          setActiveCaptureId(capture.id);
          seekToTime(capture.time);
          const row = listRef.current?.querySelector<HTMLElement>(`[data-capture-id="${CSS.escape(capture.id)}"]`);
          row?.scrollIntoView({ block: 'nearest' });
        }}
      />
    </Surface>
  );

  if (nativeHost) return createPortal(workbench, nativeHost);

  return (
    <>
      {minimized && (
        <button ref={restoreRef} type="button" className="btn shot-workbench__restore" data-shot-window-controls
          title={sourceTitle} onClick={() => onMinimizedChange(false)}>
          <Film size={16} strokeWidth={1.75} aria-hidden="true" />恢复拉片
        </button>
      )}
      {workbench}
    </>
  );
}
