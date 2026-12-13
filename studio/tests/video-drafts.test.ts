import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  exportDirectoryForStore,
  exportReadableVideoFile,
  findExportedVideoPath,
  removeExportedVideoFiles,
} from '../native/video-library-settings';
import { createNode, duplicateNode } from '../src/board-utils';
import type { Board, Workspace } from '../src/model';
import { validateWorkspace } from '../src/storage';
import {
  appendVideoDrafts,
  buildVideoDraftEntries,
  isVideoStillReferenced,
  removeVideoDraftEntries,
  restoreVideoDraft,
  unreferencedDraftMediaIds,
} from '../src/video-drafts';

function makeWorkspace(): Workspace {
  const video = createNode('video', { x: 100, y: 120 });
  video.data.title = '测试视频';
  video.data.nativeProjectId = 'proj-1';
  video.data.nativeAssetId = 'asset-1';
  const transcript = createNode('note', { x: 1020, y: 120 });
  transcript.data.tags = ['逐字稿'];
  const board: Board = {
    id: 'board-1',
    title: '测试画布',
    description: '',
    category: 'video',
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
    nodes: [video, transcript],
    edges: [{ id: 'edge-vt', source: video.id, target: transcript.id }],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  return {
    schema: 1,
    activeBoardId: board.id,
    boards: [board],
  };
}

test('deleted video card enters videoDrafts, survives validateWorkspace, and restores with its surviving edge', () => {
  const ws0 = makeWorkspace();
  const board0 = ws0.boards[0];
  const [video, transcript] = board0.nodes;

  const entries = buildVideoDraftEntries(board0, [video], board0.edges, '2026-11-27T02:00:00.000Z');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].node.id, video.id);

  const afterRemove: Workspace = appendVideoDrafts({
    ...ws0,
    boards: [{ ...board0, nodes: [transcript], edges: [] }],
  }, entries);

  const validated = validateWorkspace(afterRemove);
  assert.equal(validated.videoDrafts?.length, 1);
  assert.equal(validated.videoDrafts![0].node.data.title, '测试视频');

  // No live cards reference asset-1 anymore -> safe to purge disk file if user clicks "清除视频"
  const refsWhenAlone = isVideoStillReferenced(validated, validated.videoDrafts![0].node, [validated.videoDrafts![0].id]);
  assert.equal(refsWhenAlone.nativeReferenced, false);

  // Restoring brings back both the video node and the edge to the surviving transcript card
  const restored = restoreVideoDraft(validated, validated.videoDrafts![0].id);
  assert.equal(restored.workspace.videoDrafts, undefined);
  assert.equal(restored.workspace.boards[0].nodes.length, 2);
  assert.equal(restored.workspace.boards[0].edges.length, 1);
  assert.equal(restored.workspace.boards[0].edges[0].source, video.id);
  assert.equal(restored.workspace.boards[0].edges[0].target, transcript.id);
});

test('isVideoStillReferenced protects disk file when a duplicate card is still on a live board', () => {
  const ws0 = makeWorkspace();
  const board0 = ws0.boards[0];
  const video = board0.nodes[0];
  const copy = duplicateNode(video);

  const entries = buildVideoDraftEntries(board0, [copy], []);
  const withLiveOriginal = appendVideoDrafts(ws0, entries);
  const refs = isVideoStillReferenced(withLiveOriginal, entries[0].node, [entries[0].id]);
  assert.equal(refs.nativeReferenced, true);

  const cleared = removeVideoDraftEntries(withLiveOriginal, [entries[0].id]);
  assert.equal(cleared.videoDrafts, undefined);
});

test('permanent deletion removes unreferenced frames and protects copies in live cards, drafts and recoverable boards', () => {
  const original = makeWorkspace();
  const board = original.boards[0];
  const video = board.nodes[0];
  video.data.mediaId = 'video-media';
  video.data.frameCaptures = ['own', 'live', 'draft', 'trash'].map((mediaId, frame) => ({
    id: `frame-${frame}`, mediaId, frame, fps: 30, time: frame / 30, timecode: '00:00:00:00',
    sourceTitle: video.data.title, createdAt: board.createdAt,
  }));
  const [own, live, draft, trash] = video.data.frameCaptures;
  const liveCopy = duplicateNode(video);
  liveCopy.data.frameCaptures = [live];
  const otherDraft = duplicateNode(video);
  otherDraft.data.frameCaptures = [draft, own];
  const trashedCopy = duplicateNode(video);
  trashedCopy.data.frameCaptures = [trash];
  const [deleted, retained] = buildVideoDraftEntries(board, [video, otherDraft], []);
  const workspace: Workspace = {
    ...original,
    boards: [{ ...board, nodes: [liveCopy], edges: [] }],
    trash: [{ board: { ...board, id: 'recoverable-board', nodes: [trashedCopy], edges: [] }, deletedAt: board.updatedAt }],
    videoDrafts: [deleted, retained],
  };

  assert.deepEqual(unreferencedDraftMediaIds(workspace, [deleted.id]), { videos: new Set(), captures: new Set() });
  assert.deepEqual(unreferencedDraftMediaIds(workspace, [deleted.id, retained.id]), { videos: new Set(), captures: new Set(['own', 'draft']) });
  workspace.boards[0].videoBreakdown = [{ id: 'record', label: '', design: '', animation: '', context: '', frames: [own] }];
  assert.deepEqual(unreferencedDraftMediaIds(workspace, [deleted.id, retained.id]), { videos: new Set(), captures: new Set(['draft']) });
});

test('findExportedVideoPath resolves readable video file path and removeExportedVideoFiles deletes it from saved folder', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-draft-purge-'));
  try {
    const customFolder = path.join(root, 'MySavedVideos');
    const storeDir = path.join(customFolder, '.creator-library');
    const mediaDir = path.join(storeDir, 'media');
    await fs.mkdir(mediaDir, { recursive: true });

    assert.equal(exportDirectoryForStore(storeDir), customFolder);
    assert.equal(exportDirectoryForStore(path.join(root, 'video-library')), path.join(root, 'video-library', 'videos'));

    const internalFile = path.join(mediaDir, 'hashabc.mp4');
    await fs.writeFile(internalFile, 'video-data-xyz', 'utf8');
    const readableFile = await exportReadableVideoFile(internalFile, customFolder, '参哥新西兰旅行');
    assert.equal(existsSync(readableFile), true);

    const found = await findExportedVideoPath(internalFile, customFolder, '参哥新西兰旅行');
    assert.equal(found, readableFile);

    const removed = await removeExportedVideoFiles(internalFile, customFolder, '参哥新西兰旅行');
    assert.deepEqual(removed, [readableFile]);
    assert.equal(existsSync(readableFile), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
