import { ArrowDownToLine, HardDrive, Upload } from 'lucide-react';
import { sharedLinks, videoPlatform, VIDEO_BATCH_LIMIT } from '../app/video-links';
import { VideoIcon } from '../icons/field-icons';
import { isMacPlatform } from './shortcuts';
import { Words } from '../cards/Words';

export interface ImportDialogProps {
  value: string;
  onTextChange: (value: string) => void;
  error: string;
  videoAvailable: boolean;
  readOnly: boolean;
  busy: boolean;
  onPickFiles: () => void;
  onSubmitLink: () => void;
}

function detectedLinks(value: string): string {
  const links = sharedLinks(value);
  if (!links.length) return '粘贴包含 http 或 https 的完整视频链接或分享文案';
  const platforms = [...new Set(links.map(videoPlatform))].slice(0, 4);
  const over = links.length > VIDEO_BATCH_LIMIT ? `，请分成每批 ${VIDEO_BATCH_LIMIT} 个以内` : '';
  return `识别到 ${links.length} 个链接${platforms.length ? `：${platforms.join('、')}` : ''}${over}`;
}

export default function ImportDialog({
  value,
  onTextChange,
  error,
  videoAvailable,
  readOnly,
  busy,
  onPickFiles,
  onSubmitLink,
}: ImportDialogProps) {
  return (
    <>
      <header className="modal-header">
        <h2 id="modal-title" className="modal-title">导入视频</h2>
        <p className="modal-subtitle">粘贴分享文案或视频链接自动下载，或从本机选择视频导入到当前画布。</p>
      </header>
      <div className="modal-body import-dialog">
        <section className="imp-section" aria-labelledby="imp-links-title">
          <h3 className="dialog-section-title" id="imp-links-title">视频链接</h3>
          <div className="imp-link">
            <label className="dialog-field">
              <span>平台分享文案或视频链接</span>
              <textarea
                autoFocus
                aria-label="视频链接或分享文案"
                placeholder="粘贴抖音、小红书、B 站、YouTube、快手、微博、X 等平台的分享文案或视频链接"
                value={value}
                maxLength={20000}
                onChange={event => onTextChange(event.target.value)}
                onKeyDown={event => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (videoAvailable && value.trim()) onSubmitLink();
                  }
                }}
              />
            </label>
            {value.trim() && <p className="imp-detected" role="status">{detectedLinks(value)}</p>}
            {!videoAvailable && (
              <div className="imp-notice">
                <HardDrive size={15} aria-hidden="true" />
                <div className="imp-notice__copy">
                  <p>链接下载需要创作家桌面版运行，或使用下方按钮直接选择本机视频文件。</p>
                </div>
              </div>
            )}
            {error && <p className="dialog-error imp-error" role="alert">{error}</p>}
            <div className="imp-submit">
              <span className="dialog-hint">
                {videoAvailable ? <>每次最多 {VIDEO_BATCH_LIMIT} 个链接。按 <kbd>{isMacPlatform() ? '⌘' : 'Ctrl'}</kbd> <kbd>Enter</kbd> 立即开始下载。</> : null}
              </span>
              <button type="button" className="btn btn--primary" disabled={readOnly || !videoAvailable || !value.trim()} onClick={() => onSubmitLink()}>
                <ArrowDownToLine size={15} aria-hidden="true" />开始下载视频
              </button>
            </div>
          </div>
        </section>

        <section className="imp-section" aria-labelledby="imp-files-title">
          <h3 className="dialog-section-title" id="imp-files-title">本机视频文件</h3>
          <button type="button" className="imp-drop" disabled={readOnly || busy} onClick={() => onPickFiles()}>
            <span className="imp-drop__icons" aria-hidden="true"><VideoIcon size={20} /></span>
            <span className="imp-drop__copy">
              <strong>选择本机视频</strong>
              <Words text="支持 MP4、MOV、WebM、MKV 等常见视频文件，也可以直接拖进画布。" />
            </span>
            <Upload className="imp-drop__go" size={16} aria-hidden="true" />
          </button>
        </section>
      </div>
    </>
  );
}
