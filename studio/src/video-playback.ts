export type VideoPlayerSurface = 'canvas' | 'inspector';
export type VideoPlaybackSnapshot = { time: number; paused: boolean };
export type VideoPlaybackPlayer = Pick<HTMLVideoElement,
  'currentTime' | 'paused' | 'readyState' | 'duration' | 'muted' | 'volume' | 'playbackRate' | 'play' | 'pause'>;

type SavedPlayback = VideoPlaybackSnapshot & { fingerprint: string; muted: boolean; volume: number; playbackRate: number };
type PlaybackOwner = {
  key: string;
  fingerprint: string;
  surface: VideoPlayerSurface;
  player: VideoPlaybackPlayer;
  restored: boolean;
  applying: boolean;
  playPending: boolean;
};

/** Runs a callback once the surfaces have re-rendered after a hand-off (the app passes a short timer). */
export type PlaybackScheduler = (run: () => void) => void;

/** Playback state lives only for this app session, separately from board data. */
export class VideoPlaybackSession {
  private readonly saved = new Map<string, SavedPlayback>();
  private owner: PlaybackOwner | undefined;
  /** Films released while playing (a hand-off or an unmount) whose intent waits for the next surface to bind. */
  private readonly inTransit = new Set<string>();
  private readonly listeners = new Map<string, Set<(snapshot: VideoPlaybackSnapshot) => void>>();

  constructor(private readonly schedule?: PlaybackScheduler) {}

  get(key: string, fingerprint: string): VideoPlaybackSnapshot {
    const state = this.state(key, fingerprint);
    return { time: state.time, paused: state.paused };
  }

  getMuted(key: string, fingerprint: string): boolean {
    return this.state(key, fingerprint).muted;
  }

  getPlaybackRate(key: string, fingerprint: string): number {
    return this.state(key, fingerprint).playbackRate;
  }

  setPlaybackRate(key: string, fingerprint: string, rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const clamped = Math.max(0.25, Math.min(4, Math.round(rate * 100) / 100));
    const state = this.state(key, fingerprint);
    state.playbackRate = clamped;
    if (this.owner?.key === key && this.owner.fingerprint === fingerprint) {
      this.owner.player.playbackRate = clamped;
    }
    this.emit(key);
  }

  toggleMuted(key: string, fingerprint: string): void {
    const state = this.state(key, fingerprint);
    state.muted = !state.muted;
    if (this.owner?.key === key && this.owner.fingerprint === fingerprint) {
      this.owner.player.muted = state.muted;
    }
    this.emit(key);
  }

  /** Reads sub-frame live playback time from the active bound player without mutating saved snapshot semantics. */
  readLive(key: string, fingerprint: string): VideoPlaybackSnapshot {
    const state = this.state(key, fingerprint);
    if (this.owner?.key === key && this.owner.fingerprint === fingerprint && this.owner.restored && !this.owner.applying) {
      const time = Number.isFinite(this.owner.player.currentTime) && this.owner.player.currentTime >= 0
        ? this.owner.player.currentTime
        : state.time;
      const paused = !this.owner.playPending && this.owner.player.paused;
      return { time, paused };
    }
    return { time: state.time, paused: state.paused };
  }

  subscribe(key: string, listener: (snapshot: VideoPlaybackSnapshot) => void): () => void {
    let group = this.listeners.get(key);
    if (!group) {
      group = new Set();
      this.listeners.set(key, group);
    }
    group.add(listener);
    return () => {
      const current = this.listeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (!current.size) this.listeners.delete(key);
    };
  }

  private emit(key: string): void {
    const subs = this.listeners.get(key);
    if (!subs?.size) return;
    const state = this.saved.get(key);
    const snapshot: VideoPlaybackSnapshot = state ? { time: state.time, paused: state.paused } : { time: 0, paused: true };
    for (const listener of subs) listener(snapshot);
  }

  /** Capture before pausing: pause events from the released player are stale. */
  handoff(): void {
    const owner = this.owner;
    if (!owner) return;
    this.capture(owner.key, owner.surface, owner.player);
    this.owner = undefined;
    owner.player.pause();
    if (this.saved.get(owner.key)?.paused !== false) {
      this.emit(owner.key);
      return;
    }
    if (!this.inTransit.size) this.schedule?.(() => this.settle());
    this.inTransit.add(owner.key);
    this.emit(owner.key);
  }

