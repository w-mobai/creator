import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Download, Film, ImagePlus, Images, Plus, Search, Trash2, X } from 'lucide-react';
import InspectorDialog from './InspectorDialog';
import ShotCollectionStack from './ShotCollectionStack';
import { uid, type Board, type BreakdownFrame, type VideoBreakdownRow } from './model';
import { newBreakdownRow, videoBreakdownMarkdown, videoBreakdownRows, type BreakdownViewRow } from './video-breakdown';
import { showToast } from './shell/Toasts';

const textColumns = [
  { id: 'design', label: '设计', placeholder: '构图、色彩、字体' },
  { id: 'animation', label: '动画', placeholder: '镜头运动、转场、节奏' },
  { id: 'context', label: '使用场景', placeholder: '什么时候用这种画面' },
] as const;

type MediaUrls = Readonly<Record<string, string>>;

function FrameTile({ frame, url, showTag = true, showDetails = true }: { frame: BreakdownFrame; url?: string; showTag?: boolean; showDetails?: boolean }) {
  return <>
    {url ? <img src={url} alt="" loading="lazy" /> : <Images size={22} aria-hidden="true" />}
    {showDetails && <><span title={frame.sourceTitle}>{frame.sourceTitle}</span><time>{frame.timecode}</time></>}
    {showTag && frame.tag?.trim() && <span className="breakdown-tag">{frame.tag.trim()}</span>}
  </>;
}

