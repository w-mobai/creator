import { useState } from 'react';
import InspectorDialog from '../InspectorDialog';
import { ANALYSIS_FOCUS_LIMIT } from '../script-analysis';
import DeepSeekKeyField from './DeepSeekKeyField';

const FOCUS_KEY = 'field:script-analysis-focus';

export function StartScriptAnalysisDialog({ title, onAnalyze, onClose }: {
  title: string;
  onAnalyze: (focus: string) => void;
  onClose: () => void;
}) {
  const [focus, setFocus] = useState(() => {
    try { return localStorage.getItem(FOCUS_KEY) ?? ''; }
    catch { return ''; }
  });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  function analyze() {
    if (!ready || !focus.trim()) return;
    setError('');
    try {
      try { localStorage.setItem(FOCUS_KEY, focus.trim()); } catch { /* The profile may block optional preferences. */ }
      onAnalyze(focus.trim());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '文案拆解失败，请重试。');
    }
  }

  return (
    <InspectorDialog title="AI文案拆解" className="script-analysis-start" closeLabel="取消文案拆解"
      onCancel={onClose}>
      <div className="script-analysis-start__body">
        <p className="script-analysis-source">{title}</p>
        <DeepSeekKeyField setupOnly onReady={setReady} />
        <div className="dialog-field">
          <label className="dialog-label" htmlFor="script-analysis-focus">我的定位</label>
          <textarea id="script-analysis-focus" data-autofocus rows={2} maxLength={ANALYSIS_FOCUS_LIMIT}
            value={focus} onChange={event => setFocus(event.target.value)}
            placeholder="例如：分享普通人能上手的AI工具教程" />
        </div>
        <p className="dialog-hint">开始后，视频标题、逐字稿和我的定位会发送给 DeepSeek。调用可能消耗账户余额。</p>
        {error && <p className="translation-settings__error" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer">
        <button type="button" className="btn" onClick={onClose}>取消</button>
        <button type="button" className="btn btn--primary" disabled={!ready || !focus.trim()}
          onClick={analyze}>开始拆解</button>
      </footer>
    </InspectorDialog>
  );
}
