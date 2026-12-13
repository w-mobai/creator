import assert from 'node:assert/strict';
import test from 'node:test';
import { canInterceptSpaceTarget, createSpaceGestureController, SPACE_TAP_MAX_MS } from '../src/app/useGlobalKeys';
import {
  findActiveTranscriptLineIndex,
  findActiveWordIndex,
  interpolateTranscriptLineTime,
  segmentTranscriptLineWords,
  shouldZoomCanvasOnTranscriptWheel,
} from '../src/cards/TranscriptCardBody';
import {
  resolveSpaceVideoAction,
  resolveVideoSeekAction,
  VideoPlaybackSession,
  type VideoPlaybackPlayer,
  type VideoPlayerSurface,
} from '../src/video-playback';

class FakePlayer implements VideoPlaybackPlayer {
  currentTime = 0;
  paused = true;
  ended = false;
  readyState = 1;
  duration = 120;
  muted = false;
  volume = 1;
  playbackRate = 1;
  playCalls = 0;
  pauseCalls = 0;
  onPause?: () => void;
  playResult: () => Promise<void> = () => {
    this.paused = false;
    this.ended = false;
    return Promise.resolve();
  };
  play(): Promise<void> { this.playCalls++; return this.playResult(); }
  pause(): void { this.pauseCalls++; this.paused = true; this.onPause?.(); }
}

function bind(session: VideoPlaybackSession, player: FakePlayer, surface: VideoPlayerSurface, key = 'board:video', fingerprint = 'asset-1') {
  player.onPause = () => session.capture(key, surface, player);
  session.bind(key, fingerprint, surface, player);
}

test('a new session defaults to paused at zero and returns detached snapshots', () => {
  const session = new VideoPlaybackSession();
  const snapshot = session.get('board:video', 'asset-1');
  assert.deepEqual(snapshot, { time: 0, paused: true });
  snapshot.time = 45;
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 0, paused: true });
});

test('playing canvas hands off to inspector and back without stale pause events changing intent', async () => {
  const session = new VideoPlaybackSession();
  const canvas = new FakePlayer();
  session.requestPlay('board:video', 'asset-1', 12);
  bind(session, canvas, 'canvas');
  await Promise.resolve();
  canvas.currentTime = 23;
  session.handoff();
  assert.equal(canvas.paused, true);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 23, paused: false });

  const inspector = new FakePlayer();
  bind(session, inspector, 'inspector');
  await Promise.resolve();
  assert.equal(inspector.currentTime, 23);
  assert.equal(inspector.paused, false);
  canvas.currentTime = 99;
  session.capture('board:video', 'canvas', canvas);
  session.bind('board:video', 'asset-1', 'canvas', null);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 23, paused: false });

  inspector.currentTime = 36;
  session.handoff();
  const returnedCanvas = new FakePlayer();
  bind(session, returnedCanvas, 'canvas');
  assert.equal(inspector.paused, true);
  assert.equal(returnedCanvas.currentTime, 36);
  assert.equal(returnedCanvas.paused, false);
});

test('a user pause survives canvas to inspector to canvas transitions', () => {
  const session = new VideoPlaybackSession();
  const canvas = new FakePlayer();
  bind(session, canvas, 'canvas');
  canvas.currentTime = 41;
  canvas.pause();
  session.handoff();
  const inspector = new FakePlayer();
  bind(session, inspector, 'inspector');
  assert.equal(inspector.currentTime, 41);
  assert.equal(inspector.paused, true);
  assert.equal(inspector.playCalls, 0);
  session.handoff();
  const returnedCanvas = new FakePlayer();
  bind(session, returnedCanvas, 'canvas');
  assert.equal(returnedCanvas.currentTime, 41);
  assert.equal(returnedCanvas.paused, true);
});

