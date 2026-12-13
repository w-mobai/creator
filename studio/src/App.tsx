import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, ReactFlowProvider, useReactFlow, useStoreApi, type Node } from '@xyflow/react';
import { FileVideo, Upload } from 'lucide-react';
import type { CardData } from './model';
import { BoardContext, CardContext, type BoardActions, type CardActions } from './board-context';
import { registerCanvasContainer, useCanvasOverlay } from './canvas/safe-area';
import { canActivateCard, isCardControlTarget } from './card-interaction';
import { nodeTypes } from './CanvasCard';
import ShotWorkbench from './ShotWorkbench';
import VideoBreakdown from './VideoBreakdown';
import ShotGalleryDialog from './dialogs/ShotGalleryDialog';
import { StartScriptAnalysisDialog } from './dialogs/ScriptAnalysisDialog';
import { clearShotTagFromNode, insertFrameCapture, removeFrameCapture, removeShotCaptureTag, setShotCaptureTag, shotCaptureTags } from './shot-workbench';
import type { Board, BoardNode, FrameCapture } from './model';
import { onCardCommand } from './cards/CardMenu';
import { isImportPending, isImportStopped } from './cards/card-utils';
import { resolveAllCardOverlaps } from './card-collision';
import { alignCards, type CardAlignment } from './card-movement';
import { resetCardSize } from './card-size';
import { STORAGE_LIMITS } from './storage';
import type { CommandActionId } from './command-palette';
import CanvasQuickBar from './shell/CanvasQuickBar';
import { motionDuration } from './motion';
import { isNative } from './native';
import { isSampleAsset } from './templates';
import { isVideoImportAvailable } from './video-import';
import { resolveSpaceVideoAction } from './video-playback';
import type { CanvasRevealRequest, CanvasTool, Modal, ProjectSection } from './app/types';
import { errorMessage } from './app/utils';
import { pendingImport } from './app/video-links';
import { canvasAriaLabels } from './app/canvas-config';
import { useAgentBoardSync } from './app/useAgentBoardSync';
import { nodeSelector, focusCanvasStart } from './app/studio-dom';
import { LoadErrorScreen, LoadingScreen } from './shell/RecoveryScreens';
import Sidebar from './shell/Sidebar';
import TopBar from './shell/TopBar';
import StatusBanners from './shell/StatusBanners';
import CanvasLayers from './shell/CanvasLayers';
import { CanvasLod, settleCanvasZoom } from './canvas/lod';
import EmptyCanvas from './shell/EmptyCanvas';
import StoryboardSection from './shell/StoryboardSection';
import CanvasToolbar from './shell/CanvasToolbar';
import CanvasRail from './shell/CanvasRail';
import RadarButton from './shell/RadarButton';
import ZoomControls from './shell/ZoomControls';
import CanvasContextMenu from './shell/CanvasContextMenu';
import Toasts, { showToast, inferToastTone, type ToastOptions } from './shell/Toasts';
import ModalShell from './shell/ModalShell';
import HiddenFileInputs from './shell/HiddenFileInputs';
import { ImportDialog, VideoImportsDialog, VideoDraftsDialog, SettingsDialog, NewBoardDialog, DirectoryRecoveryDialog, CommandPaletteDialog, useIdlePreload } from './app/lazy-chunks';
import { isVideoStillReferenced, restoreVideoDraft, unreferencedDraftMediaIds } from './video-drafts';
import { useWorkspaceStore } from './app/useWorkspaceStore';
import { useBoardHistory } from './app/useBoardHistory';
import { useMediaUrls } from './app/useMediaUrls';
import { useCanvasViewport, useRevealFollow } from './app/useCanvasViewport';
import { usePlayback } from './app/usePlayback';
import { useVideoTasks, useVideoTaskRecovery } from './app/useVideoTasks';
import { useCardCommands } from './app/useCardCommands';
import { useBoardManagement } from './app/useBoardManagement';
import { useImportFlows } from './app/useImportFlows';
import { useCardExtras } from './app/useCardExtras';
import { useSnapGuides, useCanvasHandlers, usePaneMarquee } from './app/useCanvasInteraction';
import { useKeyboardModality, useSpacePan, useVideoSeekKeys, useGlobalShortcuts } from './app/useGlobalKeys';
import { useDialogFocus, useCoverLayer } from './app/useFocusLayers';
import { useFlowNodes } from './app/useFlowNodes';
import { useTranscriptTasks } from './app/useTranscriptTasks';
import { useScriptAnalysis } from './app/useScriptAnalysis';
import { videoIdentity } from './app/transcript-replacement';
import { useVideoStorageSettings } from './app/useVideoStorageSettings';
import { captionRules, type CaptionRules } from './app/caption-rules';
import { useFieldTrace } from './canvas/useFieldTrace';

export { isSubstantiveNodeChange, applyCanvasNodeChanges } from './app/canvas-changes';
export { needsImportPosterRestore, prepareVideoImportUpdate } from './app/import-merge';

const noop = () => {};
const NO_EDGES: never[] = [];

export default function App() {
  return <>
    <ReactFlowProvider><Studio /></ReactFlowProvider>
    <RadarButton />
  </>;
}

