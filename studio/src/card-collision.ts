import type { BoardNode } from './model';
import { getCardBounds, type CardMeasurements } from './card-placement';

/** Horizontal tolerance before two cards are considered overlapping columns. */
const H_OVERLAP_PAD = 8;
/** Minimum vertical clearance between cards (accounts for the 22px floating title above cards). */
const V_CLEARANCE = 28;
/** Horizontal gap placed when pushing a card left or right past an obstacle (matches CARD_GAP). */
export const OVERLAP_SIDE_GAP = 32;
/** Vertical gap placed between the bottom of the upper card and the top of the card below it. */
export const OVERLAP_DROP_GAP = 40;
/** Canvas coordinate limit enforced by board storage validation. */
const COORDINATE_LIMIT = 10_000_000;
const MAX_SEARCH_EXPANSIONS = 4096;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface OffsetCandidate {
  dx: number;
  dy: number;
}

export function cardsOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width + H_OVERLAP_PAD
    && a.x + a.width + H_OVERLAP_PAD > b.x
    && a.y < b.y + b.height + V_CLEARANCE
    && a.y + a.height + V_CLEARANCE > b.y;
}

function directionRank(dx: number, dy: number): number {
  if (dy === 0 && dx > 0) return 0; // right
  if (dx === 0 && dy > 0) return 1; // down
  if (dy === 0 && dx < 0) return 2; // left
  if (dx === 0 && dy < 0) return 3; // up
  if (dx > 0 && dy > 0) return 4;   // bottom-right
  if (dx < 0 && dy > 0) return 5;   // bottom-left
  if (dx > 0 && dy < 0) return 6;   // top-right
  return 7;                         // top-left
}

function compareOffsets(a: OffsetCandidate, b: OffsetCandidate): number {
  const distDiff = (a.dx * a.dx + a.dy * a.dy) - (b.dx * b.dx + b.dy * b.dy);
  if (distDiff !== 0) return distDiff;
  const axisDiff = (a.dx === 0 || a.dy === 0 ? 0 : 1) - (b.dx === 0 || b.dy === 0 ? 0 : 1);
  if (axisDiff !== 0) return axisDiff;
  const rankDiff = directionRank(a.dx, a.dy) - directionRank(b.dx, b.dy);
  if (rankDiff !== 0) return rankDiff;
  return a.dy - b.dy || a.dx - b.dx;
}

function pushHeap(heap: OffsetCandidate[], item: OffsetCandidate): void {
  heap.push(item);
  let idx = heap.length - 1;
  while (idx > 0) {
    const parent = (idx - 1) >> 1;
    if (compareOffsets(heap[idx], heap[parent]) >= 0) break;
    [heap[idx], heap[parent]] = [heap[parent], heap[idx]];
    idx = parent;
  }
}

function popHeap(heap: OffsetCandidate[]): OffsetCandidate | undefined {
  if (!heap.length) return undefined;
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length) {
    heap[0] = last;
    let idx = 0;
    const len = heap.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = left + 1;
      let smallest = idx;
      if (left < len && compareOffsets(heap[left], heap[smallest]) < 0) smallest = left;
      if (right < len && compareOffsets(heap[right], heap[smallest]) < 0) smallest = right;
      if (smallest === idx) break;
      [heap[idx], heap[smallest]] = [heap[smallest], heap[idx]];
      idx = smallest;
    }
  }
  return top;
}

function findFirstCollision(
  movingBoxes: readonly Box[],
  stationaryBoxes: readonly Box[],
  dx: number,
  dy: number,
): { moving: Box; obstacle: Box } | null {
  for (const moving of movingBoxes) {
    const shifted: Box = {
      x: moving.x + dx,
      y: moving.y + dy,
      width: moving.width,
      height: moving.height,
    };
    for (const obstacle of stationaryBoxes) {
      if (cardsOverlap(shifted, obstacle)) {
        return { moving, obstacle };
      }
    }
  }
  return null;
}

function clampCoord(value: number): number {
  return Math.max(-COORDINATE_LIMIT, Math.min(COORDINATE_LIMIT, Math.round(value)));
}

/**
 * Find the smallest translation `(dx, dy)` such that no box in `movingBoxes`
 * overlaps any box in `stationaryBoxes`, staying within canvas coordinate limits.
 */
