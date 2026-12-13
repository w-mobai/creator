import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import type { Board, Workspace } from '../model';
import { safeUrl } from '../board-utils';
import { isNative } from '../native';
import { resolveVideoSeekAction } from '../video-playback';
import type { ToastOptions } from '../shell/Toasts';
import type { CanvasTool, Modal, ProjectSection } from './types';
import { editableTarget, errorMessage } from './utils';

export const SPACE_TAP_MAX_MS = 180;

const NON_TEXT_INPUT_TYPES = new Set([
  'range',
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'color',
  'file',
  'image',
]);

/**
 * In a canvas + video workspace, Space always belongs to Canvas Pan / Video Play-Pause
 * unless the user is actively typing in a text field or interacting inside an open menu/dialog.
 * Never let a focused workspace <button> or video <input type="range"> swallow Space.
 */
export function canInterceptSpaceTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return true;
  const candidate = target as {
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  };
  if (candidate.isContentEditable) return false;
  if (typeof candidate.closest === 'function') {
    if (candidate.closest('textarea, select, [contenteditable="true"], [role="textbox"], [role="menu"], [role="menuitem"], [role="listbox"], [role="dialog"], dialog[open], [data-shot-window-controls], .script-analysis-card__body, .tiptap, .cm-editor')) {
      return false;
    }
    const input = candidate.closest('input') as { type?: string } | null;
    if (input) {
      const inputType = (input.type || 'text').toLowerCase();
      if (!NON_TEXT_INPUT_TYPES.has(inputType)) return false;
    }
  }
  return true;
}

export interface SpaceGestureCallbacks {
  onSpaceCaptureChange: (captured: boolean) => void;
  onPanCommit: (immediate: boolean) => void;
  onPanRelease: () => void;
  onTap: () => void;
  scheduleHold: (fn: () => void, ms: number) => () => void;
}

export function createSpaceGestureController(callbacks: SpaceGestureCallbacks) {
  let captured = false;
  let panShown = false;
  let tapCancelled = false;
  let cancelHold: (() => void) | null = null;
  const activePointers = new Set<number>();

  const clearHold = () => {
    if (cancelHold) {
      cancelHold();
      cancelHold = null;
    }
  };

  const showPan = (immediate: boolean) => {
    if (!captured || panShown) return;
    panShown = true;
    callbacks.onPanCommit(immediate);
  };

  const cancelTapAndShowPan = (immediate: boolean) => {
    if (!captured) return;
    clearHold();
    tapCancelled = true;
    showPan(immediate);
  };

  return {
    onKeyDown(repeat: boolean, deferHandVisual = false): boolean {
      if (repeat) {
        if (captured) cancelTapAndShowPan(false);
        return captured;
      }
      if (captured) return true;
      captured = true;
      panShown = false;
      tapCancelled = false;
      callbacks.onSpaceCaptureChange(true);
      if (activePointers.size > 0) {
        cancelTapAndShowPan(true);
      } else {
        if (!deferHandVisual) showPan(false);
        clearHold();
        cancelHold = callbacks.scheduleHold(() => cancelTapAndShowPan(false), SPACE_TAP_MAX_MS);
      }
      return true;
    },
    onPointerDown(pointerId: number): void {
      activePointers.add(pointerId);
      if (captured) cancelTapAndShowPan(true);
    },
    onPointerUp(pointerId: number): void {
      activePointers.delete(pointerId);
    },
    onWheel(): void {
      if (captured) cancelTapAndShowPan(false);
    },
    onKeyUp(): boolean {
      if (!captured) return false;
      clearHold();
      const shouldTap = !tapCancelled;
      const wasPanShown = panShown;
      captured = false;
      panShown = false;
      tapCancelled = false;
      callbacks.onSpaceCaptureChange(false);
      if (wasPanShown) callbacks.onPanRelease();
      if (shouldTap) callbacks.onTap();
      return true;
    },
    reset(): void {
      clearHold();
      const wasCaptured = captured;
      const wasPanShown = panShown;
      captured = false;
      panShown = false;
      tapCancelled = false;
      activePointers.clear();
      if (wasCaptured) callbacks.onSpaceCaptureChange(false);
      if (wasPanShown) callbacks.onPanRelease();
    },
  };
}

