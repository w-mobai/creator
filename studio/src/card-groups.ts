import { uid, type Board, type BoardNode } from './model';

export const DEFAULT_GROUP_TITLE = '已打组';

/** Count how many non-frame cards belong to each `groupId`. */
export function groupMemberCounts(nodes: readonly BoardNode[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const gid = node.data.groupId;
    if (gid && node.data.kind !== 'frame') {
      counts.set(gid, (counts.get(gid) ?? 0) + 1);
    }
  }
  return counts;
}

/** Remove `groupId` and `groupTitle` from any card whose group has fewer than 2 remaining members. */
export function pruneSingletonGroups(nodes: BoardNode[]): BoardNode[] {
  const counts = groupMemberCounts(nodes);
  let changed = false;
  const next = nodes.map(node => {
    const gid = node.data.groupId;
    if (gid && (counts.get(gid) ?? 0) < 2) {
      changed = true;
      const { groupId: _removed, groupTitle: _removedTitle, ...restData } = node.data;
      return { ...node, data: restData };
    }
    return node;
  });
  return changed ? next : nodes;
}

/** True when 2+ ordinary cards are selected and are not already the exact sole members of a single group. */
export function canGroupCards(nodes: readonly BoardNode[], selectedIds: readonly string[]): boolean {
  const selectedSet = new Set(selectedIds);
  const chosen = nodes.filter(node => selectedSet.has(node.id) && node.data.kind !== 'frame');
  if (chosen.length < 2) return false;
  const firstGroup = chosen[0].data.groupId;
  if (!firstGroup) return true;
  if (!chosen.every(node => node.data.groupId === firstGroup)) return true;
  const totalInGroup = nodes.filter(node => node.data.groupId === firstGroup && node.data.kind !== 'frame').length;
  return totalInGroup !== chosen.length;
}

/** True when at least one selected card belongs to an active group (2+ members). */
export function canUngroupCards(nodes: readonly BoardNode[], selectedIds: readonly string[]): boolean {
  if (!selectedIds.length) return false;
  const counts = groupMemberCounts(nodes);
  const selectedSet = new Set(selectedIds);
  return nodes.some(node => selectedSet.has(node.id) && !!node.data.groupId && (counts.get(node.data.groupId) ?? 0) >= 2);
}

/** Bind all selected ordinary cards into a new group (`Cmd+G`). */
export function groupSelectedCards(
  board: Board,
  selectedIds: readonly string[],
): { board: Board; groupId?: string; memberIds: string[] } {
  const selectedSet = new Set(selectedIds);
  const chosen = board.nodes.filter(node => selectedSet.has(node.id) && node.data.kind !== 'frame');
  if (chosen.length < 2) return { board, memberIds: chosen.map(n => n.id) };

  const firstGroup = chosen[0].data.groupId;
  if (firstGroup && chosen.every(n => n.data.groupId === firstGroup)) {
    const allMembers = board.nodes.filter(n => n.data.groupId === firstGroup && n.data.kind !== 'frame');
    if (allMembers.length === chosen.length) {
      return { board, groupId: firstGroup, memberIds: chosen.map(n => n.id) };
    }
  }

  const nextGroupId = uid();
  const inheritedTitle = chosen.map(n => n.data.groupTitle?.trim()).find(t => t && t !== DEFAULT_GROUP_TITLE) || DEFAULT_GROUP_TITLE;
  const chosenIds = new Set(chosen.map(n => n.id));
  const updatedNodes = pruneSingletonGroups(
    board.nodes.map(node => (chosenIds.has(node.id)
      ? { ...node, data: { ...node.data, groupId: nextGroupId, groupTitle: inheritedTitle } }
      : node)),
  );
  return {
    board: { ...board, nodes: updatedNodes },
    groupId: nextGroupId,
    memberIds: chosen.map(n => n.id),
  };
}

/** Rename an existing card group across all its member cards. */
export function renameCardGroup(board: Board, groupId: string, rawTitle: string): Board {
  if (!groupId) return board;
  const nextTitle = rawTitle.trim().slice(0, 100) || DEFAULT_GROUP_TITLE;
  let changed = false;
  const nextNodes = board.nodes.map(node => {
    if (node.data.groupId !== groupId) return node;
    if ((node.data.groupTitle || DEFAULT_GROUP_TITLE) === nextTitle) return node;
    changed = true;
    return { ...node, data: { ...node.data, groupTitle: nextTitle } };
  });
  return changed ? { ...board, nodes: nextNodes } : board;
}

/** Dissolve all groups touched by `selectedIds` (`Cmd+Shift+G`). */
export function ungroupSelectedCards(
  board: Board,
  selectedIds: readonly string[],
): { board: Board; ungroupedIds: string[] } {
  const selectedSet = new Set(selectedIds);
  const targetGroups = new Set<string>();
  for (const node of board.nodes) {
    if (selectedSet.has(node.id) && node.data.groupId) {
      targetGroups.add(node.data.groupId);
    }
  }
  if (!targetGroups.size) return { board, ungroupedIds: [] };

  const ungroupedIds: string[] = [];
  const updatedNodes = board.nodes.map(node => {
    if (node.data.groupId && targetGroups.has(node.data.groupId)) {
      ungroupedIds.push(node.id);
      const { groupId: _removed, groupTitle: _removedTitle, ...restData } = node.data;
      return { ...node, data: restData };
    }
    return node;
  });
  return {
    board: { ...board, nodes: pruneSingletonGroups(updatedNodes) },
    ungroupedIds,
  };
}

/**
 * Expand selection so clicking or marquee-selecting any grouped card selects its entire group,
 * while Shift-clicking to deselect one member of an already-selected group deselects the whole group.
 */
export function expandSelectionWithGroups(
  nodes: readonly BoardNode[],
  previousIds: readonly string[],
  rawNextIds: readonly string[],
): string[] {
  if (!rawNextIds.length) return [];
  const counts = groupMemberCounts(nodes);
  if (!counts.size) return [...rawNextIds];

  const prevSet = new Set(previousIds);
  const rawNextSet = new Set(rawNextIds);

  const deselectedGroups = new Set<string>();
  for (const node of nodes) {
    const gid = node.data.groupId;
    if (gid && (counts.get(gid) ?? 0) >= 2 && prevSet.has(node.id) && !rawNextSet.has(node.id)) {
      deselectedGroups.add(gid);
    }
  }

  const activeGroups = new Set<string>();
  for (const node of nodes) {
    const gid = node.data.groupId;
    if (gid && (counts.get(gid) ?? 0) >= 2 && rawNextSet.has(node.id) && !deselectedGroups.has(gid)) {
      activeGroups.add(gid);
    }
  }

  const finalSet = new Set<string>();
  for (const id of rawNextIds) {
    const node = nodes.find(n => n.id === id);
    const gid = node?.data.groupId;
    if (gid && deselectedGroups.has(gid)) continue;
    finalSet.add(id);
  }
  for (const node of nodes) {
    if (node.data.groupId && activeGroups.has(node.data.groupId)) {
      finalSet.add(node.id);
    }
  }
  return [...finalSet];
}