test('saving a workbench position keeps a different video playing and restores the new position when opened', () => {
  const session = new VideoPlaybackSession();
  const other = new FakePlayer();
  session.requestPlay('board:other', 'other-asset');
  bind(session, other, 'canvas', 'board:other', 'other-asset');

  session.seekTo('board:video', 'asset-1', 0.02);
  assert.equal(other.paused, false);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 0.02, paused: true });
  const video = new FakePlayer();
  bind(session, video, 'canvas');
  assert.equal(video.currentTime, 0.02);
  assert.equal(video.paused, true);
});

test('muting before the player mounts is applied on first play and can be toggled while playing', () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  session.toggleMuted('board:video', 'asset-1');
  assert.equal(session.getMuted('board:video', 'asset-1'), true);
  assert.equal(session.get('board:video', 'asset-1').paused, true);

  session.requestPlay('board:video', 'asset-1');
  player.playResult = () => {
    assert.equal(player.muted, true);
    player.paused = false;
    return Promise.resolve();
  };
  bind(session, player, 'canvas');
  session.toggleMuted('board:video', 'asset-1');
  assert.equal(player.muted, false);
  assert.equal(player.paused, false);
  assert.equal(player.playCalls, 1);
});

test('muting, volume, and playback rate survive both directions before the next player starts', async () => {
  const session = new VideoPlaybackSession();
  const canvas = new FakePlayer();
  session.requestPlay('board:video', 'asset-1', 13);
  bind(session, canvas, 'canvas');
  await Promise.resolve();
  canvas.muted = true;
  canvas.volume = 0.35;
  canvas.playbackRate = 1.5;
  session.capture('board:video', 'canvas', canvas);
  session.handoff();
  const inspector = new FakePlayer();
  inspector.playResult = () => {
    assert.equal(inspector.muted, true, 'muting must be restored before play');
    assert.equal(inspector.volume, 0.35);
    assert.equal(inspector.playbackRate, 1.5);
    inspector.paused = false;
    return Promise.resolve();
  };
  bind(session, inspector, 'inspector');
  await Promise.resolve();
  session.handoff();
  const returnedCanvas = new FakePlayer();
  returnedCanvas.playResult = () => {
    assert.equal(returnedCanvas.muted, true, 'returning to canvas must not unmute');
    assert.equal(returnedCanvas.volume, 0.35);
    assert.equal(returnedCanvas.playbackRate, 1.5);
    returnedCanvas.paused = false;
    return Promise.resolve();
  };
  bind(session, returnedCanvas, 'canvas');
  assert.equal(returnedCanvas.playCalls, 1);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 13, paused: false });
});

test('unmount captures and releases a playing owner before pausing it', async () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  session.requestPlay('board:video', 'asset-1');
  bind(session, player, 'canvas');
  await Promise.resolve();
  player.currentTime = 18;
  session.bind('board:video', 'asset-1', 'canvas', null);
  player.currentTime = 0;
  session.capture('board:video', 'canvas', player);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 18, paused: false });
  assert.equal(player.paused, true);
});

test('a new asset resets the position and ignores the old asset ref cleanup and events', async () => {
  const session = new VideoPlaybackSession();
  const oldPlayer = new FakePlayer();
  session.requestPlay('board:video', 'asset-1', 44);
  bind(session, oldPlayer, 'canvas');
  await Promise.resolve();
  assert.deepEqual(session.get('board:video', 'asset-2'), { time: 0, paused: true });
  assert.equal(oldPlayer.paused, true);
  const newPlayer = new FakePlayer();
  bind(session, newPlayer, 'canvas', 'board:video', 'asset-2');
  session.bind('board:video', 'asset-1', 'canvas', null);
  session.capture('board:video', 'canvas', oldPlayer);
  newPlayer.currentTime = 8;
  session.capture('board:video', 'canvas', newPlayer);
  assert.deepEqual(session.get('board:video', 'asset-2'), { time: 8, paused: true });
});

test('explicit play resumes saved position and a new time overrides restoration on the same player', async () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  bind(session, player, 'canvas');
  player.currentTime = 29;
  session.capture('board:video', 'canvas', player);
  session.requestPlay('board:video', 'asset-1');
  assert.equal(player.currentTime, 29);
  assert.equal(player.paused, false);
  await Promise.resolve();
  player.currentTime = 33;
  session.requestPlay('board:video', 'asset-1', 7);
  assert.equal(player.currentTime, 7);
  assert.equal(player.paused, false);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 7, paused: false });
  session.restore('board:video', 'canvas', player);
  assert.equal(player.currentTime, 7);
});

