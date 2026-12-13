import { DEFAULT_RADAR_FILTERS, type RadarFilters, type RadarResult, type RadarVideo } from '../../shared/douyin-radar';

interface WebVideo {
  aweme_id?: string;
  desc?: string;
  aweme_type?: number;
  images?: unknown[];
  video?: unknown;
  create_time?: number;
  statistics?: { digg_count?: number };
  author?: { sec_uid?: string; nickname?: string };
}
export function readRadarPage(body: {
  status_code?: number; data?: { aweme_info?: WebVideo }[]; aweme_list?: WebVideo[];
  has_more?: number; search_nil_info?: { search_nil_type?: string };
}, now: number, filters: RadarFilters = DEFAULT_RADAR_FILTERS) {
  if (body?.status_code !== 0 || /verify|shark/i.test(body.search_nil_info?.search_nil_type || '')) {
    throw new Error('抖音未返回搜索结果，请在抖音窗口检查登录或验证提示。');
  }
  const rows = Array.isArray(body.data) && body.data.length ? body.data.map(row => row?.aweme_info)
    : body.aweme_list ?? (Array.isArray(body.data) ? [] : null);
  if (!Array.isArray(rows) || (!rows.some(row => row?.aweme_id) && (rows.length || body.has_more))) {
    throw new Error('暂时无法读取这一页作品，请稍后重试。');
  }
  const seen = new Set<string>();
  const candidates: RadarVideo[] = [];
  const earliest = now - filters.days * 86400000;
  for (const row of rows.slice(0, 20)) {
    if (!row?.video || row.images?.length || [2, 68, 150].includes(row.aweme_type ?? -1)) continue;
    const id = row.aweme_id;
    if (typeof id !== 'string' || !/^\d{8,25}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const published = typeof row.create_time === 'number' ? row.create_time * 1000 : NaN;
    const likes = row.statistics?.digg_count;
    if (!Number.isFinite(published) || published > now || published < earliest
      || typeof likes !== 'number' || !Number.isSafeInteger(likes) || likes < filters.minLikes) continue;
    candidates.push({
      id, published, likes,
      title: typeof row.desc === 'string' && row.desc.trim() ? row.desc.trim().slice(0, 240) : '查看原片',
      author: typeof row.author?.nickname === 'string' ? row.author.nickname.slice(0, 80) : '抖音作者',
      authorId: typeof row.author?.sec_uid === 'string' ? row.author.sec_uid : '',
    });
  }
  return { scanned: seen.size, candidates };
}

export function finishRadar(keyword: string, page: ReturnType<typeof readRadarPage>, counts: Record<string, number>,
  checkedAt: number, filters: RadarFilters = DEFAULT_RADAR_FILTERS): RadarResult {
  const items: RadarResult['items'] = [];
  let unknown = 0;
  for (const video of page.candidates) {
    const followers = counts[video.authorId];
    if (!Number.isSafeInteger(followers) || followers < 0) unknown++;
    else if (followers <= filters.maxFollowers) items.push({ ...video, followers });
  }
  items.sort((a, b) => b.likes - a.likes || b.published - a.published);
  return { keyword, checkedAt, scanned: page.scanned, unknown, items };
}
