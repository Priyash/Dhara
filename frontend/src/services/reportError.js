// Sends browser crashes to the backend so a white screen on a viewer's phone
// is visible to us. Best effort: never throws, never blocks, de-duplicated and
// capped per page load so a render loop can't flood the endpoint.
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000'
const MAX_PER_SESSION = 5
const seen = new Set()

export function reportClientError(kind, error, extra = {}) {
  try {
    const message = String(error?.message || error || 'Unknown error')
    const key = `${kind}:${message}`
    if (seen.has(key) || seen.size >= MAX_PER_SESSION) return
    seen.add(key)
    const body = JSON.stringify({
      kind,
      message,
      stack: error?.stack,
      componentStack: extra.componentStack,
      page: window.location.pathname,
      build: import.meta.env.MODE,
    })
    const url = `${BASE_URL}/api/client-errors`
    if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
  } catch { /* reporting must never break the app */ }
}

export function installGlobalErrorReporting() {
  window.addEventListener('error', (e) => reportClientError('error', e.error || e.message))
  window.addEventListener('unhandledrejection', (e) => reportClientError('rejection', e.reason))
}
