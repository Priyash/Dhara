import { Lock, Play } from 'lucide-react'
import { cloudinaryTransform } from '../../services/cloudinary'
import styles from './WatchParts.module.css'
import { episodeProgress } from './watchUtils'

/**
 * One episode: thumbnail with a watched bar, number, title, duration and a
 * one-line synopsis. Used in the page list, the desktop rail and the
 * fullscreen drawer inside the player.
 */
export function EpisodeCard({ episode, active, thumbUrl, fallbackThumb, progress = 0, locked = false, compact = false, onSelect }) {
  const thumb = thumbUrl || fallbackThumb
  return (
    <button
      type="button"
      className={`${styles.epCard} ${compact ? styles.epCardCompact : ''} ${active ? styles.epCardActive : ''}`}
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      aria-label={`Episode ${episode.number}${episode.title ? `: ${episode.title}` : ''}${active ? ', now playing' : ''}${locked ? ', subscribers only' : ''}`}
    >
      <span className={styles.epThumb}>
        {thumb
          ? <img src={thumb} alt="" loading="lazy" onError={(e) => { if (fallbackThumb && e.currentTarget.src !== fallbackThumb) e.currentTarget.src = fallbackThumb }} />
          : <span className={styles.epThumbBlank} />}
        {active && <span className={styles.epNowPlaying}><Play size={12} fill="currentColor" /> Playing</span>}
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
 * Season tabs + episode cards.
 * @param {'grid'|'rail'} variant  grid = below the player; rail = desktop sidebar
 */
export default function EpisodeList({
  seasons, activeSeason, activeEp, onSeasonChange, onSelect, progress, episodeThumbs,
  fallbackThumb, isLocked, variant = 'grid', heading = 'Episodes',
}) {
  const season   = seasons[activeSeason]
  const episodes = season?.episodes || []
  const fallback = fallbackThumb ? cloudinaryTransform(fallbackThumb, 'w_400,h_225,c_fill,g_auto,f_auto,q_auto') : null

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
                aria-selected={si === activeSeason}
                className={`${styles.seasonTab} ${si === activeSeason ? styles.seasonTabActive : ''}`}
                onClick={() => onSeasonChange(si)}
              >
                Season {s.number}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className={variant === 'rail' ? styles.epRailList : styles.epGrid}>
        {episodes.map((ep, i) => (
          <EpisodeCard
            key={ep._id || ep.number}
            episode={ep}
            active={i === activeEp}
            thumbUrl={episodeThumbs?.[`${season.number}-${ep.number}`]}
            fallbackThumb={fallback}
            progress={episodeProgress(progress, season.number, ep.number)}
            locked={isLocked?.(activeSeason, i)}
            compact={variant === 'rail'}
            onSelect={() => onSelect(activeSeason, i)}
          />
        ))}
      </div>
    </section>
  )
}
