import { Clapperboard, HardDrive, LayoutGrid, ListVideo, LoaderCircle } from 'lucide-react';
import type { DirectoryChoice } from '../../native/board-storage';
import NewBoardLocation from '../NewBoardLocation';
import { useModalControls } from '../shell/ModalShell';

export interface NewBoardDialogProps {
  name: string;
  onName: (name: string) => void;
  directory: DirectoryChoice | null;
  directoryError: string;
  creating: boolean;
  readOnly: boolean;
  onChooseDirectory: () => void;
  onClearDirectory: () => void;
  onCreate: () => void;
}

export default function NewBoardDialog({ name, onName, directory, directoryError, creating, readOnly, onChooseDirectory, onClearDirectory, onCreate }: NewBoardDialogProps) {
  const modal = useModalControls();
  const canCreate = !creating && !readOnly;
  const submit = () => { if (canCreate) onCreate(); };

  return (
    <form className="modal-form new-board-dialog" noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
      <header className="modal-header">
        <h2 id="modal-title" className="modal-title">新建项目</h2>
      </header>
      <div className="modal-body">
        <label className="dialog-field nb-name">
          <span>项目名称</span>
          <input
            aria-label="新项目名称"
            autoFocus
            disabled={creating}
            placeholder="给这个项目起个名字"
            value={name}
            maxLength={100}
            enterKeyHint="done"
            onChange={event => onName(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                submit();
              }
            }}
          />
        </label>
        <div className="nb-default-lists" aria-label="新建项目默认包含的列表">
          <span className="dialog-label">默认包含列表</span>
          <div className="nb-default-lists__items">
            <span className="nb-default-lists__pill"><LayoutGrid size={13} strokeWidth={1.75} aria-hidden="true" />画布</span>
            <span className="nb-default-lists__pill"><ListVideo size={13} strokeWidth={1.75} aria-hidden="true" />镜头分析</span>
            <span className="nb-default-lists__pill"><Clapperboard size={13} strokeWidth={1.75} aria-hidden="true" />分镜头</span>
          </div>
        </div>
        <NewBoardLocation location={directory} error={directoryError} disabled={creating} onChoose={onChooseDirectory} onClear={onClearDirectory} />
        {readOnly && <p className="dialog-hint nb-readonly" role="status">此窗口只读，可查看已保存内容。</p>}
      </div>
      <footer className="modal-footer">
        <span className="modal-footer-hint"><HardDrive size={14} aria-hidden="true" />保存到本机<span className="nb-enter"><kbd>Enter</kbd> 创建</span></span>
        {modal && <button type="button" className="btn btn--line" disabled={modal.locked} onClick={modal.close}>取消</button>}
        <button type="submit" className="btn btn--primary nb-create" disabled={!canCreate} title={readOnly ? '当前窗口只读' : undefined}>
          {creating && <LoaderCircle className="spin" size={16} aria-hidden="true" />}
          {creating ? '正在创建…' : '创建项目'}
        </button>
      </footer>
    </form>
  );
}
