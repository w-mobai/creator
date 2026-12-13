import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import RadarPanel from './RadarPanel';

const directions: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export default function RadarButton() {
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const [open, setOpen] = useState(false);
  const moved = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  function move(button: HTMLButtonElement, x: number, y: number) {
    const workspace = button.parentElement;
    if (!workspace) return;
    setPosition({
      x: Math.max(0, Math.min(x, workspace.clientWidth - button.offsetWidth)),
      y: Math.max(0, Math.min(y, workspace.clientHeight - button.offsetHeight)),
    });
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const button = event.currentTarget;
    moved.current = false;
    button.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX - button.offsetLeft, y: event.clientY - button.offsetTop };
  }

  function dragTo(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    const dx = event.clientX - start.x - event.currentTarget.offsetLeft;
    const dy = event.clientY - start.y - event.currentTarget.offsetTop;
    if (!moved.current && Math.hypot(dx, dy) < 5) return;
    moved.current = true;
    move(event.currentTarget, event.clientX - start.x, event.clientY - start.y);
  }

  function moveByKey(event: KeyboardEvent<HTMLButtonElement>) {
    const direction = directions[event.key];
    if (!direction || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget;
    const step = event.shiftKey ? 48 : 12;
    move(button, button.offsetLeft + direction[0] * step, button.offsetTop + direction[1] * step);
  }

  return (
    <div className="radar-host">
      <button
        ref={trigger}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? 'douyin-radar-panel' : undefined}
        onClick={event => { if (!moved.current || event.detail === 0) setOpen(true); }}
        type="button"
        className="radar-button"
        aria-label="雷达"
        aria-description="可拖动，也可用方向键移动"
        title="打开选题雷达，可拖动"
        style={position && {
          insetInlineStart: `clamp(0px, ${position.x}px, calc(100% - var(--radar-size)))`,
          insetBlockStart: `clamp(0px, ${position.y}px, calc(100% - var(--radar-size)))`,
          insetInlineEnd: 'auto',
          insetBlockEnd: 'auto',
        }}
        onPointerDown={startDrag}
        onPointerMove={dragTo}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={moveByKey}
      >
        <span className="radar-button__dial" aria-hidden="true">
          <span className="radar-button__sweep" />
        </span>
      </button>
      {open && <RadarPanel close={() => { setOpen(false); trigger.current?.focus(); }} />}
    </div>
  );
}
