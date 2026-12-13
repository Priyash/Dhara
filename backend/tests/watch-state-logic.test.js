import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildEpisodeThumbs, progressForContent, upsertSubtitleTrack, isSubtitleLang } from '../src/routes/content.helpers.js'

const sign = (path) => `https://cdn.test${path}?t=1`

describe('buildEpisodeThumbs', () => {
  it('keys series thumbnails by season-episode', () => {
    const thumbs = buildEpisodeThumbs({
      seasons: [{ number: 1, episodes: [{ number: 1, bunnyVideoId: 'g1' }, { number: 2 }] }, { number: 2, episodes: [{ number: 1, bunnyVideoId: 'g3' }] }],
    }, sign)
    assert.deepEqual(thumbs, { '1-1': 'https://cdn.test/g1/thumbnail.jpg?t=1', '2-1': 'https://cdn.test/g3/thumbnail.jpg?t=1' })
  })

  it('falls back to the root video for films', () => {
    assert.deepEqual(buildEpisodeThumbs({ bunnyVideoId: 'film', seasons: [] }, sign), { root: 'https://cdn.test/film/thumbnail.jpg?t=1' })
  })

  it('returns nothing without a signer', () => {
    assert.deepEqual(buildEpisodeThumbs({ bunnyVideoId: 'x' }, null), {})
  })
})

describe('progressForContent', () => {
  it('passes the update time through as ISO text', () => {
    const [row] = progressForContent([{ contentId: 'a', positionSecs: 1, updatedAt: new Date('2026-12-01T10:00:00Z') }], 'a')
    assert.equal(row.updatedAt, '2026-12-01T10:00:00.000Z')
  })

  it('keeps only this title and clamps numbers', () => {
    const rows = progressForContent([
      { contentId: 'a', seasonNumber: 1, episodeNumber: 2, positionSecs: 61.7, durationSecs: 1200.2 },
      { contentId: 'b', positionSecs: 5 },
      { contentId: 'a', positionSecs: -3 },
    ], 'a')
    assert.deepEqual(rows, [
      { seasonNumber: 1, episodeNumber: 2, positionSecs: 61, durationSecs: 1200, updatedAt: null },
      { seasonNumber: null, episodeNumber: null, positionSecs: 0, durationSecs: 0, updatedAt: null },
    ])
  })
})

describe('upsertSubtitleTrack', () => {
  it('adds, replaces and removes a language', () => {
    let list = upsertSubtitleTrack([], 'en', 'https://x/en.vtt')
    assert.deepEqual(list, [{ lang: 'en', label: '', url: 'https://x/en.vtt' }])
    list = upsertSubtitleTrack(list, 'en', 'https://x/en2.vtt', 'English')
    assert.deepEqual(list, [{ lang: 'en', label: 'English', url: 'https://x/en2.vtt' }])
    list = upsertSubtitleTrack(list, 'bn', 'https://x/bn.vtt')
    assert.equal(list.length, 2)
    list = upsertSubtitleTrack(list, 'en', '')
    assert.deepEqual(list.map((t) => t.lang), ['bn'])
  })
})

describe('isSubtitleLang', () => {
  it('accepts short language codes only', () => {
    for (const ok of ['bn', 'en', 'hi', 'en-IN']) assert.equal(isSubtitleLang(ok), true, ok)
    for (const bad of ['', 'english', 'e', '$ne', null, 'en_IN']) assert.equal(isSubtitleLang(bad), false, String(bad))
  })
})
