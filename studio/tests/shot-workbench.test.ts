import assert from 'node:assert/strict';
import test from 'node:test';
import { clearShotTagFromNode, createFrameCaptureRecord, indexedShotFrame, indexedShotTime, limitShotTimeline, nativeShotSeekTime, removeShotCaptureTag, setShotCaptureTag, shotCaptureTags, shotFilmstripCells, shotTimelineTicks, stepVideoFrame, zoomShotTimeline } from '../src/shot-workbench';
import { createNode, duplicateNode } from '../src/board-utils';
import { createBoard, validateBoard } from '../src/storage';
import { newBreakdownRow, videoBreakdownRows } from '../src/video-breakdown';

test('irregular frame intervals preserve the frame being shown and allow seeking to the last frame', () => {
  const times = [0, 0.12, 0.48, 0.68];
  assert.equal(indexedShotFrame(times, 0.4), 1);
  assert.equal(indexedShotFrame(times, 0.72), 3);
  const last = indexedShotTime(times, 3, 0.72);
  assert.equal(indexedShotFrame(times, last), 3);
  const seek = nativeShotSeekTime(last, 24, times);
  assert.ok(seek > times[2] && seek < times[3]);
});

test('native capture targets the start of an estimated constant-rate frame rather than skipping to the next frame', () => {
  const next = stepVideoFrame(0, 1, 24, 1);
  const seek = nativeShotSeekTime(next.time, 24);
  assert.ok(seek > 0 && seek < 1 / 24);
  assert.equal(nativeShotSeekTime(0, 24), 0);
});

test('zoom keeps the anchor fixed and clamps the visible window at the video edges', () => {
  const initial = limitShotTimeline(100, 30);
  assert.deepEqual(zoomShotTimeline(initial, 100, 30, 25, 2), { start: 12.5, span: 50 });
  assert.deepEqual(zoomShotTimeline(initial, 100, 30, 100, 2), { start: 50, span: 50 });
  assert.deepEqual(zoomShotTimeline(initial, 100, 30, 50, 10_000), { start: 49.8, span: 0.4 });
  assert.deepEqual(zoomShotTimeline(initial, 100, 30, 25, 0.5), initial);
  assert.deepEqual(limitShotTimeline(100, 30, { start: -10, span: 10 }), { start: 0, span: 10 });
  assert.deepEqual(limitShotTimeline(0.2, 30), { start: 0, span: 0.2 });
});

test('ruler and filmstrip use absolute time grids while panning and sample within the video', () => {
  const labels = (start: number, span: number) => shotTimelineTicks({ start, span }, 940).map(tick => tick.label).filter(Boolean);
  assert.deepEqual(labels(0, 300), ['00:00', '00:30', '01:00', '01:30', '02:00', '02:30', '03:00', '03:30', '04:00', '04:30', '05:00']);
  assert.ok(labels(0, 1).includes('00:00.5'));
  assert.ok(labels(3600, 300).includes('01:00:00'));
  const first = shotFilmstripCells({ start: 0, span: 30 }, 90, 430);
  const panned = shotFilmstripCells({ start: 10, span: 30 }, 90, 430);
  assert.equal(first[1].time, panned[0].time);
  const end = shotFilmstripCells({ start: 63, span: 30 }, 93, 430).at(-1);
  assert.ok(end && end.to === 93 && end.time < 93);
});

