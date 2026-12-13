import { useMemo, useState } from 'react';
import { AudioLines, Camera, Search, X } from 'lucide-react';
import type { Board, BoardNode } from '../model';
import { timecode } from '../model';
import { isTranscriptCard } from '../app/useTranscriptTasks';

export type LibraryFacet = 'all' | 'source' | 'quote' | 'mine' | 'image';

function VideoIcon() {
  return (
    <svg width="20" height="16" viewBox="0 0 20 16" fill="none" aria-hidden="true">
      <rect className="library-glyph__wall" x="1.5" y="1.5" width="17" height="13" />
      <path className="library-glyph__line" d="M8 5l5 3-5 3zM1.5 12h17" />
    </svg>
  );
}

function VideoThumb({ node }: { node: BoardNode }) {
  const [failed, setFailed] = useState<string>();
  const src = node.data.poster;
  if (src && !/^(?:media|field-media):/i.test(src) && src !== failed) {
    return (
      <span className="library-icon library-thumb video" aria-hidden="true">
        <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} />
      </span>
    );
  }
  return <span className="library-icon video" aria-hidden="true"><VideoIcon /></span>;
}

export interface MaterialsLibraryProps {
  board: Board;
  selectedIds: string[];
  onRevealCard: (id: string) => void;
  onPlayCard: (id: string) => void;
}

export default function MaterialsLibrary({ board, selectedIds, onRevealCard, onPlayCard }: MaterialsLibraryProps) {
  const [filter, setFilter] = useState('');
  const videos = useMemo(() => board.nodes.filter(node => node.data.kind === 'video'), [board.nodes]);
  const transcribedVideoIds = useMemo(() => {
    const ids = new Set<string>();
    for (const node of board.nodes) {
      if (isTranscriptCard(node.data) && node.data.citation?.nodeId && (node.data.transcript?.length || node.data.body.trim())) {
        ids.add(node.data.citation.nodeId);
      }
    }
    return ids;
  }, [board.nodes]);

  const visibleVideos = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return videos;
    return videos.filter(node => (node.data.title || '未命名视频').toLowerCase().includes(q));
  }, [filter, videos]);

  return (
    <section className="materials-navigation" aria-label="当前项目视频">
      <div className="sidebar-section-head">
        <span className="sidebar-section-label">本项目视频</span>
        <span className="sidebar-section-count tabular">{videos.length} 个</span>
      </div>
      {videos.length >= 4 && (
        <div className="library-filter">
          <Search size={13} strokeWidth={1.85} aria-hidden="true" />
          <input
            type="text"
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="筛选本页视频…"
            aria-label="筛选本项目视频"
          />
          {filter && (
            <button type="button" className="library-filter__clear" aria-label="清空筛选" onClick={() => setFilter('')}>
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className="library-list" role="list" aria-label="视频列表">
        {visibleVideos.map(node => {
          const current = selectedIds.includes(node.id);
          const title = node.data.title || '未命名视频';
          const meta = node.data.duration ? timecode(node.data.duration) : '';
          const shotCount = node.data.frameCaptures?.length ?? 0;
          const hasTranscript = transcribedVideoIds.has(node.id);
          return (
            <button
              key={node.id}
              type="button"
              role="listitem"
              className={`library-item${current ? ' is-current' : ''}`}
              data-card-id={node.id}
              title={`${title}\n单击定位到画布，双击播放`}
              aria-current={current ? 'true' : undefined}
              onClick={() => onRevealCard(node.id)}
              onDoubleClick={() => onPlayCard(node.id)}
              onKeyDown={event => {
                if (event.key !== 'Enter' || !current || event.repeat || event.nativeEvent.isComposing) return;
                event.preventDefault();
                onPlayCard(node.id);
              }}
            >
              <VideoThumb node={node} />
              <span className="library-item__copy">
                <strong lang={/[㐀-鿿]/.test(title) ? undefined : 'en'}>{title}</strong>
                {(hasTranscript || shotCount > 0) && (
                  <span className="library-item__badges">
                    {hasTranscript && <span className="library-badge" title="已生成逐字稿"><AudioLines size={11} aria-hidden="true" />稿</span>}
                    {shotCount > 0 && <span className="library-badge tabular" title={`已截取 ${shotCount} 帧`}><Camera size={11} aria-hidden="true" />{shotCount}</span>}
                  </span>
                )}
              </span>
              <span className="library-meta">{meta}</span>
            </button>
          );
        })}
        {!videos.length && <p className="library-empty">还没有视频</p>}
        {videos.length > 0 && !visibleVideos.length && <p className="library-empty">无匹配视频</p>}
      </div>
    </section>
  );
}
