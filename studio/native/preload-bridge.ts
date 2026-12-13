import type { RadarAPI } from '../../shared/douyin-radar';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { FieldAgentBoardAPI, FieldMediaToolsAPI, FieldVideoImportsAPI, FieldBoardStorageAPI, FieldTranscriberAPI, TranscribeProgressEvent, VideoImportTask } from './contracts';
import type { AiChatStreamEvent, FieldAiChatAPI, FieldScriptAnalysisAPI } from './contracts';

export function exposeVideoImports(): void {
  const request = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args).catch(error => {
    const message = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
    throw new Error(message);
  });
  const radar: RadarAPI = {
    profiles: () => request('studio:radar-profiles'),
    search: (keyword, filters, profileId) => request('studio:radar-search', keyword, filters, profileId),
    openVideo: (id, profileId) => request('studio:radar-open-video', id, profileId),
    setupChrome: profileId => request('studio:radar-setup-chrome', profileId),
    cancel: () => request('studio:radar-cancel'),
    onStatus: callback => {
      const listener = (_event: unknown, message: string) => callback(message);
      ipcRenderer.on('field-radar:status', listener);
      return () => ipcRenderer.removeListener('field-radar:status', listener);
    },
  };
  contextBridge.exposeInMainWorld('fieldRadar', radar);
  const invoke = (method: string, ...args: unknown[]) => request(`studio:video-import-${method}`, ...args);
  const api: FieldVideoImportsAPI = {
    submit: input => invoke('submit', input),
    submitLocal: input => invoke('local', input),
    importLocalPath: filePath => invoke('local-path', filePath),
    list: () => invoke('list'),
    cancel: (id, expectedAttempt) => invoke('cancel', id, expectedAttempt),
    retry: id => invoke('retry', id),
    libraryState: projectId => invoke('library-state', projectId),
    storageInfo: () => invoke('storage-info'),
    chooseDirectory: () => invoke('choose-directory'),
    resetDirectory: () => invoke('reset-directory'),
    revealDirectory: () => invoke('reveal-directory'),
    resolveAssetPath: input => invoke('resolve-path', input),
    revealAssetInFolder: input => invoke('reveal-asset', input),
    purgeAsset: input => invoke('purge-asset', input),
    probeVideoMeta: input => invoke('probe-meta', input),
    readVideoFrameTimes: input => invoke('frame-times', input),
    captureVideoFrame: input => invoke('capture-frame', input),
    onTask: callback => {
      const listener = (_event: unknown, task: VideoImportTask) => callback(task);
      ipcRenderer.on('field-video-import:task', listener);
      return () => ipcRenderer.removeListener('field-video-import:task', listener);
    },
  };
  contextBridge.exposeInMainWorld('fieldVideoImports', api);
  const folder = (method: string, ...args: unknown[]) => request(`studio:board-storage-${method}`, ...args);
  const storage: FieldBoardStorageAPI = { chooseDirectory: () => folder('choose'), create: (id, board, media) => folder('create', id, board, media), save: (id, board, media) => folder('save', id, board, media), purgeFrameCaptures: (id, mediaIds) => folder('purge-frames', id, mediaIds), open: existing => folder('open', existing), recoverPrevious: recoveryId => folder('recover', recoveryId), exportDirectory: (board, media) => folder('export-directory', board, media), readMedia: (id, mediaId) => folder('read', id, mediaId), readMediaWithType: (id, mediaId) => folder('read-with-type', id, mediaId), reveal: id => folder('reveal', id) };
  contextBridge.exposeInMainWorld('fieldBoardStorage', storage);
  contextBridge.exposeInMainWorld('fieldLocalFiles', {
    readClipboard: () => request('studio:field-paste-files'),
    getFilePath: (file: File) => {
      try { return webUtils.getPathForFile(file) || ''; } catch { return ''; }
    },
  });
  const mediaTools: FieldMediaToolsAPI = {
    read: () => request('studio:media-tools-read') as ReturnType<FieldMediaToolsAPI['read']>,
    save: input => request('studio:media-tools-save', input) as ReturnType<FieldMediaToolsAPI['save']>,
    clear: () => request('studio:media-tools-clear') as ReturnType<FieldMediaToolsAPI['clear']>,
    check: input => request('studio:media-tools-check', input) as ReturnType<FieldMediaToolsAPI['check']>,
  };
  contextBridge.exposeInMainWorld('fieldMediaTools', mediaTools);
  const agentBoard: FieldAgentBoardAPI = {
    onRequest(callback) {
      const listener = (_event: unknown, requestId: unknown, boardId: unknown, method: unknown, body: unknown) => {
        Promise.resolve(callback({ boardId: String(boardId), method: method === 'PUT' ? 'PUT' : 'GET', body: typeof body === 'string' ? body : '' })).then(
          result => ipcRenderer.send('field-agent-board:reply', requestId, result.status, result.body),
          error => ipcRenderer.send('field-agent-board:reply', requestId, 500, JSON.stringify({ error: error instanceof Error ? error.message : '没有读成。' })),
        );
      };
      ipcRenderer.on('field-agent-board:request', listener);
      return () => ipcRenderer.removeListener('field-agent-board:request', listener);
    },
  };
  contextBridge.exposeInMainWorld('fieldAgentBoard', agentBoard);
  const transcriber: FieldTranscriberAPI = {
    transcribe: input => request('studio:transcribe-run', input) as ReturnType<FieldTranscriberAPI['transcribe']>,
    cancel: jobId => request('studio:transcribe-cancel', jobId) as Promise<void>,
    onProgress: callback => {
      const listener = (_event: unknown, payload: TranscribeProgressEvent) => callback(payload);
      ipcRenderer.on('field-transcribe:progress', listener);
      return () => ipcRenderer.removeListener('field-transcribe:progress', listener);
    },
  };
  contextBridge.exposeInMainWorld('fieldTranscriber', transcriber);
  const scriptAnalysis: FieldScriptAnalysisAPI = {
    keyStatus: () => request('studio:deepseek-key-status'),
    saveKey: apiKey => request('studio:deepseek-key-save', apiKey),
    analyze: input => request('studio:deepseek-script-analyze', input),
  };
  contextBridge.exposeInMainWorld('fieldScriptAnalysis', scriptAnalysis);
  const aiChat: FieldAiChatAPI = {
    send: input => request('studio:deepseek-chat-send', input) as ReturnType<FieldAiChatAPI['send']>,
    cancel: requestId => request('studio:deepseek-chat-cancel', requestId) as Promise<void>,
    onEvent: callback => {
      const listener = (_event: unknown, payload: AiChatStreamEvent) => callback(payload);
      ipcRenderer.on('field-ai-chat:event', listener);
      return () => ipcRenderer.removeListener('field-ai-chat:event', listener);
    },
  };
  contextBridge.exposeInMainWorld('fieldAiChat', aiChat);
}
