import { ExternalLink, FolderOpen, HardDrive, RotateCcw } from 'lucide-react';
import type { VideoLibraryStorageInfo } from '../../native/contracts';
import { useModalControls } from '../shell/ModalShell';
import DeepSeekKeyField from './DeepSeekKeyField';

export interface SettingsDialogProps {
  readOnly: boolean;
  busy: boolean;
  videoStorage?: VideoLibraryStorageInfo | null;
  changingVideoStorage?: boolean;
  onChooseVideoStorage?: () => void;
  onResetVideoStorage?: () => void;
  onRevealVideoStorage?: () => void;
}

export default function SettingsDialog({
  readOnly,
  busy,
  videoStorage,
  changingVideoStorage = false,
  onChooseVideoStorage,
  onResetVideoStorage,
  onRevealVideoStorage,
}: SettingsDialogProps) {
  const modal = useModalControls();
  const disabled = readOnly || busy || changingVideoStorage;

  return (
    <>
      <header className="modal-header">
        <h2 id="modal-title" className="modal-title">设置</h2>
        <p className="modal-subtitle">管理视频保存位置和文案拆解密钥。</p>
      </header>
      <div className="modal-body settings-dialog">
        <section className="settings-section" aria-labelledby="settings-video-storage-title">
          <div className="settings-section__head">
            <h3 className="dialog-section-title" id="settings-video-storage-title">视频保存位置</h3>
            {videoStorage && (
              <span className="settings-storage-badge">
                {videoStorage.isCustom ? '自定义文件夹' : '默认素材库'}
              </span>
            )}
          </div>

          {videoStorage ? (
            <>
              <div className="directory-picker settings-storage__row">
                <button
                  type="button"
                  data-autofocus
                  className="new-board-location__choose"
                  disabled={disabled}
                  onClick={() => onChooseVideoStorage?.()}
                  aria-label="选择视频默认保存文件夹"
                  title={videoStorage.directory}
                >
                  <FolderOpen size={16} aria-hidden="true" />
                  <span className="directory-path">{videoStorage.directory}</span>
                  <span className="new-board-location__action">
                    {changingVideoStorage ? '切换中…' : '更换文件夹'}
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-btn directory-clear"
                  aria-label="在访达中打开视频保存位置"
                  title={`在访达中打开：${videoStorage.directory}`}
                  onClick={() => onRevealVideoStorage?.()}
                >
                  <ExternalLink size={15} aria-hidden="true" />
                </button>
                {videoStorage.isCustom && (
                  <button
                    type="button"
                    className="icon-btn directory-clear"
                    disabled={disabled}
                    aria-label="恢复默认视频保存位置"
                    title="恢复默认保存位置"
                    onClick={() => onResetVideoStorage?.()}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              <p className="dialog-hint settings-storage__hint">
                {videoStorage.isCustom
                  ? '新下载或导入的视频会按原视频名称保存在此文件夹中；之前已保存的视频仍可正常播放。'
                  : '当前使用内置默认素材库；点击上方「更换文件夹」可改为你指定的本机目录。'}
              </p>
            </>
          ) : (
            <div className="imp-notice">
              <HardDrive size={15} aria-hidden="true" />
              <div className="imp-notice__copy">
                <p>自定义视频保存文件夹需要在创作家桌面版中使用。</p>
              </div>
            </div>
          )}
        </section>
        <DeepSeekKeyField />
      </div>
      {modal && (
        <footer className="modal-footer">
          <span className="modal-footer-hint">
            <HardDrive size={14} aria-hidden="true" />设置自动保存在本机
          </span>
          <button type="button" className="btn btn--primary" onClick={modal.close}>完成</button>
        </footer>
      )}
    </>
  );
}
