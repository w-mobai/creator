"""
Local Apple-Silicon ASR + forced word-timestamp alignment worker for Creator (创作家).
Stage 1: MLX Whisper (`mlx-community/whisper-large-v3-turbo`) on Apple GPU.
Stage 2: WhisperX (`wav2vec2` CTC alignment) for millisecond-accurate word/character timestamps.

Protocol: writes newline-delimited JSON objects ONLY to original stdout fd (`__stdout__`);
all third-party library output is redirected to stderr.
"""
import json
import os
import sys
import time
import warnings
import wave
from pathlib import Path

PROTOCOL_OUT = sys.__stdout__
sys.stdout = sys.stderr
warnings.filterwarnings("ignore")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")


def emit(payload: dict) -> None:
    PROTOCOL_OUT.write(json.dumps(payload, ensure_ascii=False) + "\n")
    PROTOCOL_OUT.flush()


def emit_progress(progress: int, message: str) -> None:
    emit({"type": "progress", "progress": max(1, min(99, int(progress))), "message": message})


SENTENCE_END = set("。！？!?；;")
CLAUSE_BREAK = set("，,、：:")
ALL_PUNCT = SENTENCE_END | CLAUSE_BREAK | set("“”\"'（）()《》【】[]…—- ")

MLX_REPO = os.environ.get("CREATOR_MLX_WHISPER_MODEL", "").strip() or "mlx-community/whisper-large-v3-turbo"


def ensure_nltk_punkt() -> None:
    import nltk

    venv_nltk = Path(sys.prefix) / "nltk_data"
    if str(venv_nltk) not in nltk.data.path:
        nltk.data.path.insert(0, str(venv_nltk))
    try:
        nltk.data.find("tokenizers/punkt_tab/english/")
    except LookupError:
        venv_nltk.mkdir(parents=True, exist_ok=True)
        nltk.download("punkt_tab", download_dir=str(venv_nltk), quiet=True)


def resolve_mlx_model() -> str:
    from huggingface_hub import snapshot_download

    if os.path.isdir(MLX_REPO):
        return MLX_REPO
    try:
        return snapshot_download(MLX_REPO, local_files_only=True)
    except Exception:
        emit_progress(22, "首次下载 MLX Whisper 语音模型…")
        return snapshot_download(MLX_REPO)


def load_pcm16_wav(wav_path: str):
    import numpy as np

    with wave.open(wav_path, "rb") as wf:
        frames = wf.readframes(wf.getnframes())
        samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
        duration = len(samples) / float(wf.getframerate() or 16000)
    return samples, duration


