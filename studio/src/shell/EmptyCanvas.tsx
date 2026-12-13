import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowDownToLine, FolderOpen, Search, Upload } from 'lucide-react';
import { getCanvasSafeInsets, type SafeInsets } from '../canvas/safe-area';
import { isMacPlatform } from '../dialogs/shortcuts';

export interface EmptyCanvasProps {
  readOnly: boolean;
  onOpenDownload: () => void;
  title?: string;
  onPickFiles: () => void;
  onOpenSearch?: () => void;
}

const ZERO: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

export default function EmptyCanvas({ readOnly, onOpenDownload, title, onPickFiles, onOpenSearch }: EmptyCanvasProps) {
  const [insets, setInsets] = useState<SafeInsets>(ZERO);
  const mac = isMacPlatform();
  const mod = mac ? '⌘' : 'Ctrl+';

  useEffect(() => {
    const update = () => setInsets(getCanvasSafeInsets());
    update();
    const frame = requestAnimationFrame(update);
    const observer = new ResizeObserver(update);
    const canvas = document.querySelector<HTMLElement>('.flow-container');
    if (canvas) observer.observe(canvas);
    window.addEventListener('resize', update);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', update); };
  }, []);

  const style = { '--empty-top': `${insets.top}px`, '--empty-right': `${insets.right}px`, '--empty-bottom': `${insets.bottom}px`, '--empty-left': `${insets.left}px` } as CSSProperties;

  return (
    <div className="empty-canvas" style={style}>
      <div className="empty-canvas__inner">
        <h2 className="empty-canvas__place" title={(title ?? '').trim() || '未命名项目'}>{(title ?? '').trim() || '未命名项目'}</h2>
        <p className="empty-canvas__lead">粘贴视频分享链接自动下载，拖入本机视频文件，开启拉片、逐字稿与 AI 文案拆解。</p>
        <div className="empty-canvas__actions">
          <button type="button" className="btn btn--primary" disabled={readOnly} onClick={() => onOpenDownload()}>
            <ArrowDownToLine size={16} strokeWidth={1.85} aria-hidden="true" />粘贴链接下载
          </button>
          <button type="button" className="btn btn--line" disabled={readOnly} onClick={() => onPickFiles()}>
            <FolderOpen size={16} strokeWidth={1.75} aria-hidden="true" />选择本机视频
          </button>
        </div>
        {!readOnly && (
          <div className="empty-canvas__tips" aria-label="快捷操作提示">
            <span className="empty-canvas__tip"><kbd>{mod}V</kbd> 直接粘贴链接</span>
            <span className="empty-canvas__tip"><Upload size={13} strokeWidth={1.8} aria-hidden="true" /> 拖入 MP4 / MOV / MKV</span>
            {onOpenSearch && (
              <button type="button" className="empty-canvas__tip is-interactive" onClick={onOpenSearch}>
                <Search size={13} strokeWidth={1.8} aria-hidden="true" /><kbd>{mod}K</kbd> 命令面板
              </button>
            )}
          </div>
        )}
        {readOnly && <p className="empty-canvas__readonly">此窗口只读，可播放已保存的视频。</p>}
      </div>
    </div>
  );
}
