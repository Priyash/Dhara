const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * True when `value` looks like a stream session id issued by GET /:id/stream
 * (crypto.randomUUID). Used to validate the `replace` query parameter before
 * it reaches a Mongo query.
 */
export function isReplaceableSessionId(value) {
  return typeof value === 'string' && SESSION_ID_RE.test(value)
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
