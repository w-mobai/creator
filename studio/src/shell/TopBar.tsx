import { Check, CircleAlert, Clapperboard, FolderOpen, LayoutGrid, ListVideo, LoaderCircle, Lock, PanelLeftClose, PanelLeftOpen, Redo2, Search, Undo2, Video } from 'lucide-react';
import type { Board } from '../model';
import type { ProjectSection, SaveStatus } from '../app/types';
import { isMacPlatform } from '../dialogs/shortcuts';
import { videoBreakdownRows } from '../video-breakdown';
import { saveFailureCopy } from './StatusBanners';

const SECTION_ITEMS: readonly { id: ProjectSection; label: string; keyDigit: string; Icon: typeof LayoutGrid }[] = [
  { id: 'canvas', label: '画布', keyDigit: '1', Icon: LayoutGrid },
  { id: 'video-breakdown', label: '镜头分析', keyDigit: '2', Icon: ListVideo },
  { id: 'storyboard', label: '分镜头', keyDigit: '3', Icon: Clapperboard },
];

export interface TopBarProps {
  board: Board;
  activeSection?: ProjectSection;
  onSelectSection?: (section: ProjectSection) => void;
  readOnly: boolean;
  saveStatus: SaveStatus;
  saveError: string;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  sidebarHasCollapse?: boolean;
  onRename: (title: string) => void;
  onRevealStorage: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  importTaskCount: number;
  activeImportCount: number;
  attentionImportCount?: number;
  onOpenImports: () => void;
  onOpenSearch?: () => void;
}

function SaveIndicator({ board, saveStatus, saveError }: Pick<TopBarProps, 'board' | 'saveStatus' | 'saveError'>) {
  const pending = saveStatus === 'loading' || saveStatus === 'saving';
  const text = saveStatus === 'loading' ? '读取中' : saveStatus === 'saving' ? '保存中'
    : saveStatus === 'error' ? '保存失败' : saveStatus === 'readonly' ? '只读窗口'
      : board.storage ? '已保存到本机文件夹' : '已保存到本机';
  const detail = saveStatus === 'loading' ? '正在读取本机画布内容'
    : saveStatus === 'readonly' ? '只读窗口，不会改写工作区'
    : saveStatus === 'saving' ? '正在核对并保存最新内容'
      : saveStatus === 'error' ? saveFailureCopy(saveError).message
        : board.storage ? `已保存到 ${board.storage.directory}` : '内容保存在本机的创作家工作区';
  return (
    <span data-testid="save-status" role="status" className={`save-status is-${saveStatus}`} title={detail}>
      {pending ? <LoaderCircle className="save-status__icon spin" size={14} strokeWidth={2} aria-hidden="true" />
        : saveStatus === 'error' ? <CircleAlert className="save-status__icon" size={14} strokeWidth={1.75} aria-hidden="true" />
          : saveStatus === 'readonly' ? <Lock className="save-status__icon" size={14} strokeWidth={1.75} aria-hidden="true" />
            : <Check className="save-status__icon" size={14} strokeWidth={2} aria-hidden="true" />}
      <span className="save-status__text">{text}</span>
    </span>
  );
}

