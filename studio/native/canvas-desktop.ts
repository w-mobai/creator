import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BrowserWindow, clipboard, safeStorage, shell } from 'electron';
import { detectTools, runProcess, setSavedToolPaths, toolPaths } from '../../electron/media';
import { ProjectStore } from '../../electron/store';
import type { BoardNode } from '../src/model';
import { BoardStorage } from './board-storage';
import { readClipboardFiles } from './clipboard-files';
import { folderMediaResponse } from './folder-media';
import { readShotFrameTimes } from './shot-frames';
import { VideoImportService } from './video-import-service';
import { autoDiscoverMediaTools, clearMediaTools, parseMediaTools, readMediaTools, writeMediaTools, type MediaToolSettings, type MediaToolsResponse, type MediaToolsStatus } from './media-tools';
import { transcribeVideoWithWhisperX } from './whisperx-service';
import {
  exportDirectoryForStore,
  findExportedVideoPath,
  readVideoLibrarySettings,
  removeExportedVideoFiles,
  resolveVideoLibraryPaths,
  validateCustomVideoDirectory,
  writeVideoLibrarySettings,
} from './video-library-settings';
import type { AiChatStreamEvent, TranscribeRequest, VideoAssetRef, VideoImportTask, VideoLibraryStorageInfo } from './contracts';
import { analyzeWithDeepSeek } from './deepseek-analysis';
import { DeepSeekChatService } from './deepseek-chat';
import { readStoredTranslationSettings, writeTranslationSettings, type TranslationCipher } from './translation-settings';

const TASK_CHANNEL = 'field-video-import:task';
const TRANSCRIBE_CHANNEL = 'field-transcribe:progress';
const AI_CHAT_CHANNEL = 'field-ai-chat:event';
const DEEPSEEK_SETTINGS_FILE = 'deepseek-settings.json';
const deepSeekChat = new DeepSeekChatService();
const deepSeekCipher: TranslationCipher = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: value => safeStorage.encryptString(value),
  decrypt: value => safeStorage.decryptString(Buffer.from(value)),
};
const transcribeControllers = new Map<string, AbortController>();
const MATERIAL_MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.m4v': 'video/x-m4v', '.ogv': 'video/ogg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
};
type IpcHandle = (name: string, handler: (...args: any[]) => unknown) => void;

let videoImports: VideoImportService | undefined;
const historicalProjects = new Map<string, ProjectStore>();
let boardStorage: BoardStorage | undefined;
let userDataDirectory = '';
let legacyProject: () => ProjectStore | null = () => null;
let currentWindow: () => BrowserWindow | undefined = () => undefined;

export interface CanvasDesktopOptions {
  userData: string;
  legacyProject(): ProjectStore | null;
  window(): BrowserWindow | undefined;
}

function sendTaskToWindow(task: VideoImportTask): void {
  try {
    const desktop = currentWindow();
    if (desktop && !desktop.isDestroyed() && !desktop.webContents.isDestroyed() && desktop.webContents.mainFrame && !desktop.webContents.mainFrame.detached) {
      desktop.webContents.send(TASK_CHANNEL, task);
    }
  } catch { /* Renderer frame is already closing; durable state is persisted on disk. */ }
}

function openHistoricalStore(directory: string): void {
  try {
    const resolved = path.resolve(directory);
    if (!existsSync(path.join(resolved, 'project.sqlite'))) return;
    for (const store of historicalProjects.values()) {
      if (path.resolve(store.directory).toLowerCase() === resolved.toLowerCase()) return;
    }
    const store = ProjectStore.open(resolved);
    historicalProjects.set(store.state.id, store);
  } catch (error) {
    console.warn(`跳过不可用的历史视频目录 ${directory}：`, error);
  }
}

function closeHistoricalStoreByPath(directory: string): void {
  const target = path.resolve(directory).toLowerCase();
  for (const [id, store] of historicalProjects.entries()) {
    if (path.resolve(store.directory).toLowerCase() === target) {
      store.close();
      historicalProjects.delete(id);
    }
  }
}

