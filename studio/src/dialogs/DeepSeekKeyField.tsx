import { useEffect, useId, useRef, useState } from 'react';
import type { DeepSeekKeyStatus } from '../../native/contracts';

export default function DeepSeekKeyField({ setupOnly, onReady }: {
  setupOnly?: boolean;
  onReady?: (ready: boolean) => void;
}) {
  const api = window.fieldScriptAnalysis;
  const inputId = useId();
  const [status, setStatus] = useState<DeepSeekKeyStatus | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);

  useEffect(() => {
    if (!api) return;
    let alive = true;
    void api.keyStatus().then(result => {
      if (alive) {
        setStatus(result);
        onReady?.(result.saved);
      }
    }, () => {
      if (alive) {
        setStatus({ saved: false, unreadable: false });
        setError('没有读到本机密钥状态，可以重新保存。');
      }
    });
    return () => { alive = false; };
  }, [api, onReady]);

  async function save() {
    if (!api || !key.trim() || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await api.saveKey(key);
      setKey('');
      setStatus({ saved: true, unreadable: false });
      onReady?.(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存密钥失败，请重试。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (setupOnly && status?.saved) return null;
  return (
    <section className="settings-section deepseek-key">
      <div className="settings-section__head">
        <label className="dialog-section-title" htmlFor={api ? inputId : undefined}>DeepSeek API 密钥</label>
        {status?.saved && <span className="settings-storage-badge" role="status">已保存在本机</span>}
      </div>
      {api ? <>
        <div className="dialog-field deepseek-key__row">
          <input id={inputId} type="password" autoComplete="off" spellCheck={false} maxLength={2_000}
            placeholder={status?.saved ? '填写新密钥可替换' : '粘贴 DeepSeek API 密钥'}
            value={key} onChange={event => setKey(event.target.value)} disabled={!status || busy} />
          <button type="button" className="btn" disabled={!status || busy || !key.trim()} onClick={() => void save()}>
            {busy ? '正在保存…' : '保存密钥'}
          </button>
        </div>
        <p className="dialog-hint settings-storage__hint">
          {status?.unreadable ? '本机密钥无法读取，请重新填写。' : '用于文案拆解与分镜头 AI 对话。密钥加密保存在这台电脑上。'}
        </p>
      </> : <p className="dialog-hint">请在创作家桌面版中配置密钥和使用 AI 功能。</p>}
      {error && <p className="translation-settings__error" role="alert">{error}</p>}
    </section>
  );
}
