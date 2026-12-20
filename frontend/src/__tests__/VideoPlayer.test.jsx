import { render, act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

// Minimal hls.js stand-in that records what the player does to it.
const instances = []
vi.mock('hls.js', () => {
  class FakeHls {
    static isSupported() { return true }
    static Events = { MANIFEST_PARSED: 'mp', LEVEL_SWITCHED: 'ls', FRAG_LOADED: 'fl', ERROR: 'err' }
    static ErrorTypes = { NETWORK_ERROR: 'net', MEDIA_ERROR: 'media' }
    constructor(cfg) {
      this.cfg = cfg
      this.handlers = {}
      this.autoLevelCapping = -1
      this.manualLevel = -1
      this.levels = []
      this.nextLevelCalls = []
      this.currentLevelCalls = []
      instances.push(this)
    }
    set nextLevel(v) { this.nextLevelCalls.push(v); this.manualLevel = v }
    get nextLevel() { return this.manualLevel }
    set currentLevel(v) { this.currentLevelCalls.push(v); this.manualLevel = v }
    get currentLevel() { return 3 }   // real hls.js returns the playing index, even in auto
    loadSource(u) { this.src = u }
    attachMedia() {}
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn) }
    emit(ev, data) { (this.handlers[ev] || []).forEach((fn) => fn(ev, data)) }
    destroy() {}
    startLoad() {}
    recoverMediaError() {}
  }
  return { default: FakeHls }
})

import VideoPlayer from '../components/VideoPlayer.jsx'
import { applyQualityCap, effectiveCap } from '../components/player/quality'

const URL_A = 'https://vz-test.b-cdn.net/bcdn_token=HS256-x&expires=1/guid/playlist.m3u8'
const LEVELS = [{ height: 240 }, { height: 480 }, { height: 720 }, { height: 1080 }]
const mainHls = () => instances.filter((h) => h.cfg?.enableWorker === true).at(-1)
const thumbHls = () => instances.filter((h) => h.cfg?.enableWorker === false)

beforeAll(() => {
  window.HTMLMediaElement.prototype.play = vi.fn(function play() {
    Object.defineProperty(this, 'paused', { configurable: true, value: false })
    return Promise.resolve()
  })
  window.HTMLMediaElement.prototype.pause = vi.fn(function pause() {
    Object.defineProperty(this, 'paused', { configurable: true, value: true })
  })
  window.HTMLMediaElement.prototype.load = vi.fn()
  window.matchMedia ||= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
})

beforeEach(() => {
  instances.length = 0
  vi.clearAllMocks()
})

describe('plan quality cap', () => {
  it('applies the cap when it arrives together with src after mount', () => {
    const { rerender } = render(<VideoPlayer src={null} maxQualityHeight={null} storageKey="x" />)
    rerender(<VideoPlayer src={URL_A} maxQualityHeight={480} storageKey="x" />)
    const hls = mainHls()
    hls.levels = LEVELS
    act(() => hls.emit('mp', { levels: LEVELS }))
    expect(hls.autoLevelCapping).toBe(1)
  })

  it('re-applies when the cap changes while playing', () => {
    const { rerender } = render(<VideoPlayer src={URL_A} maxQualityHeight={null} storageKey="x" />)
    const hls = mainHls()
    hls.levels = LEVELS
    act(() => hls.emit('mp', { levels: LEVELS }))
    expect(hls.autoLevelCapping).toBe(-1)
    rerender(<VideoPlayer src={URL_A} maxQualityHeight={720} storageKey="x" />)
    expect(hls.autoLevelCapping).toBe(2)
  })

  it('drops a manual pick above the cap back to auto', () => {
    const hls = { autoLevelCapping: -1, manualLevel: 3, set nextLevel(v) { this.manualLevel = v } }
    const visible = applyQualityCap(hls, LEVELS, 480)
    expect(visible.map((l) => l.height)).toEqual([240, 480])
    expect(hls.manualLevel).toBe(-1)
  })
})

describe('scrub-preview stream', () => {
  it('is not loaded until the progress bar is touched', () => {
    render(<VideoPlayer src={URL_A} storageKey="x" />)
    expect(thumbHls()).toHaveLength(0)
  })
})

