import {
  AlignHorizontalJustifyStart,
  AlignVerticalJustifyStart,
  AudioLines,
  Copy,
  Film,
  Focus,
  Group,
  ListTree,
  MoveHorizontal,
  MoveVertical,
  Pause,
  Play,
  Scaling,
  Trash2,
  Ungroup,
} from 'lucide-react';
import type { BoardNode } from '../model';
import type { CardAlignment } from '../card-movement';
import { useCanvasOverlay } from '../canvas/safe-area';
import { isTranscriptCard } from '../app/useTranscriptTasks';
import { isImportPending, isImportStopped } from '../cards/card-utils';
import { showToast } from './Toasts';
import { isMacPlatform } from '../dialogs/shortcuts';

export interface CanvasQuickBarProps {
  nodes: BoardNode[];
  selectedIds: string[];
  readOnly: boolean;
  activeVideo: string | null;
  isVideoPlaying: (id: string) => boolean;
  onPlayVideo: (id: string) => void;
  onOpenShots: (id: string) => void;
  onTranscribeVideo: (id: string) => void;
  onAnalyzeTranscript: (id: string) => void;
  onFocusIds: (ids: string[]) => void;
  onAlign: (mode: CardAlignment) => void;
  onGroup: (ids: string[]) => void;
  onUngroup: (ids: string[]) => void;
  onResetSize: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
}

