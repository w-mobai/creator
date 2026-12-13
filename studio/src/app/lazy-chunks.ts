import { useEffect } from 'react';
import { lazySurface } from './lazy-surface';

const importSurface = lazySurface(() => import('../dialogs/ImportDialog'));
const videoImportsSurface = lazySurface(() => import('../dialogs/VideoImportsDialog'));
const videoDraftsSurface = lazySurface(() => import('../dialogs/VideoDraftsDialog'));
const settingsSurface = lazySurface(() => import('../dialogs/SettingsDialog'));
const newBoardSurface = lazySurface(() => import('../dialogs/NewBoardDialog'));
const recoverySurface = lazySurface(() => import('../DirectoryRecoveryDialog'));
const commandPaletteSurface = lazySurface(() => import('../dialogs/CommandPaletteDialog'));

export const ImportDialog = importSurface.Surface;
export const VideoImportsDialog = videoImportsSurface.Surface;
export const VideoDraftsDialog = videoDraftsSurface.Surface;
export const SettingsDialog = settingsSurface.Surface;
export const NewBoardDialog = newBoardSurface.Surface;
export const DirectoryRecoveryDialog = recoverySurface.Surface;
export const CommandPaletteDialog = commandPaletteSurface.Surface;

const preloadChunks = () => Promise.all(
  [importSurface, videoImportsSurface, videoDraftsSurface, settingsSurface, newBoardSurface, recoverySurface, commandPaletteSurface].map(surface => surface.preload() as Promise<unknown>),
);

export function useIdlePreload(workspaceReady: boolean) {
  useEffect(() => {
    if (!workspaceReady) return;
    const warm = () => { void preloadChunks().catch(() => {}); };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(warm, { timeout: 2500 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(warm, 1200);
    return () => window.clearTimeout(timer);
  }, [workspaceReady]);
}
