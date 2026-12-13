import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Clapperboard, FileText, PanelRightOpen } from 'lucide-react';
import type { Board } from '../model';
import { STORAGE_LIMITS } from '../storage';
import StoryboardAiChat from './StoryboardAiChat';

const tabs = [
  { id: 'script', label: '脚本', icon: FileText },
  { id: 'shots', label: '分镜制作', icon: Clapperboard },
] as const;
type Tab = typeof tabs[number]['id'];

export default function StoryboardSection({
  board,
  script,
  readOnly,
  onScriptChange,
  onOpenSettings,
}: {
  board?: Board;
  urls?: Readonly<Record<string, string>>;
  script: string;
  readOnly: boolean;
  onScriptChange: (script: string) => void;
  onOpenSettings?: () => void;
}) {
  const id = useId();
  const [tab, setTab] = useState<Tab>('script');
  const [chatOpen, setChatOpen] = useState(true);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    let next: Tab;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': next = tab === 'script' ? 'shots' : 'script'; break;
      case 'Home': next = 'script'; break;
      case 'End': next = 'shots'; break;
      default: return;
    }
    event.preventDefault();
    setTab(next);
    document.getElementById(`${id}-${next}-tab`)?.focus();
  }

  function insertIntoScript(snippet: string) {
    if (readOnly || !snippet) return;
    const editor = editorRef.current;
    if (!editor || tab !== 'script') {
      const next = script.trim() ? `${script.trimEnd()}\n\n${snippet}` : snippet;
      onScriptChange(next.slice(0, STORAGE_LIMITS.scriptLength));
      return;
    }
    const start = editor.selectionStart ?? script.length;
    const end = editor.selectionEnd ?? script.length;
    const prefix = start > 0 && !script.slice(0, start).endsWith('\n') ? '\n' : '';
    const text = `${prefix}${snippet}`;
    const next = `${script.slice(0, start)}${text}${script.slice(end)}`.slice(0, STORAGE_LIMITS.scriptLength);
    onScriptChange(next);
    requestAnimationFrame(() => {
      editor.focus();
      const caret = Math.min(next.length, start + text.length);
      editor.setSelectionRange(caret, caret);
    });
  }

  return (
    <section className="storyboard-section" aria-label="分镜头">
      <div className="storyboard-main">
        <header className="storyboard-section__bar">
          <div className="storyboard-section__bar-spacer" aria-hidden="true" />
          <div className="storyboard-section__tabs" role="tablist" aria-label="分镜头选项卡">
            {tabs.map(({ id: tabId, label, icon: Icon }) => (
              <button
                key={tabId}
                id={`${id}-${tabId}-tab`}
                type="button"
                role="tab"
                aria-controls={`${id}-${tabId}-panel`}
                aria-selected={tab === tabId}
                tabIndex={tab === tabId ? 0 : -1}
                onKeyDown={onTabKeyDown}
                onClick={() => setTab(tabId)}
              >
                <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <div className="storyboard-section__bar-end">
            {!chatOpen && (
              <button
                type="button"
                className="btn btn--line btn--sm"
                aria-label="展开 AI 对话"
                title="展开 AI 对话"
                onClick={() => setChatOpen(true)}
              >
                <PanelRightOpen size={14} strokeWidth={1.8} aria-hidden="true" />
                AI 对话
              </button>
            )}
          </div>
        </header>

        <div
          className="storyboard-section__panel"
          id={`${id}-script-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-script-tab`}
          hidden={tab !== 'script'}
        >
          <textarea
            ref={editorRef}
            className="storyboard-section__editor"
            aria-label="创作脚本"
            value={script}
            placeholder={readOnly ? '暂无脚本' : '在这里写你的脚本…'}
            readOnly={readOnly}
            maxLength={STORAGE_LIMITS.scriptLength}
            spellCheck={false}
            onChange={event => onScriptChange(event.currentTarget.value.replaceAll('\u0000', ''))}
          />
        </div>

        <div
          className="storyboard-section__panel storyboard-section__panel--placeholder"
          id={`${id}-shots-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-shots-tab`}
          hidden={tab !== 'shots'}
          tabIndex={0}
        />
      </div>

      {chatOpen && (
        <StoryboardAiChat
          board={board}
          script={script}
          readOnly={readOnly}
          canInsertScript={tab === 'script'}
          onInsertScript={insertIntoScript}
          onClose={() => setChatOpen(false)}
          onOpenSettings={onOpenSettings}
        />
      )}
    </section>
  );
}
