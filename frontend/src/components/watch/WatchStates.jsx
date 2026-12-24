import { useNavigate } from 'react-router-dom'
import { ArrowLeft, RotateCcw, Search, WifiOff, Film } from 'lucide-react'
import styles from './WatchParts.module.css'

/** Placeholder page shown while the title loads: same shape as the real page. */
export function WatchSkeleton() {
  return (
    <div className={styles.skeletonPage} aria-busy="true" aria-label="Loading">
      <div className={`${styles.skel} ${styles.skelPlayer}`} />
      <div className={styles.skelBody}>
        <div className={`${styles.skel} ${styles.skelTitle}`} />
        <div className={`${styles.skel} ${styles.skelLine}`} style={{ width: '45%' }} />
        <div className={styles.skelRow}>
          <div className={`${styles.skel} ${styles.skelPill}`} />
          <div className={`${styles.skel} ${styles.skelPill}`} />
        </div>
        <div className={`${styles.skel} ${styles.skelLine}`} />
        <div className={`${styles.skel} ${styles.skelLine}`} style={{ width: '80%' }} />
      </div>
    </div>
  )
}

const COPY = {
  notfound: {
    Icon: Film,
    title: 'This title isn’t available',
    body: 'It may have been removed, or the link is wrong.',
  },
  error: {
    Icon: WifiOff,
    title: 'Something went wrong',
    body: 'We couldn’t load this title right now. Please try again in a moment.',
  },
  offline: {
    Icon: WifiOff,
    title: 'You’re offline',
    body: 'Check your internet connection, then try again.',
  },
}

/** Full-page error with a clear next step instead of a dead end. */
export function WatchError({ kind, onRetry }) {
  const navigate = useNavigate()
  const { Icon, title, body } = COPY[kind] || COPY.notfound
  return (
    <div className={styles.errorPage} role="alert">
      <Icon size={36} className={styles.errorIcon} aria-hidden="true" />
      <h1 className={styles.errorTitle}>{title}</h1>
      <p className={styles.errorBody}>{body}</p>
      <div className={styles.errorActions}>
        {kind === 'offline' || kind === 'error'
          ? <button type="button" className={styles.primaryBtn} onClick={onRetry}><RotateCcw size={16} /> Try again</button>
          : <button type="button" className={styles.primaryBtn} onClick={() => navigate('/browse')}><Search size={16} /> Browse titles</button>}
        <button type="button" className={styles.actionBtn} onClick={() => navigate(-1)}><ArrowLeft size={16} /> Go back</button>
      </div>
    </div>
  )
}
