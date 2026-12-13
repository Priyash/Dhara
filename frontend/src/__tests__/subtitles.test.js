import { buildSubtitleTracks, languageCode } from '../utils/subtitles'

test('primary subtitleUrl is tagged with the title language', () => {
  expect(buildSubtitleTracks({ subtitleUrl: 'https://x/bn.vtt' }, 'Bengali')).toEqual([
    { lang: 'bn', url: 'https://x/bn.vtt', label: 'বাংলা (Bengali)' },
  ])
})

test('extra tracks are added once per language', () => {
  const tracks = buildSubtitleTracks({
    subtitleUrl: 'https://x/bn.vtt',
    subtitles: [{ lang: 'en', url: 'https://x/en.vtt' }, { lang: 'bn', url: 'https://x/dupe.vtt' }],
  }, 'Bengali')
  expect(tracks.map((t) => [t.lang, t.url])).toEqual([['bn', 'https://x/bn.vtt'], ['en', 'https://x/en.vtt']])
  expect(tracks[1].label).toBe('English')
})

test('no tracks without urls', () => {
  expect(buildSubtitleTracks({ subtitleUrl: '' }, 'Bengali')).toEqual([])
  expect(buildSubtitleTracks(null)).toEqual([])
})

test('languageCode maps names', () => {
  expect(languageCode('Bengali')).toBe('bn')
  expect(languageCode('english')).toBe('en')
  expect(languageCode('Klingon')).toBe('und')
})
