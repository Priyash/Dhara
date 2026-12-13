import { useCallback, useState } from 'react'

// Viewer preferences that persist across titles and sessions.
const KEY = 'dhara_player_prefs'
const DEFAULTS = { subtitleLang: null, captionSize: 'm', dataSaver: false }

export const CAPTION_SIZES = [
  { id: 's', label: 'Small' },
  { id: 'm', label: 'Medium' },
  { id: 'l', label: 'Large' },
]

export function readPlayerPrefs() {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) || '{}')
    return { ...DEFAULTS, ...(stored && typeof stored === 'object' ? stored : {}) }
  } catch {
    return { ...DEFAULTS }
  }
}

export function usePlayerPrefs() {
  const [prefs, setPrefs] = useState(readPlayerPrefs)
  const setPref = useCallback((name, value) => {
    setPrefs((prev) => {
      const next = { ...prev, [name]: value }
      try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage blocked */ }
      return next
    })
  }, [])
  return [prefs, setPref]
}
