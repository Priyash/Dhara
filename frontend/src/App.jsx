import { Component, useEffect, lazy, Suspense } from 'react'
import { Routes, Route, useLocation, useNavigationType } from 'react-router-dom'
import { useStore } from './store/useStore'
import Navbar from './components/Navbar'
import Home from './pages/Home'
import Browse from './pages/Browse'
import NotFound from './pages/NotFound'
import SearchOverlay from './components/SearchOverlay'
import PaywallModal from './components/PaywallModal'
import ContentDetailModal from './components/ContentDetailModal'
import AuthModal from './components/AuthModal'
import ScreenTransition from './components/ScreenTransition'
import VerifyEmailModal from './components/VerifyEmailModal'
import ReelUploadsToast from './components/ReelUploadsToast'
import styles from './App.module.css'
import { reportClientError } from './services/reportError'
import useDialogLabels from './hooks/useDialogLabels'

// Lazy-loaded routes — not part of the initial bundle.
// Home and Browse are loaded eagerly since every user visits them.
// Watch, Profile, Admin, CreatorStudio are loaded on-demand.
const Watch         = lazy(() => import('./pages/Watch'))
const Profile       = lazy(() => import('./pages/Profile'))
const Admin         = lazy(() => import('./pages/Admin'))
const CreatorStudio = lazy(() => import('./pages/CreatorStudio'))
const Reels         = lazy(() => import('./pages/Reels'))
const Info          = lazy(() => import('./pages/Info'))

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info.componentStack)
    reportClientError('boundary', error, { componentStack: info.componentStack })
  }

  componentDidUpdate(prevProps) {
    // Recover automatically when the reset key changes (e.g. route navigation),
    // so a single page crash doesn't wedge the app until a manual reload.
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false })
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        minHeight: '100vh', gap: '16px', padding: '24px', textAlign: 'center',
        background: '#0a0a0a', color: '#e5e5e5', fontFamily: 'sans-serif',
      }}>
        <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0 }}>Something went wrong</h2>
        <p style={{ fontSize: '14px', color: '#888', margin: 0, maxWidth: '360px' }}>
          An unexpected error occurred. Try refreshing the page.
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{
            padding: '10px 24px', borderRadius: '8px', border: 'none',
            background: '#db2777', color: '#0a0a0a', fontWeight: 600,
            fontSize: '14px', cursor: 'pointer',
          }}
        >
          Refresh page
        </button>
      </div>
    )
  }
}

function PageFallback() {
  return <div className={styles.pageFallback} />
}

// A new page starts at the top. Back/forward (POP) is left to the browser.
// Filter changes on the same page (?type=, ?filter=) keep the scroll position.
function useScrollToTopOnNavigate() {
  const { pathname } = useLocation()
  const navType = useNavigationType()
  useEffect(() => {
    if (navType === 'POP') return
    window.scrollTo(0, 0)
  }, [pathname, navType])
}

// After a 401 the API layer signs the user out (and reloads to Home when
// elsewhere). Tell them why, instead of silently dropping them on a signed-out page.
function useSessionExpiredNotice() {
  const openSessionExpired = useStore((s) => s.openSessionExpired)
  useEffect(() => {
    const show = () => {
      try { sessionStorage.removeItem('dhara:session-expired') } catch { /* private mode */ }
      openSessionExpired()
    }
    let flagged = false
    try { flagged = sessionStorage.getItem('dhara:session-expired') === '1' } catch { /* private mode */ }
    if (flagged) show()
    window.addEventListener('dhara:session-expired', show)
    return () => window.removeEventListener('dhara:session-expired', show)
  }, [openSessionExpired])
}

function AnimatedRoutes() {
  const location = useLocation()
  useDialogLabels()
  useScrollToTopOnNavigate()
  useSessionExpiredNotice()
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <div key={location.key} className={styles.routePane}>
        <Suspense fallback={<PageFallback />}>
          <Routes location={location}>
          <Route path="/"                element={<Home />} />
          <Route path="/browse"          element={<Browse />} />
          <Route path="/watch/:id"       element={<Watch />} />
          <Route path="/profile"         element={<Profile />} />
          <Route path="/admin"           element={<Admin />} />
          <Route path="/creator-studio"  element={<CreatorStudio />} />
          <Route path="/reels"           element={<Reels />} />
          <Route path="/reels/:id"       element={<Reels />} />
          <Route path="/info/:slug"      element={<Info />} />
          <Route path="*"                element={<NotFound />} />
          </Routes>
        </Suspense>
      </div>
    </ErrorBoundary>
  )
}

export default function App() {
  const { showSearch, showPaywall, showAuth, showVerifyEmail, selectedItem, initAuth } = useStore()

  useEffect(() => {
    const unsubscribe = initAuth()
    return unsubscribe
  }, [initAuth])

  return (
    <ErrorBoundary>
      <Navbar />
      <AnimatedRoutes />
      {showSearch      && <SearchOverlay />}
      {showPaywall     && <PaywallModal />}
      {showVerifyEmail && <VerifyEmailModal />}
      {showAuth        && <AuthModal />}
      {selectedItem    && <ContentDetailModal />}
      <ScreenTransition />
      <ReelUploadsToast />
    </ErrorBoundary>
  )
}
