<div align="center">
  <img src="studio/public/app-icon.svg" width="84" height="84" alt="Creator Logo" />
  <h1>创作家 Creator</h1>
  <p><strong>A local-first macOS video creation workspace</strong></p>
  <p>Video Canvas · Local ASR Transcripts · AI Script Breakdown · Frame-by-Frame Shot Workbench · Storyboard Studio &amp; AI Chat · Douyin Radar</p>
  <p>
    <a href="README.md">简体中文</a> ·
    <a href="#core-features">Core Features</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#keyboard-shortcuts">Shortcuts</a>
  </p>
</div>

---

**创作家 Creator** is a local-first, dark-room video creation studio designed for macOS. It brings **reference video collection, local speech-to-text transcripts, AI script breakdown, frame-by-frame shot analysis, storyboard scripting, and AI-assisted co-writing** into one cohesive workspace.

> Note: The application UI is in **Simplified Chinese**.

![Creator dark workspace](docs/images/canvas-dark.png)

## Core Features

### 1. Video Canvas
- **One-paste multi-platform video import**: Paste share links from Douyin, Xiaohongshu, Bilibili, YouTube, Kuaishou, Weibo, X, etc., and automatically download videos onto your canvas via **Downie 4** on macOS.
- **Local video drag-and-drop**: Drop or pick local MP4 / MOV / WebM / MKV files with a customizable local video storage folder.
- **Fluid arrangement & playback**: Freeform layout, magnetic node connections, grouping, removed-video drafts & recovery, variable playback speed (`0.5x–2x`), timeline hover preview, and a contextual top quick bar.

### 2. Local Speech-to-Text Transcripts (MLX Whisper + WhisperX)
- **One-click transcription**: Click or drag from the `+` connector on any video card to generate a linked transcript card.
- **Offline Apple Silicon acceleration**: Powered by **MLX Whisper (`whisper-large-v3-turbo`) + WhisperX forced word-level alignment** inside `.venv`—audio never leaves your Mac.
- **Bidirectional playback sync**: Live word-level highlighting while playing, in-transcript search with match highlighting, double-click/context seek, jump back to current line, and plain-text or timecoded copy.

### 3. AI Script Breakdown (DeepSeek)
- **9-dimension structured analysis**: Generate a linked breakdown card from any transcript covering Summary, Hook Analysis, Structure, Key Points, Persuasion Tactics, Quotable Lines, Outro CTA, Fill-in-the-Blank Template, and Rewrite Angles.
- **Timestamp backlinks & storyboard handoff**: Click timestamps to jump straight to the source video moment, navigate via section anchors, copy individual quotes or full text, and send directly to the storyboard editor.

### 4. Frame-by-Frame Shot Workbench & Video Breakdown
- **Dedicated frame workbench**: Step frame-by-frame (`←`/`→`, `Shift` for 10 frames), use `J/K/L` shuttle speed controls (`0.25x–2x`), capture frames seamlessly with `S`, navigate frames with `[`/`]`, filter by tags, and undo accidental deletions.
- **Structured shot breakdown table**: Tagged captures automatically flow into the Video Breakdown table (**Design / Animation / Use Case**) with search, tag filters, keyboard-navigable lightbox preview, and one-click Markdown copy/export.

### 5. Storyboard Studio & AI Co-Writer
- **Live spoken-duration estimator**: Real-time word count and pacing estimates at Slow (200 chars/min), Standard (250 chars/min), and Fast (300 chars/min).
- **Templates & side-by-side references**: Built-in script templates, quick cue tags (`【画面】【口播】【字幕】【BGM/音效】`), and a reference drawer to insert script breakdowns or transcripts without leaving the editor.
- **Visual shot cards & DeepSeek AI chat**: Automatic shot-card parsing, Markdown export, and an integrated DeepSeek AI assistant aware of your project context.

### 6. Douyin Topic Radar (Optional)
- Floating radar entry and companion Chrome extension bridge (`studio/radar-chrome`) for tracking trending topics and feeding inspirations directly into your workspace.

