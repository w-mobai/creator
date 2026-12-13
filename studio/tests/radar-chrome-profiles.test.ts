import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readRadarProfiles } from '../native/radar-chrome-profiles';

test('Chrome profile list returns only names and safe existing profile IDs, including duplicate names', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'radar-profiles-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ['Default', 'Profile 2', 'Profile 3', 'Guest Profile', 'System Profile']) {
    await mkdir(path.join(root, dir));
  }
  const cache = {
    'Profile 2': { name: '创作', user_name: 'private@example.com' },
    Default: { name: '创作', gaia_id: 'private' },
    'Profile 3': { name: '隐藏', is_omitted: true },
    'Profile 9': { name: '已移除' },
    'Guest Profile': { name: '访客' },
    'System Profile': { name: '系统' },
    '..': { name: '其他目录' },
    '--profile-directory=Default': { name: '无效' },
  };
  await writeFile(path.join(root, 'Local State'), JSON.stringify({ profile: { info_cache: cache } }));
  assert.deepEqual(await readRadarProfiles(root), [{ id: 'Default', name: '创作' }, { id: 'Profile 2', name: '创作' }]);
});
