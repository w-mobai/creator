import { useCallback, useRef, useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';
import { timecode } from '../model';
import type { ScriptAnalysis } from '../script-analysis';
import { showToast } from '../shell/Toasts';

const SECTIONS = [
  { id: 'intro', label: '总结' },
  { id: 'hook', label: '开头' },
  { id: 'structure', label: '结构' },
  { id: 'points', label: '要点' },
  { id: 'proof', label: '说服' },
  { id: 'golden', label: '金句' },
  { id: 'template', label: '填空脚本' },
  { id: 'rewrite', label: '改写' },
] as const;

type SectionId = typeof SECTIONS[number]['id'];
const SECTION_TOP_INSET = 12;

function getSectionHeading(container: HTMLElement, sectionId: SectionId) {
  return container.querySelector<HTMLElement>(`[data-analysis-section="${sectionId}"] > h4`);
}

export function ScriptAnalysisCardBody({ result, sourceTitle, onPlay }: {
  result: ScriptAnalysis;
  sourceTitle?: string;
  onPlay?: (time: number) => void;
}) {
  const [activeSection, setActiveSection] = useState<SectionId>('intro');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const jumpTopRef = useRef<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const scrollRef = useCallback((element: HTMLDivElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    bodyRef.current = element;
    if (!element) return;
    const stopCanvasPan = (event: WheelEvent) => {
      if (event.metaKey || event.ctrlKey) return;
      jumpTopRef.current = null;
      event.stopPropagation();
    };
    element.addEventListener('wheel', stopCanvasPan);
    cleanupRef.current = () => element.removeEventListener('wheel', stopCanvasPan);
  }, []);

  function timestamp(time?: number) {
    if (time === undefined) return null;
    const stamp = timecode(time);
    return onPlay
      ? <button type="button" className="script-analysis-time" aria-label={`播放原视频 ${stamp}`} onClick={event => { if (!event.defaultPrevented) onPlay(time); }}>
          <Play size={11} aria-hidden="true" />{stamp}
        </button>
      : <span className="script-analysis-time">{stamp}</span>;
  }

  async function copyPiece(key: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      showToast(`已复制${label}`, { tone: 'success', duration: 1800 });
      window.setTimeout(() => setCopiedId(current => current === key ? null : current), 1800);
    } catch {
      showToast('复制失败，可手动选中文字复制');
    }
  }

  function jumpToSection(sectionId: SectionId) {
    const container = bodyRef.current;
    if (!container) return;
    const heading = getSectionHeading(container, sectionId);
    if (!heading) return;
    const bounds = container.getBoundingClientRect();
    const scale = bounds.height / container.clientHeight || 1;
    const offset = container.scrollTop + (heading.getBoundingClientRect().top - bounds.top) / scale;
    const top = Math.max(0, Math.min(offset - SECTION_TOP_INSET, container.scrollHeight - container.clientHeight));
    jumpTopRef.current = Math.abs(container.scrollTop - top) > 1 ? top : null;
    setActiveSection(sectionId);
    container.scrollTo({ top, behavior: 'smooth' });
  }

  function syncActiveSection(container: HTMLDivElement) {
    const { clientHeight, scrollHeight, scrollTop } = container;
    const bounds = container.getBoundingClientRect();
    const scale = bounds.height / clientHeight || 1;
    const topInset = (SECTION_TOP_INSET + 1) * scale;
    // Let the final headings become active even when there is no room to scroll them up to the top.
    const remainingScroll = Math.max(0, scrollHeight - clientHeight - scrollTop);
    const endProgress = scrollTop > 0 ? Math.max(0, 1 - remainingScroll / (clientHeight / 4)) : 0;
    const readingLine = bounds.top + topInset + endProgress * (bounds.height - topInset);
    let currentSection: SectionId = 'intro';
    for (const { id } of SECTIONS) {
      const heading = getSectionHeading(container, id);
      if (heading && heading.getBoundingClientRect().top <= readingLine) currentSection = id;
    }
    setActiveSection(currentSection);
  }

  return (
    <div className="script-analysis-card__wrap">
      <nav className="script-analysis-card__nav nodrag" aria-label="拆解目录快速跳转">
        <div className="script-analysis-card__chips">
          {SECTIONS.map(sec => (
            <button
              key={sec.id}
              type="button"
              className="script-analysis-card__chip"
              aria-current={activeSection === sec.id ? 'location' : undefined}
              onClick={() => jumpToSection(sec.id)}
            >
              {sec.label}
            </button>
          ))}
        </div>
      </nav>

      <div ref={scrollRef} className="script-analysis-card__body nodrag nopan" tabIndex={0} role="region"
        aria-label="文案拆解内容" onDoubleClick={event => event.stopPropagation()}
        onScroll={event => {
          if (jumpTopRef.current === null) syncActiveSection(event.currentTarget);
        }}
        onScrollEnd={event => {
          const jumpTop = jumpTopRef.current;
          jumpTopRef.current = null;
          if (jumpTop !== null && Math.abs(event.currentTarget.scrollTop - jumpTop) > 1) {
            syncActiveSection(event.currentTarget);
          }
        }}
        onPointerDownCapture={event => {
          jumpTopRef.current = null;
          event.currentTarget.removeAttribute('data-keyboard-focus');
        }}
        onFocus={event => {
          if (event.target === event.currentTarget) {
            const region = event.currentTarget;
            region.toggleAttribute('data-keyboard-focus', region.matches(':focus-visible'));
          }
        }}
        onKeyDown={event => {
          if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
            jumpTopRef.current = null;
            event.stopPropagation();
          }
        }}>
        {sourceTitle && <p className="script-analysis-card__source">{sourceTitle}</p>}
        <section className="script-analysis-card__intro" data-analysis-section="intro">
          <h4>一句话总结</h4>
          <p className="script-analysis-card__summary">{result.summary}</p>
        </section>

        <section data-analysis-section="hook">
          <h4>开头拆解 {timestamp(result.hook.evidence?.time)}</h4>
          <div className="script-analysis-hook">
            {result.hook.quote && <blockquote>「{result.hook.quote}」</blockquote>}
            <p>{result.hook.technique}</p>
          </div>
        </section>

        <section data-analysis-section="structure">
          <h4>文案结构</h4>
          <ol className="script-analysis-timeline">
            {result.structure.map((stage, index) => (
              <li key={index}>
                <h5>{stage.stage} {timestamp(stage.evidence?.time)}</h5>
                <p>{stage.summary}</p>
                {stage.evidence && <blockquote>{stage.evidence.text}</blockquote>}
                {stage.transition && <p className="script-analysis-transition">{stage.transition}</p>}
              </li>
            ))}
          </ol>
        </section>

        <section data-analysis-section="points">
          <h4>核心要点</h4>
          {result.core_points.length ? <ul>{result.core_points.map((point, index) => <li key={index}>{point}</li>)}</ul> : <p>无</p>}
        </section>

        <section data-analysis-section="proof">
          <h4>说服方式</h4>
          {result.proof_methods.length ? <ul>{result.proof_methods.map((proof, index) => (
            <li key={index}>
              <p>{proof.method} {timestamp(proof.evidence?.time)}</p>
              {proof.evidence && <blockquote>{proof.evidence.text}</blockquote>}
            </li>
          ))}</ul> : <p>无</p>}
        </section>

        <section data-analysis-section="golden">
          <h4>可借鉴金句</h4>
          {result.golden_lines.length
            ? result.golden_lines.map((quote, index) => {
                const key = `quote-${index}`;
                return (
                  <div key={index} className="script-analysis-quote-row">
                    <blockquote>「{quote}」</blockquote>
                    <button
                      type="button"
                      className="script-analysis-quote-copy"
                      aria-label={`复制金句：${quote}`}
                      title="复制这句金句"
                      onClick={() => void copyPiece(key, quote, '金句')}
                    >
                      {copiedId === key ? <Check size={13} strokeWidth={2.2} aria-hidden="true" /> : <Copy size={13} strokeWidth={1.85} aria-hidden="true" />}
                    </button>
                  </div>
                );
              })
            : <p>无</p>}
        </section>

        <section>
          <h4>结尾与引导</h4>
          <p>{result.cta}</p>
        </section>

        <section data-analysis-section="template">
          <h4>填空脚本</h4>
          <div className="script-analysis-template">{result.script_template}</div>
        </section>

        <section data-analysis-section="rewrite">
          <h4>改写方向</h4>
          <ul>{result.rewrite_ideas.map((idea, index) => <li key={index}><strong>{idea.title}</strong><p>{idea.angle}</p></li>)}</ul>
        </section>
      </div>
    </div>
  );
}
