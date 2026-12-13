import { useCallback, useRef, useState, type RefObject } from 'react';
import type { Board, CardData, VideoDraftEntry, Workspace } from '../model';
import { validateBoard } from '../storage';
import { appendVideoDrafts } from '../video-drafts';
import type { ToastOptions } from '../shell/Toasts';
import { clone, errorMessage } from './utils';

interface BoardSnapshot {
  board: Board;
  drafts: VideoDraftEntry[];
}

function snapshot(board: Board, workspace: Workspace | null): BoardSnapshot {
  return {
    board: clone(board),
    drafts: workspace?.videoDrafts?.filter(entry => entry.boardId === board.id) ?? [],
  };
}

/**
 * Undo history per board and the one way to change the open board (CORE-32: moved out of App.tsx unchanged): every
 * edit goes through `changeBoard` (validated, one undo step unless `history:false`; quick typing merges into one step).
 */
export function useBoardHistory({workspaceRef,boardRef,readOnly,notify,setNext}:{
  workspaceRef:RefObject<Workspace|null>;
  boardRef:RefObject<Board|null>;
  readOnly:boolean;
  notify:(message:string,options?:ToastOptions)=>void;
  setNext:(next:Workspace)=>void;
}) {
  const history=useRef(new Map<string,{past:BoardSnapshot[];future:BoardSnapshot[];key:string;time:number}>());
  const [,setHistoryVersion]=useState(0);
  const pushHistory=useCallback((old:Board,key='command')=>{
    const h=history.current.get(old.id)??{past:[],future:[],key:'',time:0};
    if(key!=='edit'||h.key!==key||Date.now()-h.time>800){h.past.push(snapshot(old, workspaceRef.current));if(h.past.length>60)h.past.shift();}
    h.future=[];h.key=key;h.time=Date.now();history.current.set(old.id,h);setHistoryVersion(v=>v+1);
  },[workspaceRef]);
  const changeBoard=useCallback((fn:(value:Board)=>Board,options:{history?:boolean;key?:string}={})=>{
    if(readOnly){notify('另一个窗口正在编辑。请关闭它，再重新载入此窗口。');return false;}
    const current=workspaceRef.current;if(!current)return false;
    const old=current.boards.find(b=>b.id===current.activeBoardId);if(!old)return false;
    const next=fn(old);if(next===old)return false;
    if(options.history!==false){try{validateBoard(next);}catch(error){notify(`这次修改未保存：${errorMessage(error)}`);return false;}}
    if(options.history!==false)pushHistory(old,options.key);
    setNext({...current,boards:current.boards.map(b=>b.id===old.id?{...next,updatedAt:new Date().toISOString()}:b)});
    return true;
  },[notify,pushHistory,readOnly,setNext]);
  const settleScriptAnalysis = useCallback((boardId: string, cardId: string, patch: Partial<CardData>) => {
    const current = workspaceRef.current;
    if (!current || readOnly) return;
    const complete = (board: Board): Board => {
      const index = board.nodes.findIndex(node => node.id === cardId && node.data.scriptAnalysisTask?.status === 'running');
      if (index < 0) return board;
      const nodes = board.nodes.slice();
      const card = nodes[index];
      nodes[index] = { ...card, data: { ...card.data, ...patch } };
      return { ...board, nodes };
    };
    const live = current.boards.find(board => board.id === boardId);
    const next = live && complete(live);
    if (next && next !== live) validateBoard(next);

    // Undoing a canvas edit should restore the layout without rolling back a finished request.
    const snapshots = history.current.get(boardId);
    if (snapshots) {
      for (const entry of [...snapshots.past, ...snapshots.future]) entry.board = complete(entry.board);
    }
    if (next && next !== live) {
      setNext({
        ...current,
        boards: current.boards.map(board => board === live ? { ...next, updatedAt: new Date().toISOString() } : board),
      });
    }
  }, [readOnly, setNext, workspaceRef]);
  const undo=useCallback((redo=false)=>{
    if(readOnly)return;
    const current=workspaceRef.current;const b=boardRef.current;if(!current||!b)return;
    const h=history.current.get(b.id);if(!h)return;
    const next=redo?h.future.pop():h.past.pop();if(!next)return;
    (redo?h.past:h.future).push(snapshot(b, current));h.key='';
    const nextIds = new Set(next.board.nodes.map(node => node.id));
    const previousIds = new Set(b.nodes.map(node => node.id));
    const retained = current.videoDrafts?.filter(entry => entry.boardId !== b.id || !nextIds.has(entry.node.id));
    const existing = new Set(retained?.map(entry => entry.id));
    const returnedToDrafts = next.drafts.filter(entry => previousIds.has(entry.node.id)
      && !nextIds.has(entry.node.id) && !existing.has(entry.id));
    setNext(appendVideoDrafts({
      ...current,
      boards: current.boards.map(item => item.id === b.id ? {
        ...next.board,
        // Script editing uses the text field's undo history, separately from canvas changes.
        storyboardScript: item.storyboardScript,
        updatedAt: new Date().toISOString(),
      } : item),
      videoDrafts: retained?.length ? retained : undefined,
    }, returnedToDrafts));
    setHistoryVersion(v=>v+1);
  },[readOnly,setNext]);
  /**
   * “撤销” on a toast reverses exactly that change: while the board's cards and lines are untouched since, it is
   * the canvas undo; otherwise `fallback` reverses only that change on the same board (the history stays).
   */
  const undoChange=useCallback((boardId:string,fallback:(board:Board)=>Board)=>{
    const after=workspaceRef.current?.boards.find(item=>item.id===boardId);
    return ()=>{
      const current=workspaceRef.current;if(!current||current.activeBoardId!==boardId)return;
      const now=current.boards.find(item=>item.id===boardId);
      if(after&&now&&now.nodes===after.nodes&&now.edges===after.edges)undo();else changeBoard(fallback);
    };
  },[changeBoard,undo]);
  const forgetPurgedVideos = useCallback((drafts: readonly VideoDraftEntry[], captures: ReadonlySet<string>) => {
    const deletedDrafts = new Set(drafts.map(draft => draft.id));
    for (const [boardId, snapshots] of history.current) {
      const deletedNodes = new Set(drafts.filter(draft => draft.boardId === boardId).map(draft => draft.node.id));
      const clean = (board: Board): Board => ({
        ...board,
        nodes: board.nodes.filter(node => !deletedNodes.has(node.id)).map(node => {
          if (!node.data.frameCaptures?.some(capture => captures.has(capture.mediaId))) return node;
          return { ...node, data: { ...node.data, frameCaptures: node.data.frameCaptures.filter(capture => !captures.has(capture.mediaId)) } };
        }),
        edges: board.edges.filter(edge => !deletedNodes.has(edge.source) && !deletedNodes.has(edge.target)),
        ...(board.videoBreakdown && { videoBreakdown: board.videoBreakdown.map(row => ({
          ...row, frames: row.frames.filter(frame => !captures.has(frame.mediaId)),
        })) }),
      });
      const cleanSnapshot = (entry: BoardSnapshot): BoardSnapshot => ({
        board: clean(entry.board),
        drafts: entry.drafts.filter(draft => !deletedDrafts.has(draft.id)),
      });
      snapshots.past = snapshots.past.map(cleanSnapshot);
      snapshots.future = snapshots.future.map(cleanSnapshot);
    }
  }, []);
  return {history,pushHistory,changeBoard,undo,undoChange,forgetPurgedVideos,settleScriptAnalysis};
}
