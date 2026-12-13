import fs from 'node:fs/promises';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ProjectStore } from '../../electron/store';
import { detectTools, importMedia } from '../../electron/media';
import type { Asset, ProjectState, Source } from '../../shared/types';
import { downloadVideo, normalizeVideoInput } from './download';
import { VIDEO_IMPORT_TERMINAL, type VideoImportInput, type VideoImportStage, type VideoImportTask } from './contracts';
import { IMPORT_MEDIA_GATES, missingToolsMessage } from './transcription-readiness';
import { exportReadableVideoFile } from './video-library-settings';

interface TaskRecord extends VideoImportTask { key: string; localFile?: string }
export interface VideoImportServiceOptions {
  directory: string;
  exportDirectory?: string;
  onTask?: (task: VideoImportTask) => void;
  download?: typeof downloadVideo;
  importMedia?: typeof importMedia;
  detectTools?: typeof detectTools;
}
const active = (task: VideoImportTask) => !VIDEO_IMPORT_TERMINAL.has(task.status);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 4096);
const now = () => new Date().toISOString();
function requiredText(value: unknown, label: string, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0')) throw new Error(`${label}无效或过长。`);
  return value;
}
function mediaUrl(projectId: string, relative: string) { return `media://${encodeURIComponent(projectId)}/${relative.split(/[\\/]/).map(encodeURIComponent).join('/')}`; }

/** Durable, local-only import queue. This store never switches the legacy editor's project. */
export class VideoImportService {
  private tasks = new Map<string, TaskRecord>();
  private queue: string[] = [];
  private controllers = new Map<string, AbortController>();
  private stoppingTasks = new Map<string, Promise<void>>();
  private localUploads = new Map<string, Promise<void>>();
  private running = false;
  private closing = false;
  private closePromise: Promise<void> | undefined;
  private lastPersistedAt = 0;
  private persistTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly taskFile: string;
  private readonly store: ProjectStore;
  private readonly options: VideoImportServiceOptions;

  private constructor(store: ProjectStore, options: VideoImportServiceOptions) {
    this.store = store; this.options = options;
    this.taskFile = path.join(store.directory, 'import-tasks.json');
  }

  static async open(options: VideoImportServiceOptions): Promise<VideoImportService> {
    const directory = path.resolve(options.directory);
    await fs.mkdir(path.dirname(directory), { recursive: true });
    const store = existsSync(path.join(directory, 'project.sqlite')) ? ProjectStore.open(directory) : ProjectStore.create(directory, '创作家视频素材库');
    const service = new VideoImportService(store, options);
    try {
      if (existsSync(service.taskFile)) {
        const saved: unknown = JSON.parse(readFileSync(service.taskFile, 'utf8'));
        if (!saved || typeof saved !== 'object' || (saved as { schema?: unknown }).schema !== 1 || !Array.isArray((saved as { tasks?: unknown }).tasks)) throw new Error('视频导入任务文件格式无效，请保留资料库并恢复备份。');
        for (const item of (saved as { tasks: unknown[] }).tasks) {
          const record = item as TaskRecord;
          requiredText(record.id, '任务 ID', 200); requiredText(record.boardId, '画布 ID', 200); requiredText(record.nodeId, '卡片 ID', 200);
          requiredText(record.key, '链接标识', 10_000); requiredText(record.url, '链接', 10_000);
          if (!['queued', 'downloading', 'processing', 'media-ready', 'transcribing', 'completed', 'failed', 'cancelled', 'interrupted'].includes(record.status) || !Number.isSafeInteger(record.attempt) || record.attempt < 1 || service.tasks.has(record.id)) throw new Error('视频导入任务记录不完整或重复，请保留资料库并恢复备份。');
          // A prior process cannot still own this queue. Completed assets stay reusable.
          if (active(record)) { record.status = 'interrupted'; record.message = '上次运行已中断；重试会复用已下载的视频。'; record.updatedAt = now(); }
          service.tasks.set(record.id, record);
        }
      }
      service.persist();
      if (options.exportDirectory) {
        await service.syncReadableExports(options.exportDirectory);
      }
      return service;
    } catch (error) { store.close(); throw error; }
  }

