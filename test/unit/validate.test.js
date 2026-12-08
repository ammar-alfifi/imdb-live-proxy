import test from 'node:test';
import assert from 'node:assert/strict';
import { isId, parseSeason, parseEpisode, parseIdList } from '../../src/http/validate.js';

test('isId: يقبل tt و5..10 أرقام فقط', () => {
  assert.equal(isId('tt0111161'), true);
  assert.equal(isId('tt12345'), true);
  assert.equal(isId('tt1234567890'), true);
  assert.equal(isId('tt1234'), false);
  assert.equal(isId('tt12345678901'), false);
  assert.equal(isId('nm0000123'), false);
  assert.equal(isId('tt0111161x'), false);
  assert.equal(isId(null), false);
});

test('parseSeason: 0..99 فقط', () => {
  assert.equal(parseSeason('0'), 0);
  assert.equal(parseSeason('1'), 1);
  assert.equal(parseSeason('99'), 99);
  assert.equal(parseSeason('100'), null);
  assert.equal(parseSeason('-1'), null);
  assert.equal(parseSeason('01'), 1);
  assert.equal(parseSeason('abc'), null);
  assert.equal(parseSeason(3), null);
});

test('parseEpisode: 0..9999 فقط', () => {
  assert.equal(parseEpisode('0'), 0);
  assert.equal(parseEpisode('9999'), 9999);
  assert.equal(parseEpisode('10000'), null);
  assert.equal(parseEpisode('x'), null);
  assert.equal(parseEpisode('1.5'), null);
});

test('parseIdList: إزالة التكرار + الحد + رفض غير الصالح', () => {
  assert.deepEqual(parseIdList('tt0111161,tt0068646,tt0111161'), { ok: true, ids: ['tt0111161', 'tt0068646'] });
  assert.equal(parseIdList(null).error, 'missing_ids');
  assert.equal(parseIdList('  ,  ').error, 'missing_ids');
  assert.equal(parseIdList('tt0111161,bogus').error, 'invalid_id');
  assert.equal(parseIdList('tt0111161,tt0068646', { max: 1 }).error, 'too_many_ids');
});
