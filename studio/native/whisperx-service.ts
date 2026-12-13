import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { TranscriptLine } from '../src/model';

export interface TranscribeProgress {
  jobId: string;
  targetNodeId: string;
  progress: number;
  message: string;
}

export interface TranscribeResult {
  jobId: string;
  lines: TranscriptLine[];
  text: string;
  elapsedSeconds: number;
}

function repoRootFromEnv(): string {
  const workerDir = process.env.CANVAS_WORKER_DIR?.trim();
  if (workerDir) return path.resolve(workerDir, '../../..');
  return path.resolve(__dirname, '../..');
}

export function resolveWhisperXPython(): string {
  const explicit = process.env.CREATOR_ASR_PYTHON?.trim();
  if (explicit && existsSync(explicit)) return explicit;

  const repoRoot = repoRootFromEnv();
  const candidates = [
    path.join(repoRoot, '.venv', 'bin', 'python'),
    path.join(process.cwd(), '.venv', 'bin', 'python'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('找不到项目内置的 Python 语音环境（.venv/bin/python），请在项目根目录运行 npm run setup:asr 初始化。');
}

export function resolveWhisperXWorker(): string {
  const workerDir = process.env.CANVAS_WORKER_DIR?.trim();
  const candidates = [
    ...(workerDir ? [path.join(workerDir, 'transcribe_whisperx.py')] : []),
    path.join(repoRootFromEnv(), 'studio', 'native', 'workers', 'transcribe_whisperx.py'),
    path.join(process.cwd(), 'studio', 'native', 'workers', 'transcribe_whisperx.py'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('找不到 WhisperX 转写脚本（studio/native/workers/transcribe_whisperx.py）。');
}

function resolveFfmpeg(preferred?: string): string {
  if (preferred && existsSync(preferred)) return preferred;
  for (const candidate of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
    if (existsSync(candidate)) return candidate;
  }
  return preferred || 'ffmpeg';
}

function abortError(): Error {
  return Object.assign(new Error('已取消'), { name: 'AbortError' });
}

function extractMonoWav(ffmpegBin: string, inputPath: string, outputWav: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const child = spawn(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
      outputWav,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', chunk => { stderr += String(chunk); });
    const onAbort = () => { child.kill('SIGKILL'); };
    signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', err => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error(`无法启动 FFmpeg 提取音频：${err.message}`));
    });
    child.on('close', code => {
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) { reject(abortError()); return; }
      if (code !== 0) {
        const noAudio = /matches no streams|does not contain any stream|Output file is empty/i.test(stderr);
        reject(new Error(noAudio ? '这条视频没有可识别的音轨。' : `音频提取失败：${stderr.trim().slice(-240) || `退出码 ${code}`}`));
        return;
      }
      resolve();
    });
  });
}

interface WorkerProgressPayload {
  type: 'progress';
  progress: number;
  message: string;
}

interface WorkerResultPayload {
  type: 'result';
  language?: string;
  lines: TranscriptLine[];
  text: string;
  elapsedSeconds: number;
}

interface WorkerErrorPayload {
  type: 'error';
  error: string;
}

type WorkerPayload = WorkerProgressPayload | WorkerResultPayload | WorkerErrorPayload;

function runWhisperXWorker(
  pythonBin: string,
  workerScript: string,
  wavPath: string,
  signal: AbortSignal,
  onProgress: (progress: number, message: string) => void,
): Promise<WorkerResultPayload> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const child = spawn(pythonBin, ['-X', 'utf8', workerScript, '--input', wavPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONNOUSERSITE: '1',
        PYTHONUTF8: '1',
      },
    });

    let stdoutBuffer = '';
    let stderrText = '';
    let finalResult: WorkerResultPayload | undefined;
    let workerError: string | undefined;

    const killWorker = () => {
      try { child.kill('SIGKILL'); } catch { /* already exited */ }
    };
    signal.addEventListener('abort', killWorker, { once: true });

    const handleLine = (rawLine: string) => {
      const trimmed = rawLine.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        const parsed = JSON.parse(trimmed) as WorkerPayload;
        if (parsed.type === 'progress') {
          onProgress(parsed.progress, parsed.message);
        } else if (parsed.type === 'result') {
          finalResult = parsed;
        } else if (parsed.type === 'error') {
          workerError = parsed.error;
        }
      } catch {
        // Ignore malformed non-protocol output
      }
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdoutBuffer += chunk;
      const parts = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = parts.pop() || '';
      for (const line of parts) handleLine(line);
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrText = (stderrText + chunk).slice(-4000);
    });

    child.on('error', err => {
      signal.removeEventListener('abort', killWorker);
      reject(new Error(`无法启动 WhisperX 语音识别进程：${err.message}`));
    });

    child.on('close', code => {
      signal.removeEventListener('abort', killWorker);
      if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
      if (signal.aborted) { reject(abortError()); return; }
      if (workerError) { reject(new Error(workerError)); return; }
      if (code !== 0 || !finalResult) {
        const detail = stderrText.trim().split(/\r?\n/).slice(-3).join(' ').slice(-260);
        reject(new Error(`语音识别未完成${detail ? `：${detail}` : `（退出码 ${code}）`}`));
        return;
      }
      resolve(finalResult);
    });
  });
}

export async function transcribeVideoWithWhisperX(options: {
  jobId: string;
  targetNodeId: string;
  videoPath: string;
  ffmpegPath?: string;
  signal: AbortSignal;
  onProgress?: (event: TranscribeProgress) => void;
}): Promise<TranscribeResult> {
  const startedAt = Date.now();
  const { jobId, targetNodeId, videoPath, signal } = options;
  const emit = (progress: number, message: string) => {
    options.onProgress?.({
      jobId,
      targetNodeId,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      message,
    });
  };

  const pythonBin = resolveWhisperXPython();
  const workerScript = resolveWhisperXWorker();

  emit(8, '正在提取 16kHz 音轨…');
  const tempDir = path.join(tmpdir(), 'creator-whisperx');
  await fs.mkdir(tempDir, { recursive: true });
  const wavPath = path.join(tempDir, `${randomUUID()}.wav`);

  try {
    await extractMonoWav(resolveFfmpeg(options.ffmpegPath), videoPath, wavPath, signal);
    const result = await runWhisperXWorker(pythonBin, workerScript, wavPath, signal, emit);
    const elapsedSeconds = Number(((Date.now() - startedAt) / 1000).toFixed(1));
    emit(100, '逐字稿识别完成');
    return {
      jobId,
      lines: result.lines,
      text: result.text,
      elapsedSeconds: result.elapsedSeconds || elapsedSeconds,
    };
  } finally {
    await fs.rm(wavPath, { force: true }).catch(() => {});
  }
}