  private async syncReadableExports(exportDirectory: string): Promise<void> {
    const state = this.store.state;
    for (const asset of state.assets) {
      if (asset.kind !== 'video' || !asset.path) continue;
      const sourceFile = path.join(this.store.directory, asset.path);
      if (!existsSync(sourceFile)) continue;
      const source = state.sources.find(item => item.id === asset.sourceId);
      const rawTitle = (source?.title && source.title !== 'source.mp4' ? source.title : '') || (asset.name !== 'source.mp4' ? asset.name : '') || '视频';
      await exportReadableVideoFile(sourceFile, exportDirectory, rawTitle).catch(() => {});
    }
  }

  get projectId() { return this.store.state.id; }
  get storeDirectory() { return this.store.directory; }
  get hasActiveTasks() { return this.running || this.queue.length > 0 || this.controllers.size > 0; }
  get libraryState(): ProjectState { return this.store.state; }
  projectForMedia(projectId: string): ProjectStore | undefined { return projectId === this.projectId ? this.store : undefined; }
  ownsDirectory(directory: string): boolean {
    const target = path.resolve(directory).toLowerCase();
    if (target === this.store.directory.toLowerCase()) return true;
    if (this.options.exportDirectory && target === path.resolve(this.options.exportDirectory).toLowerCase()) return true;
    return false;
  }
  removeAssetTasks(assetId: string): void {
    let changed = false;
    for (const [id, task] of this.tasks.entries()) {
      if (task.assetId === assetId && !active(task)) {
        this.tasks.delete(id);
        changed = true;
      }
    }
    if (changed) this.persist(true);
  }
  list(): VideoImportTask[] { return [...this.tasks.values()].map(task => this.publicTask(task)).reverse(); }

  submit(input: VideoImportInput): VideoImportTask {
    if (this.closing) throw new Error('应用正在退出，请重新打开后导入。');
    if (!input || typeof input !== 'object') throw new Error('请输入视频链接或分享文本。');
    const boardId = requiredText(input.boardId, '画布 ID', 200), nodeId = requiredText(input.nodeId, '卡片 ID', 200);
    const originalText = requiredText(input.originalText || input.url, '分享内容', 20_000);
    const normalized = normalizeVideoInput(requiredText(input.url, '视频链接', 20_000));
    requiredText(normalized.url, '视频链接', 4096);
    const duplicate = [...this.tasks.values()].find(task => task.boardId === boardId && task.nodeId === nodeId && task.key === normalized.key && active(task));
    if (duplicate) return this.publicTask(duplicate);
    if ([...this.tasks.values()].filter(active).length >= 50) throw new Error('已有 50 个导入任务，请等待或取消部分任务后继续。');
    const task: TaskRecord = {
      id: randomUUID(), boardId, nodeId, key: normalized.key, url: normalized.url, originalText,
      platform: normalized.platform, status: 'queued', progress: 0, message: '已加入导入队列', attempt: 1, createdAt: now(), updatedAt: now(),
    };
    this.tasks.set(task.id, task);
    try { this.publish(task); } catch (error) { this.tasks.delete(task.id); throw error; }
    this.queue.push(task.id);
    setImmediate(() => { void this.pump(); });
    return this.publicTask(task);
  }

