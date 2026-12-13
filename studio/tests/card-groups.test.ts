import assert from 'node:assert/strict';
import test from 'node:test';
import { createNode, duplicateNode } from '../src/board-utils';
import {
  canGroupCards,
  canUngroupCards,
  expandSelectionWithGroups,
  groupSelectedCards,
  pruneSingletonGroups,
  renameCardGroup,
  ungroupSelectedCards,
} from '../src/card-groups';
import type { Board } from '../src/model';
import { validateBoard } from '../src/storage';

function makeBoard(): Board {
  const video = createNode('video', { x: 100, y: 120 });
  const transcript = createNode('note', { x: 1020, y: 120 });
  transcript.data.tags = ['逐字稿'];
  const extra = createNode('video', { x: 100, y: 800 });
  return {
    id: 'board-group-test',
    title: '测试画布',
    description: '',
    category: 'video',
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
    nodes: [video, transcript, extra],
    edges: [{ id: 'edge-1', source: video.id, target: transcript.id }],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

test('groupSelectedCards binds selected cards with a shared portable groupId and ungroupSelectedCards dissolves it', () => {
  const initial = makeBoard();
  const [video, transcript, extra] = initial.nodes;

  assert.equal(canGroupCards(initial.nodes, [video.id]), false);
  assert.equal(canGroupCards(initial.nodes, [video.id, transcript.id]), true);
  assert.equal(canUngroupCards(initial.nodes, [video.id, transcript.id]), false);

  const grouped = groupSelectedCards(initial, [video.id, transcript.id]);
  assert.ok(grouped.groupId);
  assert.deepEqual(grouped.memberIds, [video.id, transcript.id]);
  assert.equal(grouped.board.nodes[0].data.groupId, grouped.groupId);
  assert.equal(grouped.board.nodes[1].data.groupId, grouped.groupId);
  assert.equal(grouped.board.nodes[2].data.groupId, undefined);

  // Portable board validation accepts groupId and custom groupTitle cleanly
  const renamed = renameCardGroup(grouped.board, grouped.groupId!, '新西兰旅行拆解');
  const validated = validateBoard(renamed, true);
  assert.equal(validated.nodes[0].data.groupId, grouped.groupId);
  assert.equal(validated.nodes[0].data.groupTitle, '新西兰旅行拆解');
  assert.equal(validated.nodes[1].data.groupTitle, '新西兰旅行拆解');

  // Already grouped pair returns unchanged board when Cmd+G pressed again
  assert.equal(canGroupCards(grouped.board.nodes, [video.id, transcript.id]), false);
  assert.equal(canUngroupCards(grouped.board.nodes, [video.id]), true);
  const repeat = groupSelectedCards(grouped.board, [video.id, transcript.id]);
  assert.equal(repeat.board, grouped.board);

  // Adding a third card into selection allows re-grouping all three
  assert.equal(canGroupCards(grouped.board.nodes, [video.id, transcript.id, extra.id]), true);

  // Single duplicate clears groupId so copy does not unexpectedly join original group
  const copy = duplicateNode(grouped.board.nodes[0]);
  assert.equal(copy.data.groupId, undefined);

  // Ungrouping even from one selected member dissolves the entire group
  const ungrouped = ungroupSelectedCards(grouped.board, [video.id]);
  assert.deepEqual(ungrouped.ungroupedIds, [video.id, transcript.id]);
  assert.equal(ungrouped.board.nodes.every(n => n.data.groupId === undefined), true);
});

test('expandSelectionWithGroups expands click/marquee to full group and supports Shift-click deselection', () => {
  const initial = makeBoard();
  const [video, transcript, extra] = initial.nodes;
  const { board } = groupSelectedCards(initial, [video.id, transcript.id]);

  // Clicking one member selects the whole group
  assert.deepEqual(
    expandSelectionWithGroups(board.nodes, [], [video.id]),
    [video.id, transcript.id],
  );

  // Adding an ungrouped card keeps all three selected
  assert.deepEqual(
    expandSelectionWithGroups(board.nodes, [video.id, transcript.id], [video.id, transcript.id, extra.id]),
    [video.id, transcript.id, extra.id],
  );

  // Shift-clicking `video` out of `[video, transcript, extra]` deselects the whole group, keeping `extra`
  assert.deepEqual(
    expandSelectionWithGroups(board.nodes, [video.id, transcript.id, extra.id], [transcript.id, extra.id]),
    [extra.id],
  );
});

test('pruneSingletonGroups dissolves leftover 1-card groups when teammates are deleted or regrouped', () => {
  const initial = makeBoard();
  const [video, transcript] = initial.nodes;
  const { board } = groupSelectedCards(initial, [video.id, transcript.id]);
  const afterDelete = pruneSingletonGroups(board.nodes.filter(n => n.id !== transcript.id));
  assert.equal(afterDelete[0].data.groupId, undefined);
});