export default function CanvasQuickBar({
  nodes,
  selectedIds,
  readOnly,
  activeVideo,
  isVideoPlaying,
  onPlayVideo,
  onOpenShots,
  onTranscribeVideo,
  onAnalyzeTranscript,
  onFocusIds,
  onAlign,
  onGroup,
  onUngroup,
  onResetSize,
  onDelete,
}: CanvasQuickBarProps) {
  const overlayRef = useCanvasOverlay<HTMLDivElement>('top');
  const selected = nodes.filter(node => selectedIds.includes(node.id) && node.data.kind !== 'frame');
  if (!selected.length) return null;

  const mac = isMacPlatform();
  const mod = mac ? '⌘' : 'Ctrl+';

  if (selected.length === 1) {
    const node = selected[0];
    const isVideo = node.data.kind === 'video';
    const isTranscript = isTranscriptCard(node.data);
    const playableVideo = isVideo && !isImportPending(node.data.videoImport) && !isImportStopped(node.data.videoImport);
    const playing = isVideo && activeVideo === node.id && isVideoPlaying(node.id);
    const canAnalyze = isTranscript && node.data.sourceStatus !== 'transcribing'
      && Boolean(node.data.transcript?.some(l => l.text.trim()) || node.data.body.trim());
    const hasTranscriptText = isTranscript && Boolean(node.data.transcript?.length || node.data.body.trim());

    const copyTranscript = () => {
      const text = (node.data.transcript?.length ? node.data.transcript.map(l => l.text).join('\n') : node.data.body).trim();
      if (!text) return;
      void navigator.clipboard.writeText(text)
        .then(() => showToast('已复制逐字稿全文', { tone: 'success', duration: 1800 }))
        .catch(() => showToast('复制失败，请手动选中复制', { tone: 'error' }));
    };

    return (
      <div ref={overlayRef} data-canvas-overlay="top" className="canvas-quickbar" role="toolbar" aria-label="选中卡片快捷操作">
        {isVideo && playableVideo && (
          <>
            <button type="button" className="canvas-quickbar__btn" onClick={() => onPlayVideo(node.id)} title="播放 / 暂停 (空格)">
              {playing ? <Pause size={14} strokeWidth={2} aria-hidden="true" /> : <Play size={14} strokeWidth={2} aria-hidden="true" />}
              <span>{playing ? '暂停' : '播放'}</span>
            </button>
            <button type="button" className="canvas-quickbar__btn" onClick={() => onOpenShots(node.id)} title="打开逐帧拉片工作台">
              <Film size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>拉片</span>
            </button>
            {!readOnly && (
              <button type="button" className="canvas-quickbar__btn" onClick={() => onTranscribeVideo(node.id)} title="本机提取音频生成逐字稿卡片">
                <AudioLines size={14} strokeWidth={1.85} aria-hidden="true" />
                <span>转逐字稿</span>
              </button>
            )}
            <span className="canvas-quickbar__sep" aria-hidden="true" />
          </>
        )}

        {isTranscript && (
          <>
            {!readOnly && canAnalyze && (
              <button type="button" className="canvas-quickbar__btn" onClick={() => onAnalyzeTranscript(node.id)} title="用 DeepSeek 生成 AI 文案拆解卡片">
                <ListTree size={14} strokeWidth={1.85} aria-hidden="true" />
                <span>AI文案拆解</span>
              </button>
            )}
            {hasTranscriptText && (
              <button type="button" className="canvas-quickbar__btn" onClick={copyTranscript} title="复制逐字稿全文">
                <Copy size={14} strokeWidth={1.85} aria-hidden="true" />
                <span>复制全文</span>
              </button>
            )}
            <span className="canvas-quickbar__sep" aria-hidden="true" />
          </>
        )}

        <button type="button" className="canvas-quickbar__btn" onClick={() => onFocusIds([node.id])} title="缩放居中查看这张卡片">
          <Focus size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>居中</span>
        </button>
        {!readOnly && (
          <button type="button" className="canvas-quickbar__btn is-danger" onClick={() => onDelete([node.id])} title="移除卡片 (Delete)">
            <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>移除</span>
          </button>
        )}
      </div>
    );
  }

  // Multi-selection quick bar
  const groupCounts = new Map<string, number>();
  for (const n of nodes) {
    if (n.data.groupId && n.data.kind !== 'frame') {
      groupCounts.set(n.data.groupId, (groupCounts.get(n.data.groupId) ?? 0) + 1);
    }
  }
  const hasGrouped = selected.some(n => n.data.groupId && (groupCounts.get(n.data.groupId) ?? 0) >= 2);
  const firstGid = selected[0].data.groupId;
  const allSameGroup = Boolean(firstGid && selected.every(n => n.data.groupId === firstGid) && groupCounts.get(firstGid) === selected.length);

  return (
    <div ref={overlayRef} data-canvas-overlay="top" className="canvas-quickbar" role="toolbar" aria-label={`已选 ${selected.length} 张卡片快捷操作`}>
      <span className="canvas-quickbar__count tabular">已选 {selected.length} 张</span>
      <span className="canvas-quickbar__sep" aria-hidden="true" />
      {!readOnly && (
        <>
          <button type="button" className="canvas-quickbar__btn" onClick={() => onAlign('left')} title="靠左对齐">
            <AlignHorizontalJustifyStart size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>左对齐</span>
          </button>
          <button type="button" className="canvas-quickbar__btn" onClick={() => onAlign('top')} title="顶部对齐">
            <AlignVerticalJustifyStart size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>顶对齐</span>
          </button>
          <button type="button" className="canvas-quickbar__btn" onClick={() => onAlign('horizontal')} title="横向整齐排列（间隔 32px）">
            <MoveHorizontal size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>横排</span>
          </button>
          <button type="button" className="canvas-quickbar__btn" onClick={() => onAlign('vertical')} title="纵向整齐排列（间隔 32px）">
            <MoveVertical size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>纵排</span>
          </button>
          <span className="canvas-quickbar__sep" aria-hidden="true" />
          {!allSameGroup && (
            <button type="button" className="canvas-quickbar__btn" onClick={() => onGroup(selectedIds)} title={`卡片打组 (${mod}G)`}>
              <Group size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>打组</span>
            </button>
          )}
          {hasGrouped && (
            <button type="button" className="canvas-quickbar__btn" onClick={() => onUngroup(selectedIds)} title={`取消打组 (${mod}Shift+G)`}>
              <Ungroup size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>取消打组</span>
            </button>
          )}
          <button type="button" className="canvas-quickbar__btn" onClick={() => onResetSize(selectedIds)} title="还原默认尺寸">
            <Scaling size={14} strokeWidth={1.85} aria-hidden="true" />
          </button>
        </>
      )}
      <button type="button" className="canvas-quickbar__btn" onClick={() => onFocusIds(selectedIds)} title="缩放适应选中卡片">
        <Focus size={14} strokeWidth={1.85} aria-hidden="true" />
      </button>
      {!readOnly && (
        <button type="button" className="canvas-quickbar__btn is-danger" onClick={() => onDelete(selectedIds)} title="移除全部选中卡片 (Delete)">
          <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>移除</span>
        </button>
      )}
    </div>
  );
}