test('metadata readiness preserves the requested time and playing state until restoration is possible', () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  player.readyState = 0;
  session.requestPlay('board:video', 'asset-1', 52);
  bind(session, player, 'canvas');
  session.capture('board:video', 'canvas', player);
  assert.equal(player.playCalls, 0);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 52, paused: false });
  player.readyState = 1;
  session.restore('board:video', 'canvas', player);
  assert.equal(player.currentTime, 52);
  assert.equal(player.paused, false);
});

test('a rejected play promise is handled and reports the actual paused state', async () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  player.playResult = () => Promise.reject(new Error('Autoplay denied'));
  session.requestPlay('board:video', 'asset-1', 11);
  bind(session, player, 'canvas');
  await Promise.resolve();
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 11, paused: true });
});

test('a play promise finishing after handoff cannot restart or rewrite the old player', async () => {
  const session = new VideoPlaybackSession();
  const oldPlayer = new FakePlayer();
  let finishPlay!: () => void;
  oldPlayer.playResult = () => new Promise(resolve => { finishPlay = () => { oldPlayer.paused = false; resolve(); }; });
  session.requestPlay('board:video', 'asset-1', 17);
  bind(session, oldPlayer, 'canvas');
  session.handoff();
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 17, paused: false });
  const nextPlayer = new FakePlayer();
  bind(session, nextPlayer, 'inspector');
  finishPlay();
  await Promise.resolve();
  assert.equal(oldPlayer.paused, true);
  assert.equal(nextPlayer.paused, false);
  session.capture('board:video', 'canvas', oldPlayer);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 17, paused: false });
});

test('stop saves time, explicitly pauses, and releases the owner', async () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  session.requestPlay('board:video', 'asset-1', 12);
  bind(session, player, 'canvas');
  await Promise.resolve();
  player.currentTime = 39;
  session.stop();
  assert.equal(player.paused, true);
  player.currentTime = 2;
  player.paused = false;
  session.capture('board:video', 'canvas', player);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 39, paused: true });
});

test('binding or requesting another node leaves at most one owner and preserves separate positions', async () => {
  const session = new VideoPlaybackSession();
  const first = new FakePlayer();
  session.requestPlay('board:first', 'asset-1', 15);
  bind(session, first, 'canvas', 'board:first');
  await Promise.resolve();
  first.currentTime = 22;
  session.requestPlay('board:second', 'asset-2', 5);
  assert.equal(first.paused, true);
  const second = new FakePlayer();
  bind(session, second, 'inspector', 'board:second', 'asset-2');
  await Promise.resolve();
  second.currentTime = 9;
  bind(session, first, 'canvas', 'board:first');
  assert.equal(second.paused, true);
  assert.equal(first.paused, false);
  assert.equal(first.currentTime, 22);
  session.capture('board:second', 'inspector', second);
  assert.deepEqual(session.get('board:second', 'asset-2'), { time: 9, paused: false });
  first.currentTime = 25;
  session.bind('board:first', 'asset-1', 'canvas', first);
  assert.equal(first.currentTime, 25, 'rebinding the same owner must not rewind from old memory');
});

