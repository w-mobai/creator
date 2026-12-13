/**
 * Turns the checks from `detectTools` into sentences a person can act on.
 * It does not look for programs or install them.
 */
export interface ToolCheckLike { name: string; ok: boolean }

/** importMedia probes and draws frames with these. Checked before that call so a missing binary is not a process error. */
export const IMPORT_MEDIA_GATES = ['FFmpeg', 'ffprobe'] as const;

const REMEDY: Record<string, { item: string; how: string }> = {
  FFmpeg: {
    item: 'FFmpeg',
    how: '请先在 Mac 上安装 FFmpeg（例如 brew install ffmpeg），或在「本机工具」填上 FFmpeg 的位置并保存。',
  },
  ffprobe: {
    item: 'ffprobe',
    how: '请先在 Mac 上安装 ffprobe（随 FFmpeg 一同安装），或在「本机工具」填上 ffprobe 的位置并保存。',
  },
};

const GAP_ITEM = /缺 (?:FFmpeg|ffprobe)。/;

/** The sentence under a failed check in 本机工具. Unknown names have no sentence. */
export function toolRemedy(name: string): string | undefined {
  return REMEDY[name]?.how;
}

/** Person-facing name for a detectTools check. Unknown names stay as reported. */
export function toolCheckLabel(name: string): string {
  return REMEDY[name]?.item ?? name;
}

/** One sentence per failed check, in `names` order. Passed checks and unknown names are left out. */
export function missingToolSentences(checks: readonly ToolCheckLike[], names: readonly string[]): string[] {
  const failed = new Set(checks.filter(check => !check.ok).map(check => check.name));
  return names.flatMap(name => {
    if (!failed.has(name)) return [];
    const remedy = REMEDY[name];
    return remedy ? [`缺 ${remedy.item}。${remedy.how}`] : [];
  });
}

/** Null when every named check passed or was not reported. Technical check details are not copied in. */
export function missingToolsMessage(checks: readonly ToolCheckLike[], names: readonly string[]): string | null {
  const sentences = missingToolSentences(checks, names);
  return sentences.length ? sentences.join('') : null;
}

export function isToolGapMessage(message: string): boolean {
  return GAP_ITEM.test(message);
}
