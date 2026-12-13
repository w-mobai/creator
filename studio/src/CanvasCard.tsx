import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import { AudioLines, CircleAlert, ListTree, LoaderCircle } from 'lucide-react';
import { useCard } from './board-context';
import type { CardData } from './model';
import { canActivateCard } from './card-interaction';
import { isSampleAsset } from './templates';
import { getCardBounds } from './card-placement';
import { CardShell } from './cards/CardShell';
import { CardOverview } from './cards/CardOverview';
import { VideoCardBody, videoTitle } from './cards/VideoCardBody';
import { ImageCardBody } from './cards/ImageCardBody';
import { TranscriptCardBody } from './cards/TranscriptCardBody';
import { ScriptAnalysisCardBody } from './cards/ScriptAnalysisCardBody';
import { ConnectorPlus } from './cards/VideoConnectorPlus';
import { isTranscriptCard } from './app/useTranscriptTasks';
import { isImportPending, isImportStopped, kindDisplayName, platformLabel } from './cards/card-utils';
import { cardExtras, type CardBodyProps, type CardLod, type CardMedia, type ExcerptMark } from './cards/types';
import { useCanvasLod } from './canvas/lod';
import { isLocalVideoSource, knownMediaRatio, probeVideoRatio, rememberMediaRatio } from './cards/media-ratio';
import { firstCardPicture } from './pictures';
import { isScriptAnalysisCard } from './script-analysis';
import ShotCollectionStack from './ShotCollectionStack';

const NO_MARKS: readonly ExcerptMark[] = [];
const noop = () => {};

