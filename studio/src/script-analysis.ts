import type { CardData } from './model';

export const ANALYSIS_FOCUS_LIMIT = 500;
export const ANALYSIS_INPUT_LIMIT = 200_000;

export interface ScriptAnalysisInput {
  title: string;
  focus: string;
  lines: { text: string; time?: number }[];
}

interface Evidence {
  text: string;
  time?: number;
}

export interface ScriptAnalysis {
  summary: string;
  hook: { quote: string; technique: string; evidence?: Evidence };
  structure: { stage: string; summary: string; transition: string; evidence?: Evidence }[];
  core_points: string[];
  proof_methods: { method: string; evidence?: Evidence }[];
  golden_lines: string[];
  cta: string;
  script_template: string;
  rewrite_ideas: { title: string; angle: string }[];
}

export function isScriptAnalysisCard(data: Pick<CardData, 'scriptAnalysis' | 'scriptAnalysisTask'>): boolean {
  return Boolean(data.scriptAnalysis || data.scriptAnalysisTask);
}

export function scriptAnalysisLines(data: Pick<CardData, 'transcript' | 'body'>): ScriptAnalysisInput['lines'] {
  const timed = data.transcript?.filter(line => line.text.trim());
  if (timed?.length) return timed.map(line => ({ text: line.text, time: line.start }));
  return data.body.split(/\r?\n/).filter(text => text.trim()).map(text => ({ text }));
}

function invalid(): never {
  throw new Error('DeepSeek 返回的拆解不完整或格式不正确，请重新尝试。');
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function string(value: unknown, { optional = false, limit = 2_000 } = {}): string {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0') || (!optional && !value.trim())) invalid();
  return value;
}

function list<T>(value: unknown, max: number, parse: (item: unknown, index: number) => T, min = 0): T[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid();
  return value.map(parse);
}

function evidence(value: unknown): Evidence | undefined {
  if (value === undefined) return;
  const source = record(value);
  const text = string(source.text, { limit: 20_000 });
  if (source.time === undefined) return { text };
  if (typeof source.time !== 'number' || !Number.isFinite(source.time) || source.time < 0 || source.time > 604_800) invalid();
  return { text, time: source.time };
}

/** Validate both fresh analysis and saved or imported cards. */
export function parseScriptAnalysis(value: unknown): ScriptAnalysis {
  const raw = record(value);
  const hook = record(raw.hook);
  return {
    summary: string(raw.summary),
    hook: { quote: string(hook.quote, { optional: true }), technique: string(hook.technique), evidence: evidence(hook.evidence) },
    structure: list(raw.structure, 7, item => {
      const stage = record(item);
      return {
        stage: string(stage.stage),
        summary: string(stage.summary),
        transition: string(stage.transition, { optional: true }),
        evidence: evidence(stage.evidence),
      };
    }, 1),
    core_points: list(raw.core_points, 5, item => string(item)),
    proof_methods: list(raw.proof_methods, 4, item => {
      const proof = record(item);
      return { method: string(proof.method), evidence: evidence(proof.evidence) };
    }),
    golden_lines: list(raw.golden_lines, 3, item => string(item)),
    cta: string(raw.cta),
    script_template: string(raw.script_template, { limit: 8_000 }),
    rewrite_ideas: list(raw.rewrite_ideas, 3, item => {
      const idea = record(item);
      return { title: string(idea.title), angle: string(idea.angle) };
    }, 2),
  };
}

const comparableQuote = (text: string) => text.normalize('NFKC').replace(/[\s\p{P}]/gu, '');

/** Match the returned opening quote to a timestamp locally. This leaves the model's wording intact. */
export function resolveScriptAnalysis(value: unknown, lines: ScriptAnalysisInput['lines']): ScriptAnalysis {
  const raw = record(value);
  const hook = record(raw.hook);
  const quote = string(hook.quote, { optional: true });
  const comparable = comparableQuote(quote);
  const normalizedLines = lines.map(line => comparableQuote(line.text));
  const offset = comparable && quote.trim() !== '无' ? normalizedLines.join('').indexOf(comparable) : -1;
  let end = 0;
  const source = offset >= 0 ? lines.find((_, index) => {
    end += normalizedLines[index].length;
    return end > offset;
  }) : undefined;

  return parseScriptAnalysis({
    ...raw,
    hook: { quote, technique: hook.technique, evidence: source ? { text: quote, time: source.time } : undefined },
    structure: list(raw.structure, 7, item => {
      const { stage, summary, transition } = record(item);
      return { stage, summary, transition };
    }, 3),
    proof_methods: list(raw.proof_methods, 4, method => ({ method })),
  });
}

export function scriptAnalysisMarkdown(result: ScriptAnalysis): string {
  const text = (heading: string, body: string) => `### ${heading}\n\n${body}`;
  const items = (values: string[]) => values.length ? values.map(value => `- ${value}`).join('\n') : '无';
  return [
    text('一句话总结', result.summary),
    text('开头拆解', [result.hook.quote && `「${result.hook.quote}」`, result.hook.technique].filter(Boolean).join('\n\n')),
    text('文案结构', items(result.structure.map(stage => [`**${stage.stage}** ${stage.summary}`, stage.transition].filter(Boolean).join(' ')))),
    text('核心要点', items(result.core_points)),
    text('说服方式', items(result.proof_methods.map(proof => proof.method))),
    text('可借鉴金句', items(result.golden_lines)),
    text('结尾与引导', result.cta),
    text('填空脚本', result.script_template),
    text('改写方向', items(result.rewrite_ideas.map(idea => `**${idea.title}** ${idea.angle}`))),
  ].join('\n\n');
}
