import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Asset, Diagnostics } from '../shared/types';
import { detectDownieApp } from '../studio/native/downie-bridge';

export interface ToolPaths { ffmpeg: string; ffprobe: string }
const EMPTY_SAVED: ToolPaths = { ffmpeg: '', ffprobe: '' };
let savedToolPaths: ToolPaths = { ...EMPTY_SAVED };

/** Paths chosen in 本机工具. Blank fields fall through to the environment, then the macOS default. */
export function setSavedToolPaths(saved: Partial<ToolPaths> | null): void {
  savedToolPaths = {
    ffmpeg: saved?.ffmpeg?.trim() || '',
    ffprobe: saved?.ffprobe?.trim() || '',
  };
}
export interface MediaOptions { signal?: AbortSignal; onProgress?: (n: number, message: string) => void }
type Imported = Omit<Asset, 'id' | 'createdAt' | 'sourceId'>;
const abort = () => Object.assign(new Error('任务已取消'), { name: 'AbortError' });
function checkAbort(signal?: AbortSignal) { if (signal?.aborted) throw abort(); }
const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join('/');

/** A file inside CANVAS_RUNTIME, when placed there. */
export function bundledRuntimeFile(env: NodeJS.ProcessEnv, ...parts: string[]): string {
  const root = env.CANVAS_RUNTIME?.trim();
  if (!root || parts.some(part => !part || part === '.' || part === '..')) return '';
  const file = path.join(root, ...parts);
  return existsSync(file) ? file : '';
}

export function toolPaths(env: NodeJS.ProcessEnv = process.env, ignoreSaved = false): ToolPaths {
  const saved = ignoreSaved ? EMPTY_SAVED : savedToolPaths;
  const pick = (chosen: string, fromEnv: string | undefined, bundled: string, fallback: string) => chosen.trim() || fromEnv?.trim() || bundled || fallback;
  return {
    ffmpeg: pick(saved.ffmpeg, env.CANVAS_FFMPEG, bundledRuntimeFile(env, 'ffmpeg', 'ffmpeg'), 'ffmpeg'),
    ffprobe: pick(saved.ffprobe, env.CANVAS_FFPROBE, bundledRuntimeFile(env, 'ffmpeg', 'ffprobe'), 'ffprobe'),
  };
}

export function runProcess(command: string, args: string[], options: MediaOptions & { onLine?: (line: string) => void; maxOutput?: number } = {}): Promise<string> {
  checkAbort(options.signal);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', lineBuffer = '', cancelled = false, parseError: unknown;
    const stop = () => {
      cancelled = true;
      child.kill('SIGKILL');
    };
    options.signal?.addEventListener('abort', stop, { once: true });
    if (options.signal?.aborted) stop();
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (!options.onLine) stdout = (stdout + chunk).slice(-(options.maxOutput || 8_000_000));
      else {
        lineBuffer += chunk;
        const lines = lineBuffer.split(/\r?\n/); lineBuffer = lines.pop() || '';
        try { for (const line of lines) if (line.trim()) options.onLine(line); }
        catch (error) { parseError = error; stop(); }
      }
    });
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-6000); });
    child.on('error', error => { options.signal?.removeEventListener('abort', stop); reject(error); });
    child.on('close', code => {
      options.signal?.removeEventListener('abort', stop);
      if (parseError) return reject(parseError);
      if (cancelled) return reject(abort());
      try { if (options.onLine && lineBuffer.trim()) options.onLine(lineBuffer); }
      catch (error) { return reject(error); }
      if (code !== 0) reject(new Error(`${path.basename(command)} 执行失败 (${code})：${stderr || stdout}`));
      else resolve(stdout);
    });
  });
}

export async function detectTools(): Promise<Diagnostics> {
  const tools = toolPaths();
  const checks: Diagnostics['checks'] = [];
  await Promise.all([
    ['FFmpeg', tools.ffmpeg, ['-version']], ['ffprobe', tools.ffprobe, ['-version']],
  ].map(async ([name, command, args]) => {
    try { const result = await runProcess(command as string, args as string[]); checks.push({ name: name as string, ok: true, detail: result.split('\n')[0] }); }
    catch (error) { checks.push({ name: name as string, ok: false, detail: String(error) }); }
  }));
  const downie = detectDownieApp(process.platform, homedir(), process.env, true);
  const downloader = !!downie;
  checks.push({
    name: 'Downie 4',
    ok: downloader,
    detail: downie ? downie.appPath : '未检测到 Downie 4（请安装到 /Applications/Downie 4.app）',
  });
  return { ...tools, downloader, checks };
}

interface ProbeStream { codec_type: string; codec_name?: string; width?: number; height?: number; start_time?: string; duration?: string; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] }
interface Probe { streams: ProbeStream[]; format: { duration?: string; start_time?: string; format_name?: string } }
async function probe(file: string, tools: ToolPaths, options: MediaOptions): Promise<Probe> {
  const result = JSON.parse(await runProcess(tools.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], options));
  if (!Array.isArray(result.streams)) throw new Error('无法读取媒体轨道');
  return result;
}
async function renderImage(tools: ToolPaths, args: string[], destination: string, options: MediaOptions) {
  if (existsSync(destination)) return;
  const temporary = path.join(path.dirname(destination), `${randomUUID()}${path.extname(destination)}`);
  try {
    await runProcess(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args, temporary], options);
    const output = await stat(temporary);
    if (!output.size) throw new Error('没有生成有效图片');
    checkAbort(options.signal);
    await rename(temporary, destination);
  } finally { await rm(temporary, { force: true }); }
}
function safeAssetPath(projectDir: string, assetPath: string) {
  const root = path.resolve(projectDir), resolved = path.resolve(root, assetPath);
  if (!resolved.startsWith(root + path.sep)) throw new Error('素材路径超出项目目录');
  return resolved;
}