test('FV-M4: a hand-off nobody picks up settles paused; the surface that renders right away keeps playing', async () => {
  const pending: (() => void)[] = [];
  const session = new VideoPlaybackSession(run => { pending.push(run); });
  const inspector = new FakePlayer();
  session.requestPlay('board:video', 'asset-1', 44);
  bind(session, inspector, 'inspector');
  await Promise.resolve();
  inspector.currentTime = 46;
  // Closing the watch page hands the film to its card, which binds in the same update and keeps playing.
  session.handoff();
  const card = new FakePlayer();
  bind(session, card, 'canvas');
  await Promise.resolve();
  pending.splice(0).forEach(run => run());
  assert.equal(card.paused, false);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 46, paused: false });

  // The card scrolls out of view and unmounts: once settled, the film is paused at its position.
  card.currentTime = 47.5;
  session.bind('board:video', 'asset-1', 'canvas', null);
  pending.splice(0).forEach(run => run());
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 47.5, paused: true });
  // Coming back into view restores the frame without playing, with or without sound.
  const remounted = new FakePlayer();
  bind(session, remounted, 'canvas');
  assert.equal(remounted.currentTime, 47.5);
  assert.equal(remounted.paused, true);
  assert.equal(remounted.playCalls, 0);

  // A ref change re-binding before the settle keeps playing.
  session.requestPlay('board:video', 'asset-1');
  await Promise.resolve();
  session.bind('board:video', 'asset-1', 'canvas', null);
  bind(session, remounted, 'canvas');
  pending.splice(0).forEach(run => run());
  assert.equal(remounted.paused, false);

  // A hand-off to a card that is not on the canvas settles paused too; stop() pauses a film still in transit.
  session.handoff();
  pending.splice(0).forEach(run => run());
  assert.equal(session.get('board:video', 'asset-1').paused, true);
  session.requestPlay('board:video', 'asset-1');
  const again = new FakePlayer();
  bind(session, again, 'canvas');
  await Promise.resolve();
  session.handoff();
  session.stop();
  assert.equal(session.get('board:video', 'asset-1').paused, true);
});

test('an explicit play request waits for its player beyond the settle', () => {
  const pending: (() => void)[] = [];
  const session = new VideoPlaybackSession(run => { pending.push(run); });
  const first = new FakePlayer();
  session.requestPlay('board:first', 'asset-1', 3);
  bind(session, first, 'canvas', 'board:first');
  session.requestPlay('board:second', 'asset-2', 9);
  pending.splice(0).forEach(run => run());
  assert.deepEqual(session.get('board:second', 'asset-2'), { time: 9, paused: false }, 'the requested film still plays when its player binds late');
  assert.equal(session.get('board:first', 'asset-1').paused, true, 'the film it replaced does not resume by itself later');
});

test('play pressed before the metadata arrives keeps playing when the session restores the player', () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  player.readyState = 0;
  bind(session, player, 'inspector');
  player.paused = false; // the native control started it before loadedmetadata
  player.readyState = 1;
  session.restore('board:video', 'inspector', player);
  assert.equal(player.pauseCalls, 0, 'the saved pause does not interrupt the pending play()');
  assert.equal(player.paused, false);
  assert.equal(session.get('board:video', 'asset-1').paused, false);
});

test('a film handed to a watch page that is still loading keeps playing once the page binds', async () => {
  const pending: (() => void)[] = [];
  const session = new VideoPlaybackSession(run => { pending.push(run); });
  const card = new FakePlayer();
  session.requestPlay('board:video', 'asset-1', 8);
  bind(session, card, 'canvas');
  await Promise.resolve();
  session.handoff();
  session.expect('board:video');
  pending.splice(0).forEach(run => run());
  const inspector = new FakePlayer();
  bind(session, inspector, 'inspector');
  assert.equal(inspector.paused, false);
  assert.equal(inspector.currentTime, 8);
});

test('CORE-09: opening at the current position does not seek, so the poster stays until the first play', () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  let seeks = 0;
  let time = 0;
  Object.defineProperty(player, 'currentTime', { get: () => time, set: value => { seeks++; time = value; } });
  bind(session, player, 'inspector');
  session.restore('board:video', 'inspector', player);
  assert.equal(seeks, 0, 'no seek to 0 when already at 0');
  session.requestPlay('board:video', 'asset-1', 28);
  session.restore('board:video', 'inspector', player);
  assert.equal(time, 28, 'a real position change still seeks');
});