function Studio() {
  const pendingTranscriptEdits = useRef(new Set<string>());
  const [busy, setBusy] = useState('');
  const busyRef = useRef(busy); busyRef.current = busy;
  const initialRevealBoard = useRef<string | null>(null);
  const { workspace, setWorkspace, workspaceRef, saveStatus, saveError, saveQueue, saveVersion, readOnly, readOnlyRef, loadError, persist, setNext, saveViewport, retrySave, commitVideoDraftPurge }
    = useWorkspaceStore({ busyRef });

  const [modal, setModal] = useState<Modal>(null);
  const [shots, setShots] = useState<{ boardId: string; id: string; asset: string; gallery: boolean; minimized: boolean } | null>(null);
  const [shotToastHost, setShotToastHost] = useState<HTMLDivElement | null>(null);
  const [projectSection, setProjectSection] = useState<ProjectSection>('canvas');
  const [sidebar, setSidebar] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1000);
  const sidebarRef = useRef(sidebar); sidebarRef.current = sidebar;
  useEffect(() => { const narrow = matchMedia('(max-width: 999px)'); const sync = () => setSidebar(!narrow.matches); narrow.addEventListener('change', sync); return () => narrow.removeEventListener('change', sync); }, []);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedIdsRef = useRef(selectedIds); selectedIdsRef.current = selectedIds;
  const [, setSelectedEdgeIds] = useState<string[]>([]);
  const [measurements, setMeasurements] = useState<Record<string, { width: number; height: number }>>({});
  const [tool, setTool] = useState<CanvasTool>('select');
  const [panPressed, setPanPressed] = useState(false);
  const effectiveTool = panPressed ? 'hand' : tool;
  const [canvasReveal, setCanvasReveal] = useState<CanvasRevealRequest | null>(null);
  const keyboardInput = useKeyboardModality();
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [fileDragActive, setFileDragActive] = useState(false);
  const fileDragDepth = useRef(0);
  const mediaFile = useRef<HTMLInputElement>(null);
  const modalHost = useRef<HTMLDivElement>(null);
  const flow = useReactFlow<Node<CardData>>();
  const board = workspace?.boards.find(b => b.id === workspace.activeBoardId) ?? null;
  const boardRef = useRef(board); boardRef.current = board;
  const fieldTrace = useFieldTrace(() => boardRef.current);
  const flowStore = useStoreApi();
  const measurementsRef = useRef(measurements); measurementsRef.current = measurements;
  const captionRulesRef = useRef<CaptionRules | null>(null);

  const { importToast, fitCanvas, revealNodes, batchFits, revealStartAreaWhenMeasured, measureAll, center, visibleView }
    = useCanvasViewport({ flow, boardRef, measurementsRef, sidebarRef, setSidebar, captionRulesRef });
  const { smartSnap, setSmartSnap, snapGuides, setSnapGuides, movingCardIds, snapBypass } = useSnapGuides({ board, effectiveTool, view: 'canvas' });
  useIdlePreload(!!workspace);
  useEffect(() => { document.title = '创作家'; }, []);

  const notify = useCallback((message: string, options: ToastOptions = {}) => {
    showToast(message, { tone: inferToastTone(message), ...options });
  }, []);
  const { videoStorage, changingVideoStorage, chooseVideoStorage, resetVideoStorage, revealVideoStorage } = useVideoStorageSettings(notify);

  const { mediaUrls, getMediaStatus, retryMedia, imageRatioVersion } = useMediaUrls({ board, notify });
  const captions = useMemo(() => captionRules(board?.nodes ?? [], measurements), [board?.nodes, measurements, imageRatioVersion]);
  captionRulesRef.current = captions;
  const { history, pushHistory, changeBoard, undo, undoChange, forgetPurgedVideos, settleScriptAnalysis } = useBoardHistory({ workspaceRef, boardRef, readOnly, notify, setNext });
  const { activeVideo, setActiveVideo, videoPlaybackVersion, playbackSession, playbackRequest, setPendingTranscriptEdit, getVideoPlayback, toggleVideoMute, setVideoPlaybackRate, readLiveVideoPlayback, subscribeVideoPlayback, bindVideoPlayer, captureVideoPlayback, restoreVideoPlayback, playVideo, pauseVideo, seekVideoTo, seekVideoBy, isVideoPlaying }
    = usePlayback({ board, workspaceRef, boardRef, pendingTranscriptEdits, notify, setBusy });

  const isPlayableVideoNode = useCallback((id: string | null) => {
    if (!id) return false;
    const node = boardRef.current?.nodes.find(item => item.id === id);
    if (!node || node.data.kind !== 'video') return false;
    if (node.data.demo && !isSampleAsset(node.data.url)) return false;
    if (isImportPending(node.data.videoImport) || isImportStopped(node.data.videoImport)) return false;
    const source = (node.data.mediaId ? mediaUrls[node.data.mediaId] : undefined) || node.data.url;
    return Boolean(source);
  }, [mediaUrls]);

  const handleSpaceTap = useCallback((hoveredNodeId: string | null) => {
    if (!boardRef.current) return;
    const action = resolveSpaceVideoAction({
      hoveredId: hoveredNodeId,
      selectedIds: selectedIdsRef.current,
      isPlayableVideo: isPlayableVideoNode,
      activeVideoId: activeVideo,
      isActivePlaying: activeVideo ? isVideoPlaying(activeVideo) : isVideoPlaying(),
    });
    if (action.type === 'play') {
      if (selectedIdsRef.current.length !== 1 || selectedIdsRef.current[0] !== action.id) {
        setSelectedIds([action.id]);
        setSelectedEdgeIds([]);
      }
      playVideo(action.id);
    } else if (action.type === 'pause') {
      pauseVideo();
    }
  }, [activeVideo, isPlayableVideoNode, isVideoPlaying, pauseVideo, playVideo]);
  useSpacePan({
    modal,
    contextMenuOpen: !!contextMenu,
    setPanPressed,
    onTapSpace: handleSpaceTap,
    shouldDeferPanVisual: isPlayableVideoNode,
  });
  useVideoSeekKeys({
    enabled: projectSection === 'canvas',
    modal,
    contextMenuOpen: !!contextMenu,
    selectedIdsRef,
    boardRef,
    isPlayableVideo: isPlayableVideoNode,
    onSeekVideo: seekVideoBy,
  });
  const videoTasks = useVideoTasks({ workspaceRef, readOnlyRef, notify, setNext, persist, saveVersion });
  const { videoActionIds, videoActions, videoRuns, pendingVideoSubmissions, nativeTasks, expectedAttempts, updateImportCard, launchVideoImport, cancelVideoImportAction, retryVideoImportAction } = videoTasks;

  const closeInspectorRef = useRef<() => void>(noop);
  const showCard = useCallback((id: string) => {
    const current = boardRef.current;
    if (!current?.nodes.some(node => node.id === id)) return;
    setSelectedIds([id]);
    setCanvasReveal({ boardId: current.id, ids: [id], instant: false });
  }, []);

  const togglePlayCard = useCallback((id: string) => {
    playVideo(activeVideo === id ? null : id);
  }, [activeVideo, playVideo]);

  const { freshCardIds, updateCard, markFresh, addCard, deleteCards, duplicateCardAction, groupCardsAction, ungroupCardsAction, renameGroupAction, addQuote, addTextQuote, addQuoteAndAnnotate }
    = useCardCommands({
      boardRef, workspaceRef, readOnlyRef, measurements, measurementsRef, changeBoard, setNext, undoChange, notify, fieldTrace, visibleView,
      setSelectedIds, setSelectedEdgeIds, setView: noop as never, setCanvasReveal, setContextMenu, releaseCards: noop,
      activeVideo, setActiveVideo, playbackRequest, playbackSession, clearDraftNavigation: noop, showCard, closeInspectorRef,
      videoRuns, expectedAttempts, nativeTasks,
    });

  useRevealFollow({ board, boardRef, canvasReveal, setCanvasReveal, inspectedId: null, view: 'canvas', revealNodes });

  const { switchBoard, changeWorkspace, chooseBoardDirectory, addBoard, duplicateBoard, renameBoard, decideRecovery, reconnectLocalBoard, recoveryPrompt, boardName, setBoardName, boardDirectory, setBoardDirectory, directoryError, setDirectoryError, creatingBoard }
    = useBoardManagement({
      workspaceRef, boardRef, readOnlyRef, readOnly, busyRef, setBusy, setWorkspace, setNext, saveQueue, initialRevealBoard,
      revealStartAreaWhenMeasured, notify, changeBoard, clearDraftNavigation: noop, playbackRequest, playbackSession,
      setSelectedIds, setSelectedEdgeIds, closePanels: noop, setActiveVideo, setGroupPicker: noop as never,
      setView: noop as never, setModal, setCanvasReveal,
    });

  const { linkValue, setLinkValue, importFormError, setImportFormError, closeModal, importFiles, replaceMedia, pasteText, pasteFromMenu }
    = useImportFlows({
      workspaceRef, boardRef, readOnlyRef, readOnly, setBusy, measurementsRef, persist, saveVersion, pushHistory, setNext,
      changeBoard, notify, fitCanvas, importToast, center, visibleView, batchFits, markFresh, setModal, setSelectedIds,
      setSelectedEdgeIds, setCanvasReveal, updateImportCard, launchVideoImport, pendingVideoSubmissions,
    });

  const { cardExtras, sourceNodeIds } = useCardExtras({ board, boardRef, selectedIds, measurements, imageRatioVersion, freshCardIds, readOnly, replaceMedia });
  const { branchVideoToTranscript, retryTranscriptCard, cancelTranscriptCard } = useTranscriptTasks({
    workspaceRef,
    boardRef,
    readOnlyRef,
    measurementsRef,
    changeBoard,
    setNext,
    setSelectedIds,
    setCanvasReveal,
    markFresh,
    notify,
  });
  const scriptAnalysis = useScriptAnalysis({
    workspaceRef, readOnlyRef, measurementsRef, changeBoard, settleScriptAnalysis, setSelectedIds, setCanvasReveal, markFresh, notify,
  });
  const { branchTranscriptToAnalysis, isScriptAnalysisRunning } = scriptAnalysis;
  const getScriptAnalysisVideoId = useCallback((transcriptId?: string) => {
    const transcript = board?.nodes.find(node => node.id === transcriptId);
    const videoId = transcript?.data.citation?.nodeId;
    return videoId && isPlayableVideoNode(videoId) ? videoId : undefined;
  }, [board?.nodes, isPlayableVideoNode]);
  const canReconnect = isNative() && !!workspace?.boards.some(item => item.storage);

  const { onNodesChange, onEdgesChange, connectCards, onNodeDragStart, onNodeDragStop, startGroupDrag, onCanvasKey, onCanvasDrop }
    = useCanvasHandlers({
      boardRef, workspaceRef, readOnlyRef, modal, contextMenu, inspectedId: null, selectedIds, effectiveTool, measurements,
      flow, changeBoard, pushHistory, notify, openCard: togglePlayCard, addQuote, importFiles, setSelectedIds, setSelectedEdgeIds,
      setMeasurements, smartSnap, setSnapGuides, movingCardIds, snapBypass, captionRulesRef,
    });

  const openShots = useCallback((id: string, gallery = false) => {
    const current = boardRef.current;
    const node = current?.nodes.find(node => node.id === id && node.data.kind === 'video');
    if (!current || !node) return;
    pauseVideo();
    setShots({ boardId: current.id, id, asset: videoIdentity(node.data), gallery, minimized: false });
  }, [pauseVideo]);
  const closeShots = useCallback(() => setShots(null), []);
  const setShotWindowMinimized = useCallback((minimized: boolean) => {
    if (!minimized) pauseVideo();
    setShots(current => current ? { ...current, minimized } : current);
  }, [pauseVideo]);
  const changeShotBoard = useCallback((id: string, change: (board: Board, node: BoardNode) => Board, editing = false) => {
    if (!shots || id !== shots.id || boardRef.current?.id !== shots.boardId || readOnlyRef.current) return false;
    return changeBoard(current => {
      if (current.id !== shots.boardId) return current;
      const node = current.nodes.find(item => item.id === id);
      if (!node || node.data.kind !== 'video' || videoIdentity(node.data) !== shots.asset) return current;
      return change(current, node);
    }, editing ? { key: 'edit' } : undefined);
  }, [shots, changeBoard]);
  const changeCaptures = useCallback((id: string, change: (captures: FrameCapture[] | undefined) => FrameCapture[]) => (
    changeShotBoard(id, (board, node) => ({
      ...board,
      nodes: board.nodes.map(item => item === node ? { ...node, data: { ...node.data, frameCaptures: change(node.data.frameCaptures) } } : item),
    }))
  ), [changeShotBoard]);
  const tagCapture = useCallback((id: string, captureId: string, tag: string) => {
    changeShotBoard(id, (board, node) => {
      const capture = node.data.frameCaptures?.find(item => item.id === captureId);
      return capture ? setShotCaptureTag(board, capture.mediaId, tag) : board;
    }, true);
  }, [changeShotBoard]);
  const deleteProjectTag = useCallback((id: string, tag: string) => {
    if (!changeShotBoard(id, board => removeShotCaptureTag(board, tag))) return;
    const current = workspaceRef.current;
    if (!current?.videoDrafts?.length) return;
    const videoDrafts = current.videoDrafts.map(draft => {
      if (draft.boardId !== current.activeBoardId) return draft;
      const node = clearShotTagFromNode(draft.node, tag);
      return node === draft.node ? draft : { ...draft, node };
    });
    if (videoDrafts.some((draft, index) => draft !== current.videoDrafts![index])) setNext({ ...current, videoDrafts });
  }, [changeShotBoard, setNext]);
  const addCapture = useCallback((id: string, capture: FrameCapture) => (
    changeCaptures(id, existing => insertFrameCapture(existing, capture))
  ), [changeCaptures]);
  const deleteCapture = useCallback((id: string, captureId: string) => {
    changeCaptures(id, existing => removeFrameCapture(existing, captureId));
  }, [changeCaptures]);
  const deleteAllCaptures = useCallback((id: string) => changeCaptures(id, () => []), [changeCaptures]);

  const alignSelectedCards = useCallback((mode: CardAlignment) => {
    if (readOnlyRef.current || selectedIdsRef.current.length < 2) return;
    const ids = selectedIdsRef.current;
    changeBoard(current => {
      const aligned = alignCards(current, ids, mode, measurementsRef.current);
      if (aligned === current) return current;
      const resolved = resolveAllCardOverlaps(aligned.nodes, measurementsRef.current, ids);
      return resolved === aligned.nodes ? aligned : { ...aligned, nodes: resolved };
    });
  }, [changeBoard, readOnlyRef]);

  const resetSelectedSizes = useCallback((ids: string[]) => {
    if (readOnlyRef.current || !ids.length) return;
    changeBoard(current => {
      const resized = ids.reduce((acc, targetId) => resetCardSize(acc, targetId), current);
      const resolved = resolveAllCardOverlaps(resized.nodes, measurementsRef.current, ids);
      return resolved === resized.nodes ? resized : { ...resized, nodes: resolved };
    });
  }, [changeBoard, readOnlyRef]);

  const tidyCanvas = useCallback(() => {
    const current = boardRef.current;
    if (!current || readOnlyRef.current) return;
    const cardIds = current.nodes.filter(n => n.data.kind !== 'frame').map(n => n.id);
    if (cardIds.length < 2) return;
    const changed = changeBoard(b => {
      const aligned = alignCards(b, cardIds, 'horizontal', measurementsRef.current);
      const resolved = resolveAllCardOverlaps(aligned.nodes, measurementsRef.current, cardIds);
      return resolved === aligned.nodes ? aligned : { ...aligned, nodes: resolved };
    });
    if (changed) {
      requestAnimationFrame(() => void fitCanvas(320));
      notify('已整齐排布当前画布', { tone: 'success', duration: 1800 });
    }
  }, [changeBoard, fitCanvas, notify, readOnlyRef]);

  const selectProjectSection = useCallback((section: ProjectSection) => {
    if (section !== 'canvas') {
      pauseVideo();
      setContextMenu(null);
    }
    setProjectSection(section);
  }, [pauseVideo]);

  const runCommandAction = useCallback((actionId: CommandActionId) => {
    switch (actionId) {
      case 'import-video': setImportFormError(''); setModal('import'); break;
      case 'pick-local-video': mediaFile.current?.click(); break;
      case 'new-board': setModal('new'); break;
      case 'section-canvas': selectProjectSection('canvas'); break;
      case 'section-breakdown': selectProjectSection('video-breakdown'); break;
      case 'section-storyboard': selectProjectSection('storyboard'); break;
      case 'fit-canvas': selectProjectSection('canvas'); requestAnimationFrame(() => void fitCanvas(320)); break;
      case 'tidy-canvas': tidyCanvas(); break;
      case 'toggle-snap': setSmartSnap(v => !v); break;
      case 'open-drafts': setModal('drafts'); break;
      case 'open-settings': setModal('settings'); break;
    }
  }, [fitCanvas, selectProjectSection, setImportFormError, setSmartSnap, tidyCanvas]);
  const actions: BoardActions = useMemo(() => ({
    updateCard,
    openCard: togglePlayCard,
    openShots,
    readXPost: noop,
    xPostLoading: () => false,
    xPostError: () => '',
    deleteCard: id => deleteCards([id]),
    duplicateCard: duplicateCardAction,
    addQuote,
    addTextQuote,
    focusSource: showCard,
    openDraftSource: () => false,
    draftReturn: null,
    returnToDraft: () => false,
    draftRestore: null,
    completeDraftRestore: noop,
    sourceTextReveal: null,
    completeSourceTextReveal: noop,
    getMediaUrl: id => id ? mediaUrls[id] : undefined,
    getMediaStatus,
    retryMedia,
    tool: effectiveTool,
    activeVideo,
    inspectedId: null,
    playVideo,
    videoPlaybackVersion,
    getVideoPlayback,
    toggleVideoMute,
    setVideoPlaybackRate,
    readLiveVideoPlayback,
    subscribeVideoPlayback,
    bindVideoPlayer,
    captureVideoPlayback,
    restoreVideoPlayback,
    setPendingTranscriptEdit,
    nodes: board?.nodes ?? [],
    cancelVideoImport: cancelVideoImportAction,
    retryVideoImport: retryVideoImportAction,
    videoImportAvailable: isVideoImportAvailable(),
    videoImportActionPending: id => videoActionIds.includes(id),
    transcribeVideo: id => branchVideoToTranscript(id),
    branchVideoToTranscript,
    connectCards,
    retryTranscriptCard,
    cancelTranscriptCard,
    transcriptionMessage: () => '',
    transcriptionNotice: () => '',
    nativeTranscribeAvailable: true,
    readOnly,
    revealCard: showCard,
    addQuoteAndAnnotate,
    edges: board?.edges ?? NO_EDGES,
    saveStatus,
    retrySave,
    saveError,
    reconnectFolder: canReconnect ? reconnectLocalBoard : undefined,
    exportBackup: noop,
    writeToDraft: noop,
    writeLinesToDraft: () => false,
    ...cardExtras,
  }), [updateCard, togglePlayCard, openShots, deleteCards, duplicateCardAction, addQuote, addTextQuote, showCard, mediaUrls, getMediaStatus, retryMedia, effectiveTool, activeVideo, playVideo, videoPlaybackVersion, getVideoPlayback, toggleVideoMute, setVideoPlaybackRate, readLiveVideoPlayback, subscribeVideoPlayback, bindVideoPlayer, captureVideoPlayback, restoreVideoPlayback, setPendingTranscriptEdit, board?.nodes, board?.edges, cancelVideoImportAction, retryVideoImportAction, videoActionIds, branchVideoToTranscript, connectCards, retryTranscriptCard, cancelTranscriptCard, readOnly, addQuoteAndAnnotate, saveStatus, retrySave, saveError, canReconnect, reconnectLocalBoard, cardExtras]);

  const cardActions: CardActions = useMemo(() => ({
    updateCard,
    openCard: togglePlayCard,
    openShots,
    deleteCard: id => deleteCards([id]),
    duplicateCard: duplicateCardAction,
    addQuote,
    focusSource: showCard,
    getMediaUrl: id => id ? mediaUrls[id] : undefined,
    getMediaStatus,
    retryMedia,
    tool: effectiveTool,
    activeVideo,
    inspectedId: null,
    playVideo,
    videoPlaybackVersion,
    getVideoPlayback,
    toggleVideoMute,
    setVideoPlaybackRate,
    readLiveVideoPlayback,
    subscribeVideoPlayback,
    bindVideoPlayer,
    captureVideoPlayback,
    restoreVideoPlayback,
    sourceNodeIds,
    branchTranscriptToAnalysis,
    isScriptAnalysisRunning,
    getScriptAnalysisVideoId,
    cancelVideoImport: cancelVideoImportAction,
    retryVideoImport: retryVideoImportAction,
    videoImportAvailable: isVideoImportAvailable(),
    videoImportActionPending: id => videoActionIds.includes(id),
    transcribeVideo: id => branchVideoToTranscript(id),
    branchVideoToTranscript,
    connectCards,
    retryTranscriptCard,
    cancelTranscriptCard,
    transcriptionMessage: () => '',
    nativeTranscribeAvailable: true,
    readOnly,
    ...cardExtras,
  }), [updateCard, togglePlayCard, openShots, deleteCards, duplicateCardAction, addQuote, showCard, mediaUrls, getMediaStatus, retryMedia, effectiveTool, activeVideo, playVideo, videoPlaybackVersion, getVideoPlayback, toggleVideoMute, setVideoPlaybackRate, readLiveVideoPlayback, subscribeVideoPlayback, bindVideoPlayer, captureVideoPlayback, restoreVideoPlayback, sourceNodeIds, branchTranscriptToAnalysis, isScriptAnalysisRunning, getScriptAnalysisVideoId, cancelVideoImportAction, retryVideoImportAction, videoActionIds, branchVideoToTranscript, connectCards, retryTranscriptCard, cancelTranscriptCard, readOnly, cardExtras]);

  useVideoTaskRecovery({ video: videoTasks, workspace, workspaceRef, readOnlyRef, readOnly, notify });
  useAgentBoardSync({ workspaceRef, readOnlyRef, setNext, notify });
  usePaneMarquee({ enabled: effectiveTool === 'select' && !!board, flow, flowStore });
  useDialogFocus({ modal, modalHost });
  useGlobalShortcuts({
    effectiveTool, notify, readOnlyRef, readOnly, workspaceRef, persist, saveVersion, modal, setModal, contextMenu,
    canvasShortcuts: projectSection === 'canvas',
    onSelectSection: selectProjectSection,
    setContextMenu, creatingBoard: creatingBoard || (modal === 'drafts' && !!busy), closeModal, selectedIds, setSelectedIds, importFiles, pasteText, pasteFromMenu,
    undo, duplicateCardAction, groupCardsAction, ungroupCardsAction, deleteCards, setTool, fitCanvas, boardRef,
  });

  const flowNodes = useFlowNodes({ board, selectedIds, measurements, imageRatioVersion, captions });

  useEffect(() => onCardCommand((id, command) => {
    const current = boardRef.current;
    if (!current?.nodes.some(node => node.id === id)) return false;
    if (command === 'view') {
      void fitCanvas(250, [id]);
      return true;
    }
    if (command === 'group') {
      const targets = selectedIdsRef.current.includes(id) ? selectedIdsRef.current : [id];
      groupCardsAction(targets);
      return true;
    }
    if (command === 'ungroup') {
      const targets = selectedIdsRef.current.includes(id) ? selectedIdsRef.current : [id];
      ungroupCardsAction(targets);
      return true;
    }
    if (command === 'resize') {
      if (readOnlyRef.current) return false;
      const targets = selectedIdsRef.current.includes(id) && selectedIdsRef.current.length > 1 ? selectedIdsRef.current : [id];
      const resized = targets.reduce((acc, targetId) => resetCardSize(acc, targetId), current);
      const resolved = resolveAllCardOverlaps(resized.nodes, measurementsRef.current, targets);
      const next = resolved === resized.nodes ? resized : { ...resized, nodes: resolved };
      if (next !== current) changeBoard(() => next);
      return true;
    }
    return false;
  }), [changeBoard, fitCanvas, groupCardsAction, ungroupCardsAction]);

  const deoverlappedBoards = useRef(new Set<string>());
  useEffect(() => {
    if (!board || readOnly || deoverlappedBoards.current.has(board.id)) return;
    if (!board.nodes.length || !board.nodes.every(n => measurements[n.id])) return;
    deoverlappedBoards.current.add(board.id);
    const resolved = resolveAllCardOverlaps(board.nodes, measurements);
    if (resolved !== board.nodes) {
      changeBoard(current => ({ ...current, nodes: resolveAllCardOverlaps(current.nodes, measurements) }), { history: false });
    }
  }, [board, changeBoard, measurements, readOnly]);
  const { setWorkspaceBody, coverLayer } = useCoverLayer();
  const removedVideosOverlay = useCanvasOverlay<HTMLButtonElement>('top');
  const h = board ? history.current.get(board.id) : null;
  const importEntries = workspace?.boards.flatMap(item => item.nodes.filter(node => node.data.videoImport).map(node => ({ board: item, node, task: node.data.videoImport! }))).sort((a, b) => b.task.createdAt.localeCompare(a.task.createdAt)) ?? [];
  const shotNode = shots && shots.boardId === board?.id
    ? board?.nodes.find(node => node.id === shots.id && node.data.kind === 'video' && videoIdentity(node.data) === shots.asset)
    : undefined;
  const activeImportCount = importEntries.filter(entry => pendingImport(entry.task.status)).length;

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!workspace || !board) return <LoadingScreen />;

  const removedVideoCount = workspace.videoDrafts?.length ?? 0;

  const revealLibraryCard = (id: string) => {
    if (projectSection !== 'canvas') setProjectSection('canvas');
    if (keyboardInput.current && selectedIdsRef.current.length === 1 && selectedIdsRef.current[0] === id) {
      togglePlayCard(id);
      return;
    }
    setSelectedIds([id]);
    setCanvasReveal({ boardId: board.id, ids: [id], instant: false, focus: true });
  };
  const revealStorage = () => void window.fieldBoardStorage?.reveal(board.storage!.id).catch(error => notify(errorMessage(error)));
  const openDownloadModal = () => { setImportFormError(''); setModal('import'); };
  const goToImportCard = (boardId: string, nodeId: string) => {
    switchBoard(boardId);
    setProjectSection('canvas');
    setSelectedIds([nodeId]);
    setModal(null);
    setCanvasReveal({ boardId, ids: [nodeId], instant: false });
  };
  const restoreVideoDraftAction = (draftId: string) => {
    if (readOnlyRef.current || busyRef.current || !workspaceRef.current) return;
    try {
      const result = restoreVideoDraft(workspaceRef.current, draftId, measurementsRef.current);
      if (!result.nodeId || !result.boardId) return;
      setNext(result.workspace);
      setProjectSection('canvas');
      setSelectedIds([result.nodeId]);
      setSelectedEdgeIds([]);
      setModal(null);
      markFresh([result.nodeId]);
      setCanvasReveal({ boardId: result.boardId, ids: [result.nodeId], instant: false });
      notify('已恢复视频到画布');
    } catch (error) {
      notify(errorMessage(error));
    }
  };
  const purgeVideoDraftsAction = async (draftIds: string[]) => {
    const current = workspaceRef.current;
    if (readOnlyRef.current || busyRef.current || !current || !draftIds.length) return;
    const targets = (current.videoDrafts ?? []).filter(entry => draftIds.includes(entry.id));
    if (!targets.length) return;
    busyRef.current = '正在清除视频和截帧…';
    setBusy(busyRef.current);
    try {
      const { captures } = unreferencedDraftMediaIds(current, draftIds);
      if (captures.size && window.fieldBoardStorage) {
        const boards = new Map([...current.boards, ...(current.trash ?? []).map(entry => entry.board)].map(board => [board.id, board]));
        const folders = new Map<string, Set<string>>();
        for (const entry of targets) {
          const folderId = boards.get(entry.boardId)?.storage?.id;
          const frameIds = entry.node.data.frameCaptures?.map(frame => frame.mediaId).filter(id => captures.has(id));
          if (!folderId || !frameIds?.length) continue;
          const folderIds = folders.get(folderId) ?? new Set<string>();
          for (const id of frameIds) folderIds.add(id);
          folders.set(folderId, folderIds);
        }
        if (folders.size) {
          await persist(current, saveVersion.current);
          for (const [folderId, frameIds] of folders) await window.fieldBoardStorage.purgeFrameCaptures(folderId, [...frameIds]);
        }
      }
      let sharedVideo = false;
      const purgedAssets = new Set<string>();
      for (const entry of targets) {
        const { nativeProjectId, nativeAssetId, url } = entry.node.data;
        if (!nativeProjectId || !nativeAssetId) continue;
        const { nativeReferenced } = isVideoStillReferenced(workspaceRef.current ?? current, entry.node, draftIds);
        if (nativeReferenced) { sharedVideo = true; continue; }
        const assetKey = `${nativeProjectId}:${nativeAssetId}`;
        if (purgedAssets.has(assetKey)) continue;
        await window.fieldVideoImports?.purgeAsset?.({ nativeProjectId, nativeAssetId, url });
        purgedAssets.add(assetKey);
      }
      const removedCaptures = await commitVideoDraftPurge(draftIds);
      forgetPurgedVideos(targets, removedCaptures);
      const frames = removedCaptures.size ? `，已删除${removedCaptures.size}张截帧` : '';
      notify(`已清除${targets.length}个视频${frames}${sharedVideo ? '（仍在使用的原视频已保留）' : ''}`);
    } catch (error) {
      notify(`清除未完成，可以在「已移除视频」中重试。${errorMessage(error)}`);
    } finally {
      busyRef.current = '';
      setBusy('');
    }
  };

  return (
    <BoardContext.Provider value={actions}>
      <CardContext.Provider value={cardActions}>
        <div className={`studio ${sidebar ? '' : 'sidebar-hidden'}`}>
          <a className="skip-link" href="#" inert={coverLayer} onClick={event => {
            event.preventDefault();
            const selected = selectedIdsRef.current.map(id => document.querySelector<HTMLElement>(nodeSelector(id))).find(Boolean);
            if (selected) { selected.focus(); return; }
            document.querySelector<HTMLElement>('[data-testid="canvas"]')?.focus({ preventScroll: true });
            focusCanvasStart();
          }}>跳到画布</a>
          <div className="layer-guard" style={{ display: 'contents' }} inert={coverLayer}>
            <Sidebar
              open={sidebar}
              workspace={workspace}
              board={board}
              activeSection={projectSection}
              readOnly={readOnly}
              busy={!!busy}
              selectedIds={selectedIds}
              onSwitchBoard={id => { switchBoard(id); setProjectSection('canvas'); }}
              onSelectSection={(boardId, section) => {
                if (boardId !== board.id) switchBoard(boardId);
                if (section !== 'canvas') {
                  pauseVideo();
                  setContextMenu(null);
                }
                setProjectSection(section);
              }}
              onNewBoard={() => setModal('new')}
              onChangeWorkspace={changeWorkspace}
              onRevealCard={revealLibraryCard}
              onPlayCard={id => {
                if (projectSection !== 'canvas') setProjectSection('canvas');
                togglePlayCard(id);
              }}
              onToggleSidebar={() => setSidebar(open => !open)}
              onRenameBoard={renameBoard}
              onDuplicateBoard={id => { setProjectSection('canvas'); void duplicateBoard(id); }}
              onOpenSettings={() => setModal('settings')}
            />
          </div>
          <div className="main-workspace">
            <div className="layer-guard" style={{ display: 'contents' }} inert={coverLayer}>
              <TopBar
                board={board}
                activeSection={projectSection}
                onSelectSection={selectProjectSection}
                readOnly={readOnly}
                saveStatus={saveStatus}
                saveError={saveError}
                sidebarOpen={sidebar}
                onToggleSidebar={() => setSidebar(!sidebar)}
                sidebarHasCollapse
                onRename={title => changeBoard(b => ({ ...b, title }), { key: 'edit' })}
                onRevealStorage={revealStorage}
                canUndo={!!h?.past.length}
                canRedo={!!h?.future.length}
                onUndo={() => undo()}
                onRedo={() => undo(true)}
                importTaskCount={importEntries.length}
                activeImportCount={activeImportCount}
                attentionImportCount={importEntries.filter(entry => entry.task.status === 'failed' || entry.task.status === 'interrupted').length}
                onOpenImports={() => setModal('imports')}
                onOpenSearch={() => setModal('search')}
              />
            </div>
            <StatusBanners
              saveStatus={saveStatus}
              saveError={saveError}
              readOnly={readOnly}
              busy={!!busy}
              canReconnect={canReconnect}
              onRetrySave={() => void persist(workspace, saveVersion.current).catch(() => {})}
              onReconnect={reconnectLocalBoard}
              onExportBackup={noop}
            />

            <main className="workspace-body" ref={setWorkspaceBody}>
              <h1 className="sr-only">{board.title.trim() || '未命名项目'}</h1>
              {projectSection === 'canvas' ? (
                <div
                  className={`canvas-shell${fileDragActive ? ' is-file-dragging' : ''}`}
                  data-testid="canvas"
                  inert={coverLayer}
                  tabIndex={0}
                  aria-label="视频画布"
                  onKeyDownCapture={onCanvasKey}
                  onDragEnter={e => {
                    if (!readOnly && e.dataTransfer.types.includes('Files')) {
                      fileDragDepth.current += 1;
                      setFileDragActive(true);
                    }
                  }}
                  onDragOver={e => {
                    if (e.dataTransfer.types.includes('Files')) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = readOnly ? 'none' : 'copy';
                    }
                  }}
                  onDragLeave={e => {
                    if (e.dataTransfer.types.includes('Files')) {
                      fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
                      if (fileDragDepth.current === 0) setFileDragActive(false);
                    }
                  }}
                  onDrop={e => {
                    fileDragDepth.current = 0;
                    setFileDragActive(false);
                    onCanvasDrop(e);
                  }}
                >
                  <div ref={registerCanvasContainer} className={`flow-container ${effectiveTool === 'hand' ? 'is-panning' : ''}`}>
                    <ReactFlow
                      key={board.id}
                      ariaLabelConfig={canvasAriaLabels}
                      nodes={flowNodes}
                      edges={board.edges}
                      nodeTypes={nodeTypes}
                      onNodesChange={onNodesChange}
                      onEdgesChange={onEdgesChange}
                      defaultViewport={board.viewport}
                      onInit={instance => { instance.setViewport(board.viewport); if (initialRevealBoard.current === board.id) { initialRevealBoard.current = null; revealStartAreaWhenMeasured(board.id); } }}
                      onMoveEnd={(_, viewport) => { settleCanvasZoom(flowStore); saveViewport(board.id, viewport); }}
                      onNodeDragStart={onNodeDragStart}
                      onNodeDragStop={onNodeDragStop}
                      onNodeDoubleClick={(event, node) => { if (canActivateCard(effectiveTool, event) && !isCardControlTarget(event.target)) togglePlayCard(node.id); }}
                      onPaneClick={() => { setContextMenu(null); setSelectedIds([]); }}
                      onPaneContextMenu={e => { e.preventDefault(); if (!readOnly) setContextMenu({ x: e.clientX, y: e.clientY }); }}
                      panOnDrag={effectiveTool === 'hand' ? [0, 1, 2] : [1, 2]}
                      selectionOnDrag={false}
                      panActivationKeyCode={null}
                      multiSelectionKeyCode="Shift"
                      selectionKeyCode={null}
                      deleteKeyCode={null}
                      zoomOnDoubleClick={false}
                      minZoom={0.2}
                      maxZoom={2}
                      nodesDraggable={!readOnly && effectiveTool === 'select'}
                      nodesConnectable={false}
                      elementsSelectable={effectiveTool === 'select'}
                      nodeDragThreshold={4}
                      snapToGrid={false}
                      colorMode="dark"
                      onlyRenderVisibleElements={!measureAll}
                      proOptions={{ hideAttribution: true }}
                    >
                      <CanvasLod />
                      <CanvasLayers guides={snapGuides} readOnly={readOnly} onRenameGroup={renameGroupAction} onStartGroupDrag={startGroupDrag} />
                    </ReactFlow>
                  </div>

                  {!board.nodes.length && (
                    <EmptyCanvas
                      readOnly={readOnly}
                      title={board.title}
                      onOpenDownload={openDownloadModal}
                      onPickFiles={() => mediaFile.current?.click()}
                      onOpenSearch={() => setModal('search')}
                    />
                  )}

                  {fileDragActive && !readOnly && (
                    <div className="canvas-dropzone" aria-hidden="true">
                      <div className="canvas-dropzone__card">
                        <Upload size={26} strokeWidth={1.75} />
                        <strong>松手即可导入视频到此处</strong>
                        <span>支持 MP4、MOV、WebM、MKV，自动按落点位置摆放</span>
                      </div>
                    </div>
                  )}

                  {selectedIds.length > 0 && effectiveTool === 'select' && (
                    <CanvasQuickBar
                      nodes={board.nodes}
                      selectedIds={selectedIds}
                      readOnly={readOnly}
                      activeVideo={activeVideo}
                      isVideoPlaying={isVideoPlaying}
                      onPlayVideo={togglePlayCard}
                      onOpenShots={id => openShots(id)}
                      onTranscribeVideo={id => branchVideoToTranscript(id)}
                      onAnalyzeTranscript={id => branchTranscriptToAnalysis(id)}
                      onFocusIds={ids => void fitCanvas(280, ids)}
                      onAlign={alignSelectedCards}
                      onGroup={groupCardsAction}
                      onUngroup={ungroupCardsAction}
                      onResetSize={resetSelectedSizes}
                      onDelete={deleteCards}
                    />
                  )}

                  <button
                    ref={removedVideosOverlay}
                    type="button"
                    className={`btn btn--line btn--sm canvas-removed-videos${removedVideoCount > 0 ? ' has-items' : ' is-empty'}`}
                    aria-label={`已移除视频，${removedVideoCount}个视频`}
                    aria-haspopup="dialog"
                    disabled={readOnly || !!busy}
                    onClick={() => setModal('drafts')}
                  >
                    <FileVideo size={14} strokeWidth={1.75} aria-hidden="true" />
                    已移除视频
                    <span className="canvas-removed-videos__count" aria-hidden="true">{removedVideoCount}</span>
                  </button>

                  <CanvasRail
                    readOnly={readOnly}
                    tools={
                      <CanvasToolbar
                        tool={effectiveTool}
                        readOnly={readOnly}
                        onTool={setTool}
                        onPickFiles={() => mediaFile.current?.click()}
                        onOpenDownload={openDownloadModal}
                      />
                    }
                    navigation={
                      <ZoomControls
                        onZoomOut={() => flow.zoomOut({ duration: motionDuration(180) })}
                        onZoomReset={() => flow.zoomTo(1, { duration: motionDuration(250) })}
                        onZoomIn={() => flow.zoomIn({ duration: motionDuration(180) })}
                        onFit={() => fitCanvas(350)}
                        smartSnap={smartSnap}
                        onToggleSnap={() => setSmartSnap(!smartSnap)}
                      />
                    }
                  />
                </div>
              ) : projectSection === 'video-breakdown' ? (
                <VideoBreakdown key={board.id} board={board} urls={mediaUrls} readOnly={readOnly}
                  onGoToCanvas={() => selectProjectSection('canvas')}
                  onChange={(change, editing) => changeBoard(current => current.id === board.id ? {
                    ...current, videoBreakdown: change(current.videoBreakdown ?? []),
                  } : current, editing ? { key: 'edit' } : undefined)} />
              ) : (
                <StoryboardSection
                  key={board.id}
                  board={board}
                  urls={mediaUrls}
                  script={board.storyboardScript ?? ''}
                  readOnly={readOnly}
                  onScriptChange={script => changeBoard(current => current.id === board.id && (current.storyboardScript ?? '') !== script
                    ? { ...current, storyboardScript: script }
                    : current, { history: false })}
                  onOpenSettings={() => setModal('settings')}
                />
              )}
            </main>
          </div>

          {contextMenu && (
            <CanvasContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              onOpenDownload={() => { setContextMenu(null); openDownloadModal(); }}
              onPickFiles={() => { setContextMenu(null); mediaFile.current?.click(); }}
              onFit={() => { void fitCanvas(); setContextMenu(null); }}
              onTidy={() => { setContextMenu(null); tidyCanvas(); }}
              canTidy={board.nodes.filter(n => n.data.kind !== 'frame').length >= 2}
              onOpenSearch={() => { setContextMenu(null); setModal('search'); }}
              onClose={() => setContextMenu(null)}
              onPaste={() => { setContextMenu(null); void pasteFromMenu(); }}
              readOnly={readOnly}
            />
          )}

          {shotNode && shots && (shots.gallery ? (
            <ShotGalleryDialog
              node={shotNode}
              mediaUrls={mediaUrls}
              readOnly={readOnly}
              notify={notify}
              onContinueShots={() => setShots({ ...shots, gallery: false })}
              onGoToBreakdown={() => { closeShots(); selectProjectSection('video-breakdown'); }}
              onDeleteCapture={captureId => deleteCapture(shotNode.id, captureId)}
              onAddCapture={capture => { addCapture(shotNode.id, capture); }}
              onClose={closeShots}
            />
          ) : (
            <ShotWorkbench
              key={`${shots.boardId}:${shots.id}:${shots.asset}`}
              node={shotNode}
              source={(shotNode.data.mediaId ? mediaUrls[shotNode.data.mediaId] : undefined) || shotNode.data.url}
              initialTime={getVideoPlayback(shotNode.id).time}
              readOnly={!!readOnly}
              getMediaUrl={id => id ? mediaUrls[id] : undefined}
              onAddCapture={addCapture}
              tagOptions={shotCaptureTags(board)}
              onTagCapture={tagCapture}
              onDeleteTag={deleteProjectTag}
              onDeleteCapture={deleteCapture}
              onDeleteAllCaptures={deleteAllCaptures}
              onSyncPlaybackTime={seekVideoTo}
              onClose={closeShots}
              minimized={shots.minimized}
              onMinimizedChange={setShotWindowMinimized}
              toastHostRef={setShotToastHost}
              notify={notify}
            />
          ))}
          <Toasts busy={busy} portalTarget={shotNode && shots && !shots.gallery && !shots.minimized ? shotToastHost : null} />

          {scriptAnalysis.request?.boardId === board.id && (
            <StartScriptAnalysisDialog title={scriptAnalysis.request.title} onAnalyze={scriptAnalysis.analyze}
              onClose={scriptAnalysis.closeRequest} />
          )}

          {modal && (
            <div ref={modalHost} style={{ display: 'contents' }}>
              <ModalShell kind={modal} locked={creatingBoard || (modal === 'drafts' && !!busy)} closeDisabled={creatingBoard || (modal === 'drafts' && !!busy)} onClose={closeModal}>
                <Suspense fallback={null}>
                  {modal === 'new' && (
                    <NewBoardDialog
                      name={boardName}
                      onName={setBoardName}
                      directory={boardDirectory}
                      directoryError={directoryError}
                      creating={creatingBoard}
                      readOnly={readOnly}
                      onChooseDirectory={() => void chooseBoardDirectory()}
                      onClearDirectory={() => { setBoardDirectory(null); setDirectoryError(''); }}
                      onCreate={() => { setProjectSection('canvas'); void addBoard('blank'); }}
                    />
                  )}
                  {modal === 'import' && (
                    <ImportDialog
                      value={linkValue}
                      onTextChange={value => { setLinkValue(value); setImportFormError(''); }}
                      error={importFormError}
                      videoAvailable={isVideoImportAvailable()}
                      readOnly={readOnly}
                      busy={!!busy}
                      onPickFiles={() => mediaFile.current?.click()}
                      onSubmitLink={() => pasteText(linkValue)}
                    />
                  )}
                  {modal === 'settings' && (
                    <SettingsDialog
                      readOnly={readOnly}
                      busy={!!busy}
                      videoStorage={videoStorage}
                      changingVideoStorage={changingVideoStorage}
                      onChooseVideoStorage={() => void chooseVideoStorage()}
                      onResetVideoStorage={() => void resetVideoStorage()}
                      onRevealVideoStorage={() => void revealVideoStorage()}
                    />
                  )}
                  {modal === 'imports' && (
                    <VideoImportsDialog
                      entries={importEntries}
                      readOnly={readOnly}
                      videoAvailable={isVideoImportAvailable()}
                      isActionPending={id => videoActions.current.has(id)}
                      onGoToCard={goToImportCard}
                      onCancel={cancelVideoImportAction}
                      onRetry={retryVideoImportAction}
                    />
                  )}
                  {modal === 'search' && (
                    <CommandPaletteDialog
                      workspace={workspace}
                      board={board}
                      activeSection={projectSection}
                      readOnly={readOnly}
                      smartSnap={smartSnap}
                      removedVideoCount={removedVideoCount}
                      onClose={closeModal}
                      onRunAction={runCommandAction}
                      onSelectCard={nodeId => {
                        selectProjectSection('canvas');
                        setSelectedIds([nodeId]);
                        setCanvasReveal({ boardId: board.id, ids: [nodeId], instant: false });
                      }}
                      onJumpTranscriptLine={(transcriptId, videoId, time) => {
                        selectProjectSection('canvas');
                        const focusId = videoId ?? transcriptId;
                        setSelectedIds([focusId]);
                        setCanvasReveal({ boardId: board.id, ids: [focusId], instant: false });
                        if (videoId) playVideo(videoId, time);
                      }}
                      onSwitchBoard={boardId => {
                        if (boardId !== board.id) switchBoard(boardId);
                        selectProjectSection('canvas');
                      }}
                    />
                  )}
                  {modal === 'drafts' && (
                    <VideoDraftsDialog
                      entries={workspace.videoDrafts ?? []}
                      readOnly={readOnly}
                      busy={!!busy}
                      onRestore={restoreVideoDraftAction}
                      onPurge={id => void purgeVideoDraftsAction([id])}
                      onPurgeAll={() => void purgeVideoDraftsAction((workspace.videoDrafts ?? []).map(item => item.id))}
                      onRevealAsset={entry => {
                        void window.fieldVideoImports?.revealAssetInFolder?.({
                          nativeProjectId: entry.node.data.nativeProjectId,
                          nativeAssetId: entry.node.data.nativeAssetId,
                          url: entry.node.data.url,
                        }).catch(error => notify(errorMessage(error)));
                      }}
                    />
                  )}
                </Suspense>
              </ModalShell>
            </div>
          )}

          {recoveryPrompt && <Suspense fallback={null}><DirectoryRecoveryDialog recovery={recoveryPrompt} onDecision={decideRecovery} /></Suspense>}
          <HiddenFileInputs mediaInput={mediaFile} onMediaFiles={files => void importFiles(files)} />
        </div>
      </CardContext.Provider>
    </BoardContext.Provider>
  );
}
