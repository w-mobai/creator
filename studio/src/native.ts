import type { ProjectState, StudioAPI } from '../../shared/types';
import type { BoardNode, CardData } from './model';
import { getNativeMedia, saveMedia, saveNativeMedia } from './storage';
import type {} from '../native/contracts';

const COPY_LIMIT = 64 * 1024 * 1024;
const noop = (_message: string) => {};
type Progress = (message: string) => void;
let operation: Promise<unknown> = Promise.resolve();

/** The desktop API is absent in a normal browser. */
export function isNative(): boolean {
  return typeof window !== 'undefined' && typeof window.studio?.getState === 'function';
}
function api(): StudioAPI {
  if (!isNative()) throw new Error('访问本机素材库需要使用创作家桌面版。');
  return window.studio;
}
function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = operation.then(run, run);
  operation = next.catch(() => {});
  return next;
}
const normalizedDirectory = (value: string) => value.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();

async function ensureProject(node: BoardNode): Promise<ProjectState> {
  const studio = api();
  const { nativeProjectId, nativeDirectory } = node.data;
  if (!nativeProjectId || !nativeDirectory) throw new Error('这张卡片没有本机素材来源。');
  if (window.fieldVideoImports) {
    const library = await window.fieldVideoImports.libraryState(nativeProjectId);
    if (library.id === nativeProjectId && normalizedDirectory(library.directory) === normalizedDirectory(nativeDirectory)) return library;
  }
  let state = await studio.getState();
  if (state?.id !== nativeProjectId || normalizedDirectory(state.directory) !== normalizedDirectory(nativeDirectory)) {
    state = await studio.openProject(nativeDirectory);
  }
  if (!state || state.id !== nativeProjectId || normalizedDirectory(state.directory) !== normalizedDirectory(nativeDirectory)) {
    throw new Error('原有素材库与卡片记录不一致，请重新导入对应的素材库。');
  }
  return state;
}

/** Needed before playing large native files that could not be copied into the portable workspace. */
export function ensureNativeProject(node: BoardNode): Promise<ProjectState> {
  return serial(() => ensureProject(node));
}

async function readNativeBlob(url: string, limit: number): Promise<Blob> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`素材读取失败 (${response.status})`);
    const length = Number(response.headers.get('content-length'));
    if (length > limit) { await response.body?.cancel(); throw new Error('素材超过 64 MB，仍从原有素材库读取'); }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('素材没有可读数据');
    const chunks: Uint8Array<ArrayBuffer>[] = []; let size = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('素材超过 64 MB，仍从原有素材库读取'); }
      chunks.push(new Uint8Array(result.value));
    }
    return new Blob(chunks, { type: response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream' });
  } finally { clearTimeout(timeout); }
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function copyMedia(nodes: BoardNode[], onProgress: Progress): Promise<void> {
  const cache = new Map<string, { mediaId?: string; poster?: string; nativeMediaWarning?: string }>();
  for (const node of nodes) {
    if (!['video', 'image'].includes(node.data.kind) || !node.data.url?.startsWith('media:')) continue;
    const url = node.data.url;
    const previous = cache.get(url);
    if (previous) { Object.assign(node.data, previous); continue; }
    const result: { mediaId?: string; poster?: string; nativeMediaWarning?: string } = {};
    onProgress(`正在保存素材副本：${node.data.title}`);
    try {
      const { nativeProjectId, nativeAssetId } = node.data;
      const cached = nativeProjectId && nativeAssetId ? await getNativeMedia(nativeProjectId, nativeAssetId) : undefined;
      if (cached) result.mediaId = cached.id;
      else {
        const blob = await readNativeBlob(url, COPY_LIMIT);
        result.mediaId = nativeProjectId && nativeAssetId
          ? (await saveNativeMedia(blob, node.data.title, nativeProjectId, nativeAssetId)).id
          : (await saveMedia(blob, node.data.title)).id;
      }
    } catch (error) {
      result.nativeMediaWarning = `素材仍保存在原有素材库中；便携画布文件暂未包含媒体副本。${error instanceof Error ? error.message : String(error)}`;
      onProgress(`${node.data.title}：${result.nativeMediaWarning}`);
    }
    if (node.data.poster?.startsWith('media:')) {
      try { result.poster = await dataUrl(await readNativeBlob(node.data.poster, 2 * 1024 * 1024)); }
      catch { result.poster = undefined; }
    }
    Object.assign(node.data, result); cache.set(url, result);
  }
}

/** Optional portable copy; native video playback does not wait for this operation. */
export async function copyNativeCardMedia(patch: Partial<CardData>): Promise<Partial<CardData>> {
  if (!patch.url?.startsWith('media:') || (patch.kind !== 'video' && patch.kind !== 'image')) return {};
  const node: BoardNode = {
    id: crypto.randomUUID(),
    type: 'card',
    position: { x: 0, y: 0 },
    data: { ...patch, kind: patch.kind, title: patch.title || '导入媒体', body: patch.body || '' },
  };
  await copyMedia([node], noop);
  return Object.fromEntries(Object.entries({ mediaId: node.data.mediaId, poster: node.data.poster, nativeMediaWarning: node.data.nativeMediaWarning }).filter(([, value]) => value !== undefined));
}
