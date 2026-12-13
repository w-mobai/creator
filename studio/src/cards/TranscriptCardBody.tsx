import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, CircleAlert, Clock, Copy, Crosshair, FileText, LoaderCircle, RotateCcw, Search, X } from 'lucide-react';
import { timecode, type TranscriptLine } from '../model';
import { showToast } from '../shell/Toasts';
import type { CardBodyProps } from './types';

/** Hold Cmd (macOS) or Ctrl / pinch to let wheel events zoom the canvas instead of scrolling the transcript list. */
export function shouldZoomCanvasOnTranscriptWheel(event: Pick<WheelEvent, 'metaKey' | 'ctrlKey'>): boolean {
  return Boolean(event.metaKey || event.ctrlKey);
}

/**
 * Resolves the spoken sentence index matching `time` (seconds):
 * - Direct match inside `[start - 0.08, end)` (preferring the latest started sentence on slight overlap).
 * - Short natural breath pause (`<= 0.8s`) before the next sentence starts keeps the just-spoken line highlighted
 *   so consecutive speech never flickers, while long silent sections cleanly clear the highlight.
 */
export function findActiveTranscriptLineIndex(lines: readonly TranscriptLine[], time: number): number {
  if (!lines.length || !Number.isFinite(time) || time < 0) return -1;
  let directMatch = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (time >= line.start - 0.08 && time < line.end) {
      directMatch = i;
    }
  }
  if (directMatch >= 0) return directMatch;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    if (time >= line.end) {
      const holdUntil = next ? Math.min(next.start, line.end + 0.8) : line.end + 0.35;
      if (time < holdUntil) return i;
    }
  }
  return -1;
}

/** Returns indices of transcript lines matching `query` (case-insensitive). */
export function matchTranscriptLines(lines: readonly TranscriptLine[], query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].text.toLowerCase().includes(q)) matches.push(i);
  }
  return matches;
}

/** Formats transcript lines with `[mm:ss]` prefixes for clipboard export. */
export function formatTimedTranscript(lines: readonly TranscriptLine[]): string {
  return lines.map(line => `[${timecode(line.start)}] ${line.text}`).join('\n');
}

export interface SegmentedTranscriptWord {
  text: string;
  start: number;
  end: number;
}

/**
 * Maps `line.words` onto contiguous slices of `line.text` so joining all `segment.text`
 * reproduces `line.text` 100% identically (preserving spaces between English words and punctuation).
 */
export function segmentTranscriptLineWords(line: TranscriptLine): SegmentedTranscriptWord[] {
  const rawWords = line.words;
  if (!rawWords?.length || !line.text) return [];
  const full = line.text;
  const out: SegmentedTranscriptWord[] = [];
  let cursor = 0;

  for (let i = 0; i < rawWords.length; i++) {
    const item = rawWords[i];
    const token = item.word;
    if (!token) continue;
    const found = full.indexOf(token, cursor);
    if (found < 0) {
      // Fallback if edited text diverged from stored word tokens: cannot safely slice
      return [];
    }
    const sliceEnd = found + token.length;
    const isLast = i === rawWords.length - 1;
    const piece = isLast ? full.slice(cursor) : full.slice(cursor, sliceEnd);
    out.push({
      text: piece,
      start: item.start,
      end: item.end,
    });
    cursor = isLast ? full.length : sliceEnd;
  }

  return out;
}

/**
 * Finds the active word index within a line's segmented words at playback `time` (seconds):
 * - Returns `-1` when `time` is before the first word (`all upcoming`).
 * - Returns `words.length` when `time` has passed the final word (`all spoken`).
 * - Holds the previous word across short intra-sentence micro-gaps so highlight glides smoothly without flicker.
 */
export function findActiveWordIndex(words: readonly Pick<SegmentedTranscriptWord, 'start' | 'end'>[], time: number): number {
  if (!words.length || !Number.isFinite(time)) return -1;
  if (time < words[0].start - 0.04) return -1;
  if (time >= words[words.length - 1].end + 0.04) return words.length;

  let active = -1;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (time >= w.start - 0.04 && time < w.end + 0.04) {
      active = i;
    }
  }
  if (active >= 0) return active;

  for (let i = 0; i < words.length - 1; i++) {
    if (time >= words[i].end && time < words[i + 1].start) {
      return i;
    }
  }
  return words.length - 1;
}

/**
 * Resolves the exact timestamp within a single `TranscriptLine` from a UTF-16 character offset:
 * - Uses WhisperX forced-aligned `line.words` slices directly when present.
 * - Falls back to character-ratio interpolation with a 0.15s vocal onset lead-in when word alignments are absent.
 */
