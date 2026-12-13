import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeepSeekChatService, buildChatMessages } from '../native/deepseek-chat';
import type { AiChatStreamEvent } from '../native/contracts';
import {
  collectProjectContextSources,
  createChatSession,
  deriveSessionTitle,
  formatChatElapsed,
  formatChatMeta,
  loadAiChatState,
  saveAiChatState,
} from '../src/ai-chat';
import { createBoard } from '../src/storage';
import { createNode } from '../src/board-utils';

test('DeepSeekChatService streams reasoning, content, and usage over SSE', async () => {
  const service = new DeepSeekChatService();
  const events: AiChatStreamEvent[] = [];
  const sseChunks = [
    'data: {"choices":[{"delta":{"reasoning_content":"先看"}}]}\n\n',
    'data: {"choices":[{"delta":{"reasoning_content":"开头"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"可以把第一句改成"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"更抓人的反问。"}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":320,"completion_tokens":45,"completion_tokens_details":{"reasoning_tokens":18}}}\n\n',
    'data: [DONE]\n\n',
  ];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of sseChunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });

  const result = await service.send(
    'test-key',
    {
      requestId: 'req-1',
      boardTitle: '口播测试',
      script: '我上面的字幕\n都是 AI 帮我剪辑的',
      messages: [{ role: 'user', content: '帮我改下开头' }],
    },
    event => events.push(event),
    async (url, init) => {
      assert.equal(url, 'https://api.deepseek.com/chat/completions');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-key');
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, 'deepseek-v4-pro');
      assert.equal(body.stream, true);
      assert.deepEqual(body.thinking, { type: 'enabled' });
      assert.match(body.messages[0].content, /口播测试/);
      assert.match(body.messages[0].content, /我上面的字幕/);
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
    },
  );

  assert.equal(result.reasoning, '先看开头');
  assert.equal(result.content, '可以把第一句改成更抓人的反问。');
  assert.deepEqual(result.usage, { promptTokens: 320, completionTokens: 45, reasoningTokens: 18 });
  assert.equal(events.filter(e => e.type === 'reasoning').length, 2);
  assert.equal(events.filter(e => e.type === 'content').length, 2);
  assert.equal(events.at(-1)?.type, 'done');
});

test('DeepSeekChatService handles JSON fallback, missing key, and HTTP errors', async () => {
  const service = new DeepSeekChatService();
  await assert.rejects(
    service.send('', { requestId: 'req-empty', messages: [{ role: 'user', content: 'hi' }] }),
    /保存 DeepSeek API 密钥/,
  );

  await assert.rejects(
    service.send(
      'bad-key',
      { requestId: 'req-401', messages: [{ role: 'user', content: 'hi' }] },
      undefined,
      async () => new Response('unauthorized', { status: 401 }),
    ),
    /密钥无效/,
  );

  const jsonResult = await service.send(
    'ok-key',
    { requestId: 'req-json', messages: [{ role: 'user', content: '你好' }] },
    undefined,
    async () => Response.json({
      choices: [{ message: { reasoning_content: '思考', content: '你好！' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
  );
  assert.equal(jsonResult.content, '你好！');
  assert.equal(jsonResult.reasoning, '思考');
  assert.deepEqual(jsonResult.usage, { promptTokens: 10, completionTokens: 5, reasoningTokens: undefined });
});

test('buildChatMessages includes optional attachments cleanly', () => {
  const msgs = buildChatMessages({
    boardTitle: '产品思考',
    script: '',
    attachments: [{ title: '参考视频', kind: '逐字稿', text: '这是逐字稿内容' }],
    messages: [{ role: 'user', content: '提炼三个观点' }],
  });
  assert.equal(msgs.length, 2);
  assert.match(msgs[0].content, /\[参考素材 1 · 逐字稿\] 参考视频/);
  assert.match(msgs[0].content, /这是逐字稿内容/);
});

test('ai-chat helpers persist sessions, format metadata, and collect board context', () => {
  assert.equal(deriveSessionTitle('  帮我改写开头三秒钩子\n第二行'), '帮我改写开头三秒钩子');
  assert.equal(formatChatElapsed(81_000), '01:21');
  assert.equal(
    formatChatMeta(81_000, { promptTokens: 24018, completionTokens: 2922, reasoningTokens: 1914 }),
    '耗时 01:21 · in 24018 · out 2922 · reasoning 1914',
  );

  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
  };
  const session = createChatSession('2026-12-10T00:00:00.000Z', 's1');
  session.title = '测试会话';
  session.messages.push({
    id: 'm1',
    role: 'assistant',
    content: '部分内容',
    createdAt: '2026-12-10T00:00:01.000Z',
    status: 'streaming',
  });
  saveAiChatState('board-1', { activeSessionId: 's1', sessions: [session] }, mockStorage);
  const loaded = loadAiChatState('board-1', mockStorage);
  assert.equal(loaded.activeSessionId, 's1');
  assert.equal(loaded.sessions[0]?.title, '测试会话');
  // In-flight streaming status from a previous session reloads safely as aborted.
  assert.equal(loaded.sessions[0]?.messages[0]?.status, 'aborted');

  const board = createBoard('blank');
  const note = createNode('note');
  note.data.title = '灵感笔记';
  note.data.body = '用反常识做开场';
  board.nodes = [note];
  const sources = collectProjectContextSources(board);
  assert.equal(sources.length, 1);
  assert.equal(sources[0]?.title, '灵感笔记');
  assert.equal(sources[0]?.kind, '笔记');
});
