import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useReactFlow } from '@xyflow/react';
import { Plus, type LucideIcon } from 'lucide-react';
import type { CardActivate } from './types';

export const MAGNET_ANCHOR_OFFSET = 13;
export const MAGNET_WAKE_OUTSET_X = 44;
export const MAGNET_WAKE_OUTSET_Y = 20;
export const MAGNET_RADIUS = 40;
export const MAGNET_ENGAGE_RADIUS = 32;
export const CONNECTOR_DRAG_THRESHOLD = 5;
const MAX_PULL_X = 6;
const MAX_PULL_Y = 12;

export interface MagneticState {
  near: boolean;
  engaged: boolean;
  x: number;
  y: number;
}

export type ConnectorDropOutcome =
  | { type: 'card'; targetId: string }
  | { type: 'self' }
  | { type: 'canvas' };

/**
 * Screen-space magnetic pull for a video card's right-center `+` connector:
 * wakes up when the pointer enters the right-edge approach zone, and smoothly
 * pulls the button toward the pointer within `MAGNET_RADIUS`.
 */
export function computeConnectorMagnet(
  pointer: { x: number; y: number } | null,
  cardRect: { left: number; top: number; right: number; bottom: number },
  anchorOffset = MAGNET_ANCHOR_OFFSET,
): MagneticState {
  if (!pointer) return { near: false, engaged: false, x: 0, y: 0 };
  const near = pointer.x >= cardRect.left
    && pointer.x <= cardRect.right + MAGNET_WAKE_OUTSET_X
    && pointer.y >= cardRect.top - MAGNET_WAKE_OUTSET_Y
    && pointer.y <= cardRect.bottom + MAGNET_WAKE_OUTSET_Y;
  if (!near) return { near: false, engaged: false, x: 0, y: 0 };

  const anchorX = cardRect.right + anchorOffset;
  const anchorY = (cardRect.top + cardRect.bottom) / 2;
  const dx = pointer.x - anchorX;
  const dy = pointer.y - anchorY;
  const dist = Math.hypot(dx, dy);
  if (dist >= MAGNET_RADIUS || dist < 0.5) {
    return { near: true, engaged: dist < MAGNET_ENGAGE_RADIUS, x: 0, y: 0 };
  }

  const falloff = 1 - (dist / MAGNET_RADIUS) ** 2;
  const pull = 0.52 * falloff + 0.18 * falloff * falloff;
  const x = Math.round(Math.max(-MAX_PULL_X, Math.min(MAX_PULL_X, dx * pull)) * 10) / 10;
  const y = Math.round(Math.max(-MAX_PULL_Y, Math.min(MAX_PULL_Y, dy * pull)) * 10) / 10;
  return {
    near: true,
    engaged: dist < MAGNET_ENGAGE_RADIUS,
    x,
    y,
  };
}

export function hasConnectorDragged(
  origin: { x: number; y: number },
  current: { x: number; y: number },
  threshold = CONNECTOR_DRAG_THRESHOLD,
): boolean {
  return Math.hypot(current.x - origin.x, current.y - origin.y) >= threshold;
}

/** Smooth horizontal-tangent cubic Bezier matching canvas node-to-node curves. */
export function buildConnectorWirePath(
  start: { x: number; y: number },
  end: { x: number; y: number },
): string {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const offset = dx >= 0
    ? Math.max(40, Math.min(220, dx * 0.48))
    : Math.max(64, Math.min(240, Math.hypot(dx, dy) * 0.46));
  const r = (v: number) => Math.round(v * 10) / 10;
  return `M ${r(start.x)} ${r(start.y)} C ${r(start.x + offset)} ${r(start.y)}, ${r(end.x - offset)} ${r(end.y)}, ${r(end.x)} ${r(end.y)}`;
}

/** Resolves whether a dragged connector wire is over another card, back on its own card, or on empty canvas. */
export function resolveConnectorDropOutcome(
  candidates: ReadonlyArray<{ id: string; kind?: string }>,
  sourceId: string,
): ConnectorDropOutcome {
  for (const item of candidates) {
    if (!item.id || item.kind === 'frame') continue;
    if (item.id === sourceId) return { type: 'self' };
    return { type: 'card', targetId: item.id };
  }
  return { type: 'canvas' };
}

