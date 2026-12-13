import { useCallback, useMemo, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Board, BoardNode, CardData, VideoImportState, Workspace } from '../model';
import { uid } from '../model';
import { saveMedia, removeMedia, validateBoard } from '../storage';
import { createNode } from '../board-utils';
import { captionPlacementBounds, placeBatchAtPoint, placeBatchInView, placeCards } from '../card-placement';
import { readVideoPreview } from './local-media';
import type { Rect } from '../canvas/safe-area';
import { isVideoImportAvailable } from '../video-import';
import { showToast, type ToastOptions } from '../shell/Toasts';
import type { CanvasRevealRequest, Modal } from './types';
import { errorMessage } from './utils';
import { VIDEO_BATCH_LIMIT, sharedLinks, videoPlatform, taskTitle } from './video-links';
import { ImportRefusal, importFailure, importKind } from './import-messages';

export function useImportFlows({
  workspaceRef, boardRef, readOnlyRef, readOnly, setBusy, measurementsRef, persist, saveVersion,
  pushHistory, setNext, changeBoard, notify, fitCanvas, importToast, center, visibleView, batchFits,
  markFresh, setModal, setSelectedIds, setSelectedEdgeIds, setCanvasReveal, updateImportCard, launchVideoImport, pendingVideoSubmissions,
}: {
  workspaceRef: RefObject<Workspace | null>;
  boardRef: RefObject<Board | null>;
  readOnlyRef: RefObject<boolean>;
  readOnly: boolean;
  setBusy: Dispatch<SetStateAction<string>>;
  measurementsRef: RefObject<Record<string, { width: number; height: number }>>;
  persist: (value: Workspace, version: number, silent?: boolean) => Promise<void>;
  saveVersion: RefObject<number>;
  pushHistory: (old: Board, key?: string) => void;
  setNext: (next: Workspace) => void;
  changeBoard: (fn: (value: Board) => Board, options?: { history?: boolean; key?: string }) => boolean;
  notify: (message: string, options?: ToastOptions) => void;
  fitCanvas: (duration?: number, ids?: string[]) => void;
  importToast: RefObject<string | null>;
  center: () => { x: number; y: number };
  visibleView: () => Rect;
  batchFits: (nodes: BoardNode[]) => boolean;
  markFresh: (ids: string[]) => void;
  setModal: Dispatch<SetStateAction<Modal>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeIds: Dispatch<SetStateAction<string[]>>;
  setCanvasReveal: Dispatch<SetStateAction<CanvasRevealRequest | null>>;
  updateImportCard: (boardId: string, nodeId: string, attemptId: string, material?: Partial<CardData>, taskPatch?: Partial<VideoImportState>) => boolean;
  launchVideoImport: (boardId: string, nodeId: string, attemptId: string) => void;
  pendingVideoSubmissions: RefObject<Set<string>>;
}) {
  const [linkValue, setLinkValue] = useState('');
  const [importFormError, setImportFormError] = useState('');

  const viewAllAction = useMemo(() => ({ label: '查看全部', ariaLabel: '查看全部（F）', onAction: () => fitCanvas() }), [fitCanvas]);
  const notifyImported = useCallback((message: string, overflow: boolean) => {
    importToast.current = showToast(message, { tone: 'info', key: 'import-result', settle: true, ...(overflow ? { action: viewAllAction, duration: 8000 } : {}) });
  }, [viewAllAction]);

  const queueVideoLinks = useCallback(async (text: string, point?: { x: number; y: number }, selectedLinks?: string[]) => {
    setImportFormError('');
    if (readOnlyRef.current) { notify('当前窗口只读，请在正在编辑的窗口下载视频。'); return; }
    const fail = (message: string) => { setImportFormError(message); notify(message); };
    if (!isVideoImportAvailable()) { fail('自动下载视频需要创作家桌面版运行。'); return; }
    if (text.length > 20000) { fail('分享文案较长，请只保留视频链接后重试（最多 20,000 字符）。'); return; }
    const urls = selectedLinks ?? sharedLinks(text);
    if (!urls.length) { fail('没有找到完整的 http 或 https 视频链接。可直接粘贴平台的分享文案。'); return; }
    if (urls.length > VIDEO_BATCH_LIMIT) { fail(`一次最多下载 ${VIDEO_BATCH_LIMIT} 个视频，请分批粘贴。`); return; }

    const current = workspaceRef.current;
    const target = current?.boards.find(item => item.id === current.activeBoardId);
    if (!current || !target) return;

    const existing = target.nodes.filter(node => node.data.kind === 'video' && node.data.videoImport && urls.includes(node.data.videoImport.url));
    const pending = urls.filter(url => !existing.some(node => node.data.videoImport?.url === url));
    if (!pending.length) {
      setSelectedIds(existing.map(node => node.id));
      setModal(null);
      notify('这些视频已在画布中；未完成的任务可在原卡片点重试。');
      return;
    }

    const base = point ?? center();
    const now = new Date().toISOString();
    const tasks = pending.map(url => {
      const node = createNode('video', base);
      node.style = { width: 320 };
      node.data = {
        ...node.data,
        title: taskTitle(url),
        body: '',
        sourceUrl: url,
        sourceOriginalText: text,
        tags: [videoPlatform(url)],
        collectedAt: now,
        videoImport: {
          attemptId: uid(),
          url,
          originalText: text,
          status: 'queued',
          message: '正在加入下载队列…',
          mediaReady: false,
          createdAt: now,
          updatedAt: now,
        },
      };
      return node;
    });

    const raw = measurementsRef.current, bounds = captionPlacementBounds(target.nodes, raw);
    const nodes = point ? placeCards(tasks, target.nodes, { origin: base, measurements: raw, preserveFirst: true, bounds }) : placeBatchInView(tasks, target.nodes, visibleView(), raw, bounds);
    const updated = { ...target, nodes: [...target.nodes, ...nodes], updatedAt: now };
    try { validateBoard(updated); } catch (error) { fail(`视频任务未创建：${errorMessage(error)}`); return; }

    const next = { ...current, boards: current.boards.map(item => item.id === target.id ? updated : item) };
    nodes.forEach(node => pendingVideoSubmissions.current.add(node.id));
    pushHistory(target);
    setNext(next);
    setSelectedIds(nodes.map(node => node.id));
    setModal(null);
    setLinkValue('');
    setCanvasReveal({ boardId: target.id, ids: nodes.map(node => node.id), instant: false });

    try {
      await persist(next, saveVersion.current);
    } catch (error) {
      nodes.forEach(node => pendingVideoSubmissions.current.delete(node.id));
      for (const node of nodes) {
        updateImportCard(target.id, node.id, node.data.videoImport!.attemptId, {}, { status: 'failed', message: '任务尚未开始', error: `任务卡保存失败：${errorMessage(error)}`.slice(0, 4096) });
      }
      notify('任务卡没有保存成功，视频下载尚未开始。');
      return;
    }

    for (const node of nodes) {
      pendingVideoSubmissions.current.delete(node.id);
      launchVideoImport(target.id, node.id, node.data.videoImport!.attemptId);
    }
    notify(`已加入 ${nodes.length} 个视频下载任务${existing.length ? `，${existing.length} 个已在画布中` : ''}。`);
  }, [center, launchVideoImport, notify, persist, pushHistory, setNext, updateImportCard, visibleView]);

  const importFilePaths = useCallback(async (paths: { path: string; name: string }[], point?: { x: number; y: number }) => {
    if (readOnly || !window.fieldVideoImports?.importLocalPath) return;
    setBusy('正在导入视频…');
    const targetBoard = workspaceRef.current?.activeBoardId;
    try {
      const nodes: BoardNode[] = [];
      const failures: string[] = [];
      const base = point ?? center();
      let overflow = false;
      for (const item of paths) {
        try {
          const patch = await window.fieldVideoImports.importLocalPath(item.path);
          const node = createNode('video', base);
          node.data = { ...node.data, ...patch };
          nodes.push(node);
        } catch (error) {
          failures.push(`「${item.name}」：${errorMessage(error).replace(/[。.]$/, '')}`);
        }
      }
      if (workspaceRef.current?.activeBoardId !== targetBoard) throw new Error('画布已切换，请回到原画布重新导入');
      const collectedAt = new Date().toISOString();
      for (const node of nodes) node.data.collectedAt = collectedAt;
      if (nodes.length) {
        const current = boardRef.current;
        if (!current || current.id !== targetBoard) throw new Error('原画布已不存在');
        const raw = measurementsRef.current, bounds = captionPlacementBounds(current.nodes, raw);
        const placed = point ? placeBatchAtPoint(nodes, current.nodes, point, visibleView(), raw, bounds) : placeBatchInView(nodes, current.nodes, visibleView(), raw, bounds);
        if (!changeBoard(b => ({ ...b, nodes: [...b.nodes, ...placed] }))) throw new Error('视频未写入画布，请检查保存状态后重试');
        setSelectedIds(placed.map(node => node.id));
        setSelectedEdgeIds([]);
        setModal(null);
        markFresh(placed.map(node => node.id));
        overflow = !batchFits(placed);
        setCanvasReveal({ boardId: current.id, ids: placed.map(node => node.id), instant: false });
      }
      if (!nodes.length && failures.length) notify(`没有导入：${failures[0]}。`, { tone: 'error', duration: null, key: 'import-result' });
      else if (failures.length) notify(`已导入 ${nodes.length} 个视频；${failures.length} 个未导入：${failures[0]}。`, { tone: 'error', duration: null, key: 'import-result', settle: true, ...(overflow ? { action: viewAllAction } : {}) });
      else if (nodes.length) notifyImported(`已导入 ${nodes.length} 个视频`, overflow);
    } catch (error) {
      notify(`导入失败：${errorMessage(error)}`);
    } finally {
      setBusy('');
    }
  }, [batchFits, center, changeBoard, markFresh, notify, notifyImported, readOnly, viewAllAction, visibleView]);

  const importFiles = useCallback(async (files: File[], point?: { x: number; y: number }) => {
    if (readOnly) return;
    setBusy('正在导入视频…');
    const targetBoard = workspaceRef.current?.activeBoardId;
    try {
      const nodes: BoardNode[] = [];
      const failures: string[] = [];
      const base = point ?? center();
      let overflow = false;
      for (const file of files) {
        try {
          const nativePath = window.fieldLocalFiles?.getFilePath?.(file) || '';
          const canStreamNative = Boolean(nativePath && window.fieldVideoImports?.importLocalPath);
          const kind = importKind(file);
          if (kind !== 'video' && !(canStreamNative && kind === 'mkv')) {
            throw new ImportRefusal(`「${file.name}」不是视频文件，请选择 MP4、MOV、WebM 或 MKV 视频`);
          }
          if (canStreamNative) {
            const patch = await window.fieldVideoImports!.importLocalPath!(nativePath);
            const node = createNode('video', base);
            node.data = { ...node.data, ...patch };
            nodes.push(node);
          } else {
            const preview = await readVideoPreview(file);
            if (preview?.undecodable) throw new ImportRefusal(`「${file.name}」无法解码，可能已损坏。换一个视频文件再试`);
            const media = await saveMedia(file, file.name);
            const node = createNode('video', base);
            node.data.title = file.name.replace(/\.[^.]+$/, '');
            node.data.mediaId = media.id;
            if (preview) {
              if (preview.poster) node.data.poster = preview.poster;
              if (preview.duration) node.data.duration = preview.duration;
            }
            nodes.push(node);
          }
        } catch (error) {
          failures.push(error instanceof ImportRefusal ? error.message : importFailure(file, error));
        }
      }
      if (workspaceRef.current?.activeBoardId !== targetBoard) throw new Error('画布已切换，请回到原画布重新导入');
      const collectedAt = new Date().toISOString();
      for (const node of nodes) node.data.collectedAt = collectedAt;
      if (nodes.length) {
        const current = boardRef.current;
        if (!current || current.id !== targetBoard) throw new Error('原画布已不存在');
        const raw = measurementsRef.current, bounds = captionPlacementBounds(current.nodes, raw);
        const placed = point ? placeBatchAtPoint(nodes, current.nodes, point, visibleView(), raw, bounds) : placeBatchInView(nodes, current.nodes, visibleView(), raw, bounds);
        if (!changeBoard(b => ({ ...b, nodes: [...b.nodes, ...placed] }))) throw new Error('视频未写入画布，请检查保存状态后重试');
        setSelectedIds(placed.map(node => node.id));
        setSelectedEdgeIds([]);
        setModal(null);
        markFresh(placed.map(node => node.id));
        overflow = !batchFits(placed);
        setCanvasReveal({ boardId: current.id, ids: placed.map(node => node.id), instant: false });
      }
      if (!nodes.length && failures.length) notify(`没有导入：${failures[0]}。`, { tone: 'error', duration: null, key: 'import-result' });
      else if (failures.length) notify(`已导入 ${nodes.length} 个视频；${failures.length} 个未导入：${failures[0]}。`, { tone: 'error', duration: null, key: 'import-result', settle: true, ...(overflow ? { action: viewAllAction } : {}) });
      else if (nodes.length) notifyImported(`已导入 ${nodes.length} 个视频`, overflow);
    } catch (error) {
      notify(`导入失败：${errorMessage(error)}`);
    } finally {
      setBusy('');
    }
  }, [batchFits, center, changeBoard, markFresh, notify, notifyImported, readOnly, viewAllAction, visibleView]);

  const replaceMedia = useCallback((id: string) => {
    if (readOnlyRef.current) return;
    const target = boardRef.current?.nodes.find(node => node.id === id);
    const boardId = boardRef.current?.id;
    if (!boardId || target?.data.kind !== 'video') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      setBusy('正在替换视频…');
      void (async () => {
        try {
          const nativePath = window.fieldLocalFiles?.getFilePath?.(file) || '';
          const canStreamNative = Boolean(nativePath && window.fieldVideoImports?.importLocalPath);
          const kind = importKind(file);
          if (kind !== 'video' && !(canStreamNative && kind === 'mkv')) throw new ImportRefusal(`「${file.name}」不是视频文件`);
          if (canStreamNative) {
            const patch = await window.fieldVideoImports!.importLocalPath!(nativePath);
            const current = boardRef.current;
            const node = current?.id === boardId ? current.nodes.find(item => item.id === id) : undefined;
            if (!node) throw new ImportRefusal('卡片已不在当前画布');
            const { title: _keepTitle, body: _keepBody, transcript: _keepTranscript, ...mediaPatch } = patch;
            if (!changeBoard(b => ({ ...b, nodes: b.nodes.map(item => item.id === id ? { ...item, data: { ...item.data, ...mediaPatch, mediaId: undefined } } : item) }))) return;
          } else {
            const preview = await readVideoPreview(file);
            if (preview?.undecodable) throw new ImportRefusal(`「${file.name}」无法解码`);
            const media = await saveMedia(file, file.name);
            const current = boardRef.current;
            const node = current?.id === boardId ? current.nodes.find(item => item.id === id) : undefined;
            if (!node) { await removeMedia(media.id).catch(() => {}); throw new ImportRefusal('卡片已不在当前画布'); }
            const patch: Partial<CardData> = { mediaId: media.id };
            if (preview?.poster) patch.poster = preview.poster;
            if (preview?.duration) patch.duration = preview.duration;
            if (!changeBoard(b => ({ ...b, nodes: b.nodes.map(item => item.id === id ? { ...item, data: { ...item.data, ...patch } } : item) }))) {
              await removeMedia(media.id).catch(() => {});
              return;
            }
          }
          setSelectedIds([id]);
          setSelectedEdgeIds([]);
          setCanvasReveal({ boardId, ids: [id], instant: false });
          notify(`已换成「${file.name}」`, { settle: true });
        } catch (error) {
          notify(error instanceof ImportRefusal ? `没有替换：${error.message}。` : `没有替换：${importFailure(file, error)}。`, { tone: 'error' });
        } finally {
          setBusy('');
        }
      })();
    }, { once: true });
    input.click();
  }, [changeBoard, notify]);

  const pasteText = useCallback((text: string) => {
    if (!text) return;
    const urls = sharedLinks(text);
    if (!urls.length) {
      notify('未检测到视频链接，请粘贴包含 http/https 的视频分享链接。');
      return;
    }
    void queueVideoLinks(text, undefined, urls);
  }, [notify, queueVideoLinks]);

  const pasteFromMenu = useCallback(async () => {
    if (readOnlyRef.current) return;
    if (window.fieldLocalFiles) {
      const target = workspaceRef.current?.activeBoardId;
      try {
        const result = await window.fieldLocalFiles.readClipboard();
        if (workspaceRef.current?.activeBoardId !== target) { notify('画布已切换，请在目标画布重新粘贴。'); return; }
        const videoFiles = result.files.filter(f => /^video\/|\.(mp4|mov|webm|mkv|m4v)$/i.test(`${f.mime} ${f.name}`));
        if (videoFiles.length) {
          if (window.fieldVideoImports?.importLocalPath && videoFiles.every(f => f.path)) {
            await importFilePaths(videoFiles.map(f => ({ path: f.path!, name: f.name })));
          } else {
            await importFiles(videoFiles.map(file => new File([new Uint8Array(file.data)], file.name, { type: file.mime })));
          }
        }
        else if (result.text.trim()) pasteText(result.text.trim());
        else notify('剪贴板里没有视频链接或视频文件。');
      } catch (error) {
        notify(`剪贴板暂时无法读取：${errorMessage(error)}。`);
      }
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) pasteText(text.trim());
      else notify('剪贴板是空的。');
    } catch {
      notify('请在画布上按 Ctrl/⌘+V 粘贴视频链接。');
    }
  }, [importFiles, notify, pasteText]);

  const closeModal = useCallback(() => { setModal(null); }, [setModal]);

  return { linkValue, setLinkValue, importFormError, setImportFormError, closeModal, queueVideoLinks, importFiles, replaceMedia, pasteText, pasteFromMenu };
}
