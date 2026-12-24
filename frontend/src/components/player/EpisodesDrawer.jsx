import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { EpisodeCard } from '../watch/EpisodeList'
import styles from './PlayerExtras.module.css'

/**
 * Episode list that slides over the video, so a viewer can switch episodes
 * without leaving fullscreen. Lives inside the player's container element,
 * which is the element that goes fullscreen.
 */
export default function EpisodesDrawer({ episodes, activeIndex, onSelect, onClose }) {
  const closeRef = useRef(null)
  useEffect(() => { closeRef.current?.focus() }, [])

  return (
    <div
      className={styles.drawerBackdrop}
      onClick={(e) => { e.stopPropagation(); onClose() }}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <aside
        className={styles.drawer}
        role="dialog"
        aria-label="Episodes"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
      >
        <div className={styles.drawerHead}>
          <h2 className={styles.drawerTitle}>Episodes</h2>
          <button ref={closeRef} type="button" className={styles.drawerClose} onClick={onClose} aria-label="Close episodes">
            <X size={18} />
          </button>
        </div>
        <div className={styles.drawerList}>
          {episodes.map((ep, i) => (
            <EpisodeCard
              key={ep._id || ep.number}
              episode={ep}
              active={i === activeIndex}
              thumbUrl={ep.thumbUrl}
              progress={ep.progress}
              compact
              onSelect={() => { onSelect(i); onClose() }}
            />
          ))}
        </div>
      </aside>
    </div>
  )
}
