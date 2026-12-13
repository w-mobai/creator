import { BrowserWindow, shell } from 'electron';
import path from 'node:path';
import { openRadarChrome, requireRadarProfile } from './radar-chrome-profiles';
import { DEFAULT_RADAR_FILTERS, parseRadarFilters } from '../../shared/douyin-radar';
import { finishRadar, readRadarPage } from './radar-results';
import { searchInBrowser } from './radar-browser-bridge';

const searchMessages: Record<string, string> = {
  limited: '抖音提示访问频繁，雷达已停止搜索。请等抖音恢复访问后再试。',
  login: '请在Chrome的抖音网页完成登录或验证，再回雷达搜索。',
  timeout: '抖音搜索超时，可以稍后重试。',
  filters: 'Chrome已打开抖音，但没有找到网页上的搜索筛选项。',
  'page-response': 'Chrome已选择搜索条件，但没读到对应的作品数据。',
  unavailable: '抖音没有返回可读取的搜索结果。',
};
let active: AbortController | undefined;

export function cancelRadar() { active?.abort(); }

async function radarOperation<T>(owner: BrowserWindow, task: (signal: AbortSignal) => Promise<T>) {
  if (active) throw new Error('雷达已有操作正在进行。');
  const controller = new AbortController();
  active = controller;
  const abort = () => controller.abort();
  owner.once('closed', abort);
  try {
    return await task(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new Error('雷达操作已取消。');
    throw error;
  } finally {
    owner.removeListener('closed', abort);
    active = undefined;
  }
}

function showStatus(owner: BrowserWindow, text: string) {
  if (!owner.isDestroyed()) owner.webContents.send('field-radar:status', text);
}

export async function openRadarVideo(id: unknown, profileId: unknown) {
  if (typeof id !== 'string' || !/^\d{8,25}$/.test(id)) throw new Error('作品编号无效。');
  await openRadarChrome(await requireRadarProfile(profileId), 'https://www.douyin.com/video/' + id);
}

export async function setupChromeRadar(profileId: unknown) {
  const profile = await requireRadarProfile(profileId);
  const error = await shell.openPath(path.join(__dirname, 'radar-chrome'));
  if (error) throw new Error('找不到Chrome扩展文件夹，请重新构建创作家。');
  await openRadarChrome(profile, 'chrome://extensions/');
}

export function searchRadar(owner: BrowserWindow, input: unknown, options: unknown, profileId: unknown) {
  const keyword = typeof input === 'string' ? input.trim() : '';
  if (!keyword || keyword.length > 100) throw new Error('请输入1到100个字的关键词。');
  const filters = options === undefined ? DEFAULT_RADAR_FILTERS : parseRadarFilters(options);
  if (!filters) throw new Error('请选择发布时间，点赞数和粉丝数需填写0或更大的整数。');
  return radarOperation(owner, async signal => {
    const profile = await requireRadarProfile(profileId);
    showStatus(owner, '正在连接「' + profile.name + '」的雷达扩展…');
    const reply = await searchInBrowser(profile.id, keyword, filters.days, signal, url => openRadarChrome(profile, url),
      () => showStatus(owner, 'Chrome已连接，正在读取抖音搜索结果…')) as {
      state?: string; rows?: (NonNullable<Parameters<typeof readRadarPage>[0]['aweme_list']>[number] & {
        author?: { sec_uid?: string; follower_count?: number };
      })[];
    };
    if (reply?.state !== 'ok' || !Array.isArray(reply.rows)) {
      throw new Error((reply?.state && Object.hasOwn(searchMessages, reply.state) && searchMessages[reply.state]) || searchMessages.unavailable);
    }

    const now = Date.now();
    const page = readRadarPage({ status_code: 0, aweme_list: reply.rows }, now, filters);
    const counts = new Map<string, number>();
    for (const row of reply.rows) {
      const author = row?.author;
      const id = author?.sec_uid;
      const count = author?.follower_count;
      if (typeof id === 'string' && id && typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) counts.set(id, count);
    }
    return finishRadar(keyword, page, Object.fromEntries(counts), now, filters);
  });
}
