import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Film, ListVideo } from 'lucide-react';
import InspectorDialog from '../InspectorDialog';
import { ShotCaptureActions } from '../ShotCaptureActions';
import type { BoardNode, FrameCapture } from '../model';
import type { ToastOptions } from '../shell/Toasts';

export default function ShotGalleryDialog({
  node,
  mediaUrls,
  readOnly,
  notify,
  onContinueShots,
  onGoToBreakdown,
  onDeleteCapture,
  onAddCapture,
  onClose,
}: {
  node: BoardNode;
  mediaUrls: Readonly<Record<string, string>>;
  readOnly: boolean;
  notify: (message: string, options?: ToastOptions) => void;
  onContinueShots: () => void;
  onGoToBreakdown: () => void;
  onDeleteCapture: (captureId: string) => void;
  onAddCapture: (capture: FrameCapture) => void;
  onClose: () => void;
}) {
  const captures = node.data.frameCaptures ?? [];
  const [tagFilter, setTagFilter] = useState<string>('__all__');
  const [previewId, setPreviewId] = useState<string | null>(null);

  const tagStats = useMemo(() => {
    const counts = new Map<string, number>();
    let untagged = 0;
    for (const c of captures) {
      const t = c.tag?.trim();
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
      else untagged++;
    }
    return { counts: [...counts.entries()], untagged };
  }, [captures]);

  const effectiveFilter = tagFilter === '__all__' || tagFilter === '__untagged__' || tagStats.counts.some(([t]) => t === tagFilter)
    ? tagFilter
    : '__all__';

  const visible = useMemo(() => {
    if (effectiveFilter === '__all__') return captures;
    if (effectiveFilter === '__untagged__') return captures.filter(c => !c.tag?.trim());
    return captures.filter(c => c.tag?.trim() === effectiveFilter);
  }, [captures, effectiveFilter]);

  const previewIndex = previewId ? visible.findIndex(c => c.id === previewId) : -1;
  const preview = previewIndex >= 0 ? visible[previewIndex] : undefined;

  useEffect(() => {
    if (previewIndex < 0 || visible.length < 2) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setPreviewId(visible[(previewIndex - 1 + visible.length) % visible.length].id);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setPreviewId(visible[(previewIndex + 1) % visible.length].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewIndex, visible]);

  return (
    <InspectorDialog
      title={preview ? `截帧预览（${previewIndex + 1} / ${visible.length}）` : '截帧合集'}
      className="shot-gallery"
      closeLabel="返回画布"
      onCancel={onClose}
    >
      <div className="shot-gallery__body" data-shot-overlay>
        <div className="shot-gallery__bar">
          <div className="shot-gallery__bar-title">
            {preview ? (
              <button type="button" className="btn btn--line btn--sm" onClick={() => setPreviewId(null)}>
                <ArrowLeft size={14} aria-hidden="true" />返回列表
              </button>
            ) : (
              <p>{node.data.title} · <span className="tabular">{captures.length}</span> 张</p>
            )}
          </div>
          <div className="shot-gallery__bar-actions">
            {preview && visible.length > 1 && (
              <>
                <button
                  type="button"
                  className="btn btn--line btn--sm"
                  aria-label="上一张"
                  onClick={() => setPreviewId(visible[(previewIndex - 1 + visible.length) % visible.length].id)}
                >
                  <ChevronLeft size={14} aria-hidden="true" />上一张
                </button>
                <button
                  type="button"
                  className="btn btn--line btn--sm"
                  aria-label="下一张"
                  onClick={() => setPreviewId(visible[(previewIndex + 1) % visible.length].id)}
                >
                  下一张<ChevronRight size={14} aria-hidden="true" />
                </button>
              </>
            )}
            <button type="button" className="btn btn--line btn--sm" onClick={onGoToBreakdown}>
              <ListVideo size={14} aria-hidden="true" />镜头分析
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={onContinueShots}>
              <Film size={14} aria-hidden="true" />继续拉片
            </button>
          </div>
        </div>

        {!preview && captures.length > 0 && tagStats.counts.length > 0 && (
          <div className="shot-gallery__filters" role="group" aria-label="按标签筛选截帧">
            <button
              type="button"
              className={`shot-rail__filter${effectiveFilter === '__all__' ? ' is-active' : ''}`}
              aria-pressed={effectiveFilter === '__all__'}
              onClick={() => setTagFilter('__all__')}
            >
              全部 <span className="tabular">{captures.length}</span>
            </button>
            {tagStats.untagged > 0 && (
              <button
                type="button"
                className={`shot-rail__filter${effectiveFilter === '__untagged__' ? ' is-active' : ''}`}
                aria-pressed={effectiveFilter === '__untagged__'}
                onClick={() => setTagFilter('__untagged__')}
              >
                未标记 <span className="tabular">{tagStats.untagged}</span>
              </button>
            )}
            {tagStats.counts.map(([tag, count]) => (
              <button
                key={tag}
                type="button"
                className={`shot-rail__filter${effectiveFilter === tag ? ' is-active' : ''}`}
                aria-pressed={effectiveFilter === tag}
                onClick={() => setTagFilter(tag)}
              >
                {tag} <span className="tabular">{count}</span>
              </button>
            ))}
          </div>
        )}

        {preview ? (
          <div className="shot-gallery__lightbox">
            <div className="shot-gallery__lightbox-img">
              {mediaUrls[preview.mediaId]
                ? <img src={mediaUrls[preview.mediaId]} alt={`${preview.sourceTitle} ${preview.timecode}`} />
                : <p className="shot-gallery__empty">图片正在读取</p>}
            </div>
            <div className="shot-gallery__meta">
              <div className="shot-gallery__lightbox-info">
                <strong className="shot-item__timecode tabular">{preview.timecode}</strong>
                <span className="tabular">#{preview.frame}</span>
                {preview.tag?.trim() && <span className="breakdown-tag">{preview.tag.trim()}</span>}
              </div>
              <ShotCaptureActions
                capture={preview}
                url={mediaUrls[preview.mediaId]}
                notify={notify}
                onDelete={readOnly ? undefined : () => {
                  const removed = preview;
                  setPreviewId(null);
                  onDeleteCapture(removed.id);
                  notify(`已删除截帧 ${removed.timecode}`, { undo: () => onAddCapture(removed) });
                }}
              />
            </div>
          </div>
        ) : (
          <div className="shot-gallery__grid">
            {!visible.length && <p className="shot-gallery__empty">{captures.length ? '当前筛选下没有截图' : '还没有截图'}</p>}
            {visible.map(capture => {
              const url = mediaUrls[capture.mediaId];
              return (
                <article key={capture.id}>
                  <button
                    type="button"
                    className="shot-gallery__thumb shot-gallery__thumb-btn"
                    aria-label={`放大查看 ${capture.timecode}`}
                    onClick={() => setPreviewId(capture.id)}
                  >
                    {url && <img src={url} alt={`${capture.sourceTitle} ${capture.timecode}`} loading="lazy" />}
                    {capture.tag?.trim() && <span className="shot-gallery__tag-pill">{capture.tag.trim()}</span>}
                  </button>
                  <div className="shot-gallery__meta">
                    <strong className="shot-item__timecode">{capture.timecode}</strong>
                    <ShotCaptureActions
                      capture={capture}
                      url={url}
                      notify={notify}
                      onDelete={readOnly ? undefined : () => {
                        const removed = capture;
                        onDeleteCapture(removed.id);
                        notify(`已删除截帧 ${removed.timecode}`, { undo: () => onAddCapture(removed) });
                      }}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </InspectorDialog>
  );
}
