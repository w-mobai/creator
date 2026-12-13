import { spawn } from 'node:child_process';
import { access, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { RadarProfile } from '../../shared/douyin-radar';

function chromePaths() {
  const home = homedir();
  if (process.platform === 'darwin') {
    const binary = 'Google Chrome.app/Contents/MacOS/Google Chrome';
    return {
      root: path.join(home, 'Library/Application Support/Google/Chrome'),
      binaries: [path.join('/Applications', binary), path.join(home, 'Applications', binary)],
    };
  }
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData/Local');
    return {
      root: path.join(local, 'Google/Chrome/User Data'),
      binaries: [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], local]
        .flatMap(dir => dir ? [path.join(dir, 'Google/Chrome/Application/chrome.exe')] : []),
    };
  }
  return {
    root: path.join(process.env.CHROME_CONFIG_HOME || process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'google-chrome'),
    binaries: ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/opt/google/chrome/google-chrome'],
  };
}

export async function readRadarProfiles(root: string): Promise<RadarProfile[]> {
  const state = JSON.parse(await readFile(path.join(root, 'Local State'), 'utf8'));
  const cache = state?.profile?.info_cache;
  if (!cache || typeof cache !== 'object') return [];
  const profiles: RadarProfile[] = [];
  for (const id of Object.keys(cache)) {
    if (!/^(Default|Profile [0-9]+)$/.test(id) || cache[id]?.is_omitted) continue;
    const folder = await stat(path.join(root, id)).catch(() => undefined);
    if (!folder?.isDirectory()) continue;
    const name = cache[id]?.name;
    profiles.push({ id, name: typeof name === 'string' && name.trim() ? name.trim() : id });
  }
  return profiles.sort((a, b) => a.id === 'Default' ? -1 : b.id === 'Default' ? 1
    : a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
}

export async function listRadarProfiles() {
  try {
    const profiles = await readRadarProfiles(chromePaths().root);
    if (profiles.length) return profiles;
  } catch { /* Keep the Chrome settings path and contents private. */ }
  throw new Error('未找到Chrome个人资料。请先打开Chrome，再重新打开雷达。');
}

export async function requireRadarProfile(id: unknown) {
  const profile = (await listRadarProfiles()).find(item => item.id === id);
  if (!profile) throw new Error('请选择可用的Chrome账号。如果资料已变更，请重新打开雷达。');
  return profile;
}

export async function openRadarChrome(profile: RadarProfile, url: string) {
  for (const binary of chromePaths().binaries) {
    if (!await access(binary).then(() => true, () => false)) continue;
    // Pass the directory as one argument even if Chrome is already running.
    // The default browser or an untargeted URL could use another account.
    await new Promise<void>((resolve, reject) => {
      const child = spawn(binary, ['--profile-directory=' + profile.id, url], { detached: true, stdio: 'ignore' });
      child.once('error', () => reject(new Error('无法启动Chrome，请检查浏览器安装。')));
      child.once('spawn', () => { child.unref(); resolve(); });
    });
    return;
  }
  throw new Error('找不到Google Chrome，请确认已安装。');
}
