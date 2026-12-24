import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Crown, Lock, MailCheck, Star, Play, VideoOff, RotateCcw } from 'lucide-react'
import VideoPlayer from '../components/VideoPlayer'
import PosterCard from '../components/PosterCard'
import TitleBlock from '../components/watch/TitleBlock'
import EpisodeList from '../components/watch/EpisodeList'
import { WatchSkeleton, WatchError } from '../components/watch/WatchStates'
import { episodeProgress, shareUrlFor } from '../components/watch/watchUtils'
import parts from '../components/watch/WatchParts.module.css'
import { fetchContentById, fetchStreamUrl, saveWatchProgress, recordView, fetchContent, rateContent, recordInteractionEvent, getShownVariant, sendStreamHeartbeat, endStreamSession, fetchWatchState, addToWatchlist, removeFromWatchlist } from '../services/api'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useScrolled } from '../hooks/useScrolled'
import { buildSubtitleTracks } from '../utils/subtitles'
import { useStore } from '../store/useStore'
import { cloudinaryTransform } from '../services/cloudinary'
import styles from './Watch.module.css'
import { readStoredStreamSession, storeStreamSession, clearStreamSession } from '../utils/streamSession'
import { progressId, progressKey, readLocalProgress, seedLocalProgress, findProgress, pickStartEpisode } from '../utils/progress'
import useDocumentTitle from '../hooks/useDocumentTitle'

const WATCH_STATE_WAIT_MS = 2500

/** Stream errors the page explains differently. */
function describeStreamError(err) {
  const msg = err?.message || ''
  if (msg.includes('TOO_MANY_STREAMS') || msg.includes('concurrent stream')) return { kind: 'screens', message: msg }
  if (err instanceof TypeError || err?.network || !navigator.onLine) return { kind: 'offline', message: 'Check your connection and try again.' }
  return { kind: 'generic', message: 'We couldn\'t start this video. Please try again in a moment.' }
}



function stripExtension(name = '') {
  return name.replace(/\.(mp4|mkv|mov|avi|webm|m4v|flv|wmv|ts|mts|3gp)$/i, '').trim()
}