export function useKeyboardModality() {
  const keyboardInput = useRef(false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (!event.ctrlKey && !event.metaKey) keyboardInput.current = true; };
    const pointer = () => { keyboardInput.current = false; };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', pointer, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', pointer, true); };
  }, []);
  return keyboardInput;
}

export function hoveredCanvasNodeId(point: { x: number; y: number } | null): string | null {
  if (!point || typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return null;
  const hit = document.elementFromPoint(point.x, point.y);
  return hit instanceof Element ? hit.closest<HTMLElement>('.react-flow__node')?.dataset.id ?? null : null;
}

export function useSpacePan({
  modal,
  contextMenuOpen = false,
  setPanPressed,
  onTapSpace,
  shouldDeferPanVisual,
}: {
  modal: Modal;
  contextMenuOpen?: boolean;
  setPanPressed: Dispatch<SetStateAction<boolean>>;
  onTapSpace?: (hoveredNodeId: string | null) => void;
  shouldDeferPanVisual?: (hoveredNodeId: string | null) => boolean;
}) {
  const modalRef = useRef(modal); modalRef.current = modal;
  const contextMenuRef = useRef(contextMenuOpen); contextMenuRef.current = contextMenuOpen;
  const onTapRef = useRef(onTapSpace); onTapRef.current = onTapSpace;
  const shouldDeferRef = useRef(shouldDeferPanVisual); shouldDeferRef.current = shouldDeferPanVisual;
  const resetRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setPanPressed(false);
    delete document.documentElement.dataset.spacePan;
    let lastPointer: { x: number; y: number } | null = null;

    const controller = createSpaceGestureController({
      onSpaceCaptureChange: captured => {
        if (captured) document.documentElement.dataset.spacePan = '1';
        else delete document.documentElement.dataset.spacePan;
      },
      onPanCommit: immediate => {
        if (immediate) flushSync(() => setPanPressed(true));
        else setPanPressed(true);
      },
      onPanRelease: () => setPanPressed(false),
      onTap: () => onTapRef.current?.(hoveredCanvasNodeId(lastPointer)),
      scheduleHold: (fn, ms) => {
        const timer = window.setTimeout(fn, ms);
        return () => window.clearTimeout(timer);
      },
    });
    resetRef.current = controller.reset;

    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229) return;
      if (modalRef.current || contextMenuRef.current || document.querySelector('dialog[open], [role="menu"], [data-shot-overlay]')) return;
      if (!canInterceptSpaceTarget(event.target)) return;
      const deferVisual = !event.repeat && Boolean(shouldDeferRef.current?.(hoveredCanvasNodeId(lastPointer)));
      if (controller.onKeyDown(event.repeat, deferVisual)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      if (controller.onKeyUp()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    // Release sticky focus after mouse-clicking workspace buttons so subsequent Space / Delete / Arrow shortcuts
    // act on the canvas rather than re-triggering or getting blocked by the last-clicked button.
    const releasePointerButtonFocus = (event: MouseEvent) => {
      if (event.detail === 0) return; // Keyboard Enter activation preserves focus
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return;
      const button = active.closest('button');
      if (!(button instanceof HTMLElement)) return;
      if (button.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (button.getAttribute('aria-expanded') === 'true') return;
      button.blur();
    };
    const pointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') lastPointer = { x: event.clientX, y: event.clientY };
    };
    const pointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') lastPointer = { x: event.clientX, y: event.clientY };
      controller.onPointerDown(event.pointerId);
    };
    const pointerUp = (event: PointerEvent) => controller.onPointerUp(event.pointerId);
    const mouseOut = (event: MouseEvent) => {
      if (!event.relatedTarget) lastPointer = null;
    };
    const wheel = () => controller.onWheel();
    const reset = () => {
      lastPointer = null;
      controller.reset();
    };

    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('click', releasePointerButtonFocus);
    window.addEventListener('pointermove', pointerMove, { capture: true, passive: true });
    window.addEventListener('pointerdown', pointerDown, true);
    window.addEventListener('pointerup', pointerUp, true);
    window.addEventListener('pointercancel', pointerUp, true);
    window.addEventListener('mouseout', mouseOut, true);
    window.addEventListener('wheel', wheel, { capture: true, passive: true });
    window.addEventListener('blur', reset);
    return () => {
      resetRef.current = null;
      controller.reset();
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('click', releasePointerButtonFocus);
      window.removeEventListener('pointermove', pointerMove, true);
      window.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('pointerup', pointerUp, true);
      window.removeEventListener('pointercancel', pointerUp, true);
      window.removeEventListener('mouseout', mouseOut, true);
      window.removeEventListener('wheel', wheel, true);
      window.removeEventListener('blur', reset);
    };
  }, [setPanPressed]);

  useEffect(() => {
    if (modal || contextMenuOpen) resetRef.current?.();
  }, [modal, contextMenuOpen]);
}

