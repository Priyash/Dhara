import { progressId, progressKey, pickStartEpisode, seedLocalProgress, readLocalProgress, isFinished } from '../utils/progress'

const seasons = [
  { number: 1, episodes: [{ number: 1 }, { number: 2 }, { number: 3 }] },
  { number: 2, episodes: [{ number: 1 }, { number: 2 }] },
]
const entry = (s, e, pos, dur, at) => ({ seasonNumber: s, episodeNumber: e, positionSecs: pos, durationSecs: dur, updatedAt: at })

beforeEach(() => localStorage.clear())

test('keys are per episode, per title for films', () => {
  expect(progressId('abc', 1, 2)).toBe('abc_s1e2')
  expect(progressKey('abc', 1, 2)).toBe('dhara_progress_abc_s1e2')
  expect(progressKey('abc')).toBe('dhara_progress_abc')
})

test('no history starts at the first episode', () => {
  expect(pickStartEpisode(seasons, [])).toEqual({ seasonIndex: 0, episodeIndex: 0 })
})

test('resumes the episode last in progress', () => {
  const progress = [entry(1, 1, 2400, 2500, '2026-12-01T10:00:00Z'), entry(1, 2, 600, 2500, '2026-12-02T10:00:00Z')]
  expect(pickStartEpisode(seasons, progress)).toEqual({ seasonIndex: 0, episodeIndex: 1 })
})

test('moves on after a finished episode, across seasons', () => {
  expect(pickStartEpisode(seasons, [entry(1, 2, 2450, 2500, '2026-12-02T10:00:00Z')])).toEqual({ seasonIndex: 0, episodeIndex: 2 })
  expect(pickStartEpisode(seasons, [entry(1, 3, 2450, 2500, '2026-12-02T10:00:00Z')])).toEqual({ seasonIndex: 1, episodeIndex: 0 })
})

test('stays on the last episode when the series is finished', () => {
  expect(pickStartEpisode(seasons, [entry(2, 2, 2450, 2500, '2026-12-02T10:00:00Z')])).toEqual({ seasonIndex: 1, episodeIndex: 1 })
})

test('ignores progress for episodes that no longer exist', () => {
  expect(pickStartEpisode(seasons, [entry(3, 9, 100, 2500, '2026-12-02T10:00:00Z')])).toEqual({ seasonIndex: 0, episodeIndex: 0 })
})

test('isFinished uses 90% or under two minutes left', () => {
  expect(isFinished(entry(1, 1, 900, 1000))).toBe(true)
  expect(isFinished(entry(1, 1, 2900, 3000))).toBe(true)
  expect(isFinished(entry(1, 1, 500, 3000))).toBe(false)
})

test('server progress only replaces smaller local progress', () => {
  const key = progressKey('abc', 1, 1)
  seedLocalProgress(key, entry(1, 1, 600, 2500))
  expect(readLocalProgress(key)).toEqual({ positionSecs: 600, durationSecs: 2500 })
  seedLocalProgress(key, entry(1, 1, 300, 2500))
  expect(readLocalProgress(key).positionSecs).toBe(600)
  seedLocalProgress(progressKey('abc', 1, 2), entry(1, 2, 10, 2500))   // under 30 s: not worth resuming
  expect(readLocalProgress(progressKey('abc', 1, 2)).positionSecs).toBe(0)
})
