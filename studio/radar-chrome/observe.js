(() => {
  const dataEvent = 'creator-radar:public-search-data';
  // Install before the site's bundle captures fetch/XHR, but only read a response
  // after the isolated content script confirms the one-time job for this tab.
  let armed = false;
  window.addEventListener('creator-radar:observe-public-search', () => { armed = true; }, { once: true });
  window.addEventListener('creator-radar:stop-public-search', () => {
    armed = false;
    if (window.fetch === radarFetch) window.fetch = fetchPage;
    if (XMLHttpRequest.prototype.send === radarSend) XMLHttpRequest.prototype.send = send;
  }, { once: true });

  function requestOptions(rawUrl) {
    try {
      const url = new URL(rawUrl, location.href);
      if (url.origin !== location.origin || url.pathname !== '/aweme/v1/web/search/item/') return;
      const flags = JSON.parse(url.searchParams.get('filter_selected') || '{}') ?? {};
      return {
        keyword: url.searchParams.get('keyword'),
        days: Number(url.searchParams.get('publish_time') ?? flags.publish_time),
        order: Number(url.searchParams.get('sort_type') ?? flags.sort_type),
      };
    } catch { return undefined; }
  }

  const number = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

  function publicRows(data) {
    const rows = Array.isArray(data.data) && data.data.length
      ? data.data.map(row => row?.aweme_info)
      : data.aweme_list ?? (Array.isArray(data.data) ? [] : null);
    if (!Array.isArray(rows)) return undefined;
    return rows.slice(0, 20).flatMap(row => {
      if (!row?.video || row.images?.length || [2, 68, 150].includes(row.aweme_type) || !/^\d{8,25}$/.test(row.aweme_id || '')) return [];
      return [{
        aweme_id: String(row.aweme_id),
        video: true,
        desc: typeof row.desc === 'string' ? row.desc.slice(0, 240) : '',
        create_time: number(row.create_time),
        statistics: { digg_count: number(row.statistics?.digg_count) },
        author: {
          sec_uid: typeof row.author?.sec_uid === 'string' ? row.author.sec_uid.slice(0, 160) : '',
          nickname: typeof row.author?.nickname === 'string' ? row.author.nickname.slice(0, 80) : '',
          follower_count: number(row.author?.follower_count),
        },
      }];
    });
  }

  function emit(options, state, rows) {
    window.dispatchEvent(new CustomEvent(dataEvent, { detail: JSON.stringify({ ...options, state, rows }) }));
  }

  function accept(options, status, data) {
    if (status === 429 || /(?:登录|访问|请求|操作)(?:过于|太)?频繁/.test(data?.status_msg ?? '')) return emit(options, 'limited');
    if (status === 401 || /verify|shark/i.test(data?.search_nil_info?.search_nil_type ?? '') || /登录|验证/.test(data?.status_msg ?? '')) {
      return emit(options, 'login');
    }
    if (options.order !== 1) return;
    const rows = data?.status_code === 0 ? publicRows(data) : undefined;
    if (rows && (rows.length || !data.has_more)) emit(options, 'ok', rows);
    else emit(options, 'unavailable');
  }

  const fetchPage = window.fetch;
  async function radarFetch(...args) {
    const response = await fetchPage.apply(this, args);
    if (!armed) return response;
    const options = requestOptions(response.url);
    if (options && (options.order === 1 || [401, 429].includes(response.status))) {
      void response.clone().json().then(data => accept(options, response.status, data))
        .catch(() => accept(options, response.status));
    }
    return response;
  }

  const send = XMLHttpRequest.prototype.send;
  function radarSend(...args) {
    if (!armed) return send.apply(this, args);
    this.addEventListener('load', () => {
      if (!armed) return;
      const options = requestOptions(this.responseURL);
      if (!options || (options.order !== 1 && ![401, 429].includes(this.status))) return;
      try {
        const data = this.responseType === 'json' ? this.response
          : this.responseType === '' || this.responseType === 'text' ? JSON.parse(this.responseText) : undefined;
        accept(options, this.status, data);
      } catch { accept(options, this.status); }
    }, { once: true });
    return send.apply(this, args);
  }
  window.fetch = radarFetch;
  XMLHttpRequest.prototype.send = radarSend;
})();
