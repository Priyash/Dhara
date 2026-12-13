import { episodeProgress, shareUrlFor } from '../components/watch/watchUtils'

test('episodeProgress finds the matching episode', () => {
  const progress = [{ seasonNumber: 1, episodeNumber: 2, positionSecs: 300, durationSecs: 1200 }]
  expect(episodeProgress(progress, 1, 2)).toBe(0.25)
  expect(episodeProgress(progress, 1, 3)).toBe(0)
  expect(episodeProgress([{ seasonNumber: 1, episodeNumber: 1, positionSecs: 10, durationSecs: 0 }], 1, 1)).toBe(0)
})

test('shareUrlFor keeps the episode', () => {
  expect(shareUrlFor('abc', 2, 5, 'https://dhara.app')).toBe('https://dhara.app/watch/abc?s=2&e=5')
  expect(shareUrlFor('abc', null, null, 'https://dhara.app')).toBe('https://dhara.app/watch/abc')
})

import { visibleEpisodeRange } from '../components/watch/watchUtils'

test('short seasons show every episode', () => {
  expect(visibleEpisodeRange(6, 3)).toEqual([0, 6])
})

test('long seasons show a window that keeps the playing episode near the top', () => {
  expect(visibleEpisodeRange(120, 0)).toEqual([0, 8])
  expect(visibleEpisodeRange(120, 50)).toEqual([49, 57])
  expect(visibleEpisodeRange(120, 119)).toEqual([112, 120])
})
