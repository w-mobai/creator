import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildDownieOpenUrl, detectDownieApp, inspectDownieStaging } from '../native/downie-bridge';

test('buildDownieOpenUrl encodes query characters in URL and destination path and skips postprocessing by default', () => {
  const link = 'https://www.youtube.com/watch?v=eSc2gwNrc8M&ab_channel=VisualGolf';
  const dest = '/Users/example/Downloads/.creator-downie/task 1';
  const rawUrl = buildDownieOpenUrl(link, dest);
  assert.equal(
    rawUrl,
    'downie://XUOpenURL?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DeSc2gwNrc8M%26ab_channel%3DVisualGolf&destination=%2FUsers%2Fexample%2FDownloads%2F.creator-downie%2Ftask%201',
  );
  const mp4Url = buildDownieOpenUrl(link, dest, { postprocessing: 'mp4' });
  assert.match(mp4Url, /&postprocessing=mp4$/);
  const uge = buildDownieOpenUrl(link, dest, { action: 'open_in_uge' });
  assert.match(uge, /action=open_in_uge$/);
  assert.equal(uge.includes('postprocessing='), false);
});

test('detectDownieApp respects macOS platform, disable env and test isolation', () => {
  assert.equal(detectDownieApp('linux', '/Users/example', {}, true), null);
  assert.equal(detectDownieApp('darwin', '/Users/example', { CANVAS_DISABLE_DOWNIE: '1' }, true), null);
  assert.equal(detectDownieApp('darwin', '/Users/example', { NODE_TEST_CONTEXT: 'child-v8' }, false), null);
});

test('inspectDownieStaging distinguishes active .downiepart packages from completed videos and counts non-video images', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'field-downie-stage-'));
  try {
    const partDir = path.join(dir, '测试视频.downiepart');
    await fs.mkdir(partDir);
    await fs.writeFile(path.join(partDir, 'segment1.ts'), Buffer.alloc(2048));
    let snap = await inspectDownieStaging(dir);
    assert.equal(snap.hasPartial, true);
    assert.equal(snap.totalBytes, 2048);
    assert.equal(snap.videos.length, 0);

    await fs.rm(partDir, { recursive: true, force: true });
    await fs.writeFile(path.join(dir, '不一样的西方小国—新西兰.mp4'), Buffer.alloc(4096));
    await fs.writeFile(path.join(dir, 'cover.jpg'), Buffer.alloc(512));
    snap = await inspectDownieStaging(dir);
    assert.equal(snap.hasPartial, false);
    assert.equal(snap.videos.length, 1);
    assert.equal(snap.videos[0].name, '不一样的西方小国—新西兰.mp4');
    assert.equal(snap.imageCount, 1);
    assert.equal(snap.totalBytes, 4608);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
