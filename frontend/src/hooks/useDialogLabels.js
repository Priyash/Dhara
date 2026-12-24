import { useEffect } from 'react'

let counter = 0

/** Gives every open [role=dialog] an accessible name from its own heading, so
 *  screen readers announce "Manage View Rates, dialog" instead of just "dialog".
 *  Dialogs that already set aria-label / aria-labelledby are left alone. */
export function labelDialogs(root = document) {
  root.querySelectorAll('[role="dialog"]').forEach((dlg) => {
    if (dlg.hasAttribute('aria-label') || dlg.hasAttribute('aria-labelledby')) return
    const heading = dlg.querySelector('h1, h2, h3')
    if (!heading || !heading.textContent.trim()) return
    if (!heading.id) heading.id = `dlg-title-${++counter}`
    dlg.setAttribute('aria-labelledby', heading.id)
  })
}

export default function useDialogLabels() {
  useEffect(() => {
    labelDialogs()
    const observer = new MutationObserver(() => labelDialogs())
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
}
