// Remembers this tab's stream session across page refreshes (sessionStorage is
// per tab and survives reload). The Watch page sends it as `replace` when it
// asks for a new stream URL, so a refresh or "next episode" doesn't count the
// tab's own previous session against a one-stream plan.

const KEY = 'dhara_stream_session'

export function readStoredStreamSession() {
  try {
    return sessionStorage.getItem(KEY) || null
  } catch {
    return null
  }
}

export function storeStreamSession(sessionId) {
  try {
    if (sessionId) sessionStorage.setItem(KEY, sessionId)
    else sessionStorage.removeItem(KEY)
  } catch {
    // storage unavailable (private mode, embedded webview) — refresh will just
    // wait out the 90 s heartbeat window as before
  }
}

/** Forget the stored session, but only if it is the one being ended. */
export function clearStreamSession(sessionId) {
  if (readStoredStreamSession() === sessionId) storeStreamSession(null)
}
