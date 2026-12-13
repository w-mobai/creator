import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { ViewportPortal, useStore, useStoreApi, type ReactFlowState } from '@xyflow/react';
import { pointerDragged } from '../app/canvas-pointer';
import type { StartGroupDrag } from '../app/types';
import { DEFAULT_GROUP_TITLE } from '../card-groups';
import type { CardData } from '../model';

interface GroupRect {
  groupId: string;
  title: string;
  memberIds: string[];
  selected: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

const PAD_SIDE = 24;
const PAD_BOTTOM = 24;
const selectElementsSelectable = (state: ReactFlowState) => state.elementsSelectable;

const selectGroupBounds = (state: ReactFlowState): string => {
  const zoom = Math.max(0.2, state.transform[2] || 1);
  // Card floating title occupies ~24/zoom px above card top; add 20 canvas px breathing room above it.
  const padTop = Math.round(20 + 28 / zoom);
  const buckets = new Map<string, {
    title: string;
    memberIds: string[];
    selected: boolean;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }>();

  for (const node of state.nodeLookup.values()) {
    if (node.hidden) continue;
    const data = node.data as CardData | undefined;
    const gid = data?.groupId;
    if (!gid || data?.kind === 'frame') continue;
    const width = node.measured?.width ?? node.width ?? 0;
    const height = node.measured?.height ?? node.height ?? 0;
    if (!width || !height) continue;
    const { x, y } = node.internals.positionAbsolute;
    let bucket = buckets.get(gid);
    if (!bucket) {
      bucket = {
        title: data?.groupTitle?.trim() || DEFAULT_GROUP_TITLE,
        memberIds: [],
        selected: false,
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
      };
      buckets.set(gid, bucket);
    }
    bucket.memberIds.push(node.id);
    if (node.selected) bucket.selected = true;
    bucket.minX = Math.min(bucket.minX, x);
    bucket.minY = Math.min(bucket.minY, y);
    bucket.maxX = Math.max(bucket.maxX, x + width);
    bucket.maxY = Math.max(bucket.maxY, y + height);
  }

  const records: GroupRect[] = [];
  for (const [groupId, b] of buckets) {
    if (b.memberIds.length < 2) continue;
    records.push({
      groupId,
      title: b.title,
      memberIds: b.memberIds,
      selected: b.selected,
      x: Math.round(b.minX - PAD_SIDE),
      y: Math.round(b.minY - padTop),
      width: Math.round(b.maxX - b.minX + PAD_SIDE * 2),
      height: Math.round(b.maxY - b.minY + padTop + PAD_BOTTOM),
    });
  }
  return records.length ? JSON.stringify(records) : '';
};

function GroupTitleChip({
  group,
  readOnly,
  onRenameGroup,
  onSelect,
}: {
  group: GroupRect;
  readOnly: boolean;
  onRenameGroup?: (groupId: string, title: string) => void;
  onSelect: () => void;
}) {
  const [editingWidth, setEditingWidth] = useState<number | null>(null);
  const [draft, setDraft] = useState(group.title);
  const inputRef = useRef<HTMLInputElement>(null);
  const editable = !readOnly && Boolean(onRenameGroup);

  useEffect(() => {
    if (editingWidth === null) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editingWidth]);

  const commit = () => {
    setEditingWidth(null);
    const trimmed = draft.trim() || DEFAULT_GROUP_TITLE;
    setDraft(trimmed);
    if (trimmed !== group.title) {
      onRenameGroup?.(group.groupId, trimmed);
    }
  };

  const beginEdit = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!editable) return;
    setDraft(group.title);
    setEditingWidth(event.currentTarget.offsetWidth);
  };

  if (editingWidth !== null && editable) {
    return (
      <input
        ref={inputRef}
        type="text"
        className="field-group-bounds__input nopan nodrag"
        style={{ width: editingWidth }}
        aria-label="编组名称"
        value={draft}
        maxLength={100}
        spellCheck={false}
        onPointerDown={e => e.stopPropagation()}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
        onDoubleClick={e => e.stopPropagation()}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(group.title);
            setEditingWidth(null);
          }
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className="field-group-bounds__badge nopan nodrag"
      title={editable ? `${group.title}（双击修改组名）` : group.title}
      onClick={e => {
        e.stopPropagation();
        if (e.detail === 0) {
          onSelect();
          beginEdit(e);
        }
      }}
      onDoubleClick={beginEdit}
    >
      {group.title}
    </button>
  );
}