### 7. Command Palette & Productivity
- **`⌘K` Global Command Palette**: Search across projects, canvas cards, and **full-text transcripts**, then jump straight to the matching video timestamp.
- **Multi-project sidebar**: Manage multiple projects and video assets locally with zero account requirement.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘K` | Open global search & command palette (projects, cards, transcript lines) |
| `⌘1` / `⌘2` / `⌘3` | Switch between Video Canvas / Video Breakdown / Storyboard |
| `?` | Open keyboard shortcuts guide |
| `Space` | Play / pause active video |
| `←` / `→` (`Shift + ←/→`) | Step 1 frame (or 10 frames with `Shift`) in Shot Workbench |
| `J` / `K` / `L` | Shuttle slower / pause / faster in Shot Workbench |
| `S` | Capture current frame in Shot Workbench |
| `[` / `]` | Previous / next captured frame in Shot Workbench |

---

## Quick Start

### Prerequisites

- **OS**: macOS (Apple Silicon recommended for MLX GPU transcription)
- **Node.js**: Node.js 24 LTS with bundled `npm`
- **Media tools**: `ffmpeg` and `ffprobe` (e.g. `brew install ffmpeg`)
- **Local ASR (recommended)**: `uv` + Python 3.12 (configured automatically in `.venv` via `npm run setup:asr`)
- **Link downloads (optional)**: [Downie 4](https://software.charliemonroe.net/downie/) on macOS
- **AI features (optional)**: DeepSeek API key configured in-app for AI Script Breakdown and Storyboard AI Chat

### Install & Run

From the repository root:

```sh
# 1. Install dependencies
npm ci

# 2. Set up local speech-to-text environment (MLX Whisper + WhisperX)
npm run setup:asr

# 3. Build and launch the macOS desktop app
npm run build
npm start
```

### Development & Tests

```sh
npm run dev          # Electron dev mode with hot reload
npm run dev:browser  # Frontend-only browser dev mode
npm test             # Run unit tests
npm run test:e2e     # Run end-to-end smoke checks
```

---

## Tech Stack & Layout

- **Desktop & Frontend**: Electron 44 · React 19 · TypeScript · Vite 8 · React Flow (`@xyflow/react`) · TipTap · CodeMirror 6 · Lucide Icons
- **Media & Local AI**: FFmpeg / ffprobe · MLX Whisper (`whisper-large-v3-turbo`) · WhisperX · Downie 4 bridge · DeepSeek API

```text
.
├── package.json              Root scripts and dependencies
├── studio/
│   ├── src/                  UI, canvas, shot workbench, breakdown & storyboard modules
│   ├── native/               Local HTTP service, ASR runner, Downie bridge & storage
│   ├── public/               App icon & static assets (app-icon.svg / favicon.svg)
│   ├── desktop-assets/       macOS desktop icon assets
│   ├── radar-chrome/         Douyin Topic Radar Chrome extension bridge
│   ├── scripts/              Launch, build, and verification scripts
│   └── tests/                Unit test suite
├── electron/                 Electron main process & local media support
├── shared/                   Shared TypeScript types
└── docs/                     Guides, design docs, and screenshots
```

> Note: Some internal identifiers and file extensions retain `field` / `.field.json` for data compatibility. The product name is **创作家 Creator**.

---

## Privacy & Local Storage

- **Local-first**: Projects, videos, captured frames, transcripts, and storyboards stay on your machine—no account or forced cloud sync.
- **Opt-in network calls**: External requests occur only when you trigger link downloads (Downie 4) or AI features (DeepSeek API).
- **Backups**: Local storage is not an off-site backup; back up your workspace folder or export key scripts regularly.

## License

Project source code is licensed under the [MIT License](LICENSE). Bundled third-party fonts follow the SIL Open Font License (OFL), and other dependencies remain under their respective licenses. See [THIRD_PARTY_NOTICES.txt](studio/THIRD_PARTY_NOTICES.txt) and [ASSETS.md](docs/ASSETS.md).