  async submitLocal(input: { boardId: string; nodeId: string; name: string; data: Uint8Array }): Promise<VideoImportTask> {
    if (this.closing) throw new Error('应用正在退出，请重新打开后转写。');
    const boardId = requiredText(input?.boardId, '画布 ID', 200), nodeId = requiredText(input?.nodeId, '卡片 ID', 200);
    const name = requiredText(input?.name, '视频名称', 500);
    if (!(input.data instanceof Uint8Array) || !input.data.length) throw new Error('视频文件为空或无效。');
    const digest = createHash('sha256').update(input.data).digest('hex'); const key = `local:${digest}`;
    const existing = [...this.tasks.values()].find(task => task.boardId === boardId && task.nodeId === nodeId && task.key === key);
    if (existing) return active(existing) || existing.status === 'completed' ? this.publicTask(existing) : this.retry(existing.id);
    if ([...this.tasks.values()].filter(active).length >= 50) throw new Error('已有 50 个任务，请等待部分任务完成后再转写。');
    const directory = path.join(this.store.directory, 'cache', 'local-inputs'); await fs.mkdir(directory, { recursive: true });
    const ext = /\.(mp4|webm|mov|m4v|ogv)$/i.exec(name)?.[0].toLowerCase() || '.mp4';
    const localFile = path.join(directory, `${digest}${ext}`);
    let upload = this.localUploads.get(localFile);
    if (!upload) {
      upload = (async () => {
        const previous = await fs.readFile(localFile).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
        if (previous && createHash('sha256').update(previous).digest('hex') === digest) return;
        const temporary = `${localFile}.${randomUUID()}.next`;
        try { await fs.writeFile(temporary, input.data, { flag: 'wx' }); await fs.rename(temporary, localFile); }
        finally { await fs.rm(temporary, { force: true }); }
      })(); this.localUploads.set(localFile, upload);
      void upload.finally(() => { if (this.localUploads.get(localFile) === upload) this.localUploads.delete(localFile); }).catch(() => {});
    }
    await upload;
    if (this.closing) throw new Error('应用正在退出，视频已保留；重新打开后再生成逐字稿。');
    const concurrentlyCreated = [...this.tasks.values()].find(task => task.boardId === boardId && task.nodeId === nodeId && task.key === key);
    if (concurrentlyCreated) return active(concurrentlyCreated) || concurrentlyCreated.status === 'completed' ? this.publicTask(concurrentlyCreated) : this.retry(concurrentlyCreated.id);
    if ([...this.tasks.values()].filter(active).length >= 50) throw new Error('已有 50 个任务，请等待部分任务完成后再转写。');
    const task: TaskRecord = { id: randomUUID(), boardId, nodeId, key, localFile, url: `field-local://${digest}`, originalText: name, platform: '本机视频', status: 'queued', progress: 0, message: '等待生成逐字稿', attempt: 1, createdAt: now(), updatedAt: now() };
    this.tasks.set(task.id, task); try { this.publish(task); } catch (error) { this.tasks.delete(task.id); throw error; }
    this.queue.push(task.id); setImmediate(() => { void this.pump(); }); return this.publicTask(task);
  }

  async importLocalPath(filePath: string): Promise<Partial<import('../src/model').CardData>> {
    if (this.closing) throw new Error('应用正在退出，请重新打开后再导入视频。');
    if (typeof filePath !== 'string' || !filePath.trim() || !path.isAbsolute(filePath)) {
      throw new Error('无效的本机视频路径。');
    }
    const resolved = path.resolve(filePath);
    const stat = await fs.stat(resolved);
    if (!stat.isFile() || stat.size < 1) throw new Error('视频文件为空或不存在。');
    const imported = await (this.options.importMedia || importMedia)(resolved, this.store.directory);
    if (imported.kind !== 'video') throw new Error('请选择可播放的视频文件。');
    const rawTitle = path.basename(resolved).replace(/\.[^.]+$/, '') || '未命名视频';
    const asset: Asset = { ...imported, name: rawTitle.slice(0, 500), id: randomUUID(), createdAt: now() };
    this.store.commit(state => { state.assets.push(asset); });
    if (this.options.exportDirectory) {
      await exportReadableVideoFile(path.join(this.store.directory, asset.path), this.options.exportDirectory, rawTitle).catch(err => {
        console.warn('导出可读视频文件名失败：', err);
      });
    }
    const state = this.store.state;
    return {
      kind: 'video',
      title: asset.name,
      body: '',
      url: mediaUrl(state.id, asset.proxy || asset.path),
      ...(asset.poster ? { poster: mediaUrl(state.id, asset.poster) } : {}),
      duration: asset.durationMs / 1000,
      nativeAssetId: asset.id,
      nativeProjectId: state.id,
      nativeDirectory: state.directory,
      nativeHasAudio: asset.hasAudio,
      nativeImportJobId: `local-${asset.id}`,
      transcript: [],
    };
  }

