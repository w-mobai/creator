import { existsSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import path from 'node:path';
import { runProcess, toolPaths, type MediaOptions } from '../../electron/media';
import type { Source } from '../../shared/types';
import { detectDownieApp, downloadViaDownie, type DownieAppInfo, type DownieDownloadResult } from './downie-bridge';

export interface VideoInput {
  url: string;
  originalText: string;
  key: string;
  platform: string;
}

export interface DownloadOptions extends MediaOptions {
  detectDownie?: () => DownieAppInfo | null;
  downloadWithDownie?: (
    appInfo: DownieAppInfo,
    targetUrl: string,
    tmpDir: string,
    ffprobePath: string,
    options: MediaOptions,
  ) => Promise<DownieDownloadResult>;
}

const directExtension = /\.(mp4|m4v|webm|mov|mkv)$/i;
const abortError = () => Object.assign(new Error('任务已取消'), { name: 'AbortError' });
const domainIs = (host: string, domain: string) => host === domain || host.endsWith('.' + domain);

/** Only public destinations are supported. */
export function isPublicAddress(address: string): boolean {
  const host = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(host) === 4) {
    const [a, b] = host.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18, 19].includes(b)));
  }
  if (isIP(host) === 6) return /^(2|3)[0-9a-f]{0,3}:/.test(host) && !host.startsWith('2001:db8:');
  return host.includes('.') && !host.endsWith('.local') && !host.endsWith('.localhost') && !host.endsWith('.internal') && host !== 'localhost';
}

function validatePublicUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('链接格式不正确，请粘贴完整的视频分享链接。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port)) || !isPublicAddress(url.hostname)) throw new Error('请使用公开的 HTTP 或 HTTPS 视频链接。');
  return url;
}

