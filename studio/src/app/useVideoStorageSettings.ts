import { useCallback, useEffect, useState } from 'react';
import type { VideoLibraryStorageInfo } from '../../native/contracts';
import type { ToastOptions } from '../shell/Toasts';
import { errorMessage } from './utils';

export function formatShortPath(fullPath: string): string {
  return fullPath.replace(/^\/Users\/[^/]+/, '~');
}

export function useVideoStorageSettings(notify: (message: string, options?: ToastOptions) => void) {
  const [videoStorage, setVideoStorage] = useState<VideoLibraryStorageInfo | null>(null);
  const [changingVideoStorage, setChangingVideoStorage] = useState(false);

  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.fieldVideoImports : undefined;
    if (!api?.storageInfo) return;
    let cancelled = false;
    void api.storageInfo().then(info => {
      if (!cancelled && info) setVideoStorage(info);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const chooseVideoStorage = useCallback(async () => {
    const api = window.fieldVideoImports;
    if (!api?.chooseDirectory || changingVideoStorage) return;
    setChangingVideoStorage(true);
    try {
      const next = await api.chooseDirectory();
      if (next) {
        setVideoStorage(next);
        notify(`已将视频默认保存位置设为：${formatShortPath(next.directory)}`);
      }
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setChangingVideoStorage(false);
    }
  }, [changingVideoStorage, notify]);

  const resetVideoStorage = useCallback(async () => {
    const api = window.fieldVideoImports;
    if (!api?.resetDirectory || changingVideoStorage) return;
    setChangingVideoStorage(true);
    try {
      const next = await api.resetDirectory();
      setVideoStorage(next);
      notify('已恢复为默认视频保存位置。');
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setChangingVideoStorage(false);
    }
  }, [changingVideoStorage, notify]);

  const revealVideoStorage = useCallback(async () => {
    const api = window.fieldVideoImports;
    if (!api?.revealDirectory) return;
    try {
      await api.revealDirectory();
    } catch (error) {
      notify(errorMessage(error));
    }
  }, [notify]);

  return {
    videoStorage,
    changingVideoStorage,
    chooseVideoStorage,
    resetVideoStorage,
    revealVideoStorage,
  };
}
