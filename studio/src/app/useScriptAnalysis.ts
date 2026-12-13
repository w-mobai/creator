import { useCallback, useRef, useState, type RefObject } from 'react';
import { avoidCardObstacles, pushMovedCardsBelowObstacles } from '../card-collision';
import { getCardBounds, type CardMeasurements } from '../card-placement';
import { DEFAULT_SCRIPT_ANALYSIS_CARD_SIZE } from '../card-size';
import { uid, type Board, type BoardNode, type CardData, type Workspace } from '../model';
import { ANALYSIS_INPUT_LIMIT, scriptAnalysisLines, scriptAnalysisMarkdown } from '../script-analysis';
import { STORAGE_LIMITS } from '../storage';
import type { CanvasRevealRequest } from './types';
import { isTranscriptCard } from './useTranscriptTasks';
import { errorMessage } from './utils';

type Position = { x: number; y: number };
const clampPosition = (value: number) => Math.max(-9_990_000, Math.min(9_990_000, Math.round(value)));

export function useScriptAnalysis({
  workspaceRef, readOnlyRef, measurementsRef, changeBoard, settleScriptAnalysis, setSelectedIds, setCanvasReveal, markFresh, notify,
}: {
  workspaceRef: RefObject<Workspace | null>;
  readOnlyRef: RefObject<boolean>;
  measurementsRef: RefObject<CardMeasurements>;
  changeBoard: (update: (board: Board) => Board) => boolean;
  settleScriptAnalysis: (boardId: string, cardId: string, patch: Partial<CardData>) => void;
  setSelectedIds: (ids: string[]) => void;
  setCanvasReveal: (request: CanvasRevealRequest) => void;
  markFresh: (ids: string[]) => void;
  notify: (message: string) => void;
}) {
  const [request, setRequest] = useState<{ boardId: string; id: string; title: string; position?: Position } | null>(null);
  const running = useRef(new Map<string, string>());
  const isScriptAnalysisRunning = useCallback((id: string) => {
    const boardId = running.current.get(id);
    return Boolean(boardId && boardId === workspaceRef.current?.activeBoardId);
  }, [workspaceRef]);
  const closeRequest = useCallback(() => setRequest(null), []);

  const branchTranscriptToAnalysis = useCallback((id: string, position?: Position) => {
    const workspace = workspaceRef.current;
    const board = workspace?.boards.find(item => item.id === workspace.activeBoardId);
    const node = board?.nodes.find(item => item.id === id && isTranscriptCard(item.data));
    if (!board || !node || readOnlyRef.current) return;
    if (!window.fieldScriptAnalysis) {
      notify('请在创作家桌面版中使用 AI文案拆解。');
      return;
    }
    const video = board.nodes.find(item => item.id === node.data.citation?.nodeId && item.data.kind === 'video');
    const title = (video?.data.title || node.data.citation?.title || node.data.title || '逐字稿').slice(0, 500);
    setRequest({ boardId: board.id, id, title, position });
  }, [notify, readOnlyRef, workspaceRef]);

  function analyze(focus: string) {
    const api = window.fieldScriptAnalysis;
    if (!request || !api || readOnlyRef.current) throw new Error('当前窗口无法拆解文案。');
    const current = workspaceRef.current;
    const board = current?.boards.find(item => item.id === request.boardId && item.id === current.activeBoardId);
    const transcript = board?.nodes.find(item => item.id === request.id && isTranscriptCard(item.data));
    if (!board || !transcript || transcript.data.sourceStatus === 'transcribing') throw new Error('请等待逐字稿生成后再拆解。');
    if (board.nodes.length >= STORAGE_LIMITS.nodes || board.edges.length >= STORAGE_LIMITS.edges) {
      throw new Error('画布的卡片或连线已达上限，无法添加文案拆解。');
    }
    const lines = scriptAnalysisLines(transcript.data);
    if (!lines.length) throw new Error('这张卡片没有可拆解的文字。');
    if (lines.reduce((total, line) => total + line.text.length, 0) > ANALYSIS_INPUT_LIMIT) {
      throw new Error('逐字稿超过20万字，请缩短后再拆解。');
    }

    const id = uid();
    const saved = changeBoard(latest => {
      if (latest.id !== board.id) return latest;
      const source = latest.nodes.find(item => item.id === transcript.id);
      if (!source) return latest;
      const bounds = getCardBounds(source, measurementsRef.current);
      const size = DEFAULT_SCRIPT_ANALYSIS_CARD_SIZE;
      const position = request.position;
      const dropped = position && Number.isFinite(position.x) && Number.isFinite(position.y);
      const card: BoardNode = {
        id,
        type: 'card',
        position: {
          x: clampPosition(dropped ? position.x : bounds.x + bounds.width + 112),
          y: clampPosition(dropped ? position.y - size.height / 2 : bounds.y),
        },
        style: size,
        data: {
          kind: 'note',
          tone: 'paper',
          title: '文案拆解',
          body: '',
          scriptAnalysisTask: { status: 'running' },
          citation: { nodeId: source.id, title: request.title },
        },
      };
      const nodes = [...latest.nodes, card];
      return {
        ...latest,
        nodes: dropped ? avoidCardObstacles(nodes, [id], measurementsRef.current)
          : pushMovedCardsBelowObstacles(nodes, [id], measurementsRef.current),
        edges: [...latest.edges, { id: uid(), source: source.id, target: id, type: 'default' }],
      };
    });
    if (!saved) throw new Error('无法在画布中添加文案拆解卡片。');
    running.current.set(id, board.id);
    setSelectedIds([id]);
    markFresh([id]);
    setCanvasReveal({ boardId: board.id, ids: [id], instant: false });
    closeRequest();

    void api.analyze({ title: request.title, focus, lines }).then(result => {
      const latest = workspaceRef.current?.boards.find(item => item.id === board.id);
      const source = latest?.nodes.find(item => item.id === transcript.id);
      if (!source || source.data.sourceStatus === 'transcribing'
        || JSON.stringify(scriptAnalysisLines(source.data)) !== JSON.stringify(lines)) {
        throw new Error('逐字稿在拆解期间有改动，请重新发起拆解。');
      }
      settleScriptAnalysis(board.id, id, {
        body: scriptAnalysisMarkdown(result),
        scriptAnalysis: result,
        scriptAnalysisTask: undefined,
      });
    }).catch(error => {
      settleScriptAnalysis(board.id, id, {
        scriptAnalysisTask: { status: 'failed', message: errorMessage(error).slice(0, 1000) },
      });
    }).finally(() => running.current.delete(id));
  }

  return { request, analyze, closeRequest, branchTranscriptToAnalysis, isScriptAnalysisRunning };
}