test('pause() holds the current frame while keeping the mounted player bound for seek and resume', async () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  session.requestPlay('board:video', 'asset-1', 14);
  bind(session, player, 'canvas');
  await Promise.resolve();
  assert.equal(session.isPlaying('board:video', 'asset-1'), true);

  player.currentTime = 31.5;
  assert.equal(session.pause(), true);
  assert.equal(player.paused, true);
  assert.equal(session.isPlaying('board:video', 'asset-1'), false);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 31.5, paused: true });

  // Owner remains bound: slider seeks while paused still update saved playback position.
  player.currentTime = 42;
  session.capture('board:video', 'canvas', player);
  assert.deepEqual(session.get('board:video', 'asset-1'), { time: 42, paused: true });

  // Resuming via Space plays from the paused frame, and ended films restart from 0.
  session.requestPlay('board:video', 'asset-1');
  await Promise.resolve();
  assert.equal(player.currentTime, 42);
  assert.equal(player.paused, false);

  player.currentTime = 120;
  player.paused = true;
  player.ended = true;
  session.capture('board:video', 'canvas', player);
  session.requestPlay('board:video', 'asset-1');
  assert.equal(player.currentTime, 0);
  assert.equal(player.paused, false);
});

test('resolveSpaceVideoAction follows hover-first, strict-play, and global-pause rules', () => {
  const videos = new Set(['vid-a', 'vid-b']);
  const isPlayableVideo = (id: string) => videos.has(id);

  // Single video selected: toggles play <-> pause
  assert.deepEqual(
    resolveSpaceVideoAction({ selectedIds: ['vid-a'], isPlayableVideo, activeVideoId: null, isActivePlaying: false }),
    { type: 'play', id: 'vid-a' },
  );
  assert.deepEqual(
    resolveSpaceVideoAction({ selectedIds: ['vid-a'], isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: true }),
    { type: 'pause' },
  );
  assert.deepEqual(
    resolveSpaceVideoAction({ selectedIds: ['vid-a'], isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: false }),
    { type: 'play', id: 'vid-a' },
  );

  // Video A playing while Video B selected: switches to Video B
  assert.deepEqual(
    resolveSpaceVideoAction({ selectedIds: ['vid-b'], isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: true }),
    { type: 'play', id: 'vid-b' },
  );

  // Video A playing while empty canvas / note / multi-selection active: pauses A, then second press does nothing
  for (const selectedIds of [[], ['note-1'], ['vid-a', 'vid-b']]) {
    assert.deepEqual(
      resolveSpaceVideoAction({ selectedIds, isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: true }),
      { type: 'pause' },
    );
    assert.deepEqual(
      resolveSpaceVideoAction({ selectedIds, isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: false }),
      { type: 'none' },
    );
  }

  // Pointer hover takes priority: hovering Video B switches directly to B even if A is playing or selected,
  // hovering playing Video A pauses A, and hovering a non-video falls back to selection / global pause.
  assert.deepEqual(
    resolveSpaceVideoAction({ hoveredId: 'vid-b', selectedIds: ['vid-a'], isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: true }),
    { type: 'play', id: 'vid-b' },
  );
  assert.deepEqual(
    resolveSpaceVideoAction({ hoveredId: 'vid-a', selectedIds: [], isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: true }),
    { type: 'pause' },
  );
  assert.deepEqual(
    resolveSpaceVideoAction({ hoveredId: 'vid-b', selectedIds: [], isPlayableVideo, activeVideoId: null, isActivePlaying: false }),
    { type: 'play', id: 'vid-b' },
  );
  assert.deepEqual(
    resolveSpaceVideoAction({ hoveredId: 'note-1', selectedIds: [], isPlayableVideo, activeVideoId: 'vid-a', isActivePlaying: true }),
    { type: 'pause' },
  );
});

