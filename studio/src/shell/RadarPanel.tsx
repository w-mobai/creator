import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ExternalLink, Radar, Search, X } from 'lucide-react';
import { DEFAULT_RADAR_FILTERS, parseRadarFilters, RADAR_PERIODS, type RadarFilters, type RadarProfile, type RadarResult } from '../../../shared/douyin-radar';

const storageKey = 'creator:radar-filters';
const profileKey = 'creator:radar-chrome-profile';

function initialFilters() {
  let saved: RadarFilters | undefined;
  try { saved = parseRadarFilters(JSON.parse(localStorage.getItem(storageKey) ?? 'null')); } catch { /* Use defaults. */ }
  const { days, minLikes, maxFollowers } = saved ?? DEFAULT_RADAR_FILTERS;
  return { days, minLikes: String(minLikes), maxFollowers: String(maxFollowers) };
}

function formFilters(form: ReturnType<typeof initialFilters>) {
  return parseRadarFilters({
    days: form.days,
    minLikes: form.minLikes === '' ? undefined : Number(form.minLikes),
    maxFollowers: form.maxFollowers === '' ? undefined : Number(form.maxFollowers),
  });
}

export default function RadarPanel({ close }: { close(): void }) {
  const [keyword, setKeyword] = useState('AI教程');
  const [profiles, setProfiles] = useState<RadarProfile[]>();
  const [profileId, setProfileId] = useState('');
  const [form, setForm] = useState(initialFilters);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<RadarResult>();
  const running = useRef(false);
  const alive = useRef(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const api = window.fieldRadar;
  const filters = formFilters(form);

  function changeFilters(next: typeof form) {
    setForm(next);
    const valid = formFilters(next);
    if (valid) {
      try { localStorage.setItem(storageKey, JSON.stringify(valid)); } catch { /* Search works without stored preferences. */ }
    }
  }

  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    input.current?.focus();
  }, []);

  function dismiss() {
    dialog.current?.close();
    close();
  }

  useEffect(() => {
    alive.current = true;
    if (!api) return;
    if (typeof api.profiles !== 'function') {
      setProfiles([]);
      setError('请重启创作家，启用Chrome账号选择。');
      return;
    }
    let disposed = false;
    void api.profiles().then(items => {
      if (disposed) return;
      setProfiles(items);
      let saved: string | null = null;
      try { saved = localStorage.getItem(profileKey); } catch { /* The choice is optional until search. */ }
      if (saved && items.some(item => item.id === saved)) setProfileId(saved);
      else if (saved) setNotice('上次选择的Chrome账号已不可用，请重新选择。');
    }).catch(cause => {
      if (disposed) return;
      setProfiles([]);
      setError(cause instanceof Error ? cause.message : '无法读取Chrome账号。');
    });
    const unsubscribe = api.onStatus(setStatus);
    return () => {
      disposed = true;
      alive.current = false;
      unsubscribe();
      if (running.current) void api.cancel().catch(() => {});
    };
  }, [api]);

  async function search() {
    if (!api || !profileId || running.current || !keyword.trim() || !filters) return;
    running.current = true;
    setStatus('正在准备搜索…');
    setResult(undefined);
    setError('');
    setNotice('');
    try {
      const response = await api.search(keyword.trim(), filters, profileId);
      if (alive.current) setResult(response);
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : '搜索失败，请重试。');
    } finally {
      running.current = false;
      if (alive.current) setStatus('');
    }
  }

  return <dialog ref={dialog} id="douyin-radar-panel" aria-labelledby="douyin-radar-title" className="radar-panel"
    onCancel={event => { event.preventDefault(); dismiss(); }} onKeyDown={event => event.stopPropagation()}>
    <header>
      <h2 id="douyin-radar-title"><Radar size={18} aria-hidden="true" />抖音选题雷达</h2>
      <button type="button" aria-label="关闭雷达" onClick={dismiss}><X size={17} aria-hidden="true" /></button>
    </header>
    <form onSubmit={event => { event.preventDefault(); void search(); }}
      onChange={() => { setResult(undefined); if (profiles?.length) setError(''); }}>
      <div className="radar-query">
        <input ref={input} aria-label="搜索关键词" placeholder="输入抖音关键词" value={keyword} maxLength={100}
          disabled={!!status} onChange={event => setKeyword(event.target.value)} />
        <button type="submit" disabled={!api || !profileId || !!status || !keyword.trim() || !filters}><Search size={15} />搜索</button>
      </div>
      <fieldset className="radar-filters" disabled={!!status}>
        <legend className="sr-only">筛选条件</legend>
        <label>发布时间
          <select value={form.days} onChange={event => changeFilters({ ...form, days: Number(event.target.value) as RadarFilters['days'] })}>
            {Object.entries(RADAR_PERIODS).map(([days, period]) => <option key={days} value={days}>{period.label}</option>)}
          </select>
        </label>
        <label>最低点赞数
          <input type="number" min="0" step="1" required value={form.minLikes}
            onChange={event => changeFilters({ ...form, minLikes: event.target.value })} />
        </label>
        <label>粉丝数上限
          <input type="number" min="0" step="1" required value={form.maxFollowers}
            onChange={event => changeFilters({ ...form, maxFollowers: event.target.value })} />
        </label>
      </fieldset>
    </form>
    {api && <div className="radar-account">
      <label htmlFor="radar-profile">浏览器账号</label>
      <select id="radar-profile" value={profileId} disabled={!!status || !profiles?.length}
        onChange={event => {
          const id = event.target.value;
          setProfileId(id);
          setResult(undefined);
          setError('');
          setNotice('');
          try { localStorage.setItem(profileKey, id); } catch { setNotice('本次选择有效，下次打开需重新选择。'); }
        }}>
        <option value="" disabled>{!profiles ? '正在读取…' : profiles.length ? '选择Chrome个人资料' : '未找到个人资料'}</option>
        {profiles?.map(item => <option key={item.id} value={item.id}>
          {profiles.some(other => other.id !== item.id && other.name === item.name) ? item.name + '（' + item.id + '）' : item.name}
        </option>)}
      </select>
      <button type="button" disabled={!!status || !profileId} onClick={() => {
        setError('');
        void api.setupChrome(profileId).then(() => setNotice('在所选账号的扩展页打开开发者模式，点「加载已解压的扩展程序」，选择刚打开的文件夹。'))
          .catch(error => setError(error instanceof Error ? error.message : '无法打开Chrome扩展页。'));
      }}>安装Chrome扩展</button>
    </div>}
    {!filters && <p role="status">点赞数和粉丝数需填写0或更大的整数。</p>}
    {!api && <p>请在创作家桌面版打开雷达。</p>}
    {status && <div className="radar-status" role="status">{status}<button onClick={() => void api?.cancel().catch(() => setError('取消失败，请重试。'))}>取消</button></div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p role="status">「{result.keyword}」本页查到{result.scanned}条视频，{result.items.length}条符合条件。
        {result.unknown > 0 && <span>另有{result.unknown}条粉丝数待核实。</span>}</p>
      <ol>{result.items.map(item => <li key={item.id}>
        <button onClick={() => void api?.openVideo(item.id, profileId)
          .catch(() => setError('打开原片失败，请重试。'))}>{item.title}<ExternalLink size={13} /></button>
        <small>{item.author} · {item.followers.toLocaleString('zh-CN')}粉 · {item.likes.toLocaleString('zh-CN')}赞</small>
        <small>{new Date(item.published).toLocaleDateString('zh-CN')}发布</small>
      </li>)}</ol>
      <small>查询于{new Date(result.checkedAt).toLocaleTimeString('zh-CN')}</small>
    </>}
  </dialog>;
}
