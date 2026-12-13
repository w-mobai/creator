import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Viewport } from '@xyflow/react';
import type { Workspace } from '../model';
import { loadWorkspace, saveWorkspace, mergeFolderMedia } from '../storage';
import { removeVideoDraftEntries, unreferencedDraftMediaIds } from '../video-drafts';
import { createBoard } from '../templates';
import { DEFAULT_IMAGE_CARD_WIDTH, DEFAULT_TRANSCRIPT_CARD_SIZE, DEFAULT_VIDEO_CARD_WIDTH } from '../card-size';
import type { SaveStatus } from './types';
import { errorMessage } from './utils';

export function useWorkspaceStore({ busyRef }: {
  busyRef: RefObject<string>;
}) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const workspaceRef = useRef<Workspace | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [saveError, setSaveError] = useState('');
  const saveQueue = useRef(Promise.resolve());
  const saveVersion = useRef(0);
  const savedVersion = useRef(0);
  const purgeVersion = useRef(0);
  const visibleChange = useRef(false);
  const contentVersion = useRef(0);
  const writerLockResolved = useRef(!navigator.locks);
  const [readOnly, setReadOnly] = useState(!!navigator.locks);
  const readOnlyRef = useRef(!!navigator.locks);
  const [loadError, setLoadError] = useState('');

  const persist = useCallback((value: Workspace, version: number, silent = false) => {
    if (readOnlyRef.current) return Promise.resolve();
    if (!silent) setSaveStatus('saving');
    const operation = saveQueue.current.catch(() => {}).then(() => version < purgeVersion.current ? undefined : saveWorkspace(value, {
      onNormalized: (before, saved) => {
        const current = workspaceRef.current;
        if (!current) return;
        const next = mergeFolderMedia(current, before, saved);
        if (next !== current) { workspaceRef.current = next; setWorkspace(next); }
      },
    }));
    saveQueue.current = operation;
    void operation.then(() => {
      savedVersion.current = Math.max(savedVersion.current, version);
      if (saveVersion.current === version) { setSaveStatus('saved'); setSaveError(''); }
    }, error => {
      setSaveStatus('error');
      setSaveError(errorMessage(error));
    });
    return operation;
  }, []);

  const setNext = useCallback((next: Workspace) => {
    if (readOnlyRef.current) return;
    workspaceRef.current = next;
    setWorkspace(next);
    saveVersion.current++;
    contentVersion.current = saveVersion.current;
    visibleChange.current = true;
    setSaveStatus('saving');
  }, []);

  const commitVideoDraftPurge = useCallback((draftIds: readonly string[]) => {
    const operation = saveQueue.current.catch(() => {}).then(async () => {
      const current = workspaceRef.current;
      if (!current || readOnlyRef.current) throw new Error('当前窗口无法清除已移除的视频。');
      const next = removeVideoDraftEntries(current, draftIds);
      const { captures, videos } = unreferencedDraftMediaIds(current, draftIds);
      await saveWorkspace(next, { folders: false, removeMediaIds: new Set([...captures, ...videos]) });
      // Background tasks may have updated another card during the transaction.
      setNext(removeVideoDraftEntries(workspaceRef.current ?? next, draftIds));
      purgeVersion.current = saveVersion.current;
      return captures;
    });
    saveQueue.current = operation.then(() => {}, () => {});
    return operation;
  }, [setNext]);

  const saveViewport = useCallback((boardId: string, viewport: Viewport) => {
    if (readOnlyRef.current || ![viewport.x, viewport.y, viewport.zoom].every(Number.isFinite)) return;
    const current = workspaceRef.current;
    const target = current?.boards.find(item => item.id === boardId);
    if (!current || !target) return;
    const saved = target.viewport;
    if (saved.x === viewport.x && saved.y === viewport.y && saved.zoom === viewport.zoom) return;
    const next = { ...current, boards: current.boards.map(item => item.id === boardId ? { ...item, viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom } } : item) };
    workspaceRef.current = next;
    setWorkspace(next);
    saveVersion.current++;
  }, []);

  useEffect(() => {
    let active = true;
    void loadWorkspace().then(value => {
      if (!active) return;
      const blank = createBoard('blank');
      blank.title = '视频画布';
      let ready: Workspace = value ?? { schema: 1 as const, activeBoardId: blank.id, boards: [blank] };

      // Upgrade legacy default card dimensions while preserving saved content.
      let cleaned = false;
      const cleanedBoards = ready.boards.map(board => {
        let boardChanged = false;
        const enlargedVideos = new Map<string, number>(); // videoId -> new right edge x
        const nodes = board.nodes
          .map(n => {
            if (n.data.kind === 'video' && (n.style?.width === 290 || !n.style?.width) && n.style?.height === undefined) {
              boardChanged = true;
              enlargedVideos.set(n.id, n.position.x + DEFAULT_VIDEO_CARD_WIDTH);
              return { ...n, style: { width: DEFAULT_VIDEO_CARD_WIDTH } };
            }
            if (n.data.kind === 'image' && n.style?.width === 290 && n.style?.height === undefined) {
              boardChanged = true;
              return { ...n, style: { width: DEFAULT_IMAGE_CARD_WIDTH } };
            }
            return n;
          })
          .map(n => {
            const isLegacyTranscriptSize = (n.style?.width === 340 && n.style?.height === 360)
              || (n.style?.width === 680 && n.style?.height === 560)
              || (n.style?.width === 800 && n.style?.height === 660);
            if (n.data.kind === 'note' && n.data.tags?.includes('逐字稿') && isLegacyTranscriptSize) {
              boardChanged = true;
              const srcId = n.data.citation?.nodeId || board.edges.find(e => e.target === n.id)?.source;
              const videoRight = srcId ? enlargedVideos.get(srcId) : undefined;
              const nextX = videoRight !== undefined && n.position.x < videoRight + 80 ? Math.round(videoRight + 112) : n.position.x;
              return {
                ...n,
                position: nextX !== n.position.x ? { ...n.position, x: nextX } : n.position,
                style: { ...DEFAULT_TRANSCRIPT_CARD_SIZE },
              };
            }
            return n;
          });
        if (boardChanged) {
          cleaned = true;
          return { ...board, nodes };
        }
        return board;
      });
      if (cleaned) {
        ready = { ...ready, boards: cleanedBoards };
      }

      const needsSync = !value || ready.boards.some(item => !!item.storage) || cleaned;
      if (needsSync) { saveVersion.current++; contentVersion.current = saveVersion.current; }
      workspaceRef.current = ready;
      setWorkspace(ready);
      setSaveStatus(readOnlyRef.current && writerLockResolved.current ? 'readonly' : needsSync ? 'saving' : 'saved');
    }).catch(error => {
      if (active) { setLoadError(errorMessage(error)); setSaveStatus('error'); }
    });
    return () => { active = false; };
  }, [persist]);

  useEffect(() => {
    if (!workspace || readOnly) return;
    if (saveVersion.current === savedVersion.current) return;
    const timer = setTimeout(() => {
      const silent = !visibleChange.current;
      visibleChange.current = false;
      void persist(workspace, saveVersion.current, silent);
    }, 250);
    return () => clearTimeout(timer);
  }, [workspace, readOnly, persist]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if ((!readOnlyRef.current && savedVersion.current < contentVersion.current) || busyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    const off = window.studio?.onFlush(async () => {
      if (busyRef.current) throw new Error('视频正在写入画布，请稍后关闭。');
      if (workspaceRef.current && !readOnlyRef.current) await persist(workspaceRef.current, saveVersion.current);
    });
    return () => { window.removeEventListener('beforeunload', handler); off?.(); };
  }, [persist]);

  useEffect(() => {
    if (!navigator.locks) return;
    let active = true;
    let release: () => void = () => {};
    const hold = new Promise<void>(resolve => { release = resolve; });
    void navigator.locks.request('field-workspace-writer', { ifAvailable: true }, async lock => {
      if (!active) return;
      writerLockResolved.current = true;
      if (!lock) { readOnlyRef.current = true; setReadOnly(true); setSaveStatus('readonly'); return; }
      readOnlyRef.current = false;
      setReadOnly(false);
      setSaveStatus(current => current === 'readonly' ? (savedVersion.current < saveVersion.current ? 'saving' : 'saved') : current);
      await hold;
    });
    return () => { active = false; release(); };
  }, []);

  const retrySave = useCallback(() => {
    const current = workspaceRef.current;
    if (current) void persist(current, saveVersion.current);
  }, [persist]);

  return { workspace, setWorkspace, workspaceRef, saveStatus, saveError, saveQueue, saveVersion, writerLockResolved, readOnly, readOnlyRef, loadError, persist, setNext, saveViewport, retrySave, commitVideoDraftPurge };
}
