import { timecode } from './model';

export interface ScriptStats {
  totalChars: number;
  spokenChars: number;
  paragraphs: number;
  estimatedSeconds: number;
}

export interface StoryboardShot {
  index: number;
  heading: string;
  visual: string;
  spoken: string;
  subtitle: string;
  audio: string;
  raw: string;
  estimatedSeconds: number;
}

export interface ScriptTemplate {
  id: string;
  name: string;
  desc: string;
  content: string;
}

export const SPEECH_PACES = [
  { id: 'slow', label: '舒缓', cpm: 200 },
  { id: 'normal', label: '标准', cpm: 250 },
  { id: 'fast', label: '快节奏', cpm: 300 },
] as const;

export type SpeechPaceId = typeof SPEECH_PACES[number]['id'];

export const SCRIPT_SNIPPETS = [
  { label: '【画面】', insert: '【画面】' },
  { label: '【口播】', insert: '【口播】' },
  { label: '【字幕】', insert: '【字幕】' },
  { label: '【BGM/音效】', insert: '【BGM/音效】' },
  { label: '新镜头分隔', insert: '\n\n## 镜头 \n【画面】\n【口播】\n' },
] as const;

export const SCRIPT_TEMPLATES: readonly ScriptTemplate[] = [
  {
    id: 'short-viral',
    name: '爆款短视频（30–60s）',
    desc: '黄金3秒钩子 → 痛点对比 → 干货动作 → 结尾引导',
    content: `## 镜头 1 · 黄金 3 秒钩子
【画面】近景特写，直接抛出反常识结果或前后对比画面
【口播】先别急着……，其实只要做对这一步就能直接搞定。
【字幕】醒目关键词放大弹出

## 镜头 2 · 痛点共鸣
【画面】演示常见错误做法的翻车过程
【口播】很多人一开始都会遇到这个问题：……

## 镜头 3 · 核心方法演示
【画面】中景 + 局部操作特写，节奏明快，配合转场音效
【口播】真正高效的做法分三步：第一……第二……第三……
【BGM/音效】轻快节奏鼓点切入

## 镜头 4 · 结果验证与引导
【画面】最终成品对比展示
【口播】你看前后差别是不是立竿见影？收藏这条视频，下次拍之前对照着做就行。`,
  },
  {
    id: 'tutorial',
    name: '干货教程（1–3min）',
    desc: '成品预览 → 工具准备 → 分步实操 → 避坑总结',
    content: `## 镜头 1 · 成品预览
【画面】先展示最终完成效果，给足观看理由
【口播】今天用 2 分钟带你完整走一遍……，新手也能直接照抄。

## 镜头 2 · 步骤一：准备工作
【画面】录屏或桌面俯拍展示初始状态
【口播】第一步，先把……准备好。

## 镜头 3 · 步骤二：关键实操
【画面】放大关键参数与操作细节，加箭头标注
【口播】这里最关键的是……，注意不要漏掉这个细节。

## 镜头 4 · 避坑与总结
【画面】回到人物口播，屏幕右侧列 3 条要点卡片
【口播】最后总结三个最容易踩的坑……觉得有用记得点赞关注。`,
  },
  {
    id: 'story',
    name: '故事叙事 / Vlog',
    desc: '悬念开场 → 冲突升级 → 转折瞬间 → 情绪收尾',
    content: `## 镜头 1 · 悬念开场
【画面】环境空镜切入主角背影，留白 1 秒自然环境音
【口播】如果回到三天前，我绝对不会相信这件事真的会发生。
【BGM/音效】低频氛围铺底

## 镜头 2 · 冲突与转折
【画面】手持跟拍，快切 3 个细节特写表现紧张感
【口播】事情一开始并不顺利……直到我发现……

## 镜头 3 · 情绪升华与收尾
【画面】暖光慢动作镜头，镜头缓缓拉远
【口播】回头看，真正让我有收获的并不是结果，而是……。`,
  },
];