function hitTestCardsAtScreenPoint(x: number, y: number): Array<{ id: string; kind?: string; rect: DOMRect }> {
  if (typeof document === 'undefined') return [];
  const seen = new Set<string>();
  const hits: Array<{ id: string; kind?: string; rect: DOMRect }> = [];
  for (const element of document.elementsFromPoint(x, y)) {
    const nodeEl = element.closest<HTMLElement>('.react-flow__node[data-id]');
    const id = nodeEl?.dataset.id;
    if (!nodeEl || !id || seen.has(id)) continue;
    seen.add(id);
    const cardEl = nodeEl.querySelector<HTMLElement>('.field-card') ?? nodeEl;
    hits.push({
      id,
      kind: cardEl.dataset.kind,
      rect: cardEl.getBoundingClientRect(),
    });
  }
  return hits;
}

function swallowNextClick() {
  if (typeof window === 'undefined') return;
  const blocker = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', blocker, true);
  window.setTimeout(() => window.removeEventListener('click', blocker, true), 0);
}

type PointerSubscriber = (pointer: { x: number; y: number } | null) => void;
const subscribers = new Set<PointerSubscriber>();
let sharedPointer: { x: number; y: number } | null = null;
let rafId = 0;
let listenersAttached = false;

function scheduleBroadcast() {
  if (rafId || typeof window === 'undefined') return;
  rafId = window.requestAnimationFrame(() => {
    rafId = 0;
    for (const sub of subscribers) sub(sharedPointer);
  });
}

function onGlobalPointerMove(event: PointerEvent) {
  if (event.pointerType === 'touch') return;
  sharedPointer = { x: event.clientX, y: event.clientY };
  scheduleBroadcast();
}

function onGlobalMouseOut(event: MouseEvent) {
  if (!event.relatedTarget) {
    sharedPointer = null;
    scheduleBroadcast();
  }
}

function onGlobalBlur() {
  sharedPointer = null;
  scheduleBroadcast();
}

function onGlobalViewportShift() {
  if (sharedPointer) scheduleBroadcast();
}

function subscribePointer(fn: PointerSubscriber): () => void {
  subscribers.add(fn);
  if (!listenersAttached && typeof window !== 'undefined') {
    listenersAttached = true;
    window.addEventListener('pointermove', onGlobalPointerMove, { capture: true, passive: true });
    window.addEventListener('mouseout', onGlobalMouseOut, true);
    window.addEventListener('blur', onGlobalBlur);
    window.addEventListener('wheel', onGlobalViewportShift, { capture: true, passive: true });
  }
  return () => {
    subscribers.delete(fn);
    if (!subscribers.size && listenersAttached && typeof window !== 'undefined') {
      listenersAttached = false;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener('pointermove', onGlobalPointerMove, true);
      window.removeEventListener('mouseout', onGlobalMouseOut, true);
      window.removeEventListener('blur', onGlobalBlur);
      window.removeEventListener('wheel', onGlobalViewportShift, true);
    }
  };
}

interface WirePreview {
  start: { x: number; y: number };
  end: { x: number; y: number };
  outcomeType: ConnectorDropOutcome['type'];
  targetRect: { left: number; top: number; width: number; height: number } | null;
}

interface ConnectorPlusProps {
  cardId: string;
  cardTitle: string;
  activate: CardActivate;
  onConnectCard?: (targetId: string) => boolean;
  action: {
    title: string;
    description: string;
    icon: LucideIcon;
    run: (canvasPosition?: { x: number; y: number }) => void;
  };
}