test('createSpaceGestureController switches to Hand instantly on canvas while avoiding flash on hovered video', () => {
  const events: string[] = [];
  let timerFn: (() => void) | null = null;
  const controller = createSpaceGestureController({
    onSpaceCaptureChange: captured => events.push(captured ? 'capture:on' : 'capture:off'),
    onPanCommit: immediate => events.push(immediate ? 'pan:immediate' : 'pan:hold'),
    onPanRelease: () => events.push('pan:release'),
    onTap: () => events.push('tap'),
    scheduleHold: (fn, ms) => {
      assert.equal(ms, SPACE_TAP_MAX_MS);
      timerFn = fn;
      return () => { timerFn = null; };
    },
  });

  // 1a) Empty canvas / non-video (`deferHandVisual = false`): instant Hand at 0ms, quick release still fires tap
  assert.equal(controller.onKeyDown(false, false), true);
  assert.deepEqual(events.splice(0), ['capture:on', 'pan:hold']);
  assert.equal(controller.onKeyUp(), true);
  assert.deepEqual(events.splice(0), ['capture:off', 'pan:release', 'tap']);

  // 1b) Empty canvas held >= 180ms: instant Hand at 0ms, releasing after timer does NOT fire tap
  controller.onKeyDown(false, false);
  timerFn!();
  controller.onKeyUp();
  assert.deepEqual(events.splice(0), ['capture:on', 'pan:hold', 'capture:off', 'pan:release']);

  // 2) Hovering playable video (`deferHandVisual = true`): quick tap has zero pan UI flash
  controller.onKeyDown(false, true);
  controller.onKeyUp();
  assert.deepEqual(events.splice(0), ['capture:on', 'capture:off', 'tap']);

  // 3) Hovering playable video + immediate pointerdown: commits pan synchronously, does NOT fire tap
  controller.onKeyDown(false, true);
  controller.onPointerDown(1);
  controller.onPointerUp(1);
  controller.onKeyUp();
  assert.deepEqual(events.splice(0), ['capture:on', 'pan:immediate', 'capture:off', 'pan:release']);

  // 4) Hovering playable video + holding past 180ms: enters pan mode, releasing does NOT fire tap
  controller.onKeyDown(false, true);
  timerFn!();
  controller.onKeyUp();
  assert.deepEqual(events.splice(0), ['capture:on', 'pan:hold', 'capture:off', 'pan:release']);
});

test('shouldZoomCanvasOnTranscriptWheel passes Cmd/Ctrl wheel to canvas zoom and keeps plain wheel local', () => {
  assert.equal(shouldZoomCanvasOnTranscriptWheel({ metaKey: false, ctrlKey: false }), false);
  assert.equal(shouldZoomCanvasOnTranscriptWheel({ metaKey: true, ctrlKey: false }), true);
  assert.equal(shouldZoomCanvasOnTranscriptWheel({ metaKey: false, ctrlKey: true }), true);
});

test('findActiveTranscriptLineIndex highlights matching speech, bridges short breath pauses, and clears on long silence', () => {
  const lines = [
    { id: 'l1', start: 0, end: 2.5, text: '第一句台词' },
    { id: 'l2', start: 2.8, end: 5.2, text: '第二句台词' },
    { id: 'l3', start: 10.0, end: 13.0, text: '第三句台词' },
  ];

  assert.equal(findActiveTranscriptLineIndex([], 1), -1);
  assert.equal(findActiveTranscriptLineIndex(lines, -1), -1);
  assert.equal(findActiveTranscriptLineIndex(lines, 0), 0);
  assert.equal(findActiveTranscriptLineIndex(lines, 1.4), 0);
  // Short 0.3s breath pause between l1 (2.5s) and l2 (2.8s) holds l1 without flicker
  assert.equal(findActiveTranscriptLineIndex(lines, 2.62), 0);
  // Slight 80ms anticipation and inside l2
  assert.equal(findActiveTranscriptLineIndex(lines, 2.75), 1);
  assert.equal(findActiveTranscriptLineIndex(lines, 4.1), 1);
  // Long silent B-roll between 5.2s and 10.0s clears after 0.8s hold
  assert.equal(findActiveTranscriptLineIndex(lines, 5.6), 1);
  assert.equal(findActiveTranscriptLineIndex(lines, 7.2), -1);
  assert.equal(findActiveTranscriptLineIndex(lines, 11.5), 2);
  assert.equal(findActiveTranscriptLineIndex(lines, 14.0), -1);
});

