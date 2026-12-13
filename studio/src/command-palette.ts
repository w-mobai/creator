import { timecode, type Board, type BoardNode, type Workspace } from './model';
import { isTranscriptCard } from './app/useTranscriptTasks';
import { isScriptAnalysisCard } from './script-analysis';
import type { ProjectSection } from './app/types';

export type CommandItemGroup = 'action' | 'card' | 'transcript' | 'board';

export interface CommandPaletteItem {
  id: string;
  group: CommandItemGroup;
  title: string;
  subtitle?: string;
  badge?: string;
  shortcut?: string;
  keywords?: string;
  score: number;
  payload:
    | { kind: 'action'; actionId: CommandActionId }
    | { kind: 'card'; nodeId: string; cardKind: 'video' | 'transcript' | 'analysis' | 'other' }
    | { kind: 'transcript-line'; transcriptId: string; videoId?: string; time: number; lineText: string }
    | { kind: 'board'; boardId: string };
}

export type CommandActionId =
  | 'import-video'
  | 'pick-local-video'
  | 'new-board'
  | 'section-canvas'
  | 'section-breakdown'
  | 'section-storyboard'
  | 'fit-canvas'
  | 'tidy-canvas'
  | 'toggle-snap'
  | 'open-drafts'
  | 'open-settings';

export interface CommandActionSpec {
  id: CommandActionId;
  title: string;
  subtitle: string;
  shortcut?: string;
  keywords: string;
  disabled?: boolean;
}

export const GROUP_LABELS: Record<CommandItemGroup, string> = {
  action: '快捷命令',
  card: '当前画布卡片',
  transcript: '逐字稿台词定位',
  board: '切换项目',
};

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/** Lightweight multi-token relevance score (0 means no match). */
export function scoreQueryMatch(query: string, primary: string, secondary = ''): number {
  const q = normalize(query);
  if (!q) return 1;
  const hayPrimary = normalize(primary);
  const hayAll = secondary ? `${hayPrimary} ${normalize(secondary)}` : hayPrimary;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (!tokens.every(token => hayAll.includes(token))) return 0;

  let score = 10;
  if (hayPrimary === q) score += 100;
  else if (hayPrimary.startsWith(q)) score += 60;
  else if (hayPrimary.includes(q)) score += 35;

  for (const token of tokens) {
    if (hayPrimary.includes(token)) score += 12;
    else score += 5;
  }
  return score;
}

function classifyCard(node: BoardNode): { label: string; kind: 'video' | 'transcript' | 'analysis' | 'other' } {
  if (isScriptAnalysisCard(node.data)) return { label: '文案拆解', kind: 'analysis' };
  if (isTranscriptCard(node.data)) return { label: '逐字稿', kind: 'transcript' };
  if (node.data.kind === 'video') return { label: '视频', kind: 'video' };
  return { label: '卡片', kind: 'other' };
}

export function buildCommandPaletteResults({
  query,
  workspace,
  board,
  activeSection,
  actions,
}: {
  query: string;
  workspace: Workspace;
  board: Board;
  activeSection: ProjectSection;
  actions: readonly CommandActionSpec[];
}): CommandPaletteItem[] {
  const trimmed = query.trim();
  const items: CommandPaletteItem[] = [];

  for (const action of actions) {
    if (action.disabled) continue;
    const score = scoreQueryMatch(trimmed, action.title, `${action.subtitle} ${action.keywords}`);
    if (!score) continue;
    const boost = !trimmed && action.id === `section-${activeSection === 'video-breakdown' ? 'breakdown' : activeSection}` ? -5 : 0;
    items.push({
      id: `action:${action.id}`,
      group: 'action',
      title: action.title,
      subtitle: action.subtitle,
      shortcut: action.shortcut,
      score: score + 20 + boost,
      payload: { kind: 'action', actionId: action.id },
    });
  }

  // Current board cards
  for (const node of board.nodes) {
    if (node.data.kind === 'frame') continue;
    const info = classifyCard(node);
    const title = (node.data.title || '').trim() || `未命名${info.label}`;
    const extra = [
      info.label,
      node.data.citation?.title ?? '',
      node.data.scriptAnalysis?.summary ?? '',
      node.data.tags?.join(' ') ?? '',
    ].join(' ');
    const score = scoreQueryMatch(trimmed, title, extra);
    if (!score) continue;
    const badge = node.data.kind === 'video' && node.data.duration
      ? timecode(node.data.duration)
      : node.data.kind === 'video' && node.data.frameCaptures?.length
        ? `${node.data.frameCaptures.length} 截帧`
        : info.label;
    items.push({
      id: `card:${node.id}`,
      group: 'card',
      title,
      subtitle: node.data.scriptAnalysis?.summary || (node.data.citation?.title ? `来自「${node.data.citation.title}」` : info.label),
      badge,
      score: score + (info.kind === 'video' ? 12 : 8),
      payload: { kind: 'card', nodeId: node.id, cardKind: info.kind },
    });
  }

  // Transcript full-text search (only when user types >= 1 char so empty state stays clean)
  if (trimmed.length >= 1) {
    const videoIds = new Set(board.nodes.filter(n => n.data.kind === 'video').map(n => n.id));
    let lineMatches = 0;
    for (const node of board.nodes) {
      if (!isTranscriptCard(node.data) || !node.data.transcript?.length) continue;
      const sourceTitle = node.data.citation?.title || node.data.title || '逐字稿';
      const videoId = node.data.citation?.nodeId && videoIds.has(node.data.citation.nodeId)
        ? node.data.citation.nodeId
        : undefined;
      for (const line of node.data.transcript) {
        if (lineMatches >= 12) break;
        const score = scoreQueryMatch(trimmed, line.text, sourceTitle);
        if (!score) continue;
        lineMatches++;
        items.push({
          id: `line:${node.id}:${line.id}`,
          group: 'transcript',
          title: line.text,
          subtitle: `${sourceTitle}${videoId ? ' · 回车跳转播放' : ''}`,
          badge: timecode(line.start),
          score: score + 15,
          payload: {
            kind: 'transcript-line',
            transcriptId: node.id,
            videoId,
            time: line.start,
            lineText: line.text,
          },
        });
      }
    }
  }

  // Other projects in workspace
  for (const project of workspace.boards) {
    const title = project.title.trim() || '未命名项目';
    const isCurrent = project.id === board.id;
    const videoCount = project.nodes.filter(n => n.data.kind === 'video').length;
    const score = scoreQueryMatch(trimmed, title, isCurrent ? '当前项目' : '切换项目');
    if (!score) continue;
    items.push({
      id: `board:${project.id}`,
      group: 'board',
      title,
      subtitle: isCurrent ? '当前所在项目' : `${videoCount} 个视频 · ${project.nodes.length} 张卡片`,
      badge: isCurrent ? '当前' : undefined,
      score: score + (isCurrent ? -2 : 4),
      payload: { kind: 'board', boardId: project.id },
    });
  }

  const groupOrder: Record<CommandItemGroup, number> = trimmed
    ? { transcript: 0, card: 1, action: 2, board: 3 }
    : { action: 0, card: 1, board: 2, transcript: 3 };

  return items.sort((a, b) => {
    if (groupOrder[a.group] !== groupOrder[b.group]) return groupOrder[a.group] - groupOrder[b.group];
    return b.score - a.score;
  });
}
