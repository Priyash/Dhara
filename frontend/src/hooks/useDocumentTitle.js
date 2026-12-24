import { useEffect } from 'react'

/** Sets the browser tab title while the screen is mounted, then restores it.
 *  Gives tabs, history and bookmarks a meaningful name ("Bela Seshe · Dhara"). */
export default function useDocumentTitle(title) {
  useEffect(() => {
    if (!title) return undefined
    const previous = document.title
    document.title = `${title} · Dhara`
    return () => { document.title = previous }
  }, [title])
}
