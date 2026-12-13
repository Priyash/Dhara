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
