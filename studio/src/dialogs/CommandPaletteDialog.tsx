import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownToLine,
  Clapperboard,
  FileText,
  FileVideo,
  Film,
  Folder,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  ListTree,
  ListVideo,
  Magnet,
  Play,
  Scan,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type { Board, Workspace } from '../model';
import type { ProjectSection } from '../app/types';
import {
  buildCommandPaletteResults,
  GROUP_LABELS,
  type CommandActionId,
  type CommandActionSpec,
  type CommandItemGroup,
  type CommandPaletteItem,
} from '../command-palette';
import { isMacPlatform } from './shortcuts';

export interface CommandPaletteDialogProps {
  workspace: Workspace;
  board: Board;
  activeSection: ProjectSection;
  readOnly: boolean;
  smartSnap: boolean;
  removedVideoCount: number;
  onClose: () => void;
  onRunAction: (actionId: CommandActionId) => void;
  onSelectCard: (nodeId: string) => void;
  onJumpTranscriptLine: (transcriptId: string, videoId: string | undefined, time: number) => void;
  onSwitchBoard: (boardId: string) => void;
}

function highlightText(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const firstToken = q.split(/\s+/)[0];
  if (!firstToken) return text;
  const index = text.toLowerCase().indexOf(firstToken.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="cmd-palette__mark">{text.slice(index, index + firstToken.length)}</mark>
      {text.slice(index + firstToken.length)}
    </>
  );
}

function itemIcon(item: CommandPaletteItem): ReactNode {
  if (item.payload.kind === 'board') return <Folder size={15} strokeWidth={1.75} />;
  if (item.payload.kind === 'transcript-line') return <Play size={14} strokeWidth={2} />;
  if (item.payload.kind === 'card') {
    if (item.payload.cardKind === 'video') return <Film size={15} strokeWidth={1.75} />;
    if (item.payload.cardKind === 'transcript') return <FileText size={15} strokeWidth={1.75} />;
    if (item.payload.cardKind === 'analysis') return <ListTree size={15} strokeWidth={1.75} />;
    return <LayoutGrid size={15} strokeWidth={1.75} />;
  }
  switch (item.payload.actionId) {
    case 'import-video': return <ArrowDownToLine size={15} strokeWidth={1.85} />;
    case 'pick-local-video': return <HardDrive size={15} strokeWidth={1.75} />;
    case 'new-board': return <FolderPlus size={15} strokeWidth={1.75} />;
    case 'section-canvas': return <LayoutGrid size={15} strokeWidth={1.75} />;
    case 'section-breakdown': return <ListVideo size={15} strokeWidth={1.75} />;
    case 'section-storyboard': return <Clapperboard size={15} strokeWidth={1.75} />;
    case 'fit-canvas': return <Scan size={15} strokeWidth={1.75} />;
    case 'tidy-canvas': return <Sparkles size={15} strokeWidth={1.75} />;
    case 'toggle-snap': return <Magnet size={15} strokeWidth={1.75} />;
    case 'open-drafts': return <FileVideo size={15} strokeWidth={1.75} />;
    case 'open-settings': return <Settings size={15} strokeWidth={1.75} />;
  }
}

