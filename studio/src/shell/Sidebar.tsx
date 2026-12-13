import { useRef, useState } from 'react';
import { ChevronLeft, Settings, Trash2 } from 'lucide-react';
import type { ProjectSection } from '../app/types';
import type { Board, Workspace } from '../model';
import BoardLibrary from '../BoardLibrary';
import MaterialsLibrary from './MaterialsLibrary';
import { MarkIcon, Wordmark } from '../icons/field-icons';

export interface SidebarProps {
  open: boolean;
  workspace: Workspace;
  board: Board;
  activeSection?: ProjectSection;
  readOnly: boolean;
  busy: boolean;
  selectedIds: string[];
  onSwitchBoard: (id: string) => void;
  onSelectSection?: (boardId: string, section: ProjectSection) => void;
  onNewBoard: () => void;
  onChangeWorkspace: (change: (workspace: Workspace) => Workspace) => void;
  onRenameBoard?: (id: string, title: string) => void;
  onDuplicateBoard?: (id: string) => void;
  onOpenSettings?: () => void;
  onRevealCard: (id: string) => void;
  onPlayCard: (id: string) => void;
  onToggleSidebar?: () => void;
}

function collapse(onToggleSidebar?: () => void) {
  if (onToggleSidebar) onToggleSidebar();
  else document.querySelector<HTMLButtonElement>('.topbar .sidebar-toggle')?.click();
}

export default function Sidebar({
  open,
  workspace,
  board,
  activeSection = 'canvas',
  readOnly,
  busy,
  selectedIds,
  onSwitchBoard,
  onSelectSection,
  onNewBoard,
  onChangeWorkspace,
  onRenameBoard,
  onDuplicateBoard,
  onOpenSettings,
  onRevealCard,
  onPlayCard,
  onToggleSidebar,
}: SidebarProps) {
  const asideRef = useRef<HTMLElement>(null);
  const trashButtonRef = useRef<HTMLButtonElement>(null);
  const [trashOpenRequest, setTrashOpenRequest] = useState(0);
  const trashCount = workspace.trash?.length ?? 0;
  const disabled = readOnly || busy;

  return (
    <>
      <aside
        ref={asideRef}
        className="sidebar"
        aria-label="工作区导航"
        inert={!open}
        aria-hidden={!open}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !matchMedia('(max-width: 999px)').matches) return;
          if ((event.target as HTMLElement).closest('select, input, [role="menu"]')) return;
          event.preventDefault();
          event.stopPropagation();
          collapse(onToggleSidebar);
          requestAnimationFrame(() => document.querySelector<HTMLElement>('.topbar .sidebar-toggle')?.focus());
        }}
      >
        <div className="sidebar-brand">
          <MarkIcon className="sidebar-brand__mark" size={24} />
          <Wordmark className="sidebar-brand__word" height={17} />
          {onToggleSidebar && (
            <button type="button" className="icon-btn icon-btn--sm sidebar-collapse" aria-label="收起侧栏" title="收起侧栏" aria-expanded={open} onClick={() => onToggleSidebar()}>
              <ChevronLeft size={16} strokeWidth={1.75} />
            </button>
          )}
        </div>
        <section className="board-navigation" aria-label="项目管理">
          <BoardLibrary
            workspace={workspace}
            disabled={disabled}
            activeSection={activeSection}
            onSwitch={onSwitchBoard}
            onSelectSection={onSelectSection}
            onNew={onNewBoard}
            onChange={onChangeWorkspace}
            onRename={onRenameBoard}
            onDuplicate={onDuplicateBoard}
            trashOpenRequest={trashOpenRequest}
            trashTriggerElement={trashButtonRef.current}
          />
        </section>
        <div className="sidebar-rule" role="separator" />
        <MaterialsLibrary key={board.id} board={board} selectedIds={selectedIds} onRevealCard={onRevealCard} onPlayCard={onPlayCard} />
        <div className="sidebar-rule sidebar-footer-rule" role="separator" />
        <div className="sidebar-footer" role="group" aria-label="回收站与设置">
          <button
            ref={trashButtonRef}
            type="button"
            className={`sidebar-footer__btn sidebar-footer__trash${trashCount > 0 ? ' has-items' : ''}`}
            aria-label={`项目回收站，${trashCount} 个项目`}
            title="项目回收站"
            disabled={disabled}
            onClick={() => setTrashOpenRequest(count => count + 1)}
          >
            <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>回收站</span>
            {trashCount > 0 && <small className="sidebar-footer__count">{trashCount}</small>}
          </button>
          <button
            type="button"
            className="sidebar-footer__btn sidebar-footer__settings"
            aria-label="打开设置"
            title="设置"
            onClick={() => onOpenSettings?.()}
          >
            <Settings size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>设置</span>
          </button>
        </div>
      </aside>
      <div className="sidebar-scrim" aria-hidden="true" onClick={() => collapse(onToggleSidebar)} />
    </>
  );
}