def build_lines_from_segments(segments: list[dict], total_duration: float) -> list[dict]:
    """
    Convert WhisperX-aligned segments into clean reading lines with exact word timestamps,
    splitting overly long segments at natural sentence/clause punctuation boundaries.
    """
    lines: list[dict] = []

    def push_line(text: str, start: float, end: float, words: list[dict]) -> None:
        cleaned = text.strip()
        if not cleaned:
            return
        s = round(max(0.0, float(start)), 3)
        e = round(max(s + 0.08, float(end)), 3)
        if total_duration > 0.1 and e > total_duration + 0.5:
            e = round(max(s + 0.08, total_duration), 3)
        entry: dict = {
            "id": f"line-{len(lines) + 1}",
            "start": s,
            "end": e,
            "text": cleaned,
        }
        if words:
            entry["words"] = words
        lines.append(entry)

    for seg in segments:
        seg_text = str(seg.get("text") or "").strip()
        if not seg_text:
            continue
        seg_start = float(seg.get("start") or 0.0)
        seg_end = float(seg.get("end") or (seg_start + 0.2))
        raw_words = seg.get("words") or []

        # Collect timed tokens while attaching standalone punctuation tokens to the preceding word.
        tokens: list[dict] = []
        last_time = seg_start
        for item in raw_words:
            token_text = str(item.get("word") or "")
            if not token_text:
                continue
            if all(ch in ALL_PUNCT for ch in token_text):
                if tokens:
                    tokens[-1]["suffix"] += token_text
                continue
            w_start = item.get("start")
            w_end = item.get("end")
            ts_start = float(w_start) if w_start is not None else last_time
            ts_end = float(w_end) if w_end is not None and float(w_end) >= ts_start else ts_start + 0.08
            last_time = ts_end
            tokens.append({
                "word": token_text,
                "suffix": "",
                "start": round(max(0.0, ts_start), 3),
                "end": round(max(ts_start + 0.04, ts_end), 3),
            })

        if not tokens:
            push_line(seg_text, seg_start, seg_end, [])
            continue

        # Group tokens into natural sentences (split on 。！？; or on ， when clause >= 26 chars).
        cjk_mode = any("\u4e00" <= ch <= "\u9fff" for ch in seg_text)
        joiner = "" if cjk_mode else " "
        chunk_tokens: list[dict] = []
        chunk_char_len = 0

        def flush_chunk() -> None:
            nonlocal chunk_tokens, chunk_char_len
            if not chunk_tokens:
                return
            parts: list[str] = []
            word_items: list[dict] = []
            for idx, tk in enumerate(chunk_tokens):
                piece = tk["word"] + tk["suffix"]
                if idx > 0 and joiner and not parts[-1].endswith(" ") and not piece.startswith(" "):
                    prev_last = parts[-1][-1] if parts[-1] else ""
                    curr_first = piece[0] if piece else ""
                    if prev_last.isascii() and curr_first.isascii():
                        parts.append(" ")
                parts.append(piece)
                word_items.append({
                    "word": piece,
                    "start": tk["start"],
                    "end": tk["end"],
                })
            text_out = "".join(parts).strip()
            push_line(text_out, chunk_tokens[0]["start"], chunk_tokens[-1]["end"], word_items)
            chunk_tokens = []
            chunk_char_len = 0

        for tk in tokens:
            chunk_tokens.append(tk)
            chunk_char_len += len(tk["word"]) + len(tk["suffix"])
            tail = tk["suffix"] or tk["word"][-1:]
            has_sentence_end = any(ch in SENTENCE_END for ch in tail)
            has_clause_break = any(ch in CLAUSE_BREAK for ch in tail)
            if has_sentence_end and chunk_char_len >= 6:
                flush_chunk()
            elif has_clause_break and chunk_char_len >= 28:
                flush_chunk()

        flush_chunk()

    return lines