  /** The next surface for this film is certain to mount (the watch page is opening, however long its module takes). */
  expect(key: string): void {
    this.inTransit.delete(key);
  }

  /**
   * A playing film handed off is picked up by the surface that renders right after it (closing the watch page
   * hands it to its card). One nobody picked up — the card is off the canvas, or it just scrolled out of view and
   * unmounted — stays paused at its position: a card that comes back later shows that frame and never starts by
   * itself, with or without sound (FV-M4, K9-15).
   */
  settle(): void {
    const settledKeys: string[] = [];
    for (const key of this.inTransit) {
      const state = this.saved.get(key);
      if (state && this.owner?.key !== key) {
        state.paused = true;
        settledKeys.push(key);
      }
    }
    this.inTransit.clear();
    for (const key of settledKeys) this.emit(key);
  }

  bind(key: string, fingerprint: string, surface: VideoPlayerSurface, player: VideoPlaybackPlayer | null): void {
    // A late unmount from an old asset must not invalidate the new asset's state.
    if (!player) {
      if (this.owner?.key === key && this.owner.fingerprint === fingerprint && this.owner.surface === surface) this.handoff();
      return;
    }
    this.state(key, fingerprint);
    this.inTransit.delete(key);
    if (this.owns(key, surface, player) && this.owner!.fingerprint === fingerprint) {
      if (!this.owner!.restored) this.restore(key, surface, player);
      return;
    }
    this.handoff();
    this.owner = { key, fingerprint, surface, player, restored: false, applying: false, playPending: false };
    this.restore(key, surface, player);
  }

  /** Forward media events here; only the currently bound player can save them. */
  capture(key: string, surface: VideoPlayerSurface, player: VideoPlaybackPlayer): void {
    if (!this.owns(key, surface, player)) return;
    const owner = this.owner!;
    if (!owner.restored || owner.applying) return;
    const state = this.saved.get(key)!;
    if (Number.isFinite(player.currentTime) && player.currentTime >= 0) state.time = player.currentTime;
    state.muted = player.muted;
    if (Number.isFinite(player.volume) && player.volume >= 0 && player.volume <= 1) state.volume = player.volume;
    if (Number.isFinite(player.playbackRate) && player.playbackRate > 0) state.playbackRate = player.playbackRate;
    // play() may still be waiting for data when handoff or a queued pause occurs.
    if (!owner.playPending || !player.paused) state.paused = player.paused;
    this.emit(key);
  }

  /** Call again on loadedmetadata when bind happened before metadata was ready. */
  restore(key: string, surface: VideoPlayerSurface, player: VideoPlaybackPlayer): void {
    if (!this.owns(key, surface, player) || player.readyState < 1) return;
    const owner = this.owner!;
    const state = this.saved.get(key)!;
    // Play pressed before the metadata arrived is the person's intent; the saved pause must not stop it.
    if (!owner.restored && !player.paused) state.paused = false;
    owner.applying = true;
    try {
      // Apply audio settings before play so surface changes cannot briefly unmute.
      player.muted = state.muted;
      player.volume = state.volume;
      player.playbackRate = state.playbackRate;
      const time = Number.isFinite(player.duration) && player.duration >= 0
        ? Math.min(state.time, player.duration) : state.time;
      // CORE-09: assigning the same position (opening at 0) makes the browser drop the poster for frame 0 — often black.
      // Keep the poster at the same position while preserving moves as short as one video frame.
      if (!Number.isFinite(player.currentTime) || Math.abs(player.currentTime - time) >= .001) player.currentTime = time;
      state.time = time;
      owner.restored = true;
      if (state.paused) {
        owner.playPending = false;
        player.pause();
      } else {
        owner.playPending = true;
        // Rejections (including autoplay denial and an interrupted load) stay local.
        void Promise.resolve(player.play()).then(() => {
          if (this.owner === owner) {
            owner.playPending = false;
            this.emit(key);
          } else if (this.owner?.player !== player) player.pause();
        }, () => {
          if (this.owner !== owner) return;
          owner.playPending = false;
          state.paused = player.paused;
          this.emit(key);
        });
      }
    } catch {
      // A source can change between loadedmetadata and assigning currentTime.
      // Leave the intended state intact for the next metadata event.
      owner.playPending = false;
      if (owner.restored) state.paused = player.paused;
    } finally {
      owner.applying = false;
    }
    this.emit(key);
  }