export async function importMedia(inputPath: string, projectDir: string, options: MediaOptions = {}): Promise<Imported> {
  checkAbort(options.signal);
  const tools = toolPaths();
  const metadata = await probe(inputPath, tools, options);
  const video = metadata.streams.find(s => s.codec_type === 'video');
  if (!video) throw new Error('该文件不包含可用画面，请导入视频或图片');
  const image = /\.(png|jpe?g|webp|bmp|tiff?|avif)$/i.test(inputPath);
  const size = (await stat(inputPath)).size;
  const mediaDir = path.join(projectDir, 'media');
  await mkdir(mediaDir, { recursive: true });
  const temporary = path.join(mediaDir, `.${randomUUID()}.part`);
  const hash = createHash('sha256'); let transferred = 0;
  const meter = new Transform({ transform(chunk, _encoding, callback) {
    hash.update(chunk); transferred += chunk.length;
    options.onProgress?.(5 + 25 * transferred / Math.max(size, 1), '正在复制素材'); callback(null, chunk);
  } });
  let file = '';
  try {
    await pipeline(createReadStream(inputPath), meter, createWriteStream(temporary), { signal: options.signal });
    const digest = hash.digest('hex');
    const extension = path.extname(inputPath).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    file = path.join(mediaDir, digest + extension);
    const existing = (await readdir(mediaDir)).find(name => name.startsWith(digest + '.'));
    if (existing) file = path.join(mediaDir, existing);
    if (existsSync(file)) await rm(temporary); else await rename(temporary, file);
    const rotation = Math.abs(Number(video.side_data_list?.find(x => x.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0)) % 180;
    const width = rotation === 90 ? video.height || 0 : video.width || 0;
    const height = rotation === 90 ? video.width || 0 : video.height || 0;
    const durationMs = image ? 0 : Math.max(0, Math.round(Number(metadata.format?.duration || video.duration || 0) * 1000));
    if (!image && !Number.isFinite(durationMs)) throw new Error('视频时长无效');
    const hasAudio = !image && metadata.streams.some(s => s.codec_type === 'audio');
    const output: Imported = { name: path.basename(inputPath), kind: image ? 'image' : 'video', path: relative(projectDir, file), hash: digest, durationMs, hasAudio, width, height, thumbnails: [] };
    const cacheDir = path.join(projectDir, 'cache', digest); await mkdir(cacheDir, { recursive: true });
    const poster = path.join(cacheDir, 'poster.jpg');
    await renderImage(tools, ['-i', file, '-frames:v', '1', '-vf', 'scale=640:-2'], poster, options);
    output.poster = relative(projectDir, poster);
    if (!image) {
      const count = Math.min(12, Math.max(1, Math.ceil(durationMs / 15000)));
      for (let i = 0; i < count; i++) {
        checkAbort(options.signal);
        const thumb = path.join(cacheDir, `thumb-${i}.jpg`);
        await renderImage(tools, ['-ss', String(i * durationMs / count / 1000), '-i', file, '-frames:v', '1', '-vf', 'scale=240:-2'], thumb, options);
        output.thumbnails.push(relative(projectDir, thumb));
      }
      const audio = metadata.streams.find(s => s.codec_type === 'audio');
      const webVideo = ['h264', 'vp8', 'vp9', 'av1', 'hevc'].includes(video.codec_name || '');
      const webAudio = !audio || ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(audio.codec_name || '');
      const webContainer = /\.(mp4|m4v|mov|webm|mkv)$/i.test(inputPath);
      if (!webVideo || !webAudio || !webContainer) {
        options.onProgress?.(60, '生成兼容播放预览，保留原视频');
        const proxy = path.join(cacheDir, 'preview.mp4');
        if (!existsSync(proxy)) {
          const partial = path.join(cacheDir, `preview-${randomUUID()}.mp4`);
          try {
            await runProcess(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:a', 'aac', '-movflags', '+faststart', partial], options);
            await rename(partial, proxy);
          } finally { await rm(partial, { force: true }); }
        }
        output.proxy = relative(projectDir, proxy);
      }
    }
    options.onProgress?.(100, image ? '图片导入完成' : hasAudio ? '视频导入完成' : '视频导入完成（无音轨）');
    return output;
  } finally { await rm(temporary, { force: true }); }
}

export async function captureFrame(asset: Asset, projectDir: string, timeMs: number, options: MediaOptions = {}): Promise<Imported> {
  if (asset.kind !== 'video' || !Number.isFinite(timeMs) || timeMs < 0 || timeMs > asset.durationMs) throw new Error('截图时间超出视频范围');
  const tools = toolPaths(); const tmp = path.join(projectDir, 'cache', 'jobs'); await mkdir(tmp, { recursive: true });
  const screenshot = path.join(tmp, `${path.parse(asset.name).name}-${Math.round(timeMs)}ms-${randomUUID()}.png`);
  try {
    await runProcess(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(Math.min(timeMs, Math.max(0, asset.durationMs - 50)) / 1000), '-i', safeAssetPath(projectDir, asset.path), '-frames:v', '1', screenshot], options);
    return await importMedia(screenshot, projectDir, options);
  } finally { await rm(screenshot, { force: true }); }
}
