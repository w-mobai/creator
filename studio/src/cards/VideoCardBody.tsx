import { useCallback, useSyncExternalStore } from 'react';
import { CircleAlert, Film, LoaderCircle, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import type { VideoImportState } from '../model';
import { getSourceUrl } from '../media-source';
import { importStateLabels, isImportPending, isImportStopped, webLink } from './card-utils';
import { CardPlayer, clockLabel } from './CardPlayer';
import { MediaProblem, mediaProblem, mediaProblemKind } from './MediaProblem';
import type { CardBodyProps, CardMedia, ExcerptMark } from './types';

interface VideoCardBodyProps extends CardBodyProps {
  media: CardMedia;
  activeVideo: boolean;
  playable: boolean;
  bindPlayer: (player: HTMLVideoElement | null) => void;
  capturePlayer: (player: HTMLVideoElement) => void;
  beginPlayback: () => void;
  marks: readonly ExcerptMark[];
  connectable: boolean;
  onRatio: (ratio: number, from: 'poster' | 'film') => void;
  playing: boolean;
}

const noop = () => {};
export function VideoCardBody(props: VideoCardBodyProps) {
  const { id, data, board, activate, openCard, media, activeVideo, playable, bindPlayer, capturePlayer, beginPlayback, onRatio, playing } = props;
  const { source, poster, mediaError, loadingMedia, unavailableMedia, setMediaError, setPosterError } = media;
  const importTask = data.videoImport;
  const importPending = isImportPending(importTask);
  const problem = unavailableMedia || mediaError ? mediaProblemKind(mediaError, data.mediaId ? board.getMediaStatus?.(data.mediaId) : undefined) ?? 'undecodable' : undefined;
  const problemCopy = problem && mediaProblem('video', problem, id, data, board, openCard, () => setMediaError(false));
  const initialTime = board.getVideoPlayback(id).time;
  const { getVideoPlayback, subscribeVideoPlayback, toggleVideoMute, setVideoPlaybackRate } = board;
  const subscribeMute = useCallback((listener: () => void) => subscribeVideoPlayback?.(id, listener) ?? noop, [id, subscribeVideoPlayback]);
  const readMuted = () => getVideoPlayback(id).muted ?? false;
  const readRate = () => getVideoPlayback(id).playbackRate ?? 1;
  const muted = useSyncExternalStore(subscribeMute, readMuted, readMuted);
  const playbackRate = useSyncExternalStore(subscribeMute, readRate, readRate);
  const CARD_RATES = [1, 1.25, 1.5, 2, 0.5] as const;
  const nextRate = () => {
    const idx = CARD_RATES.findIndex(r => Math.abs(r - playbackRate) < 0.01);
    return CARD_RATES[(idx + 1) % CARD_RATES.length];
  };
  const rateLabel = `${Number(playbackRate.toFixed(2))}x`;
  const rateAction = playable && setVideoPlaybackRate && (
    <button
      type="button"
      className={`field-card__player-rate nodrag nowheel${Math.abs(playbackRate - 1) > 0.01 ? ' is-modified' : ''}`}
      aria-label={`播放倍速 ${rateLabel}，点击切换倍速`}
      title={`倍速 ${rateLabel}（点击切换）`}
      onClick={event => activate(event, () => setVideoPlaybackRate(id, nextRate()))}
    >
      {rateLabel}
    </button>
  );
  const muteLabel = muted ? '取消静音' : '静音';
  const muteAction = playable && toggleVideoMute && (
    <button
      type="button"
      className="field-card__player-icon nodrag nowheel"
      aria-label={`${muteLabel}：${data.title}`}
      title={muteLabel}
      onClick={event => activate(event, () => toggleVideoMute(id))}
    >
      {muted ? <VolumeX size={17} aria-hidden="true" /> : <Volume2 size={17} aria-hidden="true" />}
    </button>
  );
  const shotAction = playable && (
    <button
      type="button"
      className="video-shot-entry nodrag nowheel"
      aria-label={`打开拉片工作台：${data.title}`}
      title="拉片"
      onClick={event => {
        event.stopPropagation();
        activate(event, () => board.openShots?.(id));
      }}
    >
      拉片
    </button>
  );

  return (
    <div className={`field-card__video card-drag-content${poster ? ' has-poster' : ''}`}>
      {activeVideo && !mediaError ? (
        <CardPlayer
          title={data.title}
          source={source}
          poster={poster}
          storedDuration={data.duration}
          initialTime={initialTime}
          activate={activate}
          bindPlayer={bindPlayer}
          capturePlayer={capturePlayer}
          onMetadata={player => {
            if (player.videoWidth && player.videoHeight) onRatio(player.videoWidth / player.videoHeight, 'film');
            board.restoreVideoPlayback(id, 'canvas', player);
            capturePlayer(player);
          }}
          onError={() => {
            setMediaError(true);
            board.playVideo(null);
          }}
          onClock={noop}
          playing={playing}
          shotAction={shotAction}
          rateAction={rateAction}
          muteAction={muteAction}
        />
      ) : (
        <div className={`field-card__poster-button card-drag-content${playable ? ' is-playable' : ''}`}>
          {poster ? (
            <img
              src={poster}
              alt=""
              draggable={false}
              onLoad={event => {
                const image = event.currentTarget;
                if (image.naturalWidth && image.naturalHeight) onRatio(image.naturalWidth / image.naturalHeight, 'poster');
              }}
              onError={() => setPosterError(true)}
            />
          ) : (
            <VideoPlaceholder
              data={data}
              source={source}
              mediaError={mediaError}
              loadingMedia={loadingMedia}
              unavailableMedia={unavailableMedia}
              importTask={importTask}
            />
          )}
          {playable && (
            <div className="field-card__player is-paused">
              <div className="field-card__player-bar">
                <button
                  type="button"
                  className="field-card__play nodrag nowheel"
                  onClick={event => activate(event, beginPlayback)}
                  aria-label={`播放：${data.title}`}
                  title="播放"
                >
                  <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  {!!data.duration && <span className="field-card__player-time tabular" aria-hidden="true">{clockLabel(initialTime)} / {clockLabel(data.duration)}</span>}
                </button>
                {rateAction}
                {muteAction}
              </div>
              {shotAction}
            </div>
          )}
          {!playable && !!data.duration && !importPending && <span className="field-card__duration">{clockLabel(data.duration)}</span>}
        </div>
      )}
      {problemCopy && !importTask && <MediaProblem message={problemCopy.message} detail={problemCopy.detail} action={problemCopy.action} activate={activate} />}
      {importTask && <VideoImportBlock id={id} data={data} board={board} activate={activate} openCard={openCard} importTask={importTask} />}
    </div>
  );
}

function VideoPlaceholder({ data, source, mediaError, loadingMedia, unavailableMedia, importTask }: {
  data: CardBodyProps['data'];
  source?: string;
  mediaError: boolean;
  loadingMedia: boolean;
  unavailableMedia: boolean;
  importTask?: VideoImportState;
}) {
  if (loadingMedia) return <div className="field-card__media-placeholder"><LoaderCircle size={22} strokeWidth={1.6} className="spin" /></div>;
  if (unavailableMedia || mediaError || isImportStopped(importTask)) return <div className="field-card__media-placeholder" />;
  if (importTask && isImportPending(importTask)) {
    const progress = importTask.progress !== undefined && Number.isFinite(importTask.progress) ? ` ${Math.round(importTask.progress)}%` : '';
    const statusText = `${importStateLabels[importTask.status]}${progress}`;
    return (
      <div className="field-card__media-placeholder">
        <LoaderCircle size={20} strokeWidth={1.75} className="spin" />
        <span>{statusText}</span>
      </div>
    );
  }
  return (
    <div className="field-card__media-placeholder">
      <Film size={24} strokeWidth={1.5} />
      {!source && !importTask && !data.demo && <span>还没有视频文件</span>}
    </div>
  );
}

function VideoImportBlock({ id, data, board, activate, importTask }: CardBodyProps & { importTask: VideoImportState }) {
  const pending = isImportPending(importTask);
  const stopped = isImportStopped(importTask);
  const importSource = webLink(getSourceUrl(data));
  const actionPending = board.videoImportActionPending(id);
  const progress = importTask.progress;
  const known = pending && progress !== undefined && Number.isFinite(progress);

  return (
    <div className={`field-card__import nodrag nowheel is-${importTask.status}`} data-testid={`card-video-import-${id}`}>
      {pending && (
        <>
          <div
            className={`field-card__progress${known ? '' : ' is-indeterminate'}`}
            role="progressbar"
            aria-label={`${data.title} 下载进度`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={known ? Math.round(progress!) : undefined}
          >
            <span style={known ? { width: `${Math.max(2, Math.min(100, progress!))}%` } : undefined} />
          </div>
          <div className="field-card__import-actions">
            <button
              className="field-card__btn"
              disabled={board.readOnly || actionPending}
              onClick={event => activate(event, () => board.cancelVideoImport(id))}
              aria-label={`取消视频下载：${data.title}`}
              title={board.readOnly ? '当前窗口只读' : undefined}
            >
              {actionPending ? '正在取消…' : '取消'}
            </button>
          </div>
        </>
      )}
      {stopped && (
        <div className="field-card__problem" role="status">
          <span className="field-card__problem-text" title={importTask.error || importTask.message}>
            <CircleAlert size={14} aria-hidden="true" />
            <span>{importTask.error || importTask.message || '下载未完成，请检查网络或 Downie 4 状态后重试。'}</span>
          </span>
          <span className="field-card__problem-actions">
            <button
              className="field-card__btn"
              disabled={board.readOnly || actionPending || !board.videoImportAvailable}
              title={board.readOnly ? '当前窗口只读' : board.videoImportAvailable ? undefined : '需要桌面版'}
              onClick={event => activate(event, () => board.retryVideoImport(id))}
              aria-label={`重试视频下载：${data.title}`}
            >
              <RotateCcw size={13} aria-hidden="true" />
              {actionPending ? '正在重试…' : '重试'}
            </button>
            {importSource && (
              <a className="field-card__quiet-link" href={importSource.href} target="_blank" rel="noopener noreferrer">原始来源</a>
            )}
          </span>
        </div>
      )}
      {importTask.status === 'completed' && <span className="sr-only" role="status">视频下载已完成</span>}
      {importTask.status === 'cancelled' && <span className="sr-only" role="status">视频下载已取消</span>}
    </div>
  );
}

export function VideoCardActions(): null {
  return null;
}

export function videoTitle(data: CardBodyProps['data']) {
  const title = data.title || '未命名视频';
  return isImportStopped(data.videoImport) ? `下载未完成：${title}` : title;
}