function closeAllHistoricalStores(): void {
  for (const store of historicalProjects.values()) {
    try { store.close(); } catch { /* ignore */ }
  }
  historicalProjects.clear();
}

function services(): { video: VideoImportService; boards: BoardStorage } {
  if (!videoImports || !boardStorage) throw new Error('画布桌面服务尚未打开。');
  return { video: videoImports, boards: boardStorage };
}

async function materialFromProject(node: BoardNode): Promise<{ path: string; name: string; mime: string } | undefined> {
  const managed = projectForMedia(String(node.data.nativeProjectId));
  const legacy = legacyProject();
  const target = managed ?? (legacy?.state.id === node.data.nativeProjectId ? legacy : undefined);
  const asset = target?.state.assets.find(item => item.id === node.data.nativeAssetId);
  if (!target || !asset) return undefined;
  const root = await fs.realpath(target.state.directory);
  const file = await fs.realpath(path.join(root, asset.proxy || asset.path));
  if (!file.toLowerCase().startsWith((root + path.sep).toLowerCase())) throw new Error('素材不在原项目中。');
  const extension = path.extname(file).toLowerCase();
  return { path: file, name: asset.name, mime: MATERIAL_MIME[extension] || (asset.kind === 'video' ? 'video/mp4' : 'image/png') };
}

function mediaToolsStatus(settings: MediaToolSettings = autoDiscoverMediaTools(readMediaTools(userDataDirectory))): MediaToolsStatus {
  const defaults = autoDiscoverMediaTools(toolPaths(process.env, true));
  return {
    settings,
    defaults,
    fromEnvironment: {
      ffmpeg: !!process.env.CANVAS_FFMPEG?.trim(),
      ffprobe: !!process.env.CANVAS_FFPROBE?.trim(),
    },
  };
}

function withMediaStatus(result: { ok: true; settings: MediaToolSettings } | { ok: false; error: string }): MediaToolsResponse {
  if (!result.ok) return result;
  const resolved = autoDiscoverMediaTools(result.settings);
  setSavedToolPaths(resolved);
  return { ok: true, status: mediaToolsStatus(resolved) };
}

export async function open(options: CanvasDesktopOptions): Promise<void> {
  userDataDirectory = options.userData;
  setSavedToolPaths(autoDiscoverMediaTools(readMediaTools(options.userData)));
  legacyProject = options.legacyProject;
  currentWindow = options.window;
  try {
    const resolvedPaths = resolveVideoLibraryPaths(options.userData);
    videoImports = await VideoImportService.open({
      directory: resolvedPaths.storeDirectory,
      exportDirectory: resolvedPaths.exportDirectory,
      onTask: sendTaskToWindow,
    });
    for (const histDir of resolvedPaths.historicalStoreDirectories) {
      openHistoricalStore(histDir);
    }
    const storage = new BoardStorage(path.join(options.userData, 'canvas-directories.json'), materialFromProject);
    await storage.initialize();
    boardStorage = storage;
  } catch (error) {
    await close().catch(() => {});
    videoImports = undefined;
    boardStorage = undefined;
    throw error;
  }
}

