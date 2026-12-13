import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRadarFilters } from '../../shared/douyin-radar';
import { finishRadar, readRadarPage } from '../native/radar-results';

const now = Date.UTC(2026, 11, 12);
const day = 86_400_000;
const video = (id: string, days: number, likes: number, author = id) => ({
  aweme_id: id, desc: 'AI教程', video: {}, create_time: (now - days * day) / 1000,
  statistics: { digg_count: likes }, author: { nickname: '抖音作者', sec_uid: author },
});

test('radar verifies each video against the three thresholds and preserves unknown follower counts', () => {
  const rows = [
    video('10000000', 1, 2000),
    video('10000001', 7, 1000),
    video('10000002', 3, 2400),
    video('10000003', 3, 900),
    video('10000004', 8, 2200),
    video('10000005', 3, 1200),
    { ...video('10000006', 3, 1800), aweme_type: 68 },
    video('10000001', 7, 1000),
  ];
  const page = readRadarPage({ status_code: 0, data: rows.map(aweme_info => ({ aweme_info })) }, now);
  const counts = { 10000000: 0, 10000001: 10000, 10000002: 10001 };
  const result = finishRadar('AI教程', page, counts, now);
  assert.equal(result.scanned, 6);
  assert.equal(result.unknown, 1);
  assert.deepEqual(result.items.map(item => [item.id, item.followers]), [['10000000', 0], ['10000001', 10000]]);
});

test('radar distinguishes a valid empty page from a challenge or unusable response', () => {
  assert.equal(readRadarPage({ status_code: 0, data: [] }, now).scanned, 0);
  assert.throws(() => readRadarPage({ status_code: 0, search_nil_info: { search_nil_type: 'verify_check' } }, now), /验证/);
  assert.throws(() => readRadarPage({ status_code: 0, has_more: 1, data: [] }, now), /无法读取/);
});

test('radar uses the selected period and inclusive like and follower thresholds', () => {
  const filters = { days: 1, minLikes: 500, maxFollowers: 5000 } as const;
  const rows = [
    video('10000010', 1, 500),
    video('10000011', 2, 900),
    video('10000012', 0.5, 499),
    video('10000013', 0.5, 2000),
  ];
  const page = readRadarPage({ status_code: 0, aweme_list: rows }, now, filters);
  const result = finishRadar('AI教程', page, { 10000010: 5000, 10000013: 5001 }, now, filters);
  assert.deepEqual(result.items.map(item => item.id), ['10000010']);
  assert.equal(result.scanned, 4);
});

test('radar preferences accept zero and reject unsupported dates or invalid counts', () => {
  const valid = { days: 7, minLikes: 0, maxFollowers: 0 };
  assert.deepEqual(parseRadarFilters(valid), valid);
  assert.equal(parseRadarFilters({ ...valid, days: 30 }), undefined);
  assert.equal(parseRadarFilters({ ...valid, minLikes: -1 }), undefined);
  assert.equal(parseRadarFilters({ ...valid, maxFollowers: 3.5 }), undefined);
});