function GroupArea({ group, readOnly, selectable, onRenameGroup, onStartGroupDrag }: {
  group: GroupRect;
  readOnly: boolean;
  selectable: boolean;
  onRenameGroup?: (groupId: string, title: string) => void;
  onStartGroupDrag?: StartGroupDrag;
}) {
  const store = useStoreApi();
  const press = useRef<{
    pointerId: number;
    x: number;
    y: number;
    additive: boolean;
    drag?: ReturnType<StartGroupDrag>;
  } | null>(null);

  useEffect(() => () => { press.current?.drag?.finish(); }, []);

  function select(additive = false) {
    const state = store.getState();
    if (!state.elementsSelectable) return;
    if (additive) {
      const selected = !group.memberIds.every(id => state.nodeLookup.get(id)?.selected);
      state.triggerNodeChanges(group.memberIds.map(id => ({ type: 'select', id, selected })));
      return;
    }
    if (state.multiSelectionActive) store.setState({ multiSelectionActive: false });
    state.addSelectedNodes(group.memberIds);
    if (state.multiSelectionActive) store.setState({ multiSelectionActive: true });
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!selectable || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch' || press.current
      || document.documentElement.dataset.spacePan) return;
    event.stopPropagation();
    press.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, additive: event.shiftKey };
    const badge = (event.target as Element).closest('.field-group-bounds__badge');
    (badge ?? event.currentTarget).setPointerCapture(event.pointerId);
    if (!event.shiftKey) select();
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const held = press.current;
    if (!held || held.pointerId !== event.pointerId || readOnly) return;
    const point = { x: event.clientX, y: event.clientY };
    if (!held.drag && pointerDragged(point.x - held.x, point.y - held.y)) {
      held.drag = onStartGroupDrag?.(group.groupId, held);
      if (held.drag && held.additive) select();
    }
    held.drag?.move(point);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const held = press.current;
    if (!held || held.pointerId !== event.pointerId) return;
    press.current = null;
    if (held.drag) held.drag.finish();
    else if (held.additive && event.type === 'pointerup') select(true);
  }

  return (
    <div
      className={`field-group-bounds${group.selected ? ' is-selected' : ''}${selectable ? ' is-selectable' : ''}${selectable && !readOnly && onStartGroupDrag ? ' is-draggable' : ''}`}
      style={{ transform: `translate(${group.x}px, ${group.y}px)`, width: group.width, height: group.height }}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      <GroupTitleChip group={group} readOnly={readOnly} onRenameGroup={onRenameGroup} onSelect={select} />
    </div>
  );
}

export function GroupBounds({
  readOnly = false,
  onRenameGroup,
  onStartGroupDrag,
}: {
  readOnly?: boolean;
  onRenameGroup?: (groupId: string, title: string) => void;
  onStartGroupDrag?: StartGroupDrag;
}) {
  const encoded = useStore(selectGroupBounds);
  const selectable = useStore(selectElementsSelectable);
  if (!encoded) return null;
  const groups = JSON.parse(encoded) as GroupRect[];

  return (
    <ViewportPortal>
      <div className="field-group-bounds-layer">
        {groups.map(group => (
          <GroupArea key={group.groupId} group={group} readOnly={readOnly} selectable={selectable}
            onRenameGroup={onRenameGroup} onStartGroupDrag={onStartGroupDrag} />
        ))}
      </div>
    </ViewportPortal>
  );
}
