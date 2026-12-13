import type { RadarAPI } from '../../shared/douyin-radar';
import type { ProjectState } from '../../shared/types';
import type { Board, BoardNode, CardData, TranscriptLine } from '../src/model';
import type { DirectoryChoice, StoredMedia, BoardOpenResult, BoardOpenedResult } from './board-storage';
import type { MediaToolSettings, MediaToolsResponse, MediaToolsStatus } from './media-tools';
import type { ScriptAnalysis, ScriptAnalysisInput } from '../src/script-analysis';

export type VideoImportStage = 'queued' | 'downloading' | 'processing' | 'media-ready' | 'transcribing' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export interface VideoImportInput {
  url: string;
  originalText?: string;
  boardId: string;
  nodeId: string;
  existingNode?: BoardNode;
}
export interface VideoImportTask {
  id: string;
  boardId: string;
  nodeId: string;
  url: string;
  originalText: string;
  platform: string;
  status: VideoImportStage;
  progress: number;
  message: string;
  attempt: number;
  createdAt: string;
  updatedAt: string;
  error?: string;
  card?: Partial<CardData>;
  assetId?: string;
  sourceId?: string;
  reused?: boolean;
  asr?: { engine: string; device: string; elapsedSeconds: number };
}
export interface VideoImportProgress {
  stage: VideoImportStage;
  progress: number;
  message: string;
  jobId: string;
  attempt: number;
}
export interface VideoImportOptions {
  signal?: AbortSignal;
  onProgress?: (event: VideoImportProgress) => void;
  onMediaReady?: (patch: Partial<CardData>) => void;
  onComplete?: (task: VideoImportTask) => void;
}
export interface VideoLibraryStorageInfo {
  directory: string;
  isCustom: boolean;
  defaultDirectory: string;
}
export interface VideoAssetRef {
  nativeProjectId?: string;
  nativeAssetId?: string;
  url?: string;
}
export interface ProbedVideoMeta {
  fps?: number;
  width?: number;
  height?: number;
  duration?: number;
}
export interface CapturedNativeFrame {
  bytes: Uint8Array;
  mime: string;
  width?: number;
  height?: number;
}
export interface FieldVideoImportsAPI {
  submit(input: VideoImportInput): Promise<VideoImportTask>;
  submitLocal(input: { boardId: string; nodeId: string; name: string; data: Uint8Array }): Promise<VideoImportTask>;
  importLocalPath?(filePath: string): Promise<Partial<CardData>>;
  list(): Promise<VideoImportTask[]>;
  cancel(taskId: string, expectedAttempt?: number): Promise<VideoImportTask>;
  retry(taskId: string): Promise<VideoImportTask>;
  libraryState(projectId?: string): Promise<ProjectState>;
  storageInfo?(): Promise<VideoLibraryStorageInfo>;
  chooseDirectory?(): Promise<VideoLibraryStorageInfo | null>;
  resetDirectory?(): Promise<VideoLibraryStorageInfo>;
  revealDirectory?(): Promise<void>;
  resolveAssetPath?(input: VideoAssetRef): Promise<string | null>;
  revealAssetInFolder?(input: VideoAssetRef): Promise<string | null>;
  purgeAsset?(input: VideoAssetRef): Promise<{ removedFiles: string[] }>;
  probeVideoMeta?(input: VideoAssetRef): Promise<ProbedVideoMeta | null>;
  readVideoFrameTimes?(input: VideoAssetRef): Promise<number[] | null>;
  captureVideoFrame?(input: VideoAssetRef & { timeSeconds: number }): Promise<CapturedNativeFrame | null>;
  onTask(callback: (task: VideoImportTask) => void): () => void;
}
export interface FieldBoardStorageAPI {
  chooseDirectory(): Promise<DirectoryChoice | null>;
  create(choiceId: string, board: Board, media?: StoredMedia[]): Promise<DirectoryChoice>;
  save(id: string, board: Board, media: StoredMedia[]): Promise<Board>;
  purgeFrameCaptures(id: string, mediaIds: readonly string[]): Promise<void>;
  open(existing?: { id: string; directory?: string }[]): Promise<BoardOpenResult | null>;
  recoverPrevious(recoveryId: string): Promise<BoardOpenedResult | null>;
  exportDirectory(board: Board, media: StoredMedia[]): Promise<{ status: 'saved'; directory: string } | { status: 'cancelled' }>;
  readMedia(id: string, mediaId: string): Promise<Uint8Array>;
  readMediaWithType?(id: string, mediaId: string): Promise<{ bytes: Uint8Array; mime: string }>;
  reveal(id: string): Promise<void>;
}
export interface FieldLocalFilesAPI {
  readClipboard(): Promise<{ files: { name: string; mime: string; data: Uint8Array; path?: string }[]; text: string; failures: string[] }>;
  getFilePath?(file: File): string;
}
export interface MediaToolCheck { name: string; ok: boolean; detail: string }
export interface FieldMediaToolsAPI {
  read(): Promise<MediaToolsStatus>;
  save(input: MediaToolSettings): Promise<MediaToolsResponse>;
  clear(): Promise<MediaToolsResponse>;
  check(input: MediaToolSettings): Promise<{ ok: true; checks: MediaToolCheck[] } | { ok: false; error: string }>;
}
export interface FieldAgentBoardRequest { boardId: string; method: 'GET' | 'PUT'; body: string }
export interface FieldAgentBoardAPI {
  onRequest(callback: (request: FieldAgentBoardRequest) => Promise<{ status: number; body: string }> | { status: number; body: string }): () => void;
}
export interface TranscribeRequest {
  jobId: string;
  targetNodeId: string;
  sourceNode: BoardNode;
  boardStorageId?: string;
  mediaBytes?: Uint8Array;
  mediaExt?: string;
}
export interface TranscribeProgressEvent {
  jobId: string;
  targetNodeId: string;
  progress: number;
  message: string;
}
export interface TranscribeResponse {
  jobId: string;
  lines: TranscriptLine[];
  text: string;
  elapsedSeconds: number;
}
export interface FieldTranscriberAPI {
  transcribe(input: TranscribeRequest): Promise<TranscribeResponse>;
  cancel(jobId: string): Promise<void>;
  onProgress(callback: (event: TranscribeProgressEvent) => void): () => void;
}
export interface DeepSeekKeyStatus { saved: boolean; unreadable: boolean }
export interface FieldScriptAnalysisAPI {
  keyStatus(): Promise<DeepSeekKeyStatus>;
  saveKey(apiKey: string): Promise<void>;
  analyze(input: ScriptAnalysisInput): Promise<ScriptAnalysis>;
}
export type AiChatRole = 'user' | 'assistant';
export interface AiChatInputMessage { role: AiChatRole; content: string }
export interface AiChatContextAttachment { title: string; kind: string; text: string }
export interface AiChatRequest {
  requestId: string;
  boardTitle?: string;
  script?: string;
  attachments?: AiChatContextAttachment[];
  messages: AiChatInputMessage[];
}
export interface AiChatUsage {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
}
export type AiChatStreamEvent =
  | { requestId: string; type: 'reasoning'; delta: string }
  | { requestId: string; type: 'content'; delta: string }
  | { requestId: string; type: 'done'; content: string; reasoning: string; usage?: AiChatUsage; elapsedMs: number }
  | { requestId: string; type: 'error'; message: string; aborted?: boolean };
export interface AiChatResponse {
  requestId: string;
  content: string;
  reasoning: string;
  usage?: AiChatUsage;
  elapsedMs: number;
}
export interface FieldAiChatAPI {
  send(input: AiChatRequest): Promise<AiChatResponse>;
  cancel(requestId: string): Promise<void>;
  onEvent(callback: (event: AiChatStreamEvent) => void): () => void;
}
declare global { interface Window { fieldRadar?: RadarAPI; fieldVideoImports?: FieldVideoImportsAPI; fieldBoardStorage?: FieldBoardStorageAPI; fieldLocalFiles?: FieldLocalFilesAPI; fieldMediaTools?: FieldMediaToolsAPI; fieldAgentBoard?: FieldAgentBoardAPI; fieldTranscriber?: FieldTranscriberAPI; fieldScriptAnalysis?: FieldScriptAnalysisAPI; fieldAiChat?: FieldAiChatAPI } }

export const VIDEO_IMPORT_TERMINAL: ReadonlySet<VideoImportStage> = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