  async cancel(taskId: string, expectedAttempt?: number): Promise<VideoImportTask> {
    const task = this.task(taskId);
    if (expectedAttempt !== undefined && expectedAttempt !== task.attempt) throw new Error('任务已重新开始，旧的取消请求不会影响新任务。');
    if (!active(task)) return this.publicTask(task);
    this.queue = this.queue.filter(id => id !== task.id);
    this.controllers.get(task.id)?.abort();
    this.update(task, { status: 'cancelled', message: task.assetId ? '已取消，已下载的视频已保留。' : '已取消下载。', error: undefined });
    await this.stoppingTasks.get(task.id);
    return this.publicTask(task);
  }

  async retry(taskId: string): Promise<VideoImportTask> {
    if (this.closing) throw new Error('应用正在退出，请重新打开后重试。');
    const task = this.task(taskId);
    await this.stoppingTasks.get(task.id);
    if (active(task) || task.status === 'completed') return this.publicTask(task);
    if ([...this.tasks.values()].filter(active).length >= 50) throw new Error('已有 50 个导入任务，请等待或取消部分任务后继续。');
    this.update(task, { status: 'queued', progress: 0, message: task.assetId ? '等待继续处理，将复用已下载的视频。' : '等待重新下载', error: undefined, attempt: task.attempt + 1 });
    this.queue.push(task.id); setImmediate(() => { void this.pump(); });
    return this.publicTask(task);
  }

  close(): Promise<void> {
    return this.closePromise ||= this.finishClosing();
  }

  private async finishClosing(): Promise<void> {
    this.closing = true;
    this.queue = [];
    try {
      for (const task of this.tasks.values()) if (active(task)) this.update(task, { status: 'interrupted', message: '应用已关闭；重新打开后可继续，已下载的视频已保留。' });
    } catch (error) { this.failPersistence(error); }
    for (const controller of this.controllers.values()) controller.abort();
    await Promise.allSettled(this.stoppingTasks.values());
    try { this.persist(); } catch (error) { this.failPersistence(error); } finally { this.store.close(); }
  }

  private task(id: string): TaskRecord {
    const task = this.tasks.get(requiredText(id, '任务 ID', 200));
    if (!task) throw new Error('找不到这项视频导入任务。');
    return task;
  }
  private publicTask(task: TaskRecord): VideoImportTask {
    const { key: _key, localFile: _local, ...result } = task;
    return structuredClone(result);
  }
  private persist(force = true) {
    if (!force && Date.now() - this.lastPersistedAt < 350) {
      if (!this.persistTimer) this.persistTimer = setTimeout(() => {
        this.persistTimer = undefined;
        try { this.persist(); } catch (error) { this.failPersistence(error); }
      }, 350 - (Date.now() - this.lastPersistedAt));
      return;
    }
    clearTimeout(this.persistTimer); this.persistTimer = undefined;
    const temporary = `${this.taskFile}.next`;
    writeFileSync(temporary, JSON.stringify({ schema: 1, tasks: [...this.tasks.values()] }), 'utf8');
    renameSync(temporary, this.taskFile);
    this.lastPersistedAt = Date.now();
  }
  private emit(task: TaskRecord) {
    try { this.options.onTask?.(this.publicTask(task)); } catch (error) { console.error('视频任务事件未送达；可从任务列表恢复：', error); }
  }
  private publish(task: TaskRecord, force = true) { this.persist(force); this.emit(task); }
  private update(task: TaskRecord, patch: Partial<TaskRecord>, force = true) {
    const previous = structuredClone(task);
    if (patch.message) patch.message = patch.message.slice(0, 4096);
    if (patch.error) patch.error = patch.error.slice(0, 4096);
    Object.assign(task, patch, { updatedAt: now() });
    try { this.publish(task, force); }
    catch (error) {
      for (const key of Object.keys(task)) delete (task as unknown as Record<string, unknown>)[key];
      Object.assign(task, previous);
      throw error;
    }
  }
  private failPersistence(error: unknown) {
    console.error('视频导入队列保存失败：', error);
    const reason = Object.assign(new Error(errorText(error)), { name: 'PersistenceError' });
    for (const controller of this.controllers.values()) controller.abort(reason);
    for (const task of this.tasks.values()) if (active(task)) {
      Object.assign(task, { status: 'failed', error: errorText(error), message: `本机任务保存失败：${errorText(error)}`.slice(0, 4096), updatedAt: now() });
      this.emit(task);
    }
    this.queue = [];
  }
  private checkAbort(signal: AbortSignal) { if (signal.aborted) throw Object.assign(new Error('任务已取消'), { name: 'AbortError' }); }
  private async checkedTools(signal: AbortSignal) {
    this.checkAbort(signal);
    try { return await (this.options.detectTools || detectTools)(); }
    catch (error) {
      if (signal.aborted) throw error;
      throw new Error('没有检查成本机的媒体工具。请确认已安装 FFmpeg 与 ffprobe。');
    }
  }
  private async gap(signal: AbortSignal, names: readonly string[], cache: { tools?: Awaited<ReturnType<typeof detectTools>> }): Promise<string | null> {
    if (!cache.tools) cache.tools = await this.checkedTools(signal);
    return missingToolsMessage(cache.tools.checks, names);
  }
  private progress(task: TaskRecord, status: VideoImportStage, progress: number, message: string) {
    if (this.closing || this.controllers.get(task.id)?.signal.aborted) return;
    const rounded = Math.max(0, Math.min(99, Math.round(progress)));
    if (task.status === status && task.progress === rounded && task.message === message) return;
    this.update(task, { status, progress: rounded, message }, false);
  }