  requestPlay(key: string, fingerprint: string, time?: number): void {
    const previous = this.owner;
    this.handoff();
    const state = this.state(key, fingerprint);
    if (time !== undefined && Number.isFinite(time)) state.time = Math.max(0, time);
    else if (previous?.key === key && previous.fingerprint === fingerprint && 'ended' in previous.player && Boolean((previous.player as HTMLVideoElement).ended)) {
      state.time = 0;
    }
    state.paused = false;
    // An explicit play waits for its player however long the media takes to load.
    this.inTransit.delete(key);
    // Seeking an already visible player need not wait for another React ref call.
    if (previous?.key === key && previous.fingerprint === fingerprint) {
      this.bind(key, fingerprint, previous.surface, previous.player);
    }
    this.emit(key);
  }

  /** True when the given key (or any film when omitted) is actively playing or pending play. */
  isPlaying(key?: string, fingerprint?: string): boolean {
    if (key !== undefined) {
      if (this.owner?.key === key && (!fingerprint || this.owner.fingerprint === fingerprint)) {
        return !this.owner.player.paused || this.owner.playPending;
      }
      if (this.inTransit.has(key)) return this.saved.get(key)?.paused === false;
      const saved = this.saved.get(key);
      return !!saved && (!fingerprint || saved.fingerprint === fingerprint) && !saved.paused;
    }
    if (this.owner && (!this.owner.player.paused || this.owner.playPending)) return true;
    for (const transitKey of this.inTransit) {
      if (this.saved.get(transitKey)?.paused === false) return true;
    }
    for (const state of this.saved.values()) {
      if (!state.paused) return true;
    }
    return false;
  }

  /** Pause in place on the current frame while keeping the mounted player bound to this session. */
  pause(): boolean {
    let pausedAny = false;
    const owner = this.owner;
    const touchedKeys = new Set<string>();
    if (owner) {
      this.capture(owner.key, owner.surface, owner.player);
      const state = this.saved.get(owner.key)!;
      if (!state.paused || !owner.player.paused || owner.playPending) pausedAny = true;
      state.paused = true;
      owner.playPending = false;
      owner.player.pause();
      touchedKeys.add(owner.key);
    }
    for (const key of this.inTransit) {
      const state = this.saved.get(key);
      if (state && !state.paused) {
        state.paused = true;
        pausedAny = true;
        touchedKeys.add(key);
      }
    }
    this.inTransit.clear();
    if (!owner) {
      for (const [key, state] of this.saved.entries()) {
        if (!state.paused) {
          state.paused = true;
          pausedAny = true;
          touchedKeys.add(key);
        }
      }
    }
    for (const key of touchedKeys) this.emit(key);
    return pausedAny;
  }

  /**
   * Relative seek (e.g. ArrowLeft / ArrowRight) that preserves current play/pause state,
   * clamps within `[0, duration]`, updates the mounted player immediately if bound, and notifies subscribers.
   */
  seekBy(key: string, fingerprint: string, deltaSeconds: number, fallbackDuration?: number): number {
    if (this.owner && (this.owner.key !== key || this.owner.fingerprint !== fingerprint)) {
      this.handoff();
    }
    const state = this.state(key, fingerprint);
    if (!Number.isFinite(deltaSeconds)) return state.time;
    const activeOwner = this.owner?.key === key && this.owner.fingerprint === fingerprint ? this.owner : undefined;
    const baseTime = activeOwner && activeOwner.restored && !activeOwner.applying
      && Number.isFinite(activeOwner.player.currentTime) && activeOwner.player.currentTime >= 0
      ? activeOwner.player.currentTime
      : state.time;
    return this.seekTo(key, fingerprint, baseTime + deltaSeconds, fallbackDuration);
  }

  /** Set a position without opening playback or changing which card owns the canvas player. */
  seekTo(key: string, fingerprint: string, time: number, fallbackDuration?: number): number {
    const state = this.state(key, fingerprint);
    if (!Number.isFinite(time)) return state.time;
    const activeOwner = this.owner?.key === key && this.owner.fingerprint === fingerprint ? this.owner : undefined;
    const ownerDuration = activeOwner && Number.isFinite(activeOwner.player.duration) && activeOwner.player.duration > 0
      ? activeOwner.player.duration
      : undefined;
    const maxDuration = ownerDuration
      ?? (fallbackDuration !== undefined && Number.isFinite(fallbackDuration) && fallbackDuration > 0 ? fallbackDuration : undefined);
    const unclamped = Math.max(0, time);
    const nextTime = maxDuration !== undefined ? Math.min(unclamped, maxDuration) : unclamped;
    state.time = nextTime;
    if (activeOwner && activeOwner.restored) {
      activeOwner.applying = true;
      try {
        activeOwner.player.currentTime = nextTime;
      } catch {
        // Ignore transient seek errors if media is still opening; state.time holds the target.
      } finally {
        activeOwner.applying = false;
      }
    }
    this.emit(key);
    return nextTime;
  }