describe('background tab', () => {
  function setHidden(hidden) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  }

  it('restores auto quality after returning, without flushing the buffer', () => {
    render(<VideoPlayer src={URL_A} storageKey="x" />)
    const hls = mainHls()
    hls.levels = LEVELS
    act(() => hls.emit('mp', { levels: LEVELS }))

    setHidden(true)
    setHidden(false)

    expect(hls.nextLevelCalls).toEqual([0, -1])
    expect(hls.manualLevel).toBe(-1)          // auto again
    expect(hls.currentLevelCalls).toEqual([])  // no immediate (flushing) switch
  })
})

describe('mobile tap', () => {
  it('a single tap toggles playback once', async () => {
    vi.useFakeTimers()
    const { container } = render(<VideoPlayer src={URL_A} storageKey="x" />)
    const video = container.querySelector('video:not([style])')
    Object.defineProperty(video, 'duration', { configurable: true, value: 120 })
    Object.defineProperty(video, 'paused', { configurable: true, value: true })
    fireEvent.loadedMetadata(video)
    window.HTMLMediaElement.prototype.play.mockClear()
    window.HTMLMediaElement.prototype.pause.mockClear()

    fireEvent.touchStart(video, { touches: [{ clientX: 100, clientY: 50 }] })
    const touchEnd = fireEvent.touchEnd(video, { changedTouches: [{ clientX: 100, clientY: 50 }] })
    fireEvent.click(video)   // the browser's follow-up click
    act(() => { vi.advanceTimersByTime(400) })

    expect(touchEnd).toBe(false)   // touchend was cancelled → no synthetic click
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
    expect(window.HTMLMediaElement.prototype.pause).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})

describe('data saver', () => {
  it('caps auto quality at 480p even when the plan allows more', () => {
    const hls = { autoLevelCapping: -1, manualLevel: -1, set nextLevel(v) { this.manualLevel = v } }
    const visible = applyQualityCap(hls, LEVELS, 1080, { dataSaver: true })
    expect(hls.autoLevelCapping).toBe(1)                    // 480p
    expect(visible.map((l) => l.height)).toEqual([240, 480, 720, 1080])   // manual picks still allowed
  })

  it('takes the lower of plan cap and data saver', () => {
    expect(effectiveCap(360, true)).toBe(360)
    expect(effectiveCap(null, true)).toBe(480)
    expect(effectiveCap(720, false)).toBe(720)
  })
})

describe('subtitles', () => {
  const tracks = [
    { lang: 'bn', label: 'বাংলা (Bengali)', url: 'https://x/bn.vtt' },
    { lang: 'en', label: 'English', url: 'https://x/en.vtt' },
  ]

  beforeEach(() => localStorage.clear())

  it('renders one track per language', () => {
    const { container } = render(<VideoPlayer src={URL_A} storageKey="x" subtitleTracks={tracks} />)
    const els = [...container.querySelectorAll('track')]
    expect(els.map((t) => t.getAttribute('srclang'))).toEqual(['bn', 'en'])
    expect(els.map((t) => t.getAttribute('label'))).toEqual(['বাংলা (Bengali)', 'English'])
  })

  it('offers each language in settings and remembers the choice', () => {
    const { getByLabelText, getByText } = render(<VideoPlayer src={URL_A} storageKey="x" subtitleTracks={tracks} />)
    fireEvent.click(getByLabelText('Subtitles: Off'))          // two languages → opens the picker
    fireEvent.click(getByText('English'))
    expect(JSON.parse(localStorage.getItem('dhara_player_prefs')).subtitleLang).toBe('en')
    expect(getByLabelText('Subtitles: English')).toBeTruthy()
  })
})

describe('portrait swipes', () => {
  it('a vertical swipe does not change volume outside fullscreen', () => {
    const orig = window.matchMedia
    window.matchMedia = (q) => ({ matches: q.includes('portrait'), addEventListener() {}, removeEventListener() {} })
    const { container } = render(<VideoPlayer src={URL_A} storageKey="x" />)
    const video = container.querySelector('video:not([style])')
    video.volume = 1
    fireEvent.touchStart(video, { touches: [{ clientX: 300, clientY: 50 }] })
    fireEvent.touchMove(video, { touches: [{ clientX: 300, clientY: 180 }] })
    fireEvent.touchEnd(video, { changedTouches: [{ clientX: 300, clientY: 180 }] })
    expect(video.volume).toBe(1)
    window.matchMedia = orig
  })
})

describe('fullscreen episode drawer', () => {
  it('switches episode without leaving fullscreen', () => {
    const onSelectEpisode = vi.fn()
    const eps = [{ number: 1, title: 'Pilot' }, { number: 2, title: 'Second' }, { number: 3, title: 'Third' }]
    const { container, queryByLabelText, getByLabelText } = render(
      <VideoPlayer src={URL_A} storageKey="x" episodes={eps} activeEpisodeIndex={0} onSelectEpisode={onSelectEpisode} />,
    )
    expect(queryByLabelText('Episodes')).toBeNull()             // not shown in the page view

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => container.firstChild })
    act(() => { document.dispatchEvent(new Event('fullscreenchange')) })

    fireEvent.click(getByLabelText('Episodes'))
    fireEvent.click(getByLabelText('Episode 3: Third'))
    expect(onSelectEpisode).toHaveBeenCalledWith(2)
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null })
  })
})

