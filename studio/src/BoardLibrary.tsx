import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, DragEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronDown, ChevronRight, Clapperboard, Copy, Download, Folder, GripVertical, LayoutGrid, ListVideo, MoreHorizontal, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import type { Workspace, Board } from './model';
import type { ProjectSection } from './app/types';
import { emptyTrash, moveBoard, purgeTrashedBoard, restoreBoard, sortBoards, trashBoard, TRASH_LIMIT } from './workspace-organization';
import { isNative } from './native';
import { showToast } from './shell/Toasts';
import InspectorDialog from './InspectorDialog';

interface Props {
  workspace: Workspace;
  disabled: boolean;
  activeSection?: ProjectSection;
  onSwitch(id: string): void;
  onSelectSection?(boardId: string, section: ProjectSection): void;
  onNew(): void;
  onChange(change: (workspace: Workspace) => Workspace): void;
  /** Renames a project. The active project goes through board history (one undo step); without it the workspace is changed directly. */
  onRename?(id: string, title: string): void;
  /** Duplicates a project (media, ids and folder storage are App concerns). The menu item appears only when provided. */
  onDuplicate?(id: string): void;
  /** Opens the export flow for a project. The menu item appears only when provided. */
  onExport?(id: string): void;
  /** Incremented when the sidebar footer's bottom-left Trash button is clicked. */
  trashOpenRequest?: number;
  /** Reference to the external Trash button so closing the dialog restores focus to it. */
  trashTriggerElement?: HTMLButtonElement | null;
}
type Menu = { kind: 'board' | 'sort'; id?: string; x: number; y: number };
type Dialog = { kind: 'rename'; board: Board } | { kind: 'delete'; board: Board } | { kind: 'trash' } | { kind: 'purge'; board: Board } | { kind: 'empty-trash' } | null;
type DropTarget = { id: string; position: 'before' | 'after' } | null;

const PROJECT_SECTIONS: readonly { id: ProjectSection; label: string }[] = [
  { id: 'canvas', label: '画布' },
  { id: 'video-breakdown', label: '镜头分析' },
  { id: 'storyboard', label: '分镜头' },
];

const untitled = (board: Board) => board.title || '未命名项目';
const cardCount = (board: Board) => board.nodes.filter(node => node.data.kind !== 'frame').length;
const cardSummary = (board: Board) => { const count = cardCount(board); return count ? `${count} 张卡片` : '空项目'; };
const flattenGroups = (workspace: Workspace): Workspace => (
  workspace.groups?.length || workspace.boards.some(item => item.groupId)
    ? { ...workspace, groups: undefined, boards: workspace.boards.map(item => item.groupId ? { ...item, groupId: undefined } : item) }
    : workspace
);

function SectionIcon({ section }: { section: ProjectSection }) {
  if (section === 'video-breakdown') return <ListVideo size={14} strokeWidth={1.75} />;
  if (section === 'storyboard') return <Clapperboard size={14} strokeWidth={1.75} />;
  return <LayoutGrid size={14} strokeWidth={1.75} />;
}

/** Unresolved native media and failed covers keep a clean project folder silhouette. */
function BoardCover({ cover }: { cover?: string }) {
  const [failed, setFailed] = useState<string>();
  const readable = cover && !/^(?:media|field-media):/i.test(cover) && cover !== failed;
  return <span className="board-nav__icon" aria-hidden="true">{readable
    ? <img className="board-cover" src={cover} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(cover)} />
    : <Folder size={15} strokeWidth={1.75} />}</span>;
}

