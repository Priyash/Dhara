// Chapters are named start times on a video's timeline ({ title, startSecs }).
// Admins type them one per line ("0:00 Monsoon", "5:24 The ledger"); the
// player draws a marker at each start and names the chapter you are in.

const LINE_RE = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\.(\d))?\s*[-–—·:]?\s*(.+?)\s*$/

/** "1:05:09" → 3909. Returns null for anything that isn't h:mm:ss or m:ss. */
export function parseTimestamp(text) {
  const m = String(text ?? '').trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\.(\d))?$/)
  if (!m) return null
  const [, h, min, sec, tenth] = m
  if (Number(sec) > 59 || (h != null && Number(min) > 59)) return null
  return Number(h || 0) * 3600 + Number(min) * 60 + Number(sec) + Number(tenth || 0) / 10
}

/** 3909 → "1:05:09", 324 → "5:24". */
export function formatTimestamp(secs) {
  const s = Math.max(0, Math.floor(Number(secs) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * Parses the admin's chapter text. Blank lines are ignored. Returns the
 * chapters sorted by start time and the 1-based numbers of lines it could not
 * read, so the editor can point at them.
 */
export function parseChapterText(text) {
  const chapters = []
  const badLines = []
  String(text ?? '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return
    const m = line.match(LINE_RE)
    const start = m ? parseTimestamp(`${m[1] != null ? `${m[1]}:` : ''}${m[2]}:${m[3]}${m[4] ? `.${m[4]}` : ''}`) : null
    if (!m || start == null || !m[5]) { badLines.push(i + 1); return }
    chapters.push({ title: m[5].slice(0, 80), startSecs: start })
  })
  chapters.sort((a, b) => a.startSecs - b.startSecs)
  return { chapters, badLines }
}

/** Chapters → the one-per-line text the admin editor shows. */
export function formatChapterText(chapters) {
  return (Array.isArray(chapters) ? chapters : [])
    .map((c) => `${formatTimestamp(c.startSecs)} ${c.title}`)
    .join('\n')
}

/**
 * Chapters the player can draw for a video of `duration` seconds: valid, sorted,
 * inside the video. Returns [] when there are fewer than two (one chapter is
 * just the whole video).
 */
export function usableChapters(chapters, duration) {
  if (!Array.isArray(chapters) || !(duration > 0)) return []
  const list = chapters
    .filter((c) => c && c.title && Number.isFinite(Number(c.startSecs)) && Number(c.startSecs) >= 0 && Number(c.startSecs) < duration)
    .map((c) => ({ title: String(c.title), startSecs: Number(c.startSecs) }))
    .sort((a, b) => a.startSecs - b.startSecs)
  return list.length >= 2 ? list : []
}

/** Index of the chapter playing at `time`, or -1 before the first chapter / with none. */
export function chapterIndexAt(chapters, time) {
  if (!Array.isArray(chapters) || chapters.length === 0) return -1
  let idx = -1
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].startSecs <= time) idx = i
    else break
  }
  return idx
}
