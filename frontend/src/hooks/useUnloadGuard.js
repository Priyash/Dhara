import { useEffect } from 'react'

// Asks the browser to confirm before the tab is closed or reloaded while `active` is true
// (e.g. a file upload is in flight and would be lost).
export default function useUnloadGuard(active) {
  useEffect(() => {
    if (!active) return undefined
    const onBeforeUnload = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [active])
}
