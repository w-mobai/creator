import type { AiChatContextAttachment, AiChatUsage } from '../native/contracts';
import type { Board } from './model';
import { isScriptAnalysisCard, scriptAnalysisMarkdown } from './script-analysis';
import { isTranscriptCard } from './app/useTranscriptTasks';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  createdAt: string;
  elapsedMs?: number;
  usage?: AiChatUsage;
  status?: 'streaming' | 'done' | 'error' | 'aborted';
  error?: string;
  attachments?: { title: string; kind: string }[];
}

export interface AiChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: AiChatMessage[];
}

export interface AiChatBoardState {
  activeSessionId: string;
  sessions: AiChatSession[];
}

export interface ProjectContextSource {
  id: string;
  title: string;
  kind: string;
  text: string;
}

const STORAGE_PREFIX = 'field-creator:ai-chat:';
const MAX_SESSIONS_PER_BOARD = 24;
const MAX_MESSAGES_PER_SESSION = 80;
export const DEFAULT_CHAT_TITLE = 'AI 对话';

export function createChatSession(now = new Date().toISOString(), id: string = crypto.randomUUID()): AiChatSession {
  return {
    id,
    title: DEFAULT_CHAT_TITLE,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function deriveSessionTitle(text: string): string {
  const firstLine = text.trim().split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine) return DEFAULT_CHAT_TITLE;
  return firstLine.length > 24 ? `${firstLine.slice(0, 24)}…` : firstLine;
}

export function formatChatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatChatMeta(elapsedMs?: number, usage?: AiChatUsage): string {
  const parts: string[] = [];
  if (typeof elapsedMs === 'number' && Number.isFinite(elapsedMs)) {
    parts.push(`耗时 ${formatChatElapsed(elapsedMs)}`);
  }
  if (typeof usage?.promptTokens === 'number') {
    parts.push(`in ${usage.promptTokens}`);
  }
  if (typeof usage?.completionTokens === 'number') {
    parts.push(`out ${usage.completionTokens}`);
  }
  if (typeof usage?.reasoningTokens === 'number' && usage.reasoningTokens > 0) {
    parts.push(`reasoning ${usage.reasoningTokens}`);
  }
  return parts.join(' · ');
}

export function collectProjectContextSources(board?: Board): ProjectContextSource[] {
  if (!board) return [];
  const sources: ProjectContextSource[] = [];
  for (const node of board.nodes) {
    if (isScriptAnalysisCard(node.data) && node.data.scriptAnalysis) {
      sources.push({
        id: node.id,
        title: node.data.citation?.title || node.data.title || '文案拆解',
        kind: 'AI拆解',
        text: scriptAnalysisMarkdown(node.data.scriptAnalysis),
      });
      continue;
    }
    if (isTranscriptCard(node.data)) {
      const text = (node.data.transcript?.length
        ? node.data.transcript.map(line => line.text).join('\n')
        : node.data.body).trim();
      if (text) {
        sources.push({
          id: node.id,
          title: node.data.citation?.title || node.data.title || '逐字稿',
          kind: '逐字稿',
          text,
        });
      }
      continue;
    }
    if ((node.data.kind === 'note' || node.data.kind === 'quote' || node.data.kind === 'draft') && node.data.body.trim()) {
      sources.push({
        id: node.id,
        title: node.data.title || (node.data.kind === 'quote' ? '原文摘录' : node.data.kind === 'draft' ? '我的文稿' : '灵感笔记'),
        kind: node.data.kind === 'quote' ? '摘录' : node.data.kind === 'draft' ? '文稿' : '笔记',
        text: node.data.body.trim(),
      });
    }
  }
  return sources;
}

export function toChatAttachments(sources: readonly ProjectContextSource[]): AiChatContextAttachment[] {
  return sources.map(({ title, kind, text }) => ({ title, kind, text }));
}

function sanitizeMessage(raw: unknown): AiChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<AiChatMessage>;
  if ((item.role !== 'user' && item.role !== 'assistant') || typeof item.id !== 'string' || !item.id) {
    return null;
  }
  const content = typeof item.content === 'string' ? item.content : '';
  const reasoning = typeof item.reasoning === 'string' && item.reasoning ? item.reasoning : undefined;
  const status = item.status === 'streaming' ? 'aborted' : item.status;
  return {
    id: item.id,
    role: item.role,
    content,
    ...(reasoning ? { reasoning } : {}),
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
    ...(typeof item.elapsedMs === 'number' && Number.isFinite(item.elapsedMs) ? { elapsedMs: item.elapsedMs } : {}),
    ...(item.usage && typeof item.usage === 'object' ? { usage: item.usage } : {}),
    ...(status ? { status } : {}),
    ...(typeof item.error === 'string' && item.error ? { error: item.error } : {}),
    ...(Array.isArray(item.attachments) ? {
      attachments: item.attachments
        .filter((a): a is { title: string; kind: string } => Boolean(a && typeof a.title === 'string' && typeof a.kind === 'string'))
        .slice(0, 8),
    } : {}),
  };
}

export function loadAiChatState(boardId: string, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): AiChatBoardState {
  const fallbackSession = createChatSession();
  if (!boardId || !storage) {
    return { activeSessionId: fallbackSession.id, sessions: [fallbackSession] };
  }
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${boardId}`);
    if (!raw) return { activeSessionId: fallbackSession.id, sessions: [fallbackSession] };
    const parsed = JSON.parse(raw) as Partial<AiChatBoardState>;
    const sessions: AiChatSession[] = Array.isArray(parsed.sessions)
      ? parsed.sessions
        .filter((s): s is AiChatSession => Boolean(s && typeof s.id === 'string' && s.id))
        .slice(0, MAX_SESSIONS_PER_BOARD)
        .map(s => ({
          id: s.id,
          title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : DEFAULT_CHAT_TITLE,
          createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
          updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : new Date().toISOString(),
          messages: Array.isArray(s.messages)
            ? s.messages.map(sanitizeMessage).filter((m): m is AiChatMessage => m !== null).slice(-MAX_MESSAGES_PER_SESSION)
            : [],
        }))
      : [];
    if (!sessions.length) return { activeSessionId: fallbackSession.id, sessions: [fallbackSession] };
    const activeSessionId = typeof parsed.activeSessionId === 'string' && sessions.some(s => s.id === parsed.activeSessionId)
      ? parsed.activeSessionId
      : sessions[0].id;
    return { activeSessionId, sessions };
  } catch {
    return { activeSessionId: fallbackSession.id, sessions: [fallbackSession] };
  }
}

export function saveAiChatState(
  boardId: string,
  state: AiChatBoardState,
  storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage,
): void {
  if (!boardId || !storage) return;
  const trimmed: AiChatBoardState = {
    activeSessionId: state.activeSessionId,
    sessions: state.sessions.slice(0, MAX_SESSIONS_PER_BOARD).map(session => ({
      ...session,
      messages: session.messages.slice(-MAX_MESSAGES_PER_SESSION),
    })),
  };
  try {
    storage.setItem(`${STORAGE_PREFIX}${boardId}`, JSON.stringify(trimmed));
  } catch {
    // Ignore quota errors cleanly without interrupting chat UX.
  }
}