export function useVideoSeekKeys({
  enabled = true,
  modal,
  contextMenuOpen = false,
  selectedIdsRef,
  boardRef,
  isPlayableVideo,
  onSeekVideo,
}: {
  enabled?: boolean;
  modal: Modal;
  contextMenuOpen?: boolean;
  selectedIdsRef: RefObject<string[]>;
  boardRef: RefObject<Board | null>;
  isPlayableVideo: (id: string) => boolean;
  onSeekVideo: (id: string, deltaSeconds: number) => void;
}) {
  const enabledRef = useRef(enabled); enabledRef.current = enabled;
  const modalRef = useRef(modal); modalRef.current = modal;
  const contextMenuRef = useRef(contextMenuOpen); contextMenuRef.current = contextMenuOpen;
  const playableRef = useRef(isPlayableVideo); playableRef.current = isPlayableVideo;
  const seekRef = useRef(onSeekVideo); seekRef.current = onSeekVideo;

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (!enabledRef.current) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229) return;
      if ((event.target as Element | null)?.closest?.('.radar-button')) return;
      if (modalRef.current || contextMenuRef.current || document.querySelector('dialog[open], [role="menu"], [data-shot-overlay]')) return;
      if (!canInterceptSpaceTarget(event.target)) return;

      const action = resolveVideoSeekAction({
        key: event.key,
        shiftKey: event.shiftKey,
        selectedIds: selectedIdsRef.current,
        isVideoCard: id => boardRef.current?.nodes.find(node => node.id === id)?.data.kind === 'video',
        isPlayableVideo: playableRef.current,
      });
      if (action.type === 'none') return;
      event.preventDefault();
      event.stopPropagation();
      if (action.type === 'seek') {
        seekRef.current(action.id, action.deltaSeconds);
      }
    };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, [boardRef, selectedIdsRef]);
}

