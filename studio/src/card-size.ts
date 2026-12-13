import type { Board, CardData, CardKind } from './model';
import { knownMediaRatio } from './cards/media-ratio';
import { isScriptAnalysisCard } from './script-analysis';

/** Persistence, pointer resizing and keyboard resizing use the same ceiling. */
export const MAX_CARD_SIZE = 10_000;
export const DEFAULT_VIDEO_CARD_WIDTH = 860;
export const DEFAULT_IMAGE_CARD_WIDTH = 640;
export const DEFAULT_SCRIPT_ANALYSIS_CARD_SIZE = { width: 600, height: 660 } as const;
export const DEFAULT_TRANSCRIPT_CARD_SIZE = { width: 700, height: 580 } as const;

/**
 * Smallest box at which each card still reads (DESIGN_SYSTEM §6.8–6.15). Images follow the picture's own
 * ratio, so a 3:4 picture in a 184px row (138×184) and a 21:9 one in a 72px strip must both fit; text
 * cards keep one line of content plus their head; a frame keeps its label and a small tray.
 */
const MIN_SIZE: Record<CardKind, { width: number; height: number }> = {
  image: { width: 80, height: 60 },
  video: { width: 180, height: 96 },
  quote: { width: 200, height: 88 },
  note: { width: 140, height: 64 },
  draft: { width: 220, height: 160 },
  link: { width: 160, height: 80 },
  frame: { width: 240, height: 160 },
};

export function getCardSizeLimits(data: Pick<CardData, 'kind' | 'videoImport' | 'scriptAnalysis' | 'scriptAnalysisTask'>) {
  const min = isScriptAnalysisCard(data) ? { width: 300, height: 220 } : MIN_SIZE[data.kind] ?? MIN_SIZE.note;
  return {
    minWidth: min.width,
    minHeight: min.height,
    maxWidth: MAX_CARD_SIZE,
    maxHeight: MAX_CARD_SIZE,
  };
}

/** Reset a card back to its clean default width and natural media aspect ratio. */
export function resetCardSize(board: Board, id: string): Board {
  const node = board.nodes.find(item => item.id === id);
  if (!node) return board;
  const isTranscript = node.data.kind === 'note' && !!node.data.tags?.includes('逐字稿');
  let nextStyle: Board['nodes'][number]['style'];
  if (node.data.kind === 'frame') {
    nextStyle = { width: 660, height: 450 };
  } else if (isScriptAnalysisCard(node.data)) {
    nextStyle = { ...DEFAULT_SCRIPT_ANALYSIS_CARD_SIZE };
  } else if (isTranscript) {
    nextStyle = { ...DEFAULT_TRANSCRIPT_CARD_SIZE };
  } else if (node.data.kind === 'video') {
    const ratio = knownMediaRatio(node.data.mediaId || node.data.url || node.data.poster);
    const width = ratio && ratio < 0.85 ? Math.max(360, Math.round(DEFAULT_VIDEO_CARD_WIDTH * ratio)) : DEFAULT_VIDEO_CARD_WIDTH;
    nextStyle = { width };
  } else if (node.data.kind === 'image') {
    nextStyle = { width: DEFAULT_IMAGE_CARD_WIDTH };
  } else {
    nextStyle = { width: node.data.kind === 'draft' ? 340 : 290 };
  }
  if (node.style?.width === nextStyle.width && node.style?.height === nextStyle.height) return board;
  return {
    ...board,
    nodes: board.nodes.map(item => item === node ? { ...node, style: nextStyle } : item),
  };
}

/** Invalid requests leave the board intact; finite requests clamp at its saveable limits. */
export function resizeCard(board: Board, id: string, width: number, height: number): Board {
  const node = board.nodes.find(item => item.id === id);
  if (!node || !Number.isFinite(width) || !Number.isFinite(height)) return board;
  const limits = getCardSizeLimits(node.data);
  const nextWidth = Math.min(limits.maxWidth, Math.max(limits.minWidth, width));
  const nextHeight = Math.min(limits.maxHeight, Math.max(limits.minHeight, height));
  if (node.style?.width === nextWidth && node.style?.height === nextHeight) return board;
  return { ...board, nodes: board.nodes.map(item => item === node
    ? { ...node, style: { ...node.style, width: nextWidth, height: nextHeight } } : item) };
}
