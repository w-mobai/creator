import fs from 'node:fs/promises';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { VideoLibraryStorageInfo } from './contracts';

const SETTINGS_FILE = 'video-library-settings.json';
export const CUSTOM_LIBRARY_SUBDIR = '.creator-library';

export interface PersistedVideoLibrarySettings {
  schema: 1;
  customDirectory?: string;
  history: string[];
}

export interface ResolvedVideoLibraryPaths {
  info: VideoLibraryStorageInfo;
  /** Directory where ProjectStore (`project.sqlite`, `media/<hash>`, `cache/`) lives. */
  storeDirectory: string;
  /** Directory where human-readable video files are exported (only set when `isCustom` is true). */
  exportDirectory?: string;
  /** Previously used ProjectStore directories that should remain readable for existing canvas cards. */
  historicalStoreDirectories: string[];
}

function settingsPath(userData: string): string {
  return path.join(userData, SETTINGS_FILE);
}

export function defaultVideoStoreDirectory(userData: string): string {
  return path.resolve(userData, 'video-library');
}

export function defaultVideoDisplayDirectory(userData: string): string {
  return path.join(defaultVideoStoreDirectory(userData), 'videos');
}

/** Map a ProjectStore directory back to the user-facing folder containing human-readable video files. */
export function exportDirectoryForStore(storeDirectory: string): string {
  const resolved = path.resolve(storeDirectory);
  return path.basename(resolved) === CUSTOM_LIBRARY_SUBDIR
    ? path.dirname(resolved)
    : path.join(resolved, 'videos');
}

export function readVideoLibrarySettings(userData: string): PersistedVideoLibrarySettings {
  const file = settingsPath(userData);
  if (!existsSync(file)) return { schema: 1, history: [] };
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return { schema: 1, history: [] };
    const record = raw as { customDirectory?: unknown; history?: unknown };
    const customDirectory = typeof record.customDirectory === 'string' && path.isAbsolute(record.customDirectory.trim())
      ? path.resolve(record.customDirectory.trim())
      : undefined;
    const history = Array.isArray(record.history)
      ? [...new Set(record.history.filter((item): item is string => typeof item === 'string' && path.isAbsolute(item.trim())).map(item => path.resolve(item.trim())))]
      : [];
    return { schema: 1, ...(customDirectory ? { customDirectory } : {}), history };
  } catch {
    return { schema: 1, history: [] };
  }
}

export function writeVideoLibrarySettings(userData: string, settings: PersistedVideoLibrarySettings): void {
  const file = settingsPath(userData);
  const temporary = `${file}.${randomUUID()}.next`;
  writeFileSync(temporary, JSON.stringify({
    schema: 1,
    ...(settings.customDirectory ? { customDirectory: settings.customDirectory } : {}),
    history: [...new Set(settings.history)],
  }, null, 2), 'utf8');
  renameSync(temporary, file);
}

export function resolveVideoLibraryPaths(userData: string, settings = readVideoLibrarySettings(userData)): ResolvedVideoLibraryPaths {
  const defaultStore = defaultVideoStoreDirectory(userData);
  const defaultDisplay = defaultVideoDisplayDirectory(userData);
  const custom = settings.customDirectory ? path.resolve(settings.customDirectory) : undefined;
  const isCustom = !!custom && custom.toLowerCase() !== defaultStore.toLowerCase() && custom.toLowerCase() !== defaultDisplay.toLowerCase();
  const storeDirectory = isCustom ? path.join(custom, CUSTOM_LIBRARY_SUBDIR) : defaultStore;
  const directory = isCustom ? custom : defaultDisplay;

  const candidates = new Set<string>([defaultStore, ...settings.history.map(item => path.resolve(item))]);
  for (const candidate of [...candidates]) {
    if (candidate.toLowerCase() === storeDirectory.toLowerCase()) candidates.delete(candidate);
  }

  return {
    info: {
      directory,
      isCustom,
      defaultDirectory: defaultDisplay,
    },
    storeDirectory,
    exportDirectory: directory,
    historicalStoreDirectories: [...candidates],
  };
}

export async function validateCustomVideoDirectory(selected: string, userData: string): Promise<string> {
  if (typeof selected !== 'string' || !selected.trim() || !path.isAbsolute(selected)) {
    throw new Error('请选择有效的本机文件夹。');
  }
  const resolved = path.resolve(selected.trim());
  if (path.parse(resolved).root === resolved) {
    throw new Error('不能直接将磁盘根目录设为视频保存位置，请选择或新建一个子文件夹。');
  }
  if (path.basename(resolved) === CUSTOM_LIBRARY_SUBDIR) {
    return validateCustomVideoDirectory(path.dirname(resolved), userData);
  }
  const defaultStore = defaultVideoStoreDirectory(userData);
  if (resolved.toLowerCase().startsWith((defaultStore + path.sep).toLowerCase())) {
    throw new Error('该文件夹位于默认内置素材库中，请选择其他文件夹或点击「恢复默认」。');
  }
  if (existsSync(path.join(resolved, 'canvas.field.json'))) {
    throw new Error('该文件夹是画布独立存储目录，请另选一个专门保存视频的文件夹。');
  }
  await fs.mkdir(path.join(resolved, CUSTOM_LIBRARY_SUBDIR), { recursive: true });
  return resolved;
}

