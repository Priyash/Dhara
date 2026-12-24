import { phoneticKey } from '../../src/utils/banglish.js'

/**
 * Builds a small, clearly fictional catalogue for local development and demos.
 *
 * No real titles, people or artwork are used: cast is empty and posters are
 * gradients, so nothing here can be mistaken for licensed content. Every
 * document carries `isDemo: true` so the set can be removed cleanly.
 *
 * `videoIds` are Bunny Stream GUIDs from a dev library. They are handed out in
 * rotation so every title is playable. With none, titles are browse-only.
 */

const GRADIENTS = [
  'linear-gradient(135deg,#1e1b4b,#7c3aed)',
  'linear-gradient(135deg,#3b0764,#db2777)',
  'linear-gradient(135deg,#0c4a6e,#0ea5e9)',
  'linear-gradient(135deg,#14532d,#22c55e)',
  'linear-gradient(135deg,#7c2d12,#f97316)',
  'linear-gradient(135deg,#1f2937,#6b7280)',
]
const GENRES = ['Drama', 'Thriller', 'Family', 'Romance', 'Comedy', 'Mystery']
const MOODS  = ['Quiet', 'Tense', 'Warm', 'Playful']

const FILMS = [
  'Rain Over the River', 'The Last Tram', 'Paper Boats', 'Lantern Street',
  'A Cup of Dawn', 'The Quiet Ferry', 'Monsoon Letters', 'Night Market',
]
const SERIES = ['The Press Room', 'Tea Estate Diaries', 'Corner House']
const DOCS   = ['Rivers of the Delta', 'Hands That Make']

export function buildDemoCatalog({ videoIds = [], year = new Date().getFullYear() } = {}) {
  let n = 0
  const nextVideo = () => (videoIds.length ? videoIds[n++ % videoIds.length] : undefined)
  let g = 0
  const base = (title, type, extra = {}) => {
    const full = `Demo: ${title}`
    const i = g++
    return {
      title:       full,
      searchKey:   phoneticKey(full),
      type,
      desc:        'Demo title for development. Not real content.',
      genre:       [GENRES[i % GENRES.length], GENRES[(i + 2) % GENRES.length]],
      moodTags:    [MOODS[i % MOODS.length]],
      palette:     GRADIENTS[i % GRADIENTS.length],
      rating:      3 + (i % 3) * 0.5,
      releaseYear: year - (i % 6),
      certification: 'U',
      contentLanguage: 'Bengali',
      isPremium:   i % 3 === 0,
      isFeatured:  i < 3,
      featuredOrder: i < 3 ? i + 1 : 0,
      isPublished: true,
      isDeleted:   false,
      submissionStatus: 'approved',
      isDemo:      true,
      ...extra,
    }
  }

  const films = FILMS.map((t) => base(t, 'Film', { duration: '1h 40m', bunnyVideoId: nextVideo() }))
  const docs  = DOCS.map((t) => base(t, 'Documentary', { duration: '52m', bunnyVideoId: nextVideo() }))
  const series = SERIES.map((t) => base(t, 'Series', {
    seasons: [1, 2].map((s) => ({
      number: s,
      title:  `Season ${s}`,
      episodes: [1, 2, 3].map((e) => ({
        number: e, title: `Episode ${e}`, desc: 'Demo episode.', duration: '28m', bunnyVideoId: nextVideo(),
      })),
    })),
  }))
  return [...films, ...series, ...docs]
}

/** Parses DEMO_BUNNY_VIDEO_IDS="guid1, guid2" into a clean list of GUIDs. */
export function parseVideoIds(raw = '') {
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  return String(raw).split(',').map((s) => s.trim()).filter((s) => GUID.test(s))
}