export default function TopBar({
  board,
  activeSection = 'canvas',
  onSelectSection,
  readOnly,
  saveStatus,
  saveError,
  sidebarOpen,
  onToggleSidebar,
  sidebarHasCollapse = false,
  onRename,
  onRevealStorage,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  importTaskCount,
  activeImportCount,
  attentionImportCount = 0,
  onOpenImports,
  onOpenSearch,
}: TopBarProps) {
  const showToggle = !sidebarOpen || !sidebarHasCollapse;
  const mac = isMacPlatform();
  const mod = mac ? '⌘' : 'Ctrl+';
  const taskCount = activeImportCount || attentionImportCount || importTaskCount;
  const taskText = activeImportCount ? ' 个下载中' : attentionImportCount ? ' 个需要处理' : ' 个视频任务';
  const taskDetail = [activeImportCount ? `${activeImportCount} 个视频下载中` : '', attentionImportCount ? `${attentionImportCount} 个视频任务需要处理` : ''].filter(Boolean).join('；') || `${importTaskCount} 个视频任务`;
  const videoCount = board.nodes.filter(node => node.data.kind === 'video').length;
  const breakdownCount = videoBreakdownRows(board).length;
  const hasScript = Boolean(board.storyboardScript?.trim());

  const sectionBadge = (id: ProjectSection): string | null => {
    if (id === 'canvas') return videoCount > 0 ? String(videoCount) : null;
    if (id === 'video-breakdown') return breakdownCount > 0 ? String(breakdownCount) : null;
    if (id === 'storyboard') return hasScript ? '●' : null;
    return null;
  };

  return (
    <header className={`topbar${showToggle ? ' has-toggle' : ''}`}>
      <div className="topbar-left">
        {showToggle && (
          <button type="button" className="icon-btn sidebar-toggle" aria-label={sidebarOpen ? '收起侧栏' : '展开侧栏'} title={sidebarOpen ? '收起侧栏' : '展开侧栏'} aria-expanded={sidebarOpen} onClick={() => onToggleSidebar()}>
            {sidebarOpen ? <PanelLeftClose size={16} strokeWidth={1.75} /> : <PanelLeftOpen size={16} strokeWidth={1.75} />}
          </button>
        )}
        <input data-testid="board-title" aria-label="项目名称" className="board-title" value={board.title} title={board.title || '未命名项目'} placeholder="未命名项目" disabled={readOnly} onChange={e => onRename(e.target.value)} maxLength={100} spellCheck={false} />
        {board.storage && (
          <button type="button" className="icon-btn icon-btn--sm storage-folder-button" aria-label="打开项目存储文件夹" title={board.storage.directory} onClick={() => onRevealStorage()}><FolderOpen size={15} strokeWidth={1.75} /></button>
        )}
        <SaveIndicator board={board} saveStatus={saveStatus} saveError={saveError} />
        {importTaskCount > 0 && (
          <button
            type="button"
            className={`btn btn--sm video-import-activity${activeImportCount ? ' is-active' : attentionImportCount ? ' is-attention' : ''}`}
            aria-label="查看视频下载任务"
            title={taskDetail}
            onClick={() => onOpenImports()}
          >
            {activeImportCount ? <LoaderCircle className="spin" size={14} strokeWidth={2} aria-hidden="true" /> : attentionImportCount ? <CircleAlert size={14} strokeWidth={1.75} aria-hidden="true" /> : <Video size={14} strokeWidth={1.75} aria-hidden="true" />}
            <span className="video-import-activity__count">{taskCount}</span><span className="video-import-activity__text">{taskText}</span>
          </button>
        )}
      </div>

      {onSelectSection && (
        <nav className="topbar-sections" aria-label="项目模块切换">
          {SECTION_ITEMS.map(({ id, label, keyDigit, Icon }) => {
            const active = activeSection === id;
            const badge = sectionBadge(id);
            return (
              <button
                key={id}
                type="button"
                className={`topbar-sections__item${active ? ' is-active' : ''}`}
                aria-pressed={active}
                title={`${label} (${mod}${keyDigit})`}
                onClick={() => onSelectSection(id)}
              >
                <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{label}</span>
                {badge && (
                  <small className={`topbar-sections__badge${badge === '●' ? ' is-dot' : ' tabular'}`} aria-hidden="true">
                    {badge === '●' ? null : badge}
                  </small>
                )}
              </button>
            );
          })}
        </nav>
      )}

      <div className="topbar-actions">
        {onOpenSearch && (
          <button
            type="button"
            className="topbar-search-trigger"
            aria-label={`搜索与快捷命令 (${mod}K)`}
            title={`搜索项目、逐字稿台词与快捷命令 (${mod}K)`}
            onClick={onOpenSearch}
          >
            <Search size={14} strokeWidth={1.85} aria-hidden="true" />
            <span className="topbar-search-trigger__label">搜索 / 命令</span>
            <kbd>{mac ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
        )}
        <div className="history-actions">
          <button type="button" className="icon-btn" title={`撤销 (${mod}Z)`} aria-label="撤销" disabled={!canUndo || readOnly || activeSection !== 'canvas'} onClick={() => onUndo()}><Undo2 size={16} strokeWidth={1.75} /></button>
          <button type="button" className="icon-btn" title={`重做 (${mac ? '⇧⌘Z' : 'Ctrl+Shift+Z'})`} aria-label="重做" disabled={!canRedo || readOnly || activeSection !== 'canvas'} onClick={() => onRedo()}><Redo2 size={16} strokeWidth={1.75} /></button>
        </div>
      </div>
    </header>
  );
}
