import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { downloadVideo, normalizeVideoInput, isPublicAddress, downloadErrorMessage } from '../native/download';

test('extracts complete Chinese share text and retains Xiaohongshu security token', () => {
  const input = '发现一个好视频！ https://www.xiaohongshu.com/discovery/item/674051740000000007027a15?xsec_token=abc%2B123%3D&xsec_source=app_share ，复制打开';
  const parsed = normalizeVideoInput(input);
  assert.equal(parsed.platform, '小红书');
  assert.match(parsed.url, /xsec_token=abc%2B123%3D/);
  assert.match(parsed.url, /\/explore\/674051740000000007027a15/);
  assert.equal(parsed.originalText, input);
  assert.equal(parsed.key, '小红书:674051740000000007027a15');
});

test('normalizes platform short links, Bilibili pages, and X/Twitter video links', () => {
  assert.equal(normalizeVideoInput('6.66 分享 https://v.douyin.com/AbCdEF/ 复制打开').platform, '抖音');
  assert.equal(normalizeVideoInput('http://xhslink.com/o/AbCdEF').platform, '小红书');
  assert.equal(normalizeVideoInput('https://b23.tv/AbCdEF').platform, 'B站');
  assert.equal(normalizeVideoInput('https://www.bilibili.com/video/BV1bK411W797?p=2&share_source=copy').key, 'B站:BV1bK411W797:p2');
  assert.notEqual(normalizeVideoInput('https://www.bilibili.com/video/BV1bK411W797?p=2').key, normalizeVideoInput('https://www.bilibili.com/video/BV1bK411W797?p=3').key);
  assert.equal(normalizeVideoInput('https://www.douyin.com/?modal_id=6963263655114722595').url, 'https://www.douyin.com/video/6963263655114722595');
  const xParsed = normalizeVideoInput('原文 https://twitter.com/akokoi1/status/2104200939095904322/video/2?s=20&t=tracking#hash 。');
  assert.equal(xParsed.platform, 'X');
  assert.equal(xParsed.url, 'https://x.com/akokoi1/status/2104200939095904322/video/2');
  assert.equal(xParsed.key, 'X:2104200939095904322:video:2');
});

test('rejects private network, credentials, hostname spoofing, image/article routes, multiple links and shell text', () => {
  for (const input of [
    'https://127.0.0.1/video.mp4',
    'https://10.0.0.1/x.mp4',
    'http://[::1]/x.mp4',
    'http://2130706433/x.mp4',
    'https://a:b@www.bilibili.com/video/BV1bK411W797',
    'https://bilibili.com.evil.test/video/BV1bK411W797',
    'https://x.com.evil.example/akokoi1/status/2104200939095904322',
    'https://evil.x.com/akokoi1/status/2104200939095904322',
    'https://x.com/i/article/2104200939095904322',
    'https://x.com/akokoi1/status/2104200939095904322/photo/1',
    'https://www.bilibili.com:3000/video/BV1bK411W797',
    '--exec rm',
    'https://b23.tv/a https://b23.tv/b',
  ]) assert.throws(() => normalizeVideoInput(input), input);
  for (const address of ['127.0.0.1', '10.1.2.3', '192.168.2.1', '172.18.0.1', '169.254.169.254', '100.64.0.1', '198.18.0.1', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('1.1.1.1'), true);
});

test('requires Downie 4 and formats actionable Downie-only error messages', async () => {
  assert.match(downloadErrorMessage(new Error('未检测到 Downie 4。请先在 Mac 上安装 Downie 4 后再下载视频链接。'), '抖音'), /Downie 4/);
  assert.match(downloadErrorMessage(new Error('该链接是图文内容，仅支持导入视频。'), '小红书'), /图文内容.*仅支持导入视频/);
  assert.match(downloadErrorMessage(new Error('spawn ffprobe ENOENT'), '抖音'), /Downie 4.*FFmpeg/);
  assert.equal(normalizeVideoInput('https://cdn.example.org/clip.mp4?signature=123').platform, '视频直链');
  assert.equal(normalizeVideoInput('https://cdn.example.org/stream/playlist.m3u8?token=1').platform, '视频直链');
  assert.equal(normalizeVideoInput('https://www.kuaishou.com/short-video/3xabcdef').platform, '快手');
  assert.equal(normalizeVideoInput('https://weibo.com/tv/show/1034:123456').platform, '微博');
  assert.equal(normalizeVideoInput('https://www.tiktok.com/@user/video/7123456789').platform, 'TikTok');
  assert.equal(normalizeVideoInput('https://vimeo.com/123456789').platform, 'Vimeo');
  assert.equal(normalizeVideoInput('https://www.ted.com/talks/sample_talk').platform, '网页视频');

  const dir = await mkdtemp(path.join(tmpdir(), 'field-downie-only-'));
  try {
    await assert.rejects(
      downloadVideo('https://www.bilibili.com/video/BV1bK411W797', dir, { detectDownie: () => null }),
      /未检测到 Downie 4/,
    );
    await writeFile(path.join(dir, 'dummy.txt'), 'ok');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
