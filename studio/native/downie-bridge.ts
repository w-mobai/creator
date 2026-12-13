import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { runProcess, type MediaOptions } from '../../electron/media';

export interface DownieAppInfo {
  appPath: string;
  appName: string;
}

export interface DownieDownloadResult {
  filePath: string;
  title?: string;
}

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv)$/i;
const IMAGE_EXT = /\.(jpg|jpeg|png|webp|gif)$/i;
const PARTIAL_EXT = /\.(downiepart|part|crdownload|download|tmp)$/i;
const abortError = () => Object.assign(new Error('任务已取消'), { name: 'AbortError' });

/** Detect installed Downie 4 (standalone or Setapp) on macOS. Disabled automatically inside node:test unless forced. */
export function detectDownieApp(
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  allowInTests = false,
): DownieAppInfo | null {
  if (platform !== 'darwin') return null;
  if (env.CANVAS_DISABLE_DOWNIE === '1') return null;
  if (!allowInTests && env.NODE_TEST_CONTEXT) return null;
  const candidates: DownieAppInfo[] = [
    { appPath: '/Applications/Downie 4.app', appName: 'Downie 4' },
    { appPath: path.join(home, 'Applications/Downie 4.app'), appName: 'Downie 4' },
    { appPath: '/Applications/Downie.app', appName: 'Downie' },
    { appPath: path.join(home, 'Applications/Downie.app'), appName: 'Downie' },
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate.appPath)) return candidate;
  }
  return null;
}

/**
 * Build Downie 4's official `downie://XUOpenURL` automation link.
 * Reference: Downie 4.app/Contents/Resources/DownieHelp.help/.../automation.html
 */
export function buildDownieOpenUrl(
  targetUrl: string,
  destinationDir: string,
  options: { postprocessing?: 'none' | 'mp4' | 'audio'; action?: 'open_in_uge'; title?: string } = {},
): string {
  const params: string[] = [
    `url=${encodeURIComponent(targetUrl)}`,
    `destination=${encodeURIComponent(destinationDir)}`,
  ];
  if (options.action) {
    params.push(`action=${encodeURIComponent(options.action)}`);
  } else if (options.postprocessing && options.postprocessing !== 'none') {
    params.push(`postprocessing=${encodeURIComponent(options.postprocessing)}`);
  }
  if (options.title) {
    params.push(`title=${encodeURIComponent(options.title)}`);
  }
  return `downie://XUOpenURL?${params.join('&')}`;
}

async function moveFile(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest);
  } catch {
    await copyFile(src, dest);
    await unlink(src).catch(() => {});
  }
}

async function directoryTotalBytes(dir: string): Promise<number> {
  let total = 0;
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.DS_Store') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += await directoryTotalBytes(full);
      } else if (entry.isFile()) {
        const info = await stat(full).catch(() => null);
        if (info) total += info.size;
      }
    }
  } catch { /* ignore transient file disappearance while Downie renames partial packages */ }
  return total;
}

export interface StagingSnapshot {
  hasPartial: boolean;
  totalBytes: number;
  videos: { name: string; fullPath: string; size: number; mtimeMs: number }[];
  imageCount: number;
}

export async function inspectDownieStaging(stagingDir: string): Promise<StagingSnapshot> {
  const entries = await readdir(stagingDir, { withFileTypes: true }).catch(() => []);
  let hasPartial = false;
  let imageCount = 0;
  const videos: StagingSnapshot['videos'] = [];

  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === '.localized') continue;
    const fullPath = path.join(stagingDir, entry.name);
    if (entry.name === '.DownieTemporaryFolder') {
      const tempChildren = await readdir(fullPath).catch(() => []);
      if (tempChildren.some(name => name !== '.DS_Store')) hasPartial = true;
      continue;
    }
    if (entry.name.startsWith('.')) continue;
    if (PARTIAL_EXT.test(entry.name)) {
      hasPartial = true;
      continue;
    }
    if (entry.isFile()) {
      const info = await stat(fullPath).catch(() => null);
      if (!info || info.size <= 0) continue;
      if (VIDEO_EXT.test(entry.name)) {
        videos.push({ name: entry.name, fullPath, size: info.size, mtimeMs: info.mtimeMs });
      } else if (IMAGE_EXT.test(entry.name)) {
        imageCount++;
      }
    }
  }

  videos.sort((a, b) => b.size - a.size || b.mtimeMs - a.mtimeMs);
  const totalBytes = await directoryTotalBytes(stagingDir);
  return { hasPartial, totalBytes, videos, imageCount };
}