  private async pump() {
    if (this.running || this.closing) return;
    this.running = true;
    try {
      while (this.queue.length && !this.closing) {
        const task = this.task(this.queue.shift()!);
        if (task.status !== 'queued') continue;
        const controller = new AbortController(); this.controllers.set(task.id, controller);
        let stopped!: () => void;
        this.stoppingTasks.set(task.id, new Promise<void>(resolve => { stopped = resolve; }));
        try { await this.run(task, controller.signal); }
        catch (error) {
          if (controller.signal.reason?.name === 'PersistenceError') continue;
          const status = this.closing ? 'interrupted' : controller.signal.aborted ? 'cancelled' : 'failed';
          const detail = errorText(error);
          this.update(task, { status, error: status === 'failed' ? detail : undefined,
            message: status === 'interrupted' ? '上次运行已中断；重试会复用已下载的视频。' : status === 'cancelled' ? (task.assetId ? '已取消，已下载的视频已保留。' : '已取消下载。') : (task.assetId ? `视频已保存，处理未完成：${detail}` : `视频导入失败：${detail}`) });
        } finally { this.controllers.delete(task.id); this.stoppingTasks.delete(task.id); stopped(); }
      }
    } catch (error) {
      this.failPersistence(error);
    } finally { this.running = false; }
  }

  private async reusableAsset(task: TaskRecord): Promise<Asset | undefined> {
    const state = this.store.state;
    const sourceIds = new Set(state.sources.filter(source => {
      try { return normalizeVideoInput(source.url).key === task.key; } catch { return false; }
    }).map(source => source.id));
    const candidates = state.assets.filter(asset => asset.kind === 'video' && (asset.id === task.assetId || (asset.sourceId && sourceIds.has(asset.sourceId)))).reverse();
    for (const asset of candidates) {
      try { if ((await fs.stat(path.join(this.store.directory, asset.path))).isFile()) return asset; } catch { /* A deleted cache will be downloaded again. */ }
    }
    return undefined;
  }

  private card(task: TaskRecord, asset: Asset) {
    const state = this.store.state;
    const source = state.sources.find(item => item.id === asset.sourceId);
    return {
      kind: 'video' as const,
      title: (source?.title || asset.name).slice(0, 500),
      body: '',
      url: mediaUrl(state.id, asset.proxy || asset.path),
      poster: asset.poster ? mediaUrl(state.id, asset.poster) : undefined,
      duration: asset.durationMs / 1000,
      nativeAssetId: asset.id,
      nativeProjectId: state.id,
      nativeDirectory: state.directory,
      nativeSourceId: source?.id,
      nativeHasAudio: asset.hasAudio,
      nativeImportJobId: task.id,
      sourceUrl: task.localFile ? undefined : task.url,
      sourceTitle: source?.title,
      sourceAuthor: source?.author,
      sourceOriginalText: task.localFile ? undefined : task.originalText,
      transcript: [],
    };
  }

