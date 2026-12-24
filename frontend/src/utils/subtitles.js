// Subtitle tracks for the player, built from a title or episode record.
//
// A record can carry a primary `subtitleUrl` (in the title's own audio
// language) plus extra language tracks in `subtitles: [{ lang, label, url }]`.

const LANGUAGE_CODES = {
  bengali: 'bn', bangla: 'bn', english: 'en', hindi: 'hi', assamese: 'as', odia: 'or',
}

const LANGUAGE_LABELS = {
  bn: 'বাংলা (Bengali)',
  en: 'English',
  hi: 'हिन्दी (Hindi)',
  as: 'অসমীয়া (Assamese)',
  or: 'ଓଡ଼ିଆ (Odia)',
}

/** 'Bengali' → 'bn'. Unknown names fall back to 'und' (undetermined). */
export function languageCode(name = '') {
  return LANGUAGE_CODES[String(name).trim().toLowerCase()] || 'und'
}

export function languageLabel(lang, fallback = '') {
  return LANGUAGE_LABELS[lang] || fallback || lang.toUpperCase()
}

/**
 * @param {object} record           A content item or an episode
 * @param {string} contentLanguage  The title's audio language, e.g. 'Bengali'
 * @returns {{ lang: string, label: string, url: string }[]}  One track per language
 */
export function buildSubtitleTracks(record, contentLanguage = 'Bengali') {
  if (!record) return []
  const tracks = []
  const seen = new Set()
  const add = (lang, url, label) => {
    if (!url || seen.has(lang)) return
    seen.add(lang)
    tracks.push({ lang, url, label: languageLabel(lang, label) })
  }
  add(languageCode(contentLanguage), record.subtitleUrl, contentLanguage)
  for (const t of record.subtitles || []) add(t.lang, t.url, t.label)
  return tracks
}