test('VideoPlaybackSession subscribe and readLive stream real-time playback updates to linked transcript cards', async () => {
  const session = new VideoPlaybackSession();
  const player = new FakePlayer();
  const snapshots: Array<{ time: number; paused: boolean }> = [];
  const unsubscribe = session.subscribe('board:video', snap => snapshots.push(snap));

  session.requestPlay('board:video', 'asset-1', 4);
  bind(session, player, 'canvas');
  await Promise.resolve();

  // Sub-frame live progress before next capture()
  player.currentTime = 4.65;
  assert.deepEqual(session.readLive('board:video', 'asset-1'), { time: 4.65, paused: false });

  // Timeupdate capture notifies subscribers
  player.currentTime = 5.2;
  session.capture('board:video', 'canvas', player);
  assert.deepEqual(snapshots.at(-1), { time: 5.2, paused: false });

  // Pause notifies subscribers
  session.pause();
  assert.deepEqual(snapshots.at(-1), { time: 5.2, paused: true });

  unsubscribe();
  const countBefore = snapshots.length;
  player.currentTime = 9;
  session.capture('board:video', 'canvas', player);
  assert.equal(snapshots.length, countBefore);
});

test('interpolateTranscriptLineTime jumps to line start or interpolates mid-sentence text selection offsets', () => {
  const line = { id: 'l1', start: 10, end: 18, text: '一二三四五六七八九十' }; // 10 chars over 8s
  assert.equal(interpolateTranscriptLineTime(line, 0), 10);
  // Selecting starting at char 5 (halfway -> 14.0s minus 0.15s vocal lead-in = 13.85s)
  assert.equal(interpolateTranscriptLineTime(line, 5), 13.85);
  // Selecting near the very end clamps at end - 0.25s so the last word is still heard
  assert.equal(interpolateTranscriptLineTime(line, 10), 17.75);

  // When WhisperX word-level alignments exist, character offsets jump to the exact word timestamp
  const alignedLine = {
    id: 'l2',
    start: 20,
    end: 24.5,
    text: 'AI生图技巧。',
    words: [
      { word: 'AI', start: 20.0, end: 20.62 },
      { word: '生', start: 20.68, end: 21.05 },
      { word: '图', start: 21.08, end: 21.44 },
      { word: '技', start: 22.12, end: 22.48 },
      { word: '巧。', start: 22.52, end: 23.1 },
    ],
  };
  assert.equal(interpolateTranscriptLineTime(alignedLine, 2), 20.68);
  assert.equal(interpolateTranscriptLineTime(alignedLine, 4), 22.12);

  // Mixed English + Chinese words preserve inter-word spaces and map character offsets accurately
  const mixedLine = {
    id: 'l3',
    start: 30,
    end: 34,
    text: 'Hello world 你好！',
    words: [
      { word: 'Hello', start: 30.0, end: 30.5 },
      { word: 'world', start: 30.65, end: 31.2 },
      { word: '你', start: 31.5, end: 31.9 },
      { word: '好！', start: 31.95, end: 32.6 },
    ],
  };
  const segs = segmentTranscriptLineWords(mixedLine);
  assert.equal(segs.map(s => s.text).join(''), mixedLine.text);
  assert.equal(interpolateTranscriptLineTime(mixedLine, 6), 30.65); // 'w' in 'world'
  assert.equal(interpolateTranscriptLineTime(mixedLine, 12), 31.5); // '你'

  assert.equal(findActiveWordIndex(segs, 29.8), -1);
  assert.equal(findActiveWordIndex(segs, 30.2), 0);
  // Short breath between 'Hello' (30.5) and 'world' (30.65) holds 'Hello' without flicker
  assert.equal(findActiveWordIndex(segs, 30.58), 0);
  assert.equal(findActiveWordIndex(segs, 30.8), 1);
  assert.equal(findActiveWordIndex(segs, 32.2), 3);
  assert.equal(findActiveWordIndex(segs, 33.0), segs.length);
});

