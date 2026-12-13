import { uid, type Board, type BoardEdge, type BoardNode, type VideoDraftEntry, type Workspace } from './model';
import { boardMediaIds, cardMediaIds, STORAGE_LIMITS } from './storage';
import { resolveAllCardOverlaps } from './card-collision';
import type { CardMeasurements } from './card-placement';

export const VIDEO_DRAFT_LIMIT = 200;

/** Build `VideoDraftEntry` records for any video cards among `removedNodes`. */
export function buildVideoDraftEntries(
  board: Pick<Board, 'id' | 'title'>,
  removedNodes: readonly BoardNode[],
  removedEdges: readonly BoardEdge[],
  deletedAt = new Date().toISOString(),
): VideoDraftEntry[] {
  const entries: VideoDraftEntry[] = [];
  for (const rawNode of removedNodes) {
    if (rawNode.data.kind !== 'video') continue;
    const node = structuredClone(rawNode);
    // Clear card group binding so restoring a single video does not revive a half-group
    delete node.data.groupId;
    delete node.data.groupTitle;
    const relatedEdges = removedEdges
      .filter(edge => edge.source === node.id || edge.target === node.id)
      .map(edge => structuredClone(edge));
    entries.push({
      id: uid(),
      boardId: board.id,
      boardTitle: board.title.trim() || '未命名画布',
      node,
      ...(relatedEdges.length ? { edges: relatedEdges } : {}),
      deletedAt,
    });
  }
  return entries;
}

/** Prepend newly deleted video drafts onto `workspace.videoDrafts`, bounded by `VIDEO_DRAFT_LIMIT`. */
export function appendVideoDrafts(workspace: Workspace, added: readonly VideoDraftEntry[]): Workspace {
  if (!added.length) return workspace;
  const existing = workspace.videoDrafts ?? [];
  const merged = [...existing, ...added].slice(-VIDEO_DRAFT_LIMIT);
  return { ...workspace, videoDrafts: merged };
}

/** Remove specific draft entry IDs from `workspace.videoDrafts` (e.g., on undo or after purge). */
export function removeVideoDraftEntries(workspace: Workspace, draftIds: readonly string[]): Workspace {
  if (!draftIds.length || !workspace.videoDrafts?.length) return workspace;
  const targetSet = new Set(draftIds);
  const remaining = workspace.videoDrafts.filter(entry => !targetSet.has(entry.id));
  if (remaining.length === workspace.videoDrafts.length) return workspace;
  if (!remaining.length) {
    const { videoDrafts: _empty, ...rest } = workspace;
    return rest;
  }
  return { ...workspace, videoDrafts: remaining };
}

/** Only purge copies which no remaining card, draft, or recoverable board uses. */
export function unreferencedDraftMediaIds(workspace: Workspace, draftIds: readonly string[]) {
  const excluded = new Set(draftIds);
  const drafts = workspace.videoDrafts ?? [];
  const retained = new Set([
    ...workspace.boards.flatMap(board => [...boardMediaIds(board)]),
    ...(workspace.trash ?? []).flatMap(entry => [...boardMediaIds(entry.board)]),
    ...drafts.filter(entry => !excluded.has(entry.id)).flatMap(entry => cardMediaIds(entry.node.data)),
  ]);
  const captures = new Set<string>();
  const videos = new Set<string>();
  for (const { id, node } of drafts) {
    if (!excluded.has(id)) continue;
    if (node.data.mediaId && !retained.has(node.data.mediaId)) videos.add(node.data.mediaId);
    for (const capture of node.data.frameCaptures ?? []) {
      if (!retained.has(capture.mediaId)) captures.add(capture.mediaId);
    }
  }
  return { captures, videos };
}

/**
 * Restore one video draft back onto its original board (falling back to `workspace.activeBoardId`
 * if the original board no longer exists), avoiding overlaps with current cards.
 */
export function restoreVideoDraft(
  workspace: Workspace,
  draftId: string,
  measurements: CardMeasurements = {},
): { workspace: Workspace; boardId?: string; nodeId?: string } {
  const entry = workspace.videoDrafts?.find(item => item.id === draftId);
  if (!entry) return { workspace };

  const targetBoard = workspace.boards.find(b => b.id === entry.boardId)
    ?? workspace.boards.find(b => b.id === workspace.activeBoardId)
    ?? workspace.boards[0];
  if (!targetBoard) return { workspace };
  if (targetBoard.nodes.length >= STORAGE_LIMITS.nodes) {
    throw new Error('目标画布卡片数量已达上限，请先清理部分卡片或切换画布后恢复。');
  }

  const restoredNode: BoardNode = structuredClone(entry.node);
  let draftEdges = entry.edges ?? [];
  if (targetBoard.nodes.some(n => n.id === restoredNode.id)) {
    const oldId = restoredNode.id;
    const freshId = uid();
    restoredNode.id = freshId;
    draftEdges = draftEdges.map(edge => ({
      ...edge,
      source: edge.source === oldId ? freshId : edge.source,
      target: edge.target === oldId ? freshId : edge.target,
    }));
  }

  const combinedNodes = resolveAllCardOverlaps(
    [...targetBoard.nodes, restoredNode],
    measurements,
    [restoredNode.id],
  );
  const nodeIds = new Set(combinedNodes.map(n => n.id));
  const existingEdgeIds = new Set(targetBoard.edges.map(e => e.id));
  const restoredEdges = draftEdges.filter(edge =>
    !existingEdgeIds.has(edge.id)
    && nodeIds.has(edge.source)
    && nodeIds.has(edge.target)
    && !targetBoard.edges.some(existing => existing.source === edge.source && existing.target === edge.target),
  );

  const now = new Date().toISOString();
  const updatedBoard: Board = {
    ...targetBoard,
    nodes: combinedNodes,
    edges: [...targetBoard.edges, ...restoredEdges].slice(0, STORAGE_LIMITS.edges),
    updatedAt: now,
  };

  const withoutDraft = removeVideoDraftEntries(workspace, [draftId]);
  return {
    workspace: {
      ...withoutDraft,
      activeBoardId: updatedBoard.id,
      boards: withoutDraft.boards.map(b => (b.id === updatedBoard.id ? updatedBoard : b)),
    },
    boardId: updatedBoard.id,
    nodeId: restoredNode.id,
  };
}

/**
 * Check whether `targetNode`'s native video asset or browser `mediaId` is still referenced by
 * any remaining live card, trashed board card, or other draft in `workspace` (after `draftIdsToRemove` are removed).
 */
export function isVideoStillReferenced(
  workspace: Workspace,
  targetNode: BoardNode,
  excludingDraftIds: readonly string[],
): { nativeReferenced: boolean; mediaIdReferenced: boolean } {
  const excludedSet = new Set(excludingDraftIds);
  const { nativeProjectId, nativeAssetId, mediaId } = targetNode.data;

  const allRemainingNodes: BoardNode[] = [
    ...workspace.boards.flatMap(b => b.nodes),
    ...(workspace.trash ?? []).flatMap(t => t.board.nodes),
    ...(workspace.videoDrafts ?? []).filter(d => !excludedSet.has(d.id)).map(d => d.node),
  ];

  const nativeReferenced = Boolean(
    nativeProjectId && nativeAssetId && allRemainingNodes.some(
      n => n.data.nativeProjectId === nativeProjectId && n.data.nativeAssetId === nativeAssetId,
    ),
  );
  const mediaIdReferenced = Boolean(
    mediaId && allRemainingNodes.some(n => n.data.mediaId === mediaId),
  );
  return { nativeReferenced, mediaIdReferenced };
}
