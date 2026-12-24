import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { X, Mail, Lock, Eye, EyeOff } from 'lucide-react'
import { useStore } from '../store/useStore'
import styles from './AuthModal.module.css'

function friendlyError(code) {
  switch (code) {
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Incorrect email or password.'
    case 'auth/email-already-in-use':
      return 'An account with this email already exists.'
    case 'auth/invalid-email':
      return 'Please enter a valid email address.'
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.'
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.'
    case 'auth/network-request-failed':
      return 'Network error. Please check your connection and try again.'
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support.'
    default:
      return 'Something went wrong. Please try again.'
  }
}

export default function AuthModal() {
  const { authMode, authNotice, authRedirectPath, closeAuth, signIn, signUp, setAuthMode, runScreenTransition, sendPasswordReset } = useStore()
  const navigate = useNavigate()

  const [email,    setEmail]    = useState('')
  const [password, setPassword] = useState('')
  const [showPw,   setShowPw]   = useState(false)
  const [loading,  setLoading]  = useState(false)
  const [error,    setError]    = useState(null)
  const [notice,   setNotice]   = useState('')
  const [resetting, setResetting] = useState(false)

  const isSignUp = authMode === 'signup'

  // Escape closes the dialog (unless a sign-in is mid-flight)
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !loading) closeAuth() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [closeAuth, loading])

  const handleForgot = async () => {
    setError(null); setNotice('')
    if (!email.trim()) { setError('Type your email above first, then tap "Forgot password?".'); return }
    setResetting(true)
    try {
      const sentTo = await sendPasswordReset(email)
      setNotice(`If an account exists for ${sentTo}, a reset link is on its way. Check your spam folder too.`)
    } catch (err) {
      setError(err?.message || 'Could not send the reset link. Please try again.')
    } finally {
      setResetting(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      if (isSignUp) {
        await signUp(email, password)
      } else {
        await signIn(email, password)
      }

      await runScreenTransition(
        isSignUp ? 'Setting up your profile...' : 'Signing you in...',
        async () => {
          const destination = authRedirectPath || null
          closeAuth()
          // If the user was trying to do something specific (e.g. watch a film),
          // send them there. Otherwise stay on the current page — navigating to '/'
          // would be disorienting if they signed in from Browse or a watch gate.
          if (destination) navigate(destination, { replace: true })
        }
      )
    } catch (err) {
      console.error('[auth] sign-in error:', err)
      setError(friendlyError(err.code))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.backdrop} role="dialog" aria-modal="true" aria-label={isSignUp ? 'Create your Dhara account' : 'Sign in to Dhara'}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.header}>
          <button className={styles.closeBtn} onClick={closeAuth} aria-label="Close">
            <X size={16} />
          </button>
          <div className={styles.logo}>ধারা</div>
          <h2 className={styles.heading}>
            {isSignUp ? 'Create your account' : 'Welcome back'}
          </h2>
          <p className={styles.sub}>
            {isSignUp ? 'Start watching Bengali content today' : 'Sign in to continue watching'}
          </p>
          {authNotice && <p className={styles.notice} role="status">{authNotice}</p>}
        </div>

        {/* Tabs */}
        <div className={styles.tabs}>
          <button
            className={`${styles.tab} ${!isSignUp ? styles.tabActive : ''}`}
            onClick={() => { setAuthMode('signin'); setEmail(''); setPassword(''); setError(null) }}
          >
            Sign In
          </button>
          <button
            className={`${styles.tab} ${isSignUp ? styles.tabActive : ''}`}
            onClick={() => { setAuthMode('signup'); setEmail(''); setPassword(''); setError(null) }}
          >
            Sign Up
          </button>
        </div>

        {/* Form */}
        <form className={styles.body} onSubmit={handleSubmit}>
          {/* Email */}
          <div className={styles.field}>
            <label className={styles.label} htmlFor="auth-email">Email</label>
            <div className={styles.inputWrap}>
              <Mail size={16} className={styles.inputIcon} />
              <input
                id="auth-email"
                className={styles.input}
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                autoFocus
              />
            </div>
          </div>

          {/* Password */}
          <div className={styles.field}>
            <label className={styles.label} htmlFor="auth-password">Password</label>
            <div className={styles.inputWrap}>
              <Lock size={16} className={styles.inputIcon} />
              <input
                id="auth-password"
                className={styles.input}
                type={showPw ? 'text' : 'password'}
                placeholder={isSignUp ? 'Min. 6 characters' : 'Your password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
              />
              <button
                type="button"
                className={styles.eyeBtn}
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {!isSignUp && (
            <button type="button" className={styles.forgot} onClick={handleForgot} disabled={resetting || loading}>
              {resetting ? 'Sending…' : 'Forgot password?'}
            </button>
          )}

          {/* Error / notice */}
          {error && <p className={styles.error} role="alert">{error}</p>}
          {notice && <p className={styles.notice} role="status">{notice}</p>}

          {/* Submit */}
          <button className={styles.submit} type="submit" disabled={loading}>
            {loading ? 'Please wait…' : isSignUp ? 'Create Account' : 'Sign In'}
          </button>

          <p className={styles.switch}>
            {isSignUp ? 'Already have an account?' : "Don't have an account?"}{' '}
            <button
              type="button"
              className={styles.switchLink}
              onClick={() => { setAuthMode(isSignUp ? 'signin' : 'signup'); setEmail(''); setPassword(''); setError(null) }}
            >
              {isSignUp ? 'Sign in' : 'Sign up'}
            </button>
          </p>
        </form>
      </div>
    </div>
  )
}