def main() -> int:
    args = sys.argv[1:]
    if "--input" not in args:
        emit({"type": "error", "error": "缺少 --input 音频路径参数。"})
        return 2
    idx = args.index("--input")
    if idx + 1 >= len(args):
        emit({"type": "error", "error": "缺少音频文件路径。"})
        return 2
    wav_path = args[idx + 1]
    if not os.path.isfile(wav_path):
        emit({"type": "error", "error": "提取出的临时音频文件不存在。"})
        return 2

    t0 = time.time()
    emit_progress(20, "正在初始化 MLX Whisper (Apple GPU)…")

    import mlx.core as mx
    import mlx_whisper
    from mlx_whisper.audio import N_FRAMES, N_SAMPLES, log_mel_spectrogram, pad_or_trim
    from mlx_whisper.transcribe import ModelHolder
    import torch
    import tqdm
    import whisperx

    torch.set_num_threads(min(8, max(2, (os.cpu_count() or 4))))
    ensure_nltk_punkt()

    audio, duration_s = load_pcm16_wav(wav_path)
    if duration_s < 0.15 or audio.size == 0:
        emit({"type": "result", "language": "zh", "lines": [], "text": "", "elapsedSeconds": round(time.time() - t0, 1)})
        return 0

    model_path = resolve_mlx_model()
    emit_progress(26, "正在加载 Whisper Large-v3-Turbo 模型…")
    model = ModelHolder.get_model(model_path, mx.float16)

    # Fast 30s language detection on Apple GPU so Mandarin gets Simplified Chinese prompt without biasing English videos.
    mel = log_mel_spectrogram(audio, n_mels=model.dims.n_mels, padding=N_SAMPLES)
    mel_segment = pad_or_trim(mel, N_FRAMES, axis=-2).astype(mx.float16)
    _, probs = model.detect_language(mel_segment)
    detected_lang = max(probs, key=probs.get) if probs else "zh"
    lang = "zh" if detected_lang in ("zh", "yue") else detected_lang
    initial_prompt = (
        "以下是普通话及中英混合内容的清晰口播字幕，请使用简体中文和规范标点符号。"
        if lang == "zh"
        else None
    )

    emit_progress(32, f"正在通过 Apple GPU 转写语音（{lang.upper()}）…")

    original_tqdm = tqdm.tqdm

    class ProgressTqdm(original_tqdm):
        def __init__(self, *t_args, **t_kwargs):
            self._is_asr_frames = t_kwargs.get("unit") == "frames"
            t_kwargs["disable"] = False if self._is_asr_frames else True
            t_kwargs["file"] = open(os.devnull, "w")
            super().__init__(*t_args, **t_kwargs)
            self._last_pct = -1

        def update(self, n=1):
            res = super().update(n)
            if self._is_asr_frames and self.total and self.total > 0:
                frac = min(1.0, max(0.0, self.n / float(self.total)))
                pct = int(round(32 + frac * 42))
                if pct != self._last_pct:
                    self._last_pct = pct
                    emit_progress(pct, f"正在通过 Apple GPU 转写语音 {int(round(frac * 100))}%…")
            return res

    tqdm.tqdm = ProgressTqdm
    try:
        raw = mlx_whisper.transcribe(
            audio,
            path_or_hf_repo=model_path,
            language=lang,
            initial_prompt=initial_prompt,
            condition_on_previous_text=False,
            verbose=False,
        )
    finally:
        tqdm.tqdm = original_tqdm

    segments = [
        {
            "start": round(float(s["start"]), 3),
            "end": round(float(s["end"]), 3),
            "text": str(s.get("text") or "").strip(),
        }
        for s in raw.get("segments", [])
        if str(s.get("text") or "").strip() and float(s.get("end", 0)) > float(s.get("start", 0))
    ]

    if not segments:
        emit({
            "type": "result",
            "language": lang,
            "lines": [],
            "text": "",
            "elapsedSeconds": round(time.time() - t0, 1),
        })
        return 0

    emit_progress(78, "正在加载 WhisperX 逐字时间轴对齐模型…")
    aligned_segments = segments
    try:
        prev_offline = os.environ.get("HF_HUB_OFFLINE")
        try:
            os.environ["HF_HUB_OFFLINE"] = "1"
            align_model, metadata = whisperx.load_align_model(language_code=lang, device="cpu")
        except Exception:
            if prev_offline is None:
                os.environ.pop("HF_HUB_OFFLINE", None)
            else:
                os.environ["HF_HUB_OFFLINE"] = prev_offline
            align_model, metadata = whisperx.load_align_model(language_code=lang, device="cpu")
        finally:
            if prev_offline is None:
                os.environ.pop("HF_HUB_OFFLINE", None)
            else:
                os.environ["HF_HUB_OFFLINE"] = prev_offline
        emit_progress(86, "正在执行毫秒级逐字时间戳对齐…")
        aligned = whisperx.align(
            segments,
            align_model,
            metadata,
            audio,
            device="cpu",
            return_char_alignments=False,
            print_progress=False,
        )
        if aligned and aligned.get("segments"):
            aligned_segments = aligned["segments"]
    except Exception as align_err:
        sys.stderr.write(f"[whisperx-align-fallback] {align_err}\n")

    emit_progress(96, "正在整理逐字稿句段…")
    lines = build_lines_from_segments(aligned_segments, duration_s)
    full_text = "\n".join(item["text"] for item in lines)

    emit({
        "type": "result",
        "language": lang,
        "lines": lines,
        "text": full_text,
        "elapsedSeconds": round(time.time() - t0, 1),
    })
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
    except Exception as exc:
        emit({"type": "error", "error": str(exc)})
        sys.exit(1)