describe('resume', () => {
  beforeEach(() => localStorage.clear())

  it('resumes silently and offers Start over', () => {
    localStorage.setItem('dhara_progress_t1', '754')
    const { container, getByText } = render(<VideoPlayer src={URL_A} storageKey="t1" />)
    const hls = mainHls()
    hls.levels = LEVELS
    act(() => hls.emit('mp', { levels: LEVELS }))
    const video = container.querySelector('video:not([style])')
    expect(video.currentTime).toBe(754)
    expect(getByText('Resumed at 12:34')).toBeTruthy()
    fireEvent.click(getByText('Start over'))
    expect(video.currentTime).toBe(0)
  })
})

describe('locked next episode', () => {
  it('offers Subscribe instead of autoplaying into a paywall', () => {
    vi.useFakeTimers()
    const onNextEp = vi.fn()
    const { container, getByText } = render(
      <VideoPlayer src={URL_A} storageKey="t2" nextEp={{ number: 2, title: 'Two', locked: true }} onNextEp={onNextEp} />,
    )
    const video = container.querySelector('video:not([style])')
    fireEvent.ended(video)
    act(() => { vi.advanceTimersByTime(15_000) })
    expect(onNextEp).not.toHaveBeenCalled()
    fireEvent.click(getByText('Subscribe'))
    expect(onNextEp).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})

describe('control deck below the picture', () => {
  const fsElement = (el) => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el })
    act(() => { document.dispatchEvent(new Event('fullscreenchange')) })
  }
  afterEach(() => fsElement(null))

  function startPlaying(container) {
    const video = container.querySelector('video:not([style])')
    Object.defineProperty(video, 'paused', { configurable: true, value: false })
    fireEvent.play(video)
    return video
  }

  it('keeps every control outside the video area', () => {
    const { container, getByTestId, getByLabelText } = render(<VideoPlayer src={URL_A} storageKey="d1" />)
    const deck = getByTestId('player-deck')
    const video = container.querySelector('video:not([style])')
    expect(deck.contains(video)).toBe(false)
    expect(video.parentElement.contains(deck)).toBe(false)
    for (const label of ['Rewind 10s', 'Forward 10s', 'Seek', 'Settings', 'Fullscreen']) {
      expect(deck.contains(getByLabelText(label))).toBe(true)
    }
  })

  it('stays on screen while playing on the page, and slides away when idle in full screen', () => {
    vi.useFakeTimers()
    const { container, getByTestId } = render(<VideoPlayer src={URL_A} storageKey="d2" />)
    const deck = getByTestId('player-deck')
    const video = startPlaying(container)
    fireEvent.mouseMove(video.parentElement)
    act(() => { vi.advanceTimersByTime(4000) })
    expect(deck.className).not.toMatch(/deckHidden/)

    fsElement(container.firstChild)
    fireEvent.mouseMove(video.parentElement)
    act(() => { vi.advanceTimersByTime(4000) })
    expect(deck.className).toMatch(/deckHidden/)

    fireEvent.mouseMove(video.parentElement)   // any movement brings it back
    expect(deck.className).not.toMatch(/deckHidden/)
    vi.useRealTimers()
  })

  it('shrinks to play/pause and the timeline when compact', () => {
    const { queryByLabelText, getByLabelText, getByTestId } = render(<VideoPlayer src={URL_A} storageKey="d3" compactControls />)
    expect(queryByLabelText('Rewind 10s')).toBeNull()
    expect(queryByLabelText('Settings')).toBeNull()
    expect(getByTestId('player-deck').contains(getByLabelText('Seek'))).toBe(true)
    expect(getByTestId('player-deck').querySelector('button[aria-label="Play"]')).toBeTruthy()
  })

  it('Episodes on the page hands off to the page; in full screen it opens the drawer', () => {
    const onShowEpisodes = vi.fn()
    const eps = [{ number: 1, title: 'Pilot' }, { number: 2, title: 'Second' }]
    const { container, getByLabelText, queryByLabelText } = render(
      <VideoPlayer src={URL_A} storageKey="d4" episodes={eps} onSelectEpisode={vi.fn()} onShowEpisodes={onShowEpisodes} />,
    )
    fireEvent.click(getByLabelText('Episodes'))
    expect(onShowEpisodes).toHaveBeenCalledTimes(1)
    expect(queryByLabelText('Episode 2: Second')).toBeNull()

    fsElement(container.firstChild)
    fireEvent.click(getByLabelText('Episodes'))
    expect(getByLabelText('Episode 2: Second')).toBeTruthy()
    expect(onShowEpisodes).toHaveBeenCalledTimes(1)
  })

  it('shows the next episode as a card that plays it', () => {
    const onNextEp = vi.fn()
    const { getByLabelText } = render(
      <VideoPlayer src={URL_A} storageKey="d5" nextEp={{ number: 3, title: 'Para Politics', thumbUrl: 'https://cdn.test/t.jpg' }} onNextEp={onNextEp} />,
    )
    fireEvent.click(getByLabelText('Next: episode 3, Para Politics'))
    expect(onNextEp).toHaveBeenCalledTimes(1)
  })

  it('marks a locked next episode in its label', () => {
    const { getByLabelText } = render(
      <VideoPlayer src={URL_A} storageKey="d6" nextEp={{ number: 3, title: 'Para Politics', locked: true }} onNextEp={vi.fn()} />,
    )
    expect(getByLabelText('Next: episode 3, Para Politics (needs a subscription)')).toBeTruthy()
  })
})