test('resolveVideoSeekAction scrubs single selected video with Left/Right and blocks horizontal card nudge', () => {
  const videoIds = new Set(['vid-ready', 'vid-downloading']);
  const playableIds = new Set(['vid-ready']);
  const isVideoCard = (id: string) => videoIds.has(id);
  const isPlayableVideo = (id: string) => playableIds.has(id);

  assert.deepEqual(
    resolveVideoSeekAction({ key: 'ArrowRight', selectedIds: ['vid-ready'], isVideoCard, isPlayableVideo }),
    { type: 'seek', id: 'vid-ready', deltaSeconds: 5 },
  );
  assert.deepEqual(
    resolveVideoSeekAction({ key: 'ArrowLeft', selectedIds: ['vid-ready'], isVideoCard, isPlayableVideo }),
    { type: 'seek', id: 'vid-ready', deltaSeconds: -5 },
  );
  assert.deepEqual(
    resolveVideoSeekAction({ key: 'ArrowRight', shiftKey: true, selectedIds: ['vid-ready'], isVideoCard, isPlayableVideo }),
    { type: 'seek', id: 'vid-ready', deltaSeconds: 10 },
  );
  assert.deepEqual(
    resolveVideoSeekAction({ key: 'ArrowLeft', shiftKey: true, selectedIds: ['vid-ready'], isVideoCard, isPlayableVideo }),
    { type: 'seek', id: 'vid-ready', deltaSeconds: -10 },
  );
  // Downloading / unplayable video still blocks horizontal card nudge
  assert.deepEqual(
    resolveVideoSeekAction({ key: 'ArrowRight', selectedIds: ['vid-downloading'], isVideoCard, isPlayableVideo }),
    { type: 'block' },
  );
  // Non-video, multi-selection, empty selection, or vertical arrows keep normal canvas behavior
  for (const selectedIds of [[], ['note-1'], ['vid-ready', 'note-1']]) {
    assert.deepEqual(
      resolveVideoSeekAction({ key: 'ArrowRight', selectedIds, isVideoCard, isPlayableVideo }),
      { type: 'none' },
    );
  }
  assert.deepEqual(
    resolveVideoSeekAction({ key: 'ArrowUp', selectedIds: ['vid-ready'], isVideoCard, isPlayableVideo }),
    { type: 'none' },
  );
});

test('VideoPlaybackSession.seekBy scrubs playing, paused, and unmounted videos while clamping to [0, duration]', async () => {
  const session = new VideoPlaybackSession();
  const playerA = new FakePlayer();
  playerA.duration = 60;

  // 1) Unmounted video card: scrubbing sets saved time while keeping paused = true
  assert.equal(session.seekBy('board:vid-a', 'asset-a', 5, 60), 5);
  assert.deepEqual(session.get('board:vid-a', 'asset-a'), { time: 5, paused: true });
  bind(session, playerA, 'canvas', 'board:vid-a', 'asset-a');
  assert.equal(playerA.currentTime, 5);
  assert.equal(playerA.paused, true);

  // 2) Mounted paused video: clamps at 0 and duration, remains paused
  assert.equal(session.seekBy('board:vid-a', 'asset-a', -10), 0);
  assert.equal(playerA.currentTime, 0);
  assert.equal(playerA.paused, true);
  assert.equal(session.seekBy('board:vid-a', 'asset-a', 75), 60);
  assert.equal(playerA.currentTime, 60);
  assert.equal(playerA.paused, true);

  // 3) Playing video: seeks live currentTime and keeps playing
  session.requestPlay('board:vid-a', 'asset-a', 20);
  await Promise.resolve();
  playerA.currentTime = 24.3;
  assert.equal(session.seekBy('board:vid-a', 'asset-a', 5), 29.3);
  assert.equal(playerA.currentTime, 29.3);
  assert.equal(playerA.paused, false);

  // 4) Seeking another selected video card cleanly pauses the previously playing video
  assert.equal(session.seekBy('board:vid-b', 'asset-b', 10, 100), 10);
  assert.equal(playerA.paused, true);
  assert.deepEqual(session.get('board:vid-b', 'asset-b'), { time: 10, paused: true });
});
