import type { Board, BreakdownFrame, VideoBreakdownRow } from './model';

export type BreakdownViewRow = VideoBreakdownRow & { key: string };

export function newBreakdownRow(id: string): VideoBreakdownRow {
  return { id, frames: [], label: '', design: '', animation: '', context: '' };
}

/** Build linked collections from live captures so tags never need a second stored copy of the picture. */
export function videoBreakdownRows(board: Board): BreakdownViewRow[] {
  const saved = board.videoBreakdown ?? [];
  const manual = saved.filter(row => !row.captureTag);
  const attached = new Set(manual.flatMap(row => row.frames.map(frame => frame.mediaId)));
  const byTag = new Map<string, BreakdownFrame[]>();

  for (const node of board.nodes) {
    for (const frame of node.data.frameCaptures ?? []) {
      const tag = frame.tag?.trim();
      if (!tag || attached.has(frame.mediaId)) continue;
      attached.add(frame.mediaId);
      const frames = byTag.get(tag) ?? [];
      frames.push(frame);
      byTag.set(tag, frames);
    }
  }

  const rows = manual.map(row => ({ ...row, key: `row:${row.id}` }));
  for (const row of saved) {
    if (!row.captureTag) continue;
    const frames = byTag.get(row.captureTag) ?? [];
    byTag.delete(row.captureTag);
    if (frames.length || row.label || row.design || row.animation || row.context) {
      rows.push({ ...row, key: `tag:${row.captureTag}`, frames });
    }
  }
  for (const [captureTag, frames] of byTag) {
    rows.push({ ...newBreakdownRow(''), key: `tag:${captureTag}`, captureTag, frames });
  }
  return rows;
}

const escapeCell = (value: string) => value.trim().replace(/\r?\n/g, '<br />').replace(/\|/g, '\\|') || '—';

/** Export breakdown rows as a clean Markdown table ready for Notion / Obsidian / docs. */
export function videoBreakdownMarkdown(boardTitle: string, rows: readonly BreakdownViewRow[]): string {
  const title = boardTitle.trim() || '未命名项目';
  const lines = [
    `# ${title} · 镜头分析`,
    '',
    '| 序号 | 标签 | 镜头来源 | 设计 | 动画 | 使用场景 |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  rows.forEach((row, index) => {
    const tags = [...new Set(row.frames.map(frame => frame.tag?.trim()).filter(Boolean))];
    const tagText = tags.length ? tags.join('、') : (row.captureTag || row.label || '未分类');
    const sources = row.frames.length
      ? row.frames.map(f => `${f.sourceTitle} (${f.timecode})`).join('；')
      : '无截帧';
    lines.push(
      `| ${index + 1} | ${escapeCell(tagText)} | ${escapeCell(sources)} | ${escapeCell(row.design)} | ${escapeCell(row.animation)} | ${escapeCell(row.context)} |`,
    );
  });
  return lines.join('\n');
}