/** Count CJK characters + Latin/numeric words for realistic speech length estimation. */
export function countSpokenUnits(text: string): number {
  const cleaned = text
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/【(?:画面|字幕|BGM\/音效|音效|BGM|景别|转场)】[^\n]*/g, '')
    .replace(/【口播】/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .trim();
  if (!cleaned) return 0;
  const cjk = (cleaned.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length;
  const latinWords = (cleaned.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[a-zA-Z0-9]+/g) ?? []).length;
  return cjk + latinWords * 1.5;
}

export function estimateScriptStats(script: string, cpm = 250): ScriptStats {
  const trimmed = script.trim();
  if (!trimmed) {
    return { totalChars: 0, spokenChars: 0, paragraphs: 0, estimatedSeconds: 0 };
  }
  const totalChars = trimmed.replace(/\s+/g, '').length;
  const spokenUnits = countSpokenUnits(trimmed);
  const spokenChars = Math.round(spokenUnits);
  const paragraphs = trimmed.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).length;
  const rate = Math.max(100, cpm);
  const estimatedSeconds = spokenUnits > 0 ? Math.max(1, Math.round((spokenUnits / rate) * 60)) : 0;
  return { totalChars, spokenChars, paragraphs, estimatedSeconds };
}

/** Parse a freeform or tagged script into structured storyboard shots. */
export function parseStoryboardShots(script: string, cpm = 250): StoryboardShot[] {
  const trimmed = script.trim();
  if (!trimmed) return [];

  const blocks = trimmed
    .split(/\n\s*\n+/)
    .map(b => b.trim())
    .filter(Boolean);

  const rate = Math.max(100, cpm);

  return blocks.map((block, idx) => {
    const lines = block.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let heading = '';
    const visual: string[] = [];
    const spoken: string[] = [];
    const subtitle: string[] = [];
    const audio: string[] = [];
    const plain: string[] = [];

    for (const line of lines) {
      const headingMatch = /^#{1,6}\s+(.+)$/.exec(line);
      if (headingMatch && !heading) {
        heading = headingMatch[1].trim();
        continue;
      }
      const tagMatch = /^【([^】]+)】\s*(.*)$/.exec(line);
      if (tagMatch) {
        const tag = tagMatch[1].trim();
        const body = tagMatch[2].trim();
        if (/画面|景别|运镜|转场/.test(tag)) visual.push(body || line);
        else if (/口播|旁白|台词|解说/.test(tag)) spoken.push(body);
        else if (/字幕|花字/.test(tag)) subtitle.push(body);
        else if (/BGM|音效|音乐|配乐/i.test(tag)) audio.push(body);
        else plain.push(line);
      } else {
        plain.push(line);
      }
    }

    const spokenText = (spoken.length ? spoken : plain).join('\n').trim();
    const units = countSpokenUnits(spokenText);
    const estimatedSeconds = units > 0 ? Math.max(2, Math.round((units / rate) * 60)) : 3;

    return {
      index: idx + 1,
      heading: heading || `镜头 ${idx + 1}`,
      visual: visual.join('\n').trim(),
      spoken: spokenText,
      subtitle: subtitle.join('\n').trim(),
      audio: audio.join('\n').trim(),
      raw: block,
      estimatedSeconds,
    };
  });
}

const escapeMd = (v: string) => v.trim().replace(/\r?\n/g, '<br />').replace(/\|/g, '\\|') || '—';

export function storyboardShotsMarkdown(boardTitle: string, shots: readonly StoryboardShot[]): string {
  const title = boardTitle.trim() || '未命名项目';
  const totalSec = shots.reduce((acc, s) => acc + s.estimatedSeconds, 0);
  const lines = [
    `# ${title} · 分镜头脚本（约 ${timecode(totalSec)}）`,
    '',
    '| 镜号 | 镜头名称 | 预计时长 | 画面 / 景别 | 口播 / 台词 | 字幕 / 音效 |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const shot of shots) {
    const extra = [shot.subtitle ? `字幕：${shot.subtitle}` : '', shot.audio ? `音效：${shot.audio}` : ''].filter(Boolean).join('\n');
    lines.push(
      `| #${shot.index} | ${escapeMd(shot.heading)} | ~${shot.estimatedSeconds}s | ${escapeMd(shot.visual)} | ${escapeMd(shot.spoken)} | ${escapeMd(extra)} |`,
    );
  }
  return lines.join('\n');
}