function trimUtf8Bytes(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input;
  let out = '';
  let bytes = 0;
  for (const ch of input) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (bytes + chBytes > maxBytes) break;
    out += ch;
    bytes += chBytes;
  }
  return out;
}

export function sanitizeVideoFilename(title: string, fallback = '视频'): string {
  const cleaned = title
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const bounded = trimUtf8Bytes(cleaned || fallback, 200).trim().replace(/[.\s]+$/g, '');
  return bounded || fallback;
}

/**
 * Place a human-readable file in `exportDirectory` pointing at `sourceFile` via hardlink
 * (zero extra disk space on the same volume; falls back to copy across volumes).
 */
export async function exportReadableVideoFile(sourceFile: string, exportDirectory: string, rawTitle: string): Promise<string> {
  await fs.mkdir(exportDirectory, { recursive: true });
  const sourceStat = await fs.stat(sourceFile);
  const ext = path.extname(sourceFile) || '.mp4';
  const base = sanitizeVideoFilename(rawTitle.replace(/\.[a-z0-9]{2,5}$/i, ''));

  for (let suffix = 1; suffix <= 500; suffix++) {
    const fileName = suffix === 1 ? `${base}${ext}` : `${base} (${suffix})${ext}`;
    const destination = path.join(exportDirectory, fileName);
    try {
      const existing = await fs.stat(destination);
      if (existing.dev === sourceStat.dev && existing.ino === sourceStat.ino) {
        return destination;
      }
      continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
    }
    try {
      await fs.link(sourceFile, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'EXDEV') {
        await fs.copyFile(sourceFile, destination);
      } else {
        throw error;
      }
    }
    return destination;
  }
  throw new Error('目标文件夹中同名视频过多，无法创建可读文件名。');
}

/** Find the human-readable file in `exportDirectory` linked to `sourceFile`, if present. */
export async function findExportedVideoPath(sourceFile: string, exportDirectory: string, fallbackTitle?: string): Promise<string | undefined> {
  try {
    const sourceStat = await fs.stat(sourceFile);
    const entries = await fs.readdir(exportDirectory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const candidate = path.join(exportDirectory, entry.name);
      try {
        const st = await fs.stat(candidate);
        if (st.dev === sourceStat.dev && st.ino === sourceStat.ino) {
          return candidate;
        }
      } catch { /* ignore disappearing entry */ }
    }
    if (fallbackTitle) {
      const ext = path.extname(sourceFile) || '.mp4';
      const base = sanitizeVideoFilename(fallbackTitle.replace(/\.[a-z0-9]{2,5}$/i, ''));
      const direct = path.join(exportDirectory, `${base}${ext}`);
      const st = await fs.stat(direct).catch(() => null);
      if (st?.isFile() && st.size === sourceStat.size) return direct;
    }
  } catch { /* exportDirectory may not exist yet */ }
  return undefined;
}

/** Delete all human-readable files in `exportDirectory` that match `sourceFile` by inode (or cross-volume fallback title+size). */
export async function removeExportedVideoFiles(sourceFile: string, exportDirectory: string, fallbackTitle?: string): Promise<string[]> {
  const removed: string[] = [];
  try {
    const sourceStat = await fs.stat(sourceFile);
    const entries = await fs.readdir(exportDirectory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const candidate = path.join(exportDirectory, entry.name);
      try {
        const st = await fs.stat(candidate);
        if (st.dev === sourceStat.dev && st.ino === sourceStat.ino) {
          await fs.rm(candidate, { force: true });
          removed.push(candidate);
        }
      } catch { /* ignore */ }
    }
    if (!removed.length && fallbackTitle) {
      const ext = path.extname(sourceFile) || '.mp4';
      const base = sanitizeVideoFilename(fallbackTitle.replace(/\.[a-z0-9]{2,5}$/i, ''));
      const direct = path.join(exportDirectory, `${base}${ext}`);
      const st = await fs.stat(direct).catch(() => null);
      if (st?.isFile() && st.size === sourceStat.size) {
        await fs.rm(direct, { force: true });
        removed.push(direct);
      }
    }
  } catch { /* ignore missing source or exportDirectory */ }
  return removed;
}
