import { useState } from 'react'
import { Bookmark, BookmarkCheck, Share2, Star, Crown, Gauge } from 'lucide-react'
import styles from './WatchParts.module.css'

const CERT_LABELS = { U: 'U', UA: 'U/A', A: 'A' }

function StarRating({ value, onRate, disabled }) {
  const [hover, setHover] = useState(0)
  const shown = hover || value || 0
  return (
    <div className={styles.stars} role="radiogroup" aria-label="Your rating" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`Rate ${n} of 5`}
          className={styles.starBtn}
          disabled={disabled}
          onMouseEnter={() => setHover(n)}
          onFocus={() => setHover(n)}
          onBlur={() => setHover(0)}
          onClick={() => onRate(n)}
        >
          <Star size={18} fill={n <= shown ? 'currentColor' : 'none'} className={n <= shown ? styles.starOn : styles.starOff} />
        </button>
      ))}
    </div>
  )
}

/**
 * Title, metadata, plan badges, actions (My List, Rate, Share), synopsis,
 * cast and languages — everything that says what is playing.
 */
export default function TitleBlock({
  content, title, episode, seasonNumber, runtime, inWatchlist, onToggleWatchlist,
  userScore, onRate, rateMessage, onShare, shareMessage, isFreePreview, maxQualityHeight,
  audioLanguage, subtitleLabels = [],
}) {
  const [expanded, setExpanded] = useState(false)
  const synopsis = (episode?.desc || content.desc || '').trim()
  const longSynopsis = synopsis.length > 180
  const cert = CERT_LABELS[content.certification]
  const community = content.communityRatingCount > 0 ? content.communityRating : null

  const meta = [
    content.releaseYear,
    audioLanguage,
    runtime,
    content.type,
  ].filter(Boolean)

  return (
    <section className={styles.titleBlock} aria-labelledby="watch-title">
      <h1 id="watch-title" className={styles.title}>{title}</h1>
      {episode && (
        <p className={styles.episodeLine}>
          Season {seasonNumber} · Episode {episode.number}{episode.title ? ` · ${episode.title}` : ''}
        </p>
      )}

      <div className={styles.metaRow}>
        {cert && <span className={styles.certBadge} title="Certification">{cert}</span>}
        {meta.map((m, i) => (
          <span key={m} className={styles.metaItem}>{i > 0 && <span className={styles.dot} aria-hidden="true">·</span>}{m}</span>
        ))}
        {community != null && (
          <span className={styles.metaItem}>
            <span className={styles.dot} aria-hidden="true">·</span>
            <Star size={12} fill="currentColor" className={styles.starOn} /> {community.toFixed(1)}
            <span className={styles.metaDim}> ({content.communityRatingCount})</span>
          </span>
        )}
      </div>

      {(isFreePreview || (maxQualityHeight && maxQualityHeight < 1080)) && (
        <div className={styles.badgeRow}>
          {isFreePreview && <span className={styles.planBadge}><Crown size={12} /> Free preview</span>}
          {maxQualityHeight && maxQualityHeight < 1080 && (
            <span className={styles.planBadgeQuiet}><Gauge size={12} /> Up to {maxQualityHeight}p on your plan</span>
          )}
        </div>
      )}

      <div className={styles.actions}>
        <button type="button" className={`${styles.actionBtn} ${inWatchlist ? styles.actionBtnOn : ''}`} onClick={onToggleWatchlist} aria-pressed={inWatchlist}>
          {inWatchlist ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}
          <span>{inWatchlist ? 'In My List' : 'My List'}</span>
        </button>
        <div className={styles.rateGroup}>
          <span className={styles.rateLabel}>{userScore ? 'Your rating' : 'Rate'}</span>
          <StarRating value={userScore} onRate={onRate} />
        </div>
        <button type="button" className={styles.actionBtn} onClick={onShare}>
          <Share2 size={17} />
          <span>Share</span>
        </button>
      </div>
      <p className={styles.actionNote} role="status" aria-live="polite">{rateMessage || shareMessage || ''}</p>

      {synopsis && (
        <div className={styles.synopsisWrap}>
          <p className={`${styles.synopsis} ${expanded || !longSynopsis ? '' : styles.synopsisClamped}`}>{synopsis}</p>
          {longSynopsis && (
            <button type="button" className={styles.moreBtn} onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
              {expanded ? 'Less' : 'More'}
            </button>
          )}
        </div>
      )}

      <dl className={styles.facts}>
        {content.cast?.length > 0 && (
          <div className={styles.factRow}>
            <dt>Cast</dt>
            <dd className={styles.chips}>{content.cast.slice(0, 8).map((c) => <span key={c} className={styles.chip}>{c}</span>)}</dd>
          </div>
        )}
        {content.director && <div className={styles.factRow}><dt>Director</dt><dd>{content.director}</dd></div>}
        {content.genre?.length > 0 && <div className={styles.factRow}><dt>Genre</dt><dd>{content.genre.join(', ')}</dd></div>}
        <div className={styles.factRow}><dt>Audio</dt><dd>{audioLanguage}</dd></div>
        <div className={styles.factRow}><dt>Subtitles</dt><dd>{subtitleLabels.length ? subtitleLabels.join(', ') : 'Not available'}</dd></div>
        {content.contentWarnings && <div className={styles.factRow}><dt>Advisory</dt><dd>{content.contentWarnings}</dd></div>}
      </dl>
    </section>
  )
}
