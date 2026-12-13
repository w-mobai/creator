(async () => {
  let task;
  let done = false;
  const dataEvent = 'creator-radar:public-search-data';
  const finish = result => {
    if (done || !task?.ok) return;
    done = true;
    window.removeEventListener(dataEvent, receive);
    window.dispatchEvent(new Event('creator-radar:stop-public-search'));
    void chrome.runtime.sendMessage({ type: 'radar-result', result }).catch(() => {});
  };

  function match(response) {
    if (response.keyword !== task.keyword) return;
    if (response.state === 'limited' || response.state === 'login') { finish({ state: response.state }); return; }
    const period = response.days === task.days || (task.days === 180 && response.days === 182);
    if (period && response.order === 1) finish({ state: response.state, rows: response.rows });
  }

  function receive(event) {
    if (typeof event.detail !== 'string' || event.detail.length > 120000) return;
    try {
      if (task?.ok) match(JSON.parse(event.detail));
    } catch { /* The site does not participate in local messaging. */ }
  }
  window.addEventListener(dataEvent, receive);
  task = await chrome.runtime.sendMessage({ type: 'radar-job' }).catch(() => undefined);
  if (!task?.ok) {
    window.removeEventListener(dataEvent, receive);
    window.dispatchEvent(new Event('creator-radar:stop-public-search'));
    return;
  }
  const searchPath = location.pathname;
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type !== 'radar-ready') return;
    const url = new URL(location.href);
    reply(url.pathname === searchPath && !url.searchParams.has('modal_id')
      && (!url.searchParams.has('type') || url.searchParams.get('type') === 'video'));
  });
  window.dispatchEvent(new Event('creator-radar:observe-public-search'));

  const range = { 1: '一天内', 7: '一周内', 180: '半年内' }[task.days];
  const filters = [range, '最多点赞'];
  let index = 0;
  let lastMenuAttempt = 0;
  let hovered = false;
  const until = Date.now() + 45000;
  while (!done && Date.now() < until) {
    if (/验证码|安全验证/.test(document.title) || document.querySelector('#captcha_container')?.getClientRects().length) {
      finish({ state: 'login' });
      break;
    }
    if (index < filters.length) {
      const nodes = [...document.querySelectorAll('span,div,button,label,li,[role="button"]')].reverse();
      const find = label => nodes.find(el => el.getClientRects().length
        && getComputedStyle(el).visibility === 'visible' && el.textContent?.trim() === label);
      const option = find(filters[index]);
      if (option) {
        option.click();
        index++;
        hovered = false;
        lastMenuAttempt = 0;
      } else {
        const menu = find('筛选');
        const now = Date.now();
        if (menu && now - lastMenuAttempt >= 1500) {
          lastMenuAttempt = now;
          if (hovered) menu.click();
          else {
            menu.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
            menu.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
            menu.dispatchEvent(new MouseEvent('mouseenter'));
          }
          hovered = !hovered;
        }
      }
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!done) finish({ state: index < filters.length ? 'filters' : 'page-response' });
})();