function CanvasCardView({ id, data, selected, width }: NodeProps<Node<CardData>>) {
  const board = useCard();
  const flow = useReactFlow<Node<CardData>>();
  const extras = cardExtras(board);
  const lod: CardLod = useCanvasLod();
  const transcriptCard = isTranscriptCard(data);
  const analysis = data.scriptAnalysis;
  const analysisCard = isScriptAnalysisCard(data);
  const analysisTask = data.scriptAnalysisTask;
  const analysisRunning = analysisTask?.status === 'running' && board.isScriptAnalysisRunning?.(id);
  const analysisVideoId = analysis ? board.getScriptAnalysisVideoId?.(data.citation?.nodeId) : undefined;
  const [menuOpen, setMenuOpen] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [posterError, setPosterError] = useState(false);
  const [, setCurrentTime] = useState(() => board.getVideoPlayback(id).time);
  const [playing, setPlaying] = useState(false);
  const mediaKey = data.kind === 'video' ? data.mediaId || data.url || data.poster : undefined;
  const [mediaRatio, setMediaRatio] = useState<number | undefined>(() => knownMediaRatio(mediaKey));
  const videoRef = useRef<HTMLVideoElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const source = board.getMediaUrl(data.mediaId) || data.url;
  const cachedMediaStatus = data.mediaId ? board.getMediaStatus?.(data.mediaId) : undefined;
  const unavailableMedia = !source && (cachedMediaStatus === 'missing' || cachedMediaStatus === 'error');
  const loadingMedia = !source && cachedMediaStatus === 'loading';
  const poster = !posterError ? data.poster : undefined;
  const sampleVideo = data.kind === 'video' && isSampleAsset(data.url);
  const playableKind = data.kind === 'video' && (!data.demo || sampleVideo);
  const activeVideo = playableKind && !!source && board.activeVideo === id;
  const playable = playableKind && !!source && !mediaError && !isImportPending(data.videoImport);
  const overview = lod === 'far' && !analysisCard && !transcriptCard && !playable && !activeVideo;
  const editable = !board.readOnly && board.tool !== 'hand';
  const hand = board.tool === 'hand';
  const mediaStateMessage = cachedMediaStatus === 'missing' ? '媒体文件未找到' : '媒体读取失败';
  const media: CardMedia = {
    source, poster, mediaError, loadingMedia, unavailableMedia, mediaStateMessage, setMediaError, setPosterError,
  };

  useEffect(() => { setMediaError(false); setPosterError(false); }, [source, data.poster]);
  useEffect(() => { setMediaRatio(knownMediaRatio(mediaKey)); }, [mediaKey]);

  const learnRatio = useCallback((ratio: number, from: 'poster' | 'film') => {
    setMediaRatio(current => (from === 'film' && current ? current : rememberMediaRatio(mediaKey, ratio) ?? current));
  }, [mediaKey]);

  const probeSource = data.kind === 'video' && !mediaRatio && !poster && !mediaError && !activeVideo
    && !isImportPending(data.videoImport) && isLocalVideoSource(source) ? source : undefined;
  useEffect(() => {
    if (!probeSource || !mediaKey) return;
    let alive = true;
    void probeVideoRatio(mediaKey, probeSource).then(ratio => { if (alive && ratio) setMediaRatio(current => current ?? ratio); });
    return () => { alive = false; };
  }, [probeSource, mediaKey]);

  useEffect(() => { if (overview || hand) setMenuOpen(false); }, [overview, hand]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as globalThis.Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menuOpen]);

  const bindPlayer = useCallback((player: HTMLVideoElement | null) => {
    videoRef.current = player;
    board.bindVideoPlayer(id, 'canvas', player);
  }, [id, source, board.bindVideoPlayer]);

  const capturePlayer = (player: HTMLVideoElement) => {
    board.captureVideoPlayback(id, 'canvas', player);
    setCurrentTime(Math.floor(player.currentTime));
    setPlaying(!player.paused);
  };

  useEffect(() => {
    const player = videoRef.current;
    if (!activeVideo || !player || player.readyState < 1) return;
    board.restoreVideoPlayback(id, 'canvas', player);
    setCurrentTime(Math.floor(player.currentTime));
    setPlaying(!player.paused);
  }, [activeVideo, board.videoPlaybackVersion, board.restoreVideoPlayback, id, source]);

  function beginPlayback() {
    if (!playableKind || !source) return;
    setMediaError(false);
    board.playVideo(activeVideo ? null : id);
  }

  function openCard() {
    setMenuOpen(false);
    if (data.kind === 'video') beginPlayback();
  }

  function activate(event: MouseEvent, action: () => void) {
    if (canActivateCard(board.tool, event) && event.detail < 2) action();
  }

  const hasWidth = typeof width === 'number' && Number.isFinite(width) && width > 0;
  const knownNode = !hasWidth ? flow.getNode(id) : undefined;
  const previewWidth = hasWidth ? width : knownNode ? getCardBounds({
    id, type: 'card', data, position: knownNode.position,
    style: typeof knownNode.style?.width === 'number' ? { width: knownNode.style.width } : undefined,
  }).width : undefined;

  const body: CardBodyProps = { id, data, board, activate, openCard, previewWidth };
  const title = data.kind === 'video' ? videoTitle(data) : (data.title || (transcriptCard ? '逐字稿' : '未命名'));
  const footer: ReactNode = data.kind === 'image' ? <span>{platformLabel(data, false)}</span> : null;

  const states = [
    isImportPending(data.videoImport) && 'is-importing',
    isImportStopped(data.videoImport) && 'is-failed',
    transcriptCard && (data.sourceStatus === 'failed' || data.sourceStatus === 'cancelled') && 'is-failed',
    analysisTask && !analysisRunning && 'is-failed',
    (unavailableMedia || mediaError) && (data.kind === 'video' || data.kind === 'image') && 'is-media-missing',
    extras.freshCardIds?.has(id) && 'is-fresh',
  ];

  const branch = data.kind === 'video' && playable && board.branchVideoToTranscript ? {
    title: '转逐字稿',
    description: '本机提取音频生成卡片',
    icon: AudioLines,
    run: (position?: { x: number; y: number }) => board.branchVideoToTranscript?.(id, position),
  } : transcriptCard && data.sourceStatus !== 'transcribing'
      && (data.transcript?.some(line => line.text.trim()) || data.body.trim()) && board.branchTranscriptToAnalysis ? {
    title: 'AI文案拆解',
    description: '用 DeepSeek 生成拆解卡片',
    icon: ListTree,
    run: (position?: { x: number; y: number }) => board.branchTranscriptToAnalysis?.(id, position),
  } : null;
  const rightConnector = editable && branch ? (
    <ConnectorPlus
      cardId={id}
      cardTitle={title}
      activate={activate}
      onConnectCard={targetId => board.connectCards?.(id, targetId) ?? false}
      action={branch}
    />
  ) : null;

  return (
    <CardShell
      id={id}
      data={data}
      board={board}
      tone="paper"
      variant={analysisCard ? 'script-analysis' : transcriptCard ? 'transcript' : undefined}
      selected={selected}
      activeVideo={activeVideo}
      overview={overview}
      lod={lod}
      hand={hand}
      editable={editable}
      noteEditing={false}
      menuOpen={menuOpen}
      setMenuOpen={setMenuOpen}
      menuRef={menuRef}
      activate={activate}
      openCard={openCard}
      beginNoteEditing={noop}
      kindName={analysisCard ? '文案拆解' : transcriptCard ? '逐字稿' : kindDisplayName(data)}
      title={title}
      states={states}
      actions={null}
      footer={footer}
      rightConnector={rightConnector}
      bodySourceHandle
      style={data.kind === 'video' && mediaRatio ? { '--media-ratio': String(mediaRatio) } as CSSProperties : undefined}
      contentKey={data.kind === 'video' ? mediaRatio : undefined}
      overviewLayer={overview && <CardOverview id={id} data={data} media={media} title={title} previewWidth={previewWidth} cover={firstCardPicture(data, board.getMediaUrl)} playing={activeVideo && playing} />}
    >
      {data.kind === 'video' && (
        <VideoCardBody
          {...body}
          media={media}
          activeVideo={activeVideo}
          playable={playable}
          bindPlayer={bindPlayer}
          capturePlayer={capturePlayer}
          beginPlayback={beginPlayback}
          marks={NO_MARKS}
          connectable={false}
          onRatio={learnRatio}
          playing={playing}
        />
      )}
      {data.kind === 'video' && !!data.frameCaptures?.length && <button type="button" className="shot-collection nodrag nowheel" onClick={event => { event.stopPropagation(); activate(event, () => board.openShots?.(id, true)); }} aria-label={`查看截帧合集，共${data.frameCaptures.length}张`}>
        <ShotCollectionStack frames={data.frameCaptures} getMediaUrl={board.getMediaUrl} />
        <span className="shot-collection__label" aria-hidden="true">截帧合集 <small>{data.frameCaptures.length}</small></span>
      </button>}
      {data.kind === 'image' && <ImageCardBody {...body} media={media} />}
      {transcriptCard && !analysisCard && <TranscriptCardBody {...body} />}
      {analysisTask && (
        <div className="field-transcript field-transcript--state card-drag-content" role={analysisRunning ? 'status' : 'alert'}>
          {analysisRunning
            ? <LoaderCircle size={24} strokeWidth={1.85} className="spin field-transcript__spinner" aria-hidden="true" />
            : <CircleAlert size={22} strokeWidth={1.85} className="field-transcript__alert" aria-hidden="true" />}
          <p className="field-transcript__status-text">
            {analysisRunning ? '正在拆解文案…' : analysisTask.status === 'failed'
              ? analysisTask.message : '上次拆解已中断，请从逐字稿重新发起。'}
          </p>
        </div>
      )}
      {analysis && (
        <ScriptAnalysisCardBody
          result={analysis}
          sourceTitle={data.citation?.title}
          onPlay={analysisVideoId ? time => {
            board.focusSource(analysisVideoId);
            board.playVideo(analysisVideoId, time);
          } : undefined}
        />
      )}
      <textarea ref={noteRef} hidden readOnly value="" />
    </CardShell>
  );
}

const CanvasCard = memo(
  CanvasCardView,
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected && previous.width === next.width,
);
export const nodeTypes = { card: CanvasCard };
export default CanvasCard;