export default function Watch() {
  const { id }   = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { isLoggedIn, isSubscribed, user, openPaywall, openVerifyEmailGate, openAuth, openItem, authLoading,
          subscriptionStatus, trialEndsAt, graceEndsAt, refreshProfile } = useStore()

  const [content,        setContent]       = useState(null)
  useDocumentTitle(content?.title ? stripExtension(content.title) : null)
  const [hlsUrl,           setHlsUrl]          = useState(null)
  const [mp4Url,           setMp4Url]           = useState(null)
  const [sessionId,        setSessionId]        = useState(null)
  const [maxQualityHeight, setMaxQualityHeight] = useState(null)
  const [activeSeason,     setActiveSeason]     = useState(0)  // index into content.seasons[]
  const [activeEp,         setActiveEp]         = useState(0)  // index into current season's episodes[]
  const [, setStreamTier]                        = useState(null)
  const [loading,          setLoading]          = useState(true)
  const [contentError,     setContentError]     = useState(null)   // null | 'notfound' | 'offline' | 'error'
  const [streamError,      setStreamError]      = useState(null)   // null | { kind, message }
  const streamArgsRef = useRef({ epNumber: null, seNumber: null })     // episode the live session belongs to
  const [related,        setRelated]       = useState([])
  const [loadAttempt,    setLoadAttempt]   = useState(0)
  const [streamAttempt,  setStreamAttempt] = useState(0)
  // The first episode to play is chosen once per title, after the viewer's
  // progress is known (or has taken too long), so the stream starts only once.
  const [watchStateReady, setWatchStateReady] = useState(false)
  const [startResolved,   setStartResolved]   = useState(false)
  const [theaterMode,    setTheaterMode]   = useState(false)
  const [showEndCard,    setShowEndCard]   = useState(false)
  const [watchState,     setWatchState]    = useState({ progress: [], userScore: null, episodeThumbs: {} })
  const [note,           setNote]          = useState('')   // short status under the actions
  // Desktop shows episodes / related titles in a right rail beside the player
  const wideLayout = useMediaQuery('(min-width: 1100px)')
  const phone      = useMediaQuery('(max-width: 767px)')
  // Phones: once the page is scrolled, the sticky player's deck shrinks to
  // play/pause + timeline so the episode list gets the screen.
  const pageScrolled = useScrolled(48)
  const episodeListRef = useRef(null)
  // Tracks which content+episode sessions have already had their view recorded
  // this mount. Key: `${id}-${episodeIndex}`. Prevents double-counting on re-renders.
  const viewRecordedRef = useRef(new Set())
  const milestoneRef = useRef(new Set())

  // ── Playing state ─────────────────────────────────────────────────────────────
  // The page scrolls freely while a video plays: on phones the player is sticky
  // at the top, on desktop the rail stays beside it. In theater mode and on
  // phones the navbar slides away while playing (body.video-playing).
  const playerWrapRef      = useRef(null)
  const [playerPlaying,    setPlayerPlaying] = useState(false)
  const landscapePhone = useMediaQuery('(orientation: landscape) and (max-height: 500px)')
  const immersive = theaterMode || phone || landscapePhone

  // Reset on a new video load (hlsUrl changes) or season/episode switch
  useEffect(() => {
    setPlayerPlaying(false)
    setShowEndCard(false)
  }, [hlsUrl])

  useEffect(() => {
    document.body.classList.toggle('video-playing', playerPlaying && immersive)
  }, [playerPlaying, immersive])

  // Always clean up the body class on unmount
  useEffect(() => () => { document.body.classList.remove('video-playing') }, [])

  useEffect(() => {
    setLoading(true)
    setRelated([])
    setStreamError(null)
    setContentError(null)
    setStartResolved(false)
    setWatchStateReady(false)
    setWatchState({ progress: [], userScore: null, episodeThumbs: {} })
    fetchContentById(id)
      .then((c) => {
        setContent(c)
        const genre = c.genre?.[0]
        fetchContent({ type: c.type, ...(genre ? { genre } : {}), sort: 'rating', page: 1, limit: 7 })
          .then((res) => {
            const items = Array.isArray(res) ? res : (res.items ?? [])
            setRelated(items.filter((r) => r._id !== id && r.id !== id).slice(0, 6))
          })
          .catch(() => {})
      })
      .catch((err) => setContentError(err instanceof TypeError || err?.network || !navigator.onLine ? 'offline' : (err?.status >= 500 ? 'error' : 'notfound')))
      .finally(() => setLoading(false))
  }, [id, loadAttempt])

  // Per-viewer data: episode progress, own rating, episode thumbnails.
  // Refreshed on every episode switch so watched bars stay current.
  useEffect(() => {
    if (authLoading) return
    if (!isLoggedIn) { setWatchStateReady(true); return }
    let cancelled = false
    const giveUp = setTimeout(() => { if (!cancelled) setWatchStateReady(true) }, WATCH_STATE_WAIT_MS)
    fetchWatchState(id)
      .then((ws) => {
        if (cancelled) return
        setWatchState({ progress: ws.progress || [], userScore: ws.userScore ?? null, episodeThumbs: ws.episodeThumbs || {} })
      })
      .catch(() => {})
      .finally(() => { clearTimeout(giveUp); if (!cancelled) setWatchStateReady(true) })
    return () => { cancelled = true; clearTimeout(giveUp) }
  }, [id, isLoggedIn, authLoading, activeSeason, activeEp])

  // Choose where to start: the episode in the link (?s=&e=), otherwise the one
  // the viewer was in the middle of (or the next after one they finished).
  // Server progress is copied to this device so playback resumes in place.
  useEffect(() => {
    if (!content || !watchStateReady || startResolved) return
    const seasons = content.seasons || []
    const sq = Number(searchParams.get('s')), eq = Number(searchParams.get('e'))
    const qsi = seasons.findIndex((x) => x.number === sq)
    const qei = qsi >= 0 ? (seasons[qsi].episodes || []).findIndex((x) => x.number === eq) : -1
    const start = qsi >= 0 && qei >= 0
      ? { seasonIndex: qsi, episodeIndex: qei }
      : pickStartEpisode(seasons, watchState.progress)
    const sNum = seasons[start.seasonIndex]?.number ?? null
    const eNum = seasons[start.seasonIndex]?.episodes?.[start.episodeIndex]?.number ?? null
    seedLocalProgress(progressKey(id, sNum, eNum), findProgress(watchState.progress, sNum, eNum))
    setActiveSeason(start.seasonIndex)
    setActiveEp(start.episodeIndex)
    setStartResolved(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- decided once per title
  }, [content, watchStateReady, startResolved])

  // Applies a /stream response. The session id is also kept in sessionStorage
  // so a page refresh can hand it back as `replace` (see utils/streamSession).
  const applyStream = useCallback(({ hlsUrl: url, mp4Url: m4u, sessionId: sid, maxQualityHeight: mqh, tier: t }) => {
    setMaxQualityHeight(mqh ?? null)
    setStreamTier(t ?? null)
    setMp4Url(m4u ?? null)
    setHlsUrl(url)
    setSessionId(sid ?? null)
    storeStreamSession(sid ?? null)
  }, [])

  useEffect(() => {
    if (!content || !isLoggedIn || !startResolved) return
    if (!user?.emailVerified) return

    const seasons       = content.seasons || []
    const curSeason     = seasons[activeSeason] ?? null
    const episodes      = curSeason?.episodes || []
    const isFirstEpFree = content.isPremium && seasons.length > 0 && activeSeason === 0 && activeEp === 0
    if (content.isPremium && !isSubscribed && !isFirstEpFree) return

    const seNumber = curSeason?.number ?? null
    const epNumber = episodes.length > 0 ? (episodes[activeEp]?.number ?? null) : null

    setHlsUrl(null)
    setMp4Url(null)
    setSessionId(null)
    setStreamError(null)
    streamArgsRef.current = { epNumber, seNumber }
    fetchStreamUrl(id, epNumber, seNumber, readStoredStreamSession())
      .then(applyStream)
      .catch((err) => setStreamError(describeStreamError(err)))
  }, [content, id, activeSeason, activeEp, isLoggedIn, isSubscribed, user?.emailVerified, applyStream, startResolved, streamAttempt])

  // Heartbeat: keeps the stream session alive while the player is open.
  // 60s interval (up from 30s): at 50K concurrent viewers this halves the heartbeat
  // request rate from 1.67K req/sec to ~833 req/sec. The ActiveStream TTL is 120s
  // so a 60s heartbeat still keeps the session alive with a 2× safety margin.
  useEffect(() => {
    if (!sessionId) return
    const interval = setInterval(() => {
      sendStreamHeartbeat(sessionId).catch((err) => {
        // Network blips are retried on the next tick. 410 means the server freed
        // this slot (device slept, or it was replaced): take a new one, and stop
        // playback if the plan's screen limit is now used up elsewhere.
        if (err?.status !== 410) return
        const { epNumber, seNumber } = streamArgsRef.current
        fetchStreamUrl(id, epNumber, seNumber, sessionId)
          .then((res) => {
            if (!res?.sessionId) return
            storeStreamSession(res.sessionId)
            setSessionId(res.sessionId)
          })
          .catch((e) => { setSessionId(null); setStreamError(describeStreamError(e)) })
      })
    }, 60_000)
    return () => {
      clearInterval(interval)
      clearStreamSession(sessionId)
      endStreamSession(sessionId).catch(() => {})
    }
  }, [sessionId, id])

  // Recommendation events: play, 3-second view, 50% view, completion, skip.
  useEffect(() => {
    if (!hlsUrl || !isLoggedIn) return

    const sessionKey = `${id}-${activeSeason}-${activeEp}`
    const milestones = milestoneRef.current
    const eventKey = (name) => `${sessionKey}:${name}`
    const seasons   = content?.seasons || []
    const curSeason = seasons[activeSeason] ?? null
    const seNumber  = curSeason?.number ?? null
    const epNumber  = curSeason?.episodes?.length > 0 ? (curSeason.episodes[activeEp]?.number ?? null) : null
    const STORAGE_KEY = progressKey(id, seNumber, epNumber)

    const send = (eventType, extra = {}) => {
      const key = eventKey(eventType)
      if (milestones.has(key)) return
      milestones.add(key)
      recordInteractionEvent({
        itemId: id,
        eventType,
        source: 'watch',
        seasonNumber:  seNumber,
        episodeNumber: epNumber,
        // Attribute the watch back to the artwork variant that led here (if any),
        // closing the impression → click → play → completion funnel.
        variantId: getShownVariant(id),
        ...extra,
      }).catch(() => {})
    }

    send('play')

    const readProgress = () => {
      const { positionSecs, durationSecs } = readLocalProgress(STORAGE_KEY)
      const percent = durationSecs > 0 ? Math.min(1, positionSecs / durationSecs) : 0
      return { positionSecs, durationSecs, percent }
    }

    const poll = setInterval(() => {
      const progress = readProgress()
      if (progress.positionSecs >= 3) send('view_3s', progress)
      if (progress.durationSecs > 0 && progress.percent >= 0.5) send('view_50', progress)
      if (progress.durationSecs > 0 && (progress.percent >= 0.95 || progress.positionSecs >= progress.durationSecs - 15)) {
        send('completion', progress)
      }
    }, 3_000)

    return () => {
      clearInterval(poll)
      const progress = readProgress()
      const completed = milestones.has(eventKey('completion'))
      const earlyExit = progress.positionSecs >= 3 && (
        progress.durationSecs > 0 ? progress.percent < 0.5 : progress.positionSecs < 30
      )
      if (!completed && earlyExit) send('skip', progress)
    }
  }, [hlsUrl, isLoggedIn, id, activeSeason, activeEp, content])

  // Record a view only after the user has genuinely watched 30 seconds.
  // Polls localStorage position (written by the player) every 5 s so we don't
  // need to touch VideoPlayer internals. The Set prevents double-counting
  // if the effect re-runs while the same session is active.
  useEffect(() => {
    if (!hlsUrl || !isLoggedIn) return

    const sessionKey  = `${id}-${activeSeason}-${activeEp}`
    const VIEW_THRESHOLD_SECS = 30
    const seasons   = content?.seasons || []
    const curSeason = seasons[activeSeason] ?? null
    const seNumber  = curSeason?.number ?? null
    const epNumber  = curSeason?.episodes?.length > 0 ? (curSeason.episodes[activeEp]?.number ?? null) : null
    const STORAGE_KEY = progressKey(id, seNumber, epNumber)

    if (viewRecordedRef.current.has(sessionKey)) return

    const poll = setInterval(() => {
      const pos = readLocalProgress(STORAGE_KEY).positionSecs
      if (pos < VIEW_THRESHOLD_SECS) return

      clearInterval(poll)
      if (viewRecordedRef.current.has(sessionKey)) return
      viewRecordedRef.current.add(sessionKey)

      recordView(id, epNumber, Math.floor(pos), seNumber).catch(() => {})
    }, 5_000)

    return () => clearInterval(poll)
  }, [hlsUrl, isLoggedIn, id, activeSeason, activeEp, content])

  // Persist watch progress to backend every 30 s while playing
  useEffect(() => {
    if (!hlsUrl || !isLoggedIn) return
    const seasons   = content?.seasons || []
    const curSeason = seasons[activeSeason] ?? null
    const seNumber  = curSeason?.number ?? null
    const epNumber  = curSeason?.episodes?.length > 0 ? (curSeason.episodes[activeEp]?.number ?? null) : null
    const STORAGE_KEY = progressKey(id, seNumber, epNumber)

    const tick = () => {
      const { positionSecs: pos, durationSecs: dur } = readLocalProgress(STORAGE_KEY)
      if (pos < 10) return
      // Don't save if within last 45 s — treat as finished, remove from continue-watching
      if (dur > 0 && pos > dur - 45) return
      saveWatchProgress({
        contentId:     id,
        seasonNumber:  seNumber,
        episodeNumber: epNumber,
        positionSecs:  Math.floor(pos),
        durationSecs:  Math.floor(dur),
      }).catch(() => {})
    }

    const timer = setInterval(tick, 30_000)
    return () => { clearInterval(timer); tick() }  // flush final position on navigate-away
  }, [hlsUrl, isLoggedIn, id, activeSeason, activeEp, content])

  // Show auth gate the moment Firebase resolves — don't wait for the content API.
  // Movie info and backdrop fill in once the fetch completes (state update re-renders).
  if (!authLoading && !isLoggedIn) {
    const bdRaw = content?.backdropUrl || content?.posterUrl || null
    const bdUrl = bdRaw
      ? cloudinaryTransform(bdRaw, 'w_1920,h_1080,c_fill,g_auto,f_auto,q_auto:low')
      : null
    const title = content ? stripExtension(content.title) : null
    return (
      <div
        className={styles.cinematicGate}
        style={bdUrl ? { '--backdrop': `url(${bdUrl})` } : {}}
      >
        <div className={styles.gateScrim} />
        <button className={styles.gateBackBtn} onClick={() => navigate(-1)}>
          <ArrowLeft size={15} /> Back
        </button>
        <div className={styles.gateCentered}>
          {title && (
            <div className={styles.gateMovieInfo}>
              {content.posterUrl && (
                <img
                  src={cloudinaryTransform(content.posterUrl, 'w_90,h_135,c_fill,f_auto,q_auto')}
                  alt={title}
                  className={styles.gatePosterThumb}
                />
              )}
              {content.genre?.length > 0 && (
                <div className={styles.gateGenres}>
                  {content.genre.slice(0, 3).map((g) => (
                    <span key={g} className={styles.gateGenreChip}>{g}</span>
                  ))}
                </div>
              )}
              <h1 className={styles.gateMovieTitle}>{title}</h1>
              <div className={styles.gateMovieMeta}>
                {content.releaseYear && <span>{content.releaseYear}</span>}
                {content.type        && <><span className={styles.gateMetaDot}>·</span><span>{content.type}</span></>}
                {content.rating > 0  && <><span className={styles.gateMetaDot}>·</span><span className={styles.gateRating}><Star size={11} fill="#db2777" color="#db2777" /> {content.rating.toFixed(1)}</span></>}
              </div>
            </div>
          )}
          <div className={styles.gatePanel}>
            <div className={styles.gatePanelIcon}><Lock size={22} /></div>
            <h2 className={styles.gatePanelTitle}>Sign in to watch</h2>
            <p className={styles.gatePanelDesc}>
              Join Dhara and enjoy unlimited Bengali cinema, series & documentaries.
            </p>
            <div className={styles.gatePanelActions}>
              <button className={styles.gatePanelBtn} onClick={() => openAuth('signin', `/watch/${id}`)}>
                <Play size={14} fill="currentColor" /> Sign In
              </button>
              <button className={styles.gatePanelBtnGhost} onClick={() => openAuth('signup', `/watch/${id}`)}>
                Create Free Account
              </button>
            </div>
            <p className={styles.gatePanelFine}>Free trial available · No credit card required</p>
          </div>
        </div>
      </div>
    )
  }

  if (contentError)                      return <WatchError kind={contentError} onRetry={() => setLoadAttempt((n) => n + 1)} />
  if (loading || authLoading || !content) return <WatchSkeleton />

  const cleanTitle    = stripExtension(content.title)
  const seasons       = content?.seasons || []
  const curSeason     = seasons[activeSeason] ?? null
  const episodes      = curSeason?.episodes || []
  const activeEpisode = episodes[activeEp]
  const playerTitle   = activeEpisode
    ? `${cleanTitle} — S${curSeason.number}E${activeEpisode.number}${activeEpisode.title ? ': ' + activeEpisode.title : ''}`
    : cleanTitle
  const hasNextEp     = activeEp < episodes.length - 1
  const hasSeasons    = seasons.length > 0

  const hasGenre  = content.genre?.length > 0
  const hasRating = content.rating > 0

  // Build backdrop URL for cinematic gate
  const backdropRaw = content.backdropUrl || content.posterUrl || null
  const backdropUrl = backdropRaw
    ? cloudinaryTransform(backdropRaw, 'w_1920,h_1080,c_fill,g_auto,f_auto,q_auto:low')
    : null

  // Season 1, Episode 1 of any premium series is always a free preview — no gate
  const isFirstEpFree = content.isPremium && seasons.length > 0 && activeSeason === 0 && activeEp === 0

  // Determine which gate state we're in
  const gateState = !isLoggedIn
    ? 'unauthenticated'
    : !user?.emailVerified
    ? 'unverified'
    : content.isPremium && !isSubscribed && !isFirstEpFree && subscriptionStatus === 'lapsed'
    ? 'lapsed'
    : content.isPremium && !isSubscribed && !isFirstEpFree
    ? 'premium'
    : null

  // Compute subscription expiry labels for banners
  const formatExpiryDate = (iso) => {
    if (!iso) return null
    const d = new Date(iso)
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
  }

  const trialDaysLeft = trialEndsAt
    ? Math.ceil((new Date(trialEndsAt) - Date.now()) / 86_400_000)
    : null
  const showTrialBanner = subscriptionStatus === 'trial' && trialDaysLeft !== null && trialDaysLeft <= 7
  const showGraceBanner = subscriptionStatus === 'grace'

  // ── Cinematic gate — shown for all access-blocked states ──────────────────
  if (gateState) {
    return (
      <div
        className={styles.cinematicGate}
        style={backdropUrl ? { '--backdrop': `url(${backdropUrl})` } : {}}
      >
        <div className={styles.gateScrim} />

        <button className={styles.gateBackBtn} onClick={() => navigate(-1)}>
          <ArrowLeft size={15} /> Back
        </button>

        <div className={styles.gateCentered}>
          {/* Movie context — teases what they're about to watch */}
          <div className={styles.gateMovieInfo}>
            {content.posterUrl && (
              <img
                src={cloudinaryTransform(content.posterUrl, 'w_90,h_135,c_fill,f_auto,q_auto')}
                alt={cleanTitle}
                className={styles.gatePosterThumb}
              />
            )}
            {hasGenre && (
              <div className={styles.gateGenres}>
                {content.genre.slice(0, 3).map((g) => (
                  <span key={g} className={styles.gateGenreChip}>{g}</span>
                ))}
              </div>
            )}
            <h1 className={styles.gateMovieTitle}>{cleanTitle}</h1>
            <div className={styles.gateMovieMeta}>
              {content.releaseYear && <span>{content.releaseYear}</span>}
              {content.type        && <><span className={styles.gateMetaDot}>·</span><span>{content.type}</span></>}
              {hasRating           && <><span className={styles.gateMetaDot}>·</span><span className={styles.gateRating}><Star size={11} fill="#db2777" color="#db2777" /> {content.rating.toFixed(1)}</span></>}
            </div>
          </div>

          {/* The actual gate CTA panel */}
          <div className={styles.gatePanel}>
            {gateState === 'unauthenticated' && (
              <>
                <div className={styles.gatePanelIcon}><Lock size={22} /></div>
                <h2 className={styles.gatePanelTitle}>Sign in to watch</h2>
                <p className={styles.gatePanelDesc}>
                  Join Dhara and enjoy unlimited Bengali cinema, series & documentaries.
                </p>
                <div className={styles.gatePanelActions}>
                  <button className={styles.gatePanelBtn} onClick={() => openAuth('signin', `/watch/${id}`)}>
                    <Play size={14} fill="currentColor" /> Sign In
                  </button>
                  <button className={styles.gatePanelBtnGhost} onClick={() => openAuth('signup', `/watch/${id}`)}>
                    Create Free Account
                  </button>
                </div>
                <p className={styles.gatePanelFine}>Free trial available · No credit card required</p>
              </>
            )}

            {gateState === 'unverified' && (
              <>
                <div className={styles.gatePanelIcon} style={{ color: '#f472b6' }}><MailCheck size={22} /></div>
                <h2 className={styles.gatePanelTitle}>Verify your email</h2>
                <p className={styles.gatePanelDesc}>
                  Check your inbox and verify your email address to start watching.
                </p>
                <div className={styles.gatePanelActions}>
                  <button className={styles.gatePanelBtn} onClick={() => openVerifyEmailGate('watch')}>
                    Verify Email
                  </button>
                  <button className={styles.gatePanelBtnGhost} onClick={() => navigate('/profile')}>
                    Open Profile
                  </button>
                </div>
              </>
            )}

            {gateState === 'premium' && (
              <>
                <div className={styles.gatePanelIcon} style={{ color: '#db2777' }}><Crown size={22} /></div>
                <h2 className={styles.gatePanelTitle}>Premium content</h2>
                <p className={styles.gatePanelDesc}>
                  Subscribe to Dhara Pro to unlock this title and all premium content.
                </p>
                <button className={styles.gatePanelBtn} onClick={openPaywall}>
                  <Crown size={14} /> Subscribe — from ₹99/mo
                </button>
                <p className={styles.gatePanelFine}>Cancel anytime · No hidden charges</p>
              </>
            )}

            {gateState === 'lapsed' && (
              <>
                <div className={styles.gatePanelIcon} style={{ color: '#f59e0b' }}><Crown size={22} /></div>
                <h2 className={styles.gatePanelTitle}>Your subscription has expired</h2>
                <p className={styles.gatePanelDesc}>
                  Renew your Dhara subscription to keep watching premium content without interruption.
                </p>
                <button className={styles.gatePanelBtn} onClick={openPaywall}>
                  <Crown size={14} /> Renew Subscription
                </button>
                <p className={styles.gatePanelFine}>Pick up right where you left off</p>
              </>
            )}
          </div>
        </div>
      </div>
    )
  }

  // ── Watch page (player + details) ─────────────────────────────────────────
  const isLocked = (si, ei) => content.isPremium && !isSubscribed && !(si === 0 && ei === 0)
  const selectEpisode = (si, ei) => {
    if (isLocked(si, ei)) { openPaywall(); return }
    const s = seasons[si], e = s?.episodes?.[ei]
    if (!s || !e) return
    // Resume where this episode was left, on this device or another
    seedLocalProgress(progressKey(id, s.number, e.number), findProgress(watchState.progress, s.number, e.number))
    setActiveSeason(si)
    setActiveEp(ei)
    setShowEndCard(false)
    setSearchParams({ s: String(s.number), e: String(e.number) }, { replace: true })
  }

  const subtitleTracks = buildSubtitleTracks(activeEpisode || content, content.contentLanguage || 'Bengali')
  const audioLanguage  = content.contentLanguage || 'Bengali'
  const runtime        = activeEpisode?.duration || content.duration || ''
  const inWatchlist    = Boolean(user?.watchlist?.includes(id))
  const showRail       = wideLayout && !theaterMode
  const backdropThumb  = content.backdropUrl || content.posterUrl || null
  const playingId      = progressId(id, curSeason?.number ?? null, activeEpisode?.number ?? null)
  const chapters       = (activeEpisode ? activeEpisode.chapters : content.chapters) || null
  const certLabel      = { U: 'U', UA: 'U/A', A: 'A' }[content.certification] || null
  // What the player's pause screen shows
  const pauseInfo = {
    title:     cleanTitle,
    subtitle:  activeEpisode
      ? `Season ${curSeason.number} · Episode ${activeEpisode.number}${activeEpisode.title ? ` · ${activeEpisode.title}` : ''}`
      : null,
    meta:      [certLabel, runtime, content.genre?.[0], audioLanguage].filter(Boolean),
    metaBadge: Boolean(certLabel),
    synopsis:  activeEpisode?.desc || content.desc || '',
  }
  const nextEpisode    = hasNextEp ? episodes[activeEp + 1] : null
  const nextLocked     = hasNextEp && isLocked(activeSeason, activeEp + 1)

  // The server accepts a rating after 5 minutes of watching; offer it from then.
  const RATE_AFTER_SECS = 300
  const canRate = watchState.userScore != null
    || watchState.progress.some((p) => p.positionSecs >= RATE_AFTER_SECS)
    || readLocalProgress(progressKey(id, curSeason?.number ?? null, activeEpisode?.number ?? null)).positionSecs >= RATE_AFTER_SECS

  const toggleWatchlist = async () => {
    const adding = !inWatchlist
    try {
      if (adding) await addToWatchlist(id)
      else        await removeFromWatchlist(id)
      await refreshProfile()
      setNote(adding ? 'Saved to My List.' : 'Removed from My List.')
    } catch {
      setNote('Couldn’t update My List. Please try again.')
    }
  }

  const rate = async (score) => {
    const prev = watchState.userScore
    setWatchState((ws) => ({ ...ws, userScore: score }))
    try {
      await rateContent(id, score)
      setNote(`Thanks — you rated this ${score} of 5.`)
    } catch (err) {
      setWatchState((ws) => ({ ...ws, userScore: prev }))
      setNote(err?.message || 'Couldn’t save your rating.')
    }
  }

  const share = async () => {
    const url = shareUrlFor(id, activeEpisode ? curSeason.number : null, activeEpisode?.number ?? null)
    try {
      if (navigator.share) {
        await navigator.share({ title: playerTitle, url })
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        setNote(activeEpisode ? 'Link to this episode copied.' : 'Link copied.')
      } else {
        setNote(url)   // last resort: show it so it can be copied by hand
      }
      recordInteractionEvent({ itemId: id, eventType: 'share', source: 'watch' }).catch(() => {})
    } catch (err) {
      if (err?.name !== 'AbortError') setNote(url)
    }
  }

  const openRelated = (item) => {
    if (item.isPremium && !isSubscribed) { openItem(item); return }
    navigate(`/watch/${item._id || item.id}`)
  }

  // The deck's Episodes button on phones / tablets: bring the episode list into
  // view below the (sticky) player.
  const showEpisodeList = () => {
    const el = episodeListRef.current
    if (!el) return
    const cover = phone
      ? (playerWrapRef.current?.getBoundingClientRect().bottom ?? 0)
      : (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--nav-height'), 10) || 64)
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - cover - 12, behavior: 'smooth' })
  }

  // Episodes for the fullscreen drawer inside the player
  const drawerEpisodes = hasSeasons
    ? episodes.map((ep) => ({
        ...ep,
        thumbUrl: watchState.episodeThumbs[`${curSeason.number}-${ep.number}`] || null,
        progress: episodeProgress(watchState.progress, curSeason.number, ep.number),
      }))
    : null

  const episodeListProps = {
    seasons, activeSeason, activeEp, onSelect: selectEpisode,
    progress: watchState.progress, episodeThumbs: watchState.episodeThumbs,
    fallbackThumb: backdropThumb, isLocked,
  }

  const relatedSection = related.length > 0 && (
    <section className={parts.related} aria-label="More like this">
      <h2 className={`${parts.sectionTitle} ${parts.relatedHead}`}>More Like This</h2>
      <div className={parts.relatedRow}>
        {related.map((item) => (
          <PosterCard
            key={item._id || item.id}
            item={item}
            size="normal"
            isSubscribed={isSubscribed}
            onClick={openRelated}
          />
        ))}
      </div>
    </section>
  )

  return (
    <main className={`${styles.page} ${theaterMode ? styles.pageTheater : ''} ${showRail ? styles.pageWithRail : ''}`}>
      {showGraceBanner && (
        <div className={styles.tierBannerGrace}>
          Your subscription has expired — you're in a grace period until <strong>{formatExpiryDate(graceEndsAt)}</strong>.{' '}
          <button className={styles.tierBannerLink} onClick={openPaywall}>Renew now</button>
        </div>
      )}

      {showTrialBanner && !showGraceBanner && (
        <div className={styles.tierBannerTrial}>
          Your free trial ends in <strong>{trialDaysLeft} {trialDaysLeft === 1 ? 'day' : 'days'}</strong>{trialEndsAt ? ` (${formatExpiryDate(trialEndsAt)})` : ''}.{' '}
          <button className={styles.tierBannerLink} onClick={openPaywall}>Subscribe to continue</button>
        </div>
      )}

      <div className={styles.layout}>
        <div className={styles.mainCol}>
          <div ref={playerWrapRef} className={styles.playerWrap}>
            {streamError ? (
              <div className={styles.streamUnavailable} role="alert">
                <VideoOff size={32} className={styles.streamUnavailableIcon} />
                <p className={styles.streamUnavailableTitle}>
                  {streamError.kind === 'screens' ? 'Playing on too many screens'
                    : streamError.kind === 'offline' ? 'You’re offline'
                    : 'Video didn’t start'}
                </p>
                <p className={styles.streamUnavailableDesc}>
                  {streamError.kind === 'screens'
                    ? 'Your plan allows a limited number of screens at once. Stop watching on another device, then try again.'
                    : streamError.message}
                </p>
                <button className={styles.streamRetryBtn} onClick={() => setStreamAttempt((n) => n + 1)}>
                  <RotateCcw size={14} /> Try again
                </button>
              </div>
            ) : (
              <div style={{ position: 'relative', height: '100%' }}>
                <VideoPlayer
                  src={hlsUrl}
                  mp4FallbackUrl={mp4Url}
                  title={playerTitle}
                  poster={content.posterUrl || null}
                  storageKey={playingId}
                  subtitleTracks={subtitleTracks}
                  maxQualityHeight={maxQualityHeight}
                  onPlayingChange={setPlayerPlaying}
                  onBack={() => navigate(-1)}
                  nextEp={nextEpisode ? {
                    number: nextEpisode.number,
                    title: nextEpisode.title,
                    locked: nextLocked,
                    thumbUrl: watchState.episodeThumbs[`${curSeason.number}-${nextEpisode.number}`] || null,
                  } : null}
                  onNextEp={hasNextEp ? () => selectEpisode(activeSeason, activeEp + 1) : null}
                  episodes={drawerEpisodes}
                  activeEpisodeIndex={activeEp}
                  onSelectEpisode={hasSeasons ? (i) => selectEpisode(activeSeason, i) : null}
                  theaterMode={theaterMode}
                  onTheaterToggle={() => setTheaterMode((s) => !s)}
                  onVideoEnded={!hasNextEp ? () => setShowEndCard(true) : undefined}
                  isLive={false}
                  watermarkText={user?.email || user?.uid || null}
                  chapters={chapters}
                  pauseInfo={pauseInfo}
                  compactControls={phone && pageScrolled}
                  onShowEpisodes={hasSeasons && !showRail ? showEpisodeList : null}
                  fillContainer
                />
                {/* End card — shown when video finishes and there is no next episode */}
                {showEndCard && !hasNextEp && (
                  <div className={styles.endCard} onClick={() => setShowEndCard(false)}>
                    <div className={styles.endCardInner} onClick={(e) => e.stopPropagation()}>
                      <p className={styles.endCardLabel}>You watched</p>
                      <p className={styles.endCardTitle}>{playerTitle}</p>
                      <button
                        className={styles.endCardReplay}
                        onClick={() => { setShowEndCard(false); setHlsUrl(null); setTimeout(() => setHlsUrl(hlsUrl), 50) }}
                      >
                        ↺ Watch Again
                      </button>
                      {related.length > 0 && (
                        <div className={styles.endCardRelated}>
                          {related.slice(0, 4).map((item) => (
                            <button
                              key={item._id || item.id}
                              className={styles.endCardItem}
                              onClick={() => { setShowEndCard(false); openRelated(item) }}
                            >
                              {item.posterUrl && (
                                <img
                                  src={cloudinaryTransform(item.posterUrl, 'w_180,h_270,c_fill,f_auto,q_auto')}
                                  alt={item.title}
                                  className={styles.endCardPoster}
                                />
                              )}
                              <span className={styles.endCardItemTitle}>{item.title}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {isFirstEpFree && !isSubscribed && (
            <div className={styles.firstEpBanner}>
              <Crown size={14} className={styles.firstEpBannerIcon} />
              <span>You're watching the <strong>free preview</strong> of Episode 1 · Subscribe to unlock all episodes in full HD</span>
              <button className={styles.firstEpBannerBtn} onClick={openPaywall}>
                Subscribe — from ₹99/mo
              </button>
            </div>
          )}

          <div className={styles.details}>
            <TitleBlock
              content={content}
              title={cleanTitle}
              episode={activeEpisode || null}
              seasonNumber={curSeason?.number ?? null}
              runtime={runtime}
              inWatchlist={inWatchlist}
              onToggleWatchlist={toggleWatchlist}
              canRate={canRate}
              userScore={watchState.userScore}
              onRate={rate}
              onShare={share}
              note={note}
              audioLanguage={audioLanguage}
              subtitleLabels={subtitleTracks.map((t) => t.label)}
            />

            {hasSeasons && !showRail && (
              <div ref={episodeListRef}>
                <EpisodeList {...episodeListProps} variant="grid" />
              </div>
            )}

            {(hasSeasons || !showRail) && relatedSection}
          </div>
        </div>

        {showRail && (
          <aside className={styles.rail} aria-label={hasSeasons ? 'Episodes' : 'Up next'}>
            {hasSeasons ? (
              <EpisodeList {...episodeListProps} variant="rail" />
            ) : (
              <section className={parts.epRail} aria-label="More like this">
                <div className={parts.epHeader}><h2 className={parts.sectionTitle}>Up Next</h2></div>
                <div className={parts.relatedList}>
                  {related.map((item) => (
                    <button key={item._id || item.id} type="button" className={parts.relatedItem} onClick={() => openRelated(item)}>
                      {item.posterUrl
                        ? <img src={cloudinaryTransform(item.posterUrl, 'w_128,h_192,c_fill,f_auto,q_auto')} alt="" loading="lazy" />
                        : <span />}
                      <span className={parts.relatedItemTitle}>
                        {stripExtension(item.title)}
                        <span className={parts.relatedItemMeta}>{[item.releaseYear, item.genre?.[0]].filter(Boolean).join(' · ')}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </aside>
        )}
      </div>
    </main>
  )
}
