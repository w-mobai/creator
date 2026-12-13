import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setSavedToolPaths, toolPaths } from '../../electron/media';

test('toolPaths does not launch a process: macOS uses PATH names by default and CANVAS_* wins', () => {
  assert.deepEqual(toolPaths({}), { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' });
  const env = { CANVAS_FFMPEG: 'custom-ffmpeg', CANVAS_FFPROBE: 'custom-ffprobe' };
  assert.deepEqual(toolPaths(env), { ffmpeg: 'custom-ffmpeg', ffprobe: 'custom-ffprobe' });
});

test('a path saved in 本机工具 wins over CANVAS_*; a blank saved field keeps the environment', () => {
  setSavedToolPaths({ ffmpeg: 'saved-ffmpeg', ffprobe: '  ' });
  try {
    const paths = toolPaths({ CANVAS_FFMPEG: 'env-ffmpeg', CANVAS_FFPROBE: 'env-ffprobe' });
    assert.equal(paths.ffmpeg, 'saved-ffmpeg');
    assert.equal(paths.ffprobe, 'env-ffprobe');
    assert.equal(toolPaths({ CANVAS_FFMPEG: 'env-ffmpeg' }, true).ffmpeg, 'env-ffmpeg');
  } finally {
    setSavedToolPaths(null);
  }
});

test('a bundled runtime is used when individual CANVAS_* variables are empty', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'field-runtime-'));
  const ffmpeg = path.join(root, 'ffmpeg', 'ffmpeg');
  const ffprobe = path.join(root, 'ffmpeg', 'ffprobe');
  fs.mkdirSync(path.dirname(ffmpeg), { recursive: true });
  for (const file of [ffmpeg, ffprobe]) fs.writeFileSync(file, '');
  try {
    const paths = toolPaths({ CANVAS_RUNTIME: root });
    assert.equal(paths.ffmpeg, ffmpeg);
    assert.equal(paths.ffprobe, ffprobe);
    assert.equal(toolPaths({ CANVAS_RUNTIME: root, CANVAS_FFMPEG: 'env-ffmpeg' }).ffmpeg, 'env-ffmpeg');
    assert.equal(toolPaths({ CANVAS_RUNTIME: path.join(root, 'missing') }).ffmpeg, 'ffmpeg');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
