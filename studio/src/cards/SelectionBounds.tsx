import type { CSSProperties } from 'react';
import { ViewportPortal, useStore, type ReactFlowState } from '@xyflow/react';
import type { CardData } from '../model';

/**
 * The multiselection outline (§6.8 多选, CD-M7) for ungrouped multi-selections.
 * Stands aside when all selected cards already belong to one single group (`GroupBounds` draws that group's frame).
 */
const selectBounds = (state: ReactFlowState): string => {
  if (state.userSelectionActive) return '';
  const zoom = Math.max(0.2, state.transform[2] || 1);
  let count = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let sharedGroupId: string | undefined | null = undefined;
  for (const node of state.nodeLookup.values()) {
    if (!node.selected || node.hidden) continue;
    const width = node.measured?.width ?? node.width ?? 0;
    const height = node.measured?.height ?? node.height ?? 0;
    if (!width || !height) continue;
    const gid = (node.data as CardData | undefined)?.groupId || '';
    if (sharedGroupId === undefined) sharedGroupId = gid;
    else if (sharedGroupId !== gid) sharedGroupId = null;
    const { x, y } = node.internals.positionAbsolute;
    count += 1;
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width); maxY = Math.max(maxY, y + height);
  }
  if (count < 2) return '';
  // When every selected card belongs to the same active group, GroupBounds renders the frame instead.
  if (sharedGroupId) return '';
  const topClearance = Math.round(28 / zoom);
  return [minX - 6, minY - topClearance, maxX - minX + 12, maxY - minY + topClearance + 6]
    .map(value => Math.round(value * 10) / 10)
    .join(',');
};

export function SelectionBounds() {
  const bounds = useStore(selectBounds);
  if (!bounds) return null;
  const [x, y, width, height] = bounds.split(',').map(Number);
  return (
    <ViewportPortal>
      <svg
        className="field-selection-bounds"
        aria-hidden="true"
        focusable="false"
        style={{ '--bx': x, '--by': y, '--bw': width, '--bh': height } as CSSProperties}
      >
        <rect className="field-selection-bounds__rect" x="0" y="0" width="100%" height="100%" />
      </svg>
    </ViewportPortal>
  );
}
