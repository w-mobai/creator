import assert from 'node:assert/strict';
import test from 'node:test';
import { canInterceptSpaceTarget } from '../src/app/useGlobalKeys';
import {
  buildConnectorWirePath,
  computeConnectorMagnet,
  hasConnectorDragged,
  MAGNET_ANCHOR_OFFSET,
  resolveConnectorDropOutcome,
} from '../src/cards/VideoConnectorPlus';

test('computeConnectorMagnet wakes near the right edge and pulls toward the cursor', () => {
  const card = { left: 100, top: 200, right: 500, bottom: 400 };
  const anchorX = card.right + MAGNET_ANCHOR_OFFSET;
  const anchorY = 300;

  // Far outside right wake zone -> hidden and centered
  assert.deepEqual(computeConnectorMagnet({ x: 620, y: 300 }, card), { near: false, engaged: false, x: 0, y: 0 });

  // Approaching from outside the right edge wakes, engages, and pulls the connector toward the pointer.
  const pulled = computeConnectorMagnet({ x: anchorX + 22, y: anchorY - 20 }, card);
  assert.equal(pulled.near, true);
  assert.equal(pulled.engaged, true);
  assert.ok(pulled.x > 0 && pulled.y < 0);

  // Inside left half of the video card: visible at rest without magnetic pull
  assert.deepEqual(computeConnectorMagnet({ x: 180, y: 300 }, card), { near: true, engaged: false, x: 0, y: 0 });
});

test('hasConnectorDragged distinguishes click jitter from intentional wire drag', () => {
  assert.equal(hasConnectorDragged({ x: 100, y: 100 }, { x: 103, y: 102 }), false);
  assert.equal(hasConnectorDragged({ x: 100, y: 100 }, { x: 105, y: 100 }), true);
  assert.equal(hasConnectorDragged({ x: 100, y: 100 }, { x: 104, y: 104 }), true);
});

test('resolveConnectorDropOutcome snaps to valid cards, ignores frames, and cancels on self', () => {
  assert.deepEqual(resolveConnectorDropOutcome([], 'vid-1'), { type: 'canvas' });
  assert.deepEqual(
    resolveConnectorDropOutcome([{ id: 'frame-1', kind: 'frame' }], 'vid-1'),
    { type: 'canvas' },
  );
  assert.deepEqual(
    resolveConnectorDropOutcome([{ id: 'vid-1', kind: 'video' }], 'vid-1'),
    { type: 'self' },
  );
  assert.deepEqual(
    resolveConnectorDropOutcome(
      [
        { id: 'frame-1', kind: 'frame' },
        { id: 'note-2', kind: 'note' },
      ],
      'vid-1',
    ),
    { type: 'card', targetId: 'note-2' },
  );
});

test('buildConnectorWirePath produces a smooth cubic Bezier curve from card edge to endpoint', () => {
  const forward = buildConnectorWirePath({ x: 400, y: 250 }, { x: 650, y: 310 });
  assert.match(forward, /^M 400 250 C 520 250, 530 310, 650 310$/);

  const backward = buildConnectorWirePath({ x: 400, y: 250 }, { x: 250, y: 250 });
  assert.match(backward, /^M 400 250 C /);
});

test('canInterceptSpaceTarget intercepts Space on workspace buttons and range sliders while preserving text inputs and menus', () => {
  const fakeTarget = (matchedSelectors: string[], inputType?: string, contentEditable = false) => ({
    isContentEditable: contentEditable,
    closest(selector: string) {
      if (selector === 'input') return inputType !== undefined ? { type: inputType } : null;
      return matchedSelectors.some(item => selector.includes(item)) ? {} : null;
    },
  }) as unknown as EventTarget;

  assert.equal(canInterceptSpaceTarget(null), true);
  assert.equal(canInterceptSpaceTarget(fakeTarget(['button'])), true);
  assert.equal(canInterceptSpaceTarget(fakeTarget([], 'range')), true);

  assert.equal(canInterceptSpaceTarget(fakeTarget([], 'text')), false);
  assert.equal(canInterceptSpaceTarget(fakeTarget(['textarea'])), false);
  assert.equal(canInterceptSpaceTarget(fakeTarget([], undefined, true)), false);
  assert.equal(canInterceptSpaceTarget(fakeTarget(['[role="menu"]'])), false);
  assert.equal(canInterceptSpaceTarget(fakeTarget(['[role="dialog"]'])), false);
});
