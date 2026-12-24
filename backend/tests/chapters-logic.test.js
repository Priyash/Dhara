import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeChapters, normalizeSeasonChapters, MAX_CHAPTERS } from '../src/routes/content.helpers.js'

test('normalizeChapters sorts, trims and keeps one chapter per start', () => {
  const out = normalizeChapters([
    { title: '  The ledger ', startSecs: 324 },
    { title: 'Monsoon', startSecs: 0 },
    { title: 'Duplicate start', startSecs: 324 },
  ])
  assert.deepEqual(out, [
    { title: 'Monsoon', startSecs: 0 },
    { title: 'The ledger', startSecs: 324 },
  ])
})

test('normalizeChapters drops entries without a title or a valid start', () => {
  const out = normalizeChapters([
    { title: '', startSecs: 10 },
    { title: 'Negative', startSecs: -5 },
    { title: 'Not a number', startSecs: 'abc' },
    { title: 'Too late', startSecs: 999999 },
    { title: 'Kept', startSecs: '61.26' },
    null,
  ])
  assert.deepEqual(out, [{ title: 'Kept', startSecs: 61.3 }])
})

test('normalizeChapters caps the count and the title length', () => {
  const many = Array.from({ length: MAX_CHAPTERS + 5 }, (_, i) => ({ title: `C${i}`, startSecs: i * 10 }))
  assert.equal(normalizeChapters(many).length, MAX_CHAPTERS)
  assert.equal(normalizeChapters([{ title: 'x'.repeat(200), startSecs: 0 }])[0].title.length, 80)
  assert.deepEqual(normalizeChapters('not an array'), [])
})

test('normalizeSeasonChapters cleans only episodes that carry chapters', () => {
  const seasons = [{
    number: 1,
    episodes: [
      { number: 1, title: 'A', chapters: [{ title: 'Late', startSecs: 90 }, { title: 'Early', startSecs: 5 }] },
      { number: 2, title: 'B' },
    ],
  }]
  const out = normalizeSeasonChapters(seasons)
  assert.deepEqual(out[0].episodes[0].chapters.map((c) => c.title), ['Early', 'Late'])
  assert.equal('chapters' in out[0].episodes[1], false)
  assert.equal(seasons[0].episodes[0].chapters[0].title, 'Late', 'input is not mutated')
})