function findNearestClearOffset(
  movingBoxes: readonly Box[],
  stationaryBoxes: readonly Box[],
  movedPositions: readonly { x: number; y: number }[],
): OffsetCandidate {
  if (!movingBoxes.length || !stationaryBoxes.length) return { dx: 0, dy: 0 };
  if (!findFirstCollision(movingBoxes, stationaryBoxes, 0, 0)) return { dx: 0, dy: 0 };

  const xs = movedPositions.map(p => Math.round(p.x));
  const ys = movedPositions.map(p => Math.round(p.y));
  const minDx = -COORDINATE_LIMIT - Math.min(...xs);
  const maxDx = COORDINATE_LIMIT - Math.max(...xs);
  const minDy = -COORDINATE_LIMIT - Math.min(...ys);
  const maxDy = COORDINATE_LIMIT - Math.max(...ys);
  const inBounds = (dx: number, dy: number) =>
    dx >= minDx && dx <= maxDx && dy >= minDy && dy <= maxDy;

  const heap: OffsetCandidate[] = [{ dx: 0, dy: 0 }];
  const visited = new Set<string>(['0:0']);
  const enqueue = (dx: number, dy: number) => {
    if (!inBounds(dx, dy)) return;
    const key = `${dx}:${dy}`;
    if (visited.has(key)) return;
    visited.add(key);
    pushHeap(heap, { dx, dy });
  };

  let expansions = 0;
  while (heap.length > 0 && expansions < MAX_SEARCH_EXPANSIONS) {
    const current = popHeap(heap)!;
    const hit = findFirstCollision(movingBoxes, stationaryBoxes, current.dx, current.dy);
    if (!hit) return current;
    expansions++;

    const rightDx = Math.ceil(hit.obstacle.x + hit.obstacle.width + OVERLAP_SIDE_GAP - hit.moving.x);
    const leftDx = Math.floor(hit.obstacle.x - OVERLAP_SIDE_GAP - (hit.moving.x + hit.moving.width));
    const downDy = Math.ceil(hit.obstacle.y + hit.obstacle.height + OVERLAP_DROP_GAP - hit.moving.y);
    const upDy = Math.floor(hit.obstacle.y - OVERLAP_DROP_GAP - (hit.moving.y + hit.moving.height));

    if (current.dx >= 0 && rightDx > current.dx) enqueue(rightDx, current.dy);
    if (current.dx <= 0 && leftDx < current.dx) enqueue(leftDx, current.dy);
    if (current.dy >= 0 && downDy > current.dy) enqueue(current.dx, downDy);
    if (current.dy <= 0 && upDy < current.dy) enqueue(current.dx, upDy);
  }

  // Guaranteed O(1) outer-envelope fallback if a dense synthetic grid exceeds MAX_SEARCH_EXPANSIONS.
  const groupLeft = Math.min(...movingBoxes.map(b => b.x));
  const groupRight = Math.max(...movingBoxes.map(b => b.x + b.width));
  const groupTop = Math.min(...movingBoxes.map(b => b.y));
  const groupBottom = Math.max(...movingBoxes.map(b => b.y + b.height));
  const obsLeft = Math.min(...stationaryBoxes.map(b => b.x));
  const obsRight = Math.max(...stationaryBoxes.map(b => b.x + b.width));
  const obsTop = Math.min(...stationaryBoxes.map(b => b.y));
  const obsBottom = Math.max(...stationaryBoxes.map(b => b.y + b.height));

  const fallbacks: OffsetCandidate[] = [
    { dx: Math.ceil(obsRight + OVERLAP_SIDE_GAP - groupLeft), dy: 0 },
    { dx: 0, dy: Math.ceil(obsBottom + OVERLAP_DROP_GAP - groupTop) },
    { dx: Math.floor(obsLeft - OVERLAP_SIDE_GAP - groupRight), dy: 0 },
    { dx: 0, dy: Math.floor(obsTop - OVERLAP_DROP_GAP - groupBottom) },
  ].filter(c => inBounds(c.dx, c.dy));
  fallbacks.sort(compareOffsets);
  return fallbacks[0] ?? { dx: 0, dy: 0 };
}

/**
 * Shift `movingIds` as a group in the nearest clear direction whenever any moved
 * ordinary card overlaps a stationary ordinary card on the board.
 */
