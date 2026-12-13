import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FilePlus2,
  Paperclip,
  PanelRightClose,
  Plus,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { AiChatStreamEvent } from '../../native/contracts';
import type { Board } from '../model';
import {
  collectProjectContextSources,
  createChatSession,
  DEFAULT_CHAT_TITLE,
  deriveSessionTitle,
  formatChatMeta,
  loadAiChatState,
  saveAiChatState,
  toChatAttachments,
  type AiChatBoardState,
  type AiChatMessage,
  type AiChatSession,
} from '../ai-chat';
import { showToast } from './Toasts';

const QUICK_PROMPTS = [
  '帮我优化当前脚本的开头 3 秒钩子',
  '润色当前脚本，让口播更自然有节奏',
  '帮我想 3 个更有吸引力的标题和切入角度',
] as const;

export interface StoryboardAiChatProps {
  board?: Board;
  script: string;
  readOnly: boolean;
  canInsertScript: boolean;
  onInsertScript: (text: string) => void;
  onClose: () => void;
  onOpenSettings?: () => void;
}

export default function StoryboardAiChat({
  board,
  script,
  readOnly,
  canInsertScript,
  onInsertScript,
  onClose,
  onOpenSettings,
}: StoryboardAiChatProps) {
  const boardId = board?.id ?? 'default';
  const [state, setState] = useState<AiChatBoardState>(() => loadAiChatState(boardId));
  const [input, setInput] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [keySaved, setKeySaved] = useState<boolean | null>(null);
  const [activeRequest, setActiveRequest] = useState<{ requestId: string; sessionId: string; messageId: string } | null>(null);

  const activeRequestRef = useRef(activeRequest);
  activeRequestRef.current = activeRequest;
  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const attachWrapRef = useRef<HTMLDivElement>(null);
  const historyWrapRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);

  const aiApi = window.fieldAiChat;
  const keyApi = window.fieldScriptAnalysis;

  const projectSources = useMemo(() => collectProjectContextSources(board), [board]);
  const selectedSources = useMemo(
    () => projectSources.filter(source => selectedSourceIds.includes(source.id)),
    [projectSources, selectedSourceIds],
  );

  // Sync state when switching boards
  useEffect(() => {
    setState(loadAiChatState(boardId));
    setSelectedSourceIds([]);
    setHistoryOpen(false);
    setAttachMenuOpen(false);
  }, [boardId]);

  // Persist chat sessions per board
  useEffect(() => {
    saveAiChatState(boardId, state);
  }, [boardId, state]);

  // Check DeepSeek API key status
  const refreshKeyStatus = useCallback(() => {
    if (!keyApi) {
      setKeySaved(null);
      return;
    }
    void keyApi.keyStatus().then(
      status => setKeySaved(status.saved),
      () => setKeySaved(false),
    );
  }, [keyApi]);

  useEffect(() => {
    refreshKeyStatus();
    const onFocus = () => refreshKeyStatus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshKeyStatus]);

  // Cancel any in-flight stream on unmount
  useEffect(() => () => {
    const inflight = activeRequestRef.current;
    if (inflight) void window.fieldAiChat?.cancel(inflight.requestId);
  }, []);

  // Close popovers on outside pointerdown
  useEffect(() => {
    if (!historyOpen && !attachMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (historyOpen && historyWrapRef.current && target && !historyWrapRef.current.contains(target)) {
        setHistoryOpen(false);
      }
      if (attachMenuOpen && attachWrapRef.current && target && !attachWrapRef.current.contains(target)) {
        setAttachMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [attachMenuOpen, historyOpen]);

  const activeSession: AiChatSession = useMemo(
    () => state.sessions.find(s => s.id === state.activeSessionId) ?? state.sessions[0] ?? createChatSession(),
    [state.activeSessionId, state.sessions],
  );

  const updateMessage = useCallback((sessionId: string, messageId: string, updater: (msg: AiChatMessage) => AiChatMessage) => {
    setState(prev => ({
      ...prev,
      sessions: prev.sessions.map(session => session.id !== sessionId ? session : {
        ...session,
        updatedAt: new Date().toISOString(),
        messages: session.messages.map(msg => msg.id === messageId ? updater(msg) : msg),
      }),
    }));
  }, []);

  // Subscribe to streaming events from Electron main process
  useEffect(() => {
    if (!aiApi) return;
    return aiApi.onEvent((event: AiChatStreamEvent) => {
      const inflight = activeRequestRef.current;
      if (!inflight || inflight.requestId !== event.requestId) return;
      if (event.type === 'reasoning') {
        updateMessage(inflight.sessionId, inflight.messageId, msg => ({
          ...msg,
          reasoning: (msg.reasoning ?? '') + event.delta,
        }));
      } else if (event.type === 'content') {
        updateMessage(inflight.sessionId, inflight.messageId, msg => ({
          ...msg,
          content: msg.content + event.delta,
        }));
      } else if (event.type === 'done') {
        updateMessage(inflight.sessionId, inflight.messageId, msg => ({
          ...msg,
          content: event.content || msg.content,
          reasoning: event.reasoning || msg.reasoning,
          usage: event.usage ?? msg.usage,
          elapsedMs: event.elapsedMs,
          status: 'done',
          error: undefined,
        }));
        setActiveRequest(current => current?.requestId === event.requestId ? null : current);
      } else if (event.type === 'error') {
        updateMessage(inflight.sessionId, inflight.messageId, msg => ({
          ...msg,
          status: event.aborted ? 'aborted' : 'error',
          error: event.aborted ? undefined : event.message,
        }));
        setActiveRequest(current => current?.requestId === event.requestId ? null : current);
      }
    });
  }, [aiApi, updateMessage]);

  // Keep message list scrolled near bottom when new messages or deltas arrive
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 140 || activeRequest) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeRequest, activeSession.id, activeSession.messages]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(144, Math.max(44, el.scrollHeight))}px`;
  }, [input]);

  const stopGeneration = useCallback(() => {
    const inflight = activeRequestRef.current;
    if (!inflight) return;
    void aiApi?.cancel(inflight.requestId);
    updateMessage(inflight.sessionId, inflight.messageId, msg => ({
      ...msg,
      status: 'aborted',
    }));
    setActiveRequest(null);
  }, [aiApi, updateMessage]);

  const handleNewSession = useCallback(() => {
    if (activeRequestRef.current) stopGeneration();
    if (activeSession.messages.length === 0) {
      setHistoryOpen(false);
      composerRef.current?.focus();
      return;
    }
    const fresh = createChatSession();
    setState(prev => ({
      activeSessionId: fresh.id,
      sessions: [fresh, ...prev.sessions],
    }));
    setSelectedSourceIds([]);
    setHistoryOpen(false);
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [activeSession.messages.length, stopGeneration]);

  const handleSwitchSession = useCallback((sessionId: string) => {
    if (sessionId === state.activeSessionId) {
      setHistoryOpen(false);
      return;
    }
    if (activeRequestRef.current) stopGeneration();
    setState(prev => ({ ...prev, activeSessionId: sessionId }));
    setHistoryOpen(false);
  }, [state.activeSessionId, stopGeneration]);

  const handleDeleteSession = useCallback((sessionId: string) => {
    if (activeRequestRef.current?.sessionId === sessionId) stopGeneration();
    setState(prev => {
      const remaining = prev.sessions.filter(s => s.id !== sessionId);
      if (remaining.length === 0) {
        const fresh = createChatSession();
        return { activeSessionId: fresh.id, sessions: [fresh] };
      }
      return {
        activeSessionId: prev.activeSessionId === sessionId ? remaining[0].id : prev.activeSessionId,
        sessions: remaining,
      };
    });
  }, [stopGeneration]);

  const sendMessage = useCallback(async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || activeRequestRef.current) return;
    if (!aiApi) {
      showToast('请在创作家桌面版中使用 AI 对话');
      return;
    }

    const now = new Date().toISOString();
    const sessionId = activeSession.id;
    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    const currentAttachments = selectedSources;

    const historyForApi = activeSession.messages
      .filter(m => m.content.trim() && (m.role === 'user' || m.status !== 'error'))
      .map(m => ({ role: m.role, content: m.content }));

    const userMessage: AiChatMessage = {
      id: userMsgId,
      role: 'user',
      content: text,
      createdAt: now,
      ...(currentAttachments.length > 0 ? {
        attachments: currentAttachments.map(({ title, kind }) => ({ title, kind })),
      } : {}),
    };
    const assistantMessage: AiChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      createdAt: now,
      status: 'streaming',
    };

    setState(prev => ({
      ...prev,
      sessions: prev.sessions.map(session => {
        if (session.id !== sessionId) return session;
        const shouldTitle = session.messages.length === 0 || session.title === DEFAULT_CHAT_TITLE;
        return {
          ...session,
          title: shouldTitle ? deriveSessionTitle(text) : session.title,
          updatedAt: now,
          messages: [...session.messages, userMessage, assistantMessage],
        };
      }),
    }));

    if (overrideText === undefined) setInput('');
    setAttachMenuOpen(false);
    setSelectedSourceIds([]);
    setActiveRequest({ requestId, sessionId, messageId: assistantMsgId });

    try {
      const response = await aiApi.send({
        requestId,
        boardTitle: board?.title,
        script,
        attachments: toChatAttachments(currentAttachments),
        messages: [...historyForApi, { role: 'user', content: text }],
      });
      setKeySaved(true);
      updateMessage(sessionId, assistantMsgId, msg => ({
        ...msg,
        content: response.content || msg.content,
        reasoning: response.reasoning || msg.reasoning,
        usage: response.usage ?? msg.usage,
        elapsedMs: response.elapsedMs,
        status: 'done',
        error: undefined,
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'AI 回复失败，请稍后重试。';
      const isAborted = message === '已停止生成。';
      if (message.includes('密钥')) setKeySaved(false);
      updateMessage(sessionId, assistantMsgId, msg => ({
        ...msg,
        status: isAborted ? 'aborted' : 'error',
        error: isAborted ? undefined : message,
      }));
    } finally {
      setActiveRequest(current => current?.requestId === requestId ? null : current);
    }
  }, [activeSession.id, activeSession.messages, aiApi, board?.title, input, script, selectedSources, updateMessage]);

  const handleRetry = useCallback((failedAssistantId: string) => {
    const idx = activeSession.messages.findIndex(m => m.id === failedAssistantId);
    if (idx <= 0) return;
    const prevUser = activeSession.messages[idx - 1];
    if (prevUser?.role !== 'user') return;
    // Remove failed assistant + last user message, then resend cleanly
    setState(prev => ({
      ...prev,
      sessions: prev.sessions.map(session => session.id !== activeSession.id ? session : {
        ...session,
        messages: session.messages.slice(0, idx - 1),
      }),
    }));
    queueMicrotask(() => {
      void sendMessage(prevUser.content);
    });
  }, [activeSession.id, activeSession.messages, sendMessage]);

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !composingRef.current && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  }

  async function copyReply(messageId: string, text: string) {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(messageId);
      showToast('已复制回复内容', { tone: 'success', duration: 1600 });
      window.setTimeout(() => setCopiedId(current => current === messageId ? null : current), 1600);
    } catch {
      showToast('复制失败，请手动选中复制');
    }
  }

  function toggleSourceAttachment(sourceId: string) {
    setSelectedSourceIds(prev => (
      prev.includes(sourceId) ? prev.filter(id => id !== sourceId) : [...prev, sourceId]
    ));
  }

  const isStreaming = activeRequest !== null;

  return (
    <aside className="storyboard-ai-chat" aria-label="AI 创作对话">
      <header className="storyboard-ai-chat__head">
        <h3 className="storyboard-ai-chat__title" title={activeSession.title}>
          {activeSession.title}
        </h3>
        <div className="storyboard-ai-chat__head-actions">
          <div className="storyboard-ai-chat__popover-wrap" ref={historyWrapRef}>
            <button
              type="button"
              className={`storyboard-ai-chat__icon-btn${historyOpen ? ' is-active' : ''}`}
              aria-label="历史对话"
              aria-expanded={historyOpen}
              title="历史对话"
              onClick={() => setHistoryOpen(v => !v)}
            >
              <Clock size={15} strokeWidth={1.8} aria-hidden="true" />
            </button>
            {historyOpen && (
              <div className="storyboard-ai-chat__history" role="menu" aria-label="历史对话列表">
                <div className="storyboard-ai-chat__history-head">
                  <span>历史对话</span>
                  <small className="tabular">{state.sessions.length}</small>
                </div>
                <div className="storyboard-ai-chat__history-list">
                  {state.sessions.map(session => {
                    const active = session.id === activeSession.id;
                    return (
                      <div key={session.id} className={`storyboard-ai-chat__history-item${active ? ' is-active' : ''}`}>
                        <button
                          type="button"
                          role="menuitem"
                          className="storyboard-ai-chat__history-select"
                          onClick={() => handleSwitchSession(session.id)}
                        >
                          <strong>{session.title}</strong>
                          <span>{session.messages.length} 条消息</span>
                        </button>
                        <button
                          type="button"
                          className="storyboard-ai-chat__history-del"
                          aria-label={`删除对话「${session.title}」`}
                          title="删除对话"
                          onClick={() => handleDeleteSession(session.id)}
                        >
                          <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            className="storyboard-ai-chat__icon-btn"
            aria-label="新建对话"
            title="新建对话"
            onClick={handleNewSession}
          >
            <Plus size={15} strokeWidth={1.9} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="storyboard-ai-chat__icon-btn"
            aria-label="收起 AI 对话"
            title="收起 AI 对话"
            onClick={onClose}
          >
            <PanelRightClose size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="storyboard-ai-chat__messages" ref={listRef}>
        <p className="storyboard-ai-chat__greeting">告诉我你想改脚本还是聊创意。</p>

        {!aiApi && (
          <div className="storyboard-ai-chat__notice" role="status">
            <span>请在创作家桌面版中使用 AI 对话功能。</span>
          </div>
        )}

        {aiApi && keySaved === false && (
          <div className="storyboard-ai-chat__notice" role="status">
            <span>尚未配置 DeepSeek API 密钥，配置后即可开始对话。</span>
            {onOpenSettings && (
              <button type="button" className="btn btn--line btn--sm" onClick={onOpenSettings}>
                <Settings size={13} strokeWidth={1.8} aria-hidden="true" />前往设置
              </button>
            )}
          </div>
        )}

        {activeSession.messages.map(msg => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="storyboard-ai-chat__row is-user">
                <div className="storyboard-ai-chat__user-bubble">
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="storyboard-ai-chat__msg-chips">
                      {msg.attachments.map((att, idx) => (
                        <span key={idx} className="storyboard-ai-chat__msg-chip">
                          <Paperclip size={11} aria-hidden="true" />{att.title}
                        </span>
                      ))}
                    </div>
                  )}
                  <p>{msg.content}</p>
                </div>
              </div>
            );
          }

          const thinking = msg.status === 'streaming' && !msg.content;
          const hasReasoning = Boolean(msg.reasoning?.trim());
          const thinkingOpen = Boolean(expandedThinking[msg.id]);
          const metaText = formatChatMeta(msg.elapsedMs, msg.usage);

          return (
            <div key={msg.id} className="storyboard-ai-chat__row is-assistant">
              {(hasReasoning || thinking) && (
                <div className="storyboard-ai-chat__thinking">
                  <button
                    type="button"
                    className={`storyboard-ai-chat__thinking-toggle${thinking ? ' is-live' : ''}`}
                    aria-expanded={thinkingOpen}
                    disabled={!hasReasoning}
                    onClick={() => setExpandedThinking(prev => ({ ...prev, [msg.id]: !prev[msg.id] }))}
                  >
                    <span className="storyboard-ai-chat__thinking-dot" aria-hidden="true" />
                    <span>{thinking ? '思考中' : '思考'}</span>
                    {hasReasoning && (
                      thinkingOpen
                        ? <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
                        : <ChevronRight size={13} strokeWidth={1.8} aria-hidden="true" />
                    )}
                  </button>
                  {thinkingOpen && hasReasoning && (
                    <div className="storyboard-ai-chat__thinking-body">{msg.reasoning}</div>
                  )}
                </div>
              )}

              {msg.content && (
                <div className="storyboard-ai-chat__assistant-body">{msg.content}</div>
              )}

              {msg.status === 'aborted' && (
                <p className="storyboard-ai-chat__status-note">已停止生成</p>
              )}

              {msg.status === 'error' && (
                <div className="storyboard-ai-chat__error" role="alert">
                  <span>{msg.error || '回复失败，请稍后重试。'}</span>
                  <div className="storyboard-ai-chat__error-actions">
                    {msg.error?.includes('密钥') && onOpenSettings && (
                      <button type="button" className="storyboard-ai-chat__inline-btn" onClick={onOpenSettings}>
                        <Settings size={12} aria-hidden="true" />去设置
                      </button>
                    )}
                    <button type="button" className="storyboard-ai-chat__inline-btn" onClick={() => handleRetry(msg.id)}>
                      <RotateCcw size={12} aria-hidden="true" />重试
                    </button>
                  </div>
                </div>
              )}

              {msg.status !== 'streaming' && (metaText || msg.content) && (
                <footer className="storyboard-ai-chat__meta-row">
                  {metaText ? (
                    <span className="storyboard-ai-chat__meta tabular">
                      <Sparkles size={12} strokeWidth={1.8} aria-hidden="true" />
                      {metaText}
                    </span>
                  ) : <span />}
                  {msg.content && (
                    <div className="storyboard-ai-chat__msg-actions">
                      <button
                        type="button"
                        className="storyboard-ai-chat__inline-btn"
                        title="复制回复"
                        onClick={() => void copyReply(msg.id, msg.content)}
                      >
                        {copiedId === msg.id
                          ? <Check size={12} strokeWidth={2} aria-hidden="true" />
                          : <Copy size={12} strokeWidth={1.8} aria-hidden="true" />}
                        {copiedId === msg.id ? '已复制' : '复制'}
                      </button>
                      {canInsertScript && !readOnly && (
                        <button
                          type="button"
                          className="storyboard-ai-chat__inline-btn"
                          title="将回复插入左侧脚本"
                          onClick={() => {
                            onInsertScript(msg.content);
                            showToast('已插入到脚本', { tone: 'success', duration: 1600 });
                          }}
                        >
                          <FilePlus2 size={12} strokeWidth={1.8} aria-hidden="true" />插入脚本
                        </button>
                      )}
                    </div>
                  )}
                </footer>
              )}
            </div>
          );
        })}
      </div>

      <div className="storyboard-ai-chat__composer-wrap">
        {selectedSources.length > 0 && (
          <div className="storyboard-ai-chat__attached" aria-label="已附带参考素材">
            {selectedSources.map(source => (
              <span key={source.id} className="storyboard-ai-chat__attached-chip">
                <Paperclip size={11} aria-hidden="true" />
                <span>{source.title}</span>
                <button
                  type="button"
                  aria-label={`移除「${source.title}」`}
                  onClick={() => toggleSourceAttachment(source.id)}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="storyboard-ai-chat__composer">
          <textarea
            ref={composerRef}
            className="storyboard-ai-chat__input"
            aria-label="发送消息给 AI"
            placeholder="消息"
            rows={1}
            value={input}
            disabled={!aiApi}
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={() => { composingRef.current = false; }}
            onKeyDown={onComposerKeyDown}
            onChange={event => setInput(event.currentTarget.value)}
          />
          <div className="storyboard-ai-chat__composer-bar">
            <div className="storyboard-ai-chat__popover-wrap" ref={attachWrapRef}>
              <button
                type="button"
                className={`storyboard-ai-chat__attach-btn${attachMenuOpen ? ' is-active' : ''}`}
                aria-label="添加快捷提问或项目素材"
                aria-expanded={attachMenuOpen}
                title="快捷提问 / 附带画布素材"
                onClick={() => setAttachMenuOpen(v => !v)}
              >
                <Plus size={15} strokeWidth={1.9} aria-hidden="true" />
              </button>
              {attachMenuOpen && (
                <div className="storyboard-ai-chat__attach-menu" role="menu" aria-label="快捷提问与参考素材">
                  <div className="storyboard-ai-chat__attach-group">
                    <span className="storyboard-ai-chat__attach-label">快捷提问</span>
                    {QUICK_PROMPTS.map(prompt => (
                      <button
                        key={prompt}
                        type="button"
                        role="menuitem"
                        className="storyboard-ai-chat__attach-item"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          void sendMessage(prompt);
                        }}
                      >
                        <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
                        <span>{prompt}</span>
                      </button>
                    ))}
                  </div>
                  {projectSources.length > 0 && (
                    <div className="storyboard-ai-chat__attach-group">
                      <span className="storyboard-ai-chat__attach-label">附带本项目画布素材</span>
                      {projectSources.map(source => {
                        const checked = selectedSourceIds.includes(source.id);
                        return (
                          <button
                            key={source.id}
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={checked}
                            className={`storyboard-ai-chat__attach-item${checked ? ' is-selected' : ''}`}
                            onClick={() => toggleSourceAttachment(source.id)}
                          >
                            {checked
                              ? <Check size={13} strokeWidth={2} aria-hidden="true" />
                              : <Paperclip size={13} strokeWidth={1.8} aria-hidden="true" />}
                            <span>{source.title}</span>
                            <small>{source.kind}</small>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {isStreaming ? (
              <button
                type="button"
                className="storyboard-ai-chat__send-btn is-stop"
                aria-label="停止生成"
                title="停止生成"
                onClick={stopGeneration}
              >
                <Square size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className={`storyboard-ai-chat__send-btn${input.trim() && aiApi ? ' is-ready' : ''}`}
                aria-label="发送消息"
                title="发送 (Enter)"
                disabled={!input.trim() || !aiApi}
                onClick={() => void sendMessage()}
              >
                <ArrowUp size={15} strokeWidth={2.2} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
