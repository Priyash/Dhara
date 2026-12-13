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