describe('chapters', () => {
  const chapters = [
    { title: 'Monsoon', startSecs: 0 },
    { title: 'The ledger', startSecs: 300 },
    { title: 'Confession', startSecs: 1600 },
  ]

  function load(container, duration, time) {
    const video = container.querySelector('video:not([style])')
    Object.defineProperty(video, 'duration', { configurable: true, value: duration })
    fireEvent.loadedMetadata(video)
    video.currentTime = time
    fireEvent.timeUpdate(video)
    return video
  }

  it('draws a marker at each chapter start and names the chapter playing', () => {
    const { container, getByLabelText, getByText } = render(<VideoPlayer src={URL_A} storageKey="c1" chapters={chapters} />)
    load(container, 2700, 1104)
    const seek = getByLabelText('Seek')
    expect(seek.querySelectorAll('[class*="chapterTick"]')).toHaveLength(2)   // no marker at 0:00
    expect(getByText('Chapter 2 of 3')).toBeTruthy()
    expect(seek.getAttribute('aria-valuetext')).toBe('18:24 of 45:00, The ledger')
  })

  it('shows nothing chapter-related without at least two chapters', () => {
    const { container, getByLabelText, queryByText } = render(
      <VideoPlayer src={URL_A} storageKey="c2" chapters={[{ title: 'Only one', startSecs: 0 }]} />,
    )
    load(container, 2700, 100)
    expect(getByLabelText('Seek').querySelectorAll('[class*="chapterTick"]')).toHaveLength(0)
    expect(queryByText(/Chapter \d of/)).toBeNull()
  })
})