function MenuItem({ icon, children, danger, ...rest }: { icon?: ReactNode; danger?: boolean; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" role="menuitem" className={`board-menu-item${danger ? ' danger-action' : ''}`} {...rest}><span className="board-menu-icon" aria-hidden="true">{icon}</span><span className="board-menu-label">{children}</span></button>;
}

/** 项目树支持切换项目内页面、排序、拖动、“…”菜单与回收站。 */
export default function BoardLibrary({
  workspace,
  disabled,
  activeSection = 'canvas',
  onSwitch,
  onSelectSection,
  onNew,
  onChange,
  onRename,
  onDuplicate,
  onExport,
  trashOpenRequest = 0,
  trashTriggerElement = null,
}: Props) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState('');
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
  const [projectFilter, setProjectFilter] = useState('');
  const dragging = useRef<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  const isMenuOpen = (kind: Menu['kind'], id?: string) => menu?.kind === kind && menu.id === id;

  // Expand the active project when it changes so its pages are visible.
  useEffect(() => {
    if (!workspace.activeBoardId) return;
    setCollapsedProjects(prev => {
      if (!prev.has(workspace.activeBoardId)) return prev;
      const next = new Set(prev);
      next.delete(workspace.activeBoardId);
      return next;
    });
  }, [workspace.activeBoardId]);

  const handledTrashRequest = useRef(trashOpenRequest);
  useEffect(() => {
    if (trashOpenRequest === handledTrashRequest.current) return;
    handledTrashRequest.current = trashOpenRequest;
    dialogTrigger.current = trashTriggerElement;
    setMenu(null);
    setDialog({ kind: 'trash' });
  }, [trashOpenRequest, trashTriggerElement]);

  const toggleProjectCollapsed = (id: string) => {
    setCollapsedProjects(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectProjectSection = (boardId: string, section: ProjectSection) => {
    setCollapsedProjects(prev => {
      if (!prev.has(boardId)) return prev;
      const next = new Set(prev);
      next.delete(boardId);
      return next;
    });
    if (onSelectSection) onSelectSection(boardId, section);
    else onSwitch(boardId);
  };

  const restoreFocus = (trigger: HTMLButtonElement | null) => {
    if (trigger?.isConnected && !trigger.disabled) trigger.focus();
    else (document.querySelector<HTMLButtonElement>('.project-subitem[aria-current="page"]:not(:disabled)') ?? document.querySelector<HTMLButtonElement>('.board-nav[aria-current="page"]:not(:disabled)') ?? document.querySelector<HTMLButtonElement>('.board-section-title button:not(:disabled)'))?.focus();
  };
  const closeMenu = (returnFocus = true) => {
    const trigger = menuTrigger.current;
    setMenu(null);
    if (returnFocus) requestAnimationFrame(() => restoreFocus(trigger));
  };
  const closeDialog = () => {
    const trigger = dialogTrigger.current;
    setDialog(null);
    requestAnimationFrame(() => restoreFocus(trigger));
  };
  const openDialog = (next: NonNullable<Dialog>, trigger = menuTrigger.current) => {
    dialogTrigger.current = trigger;
    if (trigger?.isConnected) trigger.focus();
    setMenu(null);
    setDialog(next);
  };
  const launchMenu = (kind: Menu['kind'], button: HTMLButtonElement, id?: string) => {
    if (isMenuOpen(kind, id)) { closeMenu(); return; }
    menuTrigger.current = button;
    const rect = button.getBoundingClientRect();
    setMenu({ kind, id, x: rect.left, y: rect.bottom + 6 });
  };
  useLayoutEffect(() => {
    if (!menu) return;
    const position = () => {
      const popover = menuRef.current;
      if (!popover) return;
      const rect = popover.getBoundingClientRect();
      const anchor = menuTrigger.current?.getBoundingClientRect();
      const preferred = anchor ? (menu.kind === 'sort' ? anchor.left : anchor.right - rect.width) : menu.x;
      const below = (anchor?.bottom ?? menu.y - 6) + 6;
      const top = below + rect.height > innerHeight - 8 && anchor && anchor.top - rect.height - 6 >= 8 ? anchor.top - rect.height - 6 : below;
      popover.style.left = `${Math.max(8, Math.min(preferred, innerWidth - rect.width - 8))}px`;
      popover.style.top = `${Math.max(8, Math.min(top, innerHeight - rect.height - 8))}px`;
    };
    position();
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    return () => { window.removeEventListener('resize', position); document.removeEventListener('scroll', position, true); };
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const close = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node) && !(event.target as Element)?.closest('[data-board-menu]')) setMenu(null); };
    document.addEventListener('pointerdown', close); return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  const commit = (action: (workspace: Workspace) => Workspace, returnFocus = true) => { closeMenu(returnFocus); onChange(action); };
  const apply = (action: (workspace: Workspace) => Workspace) => {
    let applied = false;
    commit(current => { const next = action(current); applied = next !== current; return next; }, false);
    return applied;
  };
  const renameDialog = (board: Board) => {
    setName(board.title);
    openDialog({ kind: 'rename', board });
  };
  const saveName = () => {
    const title = name.trim();
    if (!title || dialog?.kind !== 'rename') return;
    closeMenu(false);
    if (onRename) onRename(dialog.board.id, title.slice(0, 100));
    else onChange(current => ({ ...current, boards: current.boards.map(board => board.id === dialog.board.id ? { ...board, title: title.slice(0, 100), updatedAt: new Date().toISOString() } : board) }));
    closeDialog();
  };
  const drop = (event: DragEvent, targetId: string) => {
    event.preventDefault(); event.stopPropagation(); const id = dragging.current;
    if (id && !disabled) {
      const rect = event.currentTarget.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      commit(current => moveBoard(flattenGroups(current), id, targetId, undefined, after), false);
    }
    dragging.current = null; setDraggedId(null); setDropTarget(null);
  };
  const dragOver = (event: DragEvent, id: string) => {
    if (!dragging.current || disabled) return;
    event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move';
    if (dragging.current === id) { setDropTarget(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    setDropTarget({ id, position: event.clientY > rect.top + rect.height / 2 ? 'after' : 'before' });
  };
  const dragLeave = (event: DragEvent, id: string) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(current => current?.id === id ? null : current);
  };

  const renderBoard = (board: Board) => {
    const active = workspace.activeBoardId === board.id;
    const collapsed = collapsedProjects.has(board.id);
    const title = untitled(board);
    const sectionsId = `${menuId}-sections-${board.id}`;

    return (
      <div
        key={board.id}
        className={`project-block${active ? ' is-project-current' : ''}`}
      >
        <div
          className={`board-row project-row${active && collapsed ? ' active is-current' : ''}${active ? ' is-project-active' : ''}${draggedId === board.id ? ' is-dragging' : ''}${dropTarget?.id === board.id ? ` drop-${dropTarget.position}` : ''}`}
          onDragOver={event => dragOver(event, board.id)}
          onDragLeave={event => dragLeave(event, board.id)}
          onDrop={event => drop(event, board.id)}
        >
          <button
            type="button"
            className="board-nav"
            title={title}
            aria-current={active && collapsed ? 'page' : undefined}
            aria-expanded={!collapsed}
            aria-controls={collapsed ? undefined : sectionsId}
            onClick={() => toggleProjectCollapsed(board.id)}
            disabled={disabled}
          >
            {collapsed
              ? <ChevronRight className="board-nav__chevron" size={13} strokeWidth={2} aria-hidden="true" />
              : <ChevronDown className="board-nav__chevron" size={13} strokeWidth={2} aria-hidden="true" />}
            <BoardCover cover={board.cover} />
            <span className="board-nav__label">{title}</span>
          </button>
          {/* Pointer-only reorder handle; keyboard users move projects from the "…" menu (上移 / 下移). */}
          <button
            type="button"
            className="board-grip"
            tabIndex={-1}
            draggable={!disabled}
            disabled={disabled}
            aria-label={`拖动排序：${title}`}
            title="拖动排序；也可在“…”菜单中上移、下移"
            onDragStart={event => {
              closeMenu(false);
              dragging.current = board.id;
              setDraggedId(board.id);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('application/x-field-board', board.id);
            }}
            onDragEnd={() => {
              dragging.current = null;
              setDraggedId(null);
              setDropTarget(null);
            }}
          >
            <GripVertical size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="board-row-more"
            data-board-menu
            aria-label={`项目操作：${title}`}
            title="项目操作"
            aria-haspopup="menu"
            aria-expanded={isMenuOpen('board', board.id)}
            aria-controls={isMenuOpen('board', board.id) ? menuId : undefined}
            disabled={disabled}
            onClick={event => launchMenu('board', event.currentTarget, board.id)}
          >
            <MoreHorizontal size={16} strokeWidth={1.75} />
          </button>
        </div>

        {!collapsed && (
          <div id={sectionsId} className="project-sublist" role="list" aria-label={`${title} 列表`}>
            {PROJECT_SECTIONS.map(item => {
              const isSectionActive = active && activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="listitem"
                  className={`project-subitem${isSectionActive ? ' active is-current' : ''}`}
                  aria-current={isSectionActive ? 'page' : undefined}
                  disabled={disabled}
                  onClick={() => selectProjectSection(board.id, item.id)}
                >
                  <span className="project-subitem__icon" aria-hidden="true">
                    <SectionIcon section={item.id} />
                  </span>
                  <span className="project-subitem__label">{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const menuBoard = workspace.boards.find(board => board.id === menu?.id);
  const peers = workspace.boards;
  const peerIndex = peers.findIndex(board => board.id === menu?.id);
  const trashCount = workspace.trash?.length ?? 0;
  const visibleBoards = projectFilter.trim()
    ? workspace.boards.filter(board => untitled(board).toLowerCase().includes(projectFilter.trim().toLowerCase()))
    : workspace.boards;

  return <>
    <div className="board-section-title">
      <span className="sidebar-section-label">项目</span>
      <div className="board-section-actions">
        <button type="button" className="icon-btn icon-btn--xs is-quiet" data-board-menu aria-label="项目排序" title="项目排序" aria-haspopup="menu" aria-expanded={isMenuOpen('sort')} aria-controls={isMenuOpen('sort') ? menuId : undefined} disabled={disabled} onClick={event => launchMenu('sort', event.currentTarget)}><ArrowDownUp size={14} strokeWidth={1.75}/></button>
        <button type="button" className="icon-btn icon-btn--xs new-board" title={isNative() ? '新建项目 (Ctrl+N)' : '新建项目'} aria-label="新建项目" disabled={disabled} onClick={onNew}><Plus size={16} strokeWidth={1.75}/></button>
      </div>
    </div>
    {workspace.boards.length >= 5 && (
      <div className="library-filter library-filter--boards">
        <Search size={13} strokeWidth={1.85} aria-hidden="true" />
        <input
          type="text"
          value={projectFilter}
          onChange={e => setProjectFilter(e.target.value)}
          placeholder="筛选项目…"
          aria-label="筛选项目列表"
        />
        {projectFilter && (
          <button type="button" className="library-filter__clear" aria-label="清空项目筛选" onClick={() => setProjectFilter('')}>
            <X size={12} aria-hidden="true" />
          </button>
        )}
      </div>
    )}
    <nav className="board-list" aria-label="项目列表">
      {visibleBoards.map(board => renderBoard(board))}
      {!visibleBoards.length && <p className="library-empty">无匹配项目</p>}
    </nav>
    {menu && createPortal(<div id={menuId} ref={menuRef} className="board-popover" role="menu" aria-label={menu.kind === 'sort' ? '项目排序方式' : '项目管理'} style={{ left: Math.max(8, menu.x), top: Math.max(8, menu.y) }} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closeMenu(); return; }
      if (event.key === 'Tab') {
        event.preventDefault();
        const trigger = menuTrigger.current;
        const focusable = [...document.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [contenteditable="true"], [tabindex]')].filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0 && !menuRef.current?.contains(element));
        const index = focusable.indexOf(trigger!);
        const next = focusable[index + (event.shiftKey ? -1 : 1)];
        closeMenu(false);
        requestAnimationFrame(() => next?.isConnected ? next.focus() : restoreFocus(trigger));
        return;
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }
    }}>
      {menu.kind === 'sort' ? <>
        <p className="board-menu-heading">排列项目顺序</p>
        <MenuItem onClick={() => commit(current => sortBoards(flattenGroups(current), 'name'))}>按名称排序</MenuItem>
        <MenuItem onClick={() => commit(current => sortBoards(flattenGroups(current), 'updated'))}>按最近更新排序</MenuItem>
        <small className="board-menu-note">也可以拖动项目上的手柄排序</small>
      </> : menuBoard ? <>
        <MenuItem icon={<Pencil size={16} strokeWidth={1.75}/>} onClick={() => renameDialog(menuBoard)}>重命名</MenuItem>
        {onDuplicate && <MenuItem icon={<Copy size={16} strokeWidth={1.75}/>} onClick={() => { closeMenu(false); onDuplicate(menuBoard.id); }}>复制项目</MenuItem>}
        {onExport && <MenuItem icon={<Download size={16} strokeWidth={1.75}/>} onClick={() => { closeMenu(false); onExport(menuBoard.id); }}>导出…</MenuItem>}
        <div className="board-menu-rule" role="separator"/>
        <MenuItem icon={<ArrowUp size={16} strokeWidth={1.75}/>} disabled={peerIndex <= 0} onClick={() => commit(current => moveBoard(flattenGroups(current), menuBoard.id, peers[peerIndex - 1]?.id))}>上移项目</MenuItem>
        <MenuItem icon={<ArrowDown size={16} strokeWidth={1.75}/>} disabled={peerIndex >= peers.length - 1} onClick={() => commit(current => moveBoard(flattenGroups(current), menuBoard.id, peers[peerIndex + 1]?.id, undefined, true))}>下移项目</MenuItem>
        <div className="board-menu-rule" role="separator"/>
        <MenuItem danger icon={<Trash2 size={16} strokeWidth={1.75}/>} onClick={() => openDialog({ kind: 'delete', board: menuBoard })}>删除项目</MenuItem>
      </> : null}
    </div>, document.body)}
    {dialog?.kind === 'rename' && <InspectorDialog title="重命名项目" onCancel={closeDialog} className="board-management-dialog">
      <label className="field field-label"><span className="field__label">新名称</span><input className="input" data-autofocus value={name} maxLength={100} placeholder="给这个项目起个名字" onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && name.trim()) { event.preventDefault(); saveName(); } }}/></label>
      <footer><button type="button" className="btn btn--line" onClick={closeDialog}>取消</button><button type="button" className="btn btn--primary" disabled={!name.trim()} onClick={saveName}>保存名称</button></footer>
    </InspectorDialog>}
    {dialog?.kind === 'delete' && (trashCount >= TRASH_LIMIT
      ? <InspectorDialog title="回收站已满" onCancel={closeDialog} className="board-management-dialog">
        <p className="board-dialog-copy">回收站最多放 {TRASH_LIMIT} 个项目。先在回收站里永久删除不再需要的项目，再删除“{untitled(dialog.board)}”。</p>
        <footer><button type="button" className="btn btn--line" data-autofocus onClick={closeDialog}>取消</button><button type="button" className="btn btn--primary" onClick={() => setDialog({ kind: 'trash' })}>打开回收站</button></footer>
      </InspectorDialog>
      : <InspectorDialog title="删除这个项目？" onCancel={closeDialog} className="board-management-dialog">
        <p className="board-dialog-copy">{cardCount(dialog.board) ? `“${untitled(dialog.board)}”和其中 ${cardCount(dialog.board)} 张卡片将移入回收站，随时可以恢复。` : `“${untitled(dialog.board)}”是一个空项目，将移入回收站，随时可以恢复。`}</p>
        {dialog.board.storage && <p className="board-dialog-note">自定义文件夹里的文件会保留。</p>}
        <footer><button type="button" className="btn btn--line" data-autofocus onClick={closeDialog}>取消</button><button type="button" className="btn btn--danger" onClick={() => { const id = dialog.board.id; const moved = apply(current => trashBoard(current, id)); closeDialog(); if (moved) showToast('已移入回收站', { undo: () => onChange(current => restoreBoard(current, id)) }); }}>移入回收站</button></footer>
      </InspectorDialog>)}
    {dialog?.kind === 'trash' && <InspectorDialog title="项目回收站" onCancel={closeDialog} className="board-management-dialog board-trash-dialog">
      <p className="board-dialog-note">恢复后，项目内的画布卡片、素材和连线一起回到工作区。</p>
      {trashCount >= TRASH_LIMIT && <p className="board-dialog-note">回收站已满 {TRASH_LIMIT} 个。永久删除不再需要的项目后，才能再删除项目。</p>}
      <div className="board-trash-list">{workspace.trash?.length ? [...workspace.trash].reverse().map(entry => <article key={entry.board.id}>
        <div><strong title={untitled(entry.board)}>{untitled(entry.board)}</strong><small>{cardSummary(entry.board)}，删除于 {new Date(entry.deletedAt).toLocaleDateString('zh-CN')}</small></div>
        <button type="button" className="btn btn--line btn--sm" onClick={() => { const restored = apply(current => restoreBoard(current, entry.board.id)); closeDialog(); if (restored) showToast(`已恢复「${untitled(entry.board)}」`); }}><RotateCcw size={14} strokeWidth={1.75}/>恢复项目</button>
        <button type="button" className="icon-btn icon-btn--sm board-trash-purge" aria-label={`永久删除：${untitled(entry.board)}`} title="永久删除" onClick={() => setDialog({ kind: 'purge', board: entry.board })}><Trash2 size={16} strokeWidth={1.75}/></button>
      </article>) : <p className="board-empty-trash">回收站是空的。删除的项目会先放在这里。</p>}</div>
      {trashCount > 0 && <footer><button type="button" className="btn btn--danger btn--sm" onClick={() => setDialog({ kind: 'empty-trash' })}>清空回收站…</button></footer>}
    </InspectorDialog>}
    {dialog?.kind === 'purge' && <InspectorDialog title="永久删除这个项目？" onCancel={() => setDialog({ kind: 'trash' })} closeLabel="取消并回到回收站" className="board-management-dialog">
      <p className="board-dialog-copy">{cardCount(dialog.board) ? `“${untitled(dialog.board)}”和其中 ${cardCount(dialog.board)} 张卡片，连同它们的素材和连线，会被永久删除。` : `空项目“${untitled(dialog.board)}”会被永久删除。`}</p>
      <p className="board-dialog-note">永久删除后无法撤销，也不能从回收站恢复。{dialog.board.storage ? '自定义文件夹里的文件会保留。' : ''}</p>
      <footer><button type="button" className="btn btn--line" data-autofocus onClick={() => setDialog({ kind: 'trash' })}>取消</button><button type="button" className="btn btn--danger" onClick={() => { const board = dialog.board; const removed = apply(current => purgeTrashedBoard(current, board.id)); if (trashCount > 1) setDialog({ kind: 'trash' }); else closeDialog(); if (removed) showToast(`已永久删除「${untitled(board)}」`); }}>永久删除</button></footer>
    </InspectorDialog>}
    {dialog?.kind === 'empty-trash' && <InspectorDialog title="清空回收站？" onCancel={() => setDialog({ kind: 'trash' })} closeLabel="取消并回到回收站" className="board-management-dialog">
      <p className="board-dialog-copy">回收站里的 {trashCount} 个项目，连同其中的卡片、素材和连线，会被永久删除。</p>
      <p className="board-dialog-note">清空后无法撤销，也不能再恢复。</p>
      <footer><button type="button" className="btn btn--line" data-autofocus onClick={() => setDialog({ kind: 'trash' })}>取消</button><button type="button" className="btn btn--danger" onClick={() => { const count = trashCount; const removed = apply(emptyTrash); closeDialog(); if (removed) showToast(`已永久删除 ${count} 个项目`); }}>清空回收站</button></footer>
    </InspectorDialog>}
  </>;
}
