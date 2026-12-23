import { useRef, useState, useEffect, useCallback, useMemo } from 'react'
import Hls from 'hls.js'
import {
  Play, Pause, Volume2, VolumeX, Maximize, Minimize,
  SkipForward, Settings, Loader2, RotateCcw, PictureInPicture2,
  Airplay, ArrowLeft, Captions, MonitorPlay, ChevronRight, Check, ListVideo, Lock,
} from 'lucide-react'
import styles from './VideoPlayer.module.css'
import { applyQualityCap, DATA_SAVER_HEIGHT } from './player/quality'
import { usePlayerPrefs, CAPTION_SIZES } from './player/usePlayerPrefs'
import EpisodesDrawer from './player/EpisodesDrawer'
import UpNextPill from './player/UpNextPill'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { usableChapters, chapterIndexAt } from '../utils/chapters'

// Phone held sideways: the player fills the screen, like full screen.
const LANDSCAPE_PHONE = '(orientation: landscape) and (max-height: 500px)'
// A pause shorter than this (checking a line, answering the door) keeps the
// picture clear; after it, the pause screen fades in.
const PAUSE_SCREEN_DELAY_MS = 1800

/** Circular arrow with "10" inside — rewind / forward 10 seconds. */
function Seek10Icon({ forward = false, size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {forward
        ? <><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v4.5h-4.5" /></>
        : <><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></>}
      <text x="12" y="15.5" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor" stroke="none">10</text>
    </svg>
  )
}

/** Icon with a short word under it — the labelled buttons in the control deck. */
function DeckButton({ icon, label, ariaLabel, active = false, className = '', ...rest }) {
  return (
    <button
      type="button"
      className={`${styles.labelBtn} ${active ? styles.labelBtnOn : ''} ${className}`}
      aria-label={ariaLabel || label}
      {...rest}
    >
      {icon}
      <span className={styles.labelText} aria-hidden="true">{label}</span>
    </button>
  )
}

const COUNTDOWN_SECS = 8
const CAPTION_SCALE = { s: 0.8, m: 1, l: 1.3 }