  /** Pause whatever plays, including a film still on its way to the next surface. */
  stop(): void {
    const owner = this.owner;
    if (owner) {
      this.capture(owner.key, owner.surface, owner.player);
      this.saved.get(owner.key)!.paused = true;
      this.owner = undefined;
      owner.player.pause();
      this.emit(owner.key);
    }
    this.settle();
  }

  private owns(key: string, surface: VideoPlayerSurface, player: VideoPlaybackPlayer): boolean {
    return this.owner?.key === key && this.owner.surface === surface && this.owner.player === player;
  }

  private state(key: string, fingerprint: string): SavedPlayback {
    let state = this.saved.get(key);
    if (!state || state.fingerprint !== fingerprint) {
      if (this.owner?.key === key) this.handoff();
      state = { fingerprint, time: 0, paused: true, muted: false, volume: 1, playbackRate: 1 };
      this.saved.set(key, state);
    }
    return state;
  }
}

export type SpaceVideoAction =
  | { type: 'play'; id: string }
  | { type: 'pause' }
  | { type: 'none' };

/**
 * Asymmetric Spacebar playback rule with pointer hover priority:
 * - Playable video under pointer -> toggle play / pause-in-place (switching immediately from any other playing video).
 * - Otherwise single playable video selected -> toggle play / pause-in-place.
 * - Otherwise -> pause any currently playing video, never start playback.
 */
export function resolveSpaceVideoAction({
  hoveredId = null,
  selectedIds,
  isPlayableVideo,
  activeVideoId,
  isActivePlaying,
}: {
  hoveredId?: string | null;
  selectedIds: readonly string[];
  isPlayableVideo: (id: string) => boolean;
  activeVideoId: string | null;
  isActivePlaying: boolean;
}): SpaceVideoAction {
  const hoveredVideoId = hoveredId && isPlayableVideo(hoveredId) ? hoveredId : null;
  if (hoveredVideoId) {
    if (activeVideoId === hoveredVideoId && isActivePlaying) return { type: 'pause' };
    return { type: 'play', id: hoveredVideoId };
  }
  const selectedVideoId = selectedIds.length === 1 && isPlayableVideo(selectedIds[0]) ? selectedIds[0] : null;
  if (selectedVideoId) {
    if (activeVideoId === selectedVideoId && isActivePlaying) return { type: 'pause' };
    return { type: 'play', id: selectedVideoId };
  }
  if (activeVideoId && isActivePlaying) return { type: 'pause' };
  return { type: 'none' };
}

export const VIDEO_SEEK_STEP_SECONDS = 5;
export const VIDEO_SEEK_FAST_STEP_SECONDS = 10;

export type VideoSeekAction =
  | { type: 'seek'; id: string; deltaSeconds: number }
  | { type: 'block' }
  | { type: 'none' };

/**
 * When a single video card is selected on the canvas, Left / Right arrow keys scrub its timeline
 * (+/- 5s, or +/- 10s with Shift) instead of nudging the card's X position on the canvas.
 */
export function resolveVideoSeekAction({
  key,
  shiftKey = false,
  selectedIds,
  isVideoCard,
  isPlayableVideo,
}: {
  key: string;
  shiftKey?: boolean;
  selectedIds: readonly string[];
  isVideoCard: (id: string) => boolean;
  isPlayableVideo: (id: string) => boolean;
}): VideoSeekAction {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return { type: 'none' };
  if (selectedIds.length !== 1) return { type: 'none' };
  const id = selectedIds[0];
  if (!isVideoCard(id)) return { type: 'none' };
  if (!isPlayableVideo(id)) return { type: 'block' };
  const step = shiftKey ? VIDEO_SEEK_FAST_STEP_SECONDS : VIDEO_SEEK_STEP_SECONDS;
  return { type: 'seek', id, deltaSeconds: key === 'ArrowLeft' ? -step : step };
}
