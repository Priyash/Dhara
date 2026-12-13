import { useState } from 'react'
import { Bookmark, BookmarkCheck, Share2, Star, ChevronDown } from 'lucide-react'
import styles from './WatchParts.module.css'

const CERT_LABELS = { U: 'U', UA: 'U/A', A: 'A' }

function StarPicker({ value, onRate }) {
  const [hover, setHover] = useState(0)
  const shown = hover || value || 0
  return (
    <div className={styles.starPicker} role="radiogroup" aria-label="Your rating" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          className={styles.starBtn}
          onMouseEnter={() => setHover(n)}
          onFocus={() => setHover(n)}
          onBlur={() => setHover(0)}
          onClick={() => onRate(n)}
        >
          <Star size={26} fill={n <= shown ? 'currentColor' : 'none'} className={n <= shown ? styles.starOn : styles.starOff} />
        </button>
      ))}
    </div>
  )
}

/**
 * What is playing, kept short: title, one line of facts, three actions,
 * the synopsis and the main cast. Everything else sits under "More details".
 * Rating appears only once the viewer has watched enough to rate.
 */
export default function TitleBlock({
  content, title, episode, seasonNumber, runtime, inWatchlist, onToggleWatchlist,
  canRate, userScore, onRate, onShare, note, audioLanguage, subtitleLabels = [],
}) {
  const [expanded, setExpanded] = useState(false)
  const [rating, setRating] = useState(false)
  const synopsis = (episode?.desc || content.desc || '').trim()
  const longSynopsis = synopsis.length > 160
  const cert = CERT_LABELS[content.certification]
  const community = content.communityRatingCount > 0 ? content.communityRating : null
  const facts = [content.releaseYear, runtime, content.genre?.[0]].filter(Boolean)
  const cast = (content.cast || []).slice(0, 4)

  const rate = (n) => { onRate(n); setRating(false) }

  return (
    <section className={styles.titleBlock} aria-labelledby="watch-title">
      <h1 id="watch-title" className={styles.title}>{title}</h1>
      {episode && (
        <p className={styles.episodeLine}>
          S{seasonNumber} · E{episode.number}{episode.title ? ` · ${episode.title}` : ''}
        </p>
      )}

      <p className={styles.metaRow}>
        {cert && <span className={styles.certBadge} title="Certification">{cert}</span>}
        {facts.map((f, i) => (
          <span key={f} className={styles.metaItem}>{i > 0 && <span className={styles.dot} aria-hidden="true">·</span>}{f}</span>
        ))}
        {community != null && (
          <span className={styles.metaItem}>
            <span className={styles.dot} aria-hidden="true">·</span>
            <Star size={12} fill="currentColor" className={styles.starOn} aria-hidden="true" />
            <span aria-label={`Rated ${community.toFixed(1)} out of 5 by ${content.communityRatingCount} viewers`}>{community.toFixed(1)}</span>
          </span>
        )}
        {subtitleLabels.length > 0 && (
          <span className={styles.ccChip} title={`Subtitles: ${subtitleLabels.join(', ')}`} aria-label={`Subtitles available: ${subtitleLabels.join(', ')}`}>CC</span>
        )}
      </p>

      <div className={styles.actions}>
        <button type="button" className={`${styles.actionBtn} ${inWatchlist ? styles.actionBtnOn : ''}`} onClick={onToggleWatchlist} aria-pressed={inWatchlist}>
          {inWatchlist ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
          <span>{inWatchlist ? 'Saved' : 'My List'}</span>
        </button>
        <button type="button" className={styles.actionBtn} onClick={onShare}>
          <Share2 size={18} />
          <span>Share</span>
        </button>
        {canRate && (
          <button
            type="button"
            className={`${styles.actionBtn} ${userScore ? styles.actionBtnOn : ''}`}
            onClick={() => setRating((r) => !r)}
            aria-expanded={rating}
          >
            <Star size={18} fill={userScore ? 'currentColor' : 'none'} />
            <span>{userScore ? `Rated ${userScore}` : 'Rate'}</span>
          </button>
        )}
      </div>
      {rating && <StarPicker value={userScore} onRate={rate} />}
      <p className={styles.actionNote} role="status" aria-live="polite">{note}</p>

      {synopsis && (
        <div className={styles.synopsisWrap}>
          <p className={`${styles.synopsis} ${expanded || !longSynopsis ? '' : styles.synopsisClamped}`}>{synopsis}</p>
          {longSynopsis && (
            <button type="button" className={styles.moreBtn} onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
              {expanded ? 'Show less' : 'Read more'}
            </button>
          )}
        </div>
      )}
      {cast.length > 0 && <p className={styles.castLine}><span>Starring</span> {cast.join(', ')}</p>}

      <details className={styles.details}>
        <summary className={styles.detailsSummary}>
          More details <ChevronDown size={16} aria-hidden="true" className={styles.detailsChevron} />
        </summary>
        <dl className={styles.facts}>
          {content.cast?.length > 0 && <div className={styles.factRow}><dt>Cast</dt><dd>{content.cast.join(', ')}</dd></div>}
          {content.director && <div className={styles.factRow}><dt>Director</dt><dd>{content.director}</dd></div>}
          {content.genre?.length > 0 && <div className={styles.factRow}><dt>Genre</dt><dd>{content.genre.join(', ')}</dd></div>}
          <div className={styles.factRow}><dt>Audio</dt><dd>{audioLanguage}</dd></div>
          <div className={styles.factRow}><dt>Subtitles</dt><dd>{subtitleLabels.length ? subtitleLabels.join(', ') : 'Not available'}</dd></div>
          {content.contentWarnings && <div className={styles.factRow}><dt>Advisory</dt><dd>{content.contentWarnings}</dd></div>}
          {community != null && <div className={styles.factRow}><dt>Rating</dt><dd>{community.toFixed(1)} from {content.communityRatingCount} viewers</dd></div>}
        </dl>
      </details>
    </section>
  )
}
