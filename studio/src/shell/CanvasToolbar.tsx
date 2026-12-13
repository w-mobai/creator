import { useCallback, useEffect, useRef } from 'react';
import { ArrowDownToLine, Hand, MousePointer2 } from 'lucide-react';
import type { CanvasTool } from '../app/types';
import { TipHit, useHudTooltip, useRovingFocus } from '../components/Menu';
import { keyOf } from '../components/shortcut-keys';

export interface CanvasToolbarProps {
  tool: CanvasTool;
  readOnly: boolean;
  onTool: (tool: CanvasTool) => void;
  onPickFiles: () => void;
  onOpenDownload: () => void;
}

const typingTarget = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="menu"], [role="dialog"], video, audio');
const modalOpen = () => !!document.querySelector('.modal-backdrop, dialog[open], [aria-modal="true"]');

export default function CanvasToolbar({ tool, readOnly, onTool, onPickFiles, onOpenDownload }: CanvasToolbarProps) {
  const rovingRef = useRovingFocus<HTMLDivElement>();
  const { ref: tipRootRef, tooltip } = useHudTooltip<HTMLDivElement>();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const setRoot = useCallback((element: HTMLDivElement | null) => { rootRef.current = element; rovingRef(element); tipRootRef(element); }, [rovingRef, tipRootRef]);

  const handlers = useRef({ readOnly, onPickFiles, onOpenDownload });
  handlers.current = { readOnly, onPickFiles, onOpenDownload };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;
      if (typingTarget(event.target) || modalOpen()) return;
      const root = rootRef.current;
      if (!root || !root.getClientRects().length) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const { readOnly: locked, onPickFiles: pickFiles, onOpenDownload: openDownload } = handlers.current;
      if (mod && key === 'o') { event.preventDefault(); if (!locked) pickFiles(); return; }
      if (mod) return;
      if (key === 'a') { event.preventDefault(); if (!locked) openDownload(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const readOnlyNote = readOnly ? '当前窗口只读' : undefined;

  return (
    <div ref={setRoot} className="canvas-toolbar" role="toolbar" aria-label="画布工具">
      <div className="canvas-toolbar__group" role="group" aria-label="移动与选择">
        <button type="button" className={`canvas-toolbar__tool${tool === 'select' ? ' active' : ''}`} aria-label="选择" aria-pressed={tool === 'select'} data-tip="选择" data-tip-kbd={keyOf('tool-select', 'V')} onClick={() => onTool('select')}>
          <TipHit /><MousePointer2 size={17} strokeWidth={1.75} aria-hidden="true" /><span className="canvas-toolbar__label">选择</span>
        </button>
        <button type="button" className={`canvas-toolbar__tool${tool === 'hand' ? ' active' : ''}`} aria-label="平移" aria-pressed={tool === 'hand'} data-tip="平移" data-tip-note="右键拖动，或按住空格" data-tip-kbd={keyOf('tool-hand', 'H')} onClick={() => onTool('hand')}>
          <TipHit /><Hand size={17} strokeWidth={1.75} aria-hidden="true" /><span className="canvas-toolbar__label">平移</span>
        </button>
      </div>
      <span className="canvas-toolbar__rule" aria-hidden="true" />
      <div className="canvas-toolbar__group" role="group" aria-label="视频导入">
        <button
          type="button"
          className="canvas-toolbar__add"
          title={readOnlyNote}
          aria-label="导入视频"
          aria-disabled={readOnly || undefined}
          data-tip="导入视频"
          data-tip-kbd={keyOf('add-menu', 'A')}
          data-tip-note={readOnlyNote ?? '粘贴链接下载或选择本机视频'}
          onClick={() => { if (!readOnly) onOpenDownload(); }}
        >
          <TipHit /><ArrowDownToLine size={16} strokeWidth={2} aria-hidden="true" /><span>导入视频</span>
        </button>
      </div>
      {tooltip}
    </div>
  );
}
