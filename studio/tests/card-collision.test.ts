import assert from 'node:assert/strict';
import test from 'node:test';
import { createNode } from '../src/board-utils';
import {
  avoidCardObstacles,
  cardsOverlap,
  OVERLAP_DROP_GAP,
  OVERLAP_SIDE_GAP,
  pushMovedCardsBelowObstacles,
  resolveAllCardOverlaps,
} from '../src/card-collision';
import type { BoardNode, CardKind } from '../src/model';
import { createBoard, validateBoard } from '../src/storage';

function makeCard(id: string, x: number, y: number, width = 860, height = 484, kind: CardKind = 'video'): BoardNode {
  return { ...createNode(kind, { x, y }), id, style: { width, height } };
}

test('avoidCardObstacles moves card to the nearest of the four cardinal directions', () => {
  const stationary = makeCard('s', 500, 500, 400, 400, 'note');

  // Dropped near the right edge -> avoids right
  const nearRight = avoidCardObstacles([stationary, makeCard('m', 780, 520, 300, 300, 'note')], ['m']);
  assert.deepEqual(nearRight[1].position, { x: 500 + 400 + OVERLAP_SIDE_GAP, y: 520 });

  // Dropped near the left edge -> avoids left
  const nearLeft = avoidCardObstacles([stationary, makeCard('m', 320, 520, 300, 300, 'note')], ['m']);
  assert.deepEqual(nearLeft[1].position, { x: 500 - OVERLAP_SIDE_GAP - 300, y: 520 });

  // Dropped near the top edge -> avoids up
  const nearTop = avoidCardObstacles([stationary, makeCard('m', 540, 300, 300, 300, 'note')], ['m']);
  assert.deepEqual(nearTop[1].position, { x: 540, y: 500 - OVERLAP_DROP_GAP - 300 });

  // Dropped near the bottom edge -> avoids down
  const nearBottom = avoidCardObstacles([stationary, makeCard('m', 540, 760, 300, 300, 'note')], ['m']);
  assert.deepEqual(nearBottom[1].position, { x: 540, y: 500 + 400 + OVERLAP_DROP_GAP });
});

test('avoidCardObstacles picks a closer perpendicular escape when a neighbor blocks the primary side', () => {
  const left = makeCard('a', 0, 0, 400, 400, 'note');
  const right = makeCard('b', 432, 0, 400, 400, 'note');
  // Against `a` alone, right (+152) is closer than down (+320), but `b` blocks right until +584.
  const dragged = makeCard('c', 280, 120, 400, 400, 'note');
  const result = avoidCardObstacles([left, right, dragged], ['c']);
  assert.deepEqual(result[2].position, { x: 280, y: 400 + OVERLAP_DROP_GAP });
});

test('avoidCardObstacles moves a dragged group and containing frame together by the same delta', () => {
  const obstacle = makeCard('obs', 600, 200, 400, 400, 'note');
  const frame = makeCard('frame', 350, 180, 500, 420, 'frame');
  const childA = makeCard('c1', 380, 220, 200, 200, 'note');
  const childB = makeCard('c2', 610, 220, 200, 200, 'note');
  const result = avoidCardObstacles([obstacle, frame, childA, childB], ['frame', 'c1', 'c2']);
  const dx = result[1].position.x - frame.position.x;
  const dy = result[1].position.y - frame.position.y;
  assert.notEqual(dx !== 0 || dy !== 0, false);
  assert.deepEqual(result[2].position, { x: childA.position.x + dx, y: childA.position.y + dy });
  assert.deepEqual(result[3].position, { x: childB.position.x + dx, y: childB.position.y + dy });
  assert.equal(cardsOverlap(
    { ...result[3].position, width: 200, height: 200 },
    { ...obstacle.position, width: 400, height: 400 },
  ), false);
});

test('avoidCardObstacles stays within saveable coordinate bounds when pushed near canvas limits', () => {
  const obstacle = makeCard('obs', -9_999_900, 0, 400, 400, 'note');
  const dragged = makeCard('m', -9_999_950, 20, 300, 300, 'note');
  const result = avoidCardObstacles([obstacle, dragged], ['m']);
  assert.doesNotThrow(() => validateBoard({ ...createBoard('blank'), nodes: result }));
  assert.equal(cardsOverlap(
    { ...result[1].position, width: 300, height: 300 },
    { ...obstacle.position, width: 400, height: 400 },
  ), false);
});

test('resolveAllCardOverlaps keeps resized anchor card in place and nudges neighbor in nearest direction', () => {
  const resized = makeCard('a', 100, 100, 520, 400, 'note');
  const rightNeighbor = makeCard('b', 580, 90, 400, 400, 'note');
  const result = resolveAllCardOverlaps([resized, rightNeighbor], {}, ['a']);
  assert.deepEqual(result[0].position, { x: 100, y: 100 });
  assert.deepEqual(result[1].position, { x: 100 + 520 + OVERLAP_SIDE_GAP, y: 90 });
});

test('pushMovedCardsBelowObstacles still stacks derivative cards directly below vertical obstacles', () => {
  const first = makeCard('a', 100, 100, 860, 400);
  const second = makeCard('b', 100, 540, 860, 400);
  const dragged = makeCard('c', 100, 150, 860, 400);
  const result = pushMovedCardsBelowObstacles([first, second, dragged], ['c']);
  assert.equal(result[2].position.y, 540 + 400 + OVERLAP_DROP_GAP);
});

test('side-by-side non-overlapping cards stay untouched', () => {
  const left = makeCard('a', 100, 100, 860, 484);
  const right = makeCard('b', 100 + 860 + 96, 100, 680, 560);
  const nodes = [left, right];
  assert.equal(avoidCardObstacles(nodes, ['b']), nodes);
  assert.equal(pushMovedCardsBelowObstacles(nodes, ['b']), nodes);
  assert.equal(resolveAllCardOverlaps(nodes), nodes);
});