function formatTime(secs) {
  if (!isFinite(secs) || secs < 0) return '0:00'
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = Math.floor(secs % 60).toString().padStart(2, '0')
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${s}` : `${m}:${s}`
}


function gcd(a, b) { return b ? gcd(b, a % b) : a }

// Caps the per-second scrub-thumbnail cache so a long film (3+ hours →
// thousands of harvested frames) can't grow the in-memory bitmap cache
// without bound. Evicts the oldest insertion (Map preserves insertion
// order) and releases its GPU-backed bitmap via close() when present.
const MAX_FRAME_CACHE_ENTRIES = 1800   // ~30 min of distinct seconds
function setCachedFrame(cache, sec, val) {
  if (cache.size >= MAX_FRAME_CACHE_ENTRIES && !cache.has(sec)) {
    const oldestKey = cache.keys().next().value
    cache.get(oldestKey)?.close?.()
    cache.delete(oldestKey)
  }
  cache.set(sec, val)
}
function clearFrameCache(cache) {
  for (const val of cache.values()) val?.close?.()
  cache.clear()
}

function aspectRatioLabel(w, h) {
  if (!w || !h) return ''
  const d  = gcd(w, h)
  const rw = w / d, rh = h / d
  const r  = w / h
  const known = [[16,9],[4,3],[21,9],[2,1],[3,2],[1,1]]
  for (const [a, b] of known) {
    if (Math.abs(rw / rh - a / b) < 0.02) return `${a}:${b}`
  }
  if (Math.abs(r - 2.39) < 0.06) return '2.39:1'
  if (Math.abs(r - 2.35) < 0.06) return '2.35:1'
  if (Math.abs(r - 1.85) < 0.06) return '1.85:1'
  return `${rw}:${rh}`
}

function isHlsSource(videoSrc) {
  if (!videoSrc) return false
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost/'
    return new URL(videoSrc, base).pathname.toLowerCase().endsWith('.m3u8')
  } catch {
    return videoSrc.split('?')[0].toLowerCase().endsWith('.m3u8')
  }
}

function mediaErrorMessage(error) {
  switch (error?.code) {
    case 1:
      return 'Playback was interrupted. Please retry.'
    case 2:
      return 'Network trouble interrupted the stream. Please retry.'
    case 3:
      return 'This video could not be decoded by the browser.'
    case 4:
      return 'This stream format is not supported here.'
    default:
      return 'Playback failed. Please retry.'
  }
}

function qualityLabel(level) {
  const h    = level?.height ? `${level.height}p` : 'Auto'
  const kbps = level?.bitrate ? Math.round(level.bitrate / 1000) : null
  return kbps ? `${h} · ${kbps}kbps` : h
}

const MAX_NETWORK_RETRIES = 5   // fatal NETWORK_ERROR retries before giving up (with backoff)
const MAX_MEDIA_RETRIES   = 5   // fatal MEDIA_ERROR recovery attempts before giving up

// NetworkInformation API — Chrome/Android only, feature-detected; null elsewhere.
function getConnectionInfo() {
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection
  if (!conn) return { slow: false }
  const slow = Boolean(conn.saveData) || ['slow-2g', '2g', '3g'].includes(conn.effectiveType)
  return { slow }
}

const WATERMARK_POSITIONS = [
  { top: '10%',  left: '6%'  },
  { top: '10%',  right: '6%' },
  { top: '42%',  left: '6%'  },
  { top: '42%',  right: '6%' },
  { bottom: '22%', left: '6%' },
  { bottom: '22%', right: '6%' },
  { top: '10%',  left: '50%', transform: 'translateX(-50%)' },
  { bottom: '22%', left: '50%', transform: 'translateX(-50%)' },
]

/**
 * @param {{ lang: string, label: string, url: string }[]} [subtitleTracks]  One WebVTT track per language
 * @param {string} [subtitleUrl]  Legacy single track; used when subtitleTracks is not given
 * @param {object[]} [episodes]   Episodes for the fullscreen drawer ({ number, title, duration, thumbUrl, progress })
 */
export default function VideoPlayer({ src, mp4FallbackUrl, title, poster, storageKey, maxQualityHeight = null, onPlayingChange, onBack, nextEp, onNextEp, introStart, introEnd, subtitleUrl, subtitleTracks, episodes = null, activeEpisodeIndex = 0, onSelectEpisode = null, isLive, theaterMode, onTheaterToggle, onVideoEnded, watermarkText, fillContainer = false, chapters = null, compactControls = false, onShowEpisodes = null, pauseInfo = null }) {
  const videoRef    = useRef(null)
  const containerRef= useRef(null)
  const progressRef = useRef(null)
  const fillRef     = useRef(null)
  const thumbRef      = useRef(null)
  const hlsRef        = useRef(null)
  const saveTimer     = useRef(null)
  const didSeek       = useRef(false)
  const thumbnailRef  = useRef(null)
  const bufferingTimerRef = useRef(null)
  const captureAnimRef    = useRef(null)
  const thumbVideoRef     = useRef(null)
  const thumbHlsRef       = useRef(null)
  const thumbSeekPending  = useRef(false)
  const frameCacheRef     = useRef(new Map())   // second → ImageBitmap  (video-based fallback)
  const imgCacheRef       = useRef(new Map())   // second → HTMLImageElement | null(pending)
  const rVFCRef           = useRef(null)        // rVFC handle on main video (playback capture)
  const thumbRVFCRef      = useRef(null)        // rVFC handle on thumb video (seek capture)
  const hoverTimeRef      = useRef(null)        // latest requested hover/drag time
  const dragCleanupRef    = useRef(null)        // active progress-bar drag teardown, if any

  const thumbUrlFor = null
  const thumbHasFrame = useRef(false)

  const [playing,          setPlaying]          = useState(false)
  const [currentTime,      setCurrentTime]      = useState(0)
  const [duration,         setDuration]         = useState(0)
  const [volume,           setVolume]           = useState(1)
  const [muted,            setMuted]            = useState(false)
  const [fullscreen,       setFullscreen]       = useState(false)
  const landscapePhone = useMediaQuery(LANDSCAPE_PHONE)
  const [buffered,         setBuffered]         = useState(0)
  const [buffering,        setBuffering]        = useState(false)
  const [showSettings,     setShowSettings]     = useState(false)
  const [settingsScreen,   setSettingsScreen]   = useState('home')
  const [playbackRate,     setPlaybackRate]     = useState(1)
  const [qualityOptions,   setQualityOptions]   = useState([])
  const [qualityValue,     setQualityValue]     = useState('auto')
  const [playerError,      setPlayerError]      = useState('')
  const [pipEnabled,       setPipEnabled]       = useState(false)
  const [hoverTime,        setHoverTime]        = useState(null)
  const [hoverPct,         setHoverPct]         = useState(0)
  const [isDragging,       setIsDragging]       = useState(false)
  // First hover/drag on the progress bar — gates the background thumbnail
  // harvest below so it doesn't burn bandwidth for viewers who never scrub.
  const [progressTouched,  setProgressTouched]  = useState(false)
  const [videoHovered,     setVideoHovered]     = useState(false)
  const [showControls,     setShowControls]     = useState(true)
  const [videoNaturalSize, setVideoNaturalSize] = useState({ w: 0, h: 0 })
  const [streamMode,       setStreamMode]       = useState('')
  const [activeQualityLabel, setActiveQualityLabel] = useState('')
  const idleTimerRef     = useRef(null)

  // ── Cast / AirPlay ──────────────────────────────────────────────────────────
  const [castAvailable, setCastAvailable] = useState(false)
  const [castConnected, setCastConnected] = useState(false)

  // ── Keyboard shortcut hint ──────────────────────────────────────────────────
  const [shortcutHint,    setShortcutHint]    = useState(null)
  const shortcutHintTimer = useRef(null)

  // ── Stale-closure guards for keyboard handler ───────────────────────────────
  const playingRef  = useRef(false)
  const volumeRef   = useRef(1)
  const mutedRef    = useRef(false)

  // ── "Up next" countdown ─────────────────────────────────────────────────────
  const [showCountdown,  setShowCountdown]  = useState(false)
  const [countdownSecs,  setCountdownSecs]  = useState(COUNTDOWN_SECS)
  const countdownTimerRef = useRef(null)

  // ── Volume fade-in on first play ────────────────────────────────────────────
  const volumeFadeRef = useRef(null)
  const firstPlayRef  = useRef(true)

  // ── Keyboard shortcut cheat-sheet ───────────────────────────────────────────
  const [showShortcuts,  setShowShortcuts]  = useState(false)
  const showShortcutsRef = useRef(false)

  // ── Double-click / double-tap detection ────────────────────────────────────
  const clickTimerRef = useRef(null)
  const lastTouchEndAtRef = useRef(0)
  const tapCountRef   = useRef(0)
  const tapTimerRef   = useRef(null)

  // ── Double-tap seek ripple ──────────────────────────────────────────────────
  const [rippleDir, setRippleDir] = useState(null)
  const rippleTimerRef = useRef(null)

  // ── Ambient live color from video frame ─────────────────────────────────────
  const [ambientColor, setAmbientColor] = useState(null)
  const ambientCanvasRef = useRef(null)
  const ambientRafRef    = useRef(null)

  // ── Chapter haptic scrub tracking ───────────────────────────────────────────
  const lastChapterRef = useRef(-1)

  // ── showHint ref (avoids adding showHint to attachHlsSource deps) ───────────
  const showHintRef = useRef(null)

  // ── Plan quality cap ref. attachHlsSource is memoised, so reading the prop
  //    directly would freeze whatever value it had on first render (null while
  //    the stream URL is still loading) and the cap would never apply. ─────────
  const maxQualityHeightRef = useRef(maxQualityHeight)
  maxQualityHeightRef.current = maxQualityHeight

  // ── Quality switch toast helpers ─────────────────────────────────────────────
  const prevQualityHeightRef = useRef(null)

  // ── Skip intro ───────────────────────────────────────────────────────────────
  const [showSkipIntro, setShowSkipIntro] = useState(false)

  // ── Subtitles / CC ───────────────────────────────────────────────────────────
  // ── Viewer prefs: subtitle language, caption size, data saver ─────────────
  const [prefs, setPref] = usePlayerPrefs()
  const tracks = subtitleTracks ?? (subtitleUrl ? [{ lang: 'und', label: 'On', url: subtitleUrl }] : [])
  const hasSubs = tracks.length > 0
  // null = off. Follows the viewer's saved language when this title has it.
  const [activeSubLang, setActiveSubLang] = useState(null)
  const trackKey = tracks.map((t) => `${t.lang}:${t.url}`).join('|')
  useEffect(() => {
    setActiveSubLang(tracks.some((t) => t.lang === prefs.subtitleLang) ? prefs.subtitleLang : null)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run per track set, not per render
  }, [trackKey])
  const subtitlesEnabled = activeSubLang !== null
  const chooseSubtitles = useCallback((lang) => {
    setActiveSubLang(lang)
    setPref('subtitleLang', lang)
  }, [setPref])
  const activeSubLabel = tracks.find((t) => t.lang === activeSubLang)?.label ?? 'Off'
  const dataSaverRef = useRef(prefs.dataSaver)
  dataSaverRef.current = prefs.dataSaver

  // ── Fullscreen episode drawer + "next episode" pill ───────────────────────
  const [showEpisodes, setShowEpisodes] = useState(false)
  const [upNextDismissed, setUpNextDismissed] = useState(false)

  // ── "Resumed at 12:30 · Start over" chip (non-blocking) ───────────────────
  const [resumedAt, setResumedAt] = useState(null)
  // Pause screen: only after the video has played, once a pause has lasted a moment
  const [hasPlayed,       setHasPlayed]       = useState(false)
  const [hasEnded,        setHasEnded]        = useState(false)
  const [pauseScreenDue,  setPauseScreenDue]  = useState(false)
  const pauseResumeRef = useRef(null)
  useEffect(() => {
    if (resumedAt == null) return undefined
    const t = setTimeout(() => setResumedAt(null), 10_000)
    return () => clearTimeout(t)
  }, [resumedAt])

  // ── Debug stats overlay ──────────────────────────────────────────────────────
  const [showStats, setShowStats] = useState(false)

  // ── Offline banner ───────────────────────────────────────────────────────────
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine)

  // ── Stall detection ──────────────────────────────────────────────────────────
  const stallCountRef   = useRef(0)
  const stallTimerRef   = useRef(null)
  const lastTimeRef     = useRef(null)

  // ── Fatal-error retry hardening (backoff + cap so a dead connection can't
  //    retry-storm forever and drain battery/data) ─────────────────────────────
  const networkRetryCountRef = useRef(0)
  const networkRetryTimerRef = useRef(null)
  const mediaRetryCountRef   = useRef(0)

  // ── Page Visibility: remember the quality level active before backgrounding
  //    so it can be restored when the tab/app becomes visible again ───────────
  const hiddenPrevLevelRef = useRef(null)

  // ── Mobile swipe gestures ────────────────────────────────────────────────────
  const gestureStartRef  = useRef(null)
  const gestureTypeRef   = useRef(null)   // 'seek' | 'volume' | 'brightness' | null
  const gestureBaseRef   = useRef(null)
  const gestureSeekToRef = useRef(null)
  const [gestureIndicator, setGestureIndicator] = useState(null)
  const gestureTimerRef   = useRef(null)
  const [videoBrightness, setVideoBrightness] = useState(1)
  const videoBrightnessRef = useRef(1)
  const longPressTimerRef  = useRef(null)
  // Touch started on an interactive control (button/input/link) — let it handle
  // its own click/touch instead of hijacking the gesture for player taps/swipes.
  const touchOnControlRef  = useRef(false)

  // ── Watermark position cycling ───────────────────────────────────────────────
  const [watermarkIdx, setWatermarkIdx] = useState(0)

  const progress  = duration ? (currentTime / duration) * 100 : 0
  const bufferPct = duration ? (buffered  / duration) * 100 : 0
  const remaining = duration - currentTime

  // Named chapters (when the title has them): markers on the timeline and the
  // name of the chapter that is playing.
  const chapterList    = useMemo(() => usableChapters(chapters, duration), [chapters, duration])
  const chapterIdx     = chapterIndexAt(chapterList, currentTime)
  const currentChapter = chapterIdx >= 0 ? chapterList[chapterIdx] : null

  const STORAGE_KEY = storageKey ? `dhara_progress_${storageKey}` : null

  const saveProgress = useCallback(() => {
    if (!STORAGE_KEY || !videoRef.current) return
    const t = videoRef.current.currentTime
    const d = videoRef.current.duration
    if (t > 5) {
      localStorage.setItem(STORAGE_KEY, String(t))
      if (isFinite(d) && d > 0) localStorage.setItem(`${STORAGE_KEY}_dur`, String(d))
    }
  }, [STORAGE_KEY])

  const captureFrame = useCallback((source) => {
    const canvas = thumbnailRef.current
    const vid    = source ?? thumbVideoRef.current
    if (!canvas || !vid || vid.readyState < 2) return
    try {
      canvas.getContext('2d').drawImage(vid, 0, 0, canvas.width, canvas.height)
      if (!thumbHasFrame.current) {
        thumbHasFrame.current = true
        canvas.style.opacity = '1'
      }
    } catch { /* ignore */ }
  }, [])

  const clearThumbnailCanvas = useCallback(() => {
    const canvas = thumbnailRef.current
    if (!canvas) return
    thumbHasFrame.current = false
    canvas.style.opacity = '0'
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }, [])

  // Draw the exact cached ImageBitmap for `time` (video-based fallback). Returns true on hit.
  const drawFromCache = useCallback((time) => {
    const cache  = frameCacheRef.current
    const canvas = thumbnailRef.current
    if (!cache.size || !canvas) return false
    const target = Math.round(time)
    const exact = cache.get(target)
    if (!exact) return false
    try {
      canvas.getContext('2d').drawImage(exact, 0, 0, canvas.width, canvas.height)
      thumbHasFrame.current = true
      canvas.style.opacity = '1'
      return true
    } catch { return false }
  }, [])

  // Kick off a background JPEG load for `sec` from the provider's thumbnail API.
  // Each image is ~5–15 KB — orders of magnitude smaller than an HLS segment.
  // No crossOrigin header: we only call drawImage (no canvas readback), so CORS
  // is not required and setting it would break CDNs without CORS headers.
  const preloadImg = useCallback((sec) => {
    if (!thumbUrlFor || imgCacheRef.current.has(sec)) return
    // Evict oldest entries when the img cache exceeds the same cap as frameCacheRef.
    // Each HTMLImageElement holds ~50–200 KB; uncapped cache can exhaust browser RAM
    // for long films (e.g. 3-hour film × 1 frame/sec = 10,800 potential entries).
    if (imgCacheRef.current.size >= MAX_FRAME_CACHE_ENTRIES) {
      const oldestKey = imgCacheRef.current.keys().next().value
      const oldestImg = imgCacheRef.current.get(oldestKey)
      if (oldestImg) oldestImg.src = ''  // release browser memory for the decoded bitmap
      imgCacheRef.current.delete(oldestKey)
    }
    imgCacheRef.current.set(sec, null)       // mark pending so we don't double-request
    const img = new Image()
    img.dataset.sec = String(sec)
    img.onload  = () => imgCacheRef.current.set(sec, img)
    img.onerror = () => imgCacheRef.current.delete(sec)  // allow retry
    img.src = thumbUrlFor(sec)
  }, [thumbUrlFor])

  // Draw the exact loaded JPEG thumbnail for `time`. Returns true on hit.
  const drawFromImgCache = useCallback((time, allowNearest = false) => {
    const canvas = thumbnailRef.current
    if (!canvas) return false
    const target = Math.round(time)
    const exact = imgCacheRef.current.get(target)
    if (exact?.complete && exact.naturalWidth) {
      try {
        canvas.getContext('2d').drawImage(exact, 0, 0, canvas.width, canvas.height)
        thumbHasFrame.current = true
        canvas.style.opacity = '1'
        return true
      } catch { return false }
    }
    if (!allowNearest) return false

    let best = null, bestDist = Infinity
    for (const [sec, img] of imgCacheRef.current) {
      if (!img?.complete || !img.naturalWidth) continue   // skip pending / failed
      const d = Math.abs(sec - target)
      if (d < bestDist) { bestDist = d; best = img }
    }
    if (!best) return false
    try {
      canvas.getContext('2d').drawImage(best, 0, 0, canvas.width, canvas.height)
      thumbHasFrame.current = true
      canvas.style.opacity = '1'
      return true
    } catch { return false }
  }, [])

  const cleanupHls = useCallback(() => {
    if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null }
    clearTimeout(networkRetryTimerRef.current)
    networkRetryCountRef.current = 0
    mediaRetryCountRef.current   = 0
    hiddenPrevLevelRef.current   = null
  }, [])

  const autoPlayAndResume = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (STORAGE_KEY && !didSeek.current) {
      const saved = parseFloat(localStorage.getItem(STORAGE_KEY) || '0')
      if (saved > 5 && isFinite(saved)) {
        v.currentTime = saved
        if (saved >= 30) setResumedAt(saved)
      }
      didSeek.current = true
    }
    // Autoplay may be blocked until the user interacts — that's expected, so only
    // log it (don't surface). Real stream failures show via the HLS error handler.
    v.play().catch((err) => console.warn('[player] autoplay blocked:', err?.name))
  }, [STORAGE_KEY])

  const attachNativeSource = useCallback((v, nextSrc, mode = '') => {
    v.src = nextSrc
    setStreamMode(mode)
    setActiveQualityLabel(mode === 'native-hls' ? 'Native HLS' : '')
    if (mode === 'native-hls') {
      setQualityOptions([])
      setQualityValue('auto')
    }
    v.addEventListener('loadedmetadata', autoPlayAndResume, { once: true })
    return () => v.removeEventListener('loadedmetadata', autoPlayAndResume)
  }, [autoPlayAndResume])

  const attachHlsSource = useCallback((v, nextSrc) => {
    // Start lower and buffer less aggressively on cellular/save-data connections —
    // faster first frame, less wasted data if the user abandons the video early.
    const { slow: slowConn } = getConnectionInfo()
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: Boolean(isLive),
      backBufferLength: 90,
      maxBufferLength: slowConn ? 30 : 60,
      maxMaxBufferLength: slowConn ? 60 : 120,
      startLevel: slowConn ? 0 : -1,
    })

    networkRetryCountRef.current = 0
    mediaRetryCountRef.current   = 0

    setStreamMode('hls')
    setActiveQualityLabel('Auto')
    hls.loadSource(nextSrc)
    hls.attachMedia(v)
    hlsRef.current = hls

    hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
      const levels = data.levels || []
      const maxQualityHeight = maxQualityHeightRef.current

      // Apply plan quality cap (and Data saver) and expose only the allowed levels in the picker
      const dataSaver = dataSaverRef.current
      const visibleLevels = applyQualityCap(hls, levels, maxQualityHeight, { dataSaver })
      setQualityOptions(visibleLevels.map((l) => ({ value: String(levels.indexOf(l)), label: qualityLabel(l) })))
      setQualityValue(dataSaver ? 'saver' : 'auto')
      setActiveQualityLabel(visibleLevels.length ? `Auto · ${visibleLevels.length} levels` : 'Auto')

      // Restore saved quality preference (Data saver wins over a saved manual pick)
      const savedHeight = parseInt(localStorage.getItem('dhara_quality') || '0')
      if (!dataSaver && savedHeight > 0 && (maxQualityHeight === null || savedHeight <= maxQualityHeight)) {
        const targetIdx = levels.findIndex((l) => l.height === savedHeight)
        if (targetIdx >= 0) {
          hls.currentLevel = targetIdx
          setQualityValue(String(targetIdx))
        }
      }

      autoPlayAndResume()
    })

    hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
      const level = hls.levels?.[data.level]
      if (level) {
        setActiveQualityLabel(qualityLabel(level))
        const newH = level.height
        const prevH = prevQualityHeightRef.current
        if (prevH !== null && prevH !== newH && newH) {
          showHintRef.current?.(`${newH > prevH ? '↑' : '↓'} ${newH}p`)
        }
        prevQualityHeightRef.current = newH ?? null
      }
    })

    // A successful fragment load means the connection has recovered — reset both
    // retry counters so a later, unrelated failure starts its backoff from zero.
    hls.on(Hls.Events.FRAG_LOADED, () => {
      networkRetryCountRef.current = 0
      mediaRetryCountRef.current   = 0
    })

    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return

      // Always log the real cause — silent failures make CDN/token issues
      // (403s, expired tokens, wrong pull zone) impossible to diagnose.
      const httpCode = data.response?.code
      console.error('[hls:fatal]', data.type, data.details, httpCode ? `HTTP ${httpCode}` : '', data.url || '')

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        clearTimeout(networkRetryTimerRef.current)
        // A 403/401 won't recover by retrying — the CDN is rejecting the request
        // (token auth misconfigured, expired link, or unsigned URL). Surface it.
        if (httpCode === 403 || httpCode === 401) {
          setPlayerError('This stream was blocked by the CDN (access denied). The link may have expired — please refresh.')
          return
        }
        if (networkRetryCountRef.current >= MAX_NETWORK_RETRIES) {
          setPlayerError('Lost connection to the stream. Please retry.')
          return
        }
        // Exponential backoff (1s, 2s, 4s, 8s, 16s) instead of hammering the CDN
        // in a tight retry loop on a dead/flaky connection.
        const delay = 1000 * 2 ** networkRetryCountRef.current
        networkRetryCountRef.current += 1
        setPlayerError('')
        showHintRef.current?.('Reconnecting…')
        networkRetryTimerRef.current = setTimeout(() => hls.startLoad(), delay)
        return
      }

      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        if (mediaRetryCountRef.current >= MAX_MEDIA_RETRIES) {
          setPlayerError('Playback failed. Please retry.')
          return
        }
        mediaRetryCountRef.current += 1
        setPlayerError('')
        hls.recoverMediaError()
        return
      }

      setPlayerError('Playback failed. Please retry.')
    })

    return cleanupHls
  }, [autoPlayAndResume, cleanupHls])

  useEffect(() => {
    const v = videoRef.current
    if (!src || !v) return
    setPlayerError('')
    setQualityOptions([])
    setQualityValue('auto')
    setActiveQualityLabel('')
    setStreamMode('')
    didSeek.current = false
    cleanupHls()

    if (isHlsSource(src)) {
      if (Hls.isSupported()) {
        return attachHlsSource(v, src)
      }
      if (v.canPlayType('application/vnd.apple.mpegurl')) {
        return attachNativeSource(v, src, 'native-hls')
      }
      // HLS unsupported — fall back to the MP4 rendition served by Bunny's
      // MP4 fallback encoding (enabled for older devices / non-HLS browsers).
      if (mp4FallbackUrl) {
        return attachNativeSource(v, mp4FallbackUrl, 'mp4-fallback')
      }
      setPlayerError('This browser cannot play HLS streams.')
      return undefined
    }
    return attachNativeSource(v, src)
  }, [src, mp4FallbackUrl, cleanupHls, attachHlsSource, attachNativeSource])

  // Re-apply the plan cap if it changes while a stream is attached (e.g. the
  // cap arrives after the manifest, or the user's plan changes mid-session).
  useEffect(() => {
    const hls = hlsRef.current
    if (!hls || !hls.levels?.length) return
    const levels = hls.levels
    const visibleLevels = applyQualityCap(hls, levels, maxQualityHeight, { dataSaver: prefs.dataSaver })
    setQualityOptions(visibleLevels.map((l) => ({ value: String(levels.indexOf(l)), label: qualityLabel(l) })))
  }, [maxQualityHeight, prefs.dataSaver])

  // Clear all thumbnail caches when src changes
  useEffect(() => {
    imgCacheRef.current.clear()
    clearFrameCache(frameCacheRef.current)
  }, [src])

  // Load src into the hidden thumbnail video (crossOrigin allows canvas capture).
  // Deferred until the user first hovers/touches the progress bar: starting it on
  // mount meant every viewer downloaded a second copy of the stream (extra CDN
  // bandwidth) whether or not they ever scrubbed.
  useEffect(() => {
    const tv = thumbVideoRef.current
    if (!tv || !src || !progressTouched) return
    if (thumbHlsRef.current) { thumbHlsRef.current.destroy(); thumbHlsRef.current = null }

    if (isHlsSource(src) && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: false, maxBufferLength: 10, backBufferLength: 0, startLevel: 0 })
      hls.loadSource(src)
      hls.attachMedia(tv)
      // Force the lowest quality level for thumbnail video — smallest segments
      // means fastest seek → faster frame capture across the whole timeline.
      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        const levels = data.levels || []
        if (levels.length > 1) {
          const lowest = levels.reduce((min, l, i) => (l.bitrate < levels[min].bitrate ? i : min), 0)
          hls.currentLevel = lowest
        }
      })
      thumbHlsRef.current = hls
    } else {
      tv.src = src
    }
    return () => { if (thumbHlsRef.current) { thumbHlsRef.current.destroy(); thumbHlsRef.current = null } }
  }, [src, progressTouched])

  useEffect(() => {
    if (playing) {
      saveTimer.current = setInterval(saveProgress, 10_000)
    } else {
      clearInterval(saveTimer.current)
      saveProgress()
    }
    return () => clearInterval(saveTimer.current)
  }, [playing, saveProgress])

  // Primary thumbnail approach: preload provider JPEG thumbnails every 1 s across the
  // full timeline. Each image is ~5–15 KB (vs HLS segments at 500 KB–5 MB), so the
  // browser fetches them ~50× faster. Requests are staggered to avoid a CDN burst.
  useEffect(() => {
    if (duration <= 0 || !thumbUrlFor || !preloadImg) return
    const STEP = 1
    let pos = 0
    const timer = setInterval(() => {
      if (pos >= duration) { clearInterval(timer); return }
      preloadImg(Math.floor(pos))
      pos += STEP
    }, 45)
    return () => clearInterval(timer)
  }, [duration, thumbUrlFor, preloadImg])

  // Fallback harvest: seek the thumb video through the timeline when no Bunny
  // thumbnail API is available (non-Bunny hosts or localhost dev). Deferred
  // until the viewer actually touches the progress bar — most viewers never
  // scrub, so starting this unconditionally on mount wasted a full extra
  // lowest-quality stream's worth of background bandwidth per session.
  useEffect(() => {
    if (!progressTouched || duration <= 0 || thumbUrlFor) return   // skip when JPEG approach is active
    const tv = thumbVideoRef.current
    if (!tv) return

    const HARVEST_STEP = 1    // one frame per second
    let cancelled = false

    const harvest = async () => {
      for (let pos = 0; pos < duration; pos += HARVEST_STEP) {
        if (cancelled) break
        const sec = Math.floor(pos)
        if (frameCacheRef.current.has(sec)) continue

        // Yield the thumb video to the user's interactive hover/drag seek — wait
        // until they leave the progress bar before resuming background harvesting.
        while (hoverTimeRef.current !== null && !cancelled) {
          await new Promise(r => setTimeout(r, 150))
        }
        if (cancelled) break

        await new Promise(resolve => {
          tv.currentTime = pos
          const onSeeked = () => resolve()
          tv.addEventListener('seeked', onSeeked, { once: true })
          // Safety timeout — skip a position if it stalls for over 3 s
          setTimeout(resolve, 3000)
        })
        if (cancelled) break

        try {
          const bmp = await createImageBitmap(tv, { resizeWidth: 160, resizeHeight: 90 })
          setCachedFrame(frameCacheRef.current, sec, bmp)
        } catch {
          const c = document.createElement('canvas')
          c.width = 160; c.height = 90
          try { c.getContext('2d').drawImage(tv, 0, 0, 160, 90); setCachedFrame(frameCacheRef.current, sec, c) } catch {}
        }
      }
    }

    harvest()
    return () => { cancelled = true }
  }, [duration, progressTouched])

  // Build a per-second frame cache using requestVideoFrameCallback.
  // Playback frame cache via rVFC — fallback only when no Bunny thumbnail API.
  useEffect(() => {
    if (thumbUrlFor) return   // JPEG approach covers this
    const v = videoRef.current
    clearFrameCache(frameCacheRef.current)
    if (!v?.requestVideoFrameCallback) return

    let lastSec = -1
    const onFrame = (_, meta) => {
      const sec = Math.floor(meta.mediaTime)
      if (sec !== lastSec && !frameCacheRef.current.has(sec)) {
        lastSec = sec
        createImageBitmap(v, { resizeWidth: 160, resizeHeight: 90 })
          .then(bmp => setCachedFrame(frameCacheRef.current, sec, bmp))
          .catch(() => {
            // createImageBitmap with resize options unsupported — fall back to canvas
            const c = document.createElement('canvas')
            c.width = 160; c.height = 90
            try { c.getContext('2d').drawImage(v, 0, 0, 160, 90); setCachedFrame(frameCacheRef.current, sec, c) } catch {}
          })
      }
      rVFCRef.current = v.requestVideoFrameCallback(onFrame)
    }
    rVFCRef.current = v.requestVideoFrameCallback(onFrame)
    return () => {
      if (rVFCRef.current && v.cancelVideoFrameCallback) {
        v.cancelVideoFrameCallback(rVFCRef.current)
        rVFCRef.current = null
      }
    }
  }, [src])

  useEffect(() => {
    const onFs = () => setFullscreen(
      Boolean(document.fullscreenElement || document.webkitFullscreenElement)
    )
    // iOS video-level fullscreen fires on the video element, not the document
    const v = videoRef.current
    const onWebKitBegin = () => setFullscreen(true)
    const onWebKitEnd   = () => setFullscreen(false)
    document.addEventListener('fullscreenchange',        onFs)
    document.addEventListener('webkitfullscreenchange',  onFs)
    v?.addEventListener('webkitbeginfullscreen', onWebKitBegin)
    v?.addEventListener('webkitendfullscreen',   onWebKitEnd)
    return () => {
      document.removeEventListener('fullscreenchange',       onFs)
      document.removeEventListener('webkitfullscreenchange', onFs)
      v?.removeEventListener('webkitbeginfullscreen', onWebKitBegin)
      v?.removeEventListener('webkitendfullscreen',   onWebKitEnd)
    }
  }, [])

  // Auto-enter fullscreen when phone rotates to landscape while playing
  useEffect(() => {
    if (typeof window === 'undefined') return
    const enterFsIfLandscape = (isLandscape) => {
      const el = containerRef.current
      if (!el) return
      if (isLandscape && !document.fullscreenElement && !fullscreen) {
        el.requestFullscreen?.().catch(() => {})
      }
    }

    if (window.screen?.orientation) {
      const onOrientationChange = () => {
        const angle = window.screen.orientation?.angle ?? 0
        enterFsIfLandscape(angle === 90 || angle === 270)
      }
      window.screen.orientation.addEventListener('change', onOrientationChange)
      return () => window.screen.orientation.removeEventListener('change', onOrientationChange)
    }

    // iOS Safari doesn't implement the Screen Orientation API at all, so the
    // branch above silently never fires there — fall back to matchMedia,
    // which Safari does support, so rotate-to-fullscreen still works on iPhone/iPad.
    const mq = window.matchMedia('(orientation: landscape)')
    const onMqChange = (e) => enterFsIfLandscape(e.matches)
    mq.addEventListener('change', onMqChange)
    return () => mq.removeEventListener('change', onMqChange)
  }, [fullscreen])

  // Sample dominant color from video frame every 2s while playing; drives ambient glow
  useEffect(() => {
    if (!playing || !poster) return
    const canvas = ambientCanvasRef.current
    const video  = videoRef.current
    if (!canvas || !video) return

    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    let cancelled = false

    const sample = () => {
      if (cancelled) return
      if (video.readyState >= 2) {
        try {
          ctx.drawImage(video, 0, 0, 4, 3)
          const d = ctx.getImageData(0, 0, 4, 3).data
          let r = 0, g = 0, b = 0
          for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i+1]; b += d[i+2] }
          const n = d.length / 4
          r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n)
          const grey = (r + g + b) / 3
          const boost = 1.6
          r = Math.min(255, Math.round(grey + (r - grey) * boost))
          g = Math.min(255, Math.round(grey + (g - grey) * boost))
          b = Math.min(255, Math.round(grey + (b - grey) * boost))
          setAmbientColor(`rgba(${r},${g},${b},0.55)`)
        } catch { /* cross-origin frame — skip */ }
      }
      ambientRafRef.current = setTimeout(sample, 2000)
    }
    sample()
    return () => { cancelled = true; clearTimeout(ambientRafRef.current) }
  }, [playing])

  useEffect(() => {
    if (!playing) setAmbientColor(null)
  }, [playing])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate
  }, [playbackRate])

  // While the thumbnail tooltip is visible, poll at ~30 fps to redraw from the
  // JPEG image cache. This makes the thumbnail update the instant a JPEG finishes
  // loading — no extra state, no re-renders needed.
  useEffect(() => {
    if (!thumbUrlFor) return
    let rafId
    const poll = () => {
      const t = hoverTimeRef.current
      if (t !== null) drawFromImgCache(t)
      rafId = requestAnimationFrame(poll)
    }
    rafId = requestAnimationFrame(poll)
    return () => cancelAnimationFrame(rafId)
  }, [thumbUrlFor, drawFromImgCache])

  // ── Seek / drag ─────────────────────────────────────────────────────────────

  // Seek the hidden thumb video and capture the EXACT frame using
  // requestVideoFrameCallback — fires only when the compositor has the new frame,
  // never before. On rapid hover/drag the previous pending rVFC is cancelled so we
  // never draw a stale frame. After capture, if the user moved further while we were
  // loading, we cascade-seek to the latest requested time.
  const seekThumbTo = useCallback((time) => {
    const tv = thumbVideoRef.current
    if (!tv) return

    hoverTimeRef.current = time
    const requestedTime = time

    // Cancel any previously-registered frame callback before seeking again
    if (thumbRVFCRef.current && tv.cancelVideoFrameCallback) {
      tv.cancelVideoFrameCallback(thumbRVFCRef.current)
      thumbRVFCRef.current = null
    }

    const captureLatest = () => {
      if (hoverTimeRef.current === null) return
      captureFrame(tv)

      const latest = hoverTimeRef.current
      if (latest !== null && Math.abs(tv.currentTime - latest) > 0.35) {
        seekThumbTo(latest)
      }
    }

    const onSeeked = () => {
      if (Math.abs(tv.currentTime - requestedTime) > 0.75) return
      if (tv.requestVideoFrameCallback) {
        thumbRVFCRef.current = tv.requestVideoFrameCallback(() => {
          thumbRVFCRef.current = null
          captureLatest()
        })
      } else {
        captureLatest()
      }
    }

    tv.addEventListener('seeked', onSeeked, { once: true })

    try {
      tv.currentTime = time
    } catch {
      tv.removeEventListener('seeked', onSeeked)
      return
    }

    if (!tv.requestVideoFrameCallback && !thumbSeekPending.current) {
      thumbSeekPending.current = true
      tv.addEventListener('seeked', () => {
        thumbSeekPending.current = false
      }, { once: true })
    }

    if (tv.requestVideoFrameCallback && tv.readyState >= 2 && Math.abs(tv.currentTime - time) < 0.15) {
      thumbRVFCRef.current = tv.requestVideoFrameCallback(() => {
        thumbRVFCRef.current = null
        captureLatest()
      })
    }
  }, [captureFrame])

  // Visual-only progress update — moves the fill and thumb without touching
  // v.currentTime. Used during drag so HLS.js isn't interrupted on every pixel.
  const updateProgressVisual = useCallback((clientX) => {
    const rect = progressRef.current?.getBoundingClientRect()
    if (!duration || !rect) return undefined

    const pct     = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const newTime = pct * duration
    const pctStr  = `${pct * 100}%`

    hoverTimeRef.current = newTime
    if (fillRef.current)  fillRef.current.style.width = pctStr
    if (thumbRef.current) thumbRef.current.style.left  = pctStr
    setHoverPct(pct * 100)
    setHoverTime(newTime)
    return newTime
  }, [duration])

  // Seek + visual update combined — used for click-to-position and drag-start.
  const seekFromClientX = useCallback((clientX) => {
    const v       = videoRef.current
    const newTime = updateProgressVisual(clientX)
    if (v && newTime !== undefined) v.currentTime = newTime
  }, [updateProgressVisual])

  const handleProgressHover = (e) => {
    if (isDragging) return
    if (!progressTouched) setProgressTouched(true)
    const rect = progressRef.current?.getBoundingClientRect()
    if (!rect) return
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const t   = pct * duration
    const sec = Math.round(t)
    setHoverPct(pct * 100)
    setHoverTime(t)
    hoverTimeRef.current = t
    cancelAnimationFrame(captureAnimRef.current)

    if (thumbUrlFor) {
      // Preload ±20 seconds at 1-second granularity in parallel (each ~10 KB JPEG).
      // Browser loads ~40 images simultaneously in ~20–50 ms total.
      const lo = Math.max(0, sec - 20)
      const hi = Math.min(Math.floor(duration), sec + 20)
      for (let s = lo; s <= hi; s++) preloadImg(s)
      // Draw nearest already-loaded JPEG immediately; exact frame appears as soon as
      // the browser finishes the one small HTTP request (typically <50 ms).
      drawFromImgCache(t)
      // Also register rVFC on thumb video as a precise fallback
      seekThumbTo(t)
    } else {
      if (!drawFromCache(t)) clearThumbnailCanvas()
      seekThumbTo(t)
    }
  }

  const handleProgressClick = useCallback((e) => {
    seekFromClientX(e.clientX)
    seekThumbTo(hoverTimeRef.current ?? 0)
  }, [seekFromClientX, seekThumbTo])

  const clearHoverPreview = useCallback(() => {
    if (isDragging) return
    setHoverTime(null)
    hoverTimeRef.current = null
    thumbHasFrame.current = false
    if (thumbnailRef.current) thumbnailRef.current.style.opacity = '0'
  }, [isDragging])

  const handleDragStart = (e) => {
    e.preventDefault()
    setIsDragging(true)
    if (!progressTouched) setProgressTouched(true)

    const startX = 'clientX' in e ? e.clientX : e.touches[0].clientX
    seekFromClientX(startX)
    seekThumbTo(hoverTimeRef.current ?? 0)   // exact frame via rVFC cascade

    const onMove = (ev) => {
      const cx = ev.touches ? ev.touches[0].clientX : ev.clientX
      updateProgressVisual(cx)           // visual only — no seek during drag
      const t   = hoverTimeRef.current
      const sec = Math.round(t ?? 0)
      if (thumbUrlFor) {
        // Preload ±10 seconds around current drag position
        const lo = Math.max(0, sec - 10)
        const hi = Math.min(Math.floor(duration), sec + 10)
        for (let s = lo; s <= hi; s++) preloadImg(s)
        drawFromImgCache(t)
        seekThumbTo(t)
      } else {
        if (!drawFromCache(t)) clearThumbnailCanvas()
        seekThumbTo(t)
      }
      if (navigator.vibrate && duration > 600) {
        const rect = progressRef.current?.getBoundingClientRect()
        if (rect) {
          const pct = Math.max(0, Math.min(1, (cx - rect.left) / rect.width))
          const chapter = Math.floor(pct * 10)
          if (chapter !== lastChapterRef.current) {
            lastChapterRef.current = chapter
            if (chapter > 0 && chapter < 10) navigator.vibrate(10)
          }
        }
      }
    }
    const onUp = () => {
      setIsDragging(false)
      // Commit the seek exactly once on release — avoids thrashing HLS.js
      // with hundreds of currentTime writes during a buffering drag.
      const finalTime = hoverTimeRef.current
      if (videoRef.current && finalTime !== null && finalTime !== undefined) {
        videoRef.current.currentTime = finalTime
      }
      hoverTimeRef.current = null
      lastChapterRef.current = -1
      // Cancel any pending thumb rVFC so it doesn't fire after drag ends
      const tv = thumbVideoRef.current
      if (thumbRVFCRef.current && tv?.cancelVideoFrameCallback) {
        tv.cancelVideoFrameCallback(thumbRVFCRef.current)
        thumbRVFCRef.current = null
      }
      window.removeEventListener('mousemove',   onMove)
      window.removeEventListener('mouseup',     onUp)
      window.removeEventListener('touchmove',   onMove)
      window.removeEventListener('touchend',    onUp)
      window.removeEventListener('touchcancel', onUp)
      dragCleanupRef.current = null
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup',   onUp)
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend',  onUp)
    // touchcancel fires when the OS interrupts the gesture (incoming call, notification
    // shade, etc.) — without this the drag listeners and isDragging state would stick.
    window.addEventListener('touchcancel', onUp)
    dragCleanupRef.current = onUp
  }

  // ── Controls ─────────────────────────────────────────────────────────────────
  const togglePlay = () => {
    const v = videoRef.current
    if (!v) return
    setShowSettings(false)
    if (v.paused) { v.play().catch((err) => console.warn('[player] play() rejected:', err?.name, err?.message)); setPlaying(true) }
    else          { v.pause(); setPlaying(false) }
  }

  const skip = (secs) => {
    const v = videoRef.current
    if (v) v.currentTime = Math.min(duration, Math.max(0, v.currentTime + secs))
  }

  const handleVolume = (e) => {
    const val = parseFloat(e.target.value)
    setVolume(val); setMuted(val === 0)
    if (videoRef.current) videoRef.current.volume = val
  }

  // CC button / C key: off ↔ the last language used (or the first track)
  const toggleSubtitles = () => {
    if (!hasSubs) return
    const next = subtitlesEnabled
      ? null
      : (tracks.find((t) => t.lang === prefs.subtitleLang) ?? tracks[0]).lang
    chooseSubtitles(next)
    showHintRef.current?.(next ? `Subtitles: ${tracks.find((t) => t.lang === next)?.label}` : 'Subtitles off')
  }
  const toggleSubsRef = useRef(null)
  toggleSubsRef.current = toggleSubtitles

  const toggleMute = () => {
    const v = videoRef.current
    if (!v) return
    v.muted = !v.muted
    setMuted(v.muted)
  }

  const toggleFullscreen = () => {
    const el = containerRef.current
    const v  = videoRef.current
    if (!el) return
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement)
    // `fullscreen` state also tracks iOS native video fullscreen (webkitEnterFullscreen),
    // which doesn't set document.fullscreenElement.
    if (!isFs && !fullscreen) {
      // Standard → webkit prefixed → iOS video-level fallback
      if      (el.requestFullscreen)            el.requestFullscreen().catch(() => {})
      else if (el.webkitRequestFullscreen)      el.webkitRequestFullscreen()
      else if (v?.webkitEnterFullscreen)        v.webkitEnterFullscreen()
    } else {
      if      (document.exitFullscreen)         document.exitFullscreen().catch(() => {})
      else if (document.webkitExitFullscreen)   document.webkitExitFullscreen()
      else if (v?.webkitExitFullscreen)         v.webkitExitFullscreen()
    }
  }

  const togglePip = async () => {
    const v = videoRef.current
    if (!v || !document.pictureInPictureEnabled) return
    try {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); setPipEnabled(false) }
      else                                  { await v.requestPictureInPicture();     setPipEnabled(true)  }
    } catch { setPipEnabled(false) }
  }

  const handleQualityChange = (val) => {
    setQualityValue(val)
    setPref('dataSaver', val === 'saver')
    if (hlsRef.current) {
      hlsRef.current.currentLevel = val === 'auto' || val === 'saver' ? -1 : Number(val)
      if (val === 'saver') {
        setActiveQualityLabel(`Data saver · up to ${DATA_SAVER_HEIGHT}p`)
        localStorage.removeItem('dhara_quality')
      } else if (val === 'auto') {
        setActiveQualityLabel('Auto')
        localStorage.removeItem('dhara_quality')
      } else {
        const selected = qualityOptions.find((opt) => opt.value === val)
        if (selected) setActiveQualityLabel(selected.label)
        const level = hlsRef.current.levels?.[Number(val)]
        if (level?.height) localStorage.setItem('dhara_quality', String(level.height))
      }
    }
  }

  const requestBuffering = useCallback(() => {
    clearTimeout(bufferingTimerRef.current)
    bufferingTimerRef.current = setTimeout(() => {
      const v = videoRef.current
      if (v && !v.paused && !v.ended && v.readyState < 3) setBuffering(true)
    }, 700)
  }, [])

  const clearBuffering = useCallback(() => {
    clearTimeout(bufferingTimerRef.current)
    setBuffering(false)
  }, [])

  const handleEnded = () => {
    setPlaying(false)
    setHasEnded(true)
    onPlayingChange?.(false)
    clearBuffering()
    if (STORAGE_KEY) {
      localStorage.removeItem(STORAGE_KEY)
      localStorage.removeItem(`${STORAGE_KEY}_dur`)
    }
    if (nextEp && onNextEp && nextEp.locked) {
      // Next episode needs a subscription: offer it, never autoplay into a paywall
      setShowCountdown(true)
    } else if (nextEp && onNextEp) {
      setCountdownSecs(COUNTDOWN_SECS)
      setShowCountdown(true)
      countdownTimerRef.current = setInterval(() => {
        setCountdownSecs((s) => {
          if (s <= 1) {
            clearInterval(countdownTimerRef.current)
            setShowCountdown(false)
            onNextEp()
            return COUNTDOWN_SECS
          }
          return s - 1
        })
      }, 1000)
    } else {
      onVideoEnded?.()
    }
  }

  const resetIdleTimer = useCallback(() => {
    setShowControls(true)
    clearTimeout(idleTimerRef.current)
    idleTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setShowControls(false)
    }, 3000)
  }, [])

  useEffect(() => () => clearTimeout(idleTimerRef.current), [])

  // Full screen / phone sideways: start the idle countdown as soon as the video
  // plays there, so the deck slides away even if the viewer never touches it.
  const autoHideMode = fullscreen || landscapePhone
  useEffect(() => {
    if (autoHideMode && playing) resetIdleTimer()
  }, [autoHideMode, playing, resetIdleTimer])

  useEffect(() => {
    setPauseScreenDue(false)
    if (playing || !hasPlayed) return undefined
    const t = setTimeout(() => setPauseScreenDue(true), PAUSE_SCREEN_DELAY_MS)
    return () => clearTimeout(t)
  }, [playing, hasPlayed, src])
  useEffect(() => { setHasPlayed(false); setHasEnded(false) }, [src])
  useEffect(() => () => clearTimeout(bufferingTimerRef.current), [])

  // Sync refs so keyboard handler always has fresh values without stale closures
  useEffect(() => { playingRef.current       = playing      }, [playing])
  useEffect(() => { volumeRef.current        = volume       }, [volume])
  useEffect(() => { mutedRef.current         = muted        }, [muted])
  useEffect(() => { showShortcutsRef.current = showShortcuts }, [showShortcuts])

  // Reset per-src state when source changes
  useEffect(() => {
    firstPlayRef.current = true
    setShowCountdown(false)
    setCountdownSecs(COUNTDOWN_SECS)
    clearInterval(countdownTimerRef.current)
    setUpNextDismissed(false)
  }, [src])

  // Persist volume preference across sessions
  useEffect(() => {
    const saved = parseFloat(localStorage.getItem('dhara_vol') ?? '1')
    const v = isFinite(saved) ? Math.max(0, Math.min(1, saved)) : 1
    setVolume(v)
    if (videoRef.current) videoRef.current.volume = v
  }, [])
  useEffect(() => { localStorage.setItem('dhara_vol', String(volume)) }, [volume])

  // Detect cast / AirPlay capability after video mounts
  useEffect(() => {
    const v = videoRef.current
    if (!v) return

    v.disableRemotePlayback = false
    v.setAttribute('x-webkit-airplay', 'allow')

    const hasWebKitAirPlay = typeof v.webkitShowPlaybackTargetPicker === 'function'
    const hasRemotePlayback = Boolean(v.remote && typeof v.remote.prompt === 'function')

    // AirPlay availability is known immediately on Safari.
    // For Chrome's RemotePlayback (Chromecast), v.remote always exists on any
    // <video> element — do NOT show the button until watchAvailability confirms
    // an actual receiver device is on the network.
    setCastAvailable(hasWebKitAirPlay)
    setCastConnected(Boolean(v.webkitCurrentPlaybackTargetIsWireless))

    const onWebKitAvailability = (event) => {
      setCastAvailable(event.availability === 'available' || hasWebKitAirPlay)
    }
    const onWebKitTargetChange = () => {
      setCastConnected(Boolean(v.webkitCurrentPlaybackTargetIsWireless))
    }
    const onConnect = () => setCastConnected(true)
    const onDisconnect = () => {
      setCastConnected(false)
      // Re-attach HLS.js if we had swapped to native src for casting
      if (hlsRef.current === null && isHlsSource(src) && Hls.isSupported()) {
        attachHlsSource(v, src)
      }
    }

    v.addEventListener('webkitplaybacktargetavailabilitychanged', onWebKitAvailability)
    v.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', onWebKitTargetChange)

    let watchId
    let cancelled = false

    if (hasRemotePlayback) {
      v.remote.addEventListener('connect', onConnect)
      v.remote.addEventListener('disconnect', onDisconnect)

      if (typeof v.remote.watchAvailability === 'function') {
        v.remote.watchAvailability((available) => {
          if (!cancelled) setCastAvailable(available || hasWebKitAirPlay)
        })
          .then((id) => { watchId = id })
          // watchAvailability can throw in some browsers when no Cast extension
          // is installed — just leave the button hidden (AirPlay already handled).
          .catch(() => {})
      }
    }

    return () => {
      cancelled = true
      if (hasRemotePlayback) {
        if (watchId !== undefined && typeof v.remote.cancelWatchAvailability === 'function') {
          v.remote.cancelWatchAvailability(watchId).catch(() => {})
        }
        v.remote.removeEventListener('connect', onConnect)
        v.remote.removeEventListener('disconnect', onDisconnect)
      }
      v.removeEventListener('webkitplaybacktargetavailabilitychanged', onWebKitAvailability)
      v.removeEventListener('webkitcurrentplaybacktargetiswirelesschanged', onWebKitTargetChange)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  // Shortcut hint: show a brief overlay label then auto-dismiss
  const showHint = useCallback((text) => {
    setShortcutHint(text)
    clearTimeout(shortcutHintTimer.current)
    shortcutHintTimer.current = setTimeout(() => setShortcutHint(null), 800)
  }, [])

  const showRipple = useCallback((dir) => {
    setRippleDir(dir)
    clearTimeout(rippleTimerRef.current)
    rippleTimerRef.current = setTimeout(() => setRippleDir(null), 600)
  }, [])

  // Sync showHint into a ref so HLS event handlers can call it without stale closures
  useEffect(() => { showHintRef.current = showHint }, [showHint])

  // Cycle watermark position every 8 s (fade out → reposition → fade in via CSS animation + key)
  useEffect(() => {
    if (!watermarkText) return
    const t = setInterval(() => setWatermarkIdx((i) => (i + 1) % WATERMARK_POSITIONS.length), 8000)
    return () => clearInterval(t)
  }, [watermarkText])

  // Gesture indicator: show a brief label then auto-dismiss
  const showGestureIndicator = useCallback((text) => {
    setGestureIndicator(text)
    clearTimeout(gestureTimerRef.current)
    gestureTimerRef.current = setTimeout(() => setGestureIndicator(null), 1200)
  }, [])

  // Online / offline banner
  useEffect(() => {
    const onOnline  = () => setIsOffline(false)
    const onOffline = () => setIsOffline(true)
    window.addEventListener('online',  onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online',  onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  // Subtitle track mode
  useEffect(() => {
    const v = videoRef.current
    if (!v || !hasSubs) return
    for (const track of Array.from(v.textTracks)) {
      track.mode = track.language === activeSubLang ? 'showing' : 'hidden'
    }
  }, [hasSubs, trackKey, activeSubLang])

  // Stall detection: 3 consecutive frozen-frame checks → recover
  useEffect(() => {
    stallTimerRef.current = setInterval(() => {
      const v = videoRef.current
      if (!v || v.paused || v.ended || !hlsRef.current) return
      const t = v.currentTime
      if (t === lastTimeRef.current && v.readyState < 3) {
        stallCountRef.current += 1
        if (stallCountRef.current >= 3) {
          stallCountRef.current = 0
          showHintRef.current?.('Reconnecting…')
          hlsRef.current.recoverMediaError()
        }
      } else {
        stallCountRef.current = 0
      }
      lastTimeRef.current = t
    }, 3000)
    return () => clearInterval(stallTimerRef.current)
  }, [])

  // Page Visibility: drop to the lowest HLS level while backgrounded (tab switch,
  // app minimized, screen off) to save battery/data, then restore whatever level
  // (auto or a manual pick) was active before backgrounding once visible again.
  //
  // - Uses nextLevel, not currentLevel: the currentLevel setter flushes the
  //   buffer and forces a rebuffer on every tab switch.
  // - Remembers manualLevel (-1 = auto). The currentLevel getter returns the
  //   playing index even in auto mode, so restoring it locked ABR off for good.
  // - Skips picture-in-picture, where the page is hidden but the video is not.
  useEffect(() => {
    const onVisibility = () => {
      const hls = hlsRef.current
      if (!hls || !hls.levels?.length) return
      if (document.hidden) {
        if (document.pictureInPictureElement) return
        hiddenPrevLevelRef.current = hls.manualLevel
        hls.nextLevel = 0
      } else if (hiddenPrevLevelRef.current !== null) {
        hls.nextLevel = hiddenPrevLevelRef.current
        hiddenPrevLevelRef.current = null
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // MediaSession: lock-screen / Now Playing metadata + hardware controls (mobile
  // OS notification, Bluetooth headset buttons, smart-TV remotes). No-ops where
  // the API doesn't exist (Safari < 15, older Firefox).
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || 'Dhara',
      artwork: poster ? [{ src: poster, sizes: '512x512', type: 'image/jpeg' }] : [],
    })
  }, [title, poster])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
  }, [playing])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    const setHandler = (action, handler) => {
      try { ms.setActionHandler(action, handler) } catch { /* action unsupported in this browser */ }
    }
    setHandler('play',  () => { videoRef.current?.play().catch(() => {}) })
    setHandler('pause', () => { videoRef.current?.pause() })
    setHandler('seekbackward', (details) => {
      const v = videoRef.current
      if (v) v.currentTime = Math.max(0, v.currentTime - (details.seekOffset || 10))
    })
    setHandler('seekforward', (details) => {
      const v = videoRef.current
      if (v) v.currentTime = Math.min(v.duration || Infinity, v.currentTime + (details.seekOffset || 10))
    })
    setHandler('seekto', (details) => {
      const v = videoRef.current
      if (v && details.seekTime != null) v.currentTime = details.seekTime
    })
    setHandler('nexttrack', nextEp && onNextEp ? () => onNextEp() : null)
    return () => {
      setHandler('play', null)
      setHandler('pause', null)
      setHandler('seekbackward', null)
      setHandler('seekforward', null)
      setHandler('seekto', null)
      setHandler('nexttrack', null)
    }
  }, [nextEp, onNextEp])

  // Skip intro: show button when currentTime is inside intro window
  useEffect(() => {
    if (introStart == null || introEnd == null) { setShowSkipIntro(false); return }
    setShowSkipIntro(currentTime >= introStart && currentTime < introEnd)
  }, [currentTime, introStart, introEnd])

  // Persist playback speed across sessions
  useEffect(() => {
    const saved = parseFloat(localStorage.getItem('dhara_speed') || '1')
    const valid = [0.75, 1, 1.25, 1.5, 2].includes(saved) ? saved : 1
    setPlaybackRate(valid)
  }, [])
  useEffect(() => { localStorage.setItem('dhara_speed', String(playbackRate)) }, [playbackRate])

  // Keyboard shortcuts — Space/K play-pause, J/← -10s, L/→ +10s,
  // ↑↓ volume, M mute, F fullscreen, P PiP
  useEffect(() => {
    const onKey = (e) => {
      // Block browser save-page / view-source shortcuts while the player is mounted
      if ((e.ctrlKey || e.metaKey) && 'su'.includes(e.key.toLowerCase())) {
        e.preventDefault()
        return
      }
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return
      const v = videoRef.current
      if (!v) return
      // Show controls whenever any key is used — critical for TV remote navigation
      resetIdleTimer()
      switch (e.code) {
        case 'Space': case 'KeyK': {
          e.preventDefault()
          if (v.paused) { v.play().catch(() => {}); setPlaying(true);  showHint('▶') }
          else          { v.pause();                setPlaying(false); showHint('⏸') }
          break
        }
        case 'KeyJ': case 'ArrowLeft': {
          e.preventDefault()
          v.currentTime = Math.max(0, v.currentTime - 10)
          showHint('← 10s')
          break
        }
        case 'KeyL': case 'ArrowRight': {
          e.preventDefault()
          v.currentTime = Math.min(v.duration || 0, v.currentTime + 10)
          showHint('10s →')
          break
        }
        case 'ArrowUp': {
          e.preventDefault()
          const up = Math.min(1, (mutedRef.current ? 0 : volumeRef.current) + 0.1)
          setVolume(up); setMuted(false); v.volume = up; v.muted = false
          showHint(`Vol ${Math.round(up * 100)}%`)
          break
        }
        case 'ArrowDown': {
          e.preventDefault()
          const dn = Math.max(0, (mutedRef.current ? 0 : volumeRef.current) - 0.1)
          setVolume(dn); setMuted(dn === 0); v.volume = dn; v.muted = dn === 0
          showHint(`Vol ${Math.round(dn * 100)}%`)
          break
        }
        case 'KeyM': {
          e.preventDefault()
          v.muted = !v.muted; setMuted(v.muted)
          showHint(v.muted ? '🔇' : '🔊')
          break
        }
        case 'KeyF': {
          e.preventDefault()
          toggleFullscreen()
          break
        }
        case 'KeyP': {
          e.preventDefault()
          if (!document.pictureInPictureEnabled) break
          if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {})
          else v.requestPictureInPicture().catch(() => {})
          break
        }
        case 'KeyT': {
          e.preventDefault()
          onTheaterToggle?.()
          break
        }
        case 'KeyC': {
          e.preventDefault()
          if (!hasSubs) break
          toggleSubsRef.current?.()
          break
        }
        case 'KeyI': {
          if (!e.shiftKey) break
          e.preventDefault()
          setShowStats((s) => !s)
          break
        }
        case 'Escape': {
          setShowSettings(false)
          setShowShortcuts(false)
          setShowStats(false)
          break
        }
        default:
          if (e.key === '?') {
            e.preventDefault()
            setShowShortcuts((s) => !s)
          }
          break
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [showHint, resetIdleTimer, hasSubs])

  // Cleanup timers on unmount
  useEffect(() => () => {
    clearTimeout(clickTimerRef.current)
    clearTimeout(tapTimerRef.current)
    clearTimeout(shortcutHintTimer.current)
    clearInterval(countdownTimerRef.current)
    clearInterval(stallTimerRef.current)
    clearTimeout(gestureTimerRef.current)
    clearTimeout(longPressTimerRef.current)
    clearTimeout(rippleTimerRef.current)
    clearTimeout(ambientRafRef.current)
    if (volumeFadeRef.current) cancelAnimationFrame(volumeFadeRef.current)
    // If the component unmounts mid-drag (e.g. navigating away while scrubbing),
    // tear down the window-level drag listeners instead of leaking them.
    dragCleanupRef.current?.()
  }, [])

  // Cast / AirPlay
  const handleCast = async () => {
    const v = videoRef.current
    if (!v) return

    // Safari / iOS — AirPlay picker; v.src is already the real .m3u8 URL on
    // Safari (native HLS), so AirPlay works without any extra steps.
    if (typeof v.webkitShowPlaybackTargetPicker === 'function') {
      v.webkitShowPlaybackTargetPicker()
      return
    }

    // Chrome — W3C Remote Playback API (Chromecast, Cast-compatible devices).
    // Problem: when HLS.js is active the video element's src is a blob: MSE URL,
    // not the real .m3u8 — the Chromecast can't use a blob URL.
    // Fix: destroy HLS.js, set the real src, let the Chromecast's built-in HLS
    // player handle it. The 'disconnect' listener (in the cast useEffect) will
    // re-attach HLS.js when casting ends.
    if (v.remote && typeof v.remote.prompt === 'function') {
      const usingHls = Boolean(hlsRef.current)
      const resumeTime = v.currentTime
      if (usingHls && isHlsSource(src)) {
        cleanupHls()
        v.src = src
        v.currentTime = resumeTime
      }
      try {
        await v.remote.prompt()
      } catch (err) {
        // User dismissed, no devices found, or browser denied the prompt.
        // Restore HLS.js if we had torn it down.
        if (usingHls && isHlsSource(src) && !v.remote?.state?.startsWith('connect')) {
          attachHlsSource(v, src)
          // Restore playhead after HLS re-parses the manifest
          v.addEventListener('loadedmetadata', () => { v.currentTime = resumeTime }, { once: true })
        }
        if (err?.name !== 'NotAllowedError') {
          showHint('No cast devices found')
        }
      }
    }
  }

  // Double-click to fullscreen; single-click to play/pause
  const handleVideoAreaClick = () => {
    // Belt-and-braces for browsers that still emit a click after a cancelled
    // touchend: touch input is fully handled by handleTouchEndPlayer.
    if (Date.now() - lastTouchEndAtRef.current < 700) return
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
      if (!document.fullscreenElement && !fullscreen) containerRef.current?.requestFullscreen?.()?.catch(() => {})
      else if (document.fullscreenElement) document.exitFullscreen?.()?.catch(() => {})
      else if (fullscreen) videoRef.current?.webkitExitFullscreen?.()
    } else {
      clickTimerRef.current = setTimeout(() => {
        clickTimerRef.current = null
        togglePlay()
      }, 220)
    }
  }

  // Mobile swipe gestures: vertical on left half = brightness, right half = volume, horizontal = seek
  const handleTouchStartPlayer = (e) => {
    // Tap landed on a button/input/link — let it run its own click/touch
    // handling untouched, instead of also feeding the gesture/tap pipeline
    // below (which previously double-fired togglePlay() via the trailing
    // synthetic click and could even trigger an unwanted fullscreen toggle).
    if (e.target.closest('button, input, a, [role="slider"]')) {
      touchOnControlRef.current = true
      return
    }
    touchOnControlRef.current = false

    resetIdleTimer()
    // Note: preventDefault() here is a no-op — React registers touchstart as a
    // passive listener. The synthetic click is suppressed in touchend instead.
    const touch = e.touches[0]
    gestureStartRef.current = { x: touch.clientX, y: touch.clientY }
    gestureTypeRef.current  = null
    gestureBaseRef.current  = null
    gestureSeekToRef.current = null

    longPressTimerRef.current = setTimeout(() => {
      if (navigator.vibrate) navigator.vibrate(30)
      setShowStats((s) => !s)
      gestureTypeRef.current = 'longpress'
    }, 2000)
  }

  const handleTouchMovePlayer = (e) => {
    if (touchOnControlRef.current) return
    const start = gestureStartRef.current
    if (!start) return
    const touch = e.touches[0]
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) clearTimeout(longPressTimerRef.current)

    if (!gestureTypeRef.current) {
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14) return
      const rect = containerRef.current?.getBoundingClientRect()
      const isLeft = rect && (touch.clientX - rect.left) / rect.width < 0.5
      // Volume / brightness swipes only in fullscreen or landscape. In the
      // portrait page view a vertical swipe scrolls the page instead.
      const immersive = fullscreen || window.matchMedia?.('(orientation: landscape)').matches
      if (Math.abs(dx) > Math.abs(dy) * 1.3) {
        gestureTypeRef.current = 'seek'
        gestureBaseRef.current = videoRef.current?.currentTime ?? 0
      } else if (!immersive) {
        gestureTypeRef.current = 'scroll'
        return
      } else if (isLeft) {
        gestureTypeRef.current = 'brightness'
        gestureBaseRef.current = videoBrightnessRef.current
      } else {
        gestureTypeRef.current = 'volume'
        gestureBaseRef.current = mutedRef.current ? 0 : volumeRef.current
      }
    }

    const type = gestureTypeRef.current
    const base = gestureBaseRef.current
    const rect = containerRef.current?.getBoundingClientRect()
    if (!type || base === null || !rect || type === 'longpress' || type === 'scroll') return

    if (type === 'seek') {
      const seekDelta = (dx / rect.width) * (videoRef.current?.duration || 0)
      const newTime = Math.max(0, Math.min(videoRef.current?.duration || 0, base + seekDelta))
      gestureSeekToRef.current = newTime
      const diff = Math.round(seekDelta)
      showGestureIndicator(diff >= 0 ? `+${diff}s` : `${diff}s`)
    } else if (type === 'brightness') {
      const nb = Math.max(0.1, Math.min(2, base - (dy / rect.height) * 2))
      videoBrightnessRef.current = nb
      setVideoBrightness(nb)
      showGestureIndicator(`☀ ${Math.round(nb * 100)}%`)
    } else if (type === 'volume') {
      const nv = Math.max(0, Math.min(1, base - (dy / rect.height) * 1.5))
      setVolume(nv); setMuted(nv === 0)
      if (videoRef.current) { videoRef.current.volume = nv; videoRef.current.muted = nv === 0 }
      showGestureIndicator(`🔊 ${Math.round(nv * 100)}%`)
    }
  }

  const handleTouchEndPlayer = (e) => {
    if (touchOnControlRef.current) {
      touchOnControlRef.current = false
      return
    }
    // Our tap/double-tap/swipe logic owns this touch. Cancelling touchend stops
    // the browser's follow-up click, which would otherwise reach
    // handleVideoAreaClick and run togglePlay() a second time (net: nothing).
    if (e.cancelable) e.preventDefault()
    lastTouchEndAtRef.current = Date.now()
    clearTimeout(longPressTimerRef.current)
    const type = gestureTypeRef.current
    gestureTypeRef.current  = null
    gestureStartRef.current = null
    gestureBaseRef.current  = null

    if (type === 'seek') {
      const seekTo = gestureSeekToRef.current
      gestureSeekToRef.current = null
      if (seekTo !== null && videoRef.current) {
        videoRef.current.currentTime = seekTo
        if (navigator.vibrate) navigator.vibrate(15)
      }
      return
    }
    if (type === 'brightness' || type === 'volume') {
      if (navigator.vibrate) navigator.vibrate(15)
      return
    }
    if (type === 'longpress' || type === 'scroll') return

    // Tap / double-tap
    resetIdleTimer()
    const v = videoRef.current
    if (!v) return
    if (!duration) { togglePlay(); return }   // metadata not loaded yet — plain tap = play/pause
    const touch = e.changedTouches[0]
    const rect  = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const pct = (touch.clientX - rect.left) / rect.width

    tapCountRef.current += 1
    clearTimeout(tapTimerRef.current)

    if (tapCountRef.current >= 2) {
      tapCountRef.current = 0
      if (pct < 0.35) {
        v.currentTime = Math.max(0, v.currentTime - 10)
        showRipple('left')
        if (navigator.vibrate) navigator.vibrate(15)
      } else if (pct > 0.65) {
        v.currentTime = Math.min(v.duration, v.currentTime + 10)
        showRipple('right')
        if (navigator.vibrate) navigator.vibrate(15)
      } else {
        togglePlay()
      }
    } else {
      tapTimerRef.current = setTimeout(() => {
        if (tapCountRef.current === 1) togglePlay()
        tapCountRef.current = 0
      }, 220)
    }
  }

  const handleRetry = () => {
    setPlayerError('')
    didSeek.current = false
    const v = videoRef.current
    if (!v || !src) return
    cleanupHls()
    v.pause(); v.removeAttribute('src'); v.load()
    setCurrentTime(0); setDuration(0); setBuffered(0)
    setPlaying(false); setBuffering(false); setShowSettings(false)
    queueMicrotask(() => {
      if (isHlsSource(src) && Hls.isSupported()) {
        attachHlsSource(v, src)
      } else if (isHlsSource(src) && v.canPlayType('application/vnd.apple.mpegurl')) {
        attachNativeSource(v, src, 'native-hls')
      } else {
        attachNativeSource(v, src)
      }
    })
  }

  // Controls sit in a deck below the picture. On the page it is always shown;
  // in full screen (and a phone held sideways) it slides away when idle and
  // the picture grows back to full size.
  const autoHide        = fullscreen || landscapePhone
  const chromeAwake     = showControls || !playing || isDragging
  const controlsVisible = !autoHide || chromeAwake
  const compact         = compactControls && !autoHide
  const showEpisodesBtn = autoHide
    ? Boolean(episodes?.length > 1 && onSelectEpisode)
    : Boolean(onShowEpisodes)
  const subsShortLabel  = !hasSubs ? 'Subtitles' : subtitlesEnabled ? activeSubLabel : 'Subtitles'

  // Paused for a moment: a title card over a dimmed frame — what you're
  // watching, Resume / Start over, and the next few episodes.
  const showPauseScreen = pauseScreenDue && !playing && hasPlayed && !hasEnded && !isDragging
    && !playerError && !showCountdown && !showSettings && !showEpisodes && !castConnected
  const pauseCard   = pauseInfo || (title ? { title } : null)

  // Keyboard users who paused land on Resume, so Enter / Space carries on.
  useEffect(() => {
    if (!showPauseScreen || !pauseCard) return
    // Touch screens skip this: a focus ring on a tap-only device is just noise.
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(hover: hover)').matches) return
    pauseResumeRef.current?.focus({ preventScroll: true })
  }, [showPauseScreen, !!pauseCard])  // eslint-disable-line react-hooks/exhaustive-deps
  const upNextEps   = Array.isArray(episodes) && onSelectEpisode
    ? episodes.map((ep, i) => ({ ep, i })).slice(activeEpisodeIndex + 1, activeEpisodeIndex + 5)
    : []

  return (
    <div
      ref={containerRef}
      className={`${styles.wrapper} ${fullscreen ? styles.fullscreen : ''} ${fillContainer ? styles.wrapperFill : ''} ${autoHide ? styles.wrapperAutoHide : ''} ${chromeAwake ? '' : styles.idle}`}
      style={{ '--cue-scale': CAPTION_SCALE[prefs.captionSize] ?? 1 }}
    >
      {/* Ambient glow — live color when playing, blurred poster when paused */}
      {(poster || ambientColor) && !fullscreen && (
        <div
          className={`${styles.ambientGlow} ${(!playing || ambientColor) ? styles.ambientGlowVisible : ''}`}
          style={ambientColor && playing
            ? { background: ambientColor, backgroundImage: 'none' }
            : { backgroundImage: `url(${poster})` }
          }
          aria-hidden="true"
        />
      )}
      {/* Hidden video used only for cross-origin thumbnail capture */}
      <video ref={thumbVideoRef} style={{ display: 'none' }} crossOrigin="anonymous" muted playsInline preload="metadata" />
      <canvas ref={ambientCanvasRef} width={4} height={3} style={{ display: 'none' }} aria-hidden="true" />

      {/* ── Video area ── */}
      <div
        className={styles.videoArea}
        onClick={handleVideoAreaClick}
        onContextMenu={(e) => e.preventDefault()}
        onTouchStart={handleTouchStartPlayer}
        onTouchMove={handleTouchMovePlayer}
        onTouchEnd={handleTouchEndPlayer}
        onMouseEnter={() => { setVideoHovered(true); resetIdleTimer() }}
        onMouseLeave={() => { setVideoHovered(false); setShowControls(true); clearTimeout(idleTimerRef.current) }}
        onMouseMove={resetIdleTimer}
      >
        {/* Back — a small round button in the corner that fades with the controls.
            The title lives in the deck (full screen) or on the page below. */}
        {onBack && (
          <button
            className={`${styles.backOverlayBtn} ${chromeAwake ? styles.backOverlayVisible : ''}`}
            onClick={(e) => { e.stopPropagation(); onBack() }}
            onTouchEnd={(e) => e.stopPropagation()}
            aria-label="Go back"
          >
            <ArrowLeft size={20} />
          </button>
        )}

        {/* Large center play button — before the first play, and when paused in
            full screen; on the page the deck's play button is right below. */}
        {!playing && !playerError && !showPauseScreen && (currentTime < 0.5 || autoHide) && (
          <button
            className={styles.centerPlayBtn}
            onClick={(e) => { e.stopPropagation(); togglePlay() }}
            onTouchEnd={(e) => e.stopPropagation()}
            aria-label="Play"
          >
            <Play size={32} fill="currentColor" style={{ marginLeft: 3 }} />
          </button>
        )}
        <video
          ref={videoRef}
          className={styles.video}
          crossOrigin="anonymous"
          disableRemotePlayback={false}
          x-webkit-airplay="allow"
          controlsList="nodownload"
          onContextMenu={(e) => e.preventDefault()}
          poster={poster}
          style={videoBrightness !== 1 ? { filter: `brightness(${videoBrightness})` } : undefined}
          onLoadedMetadata={(e) => {
            setDuration(e.target.duration)
            setVideoNaturalSize({ w: e.target.videoWidth, h: e.target.videoHeight })
          }}
          onWaiting={requestBuffering}
          onStalled={requestBuffering}
          onPlaying={clearBuffering}
          onCanPlay={clearBuffering}
          onCanPlayThrough={clearBuffering}
          onError={(e) => setPlayerError(mediaErrorMessage(e.currentTarget.error))}
          onTimeUpdate={(e) => {
            clearBuffering()
            setCurrentTime(e.target.currentTime)
            if (e.target.buffered.length) setBuffered(e.target.buffered.end(e.target.buffered.length - 1))
            if ('mediaSession' in navigator && !isLive && isFinite(e.target.duration) && e.target.duration > 0) {
              try {
                navigator.mediaSession.setPositionState({
                  duration:     e.target.duration,
                  playbackRate: e.target.playbackRate,
                  position:     Math.min(e.target.currentTime, e.target.duration),
                })
              } catch { /* state stale mid-seek — ignore */ }
            }
          }}
          onPlay={() => {
            setPlaying(true)
            setHasPlayed(true)
            setHasEnded(false)
            onPlayingChange?.(true)
            if (firstPlayRef.current && !mutedRef.current) {
              firstPlayRef.current = false
              const v = videoRef.current
              if (v) {
                const target = volumeRef.current
                v.volume = 0
                let start = null
                const tick = (ts) => {
                  if (!start) start = ts
                  const pct = Math.min(1, (ts - start) / 350)
                  if (videoRef.current) videoRef.current.volume = target * pct
                  if (pct < 1) volumeFadeRef.current = requestAnimationFrame(tick)
                }
                volumeFadeRef.current = requestAnimationFrame(tick)
              }
            } else {
              firstPlayRef.current = false
            }
          }}
          onPause={() => {
            setPlaying(false)
            onPlayingChange?.(false)
            if (volumeFadeRef.current) { cancelAnimationFrame(volumeFadeRef.current); volumeFadeRef.current = null }
          }}
          onEnded={handleEnded}
          playsInline
        >
          {tracks.map((t) => (
            <track key={`${t.lang}:${t.url}`} kind="subtitles" src={t.url} srcLang={t.lang} label={t.label} />
          ))}
        </video>

        {!playing && currentTime === 0 && poster && (
          <div className={styles.posterOverlay} style={{ backgroundImage: `url(${poster})` }} aria-hidden="true" />
        )}

        {buffering && !playerError && (
          <div className={styles.bufferingBadge}>
            <Loader2 size={14} className={styles.spin} /> Buffering…
          </div>
        )}

        {/* Casting ribbon — shown at top when AirPlay / Cast is active */}
        {castConnected && (
          <div className={styles.castingRibbon}>
            <Airplay size={14} />
            <span>Casting to TV</span>
            <button
              className={styles.castingStopBtn}
              onClick={(e) => { e.stopPropagation(); handleCast() }}
            >
              Stop
            </button>
          </div>
        )}

        {/* Offline banner */}
        {isOffline && (
          <div className={styles.offlineRibbon} aria-live="assertive">
            No internet connection — playback may stall
          </div>
        )}

        {/* Skip Intro button */}
        {showSkipIntro && (
          <button
            className={styles.skipIntroBtn}
            onClick={(e) => { e.stopPropagation(); if (videoRef.current && introEnd != null) videoRef.current.currentTime = introEnd }}
          >
            Skip Intro ›
          </button>
        )}

        {/* Swipe gesture indicator */}
        {gestureIndicator && (
          <div className={styles.gestureIndicator} aria-hidden="true">{gestureIndicator}</div>
        )}

        {/* Debug stats overlay — Shift+I or 2s long-press */}
        {showStats && (
          <div className={styles.statsOverlay} onClick={(e) => e.stopPropagation()}>
            <div className={styles.statRow}><span className={styles.statKey}>Resolution</span><span className={styles.statVal}>{videoNaturalSize.w > 0 ? `${videoNaturalSize.w}×${videoNaturalSize.h}` : '—'}</span></div>
            <div className={styles.statRow}><span className={styles.statKey}>Quality</span><span className={styles.statVal}>{activeQualityLabel || '—'}</span></div>
            <div className={styles.statRow}><span className={styles.statKey}>Buffer</span><span className={styles.statVal}>{Math.max(0, Math.round((buffered - currentTime) * 10) / 10)}s ahead</span></div>
            <div className={styles.statRow}><span className={styles.statKey}>Speed</span><span className={styles.statVal}>{playbackRate}×</span></div>
            <div className={styles.statRow}><span className={styles.statKey}>Mode</span><span className={styles.statVal}>{streamMode || '—'}</span></div>
          </div>
        )}

        {shortcutHint && (
          <div key={shortcutHint + Date.now()} className={styles.shortcutHint}>
            {shortcutHint}
          </div>
        )}

        {rippleDir && (
          <div key={rippleDir + Date.now()} className={`${styles.seekRipple} ${rippleDir === 'left' ? styles.seekRippleLeft : styles.seekRippleRight}`} aria-hidden="true">
            <div className={styles.seekRippleArrows}>
              {rippleDir === 'left' ? '‹‹' : '››'}
            </div>
            <span className={styles.seekRippleLabel}>10s</span>
          </div>
        )}

        {playerError && (
          <div className={styles.errorOverlay}>
            <p className={styles.errorTitle}>Playback Issue</p>
            <p className={styles.errorSub}>{playerError}</p>
            <button className={styles.retryBtn} onClick={(e) => { e.stopPropagation(); handleRetry() }}>
              <RotateCcw size={14} /> Retry
            </button>
          </div>
        )}

        {/* Invisible drifting watermark — embeds user identity in screen recordings */}
        {watermarkText && (
          <div
            key={watermarkIdx}
            className={styles.watermark}
            style={WATERMARK_POSITIONS[watermarkIdx]}
            aria-hidden="true"
          >
            {watermarkText}
          </div>
        )}

        {showPauseScreen && pauseCard && (
          <div
            className={styles.pauseScreen}
            role="group"
            aria-label={`Paused: ${pauseCard.title}`}
            onClick={(e) => { e.stopPropagation(); togglePlay() }}
          >
            <div
              className={styles.pauseCard}
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              <span className={styles.pauseKicker}>
                <Pause size={13} fill="currentColor" aria-hidden="true" /> Paused
              </span>
              <h2 className={styles.pauseTitle}>{pauseCard.title}</h2>
              {pauseCard.subtitle && <p className={styles.pauseSub}>{pauseCard.subtitle}</p>}
              {pauseCard.meta?.length > 0 && (
                <p className={styles.pauseMeta}>
                  {pauseCard.meta.map((m, i) => (
                    <span key={`${m}-${i}`} className={i === 0 && pauseCard.metaBadge ? styles.pauseBadge : undefined}>{m}</span>
                  ))}
                </p>
              )}
              {pauseCard.synopsis && <p className={styles.pauseSynopsis}>{pauseCard.synopsis}</p>}
              <div className={styles.pauseActions}>
                <button type="button" ref={pauseResumeRef} className={styles.pauseResumeBtn} onClick={togglePlay}>
                  <Play size={17} fill="currentColor" aria-hidden="true" />
                  {currentTime >= 5 ? `Resume from ${formatTime(currentTime)}` : 'Resume'}
                </button>
                {currentTime >= 5 && (
                  <button
                    type="button"
                    className={styles.pauseRestartBtn}
                    onClick={() => { if (videoRef.current) videoRef.current.currentTime = 0; togglePlay() }}
                  >
                    Start over
                  </button>
                )}
              </div>
              {duration > 0 && !isLive && (
                <div className={styles.pauseProgress}>
                  <span className={styles.pauseProgressBar} aria-hidden="true">
                    <span style={{ width: `${progress}%` }} />
                  </span>
                  {Math.max(1, Math.round(remaining / 60))} min left
                </div>
              )}
            </div>

            {upNextEps.length > 0 && (
              <div
                className={styles.pauseNext}
                onClick={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onTouchEnd={(e) => e.stopPropagation()}
              >
                <p className={styles.pauseNextHead}>Up next</p>
                <div className={styles.pauseNextRow}>
                  {upNextEps.map(({ ep, i }, k) => (
                    <button
                      key={ep.number}
                      type="button"
                      className={`${styles.pauseEp} ${k === 0 ? styles.pauseEpFirst : ''}`}
                      onClick={() => onSelectEpisode(i)}
                      aria-label={`Play episode ${ep.number}${ep.title ? `: ${ep.title}` : ''}`}
                    >
                      <span className={styles.pauseEpThumb}>
                        {ep.thumbUrl ? <img src={ep.thumbUrl} alt="" loading="lazy" /> : null}
                        {k === 0 && <span className={styles.pauseEpTag}>Next</span>}
                      </span>
                      <span className={styles.pauseEpTitle}>
                        E{ep.number}{ep.title ? ` · ${ep.title}` : ''}
                        {ep.duration && <span className={styles.pauseEpDur}> {ep.duration}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* "Up next" episode countdown — bottom-right, appears after video ends */}
        {showCountdown && nextEp?.locked && (
          <div
            className={styles.countdownOverlay}
            onClick={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Next episode needs a subscription"
          >
            <div className={styles.countdownInner}>
              <p className={styles.countdownLabel}>Up Next</p>
              <p className={styles.countdownTitle}>
                E{nextEp.number}{nextEp.title ? ` · ${nextEp.title}` : ''}
              </p>
              <p className={styles.countdownNote}>Subscribe to keep watching this series.</p>
              <div className={styles.countdownBtnGroup}>
                <button className={styles.countdownPlayNow} onClick={() => { setShowCountdown(false); onNextEp() }}>
                  Subscribe
                </button>
                <button className={styles.countdownCancel} onClick={() => setShowCountdown(false)}>
                  Not now
                </button>
              </div>
            </div>
          </div>
        )}

        {showCountdown && nextEp && !nextEp.locked && (
          <div
            className={styles.countdownOverlay}
            onClick={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
          >
            <div className={styles.countdownInner}>
              <p className={styles.countdownLabel}>Up Next</p>
              <p className={styles.countdownTitle}>
                E{nextEp.number}{nextEp.title ? ` · ${nextEp.title}` : ''}
              </p>
              <div className={styles.countdownTimer}>
                <svg className={styles.countdownRing} viewBox="0 0 36 36" aria-hidden="true">
                  <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2.5" />
                  <circle
                    cx="18" cy="18" r="15" fill="none"
                    stroke="#db2777" strokeWidth="2.5" strokeLinecap="round"
                    strokeDasharray={`${(countdownSecs / COUNTDOWN_SECS) * 94.25} 94.25`}
                    transform="rotate(-90 18 18)"
                  />
                  <text x="18" y="22.5" textAnchor="middle" className={styles.countdownNum}>{countdownSecs}</text>
                </svg>
              </div>
              <div className={styles.countdownBtnGroup}>
                <button
                  className={styles.countdownPlayNow}
                  onClick={() => { clearInterval(countdownTimerRef.current); setShowCountdown(false); onNextEp() }}
                >
                  Play Now
                </button>
                <button
                  className={styles.countdownCancel}
                  onClick={() => { clearInterval(countdownTimerRef.current); setShowCountdown(false) }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Resumed where the viewer left off — one tap to start over */}
        {resumedAt != null && !showPauseScreen && (
          <div className={styles.resumeChip} role="status" onClick={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
            <span>Resumed at {formatTime(resumedAt)}</span>
            <button
              type="button"
              className={styles.resumeChipBtn}
              onClick={() => { if (videoRef.current) videoRef.current.currentTime = 0; setResumedAt(null) }}
            >
              Start over
            </button>
          </div>
        )}

        {/* "Next episode" pill in the last 30 s (before the end-of-video countdown) */}
        {nextEp && onNextEp && !showCountdown && !showPauseScreen && !upNextDismissed && duration > 120
          && duration - currentTime <= 30 && duration - currentTime > 1 && (
          <UpNextPill
            nextEp={nextEp}
            locked={Boolean(nextEp.locked)}
            onPlay={() => onNextEp()}
            onDismiss={() => setUpNextDismissed(true)}
          />
        )}

        {/* Episode drawer — reachable in fullscreen without exiting */}
        {showEpisodes && episodes?.length > 0 && onSelectEpisode && (
          <EpisodesDrawer
            episodes={episodes}
            activeIndex={activeEpisodeIndex}
            onSelect={onSelectEpisode}
            onClose={() => setShowEpisodes(false)}
          />
        )}

        {/* Keyboard shortcut cheat-sheet — press ? to toggle */}
        {showShortcuts && (
          <div
            className={styles.shortcutsOverlay}
            onClick={(e) => { e.stopPropagation(); setShowShortcuts(false) }}
            onTouchEnd={(e) => e.stopPropagation()}
          >
            <div className={styles.shortcutsPanel} onClick={(e) => e.stopPropagation()}>
              <h3 className={styles.shortcutsTitle}>Keyboard Shortcuts</h3>
              <div className={styles.shortcutsGrid}>
                {[
                  { keys: ['Space', 'K'], action: 'Play / Pause'       },
                  { keys: ['J', '←'],     action: 'Rewind 10s'         },
                  { keys: ['L', '→'],     action: 'Forward 10s'        },
                  { keys: ['↑', '↓'],     action: 'Volume'             },
                  { keys: ['M'],           action: 'Mute'               },
                  { keys: ['F'],           action: 'Fullscreen'         },
                  { keys: ['T'],           action: 'Theater mode'       },
                  { keys: ['C'],           action: 'Subtitles / CC'     },
                  { keys: ['P'],           action: 'Picture in Picture' },
                  { keys: ['Shift+I'],     action: 'Debug stats'        },
                  { keys: ['?'],           action: 'Close this panel'   },
                ].map(({ keys, action }) => (
                  <div key={action} className={styles.shortcutRow}>
                    <div className={styles.shortcutKeys}>
                      {keys.map((k) => <kbd key={k} className={styles.kbdKey}>{k}</kbd>)}
                    </div>
                    <span className={styles.shortcutAction}>{action}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Settings panel — anchored to videoArea, not controlsBar, so
            position stays consistent across all aspect ratios and screen sizes */}
        {showSettings && controlsVisible && (
          <div
            className={styles.settingsBackdrop}
            onClick={(e) => { e.stopPropagation(); setShowSettings(false) }}
          />
        )}
        {showSettings && controlsVisible && (
          <div className={styles.settingsPanel} onClick={(e) => e.stopPropagation()}>

            {/* ── Home screen ── */}
            {settingsScreen === 'home' && (
              <div className={styles.settingsMenu}>
                <button className={styles.settingsMenuRow} onClick={() => setSettingsScreen('speed')}>
                  <span className={styles.settingsMenuLabel}>Speed</span>
                  <span className={styles.settingsMenuValue}>{playbackRate}×</span>
                  <ChevronRight size={14} className={styles.settingsMenuChevron} />
                </button>
                {qualityOptions.length > 0 && (
                  <button className={styles.settingsMenuRow} onClick={() => setSettingsScreen('quality')}>
                    <span className={styles.settingsMenuLabel}>Quality</span>
                    <span className={styles.settingsMenuValue}>
                      {qualityValue === 'auto' ? 'Auto' : qualityValue === 'saver' ? 'Data saver' : (qualityOptions.find(o => o.value === qualityValue)?.label ?? qualityValue)}
                    </span>
                    <ChevronRight size={14} className={styles.settingsMenuChevron} />
                  </button>
                )}
                <button
                  className={`${styles.settingsMenuRow} ${!hasSubs ? styles.settingsMenuRowDisabled : ''}`}
                  onClick={() => hasSubs && setSettingsScreen('subtitles')}
                  disabled={!hasSubs}
                >
                  <span className={styles.settingsMenuLabel}>Subtitles</span>
                  <span className={styles.settingsMenuValue}>{!hasSubs ? 'None' : activeSubLabel}</span>
                  {hasSubs && <ChevronRight size={14} className={styles.settingsMenuChevron} />}
                </button>
                {(onTheaterToggle || document.pictureInPictureEnabled || castAvailable) && (
                  <button className={styles.settingsMenuRow} onClick={() => setSettingsScreen('view')}>
                    <span className={styles.settingsMenuLabel}>View</span>
                    <span className={styles.settingsMenuValue}>
                      {theaterMode ? 'Theater' : pipEnabled ? 'PiP' : castConnected ? 'Casting' : ''}
                    </span>
                    <ChevronRight size={14} className={styles.settingsMenuChevron} />
                  </button>
                )}
              </div>
            )}

            {/* ── Speed screen ── */}
            {settingsScreen === 'speed' && (
              <>
                <div className={styles.settingsSubHeader}>
                  <button className={styles.settingsBackBtn} onClick={() => setSettingsScreen('home')} aria-label="Back to settings">
                    <ArrowLeft size={15} />
                  </button>
                  <span className={styles.settingsSubTitle}>Playback Speed</span>
                </div>
                <div className={styles.settingsList}>
                  {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((rate) => (
                    <button
                      key={rate}
                      className={`${styles.settingsListRow} ${playbackRate === rate ? styles.settingsListRowActive : ''}`}
                      aria-pressed={playbackRate === rate}
                      onClick={() => { setPlaybackRate(rate); setSettingsScreen('home') }}
                    >
                      <span className={styles.settingsListCheck}>
                        {playbackRate === rate && <Check size={13} />}
                      </span>
                      <span>{rate === 1 ? 'Normal' : `${rate}×`}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {/* ── Quality screen ── */}
            {settingsScreen === 'quality' && (
              <>
                <div className={styles.settingsSubHeader}>
                  <button className={styles.settingsBackBtn} onClick={() => setSettingsScreen('home')} aria-label="Back to settings">
                    <ArrowLeft size={15} />
                  </button>
                  <span className={styles.settingsSubTitle}>Video Quality</span>
                </div>
                <div className={styles.settingsList}>
                  {[
                    { value: 'auto', label: 'Auto' },
                    ...(qualityOptions.some((o) => Number(o.label?.match?.(/\d+/)?.[0]) > DATA_SAVER_HEIGHT) || qualityOptions.length === 0
                      ? [{ value: 'saver', label: `Data saver (up to ${DATA_SAVER_HEIGHT}p)` }]
                      : []),
                    ...qualityOptions,
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      className={`${styles.settingsListRow} ${qualityValue === opt.value ? styles.settingsListRowActive : ''}`}
                      aria-pressed={qualityValue === opt.value}
                      onClick={() => { handleQualityChange(opt.value); setSettingsScreen('home') }}
                    >
                      <span className={styles.settingsListCheck}>
                        {qualityValue === opt.value && <Check size={13} />}
                      </span>
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
                {maxQualityHeight != null && maxQualityHeight < 1080 && (
                  <p className={styles.settingsNote}>Your plan streams up to {maxQualityHeight}p.</p>
                )}
              </>
            )}

            {/* ── Subtitles screen ── */}
            {settingsScreen === 'subtitles' && (
              <>
                <div className={styles.settingsSubHeader}>
                  <button className={styles.settingsBackBtn} onClick={() => setSettingsScreen('home')} aria-label="Back to settings">
                    <ArrowLeft size={15} />
                  </button>
                  <span className={styles.settingsSubTitle}>Subtitles</span>
                </div>
                <div className={styles.settingsList}>
                  {[{ lang: null, label: 'Off' }, ...tracks].map(({ lang, label }) => (
                    <button
                      key={lang ?? 'off'}
                      className={`${styles.settingsListRow} ${activeSubLang === lang ? styles.settingsListRowActive : ''}`}
                      aria-pressed={activeSubLang === lang}
                      onClick={() => { chooseSubtitles(lang); setSettingsScreen('home') }}
                    >
                      <span className={styles.settingsListCheck}>
                        {activeSubLang === lang && <Check size={13} />}
                      </span>
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <div className={styles.settingsSubHeader}>
                  <span className={styles.settingsSubTitle}>Text size</span>
                </div>
                <div className={styles.captionSizeRow} role="group" aria-label="Subtitle text size">
                  {CAPTION_SIZES.map(({ id, label }) => (
                    <button
                      key={id}
                      className={`${styles.captionSizeBtn} ${prefs.captionSize === id ? styles.captionSizeBtnActive : ''}`}
                      aria-pressed={prefs.captionSize === id}
                      onClick={() => setPref('captionSize', id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {/* ── View screen ── */}
            {settingsScreen === 'view' && (
              <>
                <div className={styles.settingsSubHeader}>
                  <button className={styles.settingsBackBtn} onClick={() => setSettingsScreen('home')} aria-label="Back to settings">
                    <ArrowLeft size={15} />
                  </button>
                  <span className={styles.settingsSubTitle}>View</span>
                </div>
                <div className={styles.settingsList}>
                  {onTheaterToggle && (
                    <button
                      className={`${styles.settingsListRow} ${theaterMode ? styles.settingsListRowActive : ''}`}
                      onClick={(e) => { e.stopPropagation(); onTheaterToggle(); setShowSettings(false) }}
                    >
                      <MonitorPlay size={14} className={styles.settingsListIcon} />
                      <span>Theater mode</span>
                      {theaterMode && <span className={styles.settingsListBadge}>On</span>}
                    </button>
                  )}
                  {document.pictureInPictureEnabled && (
                    <button
                      className={`${styles.settingsListRow} ${pipEnabled ? styles.settingsListRowActive : ''}`}
                      onClick={(e) => { e.stopPropagation(); togglePip() }}
                    >
                      <PictureInPicture2 size={14} className={styles.settingsListIcon} />
                      <span>Picture in Picture</span>
                      {pipEnabled && <span className={styles.settingsListBadge}>On</span>}
                    </button>
                  )}
                  {castAvailable && (
                    <button
                      className={`${styles.settingsListRow} ${castConnected ? styles.settingsListRowActive : ''}`}
                      onClick={(e) => { e.stopPropagation(); handleCast() }}
                    >
                      <Airplay size={14} className={styles.settingsListIcon} />
                      <span>{castConnected ? 'Casting to TV' : 'Cast / AirPlay'}</span>
                      {castConnected && <span className={styles.settingsListBadge}>Live</span>}
                    </button>
                  )}
                </div>
              </>
            )}

          </div>
        )}
      </div>{/* end videoArea */}

      {/* ── Control deck — below the picture, never on it ── */}
      <div
        className={`${styles.deck} ${compact ? styles.deckCompact : ''} ${controlsVisible ? '' : styles.deckHidden}`}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => { clearTimeout(idleTimerRef.current); setShowControls(true) }}
        onMouseLeave={() => { if (autoHide) resetIdleTimer() }}
        onTouchStart={() => { if (autoHide) resetIdleTimer() }}
        data-testid="player-deck"
      >
        <div className={styles.trackRow}>
          {compact && (
            <button className={styles.miniPlayBtn} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />}
            </button>
          )}
          <span className={styles.timeElapsed}>{formatTime(currentTime)}</span>
          {playbackRate !== 1 && (
            <span className={styles.speedBadge}>{playbackRate}×</span>
          )}

          <div
            ref={progressRef}
            className={`${styles.progressTrack} ${isDragging ? styles.progressDragging : ''}`}
            onMouseDown={handleDragStart}
            onTouchStart={(e) => { e.stopPropagation(); handleDragStart(e) }}
            onTouchEnd={(e) => e.stopPropagation()}
            onMouseMove={handleProgressHover}
            onMouseLeave={clearHoverPreview}
            onClick={handleProgressClick}
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
            aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}${currentChapter ? `, ${currentChapter.title}` : ''}`}
          >
            {/* Running-stitch timeline: dashed bars, filled pink → amber as it plays */}
            <div className={styles.trackBars} aria-hidden="true">
              <div className={styles.progressBuffer} style={{ width: `${bufferPct}%` }} />
              <div ref={fillRef} className={styles.progressFill} style={{ width: `${progress}%` }} />
            </div>
            {duration > 0 && chapterList.slice(1).map((ch, i) => (
              <span
                key={ch.startSecs}
                className={`${styles.chapterTick} ${i + 1 <= chapterIdx ? styles.chapterTickPassed : ''}`}
                style={{ left: `${(ch.startSecs / duration) * 100}%` }}
                aria-hidden="true"
              />
            ))}
            <div ref={thumbRef} className={`${styles.progressThumb} ${isDragging ? styles.progressThumbDragging : ''}`} style={{ left: `${progress}%` }} />

            {hoverTime !== null && (
              <div
                className={styles.progressTooltip}
                style={{ left: `clamp(80px, ${hoverPct}%, calc(100% - 80px))` }}
              >
                <canvas ref={thumbnailRef} className={styles.thumbnailCanvas} width={160} height={90} />
                <span className={styles.tooltipTime}>{formatTime(hoverTime)}</span>
                {chapterList.length > 0 && chapterIndexAt(chapterList, hoverTime) >= 0 && (
                  <span className={styles.tooltipChapter}>{chapterList[chapterIndexAt(chapterList, hoverTime)].title}</span>
                )}
              </div>
            )}
          </div>

          {isLive ? (
            <div className={styles.livePill}>
              <span className={styles.liveDot} aria-hidden="true" />
              LIVE
            </div>
          ) : (
            <span className={styles.timeRemaining}>{duration > 0 ? `−${formatTime(remaining)}` : ''}</span>
          )}
          {isLive && duration > 0 && remaining > 30 && (
            <button
              className={styles.goLiveBtn}
              onClick={(e) => { e.stopPropagation(); if (videoRef.current) videoRef.current.currentTime = videoRef.current.duration }}
            >
              Go Live
            </button>
          )}
          {currentChapter && (
            <span className={styles.trackChapter} aria-hidden="true">
              Ch {chapterIdx + 1} · {currentChapter.title}
            </span>
          )}
        </div>

        {!compact && (
          <div className={styles.controlRow}>
            <div className={styles.transport}>
              <button className={styles.ctrlBtn} onClick={() => skip(-10)} aria-label="Rewind 10s">
                <Seek10Icon />
              </button>
              <button className={styles.ctrlBtnPrimary} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
                {playing
                  ? <Pause size={22} fill="currentColor" />
                  : <Play  size={22} fill="currentColor" style={{ marginLeft: 2 }} />}
              </button>
              <button className={styles.ctrlBtn} onClick={() => skip(10)} aria-label="Forward 10s">
                <Seek10Icon forward />
              </button>
              <div className={styles.volumeGroup}>
                <button className={styles.ctrlBtn} onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
                  {muted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
                </button>
                <input
                  type="range" min="0" max="1" step="0.05"
                  value={muted ? 0 : volume}
                  onChange={handleVolume}
                  className={styles.volumeSlider}
                  aria-label="Volume"
                />
              </div>
            </div>

            {(currentChapter || (autoHide && title)) && (
              <div className={styles.now}>
                {currentChapter ? (
                  <>
                    <span className={styles.nowKicker}>Chapter {chapterIdx + 1} of {chapterList.length}</span>
                    <span className={styles.nowTitle}>{currentChapter.title}</span>
                  </>
                ) : (
                  <span className={`${styles.nowTitle} ${styles.nowTitleShow}`}>{title}</span>
                )}
              </div>
            )}

            <div className={styles.actions}>
              {showEpisodesBtn && (
                <DeckButton
                  icon={<ListVideo size={20} />}
                  label="Episodes"
                  active={showEpisodes}
                  aria-expanded={autoHide ? showEpisodes : undefined}
                  onClick={() => {
                    if (!autoHide) { onShowEpisodes?.(); return }
                    setShowSettings(false); setShowEpisodes((o) => !o)
                  }}
                />
              )}
              <DeckButton
                icon={<Captions size={20} />}
                label={subsShortLabel}
                ariaLabel={!hasSubs ? 'No subtitles available' : `Subtitles: ${activeSubLabel}`}
                active={subtitlesEnabled}
                className={!hasSubs ? styles.labelBtnUnavailable : ''}
                aria-pressed={hasSubs ? subtitlesEnabled : undefined}
                title={!hasSubs ? 'No subtitles available' : 'Subtitles / CC'}
                disabled={!hasSubs}
                onClick={() => { if (!hasSubs) return; if (tracks.length > 1) { setShowSettings(true); setSettingsScreen('subtitles') } else toggleSubtitles() }}
              />
              <DeckButton
                icon={<Settings size={20} />}
                label="Settings"
                active={showSettings}
                onClick={() => { setShowSettings((o) => !o); setSettingsScreen('home') }}
              />
              <DeckButton
                icon={fullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
                label={fullscreen ? 'Exit' : 'Full screen'}
                ariaLabel={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                onClick={toggleFullscreen}
              />
              {nextEp && onNextEp && (
                <button
                  type="button"
                  className={styles.nextCard}
                  onClick={() => onNextEp()}
                  aria-label={`Next: episode ${nextEp.number}${nextEp.title ? `, ${nextEp.title}` : ''}${nextEp.locked ? ' (needs a subscription)' : ''}`}
                >
                  {nextEp.thumbUrl
                    ? <img src={nextEp.thumbUrl} alt="" className={styles.nextThumb} loading="lazy" />
                    : <span className={`${styles.nextThumb} ${styles.nextThumbEmpty}`} aria-hidden="true"><SkipForward size={16} /></span>}
                  <span className={styles.nextText} aria-hidden="true">
                    <span className={styles.nextKicker}>{nextEp.locked && <Lock size={11} />}Next</span>
                    <span className={styles.nextTitle}>E{nextEp.number}{nextEp.title ? ` · ${nextEp.title}` : ''}</span>
                  </span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
