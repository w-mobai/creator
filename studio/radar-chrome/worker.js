const bridgeHeader = { 'X-Creator-Radar': '1' };
const keyFor = tab => 'creator-radar:' + tab;
const listeners = new Map();

function searchUrl(keyword) {
  const url = new URL('/search/' + encodeURIComponent(keyword), 'https://www.douyin.com');
  url.searchParams.set('type', 'video');
  return url;
}

async function listenForSearch(tab, documentId, address, signal) {
  while (!signal.aborted) {
    const response = await fetch(address, {
      method: 'POST', headers: bridgeHeader, credentials: 'omit', redirect: 'error', signal,
    });
    if (!response.ok) return;
    // The user might have navigated away, even within the same Douyin tab.
    const ready = await chrome.tabs.sendMessage(tab, { type: 'radar-ready' }, { documentId });
    if (!ready || signal.aborted) return;
    if (response.status === 204) continue;
    await connect(tab, new URL(await response.text()));
    return;
  }
}

function listen(tab, documentId, task) {
  listeners.get(tab)?.abort();
  const controller = new AbortController();
  listeners.set(tab, controller);
  void listenForSearch(tab, documentId, new URL(task.next, task.endpoint), controller.signal)
    .catch(() => { /* Closing the page or quitting Creator ends reuse. */ })
    .finally(() => { if (listeners.get(tab) === controller) listeners.delete(tab); });
}

async function connect(tab, url) {
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port
    || !/^\/creator-radar\/[a-f0-9]{40}$/.test(url.pathname) || url.search || url.hash) return { ok: false };
  const response = await fetch(url.href + '/job', {
    method: 'POST', headers: bridgeHeader, credentials: 'omit', redirect: 'error',
  });
  if (!response.ok) return { ok: false };
  const { keyword, days } = await response.json();
  if (typeof keyword !== 'string' || !keyword.trim() || keyword.length > 100 || ![1, 7, 180].includes(days)) return { ok: false };
  const next = response.headers.get('X-Creator-Radar-Next');
  const task = { endpoint: url.href, keyword, days, next, expires: Date.now() + 90000 };
  await chrome.storage.session.set({ [keyFor(tab)]: task });
  await chrome.tabs.update(tab, { url: searchUrl(keyword).href });
  return { ok: true };
}

async function handle(message, sender) {
  const tab = sender.tab?.id;
  if (sender.frameId !== 0 || tab === undefined || !sender.url) return { ok: false };
  const url = new URL(sender.url);
  const key = keyFor(tab);
  if (message?.type === 'connect-radar') return connect(tab, url);
  if (url.origin !== 'https://www.douyin.com') return { ok: false };
  const task = (await chrome.storage.session.get(key))[key];
  if (!task || task.expires < Date.now() || url.pathname !== searchUrl(task.keyword).pathname) return { ok: false };

  if (message?.type === 'radar-job' && !task.documentId && sender.documentId) {
    task.documentId = sender.documentId;
    await chrome.storage.session.set({ [key]: task });
    if (/^\/creator-radar\/[a-f0-9]{40}\/next$/.test(task.next)) listen(tab, sender.documentId, task);
    return { ok: true, keyword: task.keyword, days: task.days };
  }
  if (message?.type !== 'radar-result' || task.documentId !== sender.documentId) return { ok: false };
  const body = JSON.stringify(message.result);
  if (typeof body !== 'string' || body.length > 120000) return { ok: false };
  await chrome.storage.session.remove(key);
  const response = await fetch(task.endpoint + '/result', {
    method: 'POST', credentials: 'omit', redirect: 'error',
    headers: { ...bridgeHeader, 'Content-Type': 'application/json' }, body,
  });
  return { ok: response.ok };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply).catch(() => reply({ ok: false }));
  return true;
});
chrome.tabs.onRemoved.addListener(tab => {
  listeners.get(tab)?.abort();
  void chrome.storage.session.remove(keyFor(tab));
});