describe('phone held sideways', () => {
  it('hides the deck after a few seconds of playback without any touch', () => {
    vi.useFakeTimers()
    const orig = window.matchMedia
    window.matchMedia = (q) => ({ matches: q.includes('max-height: 500px'), addEventListener() {}, removeEventListener() {} })
    const { container, getByTestId } = render(<VideoPlayer src={URL_A} storageKey="l1" />)
    const video = container.querySelector('video:not([style])')
    Object.defineProperty(video, 'paused', { configurable: true, value: false })
    fireEvent.play(video)
    expect(getByTestId('player-deck').className).not.toMatch(/deckHidden/)
    act(() => { vi.advanceTimersByTime(3500) })
    expect(getByTestId('player-deck').className).toMatch(/deckHidden/)
    window.matchMedia = orig
    vi.useRealTimers()
  })
})

describe('pause screen', () => {
  const info = { title: 'Kolkata Nights', subtitle: 'Season 1 · Episode 2 · Ink and Rain', meta: ['U/A', '45m'], metaBadge: true, synopsis: 'An old ledger turns up.' }
  const eps = [{ number: 1, title: 'The Return' }, { number: 2, title: 'Ink and Rain' }, { number: 3, title: 'Para Politics' }]

  function playThenPause(container, at = 1104) {
    const video = container.querySelector('video:not([style])')
    Object.defineProperty(video, 'duration', { configurable: true, value: 2700 })
    fireEvent.loadedMetadata(video)
    Object.defineProperty(video, 'paused', { configurable: true, value: false })
    fireEvent.play(video)
    video.currentTime = at
    fireEvent.timeUpdate(video)
    Object.defineProperty(video, 'paused', { configurable: true, value: true })
    fireEvent.pause(video)
    return video
  }

  it('appears after a short pause with Resume, Start over and the next episodes', () => {
    vi.useFakeTimers()
    const onSelectEpisode = vi.fn()
    const { container, queryByText, getByText, getByLabelText } = render(
      <VideoPlayer src={URL_A} storageKey="p1" pauseInfo={info} episodes={eps} activeEpisodeIndex={1} onSelectEpisode={onSelectEpisode} />,
    )
    playThenPause(container)
    expect(queryByText('Resume from 18:24')).toBeNull()        // a quick pause keeps the picture clear
    act(() => { vi.advanceTimersByTime(2000) })
    expect(getByText('Kolkata Nights')).toBeTruthy()
    expect(getByText('Season 1 · Episode 2 · Ink and Rain')).toBeTruthy()
    expect(getByText('27 min left')).toBeTruthy()   // 26.6 minutes, rounded
    fireEvent.click(getByLabelText('Play episode 3: Para Politics'))
    expect(onSelectEpisode).toHaveBeenCalledWith(2)
    vi.useRealTimers()
  })

  it('Resume plays and Start over plays from the beginning', () => {
    vi.useFakeTimers()
    const { container, getByText, queryByText } = render(<VideoPlayer src={URL_A} storageKey="p2" pauseInfo={info} />)
    const video = playThenPause(container)
    act(() => { vi.advanceTimersByTime(2000) })
    window.HTMLMediaElement.prototype.play.mockClear()
    fireEvent.click(getByText('Start over'))
    expect(video.currentTime).toBe(0)
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
    fireEvent.play(video)
    expect(queryByText('Start over')).toBeNull()               // gone once it plays
    vi.useRealTimers()
  })

  it('never shows before the first play', () => {
    vi.useFakeTimers()
    const { queryByText } = render(<VideoPlayer src={URL_A} storageKey="p3" pauseInfo={info} />)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(queryByText('Kolkata Nights')).toBeNull()
    vi.useRealTimers()
  })
})