export function interpolateTranscriptLineTime(line: TranscriptLine, charOffset = 0): number {
  const start = Math.max(0, line.start);
  const end = Math.max(start, line.end);
  const textLen = line.text.length;
  if (charOffset <= 0 || textLen <= 0 || end <= start) return start;
  const segments = segmentTranscriptLineWords(line);
  if (segments.length) {
    let cursor = 0;
    for (const seg of segments) {
      const nextCursor = cursor + seg.text.length;
      if (charOffset < nextCursor) {
        return Math.max(start, Math.min(end, Number(Math.max(0, seg.start).toFixed(2))));
      }
      cursor = nextCursor;
    }
    const lastSeg = segments[segments.length - 1];
    return Math.max(start, Math.min(end, Number(Math.max(0, lastSeg.start).toFixed(2))));
  }
  const ratio = Math.max(0, Math.min(1, charOffset / textLen));
  const raw = start + (end - start) * ratio - 0.15;
  const latestStart = Math.max(start, end - 0.25);
  return Math.max(start, Math.min(latestStart, Number(raw.toFixed(2))));
}

function caretCharOffsetInElement(container: HTMLElement, clientX: number, clientY: number): number | null {
  const doc = container.ownerDocument as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  let node: Node | null = null;
  let offset = 0;
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(clientX, clientY);
    if (range && container.contains(range.startContainer)) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (!node) {
    const sel = window.getSelection();
    if (sel && sel.isCollapsed && sel.anchorNode && container.contains(sel.anchorNode)) {
      node = sel.anchorNode;
      offset = sel.anchorOffset;
    }
  }
  if (!node) return null;
  const prefix = doc.createRange();
  prefix.selectNodeContents(container);
  try {
    prefix.setEnd(node, offset);
    return prefix.toString().length;
  } catch {
    return null;
  }
}