  private async run(task: TaskRecord, signal: AbortSignal) {
    let asset = await this.reusableAsset(task);
    const cache: { tools?: Awaited<ReturnType<typeof detectTools>> } = {};
    this.checkAbort(signal);
    if (asset) {
      this.update(task, { assetId: asset.id, sourceId: asset.sourceId, reused: true, message: '已找到同链接视频，复用本机素材。' });
    } else if (task.localFile) {
      const prep = await this.gap(signal, IMPORT_MEDIA_GATES, cache);
      if (prep) { this.update(task, { status: 'failed', message: prep, error: prep }); return; }
      const file = path.resolve(task.localFile), directory = path.resolve(this.store.directory, 'cache', 'local-inputs');
      if (path.dirname(file) !== directory || !/^[a-f0-9]{64}\.(mp4|webm|mov|m4v|ogv)$/.test(path.basename(file))) throw new Error('本机视频记录无效，请重新粘贴视频。');
      this.progress(task, 'processing', 0, '正在准备本机视频');
      const imported = await (this.options.importMedia || importMedia)(file, this.store.directory, { signal, onProgress: (progress, message) => this.progress(task, 'processing', progress, message) });
      this.checkAbort(signal); if (imported.kind !== 'video') throw new Error('请选择可播放的视频文件。');
      asset = { ...imported, name: task.originalText, id: randomUUID(), createdAt: now() };
      this.store.commit(state => { state.assets.push(asset!); }); this.update(task, { assetId: asset.id });
    } else {
      this.progress(task, 'downloading', 0, '正在调起 Downie 4 下载视频');
      let source: Source | undefined = this.store.state.sources.find(item => { try { return normalizeVideoInput(item.url).key === task.key; } catch { return false; } });
      if (!source) {
        source = { id: randomUUID(), url: task.url, originalText: task.originalText, platform: task.platform, title: new URL(task.url).hostname, author: '', status: '下载中', createdAt: now() };
        this.store.commit(state => { state.sources.push(source!); });
      }
      this.update(task, { sourceId: source.id });
      const downloaded = await (this.options.download || downloadVideo)(task.url, this.store.directory, {
        signal,
        onProgress: (progress, message) => this.progress(task, 'downloading', progress, message),
      });
      try {
        this.checkAbort(signal);
        this.progress(task, 'processing', 0, '视频已下载，正在准备播放画面');
        const prep = await this.gap(signal, IMPORT_MEDIA_GATES, cache);
        if (prep) { this.update(task, { status: 'failed', message: prep, error: prep }); return; }
        const imported = await (this.options.importMedia || importMedia)(downloaded.filePath, this.store.directory, {
          signal, onProgress: (progress, message) => this.progress(task, 'processing', progress, message),
        });
        this.checkAbort(signal);
        if (imported.kind !== 'video') throw new Error('链接取得的文件不是视频。');
        asset = { ...imported, id: randomUUID(), sourceId: source.id, createdAt: now() };
        this.store.commit(state => {
          state.assets.push(asset!);
          const item = state.sources.find(entry => entry.id === source!.id)!;
          Object.assign(item, downloaded.source, { id: item.id, url: task.url, originalText: task.originalText, status: '已导入', error: undefined,
            title: String(downloaded.source.title || item.title).slice(0, 2000), author: String(downloaded.source.author || item.author).slice(0, 2000) });
        });
        this.update(task, { assetId: asset.id, sourceId: source.id, reused: false });
      } finally {
        const temporary = path.resolve(path.dirname(downloaded.filePath));
        const parent = path.resolve(this.store.directory, 'cache', 'downloads');
        if (path.dirname(temporary) === parent && /^[a-f0-9-]{36}$/i.test(path.basename(temporary))) await fs.rm(temporary, { recursive: true, force: true });
      }
    }
    this.checkAbort(signal);
    if (this.options.exportDirectory && asset) {
      const source = this.store.state.sources.find(item => item.id === asset!.sourceId);
      const readableTitle = source?.title || asset.name || '视频';
      await exportReadableVideoFile(path.join(this.store.directory, asset.path), this.options.exportDirectory, readableTitle).catch(err => {
        console.warn('导出可读视频文件名失败：', err);
      });
    }
    this.update(task, {
      status: 'completed',
      progress: 100,
      message: '视频已下载到画布，可以播放了。',
      card: this.card(task, asset),
      error: undefined,
    });
  }
}
