import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Crown, Lock, MailCheck, Star, Play, VideoOff, RotateCcw } from 'lucide-react'
import VideoPlayer from '../components/VideoPlayer'
import PosterCard from '../components/PosterCard'
import TitleBlock from '../components/watch/TitleBlock'
import EpisodeList from '../components/watch/EpisodeList'
import { episodeProgress, shareUrlFor } from '../components/watch/watchUtils'
import parts from '../components/watch/WatchParts.module.css'
import { fetchContentById, fetchStreamUrl, saveWatchProgress, recordView, fetchContent, rateContent, recordInteractionEvent, getShownVariant, sendStreamHeartbeat, endStreamSession, fetchWatchState, addToWatchlist, removeFromWatchlist } from '../services/api'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { buildSubtitleTracks } from '../utils/subtitles'
import { useStore } from '../store/useStore'
import { cloudinaryTransform } from '../services/cloudinary'
import styles from './Watch.module.css'
import { readStoredStreamSession, storeStreamSession, clearStreamSession } from '../utils/streamSession'

function formatTime(secs) {
  if (!secs || !isFinite(secs)) return ''
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = Math.floor(secs % 60).toString().padStart(2, '0')
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${s}` : `${m}:${s}`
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
  const [hlsUrl,           setHlsUrl]          = useState(null)
  const [mp4Url,           setMp4Url]           = useState(null)
  const [sessionId,        setSessionId]        = useState(null)
  const [maxQualityHeight, setMaxQualityHeight] = useState(null)
  const [activeSeason,     setActiveSeason]     = useState(0)  // index into content.seasons[]
  const [activeEp,         setActiveEp]         = useState(0)  // index into current season's episodes[]
  const [, setStreamTier]                        = useState(null)
  const [loading,          setLoading]          = useState(true)
  const [contentError,     setContentError]     = useState(null)
  const [streamError,      setStreamError]      = useState(null)
  const [related,        setRelated]       = useState([])
  const [resumePos,      setResumePos]     = useState(null)
  const [theaterMode,    setTheaterMode]   = useState(false)
  const [showEndCard,    setShowEndCard]   = useState(false)
  const [watchState,     setWatchState]    = useState({ progress: [], userScore: null, episodeThumbs: {} })
  const [rateMessage,    setRateMessage]   = useState('')
  const [shareMessage,   setShareMessage]  = useState('')
  // Desktop shows episodes / related titles in a right rail beside the player
  const wideLayout = useMediaQuery('(min-width: 1100px)')
  const phone      = useMediaQuery('(max-width: 767px)')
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
  const immersive = theaterMode || phone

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
    setResumePos(null)
    fetchContentById(id)
      .then((c) => {
        setContent(c)
        // ?s=2&e=5 opens that episode (share links, refresh)
        const sq = Number(searchParams.get('s')), eq = Number(searchParams.get('e'))
        const si = (c.seasons || []).findIndex((x) => x.number === sq)
        const ei = si >= 0 ? (c.seasons[si].episodes || []).findIndex((x) => x.number === eq) : -1
        setActiveSeason(si >= 0 && ei >= 0 ? si : 0)
        setActiveEp(si >= 0 && ei >= 0 ? ei : 0)
        const genre = c.genre?.[0]
        fetchContent({ type: c.type, ...(genre ? { genre } : {}), sort: 'rating', page: 1, limit: 7 })
          .then((res) => {
            const items = Array.isArray(res) ? res : (res.items ?? [])
            setRelated(items.filter((r) => r._id !== id && r.id !== id).slice(0, 6))
          })
          .catch(() => {})
      })
      .catch(() => setContentError('This title could not be found.'))
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read the query once per title
  }, [id])

  // Per-viewer data: episode progress, own rating, episode thumbnails
  useEffect(() => {
    if (!isLoggedIn || !content) return
    let cancelled = false
    fetchWatchState(id)
      .then((ws) => { if (!cancelled) setWatchState({ progress: ws.progress || [], userScore: ws.userScore ?? null, episodeThumbs: ws.episodeThumbs || {} }) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [id, isLoggedIn, content, activeSeason, activeEp])

  // Pre-populate localStorage from server-side watch progress for cross-device resume
  useEffect(() => {
    if (!content || !user?.watchProgress) return
    const seasons    = content.seasons || []
    const curSeason  = seasons[activeSeason] ?? null
    const epNum      = curSeason?.episodes?.length > 0 ? (curSeason.episodes[activeEp]?.number ?? null) : null
    const seNum      = curSeason?.number ?? null
    const saved = user.watchProgress.find(
      (p) => String(p.contentId) === id && (p.seasonNumber ?? null) === seNum && (p.episodeNumber ?? null) === epNum
    )
    if (!saved || saved.positionSecs < 30) return

    const key   = `dhara_progress_${id}`
    const local = parseFloat(localStorage.getItem(key) || '0')
    if (saved.positionSecs > local) {
      localStorage.setItem(key, String(saved.positionSecs))
      if (saved.durationSecs) localStorage.setItem(`${key}_dur`, String(saved.durationSecs))
    }
    setResumePos(saved.positionSecs)
  }, [content, user, id, activeSeason, activeEp])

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
    if (!content || !isLoggedIn) return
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
    fetchStreamUrl(id, epNumber, seNumber, readStoredStreamSession())
      .then(applyStream)
      .catch((err) => {
        if (err.message?.includes('TOO_MANY_STREAMS') || err.message?.includes('concurrent stream')) {
          setStreamError(err.message)
        } else {
          setStreamError('Video temporarily unavailable · We\'re working on it')
        }
      })
  }, [content, id, activeSeason, activeEp, isLoggedIn, isSubscribed, user?.emailVerified, applyStream])

  // Heartbeat: keeps the stream session alive while the player is open.
  // 60s interval (up from 30s): at 50K concurrent viewers this halves the heartbeat
  // request rate from 1.67K req/sec to ~833 req/sec. The ActiveStream TTL is 120s
  // so a 60s heartbeat still keeps the session alive with a 2× safety margin.
  useEffect(() => {
    if (!sessionId) return
    const interval = setInterval(() => {
      sendStreamHeartbeat(sessionId).catch(() => {})
    }, 60_000)
    return () => {
      clearInterval(interval)
      clearStreamSession(sessionId)
      endStreamSession(sessionId).catch(() => {})
    }
  }, [sessionId])

  // Recommendation events: play, 3-second view, 50% view, completion, skip.
  useEffect(() => {
    if (!hlsUrl || !isLoggedIn) return

    const STORAGE_KEY = `dhara_progress_${id}`
    const sessionKey = `${id}-${activeSeason}-${activeEp}`
    const milestones = milestoneRef.current
    const eventKey = (name) => `${sessionKey}:${name}`
    const seasons   = content?.seasons || []
    const curSeason = seasons[activeSeason] ?? null
    const seNumber  = curSeason?.number ?? null
    const epNumber  = curSeason?.episodes?.length > 0 ? (curSeason.episodes[activeEp]?.number ?? null) : null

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
      const positionSecs = parseFloat(localStorage.getItem(STORAGE_KEY) || '0')
      const durationSecs = parseFloat(localStorage.getItem(`${STORAGE_KEY}_dur`) || '0')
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

    const STORAGE_KEY = `dhara_progress_${id}`
    const sessionKey  = `${id}-${activeSeason}-${activeEp}`
    const VIEW_THRESHOLD_SECS = 30

    if (viewRecordedRef.current.has(sessionKey)) return

    const poll = setInterval(() => {
      const pos = parseFloat(localStorage.getItem(STORAGE_KEY) || '0')
      if (pos < VIEW_THRESHOLD_SECS) return

      clearInterval(poll)
      if (viewRecordedRef.current.has(sessionKey)) return
      viewRecordedRef.current.add(sessionKey)

      const seasons   = content?.seasons || []
      const curSeason = seasons[activeSeason] ?? null
      const seNumber  = curSeason?.number ?? null
      const epNumber  = curSeason?.episodes?.length > 0 ? (curSeason.episodes[activeEp]?.number ?? null) : null
      recordView(id, epNumber, Math.floor(pos), seNumber).catch(() => {})
    }, 5_000)

    return () => clearInterval(poll)
  }, [hlsUrl, isLoggedIn, id, activeSeason, activeEp, content])

  // Persist watch progress to backend every 30 s while playing
  useEffect(() => {
    if (!hlsUrl || !isLoggedIn) return
    const STORAGE_KEY = `dhara_progress_${id}`

    const tick = () => {
      const pos = parseFloat(localStorage.getItem(STORAGE_KEY) || '0')
      const dur = parseFloat(localStorage.getItem(`${STORAGE_KEY}_dur`) || '0')
      if (pos < 10) return
      // Don't save if within last 45 s — treat as finished, remove from continue-watching
      if (dur > 0 && pos > dur - 45) return
      const seasons   = content?.seasons || []
      const curSeason = seasons[activeSeason] ?? null
      saveWatchProgress({
        contentId:     id,
        seasonNumber:  curSeason?.number ?? null,
        episodeNumber: curSeason?.episodes?.length > 0 ? (curSeason.episodes[activeEp]?.number ?? null) : null,
        positionSecs:  Math.floor(pos),
        durationSecs:  Math.floor(dur),
      }).catch(() => {})
    }

    const timer = setInterval(tick, 30_000)
    return () => { clearInterval(timer); tick() }  // flush final position on navigate-away
  }, [hlsUrl, isLoggedIn, id, activeSeason, activeEp, content])

  const dismissResume = useCallback((startOver) => {
    if (startOver) {
      const key = `dhara_progress_${id}`
      localStorage.removeItem(key)
      localStorage.removeItem(`${key}_dur`)
    }
    setResumePos(null)
  }, [id])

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

  if (loading || authLoading) return <div className={styles.state}>Loading…</div>
  if (contentError)           return <div className={styles.state}>{contentError}</div>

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
    setActiveSeason(si)
    setActiveEp(ei)
    setShowEndCard(false)
    if (s && e) setSearchParams({ s: String(s.number), e: String(e.number) }, { replace: true })
  }
  const changeSeason = (si) => setActiveSeason(si) || setActiveEp(0)

  const subtitleTracks = buildSubtitleTracks(activeEpisode || content, content.contentLanguage || 'Bengali')
  const audioLanguage  = content.contentLanguage || 'Bengali'
  const runtime        = activeEpisode?.duration || content.duration || ''
  const inWatchlist    = Boolean(user?.watchlist?.includes(id))
  const showRail       = wideLayout && !theaterMode
  const backdropThumb  = content.backdropUrl || content.posterUrl || null

  const toggleWatchlist = async () => {
    try {
      if (inWatchlist) await removeFromWatchlist(id)
      else             await addToWatchlist(id)
      await refreshProfile()
    } catch { /* non-critical */ }
  }

  const rate = async (score) => {
    const prev = watchState.userScore
    setWatchState((ws) => ({ ...ws, userScore: score }))
    setRateMessage('')
    try {
      await rateContent(id, score)
      setRateMessage(`Thanks — you rated this ${score} of 5.`)
    } catch (err) {
      setWatchState((ws) => ({ ...ws, userScore: prev }))
      setRateMessage(err?.message || 'Could not save your rating.')
    }
  }

  const share = async () => {
    const url = shareUrlFor(id, activeEpisode ? curSeason.number : null, activeEpisode?.number ?? null)
    setShareMessage('')
    try {
      if (navigator.share) {
        await navigator.share({ title: playerTitle, url })
      } else {
        await navigator.clipboard?.writeText(url)
        setShareMessage('Link copied.')
      }
      recordInteractionEvent({ itemId: id, eventType: 'share', source: 'watch' }).catch(() => {})
    } catch { /* share cancelled or clipboard unavailable */ }
  }

  const openRelated = (item) => {
    if (item.isPremium && !isSubscribed) { openItem(item); return }
    navigate(`/watch/${item._id || item.id}`)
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
    seasons, activeSeason, activeEp, onSeasonChange: changeSeason, onSelect: selectEpisode,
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
    <div className={`${styles.page} ${theaterMode ? styles.pageTheater : ''} ${showRail ? styles.pageWithRail : ''}`}>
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
              <div className={styles.streamUnavailable}>
                <VideoOff size={32} className={styles.streamUnavailableIcon} />
                <p className={styles.streamUnavailableTitle}>Video temporarily unavailable</p>
                <p className={styles.streamUnavailableDesc}>{streamError}</p>
                <button
                  className={styles.streamRetryBtn}
                  onClick={() => {
                    setStreamError(null)
                    const seNumber  = curSeason?.number ?? null
                    const epNumber  = episodes.length > 0 ? (episodes[activeEp]?.number ?? null) : null
                    setHlsUrl(null)
                    setMp4Url(null)
                    setSessionId(null)
                    fetchStreamUrl(id, epNumber, seNumber, readStoredStreamSession())
                      .then(applyStream)
                      .catch((err) => {
                        if (err.message?.includes('TOO_MANY_STREAMS') || err.message?.includes('concurrent stream')) {
                          setStreamError(err.message)
                        } else {
                          setStreamError('Video temporarily unavailable · We\'re working on it')
                        }
                      })
                  }}
                >
                  <RotateCcw size={14} /> Retry
                </button>
              </div>
            ) : (
              <div style={{ position: 'relative', height: '100%' }}>
                <VideoPlayer
                  src={hlsUrl}
                  mp4FallbackUrl={mp4Url}
                  title={playerTitle}
                  poster={content.posterUrl || null}
                  storageKey={id}
                  subtitleTracks={subtitleTracks}
                  maxQualityHeight={maxQualityHeight}
                  onPlayingChange={setPlayerPlaying}
                  onBack={() => navigate(-1)}
                  nextEp={hasNextEp ? { number: episodes[activeEp + 1].number, title: episodes[activeEp + 1].title } : null}
                  onNextEp={hasNextEp ? () => selectEpisode(activeSeason, activeEp + 1) : null}
                  episodes={drawerEpisodes}
                  activeEpisodeIndex={activeEp}
                  onSelectEpisode={hasSeasons ? (i) => selectEpisode(activeSeason, i) : null}
                  theaterMode={theaterMode}
                  onTheaterToggle={() => setTheaterMode((s) => !s)}
                  onVideoEnded={!hasNextEp ? () => setShowEndCard(true) : undefined}
                  isLive={false}
                  watermarkText={user?.email || user?.uid || null}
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
                {resumePos && (
                  <div className={styles.resumePrompt}>
                    <span className={styles.resumeText}>
                      Resume from <strong>{formatTime(resumePos)}</strong>?
                    </span>
                    <button className={styles.resumeBtn} onClick={() => dismissResume(false)}>
                      Continue
                    </button>
                    <button className={styles.resumeBtnGhost} onClick={() => dismissResume(true)}>
                      Start over
                    </button>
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
              userScore={watchState.userScore}
              onRate={rate}
              rateMessage={rateMessage}
              onShare={share}
              shareMessage={shareMessage}
              isFreePreview={isFirstEpFree && !isSubscribed}
              maxQualityHeight={maxQualityHeight}
              audioLanguage={audioLanguage}
              subtitleLabels={subtitleTracks.map((t) => t.label)}
            />

            {hasSeasons && !showRail && <EpisodeList {...episodeListProps} variant="grid" />}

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
    </div>
  )
}