export default function CommandPaletteDialog({
  workspace,
  board,
  activeSection,
  readOnly,
  smartSnap,
  removedVideoCount,
  onClose,
  onRunAction,
  onSelectCard,
  onJumpTranscriptLine,
  onSwitchBoard,
}: CommandPaletteDialogProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const mac = isMacPlatform();
  const mod = mac ? '⌘' : 'Ctrl+';

  const actions = useMemo<CommandActionSpec[]>(() => [
    { id: 'import-video', title: '导入视频链接或本机视频', subtitle: '支持抖音、小红书、B站、YouTube 等链接下载', shortcut: 'A', keywords: 'download import video link 下载 视频 导入', disabled: readOnly },
    { id: 'pick-local-video', title: '选择本机视频文件', subtitle: '直接导入 MP4 / MOV / WebM / MKV 到画布', shortcut: `${mod}O`, keywords: 'local file upload 本地 文件', disabled: readOnly },
    { id: 'section-canvas', title: '切换到「画布」', subtitle: '摆放视频、逐字稿与 AI 文案拆解卡片', shortcut: `${mod}1`, keywords: 'canvas 画布 视图' },
    { id: 'section-breakdown', title: '切换到「镜头分析」', subtitle: '整理拉片截帧标签与设计/动画拆解表', shortcut: `${mod}2`, keywords: 'breakdown shot 镜头 拉片 表格' },
    { id: 'section-storyboard', title: '切换到「分镜头」', subtitle: '撰写口播脚本、估算时长与分镜卡片预览', shortcut: `${mod}3`, keywords: 'storyboard script 分镜 脚本 创作' },
    { id: 'fit-canvas', title: '查看全部画布卡片', subtitle: '自适应缩放以完整查看当前项目内容', shortcut: 'F', keywords: 'fit zoom all 适应 全部', disabled: activeSection !== 'canvas' },
    { id: 'tidy-canvas', title: '一键整齐排布画布', subtitle: '按行列自动整理当前画布卡片并消除重叠', keywords: 'tidy arrange align layout 整理 排列 对齐', disabled: readOnly || activeSection !== 'canvas' || board.nodes.length < 2 },
    { id: 'toggle-snap', title: smartSnap ? '关闭智能贴齐' : '开启智能贴齐', subtitle: '拖动卡片时自动吸附对齐参考线', keywords: 'snap magnet 吸附 贴齐', disabled: activeSection !== 'canvas' },
    { id: 'new-board', title: '新建项目', subtitle: '创建一个新的视频创作项目', shortcut: `${mod}N`, keywords: 'new project board 新建 项目', disabled: readOnly },
    { id: 'open-drafts', title: `查看已移除视频${removedVideoCount ? ` (${removedVideoCount})` : ''}`, subtitle: '恢复暂存视频或彻底清理磁盘空间', keywords: 'draft trash removed 已移除 恢复 清理', disabled: readOnly },
    { id: 'open-settings', title: '打开设置', subtitle: '视频保存位置与 DeepSeek 密钥设置', keywords: 'settings config key 设置 密钥 路径' },
  ], [activeSection, board.nodes.length, mod, readOnly, removedVideoCount, smartSnap]);

  const results = useMemo(
    () => buildCommandPaletteResults({ query, workspace, board, activeSection, actions }),
    [actions, activeSection, board, query, workspace],
  );

  const clampedIndex = results.length ? Math.min(activeIndex, results.length - 1) : -1;

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (clampedIndex < 0 || !listRef.current) return;
    const item = listRef.current.querySelector<HTMLElement>(`[data-cmd-index="${clampedIndex}"]`);
    item?.scrollIntoView({ block: 'nearest' });
  }, [clampedIndex]);

  const execute = (item: CommandPaletteItem) => {
    onClose();
    if (item.payload.kind === 'action') {
      onRunAction(item.payload.actionId);
    } else if (item.payload.kind === 'card') {
      onSelectCard(item.payload.nodeId);
    } else if (item.payload.kind === 'transcript-line') {
      onJumpTranscriptLine(item.payload.transcriptId, item.payload.videoId, item.payload.time);
    } else if (item.payload.kind === 'board') {
      onSwitchBoard(item.payload.boardId);
    }
  };

  // Preserve visual grouping while keeping a flat index for keyboard navigation.
  const grouped = useMemo(() => {
    const groups: { group: CommandItemGroup; entries: { item: CommandPaletteItem; index: number }[] }[] = [];
    results.forEach((item, index) => {
      const last = groups[groups.length - 1];
      if (last && last.group === item.group) last.entries.push({ item, index });
      else groups.push({ group: item.group, entries: [{ item, index }] });
    });
    return groups;
  }, [results]);

  return (
    <div className="cmd-palette">
      <h2 id="modal-title" className="sr-only">搜索与快捷命令</h2>
      <div className="cmd-palette__search">
        <Search size={17} strokeWidth={1.85} className="cmd-palette__search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          data-autofocus
          autoFocus
          className="cmd-palette__input"
          placeholder="搜索项目、视频、逐字稿台词，或输入命令…"
          aria-label="搜索项目、卡片、逐字稿或快捷命令"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (results.length) setActiveIndex(prev => (prev + 1) % results.length);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (results.length) setActiveIndex(prev => (prev - 1 + results.length) % results.length);
            } else if (e.key === 'Enter' && clampedIndex >= 0 && results[clampedIndex]) {
              e.preventDefault();
              execute(results[clampedIndex]);
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="icon-btn icon-btn--xs cmd-palette__clear"
            aria-label="清空搜索"
            onClick={() => { setQuery(''); inputRef.current?.focus(); }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      <div ref={listRef} className="cmd-palette__list" role="listbox" aria-label="搜索结果">
        {grouped.length === 0 ? (
          <div className="cmd-palette__empty">
            <p>未找到与「{query}」匹配的内容</p>
            <span>试试搜索视频标题、逐字稿里的关键词，或“整理”、“镜头分析”、“导入”等命令</span>
          </div>
        ) : (
          grouped.map(section => (
            <div key={section.group} className="cmd-palette__group">
              <div className="cmd-palette__group-label">{GROUP_LABELS[section.group]}</div>
              {section.entries.map(({ item, index }) => {
                const active = index === clampedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-cmd-index={index}
                    className={`cmd-palette__item${active ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => execute(item)}
                  >
                    <span className={`cmd-palette__icon is-${item.group}`} aria-hidden="true">
                      {itemIcon(item)}
                    </span>
                    <span className="cmd-palette__copy">
                      <span className="cmd-palette__title">{highlightText(item.title, query)}</span>
                      {item.subtitle && <span className="cmd-palette__sub">{item.subtitle}</span>}
                    </span>
                    {item.badge && <span className="cmd-palette__badge tabular">{item.badge}</span>}
                    {item.shortcut && <kbd className="cmd-palette__kbd">{item.shortcut}</kbd>}
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>

      <footer className="cmd-palette__footer">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>Enter</kbd> 执行 / 跳转</span>
        <span><kbd>Esc</kbd> 关闭</span>
      </footer>
    </div>
  );
}