function normalizeXStatusUrl(url: URL, originalText: string): VideoInput {
  if (/^\/i\/article\//.test(url.pathname)) throw new Error('这是 X 文章链接，仅支持导入视频。');
  if (/\/photo\/\d+\/?$/.test(url.pathname)) throw new Error('这是图文链接，仅支持导入视频。');
  const match = url.pathname.match(/^\/(?:i\/web|[A-Za-z0-9_]{1,50})\/status\/(\d{1,25})(?:\/video\/(\d+))?\/?$/);
  if (!match) throw new Error('请粘贴具体的 X 视频推文链接。');
  const statusId = match[1];
  const rawIndex = match[2];
  let videoSuffix = '';
  if (rawIndex !== undefined) {
    const idx = Number(rawIndex);
    if (!Number.isSafeInteger(idx) || idx < 1 || idx > 100) throw new Error('X 视频序号无效，请检查视频链接。');
    videoSuffix = `/video/${idx}`;
  }
  const actorMatch = url.pathname.match(/^\/([A-Za-z0-9_]{1,50})\/status\//);
  const actor = actorMatch && actorMatch[1].toLowerCase() !== 'i' ? actorMatch[1] : 'i/web';
  const cleanUrl = `https://x.com/${actor}/status/${statusId}${videoSuffix}`;
  return {
    url: cleanUrl,
    originalText,
    platform: 'X',
    key: `X:${statusId}${videoSuffix ? `:video:${Number(rawIndex)}` : ''}`,
  };
}

export function normalizeVideoInput(input: string): VideoInput {
  if (typeof input !== 'string' || input.length > 12000) throw new Error('分享内容过长，请只粘贴一条视频分享链接。');
  const originalText = input.trim();
  const matches = [...originalText.matchAll(/https?:\/\/[^\s<>"'，。；！？）)【】]+/gi)].map(match => match[0].replace(/[.,;!?)\]}]+$/, ''));
  if (!matches.length) throw new Error('没有找到视频链接。可以直接粘贴抖音、小红书、B 站、YouTube 或 X 的完整分享文案。');
  if (new Set(matches).size > 1) throw new Error('检测到多条链接，请每次导入一条视频。');
  const url = validatePublicUrl(matches[0]);
  const host = url.hostname.toLowerCase();
  let platform = '', identity = '';
  if (['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(host)) {
    return normalizeXStatusUrl(url, originalText);
  } else if (domainIs(host, 'douyin.com') || domainIs(host, 'iesdouyin.com')) {
    platform = '抖音'; identity = url.pathname.match(/\/(?:video|note)\/(\d+)/)?.[1] || url.searchParams.get('modal_id') || '';
    if (identity) { url.hostname = 'www.douyin.com'; url.pathname = `/video/${identity}`; url.search = ''; }
    else if (!domainIs(host, 'v.douyin.com')) throw new Error('请复制具体视频的分享链接，主页或直播链接暂不能导入。');
  } else if (domainIs(host, 'xiaohongshu.com') || domainIs(host, 'xhslink.com')) {
    platform = '小红书'; identity = url.pathname.match(/\/(?:explore|discovery\/item|search_result)\/([a-f\d]+)/i)?.[1] || '';
    if (identity) { url.hostname = 'www.xiaohongshu.com'; url.pathname = `/explore/${identity}`; }
    else if (!domainIs(host, 'xhslink.com')) throw new Error('请复制具体视频的分享链接，主页链接暂不能导入。');
    // xsec_token and all share parameters must survive normalization.
  } else if (domainIs(host, 'bilibili.com') || domainIs(host, 'b23.tv')) {
    platform = 'B站'; identity = url.pathname.match(/\/video\/((?:BV|av)[a-z\d]+)/i)?.[1] || url.searchParams.get('bvid') || '';
    if (identity) {
      const page = url.searchParams.get('p'); url.hostname = 'www.bilibili.com'; url.pathname = `/video/${identity}`; url.search = '';
      if (page && /^\d+$/.test(page) && Number(page) > 1) url.searchParams.set('p', page);
      identity += `:p${page && /^\d+$/.test(page) ? Number(page) : 1}`;
    } else if (!domainIs(host, 'b23.tv')) throw new Error('请复制具体视频的分享链接，合集、主页或直播链接暂不能导入。');
  } else if (domainIs(host, 'youtube.com') || domainIs(host, 'youtu.be')) {
    platform = 'YouTube'; identity = domainIs(host, 'youtu.be') ? url.pathname.split('/')[1] : url.searchParams.get('v') || url.pathname.match(/\/(?:shorts|embed|live)\/([\w-]+)/)?.[1] || '';
    if (!identity || !/^[\w-]{11}$/.test(identity)) throw new Error('请复制具体 YouTube 视频的链接。');
    url.hostname = 'www.youtube.com'; url.pathname = '/watch'; url.search = ''; url.searchParams.set('v', identity);
  } else if (domainIs(host, 'kuaishou.com') || domainIs(host, 'gifshow.com')) {
    platform = '快手'; identity = url.pathname.match(/\/(?:short-video|video|fw\/photo)\/([\w-]+)/)?.[1] || '';
  } else if (domainIs(host, 'weibo.com') || domainIs(host, 'weibo.cn')) {
    platform = '微博'; identity = url.pathname.match(/\/(?:tv\/show|detail)\/([\w:]+)/)?.[1] || '';
  } else if (domainIs(host, 'tiktok.com')) {
    platform = 'TikTok'; identity = url.pathname.match(/\/video\/(\d+)/)?.[1] || '';
  } else if (domainIs(host, 'vimeo.com')) {
    platform = 'Vimeo'; identity = url.pathname.match(/\/(\d+)/)?.[1] || '';
  } else if (directExtension.test(url.pathname) || /\.m3u8$/i.test(url.pathname)) {
    platform = '视频直链';
  } else {
    // Reject spoofed lookalike domains (e.g. bilibili.com.evil.test, x.com.evil.example, evil.x.com)
    if (/(?:^|\.)(?:bilibili\.com|douyin\.com|xiaohongshu\.com|youtube\.com|x\.com|twitter\.com)(?:\.|$)/i.test(host)) {
      throw new Error('链接域名不合法，请粘贴原平台的真实视频分享链接。');
    }
    if (/\.(?:test|example|invalid|localhost|local)$/i.test(host)) {
      throw new Error('当前可自动导入主流视频平台及公开视频网页链接。');
    }
    platform = '网页视频';
  }
  url.hash = '';
  return { url: url.href, originalText, platform, key: `${platform}:${identity || url.href}` };
}

export function downloadErrorMessage(error: unknown, platform: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/任务已取消|abort/i.test(message)) return '任务已取消';
  if (/未检测到 Downie 4/.test(message)) return message;
  if (/图文内容|仅支持导入视频/.test(message)) return message;
  if (/ENOENT|EPERM|EACCES/.test(message)) return '本机媒体工具未能启动。请确认已安装 Downie 4 与 FFmpeg / ffprobe。';
  if (/timeout|timed out|网络|ECONN|ENOTFOUND|响应超时/i.test(message)) return '视频下载连接超时或网络不可用，请检查网络后重试。';
  if (message.includes('Downie')) return message;
  return `${platform}视频下载未完成：${message}`;
}

/** Downloads exclusively via Downie 4 on macOS. The caller imports filePath and removes its unique parent directory on success. */
export async function downloadVideo(input: string, projectDir: string, options: DownloadOptions = {}): Promise<{ filePath: string; source: Partial<Source> }> {
  const normalized = normalizeVideoInput(input);
  if (options.signal?.aborted) throw abortError();
  const downieApp = (options.detectDownie || detectDownieApp)();
  if (!downieApp) {
    throw new Error('未检测到 Downie 4。请先在 Mac 上安装 Downie 4 后再下载视频链接。');
  }

  const tmp = path.join(path.resolve(projectDir), 'cache', 'downloads', randomUUID());
  await mkdir(tmp, { recursive: true });
  const source: Partial<Source> = {
    url: normalized.url,
    originalText: normalized.originalText,
    platform: normalized.platform,
    title: `${normalized.platform}视频`,
    author: '',
    status: 'pending',
  };
  const tools = toolPaths();
  const deadline = AbortSignal.timeout(30 * 60_000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const timedOptions = { ...options, signal };

  try {
    options.onProgress?.(2, `正在通过 Downie 4 解析${normalized.platform}视频链接`);
    const downieResult = await (options.downloadWithDownie || downloadViaDownie)(
      downieApp,
      normalized.url,
      tmp,
      tools.ffprobe,
      timedOptions,
    );
    const filePath = downieResult.filePath;
    if (downieResult.title) source.title = downieResult.title;

    if (!filePath || !path.resolve(filePath).startsWith(path.resolve(tmp) + path.sep) || !existsSync(filePath) || !(await stat(filePath)).size) {
      throw new Error('Downie 4 没有返回可用的视频文件。');
    }
    const metadata = JSON.parse(await runProcess(tools.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath], timedOptions));
    if (!Array.isArray(metadata.streams) || !metadata.streams.some((stream: { codec_type?: string }) => stream.codec_type === 'video')) {
      throw new Error('链接没有返回可用的视频画面。');
    }
    source.status = 'resolved';
    options.onProgress?.(95, '视频已下载，正在加入画布');
    return { filePath, source };
  } catch (error) {
    await rm(tmp, { recursive: true, force: true });
    if (options.signal?.aborted) throw abortError();
    const message = deadline.aborted ? '视频下载超过 30 分钟，已停止。请检查网络后重试。' : downloadErrorMessage(error, normalized.platform);
    throw Object.assign(new Error(message, { cause: error }), { meta: { ...source, status: 'failed', error: message } });
  }
}
