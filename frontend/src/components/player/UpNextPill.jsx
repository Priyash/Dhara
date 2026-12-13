import { SkipForward, X } from 'lucide-react'
import styles from './PlayerExtras.module.css'

/** Small "Next episode" button shown in the last 30 seconds of an episode. */
export default function UpNextPill({ nextEp, locked = false, onPlay, onDismiss }) {
  return (
    <div className={styles.upNext} onClick={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
      <button type="button" className={styles.upNextPlay} onClick={onPlay}>
        <SkipForward size={15} />
        <span>
          <span className={styles.upNextLabel}>{locked ? 'Subscribe to watch next' : 'Next episode'}</span>
          <span className={styles.upNextTitle}>E{nextEp.number}{nextEp.title ? ` · ${nextEp.title}` : ''}</span>
        </span>
      </button>
      <button type="button" className={styles.upNextDismiss} onClick={onDismiss} aria-label="Hide next episode button">
        <X size={14} />
      </button>
    </div>
  )
}
