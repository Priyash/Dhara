/** Progress (0–1) for one episode, from watch-state entries. */
export function episodeProgress(progress, seasonNumber, episodeNumber) {
  const entry = (progress || []).find(
    (p) => p.seasonNumber === seasonNumber && p.episodeNumber === episodeNumber,
  )
  if (!entry || !entry.durationSecs) return 0
  return Math.min(1, Math.max(0, entry.positionSecs / entry.durationSecs))
}

/** Share URL that reopens the same episode. */
export function shareUrlFor(id, seasonNumber, episodeNumber, origin = window.location.origin) {
  const base = `${origin}/watch/${id}`
  return seasonNumber != null && episodeNumber != null ? `${base}?s=${seasonNumber}&e=${episodeNumber}` : base
}

/**
 * Which episodes a long list shows before "Show all": a window of `size`
 * that keeps the playing episode near the top. Short seasons show everything.
 * @returns {[number, number]}  [from, to) indexes
 */
export function visibleEpisodeRange(total, activeIndex, size = 8, showAllUpTo = 10) {
  if (total <= showAllUpTo) return [0, total]
  const from = Math.max(0, Math.min(activeIndex - 1, total - size))
  return [from, Math.min(total, from + size)]
}
