import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCommandPaletteResults, scoreQueryMatch, type CommandActionSpec } from '../src/command-palette';
import { estimateScriptStats, parseStoryboardShots, storyboardShotsMarkdown } from '../src/storyboard-tools';
import { newBreakdownRow, videoBreakdownMarkdown, type BreakdownViewRow } from '../src/video-breakdown';
import { formatTimedTranscript, matchTranscriptLines } from '../src/cards/TranscriptCardBody';
import { VideoPlaybackSession, type VideoPlaybackPlayer } from '../src/video-playback';
import { createBoard } from '../src/storage';
import { createNode } from '../src/board-utils';
import type { Workspace } from '../src/model';

test('command palette ranks actions, cards, transcript lines, and boards accurately', () => {
  const board = createBoard('blank');
  board.title = '咖啡拉花教学';
  const video = createNode('video');
  video.data.title = '牛奶打发技巧';
  video.data.duration = 95;

  const transcript = createNode('note');
  transcript.data.title = '牛奶打发技巧 · 逐字稿';
  transcript.data.tags = ['逐字稿'];
  transcript.data.citation = { nodeId: video.id, title: video.data.title };
  transcript.data.transcript = [
    { id: 'l1', start: 2, end: 6, text: '先让蒸汽管贴近液面进气两秒。' },
    { id: 'l2', start: 7, end: 12, text: '温度到六十度时立刻停手。' },
  ];
  board.nodes = [video, transcript];

  const other = createBoard('blank');
  other.title = '相机评测';

  const workspace: Workspace = {
    schema: 1,
    activeBoardId: board.id,
    boards: [board, other],
  };

  const actions: CommandActionSpec[] = [
    { id: 'import-video', title: '导入视频链接', subtitle: '自动下载', keywords: 'import video' },
    { id: 'tidy-canvas', title: '一键整齐排布画布', subtitle: '整理', keywords: 'tidy' },
  ];

  assert.ok(scoreQueryMatch('蒸汽', '先让蒸汽管贴近液面') > 0);
  assert.equal(scoreQueryMatch('抹茶', '先让蒸汽管贴近液面'), 0);

  const transcriptHits = buildCommandPaletteResults({
    query: '六十度',
    workspace,
    board,
    activeSection: 'canvas',
    actions,
  });
  assert.equal(transcriptHits[0]?.payload.kind, 'transcript-line');
  if (transcriptHits[0]?.payload.kind === 'transcript-line') {
    assert.equal(transcriptHits[0].payload.videoId, video.id);
    assert.equal(transcriptHits[0].payload.time, 7);
    assert.equal(transcriptHits[0].badge, '00:07');
  }

  const boardHits = buildCommandPaletteResults({
    query: '相机',
    workspace,
    board,
    activeSection: 'canvas',
    actions,
  });
  assert.ok(boardHits.some(item => item.payload.kind === 'board' && item.payload.boardId === other.id));
});

test('storyboard tools estimate spoken duration, parse tagged shots, and export Markdown', () => {
  const script = `## 镜头 1 · 开场钩子
【画面】窗边特写
【口播】先别急着买灯，往窗边挪半步效果就完全不同。
【字幕】挪半步=免费柔光箱

## 镜头 2 · 实拍对比
【画面】左右分屏对比
【口播】你看左边背光和右边侧逆光的区别。
【BGM/音效】转场叮咚声`;

  const stats = estimateScriptStats(script, 250);
  assert.equal(stats.paragraphs, 2);
  assert.ok(stats.spokenChars > 20 && stats.spokenChars < stats.totalChars);
  assert.ok(stats.estimatedSeconds >= 5 && stats.estimatedSeconds <= 15);

  const shots = parseStoryboardShots(script, 250);
  assert.equal(shots.length, 2);
  assert.equal(shots[0].heading, '镜头 1 · 开场钩子');
  assert.equal(shots[0].visual, '窗边特写');
  assert.equal(shots[0].spoken, '先别急着买灯，往窗边挪半步效果就完全不同。');
  assert.equal(shots[0].subtitle, '挪半步=免费柔光箱');
  assert.equal(shots[1].audio, '转场叮咚声');

  const md = storyboardShotsMarkdown('布光教程', shots);
  assert.match(md, /# 布光教程 · 分镜头脚本/);
  assert.match(md, /\| #1 \| 镜头 1 · 开场钩子 \|/);
  assert.match(md, /音效：转场叮咚声/);
});

test('videoBreakdownMarkdown escapes pipes/newlines and preserves tags and sources', () => {
  const row: BreakdownViewRow = {
    ...newBreakdownRow('r1'),
    key: 'tag:开场',
    captureTag: '开场',
    frames: [{ mediaId: 'm1', sourceTitle: '样片A', timecode: '00:03.12', tag: '开场' }],
    design: '暖色调\n居中构图',
    animation: '推镜头 | 缓出',
    context: '黄金3秒',
  };
  const md = videoBreakdownMarkdown('品牌片', [row]);
  assert.match(md, /# 品牌片 · 镜头分析/);
  assert.match(md, /暖色调<br \/>居中构图/);
  assert.match(md, /推镜头 \\\| 缓出/);
  assert.match(md, /样片A \(00:03\.12\)/);
});

test('transcript search matching and timed clipboard formatting work cleanly', () => {
  const lines = [
    { id: '1', start: 0, end: 4, text: 'Hello World 你好世界' },
    { id: '2', start: 12, end: 16, text: '这里是重点内容' },
    { id: '3', start: 65, end: 70, text: '再次强调重点' },
  ];
  assert.deepEqual(matchTranscriptLines(lines, '重点'), [1, 2]);
  assert.deepEqual(matchTranscriptLines(lines, 'hello'), [0]);
  assert.deepEqual(matchTranscriptLines(lines, '   '), []);
  assert.equal(
    formatTimedTranscript(lines),
    '[00:00] Hello World 你好世界\n[00:12] 这里是重点内容\n[01:05] 再次强调重点',
  );
});

test('VideoPlaybackSession persists, clamps, and live-applies playbackRate', () => {
  const session = new VideoPlaybackSession();
  const player: VideoPlaybackPlayer = {
    currentTime: 0,
    paused: true,
    readyState: 1,
    duration: 60,
    muted: false,
    volume: 1,
    playbackRate: 1,
    play: () => Promise.resolve(),
    pause: () => {},
  };
  assert.equal(session.getPlaybackRate('b:v', 'a1'), 1);
  session.setPlaybackRate('b:v', 'a1', 1.5);
  assert.equal(session.getPlaybackRate('b:v', 'a1'), 1.5);

  session.bind('b:v', 'a1', 'canvas', player);
  assert.equal(player.playbackRate, 1.5);

  session.setPlaybackRate('b:v', 'a1', 10);
  assert.equal(session.getPlaybackRate('b:v', 'a1'), 4);
  assert.equal(player.playbackRate, 4);

  session.setPlaybackRate('b:v', 'a1', 0.05);
  assert.equal(session.getPlaybackRate('b:v', 'a1'), 0.25);
  assert.equal(player.playbackRate, 0.25);
});