export function avoidCardObstacles(
  nodes: BoardNode[],
  movingIds: readonly string[],
  measurements: CardMeasurements = {},
): BoardNode[] {
  if (!movingIds.length) return nodes;
  const movingSet = new Set(movingIds);
  const allMovedNodes = nodes.filter(n => movingSet.has(n.id));
  const movingNodes = allMovedNodes.filter(n => n.data.kind !== 'frame');
  const stationaryBoxes = nodes
    .filter(n => !movingSet.has(n.id) && n.data.kind !== 'frame')
    .map(n => getCardBounds(n, measurements));

  if (!movingNodes.length || !stationaryBoxes.length) return nodes;

  const movingBoxes = movingNodes.map(n => getCardBounds(n, measurements));
  const { dx, dy } = findNearestClearOffset(
    movingBoxes,
    stationaryBoxes,
    allMovedNodes.map(n => n.position),
  );

  if (dx === 0 && dy === 0) return nodes;
  return nodes.map(node => (movingSet.has(node.id)
    ? {
        ...node,
        position: {
          x: clampCoord(node.position.x + dx),
          y: clampCoord(node.position.y + dy),
        },
      }
    : node));
}

/**
 * Push `movingIds` straight down (+Y) as a group whenever any moved card overlaps a stationary card,
 * repeating until no moved card overlaps any stationary card on the board.
 * Used when stacking generated derivative cards (e.g. transcripts) in a vertical column.
 */
export function pushMovedCardsBelowObstacles(
  nodes: BoardNode[],
  movingIds: readonly string[],
  measurements: CardMeasurements = {},
): BoardNode[] {
  if (!movingIds.length) return nodes;
  const movingSet = new Set(movingIds);
  const movingNodes = nodes.filter(n => movingSet.has(n.id) && n.data.kind !== 'frame');
  const stationaryBoxes = nodes
    .filter(n => !movingSet.has(n.id) && n.data.kind !== 'frame')
    .map(n => getCardBounds(n, measurements));

  if (!movingNodes.length || !stationaryBoxes.length) return nodes;

  let totalDy = 0;
  const baseBoxes = movingNodes.map(n => getCardBounds(n, measurements));
  const maxPasses = stationaryBoxes.length + 2;

  for (let pass = 0; pass < maxPasses; pass++) {
    let neededDy = 0;
    for (const base of baseBoxes) {
      const current: Box = { ...base, y: base.y + totalDy };
      for (const obstacle of stationaryBoxes) {
        if (cardsOverlap(current, obstacle)) {
          const push = Math.ceil(obstacle.y + obstacle.height + OVERLAP_DROP_GAP - current.y);
          if (push > neededDy) neededDy = push;
        }
      }
    }
    if (neededDy <= 0) break;
    totalDy += neededDy;
  }

  if (totalDy === 0) return nodes;
  return nodes.map(node => (movingSet.has(node.id)
    ? { ...node, position: { x: clampCoord(node.position.x), y: clampCoord(node.position.y + totalDy) } }
    : node));
}

/**
 * Sweep ordinary cards and shift any overlapping card to its nearest clear spot.
 * `anchorIds` (such as cards just resized by the user) keep priority ahead of neighbors.
 * Returns the original `nodes` array reference if nothing overlaps.
 */
export function resolveAllCardOverlaps(
  nodes: BoardNode[],
  measurements: CardMeasurements = {},
  anchorIds: readonly string[] = [],
): BoardNode[] {
  const ordinary = nodes.filter(n => n.data.kind !== 'frame');
  if (ordinary.length < 2) return nodes;

  const anchorSet = new Set(anchorIds);
  const sorted = [...ordinary].sort((a, b) => {
    const anchorDiff = (anchorSet.has(a.id) ? 0 : 1) - (anchorSet.has(b.id) ? 0 : 1);
    if (anchorDiff !== 0) return anchorDiff;
    return a.position.y - b.position.y || a.position.x - b.position.x;
  });

  const placed: Box[] = [];
  const nextPos = new Map<string, { x: number; y: number }>();
  let changed = false;

  for (const node of sorted) {
    const box = getCardBounds(node, measurements);
    const { dx, dy } = findNearestClearOffset([box], placed, [node.position]);
    const placedBox: Box = dx === 0 && dy === 0
      ? box
      : {
          x: clampCoord(node.position.x + dx),
          y: clampCoord(node.position.y + dy),
          width: box.width,
          height: box.height,
        };
    if (placedBox.x !== node.position.x || placedBox.y !== node.position.y) {
      changed = true;
      nextPos.set(node.id, { x: placedBox.x, y: placedBox.y });
    }
    placed.push(placedBox);
  }

  if (!changed) return nodes;
  return nodes.map(node => {
    const pos = nextPos.get(node.id);
    return pos ? { ...node, position: pos } : node;
  });
}
