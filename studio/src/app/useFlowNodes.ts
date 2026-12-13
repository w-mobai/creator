import { useMemo, useRef } from 'react';
import type { Node } from '@xyflow/react';
import type { Board, BoardNode, CardData } from '../model';
import { SELECTED_NODE_Z, nodeAriaLabel } from './studio-dom';
import { captionRules, PHOTO_CAPTION_HEIGHT, type CaptionRules } from './caption-rules';
import { DEFAULT_VIDEO_CARD_WIDTH } from '../card-size';
import { knownMediaRatio } from '../cards/media-ratio';

export function useFlowNodes({ board, selectedIds, measurements, imageRatioVersion, captions }: {
  board: Board | null;
  selectedIds: string[];
  measurements: Record<string, { width: number; height: number }>;
  imageRatioVersion: number;
  captions?: CaptionRules;
}) {
  type Entry = { node: BoardNode; measured: Node<CardData>['measured']; selected: boolean; className: string; photoNumber?: string; value: Node<CardData> };
  const flowNodeCache = useRef<{ boardId: string; entries: Map<string, Entry> }>({ boardId: '', entries: new Map() });
  const rules = useMemo(() => captions ?? captionRules(board?.nodes ?? [], measurements), [captions, board?.nodes, measurements, imageRatioVersion]);

  const flowNodes = useMemo(() => {
    if (!board) return [];
    const previous = flowNodeCache.current.boardId === board.id ? flowNodeCache.current.entries : new Map<string, Entry>();
    const selected = new Set(selectedIds);
    const entries = new Map<string, Entry>();
    const values = board.nodes.map(node => {
      const measured = measurements[node.id];
      const isSelected = selected.has(node.id);
      const flag = rules.flags.get(node.id);
      const photoNumber = flag?.printNumber;
      const className = [flag?.inTray && 'is-in-tray', flag?.tightCaption && 'has-tight-caption'].filter(Boolean).join(' ');
      const videoRatio = node.data.kind === 'video' && node.style?.width === DEFAULT_VIDEO_CARD_WIDTH && node.style?.height === undefined
        ? knownMediaRatio(node.data.mediaId || node.data.url || node.data.poster)
        : undefined;
      const portraitWidth = videoRatio && videoRatio < 0.85 ? Math.max(360, Math.round(DEFAULT_VIDEO_CARD_WIDTH * videoRatio)) : undefined;
      const cached = previous.get(node.id);
      const entry = cached
        && cached.node === node
        && cached.measured === measured
        && cached.selected === isSelected
        && cached.className === className
        && cached.photoNumber === photoNumber
        && !portraitWidth
        ? cached
        : {
          node,
          measured,
          selected: isSelected,
          className,
          photoNumber,
          value: {
            ...node,
            className: className || undefined,
            ariaLabel: nodeAriaLabel(node.data),
            style: {
              ...node.style,
              ...(portraitWidth ? { width: portraitWidth } : {}),
              ...(node.data.kind === 'frame' ? { pointerEvents: 'none' as const } : {}),
              ...(node.data.kind === 'image' ? { '--photo-caption-height': PHOTO_CAPTION_HEIGHT + 'px' } : {}),
              ...(photoNumber ? { '--photo-number': JSON.stringify(photoNumber) } : {}),
            },
            measured,
            selected: isSelected,
            dragHandle: '.card-drag, .card-drag-content',
            zIndex: node.data.kind === 'frame' ? (isSelected ? -1 - SELECTED_NODE_Z : -1) : undefined,
          },
        };
      entries.set(node.id, entry);
      return entry.value;
    });
    flowNodeCache.current = { boardId: board.id, entries };
    return values;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board?.id, board?.nodes, selectedIds, measurements, imageRatioVersion, rules]);

  return flowNodes;
}
