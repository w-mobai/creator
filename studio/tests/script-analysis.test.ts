import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeWithDeepSeek } from '../native/deepseek-analysis';
import { createBoard, validateBoard } from '../src/storage';
import { scriptAnalysisLines, scriptAnalysisMarkdown } from '../src/script-analysis';

const input = {
  title: '窗边打光',
  focus: '分享手机拍摄方法',
  lines: [
    { text: '先别买灯，往窗边挪半步。', time: 3 },
    { text: '我在同一位置拍两次。', time: 8 },
    { text: '第二次把脸转向窗户。', time: 12 },
  ],
};
const result = {
  summary: '教在家拍视频的人用窗光改善脸部光线。',
  hook: { quote: '先别买灯，往窗边挪半步。', technique: '用挪一步替代购买设备。' },
  structure: [
    { stage: '给结果', summary: '告诉观众挪到窗边试一试。', transition: '用两次拍摄展示区别。' },
    { stage: '做对比', summary: '交代在同一位置拍两次。', transition: '给第二次拍摄的调整。' },
    { stage: '给动作', summary: '转向窗户再拍一次。', transition: '' },
  ],
  core_points: ['调整脸与窗户的角度。'],
  proof_methods: ['在同一位置做拍摄对比。'],
  golden_lines: ['先别买灯，往窗边挪半步。', '我在同一位置拍两次。'],
  cta: '无',
  script_template: '先别急着【花钱办法】，试试【马上能做的动作】。',
  rewrite_ideas: [
    { title: '阴天的窗光怎么用', angle: '你可以在阴天拍一组朝向对比。' },
    { title: '深夜口播怎么补光', angle: '你可以试一下台灯的三个摆放位置。' },
  ],
};

test('DeepSeek uses the supplied nine-field prompt, with the opening timestamp matched locally', async () => {
  const analysis = await analyzeWithDeepSeek('test-only-key', input, async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer test-only-key');
    const request = JSON.parse(String(options?.body));
    assert.equal(request.model, 'deepseek-v4-pro');
    assert.deepEqual(request.thinking, { type: 'enabled' });
    assert.equal(request.reasoning_effort, 'high');
    assert.deepEqual(request.response_format, { type: 'json_object' });
    const prompt = request.messages[0].content as string;
    assert.match(prompt, /^你是一位专注短视频爆款文案拆解的资深编导。/);
    assert.match(prompt, /structure 按文案先后顺序拆成 3 到 7 段，不要漏掉中间转折。/);
    const example = JSON.parse(prompt.slice(prompt.indexOf('{'), prompt.lastIndexOf('}') + 1));
    assert.deepEqual(Object.keys(example), Object.keys(result));
    assert.equal(typeof example.proof_methods[0], 'string');
    assert.deepEqual(JSON.parse(request.messages[1].content), {
      标题: input.title,
      逐字稿: input.lines.map(line => line.text).join('\n'),
      我的定位: input.focus,
    });
    return Response.json({ choices: [{ finish_reason: 'stop', message: {
      content: JSON.stringify(result),
      reasoning_content: '模拟返回的思考内容',
    } }] });
  });
  assert.equal(analysis.hook.evidence?.time, 3);
  assert.equal(analysis.hook.quote, result.hook.quote);
  assert.equal(analysis.proof_methods[0].method, result.proof_methods[0]);
  assert.equal(analysis.proof_methods[0].evidence, undefined);
  assert.equal(analysis.structure[1].evidence, undefined);
  assert.deepEqual(analysis.golden_lines, result.golden_lines);
  assert.match(scriptAnalysisMarkdown(analysis), /### 填空脚本/);

  const board = createBoard('blank');
  board.nodes.push({ id: 'analysis', type: 'card', position: { x: 10, y: 10 }, data: {
    kind: 'note', title: '文案拆解', body: scriptAnalysisMarkdown(analysis), scriptAnalysis: analysis,
  } });
  assert.deepEqual(validateBoard(JSON.parse(JSON.stringify(board))).nodes[0].data.scriptAnalysis, analysis);
});

test('empty, malformed and unauthorized API responses do not produce a result', async () => {
  await assert.rejects(analyzeWithDeepSeek('test-only-key', input, async () => new Response('private upstream text', { status: 401 })), {
    message: 'DeepSeek 密钥无效，请在设置中更新后重试。',
  });
  await assert.rejects(analyzeWithDeepSeek('test-only-key', input, async () => Response.json({
    choices: [{ message: { content: ' ' } }],
  })), /没有返回拆解内容/);
  await assert.rejects(analyzeWithDeepSeek('test-only-key', input, async () => Response.json({
    choices: [{ message: { content: '{}' } }],
  })), /拆解不完整或格式不正确/);
  assert.deepEqual(scriptAnalysisLines({ body: '第一行\n\n第二行' }), [{ text: '第一行' }, { text: '第二行' }]);
});
