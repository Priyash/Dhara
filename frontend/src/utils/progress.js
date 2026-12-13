// Watch progress: where each title or episode was left, locally and on the server.
//
// Local progress lives in localStorage under one key per film or per episode.
// (It used to be one key per title, so a new episode resumed at the previous
// episode's position.)

/** Identifier for a film (no season/episode) or one episode, e.g. 'abc_s1e2'. */
export function progressId(id, seasonNumber = null, episodeNumber = null) {
  return seasonNumber != null && episodeNumber != null ? `${id}_s${seasonNumber}e${episodeNumber}` : String(id)
}

/** localStorage key for a film or one episode (the player writes to it). */
export function progressKey(id, seasonNumber = null, episodeNumber = null) {
  return `dhara_progress_${progressId(id, seasonNumber, episodeNumber)}`
}

export function readLocalProgress(key) {
  try {
    return {
      positionSecs: parseFloat(localStorage.getItem(key) || '0') || 0,
      durationSecs: parseFloat(localStorage.getItem(`${key}_dur`) || '0') || 0,
    }
  } catch {
    return { positionSecs: 0, durationSecs: 0 }
  }
}

/**
 * Seeds local progress from the server when the server is further along, so a
 * title started on another device resumes where it was left.
 */
export function seedLocalProgress(key, entry) {
  if (!entry || entry.positionSecs < 30) return
  try {
    const local = parseFloat(localStorage.getItem(key) || '0') || 0
    if (entry.positionSecs > local) {
      localStorage.setItem(key, String(entry.positionSecs))
      if (entry.durationSecs) localStorage.setItem(`${key}_dur`, String(entry.durationSecs))
    }
  } catch { /* storage blocked */ }
}

export function findProgress(progress, seasonNumber = null, episodeNumber = null) {
  return (progress || []).find(
    (p) => (p.seasonNumber ?? null) === seasonNumber && (p.episodeNumber ?? null) === episodeNumber,
  ) || null
}

/** Treated as watched: 90% through, or under two minutes left. */
export function isFinished(entry) {
  if (!entry?.durationSecs) return false
  return entry.positionSecs / entry.durationSecs >= 0.9 || entry.durationSecs - entry.positionSecs < 120
}

/**
 * Which episode a series should open on when the link doesn't name one:
 * the episode the viewer was last in the middle of, or the one after the last
 * episode they finished. First episode when there is no history.
 *
 * @returns {{ seasonIndex: number, episodeIndex: number }}
 */
export function pickStartEpisode(seasons, progress) {
  const first = { seasonIndex: 0, episodeIndex: 0 }
  if (!seasons?.length || !progress?.length) return first

  const located = progress
    .map((p) => {
      const si = seasons.findIndex((s) => s.number === p.seasonNumber)
      const ei = si >= 0 ? (seasons[si].episodes || []).findIndex((e) => e.number === p.episodeNumber) : -1
      return si >= 0 && ei >= 0 ? { p, si, ei } : null
    })
    .filter(Boolean)
  if (!located.length) return first

  // Most recently watched; entries without a timestamp keep server order (newest first)
  const latest = located.reduce((best, cur) => {
    const t = Date.parse(cur.p.updatedAt || '') || 0
    const bt = Date.parse(best.p.updatedAt || '') || 0
    return t > bt ? cur : best
  })

  if (!isFinished(latest.p)) return { seasonIndex: latest.si, episodeIndex: latest.ei }

  const season = seasons[latest.si]
  if (latest.ei + 1 < (season.episodes || []).length) return { seasonIndex: latest.si, episodeIndex: latest.ei + 1 }
  const nextSeason = seasons.findIndex((s, i) => i > latest.si && s.episodes?.length)
  if (nextSeason >= 0) return { seasonIndex: nextSeason, episodeIndex: 0 }
  return { seasonIndex: latest.si, episodeIndex: latest.ei }
}
