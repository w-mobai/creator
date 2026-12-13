import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import manifest from '../radar-chrome/manifest.json';
import { searchInBrowser } from '../native/radar-browser-bridge';

const extensionId = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)
  .replace(/./g, digit => String.fromCharCode(97 + parseInt(digit, 16)));
const headers = { Origin: 'chrome-extension://' + extensionId, 'X-Creator-Radar': '1' };

test('the browser radar bridge accepts one result after its extension claims the local search', async () => {
  const result = { state: 'ok', rows: [] };
  let connected = 0;
  const answer = await searchInBrowser('Default', 'AI教程', 7, new AbortController().signal, async url => {
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(url + '/job', { method: 'POST' })).status, 404);
    assert.equal((await fetch(url + '/result', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(result),
    })).status, 404);
    const claim = await fetch(url + '/job', { method: 'POST', headers });
    assert.deepEqual(await claim.json(), { keyword: 'AI教程', days: 7 });
    assert.equal(connected, 1);
    assert.equal((await fetch(url + '/job', { method: 'POST', headers })).status, 404);
    assert.equal((await fetch(url + '/result', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(result),
    })).status, 204);
  }, () => { connected++; });
  assert.deepEqual(answer, result);
});

test('cancelling browser radar stops accepting results', async () => {
  const controller = new AbortController();
  let url: string | undefined;
  await assert.rejects(searchInBrowser('Default', 'AI', 7, controller.signal, async opened => {
    url = opened;
    controller.abort();
  }, () => {}), /已取消/);
  assert.ok(url);
  await assert.rejects(fetch(url));
});

test('each Chrome profile reuses only its own radar tab after switching accounts', async () => {
  const opened: string[] = [];
  const nextLinks = new Map<string, Promise<string>>();
  const result = { state: 'ok', rows: [] };
  const submit = (url: string) => fetch(url + '/result', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(result),
  });
  const start = (profile: string) => searchInBrowser(profile, 'AI', 7, AbortSignal.timeout(4000), async url => {
    opened.push(profile);
    const job = await fetch(url + '/job', { method: 'POST', headers });
    const next = new URL(job.headers.get('X-Creator-Radar-Next')!, url);
    assert.match(next.pathname, /^\/creator-radar\/[a-f0-9]{40}\/next$/);
    assert.equal((await fetch(next, { method: 'POST' })).status, 404);
    // Only one waiting request is allowed. Wait for the duplicate to be
    // rejected so the first result cannot race the registration.
    const polls = [0, 1].map(() => fetch(next, { method: 'POST', headers }));
    assert.equal((await Promise.race(polls)).status, 409);
    nextLinks.set(profile, Promise.all(polls).then(responses => responses.find(r => r.ok)!.text()));
    await submit(url);
  }, () => {});
  const profiles = ['Default', 'Profile 5'];
  for (const profile of profiles) assert.deepEqual(await start(profile), result);
  assert.deepEqual(opened, profiles);
  for (const profile of profiles) {
    const keyword = profile === 'Default' ? '豆包' : 'AI教程';
    const second = searchInBrowser(profile, keyword, 1, AbortSignal.timeout(4000), async () => { opened.push(profile); }, () => {});
    const link = await nextLinks.get(profile)!;
    const job = await fetch(link + '/job', { method: 'POST', headers });
    assert.deepEqual(await job.json(), { keyword, days: 1 });
    assert.equal((await submit(link)).status, 204);
    assert.deepEqual(await second, result);
  }
  assert.deepEqual(opened, profiles);
});
