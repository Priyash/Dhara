import { useEffect, useRef, useState } from 'react'
import { Lock, Play, Check } from 'lucide-react'
import { cloudinaryTransform } from '../../services/cloudinary'
import styles from './WatchParts.module.css'
import { episodeProgress, visibleEpisodeRange } from './watchUtils'

/**
 * One episode: thumbnail with a watched bar, number, title, duration and a
 * one-line synopsis. Used in the page list, the desktop rail and the
 * fullscreen drawer inside the player.
 */
export function EpisodeCard({ episode, active, thumbUrl, fallbackThumb, progress = 0, locked = false, compact = false, onSelect, cardRef }) {
  const thumb = thumbUrl || fallbackThumb
  const watched = progress >= 0.9
  return (
    <button
      ref={cardRef}
      type="button"
      className={`${styles.epCard} ${compact ? styles.epCardCompact : ''} ${active ? styles.epCardActive : ''}`}
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      aria-label={`Episode ${episode.number}${episode.title ? `: ${episode.title}` : ''}${active ? ', now playing' : watched ? ', watched' : ''}${locked ? ', subscribers only' : ''}`}
    >
      <span className={styles.epThumb}>
        {thumb
          ? <img src={thumb} alt="" loading="lazy" onError={(e) => { if (fallbackThumb && e.currentTarget.src !== fallbackThumb) e.currentTarget.src = fallbackThumb }} />
          : <span className={styles.epThumbBlank} />}
        {active && <span className={styles.epNowPlaying}><Play size={12} fill="currentColor" /> Playing</span>}
        {!active && watched && <span className={styles.epWatched}><Check size={12} /> Watched</span>}
        {locked && <span className={styles.epLock}><Lock size={12} /></span>}
        {progress > 0.02 && (
          <span className={styles.epBar} aria-hidden="true">
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </span>
        )}
      </span>
      <span className={styles.epText}>
        <span className={styles.epHead}>
          <span className={styles.epNum}>E{episode.number}</span>
          <span className={styles.epTitle}>{episode.title || `Episode ${episode.number}`}</span>
        </span>
        {episode.duration && <span className={styles.epMeta}>{episode.duration}</span>}
        {!compact && episode.desc && <span className={styles.epDesc}>{episode.desc}</span>}
      </span>
    </button>
  )
}

/**
 * Season tabs + episode cards. Switching season tabs only changes what is
 * listed; playback changes when an episode is picked. Long seasons show a
 * window around the playing episode with a "Show all" button.
 *
 * @param {'grid'|'rail'} variant  grid = below the player; rail = desktop sidebar
 */
export default function EpisodeList({
  seasons, activeSeason, activeEp, onSelect, progress, episodeThumbs,
  fallbackThumb, isLocked, variant = 'grid', heading = 'Episodes',
}) {
  const [viewSeason, setViewSeason] = useState(activeSeason)
  const [showAll, setShowAll] = useState(false)
  const activeRef = useRef(null)
  const listRef = useRef(null)

  // Follow the playing season when playback moves (next episode, share link)
  useEffect(() => { setViewSeason(activeSeason); setShowAll(false) }, [activeSeason])

  // Keep the playing episode in view inside the scrolling rail
  useEffect(() => {
    if (variant !== 'rail' || viewSeason !== activeSeason) return
    const card = activeRef.current, list = listRef.current
    if (card && list) list.scrollTop = Math.max(0, card.offsetTop - list.offsetTop - 12)
  }, [variant, viewSeason, activeSeason, activeEp])

  const season   = seasons[viewSeason]
  const episodes = season?.episodes || []
  const fallback = fallbackThumb ? cloudinaryTransform(fallbackThumb, 'w_400,h_225,c_fill,g_auto,f_auto,q_auto') : null
  const anchor   = viewSeason === activeSeason ? activeEp : 0
  const [from, to] = showAll || variant === 'rail' ? [0, episodes.length] : visibleEpisodeRange(episodes.length, anchor)
  const hidden = episodes.length - (to - from)

  return (
    <section className={variant === 'rail' ? styles.epRail : styles.epSection} aria-label={heading}>
      <div className={styles.epHeader}>
        <h2 className={styles.sectionTitle}>{heading}</h2>
        {seasons.length > 1 && (
          <div className={styles.seasonTabs} role="tablist" aria-label="Seasons">
            {seasons.map((s, si) => (
              <button
                key={s.number}
                type="button"
                role="tab"
                aria-selected={si === viewSeason}
                className={`${styles.seasonTab} ${si === viewSeason ? styles.seasonTabActive : ''}`}
                onClick={() => { setViewSeason(si); setShowAll(false) }}
              >
                Season {s.number}
              </button>
            ))}
          </div>
        )}
      </div>

      {episodes.length === 0 ? (
        <p className={styles.epEmpty}>Episodes for this season are coming soon.</p>
      ) : (
        <div ref={listRef} className={variant === 'rail' ? styles.epRailList : styles.epGrid}>
          {episodes.slice(from, to).map((ep, k) => {
            const i = from + k
            const isActive = viewSeason === activeSeason && i === activeEp
            return (
              <EpisodeCard
                key={ep._id || ep.number}
                cardRef={isActive ? activeRef : undefined}
                episode={ep}
                active={isActive}
                thumbUrl={episodeThumbs?.[`${season.number}-${ep.number}`]}
                fallbackThumb={fallback}
                progress={episodeProgress(progress, season.number, ep.number)}
                locked={isLocked?.(viewSeason, i)}
                compact={variant === 'rail'}
                onSelect={() => onSelect(viewSeason, i)}
              />
            )
          })}
        </div>
      )}
      {hidden > 0 && (
        <button type="button" className={styles.showAllBtn} onClick={() => setShowAll(true)}>
          Show all {episodes.length} episodes
        </button>
      )}
    </section>
  )
}
