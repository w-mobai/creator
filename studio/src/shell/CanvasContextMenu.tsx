import { useCallback, useMemo } from 'react';
import { ArrowDownToLine, ClipboardPaste, FolderOpen, Scan, Search, Sparkles } from 'lucide-react';
import { Menu, MenuItem, MenuSeparator, type MenuCloseReason } from '../components/Menu';
import { keyOf } from '../components/shortcut-keys';

export interface CanvasContextMenuProps {
  x: number;
  y: number;
  onOpenDownload: () => void;
  onPickFiles: () => void;
  onFit: () => void;
  onTidy?: () => void;
  canTidy?: boolean;
  onOpenSearch?: () => void;
  onClose?: () => void;
  onPaste?: () => void;
  readOnly?: boolean;
}

const askAppToClose = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));

export default function CanvasContextMenu({
  x,
  y,
  onOpenDownload,
  onPickFiles,
  onFit,
  onTidy,
  canTidy = false,
  onOpenSearch,
  onClose,
  onPaste,
  readOnly = false,
}: CanvasContextMenuProps) {
  const anchor = useMemo(() => ({ x, y }), [x, y]);
  const close = useCallback((reason: MenuCloseReason) => {
    if (onClose) onClose();
    else if (reason !== 'select') askAppToClose();
  }, [onClose]);
  const locked = readOnly ? '只读窗口' : undefined;
  return (
    <Menu label="画布操作" anchor={anchor} onClose={close} minWidth={236} className="field-menu--canvas">
      <MenuItem icon={<ArrowDownToLine size={16} strokeWidth={1.75} />} label="粘贴链接下载视频…" shortcut={keyOf('add-menu', 'A')} disabled={readOnly} reason={locked} onSelect={() => onOpenDownload()} />
      <MenuItem icon={<FolderOpen size={16} strokeWidth={1.75} />} label="选择本机视频文件…" shortcut={keyOf('pick-files', 'Ctrl O')} disabled={readOnly} reason={locked} onSelect={() => onPickFiles()} />
      {onPaste && <MenuItem icon={<ClipboardPaste size={16} strokeWidth={1.75} />} label="从剪贴板粘贴" shortcut={keyOf('paste', 'Ctrl V')} disabled={readOnly} reason={locked} onSelect={() => onPaste()} />}
      <MenuSeparator />
      {onTidy && (
        <MenuItem
          icon={<Sparkles size={16} strokeWidth={1.75} />}
          label="一键整理画布排布"
          disabled={readOnly || !canTidy}
          reason={readOnly ? locked : !canTidy ? '至少需要 2 张卡片' : undefined}
          onSelect={() => onTidy()}
        />
      )}
      <MenuItem icon={<Scan size={16} strokeWidth={1.75} />} label="查看全部" shortcut={keyOf('fit', 'F')} onSelect={() => onFit()} />
      {onOpenSearch && (
        <>
          <MenuSeparator />
          <MenuItem icon={<Search size={16} strokeWidth={1.75} />} label="搜索与快捷命令…" shortcut={keyOf('search', 'Ctrl K')} onSelect={() => onOpenSearch()} />
        </>
      )}
    </Menu>
  );
}