test('a screenshot tag round-trips on the capture and its already selected breakdown frames', () => {
  const board = createBoard('blank');
  const video = createNode('video');
  const capture = createFrameCaptureRecord({ mediaId: 'shot-media', time: 2, fps: 30, sourceTitle: '视频' });
  video.data.frameCaptures = [capture];
  board.nodes = [video, duplicateNode(video)];
  board.videoBreakdown = [{ id: 'row', label: '手填类签', design: '', animation: '', context: '', frames: [
    { mediaId: capture.mediaId, sourceTitle: capture.sourceTitle, timecode: capture.timecode },
    { mediaId: 'other', sourceTitle: '别的视频', timecode: '00:00:00', tag: '旧标签' },
  ] }];

  const changed = validateBoard(setShotCaptureTag(board, capture.mediaId, '人物特写'));
  assert.deepEqual(changed.nodes.map(node => node.data.frameCaptures?.[0].tag), ['人物特写', '人物特写']);
  assert.equal(changed.videoBreakdown?.[0].label, '手填类签');
  assert.deepEqual(changed.videoBreakdown?.[0].frames.map(frame => frame.tag), ['人物特写', '旧标签']);
  const cleared = validateBoard(setShotCaptureTag(changed, capture.mediaId, ''));
  assert.equal(cleared.nodes[0].data.frameCaptures?.[0].tag, undefined);
  assert.deepEqual(cleared.videoBreakdown?.[0].frames.map(frame => frame.mediaId), ['other']);
  assert.deepEqual(shotCaptureTags(cleared), ['人物特写', '旧标签']);
});

test('linked breakdown rows group active screenshots by tag and retain notes when the last tag is removed', () => {
  const board = createBoard('blank');
  const video = createNode('video');
  const first = { ...createFrameCaptureRecord({ mediaId: 'first', time: 2, fps: 30, sourceTitle: '视频' }), tag: '开场' };
  const second = { ...createFrameCaptureRecord({ mediaId: 'second', time: 3, fps: 30, sourceTitle: '视频' }), tag: '开场' };
  video.data.frameCaptures = [first, second];
  board.nodes = [video, duplicateNode(video)];
  assert.deepEqual(videoBreakdownRows(board).map(row => row.frames.map(frame => frame.mediaId)), [['first', 'second']]);

  board.videoBreakdown = [{ ...newBreakdownRow('review'), captureTag: '开场', design: '暖光' }];
  const clearedOnce = setShotCaptureTag(validateBoard(board), 'first', '');
  assert.deepEqual(videoBreakdownRows(clearedOnce)[0].frames.map(frame => frame.mediaId), ['second']);
  const [renamed] = videoBreakdownRows(setShotCaptureTag(clearedOnce, 'second', '转场'));
  assert.equal(renamed.captureTag, '转场');
  assert.equal(renamed.design, '暖光');
  const clearedTwice = setShotCaptureTag(clearedOnce, 'second', '');
  const [row] = videoBreakdownRows(clearedTwice);
  assert.equal(row.design, '暖光');
  assert.deepEqual(row.frames, []);
  assert.deepEqual(videoBreakdownRows({ ...clearedTwice, videoBreakdown: [] }), []);
});

test('deleting a project tag drops its history and links while preserving captures and analysis', () => {
  const board = createBoard('blank');
  const first = { ...createFrameCaptureRecord({ mediaId: 'first', time: 2, fps: 30, sourceTitle: '视频' }), tag: '开场' };
  const second = { ...createFrameCaptureRecord({ mediaId: 'second', time: 3, fps: 30, sourceTitle: '视频' }), tag: '转场' };
  const video = createNode('video');
  video.data.frameCaptures = [first, second];
  board.nodes = [video];
  board.shotTags = ['历史', '开场', '转场'];
  board.videoBreakdown = [{ ...newBreakdownRow('review'), design: '暖光', frames: [first, second].map(({ mediaId, sourceTitle, timecode, tag }) => ({ mediaId, sourceTitle, timecode, tag })) }];

  const changed = validateBoard(removeShotCaptureTag(board, '开场'));
  assert.deepEqual(shotCaptureTags(changed), ['历史', '转场']);
  assert.deepEqual(changed.nodes[0].data.frameCaptures?.map(({ mediaId, tag }) => [mediaId, tag]), [['first', undefined], ['second', '转场']]);
  assert.deepEqual(changed.videoBreakdown?.[0].frames.map(frame => frame.mediaId), ['second']);
  assert.equal(changed.videoBreakdown?.[0].design, '暖光');
  assert.deepEqual(clearShotTagFromNode(video, '开场').data.frameCaptures?.map(capture => capture.tag), [undefined, '转场']);
  assert.deepEqual(shotCaptureTags(removeShotCaptureTag(changed, '历史')), ['转场']);
});
