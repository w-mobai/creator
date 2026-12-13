import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MEDIA_TOOLS_FILE, clearMediaTools, parseMediaTools, readMediaTools, writeMediaTools } from '../native/media-tools';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'field-media-tools-'));
}

test('saved tool paths stay in the profile and a blank form returns to the default', () => {
  const directory = tempDir();
  try {
    assert.deepEqual(readMediaTools(directory), { ffmpeg: '', ffprobe: '' });
    const saved = writeMediaTools(directory, { ffmpeg: '  /opt/homebrew/bin/ffmpeg  ', ffprobe: '/opt/homebrew/bin/ffprobe' });
    assert.equal(saved.ok, true);
    if (!saved.ok) return;
    assert.equal(saved.settings.ffmpeg, '/opt/homebrew/bin/ffmpeg');
    assert.equal(saved.settings.ffprobe, '/opt/homebrew/bin/ffprobe');
    const file = fs.readFileSync(path.join(directory, MEDIA_TOOLS_FILE), 'utf8');
    assert.match(file, /"version":1/);
    assert.equal(readMediaTools(directory).ffmpeg, '/opt/homebrew/bin/ffmpeg');
    const cleared = clearMediaTools(directory);
    assert.equal(cleared.ok, true);
    assert.equal(fs.existsSync(path.join(directory, MEDIA_TOOLS_FILE)), false);
    const blank = writeMediaTools(directory, { ffmpeg: ' ', ffprobe: '' });
    assert.equal(blank.ok, true);
    assert.equal(fs.existsSync(path.join(directory, MEDIA_TOOLS_FILE)), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('tool paths reject a broken value and ignore an unfamiliar file', () => {
  const directory = tempDir();
  try {
    assert.equal(parseMediaTools({ ffmpeg: 'a\nb' }).ok, false);
    assert.equal(parseMediaTools({ ffmpeg: 'x'.repeat(1001) }).ok, false);
    assert.equal(parseMediaTools(null).ok, false);
    fs.writeFileSync(path.join(directory, MEDIA_TOOLS_FILE), '{');
    assert.deepEqual(readMediaTools(directory), { ffmpeg: '', ffprobe: '' });
    fs.writeFileSync(path.join(directory, MEDIA_TOOLS_FILE), JSON.stringify({ version: 2, ffmpeg: 'elsewhere' }));
    assert.equal(readMediaTools(directory).ffmpeg, '');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
