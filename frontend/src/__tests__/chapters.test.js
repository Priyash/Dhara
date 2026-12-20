import { describe, it, expect } from 'vitest'
import {
  parseTimestamp, formatTimestamp, parseChapterText, formatChapterText, usableChapters, chapterIndexAt,
} from '../utils/chapters'

describe('chapter timestamps', () => {
  it('reads m:ss and h:mm:ss', () => {
    expect(parseTimestamp('0:00')).toBe(0)
    expect(parseTimestamp('5:24')).toBe(324)
    expect(parseTimestamp('1:05:09')).toBe(3909)
    expect(parseTimestamp('12:30.5')).toBe(750.5)
  })

  it('rejects malformed times', () => {
    expect(parseTimestamp('5:75')).toBeNull()
    expect(parseTimestamp('1:75:00')).toBeNull()
    expect(parseTimestamp('abc')).toBeNull()
    expect(parseTimestamp('')).toBeNull()
  })

  it('formats seconds back', () => {
    expect(formatTimestamp(324)).toBe('5:24')
    expect(formatTimestamp(3909)).toBe('1:05:09')
    expect(formatTimestamp(-4)).toBe('0:00')
  })
})

describe('parseChapterText', () => {
  it('parses one chapter per line, in any order, with optional separators', () => {
    const { chapters, badLines } = parseChapterText('5:24 - The ledger\n\n0:00 Monsoon\n27:27 · Confession')
    expect(badLines).toEqual([])
    expect(chapters).toEqual([
      { title: 'Monsoon', startSecs: 0 },
      { title: 'The ledger', startSecs: 324 },
      { title: 'Confession', startSecs: 1647 },
    ])
  })

  it('reports the lines it could not read', () => {
    const { chapters, badLines } = parseChapterText('0:00 Start\nno time here\n9:99 Bad seconds\n1:00')
    expect(chapters).toHaveLength(1)
    expect(badLines).toEqual([2, 3, 4])
  })

  it('round-trips through formatChapterText', () => {
    const text = '0:00 Monsoon\n5:24 The ledger\n1:02:03 Finale'
    expect(formatChapterText(parseChapterText(text).chapters)).toBe(text)
  })
})

describe('usableChapters / chapterIndexAt', () => {
  const chapters = [{ title: 'B', startSecs: 300 }, { title: 'A', startSecs: 0 }, { title: 'Past end', startSecs: 5000 }]

  it('keeps sorted chapters inside the video, and needs at least two', () => {
    expect(usableChapters(chapters, 2700).map((c) => c.title)).toEqual(['A', 'B'])
    expect(usableChapters([{ title: 'Only', startSecs: 0 }], 2700)).toEqual([])
    expect(usableChapters(chapters, 0)).toEqual([])
    expect(usableChapters(null, 100)).toEqual([])
  })

  it('finds the chapter playing at a time', () => {
    const list = usableChapters(chapters, 2700)
    expect(chapterIndexAt(list, 0)).toBe(0)
    expect(chapterIndexAt(list, 299)).toBe(0)
    expect(chapterIndexAt(list, 300)).toBe(1)
    expect(chapterIndexAt([{ title: 'Late', startSecs: 60 }, { title: 'Later', startSecs: 90 }], 10)).toBe(-1)
    expect(chapterIndexAt([], 10)).toBe(-1)
  })
})