async function pruneOldStagingDirs(rootDir: string): Promise<void> {
  try {
    const entries = await readdir(rootDir, { withFileTypes: true });
    const cutoff = Date.now() - 24 * 3600_000;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(rootDir, entry.name);
      const info = await stat(full).catch(() => null);
      if (info && info.mtimeMs < cutoff) {
        await rm(full, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch { /* ignore */ }
}

/**
 * Invoke Downie 4 to download `targetUrl` into an isolated staging directory under `~/Downloads/.creator-downie/<uuid>`,
 * monitor live byte progress, wait for MP4 postprocessing to settle, validate with ffprobe, and move into `tmpDir`.
 */
export async function downloadViaDownie(
  appInfo: DownieAppInfo,
  targetUrl: string,
  tmpDir: string,
  ffprobePath: string,
  options: MediaOptions = {},
): Promise<DownieDownloadResult> {
  if (options.signal?.aborted) throw abortError();

  // Downie 4 is sandboxed with `com.apple.security.files.downloads.read-write`, so ~/Downloads/.creator-downie works without TCC prompts.
  const downloadsRoot = path.join(homedir(), 'Downloads', '.creator-downie');
  await mkdir(downloadsRoot, { recursive: true });
  void pruneOldStagingDirs(downloadsRoot);

  const stagingDir = path.join(downloadsRoot, randomUUID());
  await mkdir(stagingDir, { recursive: true });

  try {
    const schemeUrl = buildDownieOpenUrl(targetUrl, stagingDir);
    options.onProgress?.(6, '正在调起 Downie 4 原画直下（不转码）…');
    await runProcess('/usr/bin/open', ['-g', '-a', appInfo.appPath, schemeUrl], options);

    // Ensure Downie's download queue is running even if it was previously paused by the user.
    setTimeout(() => {
      if (options.signal?.aborted) return;
      void runProcess('/usr/bin/osascript', ['-e', `tell application "${appInfo.appName}" to start queue`], { signal: options.signal }).catch(() => {});
    }, 1500).unref();

    const startedAt = Date.now();
    // Allow up to 90s for Downie to begin writing (gives time if Downie pops up its own Login / UGE window), and up to 25 min for huge videos.
    const idleTimeoutMs = 90_000;
    const totalDeadline = startedAt + 25 * 60_000;
    let sawActivityAt = 0;
    let lastReportedMb = -1;
    let stableKey = '';
    let stableSince = 0;

    while (Date.now() < totalDeadline) {
      if (options.signal?.aborted) throw abortError();
      await new Promise(resolve => setTimeout(resolve, 700));
      if (options.signal?.aborted) throw abortError();

      const snap = await inspectDownieStaging(stagingDir);
      if (snap.hasPartial || snap.totalBytes > 0 || snap.videos.length > 0 || snap.imageCount > 0) {
        if (!sawActivityAt) sawActivityAt = Date.now();
      }

      if (snap.totalBytes > 0) {
        const mb = Math.round((snap.totalBytes / 1024 ** 2) * 10) / 10;
        if (mb !== lastReportedMb) {
          lastReportedMb = mb;
          const estimatedProgress = Math.min(90, Math.round(10 + 80 * (1 - Math.exp(-mb / 60))));
          options.onProgress?.(
            estimatedProgress,
            snap.hasPartial ? `Downie 4 正在高速下载（已写入 ${mb.toFixed(1)} MB）` : `Downie 4 正在收尾校验（${mb.toFixed(1)} MB）`,
          );
        }
      } else {
        const waitedSec = Math.round((Date.now() - startedAt) / 1000);
        if (waitedSec >= 8) {
          options.onProgress?.(8, '等待 Downie 4 响应（若需要登录或手动提取，请查看 Downie 4 窗口）');
        }
        if (!sawActivityAt && Date.now() - startedAt > idleTimeoutMs) {
          throw new Error('Downie 4 在 90 秒内未生成下载文件，请在 Downie 4 中检查该链接是否需要登录或已失效。');
        }
      }

      // Wait until all partial files (.downiepart / .DownieTemporaryFolder) are gone before finalizing.
      if (snap.hasPartial) {
        stableKey = '';
        stableSince = 0;
        continue;
      }

      if (snap.videos.length > 0) {
        const best = snap.videos[0];
        const currentKey = `${best.name}:${best.size}:${Math.round(best.mtimeMs)}`;
        if (currentKey !== stableKey) {
          stableKey = currentKey;
          stableSince = Date.now();
          continue;
        }
        if (Date.now() - stableSince < 1_300) continue;

        // Verify MP4/video container integrity via ffprobe before moving (ensures postprocessing finished writing moov atom).
        try {
          const rawProbe = await runProcess(ffprobePath, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', best.fullPath], options);
          const parsed = JSON.parse(rawProbe);
          if (!Array.isArray(parsed.streams) || !parsed.streams.some((s: { codec_type?: string }) => s.codec_type === 'video')) {
            continue;
          }
        } catch {
          // Downie may still be finalizing muxing; wait another cycle.
          continue;
        }

        const ext = path.extname(best.name).toLowerCase() || '.mp4';
        const rawTitle = path.basename(best.name, path.extname(best.name)).trim();
        const destFile = path.join(tmpDir, `source${ext}`);
        await moveFile(best.fullPath, destFile);
        options.onProgress?.(94, 'Downie 4 下载完成，正在导入画布…');
        return { filePath: destFile, ...(rawTitle ? { title: rawTitle } : {}) };
      }

      if (snap.imageCount > 0) {
        const currentKey = `images:${snap.imageCount}:${snap.totalBytes}`;
        if (currentKey !== stableKey) {
          stableKey = currentKey;
          stableSince = Date.now();
          continue;
        }
        if (Date.now() - stableSince < 1_500) continue;
        throw new Error('该链接是图文内容，仅支持导入视频。');
      }
    }

    throw new Error('Downie 4 下载超过 25 分钟仍未完成，已超时停止。');
  } finally {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
}
