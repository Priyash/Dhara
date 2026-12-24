const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * True when `value` looks like a stream session id issued by GET /:id/stream
 * (crypto.randomUUID). Used to validate the `replace` query parameter before
 * it reaches a Mongo query.
 */
export function isReplaceableSessionId(value) {
  return typeof value === 'string' && SESSION_ID_RE.test(value)
}

/**
 * Decides whether a freshly created stream session may keep its slot.
 * `firstSessions` are the user's live sessions oldest-first, already cut to the
 * plan's limit. The count-then-create check in the stream route is racy: two
 * simultaneous requests both see room and both insert. Re-checking after the
 * insert, by age, lets exactly `max` of them survive.
 */
export function holdsStreamSlot(firstSessions, sessionId) {
  return Array.isArray(firstSessions) && firstSessions.some((s) => s?.sessionId === sessionId)
}

const SUBTITLE_LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/

/** True for a short BCP-47 language code such as 'bn', 'en' or 'en-IN'. */
export function isSubtitleLang(value) {
  return typeof value === 'string' && SUBTITLE_LANG_RE.test(value)
}

/**
 * Returns a new subtitles array with `lang` set to `url`, or removed when `url`
 * is empty. Order is kept; a new language is appended.
 */
export function upsertSubtitleTrack(tracks, lang, url, label = '') {
  const list = Array.isArray(tracks) ? tracks.map((t) => ({ lang: t.lang, label: t.label || '', url: t.url })) : []
  const i = list.findIndex((t) => t.lang === lang)
  if (!url) return i === -1 ? list : list.filter((_, j) => j !== i)
  const track = { lang, label: label || (i !== -1 ? list[i].label : ''), url }
  if (i === -1) list.push(track)
  else list[i] = track
  return list
}

/**
 * Builds { "S-E": thumbnailUrl } for every episode that has a Bunny video, or
 * { "root": url } for a film. `sign(path)` returns a full (signed) URL for a
 * pull-zone path. Video GUIDs only leave the server inside these URLs, on an
 * authenticated endpoint, the same way stream URLs do.
 */
export function buildEpisodeThumbs(content, sign) {
  const thumbs = {}
  if (!content || typeof sign !== 'function') return thumbs
  for (const season of content.seasons || []) {
    for (const ep of season.episodes || []) {
      if (ep.bunnyVideoId) thumbs[`${season.number}-${ep.number}`] = sign(`/${ep.bunnyVideoId}/thumbnail.jpg`)
    }
  }
  if (!Object.keys(thumbs).length && content.bunnyVideoId) {
    thumbs.root = sign(`/${content.bunnyVideoId}/thumbnail.jpg`)
  }
  return thumbs
}

/** Watch-progress entries for one title, trimmed to what the watch page needs. */
export function progressForContent(watchProgress, contentId) {
  return (watchProgress || [])
    .filter((p) => String(p.contentId) === String(contentId))
    .map((p) => ({
      seasonNumber:  p.seasonNumber ?? null,
      episodeNumber: p.episodeNumber ?? null,
      positionSecs:  Math.max(0, Math.floor(p.positionSecs || 0)),
      durationSecs:  Math.max(0, Math.floor(p.durationSecs || 0)),
      updatedAt:     p.updatedAt ? new Date(p.updatedAt).toISOString() : null,
    }))
}

export const MAX_CHAPTERS = 60
export const MAX_CHAPTER_TITLE = 80

/**
 * Cleans a list of chapter markers ({ title, startSecs }) coming from the admin
 * editor: drops entries without a title or with a bad start time, trims titles,
 * keeps one chapter per start time, sorts by start and caps the count. The
 * player draws a marker on the timeline at each start.
 */
export function normalizeChapters(input) {
  if (!Array.isArray(input)) return []
  const byStart = new Map()
  for (const ch of input) {
    const title = String(ch?.title ?? '').trim().slice(0, MAX_CHAPTER_TITLE)
    const start = Number(ch?.startSecs)
    if (!title || !Number.isFinite(start) || start < 0 || start > 24 * 3600) continue
    const startSecs = Math.round(start * 10) / 10
    if (!byStart.has(startSecs)) byStart.set(startSecs, { title, startSecs })
  }
  return [...byStart.values()].sort((a, b) => a.startSecs - b.startSecs).slice(0, MAX_CHAPTERS)
}

/** Applies normalizeChapters to every episode of a seasons array, in place-safe copies. */
export function normalizeSeasonChapters(seasons) {
  if (!Array.isArray(seasons)) return seasons
  return seasons.map((s) => ({
    ...s,
    episodes: Array.isArray(s?.episodes)
      ? s.episodes.map((ep) => ('chapters' in (ep || {}) ? { ...ep, chapters: normalizeChapters(ep.chapters) } : ep))
      : s?.episodes,
  }))
}
