import { useEffect, useState } from 'react';
import { ExternalLink, Film, FolderOpen, RotateCcw, Trash2 } from 'lucide-react';
import { formatShortPath } from '../app/useVideoStorageSettings';
import { timecode, type VideoDraftEntry } from '../model';

export interface VideoDraftsDialogProps {
  entries: readonly VideoDraftEntry[];
  readOnly: boolean;
  busy: boolean;
  onRestore: (draftId: string) => void;
  onPurge: (draftId: string) => void;
  onPurgeAll: () => void;
  onRevealAsset: (entry: VideoDraftEntry) => void;
}

export default function VideoDraftsDialog({
  entries,
  readOnly,
  busy,
  onRestore,
  onPurge,
  onPurgeAll,
  onRevealAsset,
}: VideoDraftsDialogProps) {
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);

  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.fieldVideoImports : undefined;
    if (!api?.resolveAssetPath || !entries.length) return;
    let cancelled = false;
    void Promise.all(entries.map(async entry => {
      try {
        const resolved = await api.resolveAssetPath!({
          nativeProjectId: entry.node.data.nativeProjectId,
          nativeAssetId: entry.node.data.nativeAssetId,
          url: entry.node.data.url,
        });
        return [entry.id, resolved || ''] as const;
      } catch {
        return [entry.id, ''] as const;
      }
    })).then(results => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const [id, resolved] of results) {
        if (resolved) next[id] = resolved;
      }
      setPaths(next);
    });
    return () => { cancelled = true; };
  }, [entries]);

  const ordered = [...entries].reverse();

  return (
    <>
      <header className="modal-header">
        <h2 id="modal-title" className="modal-title">已移除视频</h2>
        <p className="modal-subtitle">
          从画布移除的视频和截帧会暂存在这里。彻底清除时，未被其他卡片使用的视频文件和截帧会一起删除。
        </p>
      </header>
      <div className="modal-body video-drafts-dialog">
        {ordered.length > 0 ? (
          <div className="video-drafts-list">
            {ordered.map(entry => {
              const title = entry.node.data.title?.trim() || '未命名视频';
              const duration = entry.node.data.duration ? timecode(entry.node.data.duration) : '';
              const poster = entry.node.data.poster && !entry.node.data.poster.startsWith('field-media:')
                ? entry.node.data.poster
                : undefined;
              const resolvedPath = paths[entry.id];
              const deletedTime = new Date(entry.deletedAt).toLocaleString('zh-CN', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              });
              return (
                <article key={entry.id} className="video-draft-row">
                  <div className="video-draft-row__thumb" aria-hidden="true">
                    {poster ? <img src={poster} alt="" loading="lazy" decoding="async" /> : <Film size={18} strokeWidth={1.6} />}
                  </div>
                  <div className="video-draft-row__info">
                    <div className="video-draft-row__title-line">
                      <strong title={title}>{title}</strong>
                      {duration && <span className="video-draft-row__duration tabular">{duration}</span>}
                    </div>
                    <small className="video-draft-row__meta">
                      来自「{entry.boardTitle}」 · 移除于 {deletedTime}
                    </small>
                    {resolvedPath && (
                      <button
                        type="button"
                        className="video-draft-row__path"
                        title={`点击在访达中查看：${resolvedPath}`}
                        onClick={() => onRevealAsset(entry)}
                      >
                        <FolderOpen size={12} strokeWidth={1.75} aria-hidden="true" />
                        <span>{formatShortPath(resolvedPath)}</span>
                        <ExternalLink size={11} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="video-draft-row__actions">
                    {confirmPurgeId === entry.id ? (
                      <>
                        <button
                          type="button"
                          className="btn btn--line btn--sm"
                          disabled={busy}
                          onClick={() => setConfirmPurgeId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="btn btn--danger btn--sm"
                          disabled={readOnly || busy}
                          onClick={() => {
                            setConfirmPurgeId(null);
                            onPurge(entry.id);
                          }}
                        >
                          确认彻底清除
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn--line btn--sm"
                          disabled={readOnly || busy}
                          onClick={() => onRestore(entry.id)}
                        >
                          <RotateCcw size={13} strokeWidth={1.8} aria-hidden="true" />
                          恢复视频
                        </button>
                        <button
                          type="button"
                          className="btn btn--danger btn--sm"
                          disabled={readOnly || busy}
                          title="彻底清除视频和截帧"
                          onClick={() => setConfirmPurgeId(entry.id)}
                        >
                          <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
                          清除视频
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="video-drafts-empty">暂无已移除的视频。</p>
        )}
      </div>
      {ordered.length > 0 && (
        <footer className="modal-footer">
          {confirmClearAll ? (
            <>
              <span className="modal-footer-hint">确认清除全部{ordered.length}个视频及其截帧？此操作不可撤销。</span>
              <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => setConfirmClearAll(false)}>取消</button>
              <button
                type="button"
                className="btn btn--danger btn--sm"
                disabled={readOnly || busy}
                onClick={() => { setConfirmClearAll(false); onPurgeAll(); }}
              >
                确认全部清除
              </button>
            </>
          ) : (
            <>
              <span className="modal-footer-hint">共 {ordered.length} 个暂存视频</span>
              <button
                type="button"
                className="btn btn--danger btn--sm"
                disabled={readOnly || busy}
                onClick={() => setConfirmClearAll(true)}
              >
                <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
                全部清除…
              </button>
            </>
          )}
        </footer>
      )}
    </>
  );
}
