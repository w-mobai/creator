import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface ClipboardReader {
  read?: () => Promise<{ types: string[]; getType(type: string): Promise<Blob> }[]>;
  readText(): string | Promise<string>;
  readImage?: () => { isEmpty(): boolean; toPNG(): Buffer };
}
export interface PastedFile { name: string; mime: string; data: Uint8Array; path?: string }
const types: Record<string, string> = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.m4v': 'video/x-m4v', '.ogv': 'video/ogg', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.txt': 'text/plain', '.md': 'text/markdown',
};

/** Only invoked by a user's paste gesture; paths come from the macOS native clipboard, never renderer strings. */
export async function readClipboardFiles(clipboard: ClipboardReader): Promise<{ files: PastedFile[]; text: string; failures: string[] }> {
  const paths: string[] = [];
  let image: Uint8Array | undefined;
  if (clipboard.read) {
    for (const item of await clipboard.read()) {
      for (const type of item.types) {
        if (type === 'text/uri-list') {
          for (const value of (await (await item.getType(type)).text()).split(/\r?\n/).slice(0, 21)) {
            try { const url = new URL(value); if (url.protocol === 'file:') paths.push(fileURLToPath(url)); } catch {}
          }
        }
        if (type === 'image/png' && !image) image = new Uint8Array(await (await item.getType(type)).arrayBuffer());
      }
    }
  } else {
    const native = clipboard.readImage?.();
    if (native && !native.isEmpty()) image = new Uint8Array(native.toPNG());
  }
  const files: PastedFile[] = [], failures: string[] = [];
  if (paths.length > 20) throw new Error('一次最多粘贴 20 个文件，请分批粘贴。');
  for (const file of [...new Set(paths)]) {
    const name = path.basename(file);
    const mime = types[path.extname(name).toLowerCase()];
    try {
      if (!mime) throw new Error('暂不支持这个文件格式');
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size < 1) throw new Error('文件为空或无效');
      const isVideo = mime.startsWith('video/');
      if (!isVideo && stat.size > (mime.startsWith('text/') ? 4 : 64) * 1024 * 1024) throw new Error('文件超过大小限制');
      const data = isVideo && stat.size > 64 * 1024 * 1024 ? new Uint8Array(0) : new Uint8Array(await fs.readFile(file));
      files.push({ name, mime, data, path: file });
    } catch (error) {
      failures.push(`${name}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!paths.length && image && image.byteLength <= 64 * 1024 * 1024) files.push({ name: '剪贴板图片.png', mime: 'image/png', data: image });
  const text = String(await clipboard.readText());
  if (text.length > 300_000) throw new Error('剪贴板文字超过 300,000 字符，请分段粘贴。');
  return { files, text, failures };
}