function highlightQuery(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const target = q.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let idx = lower.indexOf(target, cursor);
  let key = 0;
  while (idx >= 0) {
    if (idx > cursor) parts.push(text.slice(cursor, idx));
    parts.push(<mark key={key++} className="field-transcript__match">{text.slice(idx, idx + q.length)}</mark>);
    cursor = idx + q.length;
    idx = lower.indexOf(target, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.length ? parts : text;
}

export function TranscriptCardBody({ id, data, board, activate }: CardBodyProps) {
  const [copiedMode, setCopiedMode] = useState<'plain' | 'timed' | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [matchCursor, setMatchCursor] = useState(0);
  const [scrolledAway, setScrolledAway] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cleanupWheelRef = useRef<(() => void) | null>(null);
  const userScrolledUntilRef = useRef(0);

  const attachScroll = useCallback((element: HTMLDivElement | null) => {
    cleanupWheelRef.current?.();
    cleanupWheelRef.current = null;
    scrollRef.current = element;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (shouldZoomCanvasOnTranscriptWheel(event)) return;
      event.stopPropagation();
      userScrolledUntilRef.current = Date.now() + 5000;
      setScrolledAway(true);
    };
    element.addEventListener('wheel', onWheel);
    cleanupWheelRef.current = () => element.removeEventListener('wheel', onWheel);
  }, []);

  const status = data.sourceStatus;
  const isTranscribing = status === 'transcribing';
  const isFailed = status === 'failed' || status === 'cancelled';
  const progress = Number(data.sourceAuthor || 0);
  const hasProgress = Number.isFinite(progress) && progress > 0 && progress < 100;
  const lines = data.transcript ?? [];
  const sourceVideoId = data.citation?.nodeId;
  const hasSourceVideo = !!(sourceVideoId && board.sourceNodeIds.has(sourceVideoId));
  const isSourceActive = Boolean(sourceVideoId && hasSourceVideo && board.activeVideo === sourceVideoId);

  const charCount = useMemo(() => {
    const raw = lines.length ? lines.map(l => l.text).join('') : data.body;
    return raw.replace(/\s+/g, '').length;
  }, [data.body, lines]);

  const matchedIndices = useMemo(() => matchTranscriptLines(lines, searchQuery), [lines, searchQuery]);
  const matchedSet = useMemo(() => new Set(matchedIndices), [matchedIndices]);
  const activeMatchLineIndex = matchedIndices.length ? matchedIndices[matchCursor % matchedIndices.length] : -1;

  useEffect(() => { setMatchCursor(0); }, [searchQuery]);

  const scrollToLine = useCallback((lineIndex: number) => {
    const container = scrollRef.current;
    if (!container || lineIndex < 0) return;
    const lineEl = container.querySelector<HTMLElement>(`[data-line-index="${lineIndex}"]`);
    if (!lineEl) return;
    const targetTop = Math.max(0, lineEl.offsetTop - (container.clientHeight - lineEl.offsetHeight) * 0.38);
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (searchQuery.trim() && activeMatchLineIndex >= 0) {
      userScrolledUntilRef.current = Date.now() + 6000;
      scrollToLine(activeMatchLineIndex);
    }
  }, [activeMatchLineIndex, scrollToLine, searchQuery]);

  const readCurrentPlayback = useCallback(() => {
    if (!sourceVideoId || !hasSourceVideo) return { time: 0, paused: true };
    return board.readLiveVideoPlayback?.(sourceVideoId) ?? board.getVideoPlayback(sourceVideoId);
  }, [board, hasSourceVideo, sourceVideoId]);

  const [playback, setPlayback] = useState<{ time: number; paused: boolean }>(() => readCurrentPlayback());

  useEffect(() => {
    if (!sourceVideoId || !hasSourceVideo) return;
    setPlayback(readCurrentPlayback());
    return board.subscribeVideoPlayback?.(sourceVideoId, snapshot => {
      setPlayback(prev => (
        Math.abs(prev.time - snapshot.time) >= 0.02 || prev.paused !== snapshot.paused ? snapshot : prev
      ));
    });
  }, [board, board.videoPlaybackVersion, hasSourceVideo, isSourceActive, readCurrentPlayback, sourceVideoId]);

  useEffect(() => {
    if (!isSourceActive || playback.paused || !sourceVideoId) return;
    const timer = window.setInterval(() => {
      const live = readCurrentPlayback();
      setPlayback(prev => (
        Math.abs(prev.time - live.time) >= 0.02 || prev.paused !== live.paused ? live : prev
      ));
    }, 45);
    return () => window.clearInterval(timer);
  }, [isSourceActive, playback.paused, readCurrentPlayback, sourceVideoId]);

  const activeLineIndex = isSourceActive ? findActiveTranscriptLineIndex(lines, playback.time) : -1;

  useEffect(() => {
    if (!isSourceActive || activeLineIndex < 0) {
      setScrolledAway(false);
      return;
    }
    if (Date.now() < userScrolledUntilRef.current) return;
    setScrolledAway(false);
    const container = scrollRef.current;
    if (!container) return;
    const lineEl = container.querySelector<HTMLElement>(`[data-line-index="${activeLineIndex}"]`);
    if (!lineEl) return;
    const targetTop = Math.max(0, lineEl.offsetTop - (container.clientHeight - lineEl.offsetHeight) * 0.38);
    if (Math.abs(container.scrollTop - targetTop) > 12) {
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }, [activeLineIndex, isSourceActive]);

  const copyAll = async (mode: 'plain' | 'timed') => {
    const text = mode === 'timed' && lines.length
      ? formatTimedTranscript(lines)
      : (lines.length ? lines.map(item => item.text).join('\n') : data.body).trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      showToast(mode === 'timed' ? '已复制带时间码逐字稿' : '已复制逐字稿全文', { tone: 'success', duration: 1800 });
      window.setTimeout(() => setCopiedMode(current => current === mode ? null : current), 1600);
    } catch {
      showToast('复制失败，请手动选中文字复制');
    }
  };

  const jumpFromPointer = (line: TranscriptLine, target: EventTarget | null, container: HTMLElement, clientX: number, clientY: number) => {
    if (!sourceVideoId || !hasSourceVideo) return;
    const wordEl = (target as Element | null)?.closest?.<HTMLElement>('[data-word-start]');
    let targetTime = line.start;
    if (wordEl?.dataset.wordStart !== undefined) {
      const parsed = Number(wordEl.dataset.wordStart);
      if (Number.isFinite(parsed)) targetTime = parsed;
    } else {
      const offset = caretCharOffsetInElement(container, clientX, clientY);
      if (offset !== null) targetTime = interpolateTranscriptLineTime(line, offset);
    }
    userScrolledUntilRef.current = 0;
    setScrolledAway(false);
    board.playVideo(sourceVideoId, targetTime);
  };

  if (isTranscribing) {
    return (
      <div className="field-transcript field-transcript--state card-drag-content">
        <LoaderCircle size={24} strokeWidth={1.85} className="spin field-transcript__spinner" />
        <p className="field-transcript__status-text">{data.excerptNote || '正在本机识别逐字稿…'}</p>
        <div className={`field-transcript__bar${hasProgress ? '' : ' is-indeterminate'}`} role="progressbar">
          <span style={hasProgress ? { width: `${Math.max(4, Math.min(99, progress))}%` } : undefined} />
        </div>
        {!board.readOnly && board.cancelTranscriptCard && (
          <button
            type="button"
            className="field-card__btn field-card__btn--sm nodrag"
            onClick={event => activate(event, () => board.cancelTranscriptCard?.(id))}
          >
            取消
          </button>
        )}
      </div>
    );
  }

  if (isFailed && !lines.length && !data.body.trim()) {
    return (
      <div className="field-transcript field-transcript--state card-drag-content">
        <CircleAlert size={22} strokeWidth={1.8} className="field-transcript__alert" />
        <p className="field-transcript__status-text">{data.excerptNote || '逐字稿识别未完成'}</p>
        {!board.readOnly && board.retryTranscriptCard && (
          <button
            type="button"
            className="field-card__btn field-card__btn--sm nodrag"
            onClick={event => activate(event, () => board.retryTranscriptCard?.(id))}
          >
            <RotateCcw size={14} aria-hidden="true" />
            重新识别
          </button>
        )}
      </div>
    );
  }

  const isLivePlaying = isSourceActive && !playback.paused;

  return (
    <div className={`field-transcript${isLivePlaying ? ' is-syncing' : ''}`}>
      <div className="field-transcript__toolbar card-drag-content">
        <span className="field-transcript__meta tabular">
          <FileText size={14} strokeWidth={1.8} aria-hidden="true" />
          {lines.length ? `${lines.length} 句 · ${charCount} 字` : '逐字稿'}
          {isLivePlaying && (
            <span className="field-transcript__sync-pill" aria-label="正在跟随视频播放高亮">
              <span className="field-transcript__sync-dot" aria-hidden="true" />
              联动中
            </span>
          )}
        </span>
        <div className="field-transcript__toolbar-actions nodrag">
          {lines.length > 0 && (
            <button
              type="button"
              className={`field-transcript__tool-btn${searchOpen ? ' is-active' : ''}`}
              title="搜索逐字稿台词"
              aria-label="搜索逐字稿台词"
              aria-pressed={searchOpen}
              onClick={event => activate(event, () => {
                setSearchOpen(prev => {
                  const next = !prev;
                  if (next) requestAnimationFrame(() => searchInputRef.current?.focus());
                  else setSearchQuery('');
                  return next;
                });
              })}
            >
              <Search size={13} strokeWidth={1.85} aria-hidden="true" />
            </button>
          )}
          {!board.readOnly && board.retryTranscriptCard && hasSourceVideo && (
            <button
              type="button"
              className="field-transcript__tool-btn"
              title="重新识别逐字稿"
              onClick={event => activate(event, () => board.retryTranscriptCard?.(id))}
            >
              <RotateCcw size={13} strokeWidth={1.85} aria-hidden="true" />
              重转
            </button>
          )}
          {lines.length > 0 && (
            <button
              type="button"
              className="field-transcript__tool-btn"
              title="复制带时间码的逐字稿"
              onClick={event => activate(event, () => void copyAll('timed'))}
            >
              {copiedMode === 'timed' ? <Check size={13} strokeWidth={2} aria-hidden="true" /> : <Clock size={13} strokeWidth={1.85} aria-hidden="true" />}
              {copiedMode === 'timed' ? '已复制' : '带时间'}
            </button>
          )}
          <button
            type="button"
            className="field-transcript__tool-btn"
            title="复制全部纯文本"
            onClick={event => activate(event, () => void copyAll('plain'))}
          >
            {copiedMode === 'plain' ? <Check size={13} strokeWidth={2} aria-hidden="true" /> : <Copy size={13} strokeWidth={1.85} aria-hidden="true" />}
            {copiedMode === 'plain' ? '已复制' : '复制'}
          </button>
        </div>
      </div>

      {searchOpen && (
        <div className="field-transcript__search nodrag" onPointerDown={e => e.stopPropagation()}>
          <Search size={13} strokeWidth={1.85} className="field-transcript__search-icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="text"
            className="field-transcript__search-input"
            placeholder="搜索台词关键词…"
            aria-label="搜索逐字稿台词"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                setSearchQuery('');
                setSearchOpen(false);
              } else if (e.key === 'Enter' && matchedIndices.length > 0) {
                e.preventDefault();
                setMatchCursor(prev => e.shiftKey
                  ? (prev - 1 + matchedIndices.length) % matchedIndices.length
                  : (prev + 1) % matchedIndices.length);
              }
            }}
          />
          {searchQuery.trim() && (
            <span className="field-transcript__search-count tabular">
              {matchedIndices.length ? `${(matchCursor % matchedIndices.length) + 1}/${matchedIndices.length}` : '0'}
            </span>
          )}
          {matchedIndices.length > 1 && (
            <>
              <button
                type="button"
                className="field-transcript__search-nav"
                aria-label="上一条匹配"
                onClick={() => setMatchCursor(prev => (prev - 1 + matchedIndices.length) % matchedIndices.length)}
              >
                <ChevronUp size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="field-transcript__search-nav"
                aria-label="下一条匹配"
                onClick={() => setMatchCursor(prev => (prev + 1) % matchedIndices.length)}
              >
                <ChevronDown size={13} aria-hidden="true" />
              </button>
            </>
          )}
          <button
            type="button"
            className="field-transcript__search-nav"
            aria-label="关闭搜索"
            onClick={() => { setSearchQuery(''); setSearchOpen(false); }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      <div ref={attachScroll} className="field-transcript__scroll nodrag" onDoubleClick={e => e.stopPropagation()}>
        {lines.length > 0 ? (
          <div className="field-transcript__lines">
            {lines.map((line, index) => {
              const isActive = index === activeLineIndex;
              const isMatched = matchedSet.has(index);
              const isCurrentMatch = index === activeMatchLineIndex;
              const wordSegments = isActive ? segmentTranscriptLineWords(line) : [];
              const activeWordIdx = wordSegments.length ? findActiveWordIndex(wordSegments, playback.time) : -1;
              return (
                <div
                  key={line.id}
                  data-line-index={index}
                  aria-current={isActive ? 'true' : undefined}
                  className={`field-transcript__line${isActive ? ' is-active' : ''}${wordSegments.length ? ' is-word-synced' : ''}${isMatched ? ' is-search-hit' : ''}${isCurrentMatch ? ' is-search-current' : ''}`}
                >
                  <button
                    type="button"
                    className="field-transcript__time"
                    disabled={!hasSourceVideo}
                    title={hasSourceVideo ? `跳转到视频 ${timecode(line.start)}` : undefined}
                    onClick={event => {
                      event.stopPropagation();
                      if (sourceVideoId && hasSourceVideo) {
                        userScrolledUntilRef.current = 0;
                        setScrolledAway(false);
                        board.playVideo(sourceVideoId, line.start);
                      }
                    }}
                  >
                    {timecode(line.start)}
                  </button>
                  <span
                    className="field-transcript__text"
                    title={hasSourceVideo ? '双击或右键任意字词从该处播放' : undefined}
                    onDoubleClick={event => {
                      if (!sourceVideoId || !hasSourceVideo) return;
                      event.stopPropagation();
                      jumpFromPointer(line, event.target, event.currentTarget, event.clientX, event.clientY);
                    }}
                    onContextMenu={event => {
                      if (!sourceVideoId || !hasSourceVideo) return;
                      event.preventDefault();
                      event.stopPropagation();
                      jumpFromPointer(line, event.target, event.currentTarget, event.clientX, event.clientY);
                    }}
                  >
                    {wordSegments.length > 0
                      ? wordSegments.map((seg, wIdx) => {
                          const stateClass = wIdx < activeWordIdx
                            ? ' is-spoken'
                            : wIdx === activeWordIdx
                              ? ' is-current'
                              : ' is-upcoming';
                          return (
                            <span
                              key={wIdx}
                              data-word-start={seg.start}
                              className={`field-transcript__word${stateClass}`}
                            >
                              {searchQuery.trim() ? highlightQuery(seg.text, searchQuery) : seg.text}
                            </span>
                          );
                        })
                      : searchQuery.trim() ? highlightQuery(line.text, searchQuery) : line.text}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="field-transcript__plain">{data.body || '暂无逐字稿内容'}</p>
        )}

        {isLivePlaying && scrolledAway && activeLineIndex >= 0 && (
          <button
            type="button"
            className="field-transcript__follow-btn nodrag"
            onClick={event => {
              event.stopPropagation();
              userScrolledUntilRef.current = 0;
              setScrolledAway(false);
              scrollToLine(activeLineIndex);
            }}
          >
            <Crosshair size={13} strokeWidth={2} aria-hidden="true" />
            回到当前句
          </button>
        )}
      </div>
    </div>
  );
}