export function ConnectorPlus({
  cardId,
  cardTitle,
  activate,
  onConnectCard,
  action,
}: ConnectorPlusProps) {
  const ActionIcon = action.icon;
  const flow = useReactFlow();
  const [open, setOpen] = useState(false);
  const [pendingDrop, setPendingDrop] = useState<{ x: number; y: number } | null>(null);
  const [wireDrag, setWireDrag] = useState<WirePreview | null>(null);
  const [tetherWire, setTetherWire] = useState<{ start: { x: number; y: number }; end: { x: number; y: number } } | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  const openRef = useRef(open);
  openRef.current = open;
  const draggingRef = useRef(false);
  const handledByPointerRef = useRef(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const getVideoRightMidpoint = useCallback((): { x: number; y: number } | null => {
    const card = buttonRef.current?.closest<HTMLElement>('.field-card');
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    return { x: rect.right, y: (rect.top + rect.bottom) / 2 };
  }, []);

  const applyMagnet = useCallback((state: MagneticState) => {
    const btn = buttonRef.current;
    if (!btn) return;
    btn.classList.toggle('is-near', state.near);
    btn.classList.toggle('is-magnetic', state.engaged);
    btn.style.setProperty('--mag-x', `${state.x}px`);
    btn.style.setProperty('--mag-y', `${state.y}px`);
  }, []);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  useEffect(() => {
    return subscribePointer(pointer => {
      const btn = buttonRef.current;
      if (!btn) return;
      if (openRef.current || draggingRef.current) {
        applyMagnet({ near: true, engaged: false, x: 0, y: 0 });
        return;
      }
      const card = btn.closest<HTMLElement>('.field-card');
      if (!card || card.classList.contains('is-hand')) {
        applyMagnet({ near: false, engaged: false, x: 0, y: 0 });
        return;
      }
      const rect = card.getBoundingClientRect();
      if (
        !pointer
        || pointer.x < rect.left - 16
        || pointer.x > rect.right + MAGNET_WAKE_OUTSET_X + 16
        || pointer.y < rect.top - MAGNET_WAKE_OUTSET_Y - 16
        || pointer.y > rect.bottom + MAGNET_WAKE_OUTSET_Y + 16
      ) {
        if (btn.classList.contains('is-near') || btn.classList.contains('is-magnetic')) {
          applyMagnet({ near: false, engaged: false, x: 0, y: 0 });
        }
        return;
      }
      applyMagnet(computeConnectorMagnet(pointer, rect));
    });
  }, [applyMagnet]);

  useEffect(() => {
    if (open || wireDrag) applyMagnet({ near: true, engaged: false, x: 0, y: 0 });
  }, [applyMagnet, open, wireDrag]);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    if (pendingDrop) {
      const dropScreen = flow.flowToScreenPosition(pendingDrop);
      const left = Math.max(12, Math.min(window.innerWidth - 204, dropScreen.x));
      const top = Math.max(12, Math.min(window.innerHeight - 104, dropScreen.y - 34));
      setCoords({ left, top });
      const start = getVideoRightMidpoint();
      setTetherWire(start ? { start, end: { x: left, y: top + 34 } } : null);
      return;
    }
    setTetherWire(null);
    const rect = btn.getBoundingClientRect();
    const left = Math.min(window.innerWidth - 188, rect.right + 10);
    const top = Math.max(12, Math.min(window.innerHeight - 96, rect.top + rect.height / 2 - 34));
    setCoords({ left, top });
  }, [flow, getVideoRightMidpoint, pendingDrop]);

  useLayoutEffect(() => {
    if (open) updatePosition();
    else setTetherWire(null);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setPendingDrop(null);
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPendingDrop(null);
        setOpen(false);
      }
    };
    const onViewport = () => updatePosition();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onViewport);
    window.addEventListener('wheel', onViewport, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onViewport);
      window.removeEventListener('wheel', onViewport);
    };
  }, [open, updatePosition]);

  const startPointerGesture = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    if (typeof document !== 'undefined' && document.documentElement.dataset.spacePan) return;
    const card = buttonRef.current?.closest<HTMLElement>('.field-card');
    if (!card || card.classList.contains('is-hand') || card.classList.contains('is-readonly')) return;

    event.stopPropagation();
    event.preventDefault();
    handledByPointerRef.current = true;
    cleanupDragRef.current?.();

    const origin = { x: event.clientX, y: event.clientY };
    const pointerId = event.pointerId;
    let dragged = false;

    const cleanup = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('keydown', onEsc, true);
      cleanupDragRef.current = null;
    };

    const computePreview = (clientX: number, clientY: number): WirePreview | null => {
      const start = getVideoRightMidpoint();
      if (!start) return null;
      const hits = hitTestCardsAtScreenPoint(clientX, clientY);
      const outcome = resolveConnectorDropOutcome(hits, cardId);
      if (outcome.type === 'card') {
        const hit = hits.find(item => item.id === outcome.targetId);
        if (hit) {
          return {
            start,
            end: { x: hit.rect.left, y: (hit.rect.top + hit.rect.bottom) / 2 },
            outcomeType: 'card',
            targetRect: {
              left: hit.rect.left,
              top: hit.rect.top,
              width: hit.rect.width,
              height: hit.rect.height,
            },
          };
        }
      }
      return {
        start,
        end: { x: clientX, y: clientY },
        outcomeType: outcome.type,
        targetRect: null,
      };
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const current = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!dragged) {
        if (!hasConnectorDragged(origin, current)) return;
        dragged = true;
        draggingRef.current = true;
        setPendingDrop(null);
        setOpen(false);
        applyMagnet({ near: true, engaged: false, x: 0, y: 0 });
      }
      setWireDrag(computePreview(moveEvent.clientX, moveEvent.clientY));
    };

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      cleanup();
      if (!dragged) {
        setPendingDrop(null);
        setOpen(v => !v);
        return;
      }
      swallowNextClick();
      setWireDrag(null);
      const hits = hitTestCardsAtScreenPoint(upEvent.clientX, upEvent.clientY);
      const outcome = resolveConnectorDropOutcome(hits, cardId);
      if (outcome.type === 'self') return;
      if (outcome.type === 'card') {
        onConnectCard?.(outcome.targetId);
        return;
      }
      const dropFlowPos = flow.screenToFlowPosition({ x: upEvent.clientX, y: upEvent.clientY });
      setPendingDrop(dropFlowPos);
      setOpen(true);
    };

    const onCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      cleanup();
      setWireDrag(null);
    };

    const onEsc = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cleanup();
      setWireDrag(null);
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('keydown', onEsc, true);
  };

  const activeWire = wireDrag ?? (open && tetherWire
    ? { start: tetherWire.start, end: tetherWire.end, outcomeType: 'canvas' as const, targetRect: null }
    : null);

  const isHighlighted = open || !!wireDrag;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`field-card__plus-connector nodrag${isHighlighted ? ' is-open' : ''}${wireDrag ? ' is-dragging' : ''}`}
        style={{ '--plus-anchor-offset': `${MAGNET_ANCHOR_OFFSET}px` } as CSSProperties}
        aria-label={`从「${cardTitle}」连线或生成`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="点击或拖拽连线"
        onPointerDown={startPointerGesture}
        onClick={event => {
          event.stopPropagation();
          if (handledByPointerRef.current) {
            handledByPointerRef.current = false;
            return;
          }
          activate(event, () => {
            setPendingDrop(null);
            setOpen(v => !v);
          });
        }}
        onDoubleClick={event => event.stopPropagation()}
      >
        <span className="field-card__plus-disc" aria-hidden="true">
          <Plus size={9} strokeWidth={2.2} />
        </span>
      </button>

      {activeWire && typeof document !== 'undefined' && createPortal(
        <svg className="field-plus-wire" aria-hidden="true">
          {activeWire.targetRect && (
            <rect
              className="field-plus-wire__target"
              x={activeWire.targetRect.left - 4}
              y={activeWire.targetRect.top - 4}
              width={activeWire.targetRect.width + 8}
              height={activeWire.targetRect.height + 8}
              rx={8}
            />
          )}
          <path
            className={`field-plus-wire__path${activeWire.outcomeType === 'card' ? ' is-snapped' : ''}${activeWire.outcomeType === 'self' ? ' is-muted' : ''}`}
            d={buildConnectorWirePath(activeWire.start, activeWire.end)}
          />
          <circle className="field-plus-wire__origin" cx={activeWire.start.x} cy={activeWire.start.y} r={3.5} />
          {activeWire.outcomeType !== 'self' && (
            <circle
              className={`field-plus-wire__tip${activeWire.outcomeType === 'card' ? ' is-snapped' : ''}`}
              cx={activeWire.end.x}
              cy={activeWire.end.y}
              r={activeWire.outcomeType === 'card' ? 5 : 4}
            />
          )}
        </svg>,
        document.body,
      )}

      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="field-plus-menu"
          role="menu"
          aria-label="连线动作选项"
          style={{ left: `${Math.round(coords.left)}px`, top: `${Math.round(coords.top)}px` }}
          onPointerDown={e => e.stopPropagation()}
        >
          <div className="field-plus-menu__header">连线生成</div>
          <button
            type="button"
            role="menuitem"
            className="field-plus-menu__item"
            onClick={() => {
              const drop = pendingDrop ?? undefined;
              setPendingDrop(null);
              setOpen(false);
              action.run(drop);
            }}
          >
            <span className="field-plus-menu__icon" aria-hidden="true">
              <ActionIcon size={15} strokeWidth={1.85} />
            </span>
            <span className="field-plus-menu__body">
              <span className="field-plus-menu__title">{action.title}</span>
              <span className="field-plus-menu__desc">{action.description}</span>
            </span>
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