async function switchVideoLibraryDirectory(customDirectory?: string): Promise<VideoLibraryStorageInfo> {
  if (!videoImports) throw new Error('画布桌面服务尚未打开。');
  if (videoImports.hasActiveTasks) {
    throw new Error('当前有正在进行的视频下载任务，请等待下载完成后再更改默认保存位置。');
  }
  const previousSettings = readVideoLibrarySettings(userDataDirectory);
  const previousStoreDir = videoImports.storeDirectory;
  const validatedCustom = customDirectory ? await validateCustomVideoDirectory(customDirectory, userDataDirectory) : undefined;
  const nextSettings = {
    schema: 1 as const,
    ...(validatedCustom ? { customDirectory: validatedCustom } : {}),
    history: [...new Set([...previousSettings.history, previousStoreDir])],
  };
  const nextPaths = resolveVideoLibraryPaths(userDataDirectory, nextSettings);
  if (nextPaths.storeDirectory.toLowerCase() === previousStoreDir.toLowerCase()) {
    writeVideoLibrarySettings(userDataDirectory, nextSettings);
    return nextPaths.info;
  }
  closeHistoricalStoreByPath(nextPaths.storeDirectory);
  const nextService = await VideoImportService.open({
    directory: nextPaths.storeDirectory,
    exportDirectory: nextPaths.exportDirectory,
    onTask: sendTaskToWindow,
  });
  const oldService = videoImports;
  videoImports = nextService;
  await oldService.close();
  openHistoricalStore(previousStoreDir);
  writeVideoLibrarySettings(userDataDirectory, nextSettings);
  return nextPaths.info;
}

export function projectForMedia(projectId: string): ProjectStore | undefined {
  return videoImports?.projectForMedia(projectId) ?? historicalProjects.get(projectId);
}

export function fieldMedia(request: Request): Promise<Response> {
  if (!boardStorage) throw new Error('画布目录尚未打开。');
  return folderMediaResponse(boardStorage, request);
}

export function hasActiveImports(): boolean {
  return videoImports?.hasActiveTasks ?? false;
}

export function rejectManagedLibrary(directory: string): void {
  if (videoImports?.ownsDirectory(directory)) throw new Error('这是创作家自动管理的素材库，请在画布里访问其中的视频。');
  const target = path.resolve(directory).toLowerCase();
  for (const store of historicalProjects.values()) {
    if (path.resolve(store.directory).toLowerCase() === target) {
      throw new Error('这是创作家自动管理的素材库，请在画布里访问其中的视频。');
    }
  }
}

