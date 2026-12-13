import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { uid, type Board, type BoardNode, type CardData, type Workspace } from '../model';
import { getMedia, validateBoard } from '../storage';
import { DEFAULT_TRANSCRIPT_CARD_SIZE } from '../card-size';
import { avoidCardObstacles, pushMovedCardsBelowObstacles } from '../card-collision';
import { getCardBounds, type CardMeasurements } from '../card-placement';
import type { ToastOptions } from '../shell/Toasts';
import type { CanvasRevealRequest } from './types';
import { errorMessage } from './utils';

const SAFE_COORD_LIMIT = 9_990_000;
const clampCoord = (value: number) => Math.max(-SAFE_COORD_LIMIT, Math.min(SAFE_COORD_LIMIT, Math.round(value)));

export function isTranscriptCard(data: Pick<CardData, 'kind' | 'tags'>): boolean {
  return data.kind === 'note' && !!data.tags?.includes('逐字稿');
}

export function useTranscriptTasks({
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
}: {
  workspaceRef: RefObject<Workspace | null>;
  boardRef: RefObject<Board | null>;
  readOnlyRef: RefObject<boolean>;
  measurementsRef: RefObject<CardMeasurements>;
  changeBoard: (fn: (value: Board) => Board, options?: { history?: boolean; key?: string }) => boolean;
  setNext: (next: Workspace) => void;
  setSelectedIds: (ids: string[]) => void;
  setCanvasReveal: (req: CanvasRevealRequest | null) => void;
  markFresh: (ids: string[]) => void;
  notify: (message: string, options?: ToastOptions) => void;
}) {
  const activeJobs = useRef(new Map<string, string>()); // transcriptNodeId -> jobId
  const recovered = useRef(false);

  const patchTranscriptNode = useCallback((targetNodeId: string, expectedJobId: string | undefined, patch: Partial<CardData>) => {
    const current = workspaceRef.current;
    if (!current || readOnlyRef.current) return false;
    let updated = false;
    const nextBoards = current.boards.map(board => {
      const idx = board.nodes.findIndex(n => n.id === targetNodeId);
      if (idx < 0) return board;
      const node = board.nodes[idx];
      if (expectedJobId && node.data.nativeTranscriptId !== expectedJobId) return board;
      const nextNodes = board.nodes.slice();
      nextNodes[idx] = { ...node, data: { ...node.data, ...patch } };
      const nextBoard = { ...board, updatedAt: new Date().toISOString(), nodes: nextNodes };
      if (patch.sourceStatus === 'completed') validateBoard(nextBoard);
      updated = true;
      return nextBoard;
    });
    if (updated) setNext({ ...current, boards: nextBoards });
    return updated;
  }, [readOnlyRef, setNext, workspaceRef]);

  useEffect(() => {
    const api = window.fieldTranscriber;
    if (!api) return;
    return api.onProgress(event => {
      if (activeJobs.current.get(event.targetNodeId) !== event.jobId) return;
      patchTranscriptNode(event.targetNodeId, event.jobId, {
        sourceStatus: 'transcribing',
        sourceAuthor: String(Math.max(1, Math.min(99, Math.round(event.progress)))),
        excerptNote: event.message,
      });
    });
  }, [patchTranscriptNode]);

  // Mark stale 'transcribing' cards from a closed previous app session as interrupted so user can retry.
  useEffect(() => {
    const current = workspaceRef.current;
    if (!current || recovered.current || readOnlyRef.current) return;
    recovered.current = true;
    let changed = false;
    const boards = current.boards.map(board => {
      let boardChanged = false;
      const nodes = board.nodes.map(node => {
        if (isTranscriptCard(node.data) && node.data.sourceStatus === 'transcribing' && !activeJobs.current.has(node.id)) {
          boardChanged = true;
          changed = true;
          return {
            ...node,
            data: {
              ...node.data,
              sourceStatus: 'failed',
              excerptNote: '上次识别已中断，点击重新识别即可继续。',
            },
          };
        }
        return node;
      });
      return boardChanged ? { ...board, nodes } : board;
    });
    if (changed) setNext({ ...current, boards });
  });

  const runJob = useCallback(async (boardId: string, transcriptNodeId: string, sourceNode: BoardNode, jobId: string) => {
    const api = window.fieldTranscriber;
    if (!api) {
      patchTranscriptNode(transcriptNodeId, jobId, {
        sourceStatus: 'failed',
        excerptNote: '请在桌面端运行创作家以使用本机语音识别。',
      });
      return;
    }
    activeJobs.current.set(transcriptNodeId, jobId);
    try {
      const board = workspaceRef.current?.boards.find(b => b.id === boardId);
      let mediaBytes: Uint8Array | undefined;
      let mediaExt = '.mp4';
      const hasNativeFile = !!(sourceNode.data.nativeProjectId && sourceNode.data.nativeAssetId)
        || (typeof sourceNode.data.url === 'string' && sourceNode.data.url.startsWith('field-media://'));
      if (!hasNativeFile && sourceNode.data.mediaId) {
        const record = await getMedia(sourceNode.data.mediaId);
        if (record?.blob) {
          mediaBytes = new Uint8Array(await record.blob.arrayBuffer());
          const extMatch = /\.([a-z0-9]{2,5})$/i.exec(record.name || '');
          if (extMatch) mediaExt = `.${extMatch[1].toLowerCase()}`;
        }
      }
      const response = await api.transcribe({
        jobId,
        targetNodeId: transcriptNodeId,
        sourceNode,
        boardStorageId: board?.storage?.id,
        mediaBytes,
        mediaExt,
      });
      if (activeJobs.current.get(transcriptNodeId) !== jobId) return;
      const applied = patchTranscriptNode(transcriptNodeId, jobId, {
        sourceStatus: 'completed',
        sourceAuthor: '100',
        excerptNote: response.lines.length ? `共 ${response.lines.length} 句 · 耗时 ${response.elapsedSeconds}s` : '未检测到人声语音',
        transcript: response.lines,
        body: response.text || '（未在这段视频中检测到清晰人声）',
      });
      if (applied) notify(response.lines.length ? `逐字稿识别完成（共 ${response.lines.length} 句）` : '识别完成，未检测到清晰人声');
    } catch (error) {
      if (activeJobs.current.get(transcriptNodeId) !== jobId) return;
      const detail = errorMessage(error).replace(/\0/g, '').slice(0, 4000);
      const msg = /字幕数量超过限制|卡片正文为空、过长/.test(detail)
        ? '识别结果超过逐字稿保存上限，请将原视频分段后分别识别。'
        : detail;
      const cancelled = /取消|AbortError/i.test(msg);
      patchTranscriptNode(transcriptNodeId, jobId, {
        sourceStatus: cancelled ? 'cancelled' : 'failed',
        excerptNote: cancelled ? '已取消识别' : msg,
      });
      if (!cancelled) notify(`逐字稿识别失败：${msg}`);
    } finally {
      if (activeJobs.current.get(transcriptNodeId) === jobId) {
        activeJobs.current.delete(transcriptNodeId);
      }
    }
  }, [notify, patchTranscriptNode, workspaceRef]);

  const branchVideoToTranscript = useCallback((videoNodeId: string, dropPosition?: { x: number; y: number }) => {
    const current = boardRef.current;
    if (!current || readOnlyRef.current) return;
    const videoNode = current.nodes.find(n => n.id === videoNodeId && n.data.kind === 'video');
    if (!videoNode) return;

    const jobId = uid();
    const videoBox = getCardBounds(videoNode, measurementsRef.current);
    const baseTitle = (videoNode.data.title || '视频').trim();
    const hasCustomDrop = !!dropPosition && Number.isFinite(dropPosition.x) && Number.isFinite(dropPosition.y);
    const initialPosition = hasCustomDrop
      ? {
          x: clampCoord(dropPosition.x),
          y: clampCoord(dropPosition.y - DEFAULT_TRANSCRIPT_CARD_SIZE.height / 2),
        }
      : {
          x: clampCoord(videoBox.x + videoBox.width + 112),
          y: clampCoord(videoBox.y),
        };

    const rawCard: BoardNode = {
      id: uid(),
      type: 'card',
      position: initialPosition,
      style: { ...DEFAULT_TRANSCRIPT_CARD_SIZE },
      data: {
        kind: 'note',
        title: `${baseTitle} · 逐字稿`,
        body: '',
        tone: 'paper',
        tags: ['逐字稿'],
        citation: { nodeId: videoNode.id, title: baseTitle },
        sourceStatus: 'transcribing',
        sourceAuthor: '5',
        excerptNote: '正在提取音频…',
        nativeTranscriptId: jobId,
      },
    };
    const nextNodes = hasCustomDrop
      ? avoidCardObstacles([...current.nodes, rawCard], [rawCard.id], measurementsRef.current)
      : pushMovedCardsBelowObstacles([...current.nodes, rawCard], [rawCard.id], measurementsRef.current);
    const placedCard = nextNodes[nextNodes.length - 1];
    const edge = {
      id: uid(),
      source: videoNode.id,
      target: placedCard.id,
      type: 'default',
    };

    const ok = changeBoard(b => ({
      ...b,
      nodes: nextNodes,
      edges: [...b.edges, edge],
    }));
    if (!ok) return;

    setSelectedIds([placedCard.id]);
    markFresh([placedCard.id]);
    setCanvasReveal({
      boardId: current.id,
      ids: hasCustomDrop ? [placedCard.id] : [videoNode.id, placedCard.id],
      instant: false,
    });
    void runJob(current.id, placedCard.id, videoNode, jobId);
  }, [boardRef, changeBoard, markFresh, measurementsRef, readOnlyRef, runJob, setCanvasReveal, setSelectedIds]);

  const retryTranscriptCard = useCallback((transcriptNodeId: string) => {
    const current = boardRef.current;
    if (!current || readOnlyRef.current) return;
    const card = current.nodes.find(n => n.id === transcriptNodeId);
    if (!card || !isTranscriptCard(card.data)) return;
    const sourceId = card.data.citation?.nodeId || current.edges.find(e => e.target === transcriptNodeId)?.source;
    const videoNode = sourceId ? current.nodes.find(n => n.id === sourceId && n.data.kind === 'video') : undefined;
    if (!videoNode) {
      notify('找不到关联的原视频卡片，无法重新识别。');
      return;
    }
    const jobId = uid();
    patchTranscriptNode(transcriptNodeId, undefined, {
      nativeTranscriptId: jobId,
      sourceStatus: 'transcribing',
      sourceAuthor: '5',
      excerptNote: '正在重新提取音频…',
    });
    void runJob(current.id, transcriptNodeId, videoNode, jobId);
  }, [boardRef, notify, patchTranscriptNode, readOnlyRef, runJob]);

  const cancelTranscriptCard = useCallback((transcriptNodeId: string) => {
    const jobId = activeJobs.current.get(transcriptNodeId)
      ?? boardRef.current?.nodes.find(n => n.id === transcriptNodeId)?.data.nativeTranscriptId;
    activeJobs.current.delete(transcriptNodeId);
    if (jobId) void window.fieldTranscriber?.cancel(jobId).catch(() => {});
    patchTranscriptNode(transcriptNodeId, undefined, {
      sourceStatus: 'cancelled',
      excerptNote: '已取消识别',
    });
  }, [boardRef, patchTranscriptNode]);

  return {
    branchVideoToTranscript,
    retryTranscriptCard,
    cancelTranscriptCard,
  };
}
