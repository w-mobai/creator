import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CUSTOM_LIBRARY_SUBDIR,
  defaultVideoDisplayDirectory,
  defaultVideoStoreDirectory,
  exportReadableVideoFile,
  readVideoLibrarySettings,
  resolveVideoLibraryPaths,
  sanitizeVideoFilename,
  validateCustomVideoDirectory,
  writeVideoLibrarySettings,
} from '../native/video-library-settings';
import { VideoImportService } from '../native/video-import-service';
import { readClipboardFiles } from '../native/clipboard-files';

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-vlib-test-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('resolveVideoLibraryPaths uses default store when unconfigured and custom store with history when set', async () => {
  await withTempDir(async root => {
    const userData = path.join(root, 'profile');
    const customA = path.join(root, 'VideosA');
    const customB = path.join(root, 'VideosB');
    await fs.mkdir(userData, { recursive: true });

    const initial = resolveVideoLibraryPaths(userData);
    assert.equal(initial.info.isCustom, false);
    assert.equal(initial.storeDirectory, defaultVideoStoreDirectory(userData));
    assert.equal(initial.info.directory, defaultVideoDisplayDirectory(userData));
    assert.equal(initial.exportDirectory, defaultVideoDisplayDirectory(userData));
    assert.deepEqual(initial.historicalStoreDirectories, []);

    const validatedA = await validateCustomVideoDirectory(customA, userData);
    assert.equal(validatedA, customA);
    assert.equal(existsSync(path.join(customA, CUSTOM_LIBRARY_SUBDIR)), true);

    writeVideoLibrarySettings(userData, {
      schema: 1,
      customDirectory: validatedA,
      history: [defaultVideoStoreDirectory(userData)],
    });
    const afterA = resolveVideoLibraryPaths(userData, readVideoLibrarySettings(userData));
    assert.equal(afterA.info.isCustom, true);
    assert.equal(afterA.info.directory, customA);
    assert.equal(afterA.storeDirectory, path.join(customA, CUSTOM_LIBRARY_SUBDIR));
    assert.equal(afterA.exportDirectory, customA);
    assert.deepEqual(afterA.historicalStoreDirectories, [defaultVideoStoreDirectory(userData)]);

    const validatedB = await validateCustomVideoDirectory(customB, userData);
    writeVideoLibrarySettings(userData, {
      schema: 1,
      customDirectory: validatedB,
      history: [defaultVideoStoreDirectory(userData), afterA.storeDirectory],
    });
    const afterB = resolveVideoLibraryPaths(userData, readVideoLibrarySettings(userData));
    assert.equal(afterB.info.directory, customB);
    assert.deepEqual(new Set(afterB.historicalStoreDirectories), new Set([
      defaultVideoStoreDirectory(userData),
      path.join(customA, CUSTOM_LIBRARY_SUBDIR),
    ]));
  });
});

test('validateCustomVideoDirectory rejects root, canvas directory, and internal library directory', async () => {
  await withTempDir(async root => {
    const userData = path.join(root, 'profile');
    const boardDir = path.join(root, 'my-board');
    await fs.mkdir(boardDir, { recursive: true });
    await fs.writeFile(path.join(boardDir, 'canvas.field.json'), '{}', 'utf8');

    await assert.rejects(() => validateCustomVideoDirectory(path.parse(root).root, userData), /磁盘根目录/);
    await assert.rejects(() => validateCustomVideoDirectory(boardDir, userData), /画布独立存储目录/);
    await assert.rejects(() => validateCustomVideoDirectory(path.join(defaultVideoStoreDirectory(userData), 'media'), userData), /默认内置素材库/);
  });
});

test('exportReadableVideoFile creates readable title links, reuses identical inodes, and numbers collisions', async () => {
  await withTempDir(async root => {
    const mediaDir = path.join(root, 'store', 'media');
    const exportDir = path.join(root, 'MyVideos');
    await fs.mkdir(mediaDir, { recursive: true });

    const src1 = path.join(mediaDir, 'aaaa.mp4');
    const src2 = path.join(mediaDir, 'bbbb.mp4');
    await fs.writeFile(src1, 'video-bytes-1', 'utf8');
    await fs.writeFile(src2, 'video-bytes-2', 'utf8');

    assert.equal(sanitizeVideoFilename('怒刷100部:短剧/流量*密码?'), '怒刷100部 短剧 流量 密码');

    const out1 = await exportReadableVideoFile(src1, exportDir, '怒刷100部:短剧/流量*密码?');
    assert.equal(path.basename(out1), '怒刷100部 短剧 流量 密码.mp4');
    assert.equal(await fs.readFile(out1, 'utf8'), 'video-bytes-1');

    // Re-exporting the exact same source file does not create a duplicate "(2)" file
    const out1Repeat = await exportReadableVideoFile(src1, exportDir, '怒刷100部:短剧/流量*密码?');
    assert.equal(out1Repeat, out1);

    // Exporting a different source file with the same title appends " (2)"
    const out2 = await exportReadableVideoFile(src2, exportDir, '怒刷100部:短剧/流量*密码?');
    assert.equal(path.basename(out2), '怒刷100部 短剧 流量 密码 (2).mp4');
    assert.equal(await fs.readFile(out2, 'utf8'), 'video-bytes-2');
  });
});

test('local video import and clipboard video paste allow files larger than 64 MB without size limits', async () => {
  await withTempDir(async root => {
    const bigVideo = path.join(root, '超长4K素材.mp4');
    const handle = await fs.open(bigVideo, 'w');
    await handle.truncate(70 * 1024 * 1024);
    await handle.close();

    // 1. Clipboard video paste > 64 MB succeeds and carries native path without buffering 70 MB in memory
    const fileUrl = `file://${encodeURI(bigVideo)}`;
    const pasted = await readClipboardFiles({
      async read() {
        return [{
          types: ['text/uri-list'],
          async getType() { return new Blob([fileUrl], { type: 'text/uri-list' }); },
        }];
      },
      readText: () => '',
    });
    assert.equal(pasted.failures.length, 0);
    assert.equal(pasted.files.length, 1);
    assert.equal(pasted.files[0].path, bigVideo);
    assert.equal(pasted.files[0].data.byteLength, 0);

    // 2. VideoImportService.importLocalPath streams arbitrary size video into library + custom exportDirectory
    const storeDir = path.join(root, 'library');
    const exportDir = path.join(root, 'ExportedVideos');
    const service = await VideoImportService.open({
      directory: storeDir,
      exportDirectory: exportDir,
      async importMedia(inputPath, projectDir) {
        const mediaSub = path.join(projectDir, 'media');
        await fs.mkdir(mediaSub, { recursive: true });
        const dest = path.join(mediaSub, 'hash123.mp4');
        await fs.link(inputPath, dest);
        return {
          name: path.basename(inputPath),
          kind: 'video',
          path: 'media/hash123.mp4',
          hash: 'hash123',
          durationMs: 125_000,
          hasAudio: true,
          width: 3840,
          height: 2160,
          thumbnails: [],
        };
      },
    });
    try {
      const card = await service.importLocalPath(bigVideo);
      assert.equal(card.kind, 'video');
      assert.equal(card.title, '超长4K素材');
      assert.equal(card.duration, 125);
      assert.match(String(card.url), /^media:\/\//);
      const exportedStat = await fs.stat(path.join(exportDir, '超长4K素材.mp4'));
      assert.equal(exportedStat.size, 70 * 1024 * 1024);
    } finally {
      await service.close();
    }
  });
});