function FrameGallery({ frames, tag, urls, onClose }: { frames: BreakdownFrame[]; tag: string; urls: MediaUrls; onClose: () => void }) {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const frame = previewIndex !== null ? frames[previewIndex] : undefined;

  useEffect(() => {
    if (previewIndex === null || frames.length < 2) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setPreviewIndex(prev => prev === null ? null : (prev - 1 + frames.length) % frames.length);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setPreviewIndex(prev => prev === null ? null : (prev + 1) % frames.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [frames.length, previewIndex]);

  return (
    <InspectorDialog title={frame ? `画面预览（${(previewIndex ?? 0) + 1} / ${frames.length}）` : <><span>镜头集</span>{tag && <span className="breakdown-picker__tag breakdown-tag">{tag}</span>}</>} className="breakdown-picker" closeLabel="关闭镜头集" closeOnBackdrop onCancel={onClose}>
      {frame ? (
        <div className="breakdown-preview">
          <div className="breakdown-preview__bar">
            <button className="btn btn--sm" type="button" onClick={() => setPreviewIndex(null)}><ArrowLeft size={14} aria-hidden="true" />返回镜头集</button>
            {frames.length > 1 && (
              <div className="breakdown-preview__nav">
                <button type="button" className="btn btn--line btn--sm" aria-label="上一张" title="上一张 (←)" onClick={() => setPreviewIndex(prev => prev === null ? 0 : (prev - 1 + frames.length) % frames.length)}>
                  <ChevronLeft size={14} aria-hidden="true" />上一张
                </button>
                <button type="button" className="btn btn--line btn--sm" aria-label="下一张" title="下一张 (→)" onClick={() => setPreviewIndex(prev => prev === null ? 0 : (prev + 1) % frames.length)}>
                  下一张<ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          <figure>
            {urls[frame.mediaId] ? <img src={urls[frame.mediaId]} alt={frame.sourceTitle} /> : <p>图片暂不可用</p>}
            <figcaption><span>{frame.sourceTitle}</span><time>{frame.timecode}</time></figcaption>
          </figure>
        </div>
      ) : <div className="breakdown-picker__grid">
        {frames.map((item, idx) => <button type="button" key={item.mediaId} className="breakdown-picker__frame breakdown-picker__frame--gallery"
          aria-label={`查看画面 ${item.sourceTitle} ${item.timecode}`} onClick={() => setPreviewIndex(idx)}>
          <FrameTile frame={item} url={urls[item.mediaId]} showTag={false} showDetails={false} />
        </button>)}
      </div>}
    </InspectorDialog>
  );
}

function FramePicker({ frames, available, urls, onClose, onSave }: {
  frames: BreakdownFrame[];
  available: BreakdownFrame[];
  urls: MediaUrls;
  onClose: () => void;
  onSave: (frames: BreakdownFrame[]) => void;
}) {
  const [selected, setSelected] = useState(() => new Map(frames.map(frame => [frame.mediaId, frame])));
  const options = [...new Map([...frames, ...available].map(frame => [frame.mediaId, frame])).values()];

  return (
    <InspectorDialog title="选择截图" className="breakdown-picker" closeLabel="关闭截图选择" onCancel={onClose}>
      {options.length ? (
        <div className="breakdown-picker__grid">
          {options.map(frame => (
            <label key={frame.mediaId} className="breakdown-picker__frame">
              <FrameTile frame={frame} url={urls[frame.mediaId]} />
              <input type="checkbox" checked={selected.has(frame.mediaId)}
                aria-label={`${frame.sourceTitle} ${frame.timecode}`}
                onChange={event => {
                  const checked = event.currentTarget.checked;
                  setSelected(current => {
                    const next = new Map(current);
                    if (checked) next.set(frame.mediaId, frame);
                    else next.delete(frame.mediaId);
                    return next;
                  });
                }}
              />
            </label>
          ))}
        </div>
      ) : <p className="breakdown-picker__empty">项目还没有截图。先回到画布打开视频的「拉片」，按S保存截图。</p>}
      {options.length > 0 && (
        <footer className="breakdown-picker__footer">
          <span>已选{selected.size}张</span>
          <button type="button" className="btn btn--line btn--sm" onClick={onClose}>取消</button>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => onSave([...selected.values()])}>确定</button>
        </footer>
      )}
    </InspectorDialog>
  );
}

export default function VideoBreakdown({ board, urls, readOnly, onChange, onGoToCanvas }: {
  board: Board;
  urls: MediaUrls;
  readOnly: boolean;
  onChange: (change: (rows: VideoBreakdownRow[]) => VideoBreakdownRow[], editing?: boolean) => boolean;
  onGoToCanvas?: () => void;
}) {
  const [picker, setPicker] = useState<string | null>(null);
  const [gallery, setGallery] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const rows = useMemo(() => videoBreakdownRows(board), [board]);
  const pickedRow = rows.find(row => row.id === picker);
  const galleryRow = rows.find(row => row.key === gallery);
  const available = useMemo(() => board.nodes.flatMap(node => (node.data.frameCaptures ?? [])
    .map(({ mediaId, sourceTitle, timecode, tag }) => ({ mediaId, sourceTitle, timecode, tag }))), [board.nodes]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(row => {
      const hay = [
        row.captureTag ?? '',
        row.label,
        row.design,
        row.animation,
        row.context,
        ...row.frames.flatMap(f => [f.sourceTitle, f.tag ?? '', f.timecode]),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [query, rows]);

  const totalFrames = useMemo(() => rows.reduce((sum, row) => sum + row.frames.length, 0), [rows]);
  const completedRows = useMemo(() => rows.filter(row => row.design.trim() || row.animation.trim() || row.context.trim()).length, [rows]);

  const changeRow = (row: BreakdownViewRow, fields: Partial<Omit<VideoBreakdownRow, 'id' | 'captureTag'>>, editing = false) => (
    onChange(current => {
      const saved = current.find(item => row.captureTag ? item.captureTag === row.captureTag : item.id === row.id);
      if (saved) return current.map(item => item === saved ? { ...item, ...fields } : item);
      if (!row.captureTag) return current;
      return [...current, { ...newBreakdownRow(uid()), captureTag: row.captureTag, ...fields }];
    }, editing)
  );

  const addBlankRow = () => {
    const id = uid();
    if (onChange(current => [...current, newBreakdownRow(id)])) {
      setQuery('');
      showToast('已新增一条镜头分析记录', { duration: 1800 });
    }
  };

  const copyMarkdown = async () => {
    const md = videoBreakdownMarkdown(board.title, filteredRows);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      showToast('已复制镜头分析 Markdown 表格', { tone: 'success', duration: 1800 });
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('复制失败，请检查剪贴板权限');
    }
  };

  const exportMarkdown = () => {
    const md = videoBreakdownMarkdown(board.title, filteredRows);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${(board.title.trim() || '未命名项目').replace(/[\\/:*?"<>|]/g, '_')}-镜头分析.md`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('已导出镜头分析 Markdown 文件', { tone: 'success', duration: 2000 });
  };

  return (
    <section className="video-breakdown" aria-labelledby="video-breakdown-title">
      <header className="video-breakdown__header">
        <div className="video-breakdown__title-wrap">
          <h2 id="video-breakdown-title">镜头分析</h2>
          <p className="video-breakdown__stats tabular">
            {rows.length} 组镜头 · {totalFrames} 张截帧 · 已填 {completedRows}/{rows.length}
          </p>
        </div>

        <div className="video-breakdown__toolbar">
          {rows.length > 0 && (
            <div className="video-breakdown__search">
              <Search size={14} strokeWidth={1.85} aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="筛选标签或笔记内容…"
                aria-label="筛选镜头分析记录"
              />
              {query && (
                <button type="button" className="icon-btn icon-btn--xs" aria-label="清空筛选" onClick={() => setQuery('')}>
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          {!readOnly && (
            <button type="button" className="btn btn--line btn--sm" onClick={addBlankRow}>
              <Plus size={14} strokeWidth={2} aria-hidden="true" />新增记录
            </button>
          )}
          {rows.length > 0 && (
            <>
              <button type="button" className="btn btn--line btn--sm" onClick={() => void copyMarkdown()}>
                {copied ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.8} aria-hidden="true" />}
                {copied ? '已复制' : '复制表格'}
              </button>
              <button type="button" className="btn btn--line btn--sm" onClick={exportMarkdown}>
                <Download size={14} strokeWidth={1.8} aria-hidden="true" />导出 .md
              </button>
            </>
          )}
        </div>
      </header>
      <div className="video-breakdown__sheet">
        <table className="video-breakdown__table" aria-labelledby="video-breakdown-title">
          <colgroup>
            <col className="video-breakdown__index-col" />
            <col className="video-breakdown__visual-col" />
            <col className="video-breakdown__label-col" />
            <col span={textColumns.length} />
          </colgroup>
          <thead><tr>
            <th scope="col" className="video-breakdown__index-cell">序号</th>
            <th scope="col" className="video-breakdown__visual-cell">镜头集</th>
            <th scope="col">标签</th>
            {textColumns.map(column => <th key={column.id} scope="col">{column.label}</th>)}
          </tr></thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={3 + textColumns.length} className="video-breakdown__empty">
                  <div className="video-breakdown__empty-box">
                    <p>{readOnly ? '暂无拆解记录。' : '在「拉片」里给截图打上标签，画面会自动汇总到这里；也可以点击右上角「新增记录」手动创建。'}</p>
                    {!readOnly && onGoToCanvas && (
                      <button type="button" className="btn btn--primary btn--sm" onClick={onGoToCanvas}>
                        <Film size={14} strokeWidth={1.85} aria-hidden="true" />回到画布开始拉片
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            )}
            {rows.length > 0 && !filteredRows.length && (
              <tr>
                <td colSpan={3 + textColumns.length} className="video-breakdown__empty">
                  <div className="video-breakdown__empty-box">
                    <p>没有匹配「{query}」的镜头分析记录。</p>
                    <button type="button" className="btn btn--line btn--sm" onClick={() => setQuery('')}>清除筛选</button>
                  </div>
                </td>
              </tr>
            )}
            {filteredRows.map((row, index) => {
              const tags = [...new Set(row.frames.map(frame => frame.tag?.trim()).filter(Boolean))];
              return (
                <tr key={row.key}>
                  <th scope="row" className="video-breakdown__index-cell">{index + 1}</th>
                  <td className="video-breakdown__visual-cell">
                    {!!row.frames.length && (
                      <button type="button" className="video-breakdown__collection" aria-label={`查看镜头集，共${row.frames.length}张`} title="查看全部镜头" onClick={() => setGallery(row.key)}>
                        <ShotCollectionStack frames={row.frames} getMediaUrl={id => urls[id]} />
                        <span>{row.frames.length}张</span>
                      </button>
                    )}
                    {!readOnly && (!row.captureTag || !row.frames.length) && <div className="video-breakdown__frame-tools">
                      {!row.captureTag && <button type="button" className="btn btn--sm" onClick={() => setPicker(row.id)}
                        aria-label={row.frames.length ? `编辑镜头集，共${row.frames.length}张` : '添加截图'} title={row.frames.length ? '编辑镜头集' : '添加截图'}>
                        <ImagePlus size={14} aria-hidden="true" /> {row.frames.length ? '编辑' : '添加'}
                      </button>}
                      <button type="button" className="icon-btn icon-btn--xs video-breakdown__remove" aria-label={`删除第${index + 1}行`} title="删除这一行"
                        onClick={() => {
                          const removed = row;
                          if (onChange(current => current.filter(item => item.id !== row.id))) {
                            showToast('已删除镜头分析记录', {
                              undo: () => {
                                const restored: VideoBreakdownRow = {
                                  id: removed.id || uid(),
                                  frames: removed.frames,
                                  label: removed.label,
                                  captureTag: removed.captureTag,
                                  design: removed.design,
                                  animation: removed.animation,
                                  context: removed.context,
                                };
                                onChange(current => current.some(item => item.id === restored.id) ? current : [...current, restored]);
                              },
                            });
                          }
                        }}>
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>}
                  </td>
                  <td>
                    {tags.length > 0 ? <ul className="video-breakdown__tags" aria-label="截图标签">
                      {tags.map(tag => <li key={tag} className="breakdown-tag">{tag}</li>)}
                    </ul> : !row.captureTag && row.label && <span className="video-breakdown__legacy-label">{row.label}</span>}
                  </td>
                  {textColumns.map(column => (
                    <td key={column.id}><textarea aria-label={`第${index + 1}行${column.label}`} value={row[column.id]}
                      placeholder={column.placeholder} maxLength={20000} readOnly={readOnly}
                      onChange={event => changeRow(row, { [column.id]: event.target.value }, true)} /></td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!readOnly && pickedRow && <FramePicker key={pickedRow.id} frames={pickedRow.frames} available={available} urls={urls} onClose={() => setPicker(null)}
        onSave={frames => { if (changeRow(pickedRow, { frames })) setPicker(null); }} />}
      {galleryRow?.frames.length ? <FrameGallery key={galleryRow.key} frames={galleryRow.frames} tag={galleryRow.captureTag ?? ''} urls={urls} onClose={() => setGallery(null)} /> : null}
    </section>
  );
}