export function register(handle: IpcHandle, selectDirectory: (title: string) => Promise<string | undefined>): void {
  const { boards } = services();
  const readDeepSeekKey = () => readStoredTranslationSettings(userDataDirectory, deepSeekCipher, DEEPSEEK_SETTINGS_FILE);
  handle('deepseek-key-status', () => {
    const { apiKey, unreadable } = readDeepSeekKey();
    return { saved: Boolean(apiKey), unreadable };
  });
  handle('deepseek-key-save', (apiKey: unknown) => {
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('请填写 DeepSeek API 密钥。');
    if (!deepSeekCipher.available()) throw new Error('这台电脑暂时不能加密保存密钥。');
    const result = writeTranslationSettings(userDataDirectory, deepSeekCipher, { apiKey, baseUrl: '', model: '' }, DEEPSEEK_SETTINGS_FILE);
    if (!result.ok) throw new Error(result.error);
  });
  handle('deepseek-script-analyze', (input: unknown) => analyzeWithDeepSeek(readDeepSeekKey().apiKey, input));
  handle('deepseek-chat-send', (input: unknown) => deepSeekChat.send(readDeepSeekKey().apiKey, input, (event: AiChatStreamEvent) => {
    try {
      const desktop = currentWindow();
      if (desktop && !desktop.isDestroyed() && !desktop.webContents.isDestroyed() && desktop.webContents.mainFrame && !desktop.webContents.mainFrame.detached) {
        desktop.webContents.send(AI_CHAT_CHANNEL, event);
      }
    } catch { /* window closing */ }
  }));
  handle('deepseek-chat-cancel', (requestId: unknown) => {
    if (typeof requestId === 'string' && requestId) deepSeekChat.cancel(requestId);
  });
  handle('media-tools-read', () => mediaToolsStatus());
  handle('media-tools-save', (input: unknown) => withMediaStatus(writeMediaTools(userDataDirectory, input)));
  handle('media-tools-clear', () => withMediaStatus(clearMediaTools(userDataDirectory)));
  handle('media-tools-check', async (input: unknown) => {
    const parsed = parseMediaTools(input);
    if (!parsed.ok) return parsed;
    const previous = autoDiscoverMediaTools(readMediaTools(userDataDirectory));
    setSavedToolPaths(autoDiscoverMediaTools(parsed.settings));
    try {
      const tools = await detectTools();
      return { ok: true as const, checks: tools.checks.map(check => ({ name: check.name, ok: check.ok, detail: (check.detail.split('\n')[0] ?? '').slice(0, 240) })) };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error && error.message ? error.message : '没有检查成本机工具。' };
    } finally {
      setSavedToolPaths(previous);
    }
  });
  handle('video-import-submit', input => services().video.submit(input));
  handle('video-import-local', input => services().video.submitLocal(input));
  handle('video-import-local-path', filePath => services().video.importLocalPath(String(filePath ?? '')));
  handle('video-import-list', () => services().video.list());
  handle('video-import-cancel', (id, expectedAttempt) => services().video.cancel(id, expectedAttempt));
  handle('video-import-retry', id => services().video.retry(id));
  handle('video-import-library-state', (projectId?: unknown) => (typeof projectId === 'string' && projectId ? projectForMedia(projectId)?.state : undefined) ?? services().video.libraryState);
  handle('video-import-storage-info', () => resolveVideoLibraryPaths(userDataDirectory).info);
  handle('video-import-choose-directory', async () => {
    const selected = await selectDirectory('选择视频默认保存文件夹');
    if (!selected) return null;
    return switchVideoLibraryDirectory(selected);
  });
  handle('video-import-reset-directory', () => switchVideoLibraryDirectory(undefined));
  handle('video-import-reveal-directory', async () => {
    const { info } = resolveVideoLibraryPaths(userDataDirectory);
    await fs.mkdir(info.directory, { recursive: true });
    const error = await shell.openPath(info.directory);
    if (error) throw new Error(error);
  });
  const resolveAssetFilePath = async (raw: unknown, original = false): Promise<string | null> => {
    if (!raw || typeof raw !== 'object') return null;
    const input = raw as VideoAssetRef;
    if (input.nativeProjectId && input.nativeAssetId) {
      const target = projectForMedia(String(input.nativeProjectId))
        ?? (legacyProject()?.state.id === input.nativeProjectId ? legacyProject()! : undefined);
      const asset = target?.state.assets.find(item => item.id === input.nativeAssetId);
      if (target && asset && asset.path) {
        const root = await fs.realpath(target.state.directory).catch(() => path.resolve(target.state.directory));
        const internalFile = path.resolve(root, asset.path);
        if (internalFile.toLowerCase().startsWith((root + path.sep).toLowerCase()) && existsSync(internalFile)) {
          if (original) return internalFile;
          const source = target.state.sources.find(item => item.id === asset.sourceId);
          const title = (source?.title && source.title !== 'source.mp4' ? source.title : '') || asset.name;
          const exportDir = exportDirectoryForStore(target.state.directory);
          const exported = await findExportedVideoPath(internalFile, exportDir, title);
          return exported || internalFile;
        }
      }
    }
    if (typeof input.url === 'string' && input.url.startsWith('field-media://') && boardStorage) {
      try {
        const parsed = new URL(input.url);
        const dir = await boardStorage.directory(parsed.hostname);
        const rel = decodeURIComponent(parsed.pathname.slice(1));
        const root = await fs.realpath(dir);
        const candidate = await fs.realpath(path.join(dir, rel));
        if (candidate.toLowerCase().startsWith((root + path.sep).toLowerCase())) return candidate;
      } catch { /* ignore */ }
    }
    return null;
  };
  handle('video-import-resolve-path', raw => resolveAssetFilePath(raw));
  handle('video-import-probe-meta', async raw => {
    const resolved = await resolveAssetFilePath(raw, true);
    if (!resolved || !existsSync(resolved)) return null;
    try {
      const tools = autoDiscoverMediaTools(readMediaTools(userDataDirectory));
      const output = await runProcess(tools.ffprobe || 'ffprobe', [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,avg_frame_rate,r_frame_rate,duration:format=duration',
        '-of', 'json',
        resolved,
      ]);
      const parsed = JSON.parse(output) as {
        streams?: Array<{ width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; duration?: string }>;
        format?: { duration?: string };
      };
      const stream = parsed.streams?.[0];
      if (!stream) return null;
      const parseRate = (value?: string): number | undefined => {
        if (!value || typeof value !== 'string') return undefined;
        const [numStr, denStr] = value.split('/');
        const num = Number(numStr);
        const den = denStr !== undefined ? Number(denStr) : 1;
        if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return undefined;
        const rate = num / den;
        return rate >= 1 && rate <= 240 ? Math.round(rate * 1000) / 1000 : undefined;
      };
      const fps = parseRate(stream.avg_frame_rate) ?? parseRate(stream.r_frame_rate);
      const durationRaw = Number(parsed.format?.duration || stream.duration || 0);
      return {
        ...(fps ? { fps } : {}),
        ...(stream.width && stream.width > 0 ? { width: stream.width } : {}),
        ...(stream.height && stream.height > 0 ? { height: stream.height } : {}),
        ...(Number.isFinite(durationRaw) && durationRaw > 0 ? { duration: durationRaw } : {}),
      };
    } catch {
      return null;
    }
  });
  handle('video-import-frame-times', async raw => {
    const resolved = await resolveAssetFilePath(raw, true);
    if (!resolved) return null;
    const { ffprobe } = autoDiscoverMediaTools(readMediaTools(userDataDirectory));
    return readShotFrameTimes(resolved, ffprobe || 'ffprobe').catch(() => null);
  });
  handle('video-import-capture-frame', async raw => {
    if (!raw || typeof raw !== 'object') return null;
    const input = raw as VideoAssetRef & { timeSeconds?: unknown };
    const resolved = await resolveAssetFilePath(input, true);
    if (!resolved || !existsSync(resolved)) return null;
    const timeSeconds = typeof input.timeSeconds === 'number' && Number.isFinite(input.timeSeconds)
      ? Math.max(0, input.timeSeconds)
      : 0;
    const tempDir = path.join(tmpdir(), 'creator-shot-frames');
    await fs.mkdir(tempDir, { recursive: true });
    const tempFile = path.join(tempDir, `${randomUUID()}.jpg`);
    try {
      const tools = autoDiscoverMediaTools(readMediaTools(userDataDirectory));
      await runProcess(tools.ffmpeg || 'ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-ss', timeSeconds.toFixed(6),
        '-i', resolved,
        '-map', '0:V:0',
        '-frames:v', '1',
        '-q:v', '2',
        tempFile,
      ]);
      const bytes = await fs.readFile(tempFile);
      if (!bytes.byteLength) return null;
      return { bytes: new Uint8Array(bytes), mime: 'image/jpeg' };
    } catch {
      return null;
    } finally {
      await fs.rm(tempFile, { force: true }).catch(() => {});
    }
  });
  handle('video-import-reveal-asset', async raw => {
    const resolved = await resolveAssetFilePath(raw);
    if (resolved && existsSync(resolved)) {
      shell.showItemInFolder(resolved);
      return resolved;
    }
    const { info } = resolveVideoLibraryPaths(userDataDirectory);
    await fs.mkdir(info.directory, { recursive: true });
    const error = await shell.openPath(info.directory);
    if (error) throw new Error(error);
    return info.directory;
  });
  handle('video-import-purge-asset', async raw => {
    if (!raw || typeof raw !== 'object') return { removedFiles: [] };
    const input = raw as VideoAssetRef;
    const removedFiles: string[] = [];
    if (!input.nativeProjectId || !input.nativeAssetId) return { removedFiles };
    const target = projectForMedia(String(input.nativeProjectId))
      ?? (legacyProject()?.state.id === input.nativeProjectId ? legacyProject()! : undefined);
    const asset = target?.state.assets.find(item => item.id === input.nativeAssetId);
    if (!target || !asset) return { removedFiles };
    const root = await fs.realpath(target.state.directory).catch(() => path.resolve(target.state.directory));
    const internalFile = asset.path ? path.resolve(root, asset.path) : '';
    const safeInternal = internalFile && internalFile.toLowerCase().startsWith((root + path.sep).toLowerCase()) ? internalFile : '';
    const source = target.state.sources.find(item => item.id === asset.sourceId);
    const title = (source?.title && source.title !== 'source.mp4' ? source.title : '') || asset.name;
    const sharedByOtherAsset = target.state.assets.some(other => other.id !== asset.id && (other.path === asset.path || (asset.hash && other.hash === asset.hash)));

    if (safeInternal && !sharedByOtherAsset) {
      const exportDir = exportDirectoryForStore(target.state.directory);
      const exportedRemoved = await removeExportedVideoFiles(safeInternal, exportDir, title);
      removedFiles.push(...exportedRemoved);
      if (existsSync(safeInternal)) {
        await fs.rm(safeInternal, { force: true });
        removedFiles.push(safeInternal);
      }
      if (asset.hash && /^[a-f0-9]{16,128}$/i.test(asset.hash)) {
        await fs.rm(path.join(root, 'cache', asset.hash), { recursive: true, force: true }).catch(() => {});
      }
    }
    target.commit(state => {
      state.assets = state.assets.filter(item => item.id !== asset.id);
      if (asset.sourceId && !state.assets.some(item => item.sourceId === asset.sourceId)) {
        state.sources = state.sources.filter(item => item.id !== asset.sourceId);
      }
    });
    if (videoImports?.projectId === target.state.id) {
      videoImports.removeAssetTasks(asset.id);
    }
    return { removedFiles };
  });
  handle('field-paste-files', () => readClipboardFiles(clipboard as Parameters<typeof readClipboardFiles>[0]));
  handle('board-storage-choose', async () => {
    const selected = await selectDirectory('选择画布保存位置');
    return selected ? boards.choose(selected) : null;
  });
  handle('board-storage-create', (id, board, media) => boards.create(id, board, media));
  handle('board-storage-save', (id, board, media) => boards.save(id, board, media));
  handle('board-storage-purge-frames', (id, mediaIds) => boards.purgeFrameCaptures(id, mediaIds));
  handle('board-storage-open', async existing => {
    const selected = await selectDirectory('打开包含 canvas.field.json 的画布文件夹');
    return selected ? boards.open(selected, existing) : null;
  });
  handle('board-storage-recover', async recoveryId => {
    const selected = await selectDirectory('选择恢复副本的保存位置');
    if (!selected) return null;
    const choice = await boards.choose(selected);
    return boards.recoverPrevious(recoveryId, choice.id);
  });
  handle('board-storage-export-directory', async (board, media) => {
    const selected = await selectDirectory('选择完整画布副本的保存位置');
    if (!selected) return { status: 'cancelled' };
    const choice = await boards.choose(selected);
    return boards.exportDirectory(board, media, choice.id);
  });
  handle('board-storage-read', (id, mediaId) => boards.readMedia(id, mediaId));
  handle('board-storage-read-with-type', (id, mediaId) => boards.readMediaWithType(id, mediaId));
  handle('board-storage-reveal', async id => {
    const directory = await boards.directory(id);
    const error = await shell.openPath(directory);
    if (error) throw new Error(error);
  });
  handle('transcribe-cancel', (jobId: unknown) => {
    if (typeof jobId === 'string') transcribeControllers.get(jobId)?.abort();
  });
  handle('transcribe-run', async (rawInput: unknown) => {
    const input = rawInput as TranscribeRequest;
    if (!input || typeof input.jobId !== 'string' || !input.sourceNode) throw new Error('无效的逐字稿识别请求。');
    const controller = new AbortController();
    transcribeControllers.set(input.jobId, controller);
    let tempVideoPath: string | undefined;
    try {
      let videoPath: string | undefined;
      // 1. Original project asset (prefer original un-proxied video so audio is intact)
      const managed = projectForMedia(String(input.sourceNode.data.nativeProjectId));
      const legacy = legacyProject();
      const target = managed ?? (legacy?.state.id === input.sourceNode.data.nativeProjectId ? legacy : undefined);
      const asset = target?.state.assets.find(item => item.id === input.sourceNode.data.nativeAssetId);
      if (target && asset) {
        const root = await fs.realpath(target.state.directory);
        const candidate = await fs.realpath(path.join(root, asset.path || asset.proxy || ''));
        if (candidate.toLowerCase().startsWith((root + path.sep).toLowerCase())) videoPath = candidate;
      }
      // 2. Board directory field-media://<storageId>/...
      if (!videoPath && typeof input.sourceNode.data.url === 'string' && input.sourceNode.data.url.startsWith('field-media://')) {
        const parsed = new URL(input.sourceNode.data.url);
        const dir = await boards.directory(parsed.hostname);
        const rel = decodeURIComponent(parsed.pathname.slice(1));
        const candidate = await fs.realpath(path.join(dir, rel));
        const root = await fs.realpath(dir);
        if (candidate.toLowerCase().startsWith((root + path.sep).toLowerCase())) videoPath = candidate;
      }
      // 3. Board storage mediaId
      if (!videoPath && input.boardStorageId && input.sourceNode.data.mediaId) {
        try {
          const bytes = await boards.readMedia(input.boardStorageId, input.sourceNode.data.mediaId);
          const dir = path.join(tmpdir(), 'creator-whisperx');
          await fs.mkdir(dir, { recursive: true });
          tempVideoPath = path.join(dir, `${randomUUID()}${input.mediaExt || '.mp4'}`);
          await fs.writeFile(tempVideoPath, bytes);
          videoPath = tempVideoPath;
        } catch { /* fall through to mediaBytes */ }
      }
      // 4. Browser IndexedDB media bytes passed from renderer
      if (!videoPath && input.mediaBytes?.byteLength) {
        const dir = path.join(tmpdir(), 'creator-whisperx');
        await fs.mkdir(dir, { recursive: true });
        tempVideoPath = path.join(dir, `${randomUUID()}${input.mediaExt || '.mp4'}`);
        await fs.writeFile(tempVideoPath, Buffer.from(input.mediaBytes));
        videoPath = tempVideoPath;
      }
      if (!videoPath) throw new Error('找不到本机视频文件，请确认视频已下载完成。');
      const tools = autoDiscoverMediaTools(readMediaTools(userDataDirectory));
      return await transcribeVideoWithWhisperX({
        jobId: input.jobId,
        targetNodeId: input.targetNodeId,
        videoPath,
        ffmpegPath: tools.ffmpeg || undefined,
        signal: controller.signal,
        onProgress(event) {
          try {
            const desktop = currentWindow();
            if (desktop && !desktop.isDestroyed() && !desktop.webContents.isDestroyed() && desktop.webContents.mainFrame && !desktop.webContents.mainFrame.detached) {
              desktop.webContents.send(TRANSCRIBE_CHANNEL, event);
            }
          } catch { /* window closing */ }
        },
      });
    } finally {
      transcribeControllers.delete(input.jobId);
      if (tempVideoPath) await fs.rm(tempVideoPath, { force: true }).catch(() => {});
    }
  });
}

export function close(): Promise<void> {
  deepSeekChat.cancelAll();
  closeAllHistoricalStores();
  return videoImports?.close() ?? Promise.resolve();
}