export function useGlobalShortcuts({
  effectiveTool, notify, readOnlyRef, readOnly, workspaceRef, persist, saveVersion,
  modal, setModal, contextMenu, setContextMenu, creatingBoard, closeModal,
  canvasShortcuts, onSelectSection,
  selectedIds, setSelectedIds, importFiles, pasteText, pasteFromMenu,
  undo, duplicateCardAction, groupCardsAction, ungroupCardsAction, deleteCards, setTool, fitCanvas, boardRef,
}: {
  effectiveTool: CanvasTool;
  notify: (message: string, options?: ToastOptions) => void;
  readOnlyRef: RefObject<boolean>;
  readOnly: boolean;
  workspaceRef: RefObject<Workspace | null>;
  persist: (value: Workspace, version: number, silent?: boolean) => Promise<void>;
  saveVersion: RefObject<number>;
  modal: Modal;
  setModal: Dispatch<SetStateAction<Modal>>;
  contextMenu: { x: number; y: number } | null;
  setContextMenu: Dispatch<SetStateAction<{ x: number; y: number } | null>>;
  creatingBoard: boolean;
  closeModal: () => void;
  canvasShortcuts: boolean;
  onSelectSection?: (section: ProjectSection) => void;
  selectedIds: string[];
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  importFiles: (files: File[], point?: { x: number; y: number }) => Promise<void>;
  pasteText: (text: string) => void;
  pasteFromMenu: () => Promise<void>;
  undo: (redo?: boolean) => void;
  duplicateCardAction: (id: string) => void;
  groupCardsAction: (ids: string[]) => void;
  ungroupCardsAction: (ids: string[]) => void;
  deleteCards: (ids: string[]) => void;
  setTool: Dispatch<SetStateAction<CanvasTool>>;
  fitCanvas: (duration?: number, ids?: string[]) => void;
  boardRef: RefObject<Board | null>;
}) {
  useEffect(() => {
    if (!isNative()) return;
    const open = (event: MouseEvent) => {
      const anchor = (event.target as Element)?.closest?.('a[href]');
      if (!(anchor instanceof HTMLAnchorElement) || event.defaultPrevented) return;
      if (anchor.closest('.react-flow__node') && (event.shiftKey || effectiveTool === 'hand')) { event.preventDefault(); return; }
      const url = safeUrl(anchor.href);
      if (!url) return;
      event.preventDefault();
      void window.studio.openExternal(url).catch(error => notify(`打开来源失败：${errorMessage(error)}`));
    };
    document.addEventListener('click', open, true);
    return () => document.removeEventListener('click', open, true);
  }, [notify, effectiveTool]);

  useEffect(() => {
    const guard = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files') || event.defaultPrevented) return;
      event.preventDefault();
      if (event.type === 'dragover') event.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', guard);
    window.addEventListener('drop', guard);
    return () => { window.removeEventListener('dragover', guard); window.removeEventListener('drop', guard); };
  }, []);

  useEffect(() => {
    const save = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      if (readOnlyRef.current) { notify('这是只读窗口，修改请在正在编辑的窗口完成。', { tone: 'info', key: 'save-shortcut' }); return; }
      const current = workspaceRef.current;
      if (!current) return;
      void persist(current, saveVersion.current).then(() => { notify('已保存到本机', { tone: 'success', duration: 1600, key: 'save-shortcut' }); }).catch(() => {});
    };
    window.addEventListener('keydown', save, true);
    return () => window.removeEventListener('keydown', save, true);
  }, [notify, persist]);

  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (!canvasShortcuts || editableTarget(e.target) || modal || readOnly || document.querySelector('[data-shot-overlay]')) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) { e.preventDefault(); void importFiles(files); return; }
      const text = e.clipboardData?.getData('text/plain').trim();
      if (text) { e.preventDefault(); pasteText(text); }
    };
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('[data-shot-overlay]')) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && document.fullscreenElement) return;
      if (e.key === 'Escape') {
        if (creatingBoard) return;
        if (modal) { closeModal(); return; }
        if (contextMenu) { setContextMenu(null); return; }
        if (e.target instanceof HTMLElement && editableTarget(e.target)) { e.target.blur(); return; }
        if (selectedIds.length) setSelectedIds([]);
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        if (!creatingBoard) {
          e.preventDefault();
          setContextMenu(null);
          setModal(current => current === 'search' ? null : 'search');
        }
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && !modal && onSelectSection && (e.key === '1' || e.key === '2' || e.key === '3')) {
        e.preventDefault();
        setContextMenu(null);
        onSelectSection(e.key === '1' ? 'canvas' : e.key === '2' ? 'video-breakdown' : 'storyboard');
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        if (!modal && !readOnlyRef.current) { e.preventDefault(); setModal('new'); }
        return;
      }
      if (canvasShortcuts && mod && !e.altKey && e.key.toLowerCase() === 'g') {
        if (!modal && !editableTarget(e.target) && !readOnlyRef.current) {
          e.preventDefault();
          if (e.shiftKey) ungroupCardsAction(selectedIds);
          else groupCardsAction(selectedIds);
        }
        return;
      }
      if (editableTarget(e.target) || (e.target as Element)?.closest?.('video,audio') || modal) return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(e.shiftKey); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); undo(true); return; }
      if (!canvasShortcuts) return;
      if (mod && e.key.toLowerCase() === 'v' && window.fieldLocalFiles && !readOnly) { e.preventDefault(); void pasteFromMenu(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); selectedIds.forEach(duplicateCardAction); return; }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        if (!boardRef.current) return;
        e.preventDefault();
        setSelectedIds(boardRef.current.nodes.map(node => node.id));
        setContextMenu(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if ((e.target as HTMLElement)?.closest?.('button,a')) return;
        e.preventDefault();
        if (selectedIds.length) deleteCards(selectedIds);
        return;
      }
      if (!mod && !e.altKey) {
        switch (e.key.toLowerCase()) {
          case 'v': setTool('select'); break;
          case 'h': setTool('hand'); break;
          case 'f': requestAnimationFrame(() => void fitCanvas()); break;
        }
      }
    };
    window.addEventListener('keydown', key);
    window.addEventListener('paste', paste);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('paste', paste); };
  }, [modal, contextMenu, creatingBoard, canvasShortcuts, onSelectSection, readOnly, importFiles, closeModal, notify, undo, selectedIds, duplicateCardAction, groupCardsAction, ungroupCardsAction, deleteCards, fitCanvas, persist, pasteText, pasteFromMenu]);
}
