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

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'

function isUsable(el) {
  if (el.disabled || el.hidden || el.type === 'hidden') return false
  const cs = getComputedStyle(el)
  return cs.display !== 'none' && cs.visibility !== 'hidden'
}

export function focusableIn(dlg) {
  return [...dlg.querySelectorAll(FOCUSABLE)].filter(isUsable)
}

export function topDialog(root = document) {
  const all = root.querySelectorAll('[role="dialog"]')
  return all.length ? all[all.length - 1] : null
}

/** Keeps Tab inside the top-most dialog (aria-modal says the page behind is inert). */
export function trapTab(e, root = document) {
  if (e.key !== 'Tab') return
  const dlg = topDialog(root)
  if (!dlg) return
  const items = focusableIn(dlg)
  if (!items.length) { e.preventDefault(); return }
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement
  if (!dlg.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return }
  if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
}

/** Moves focus into a newly opened dialog and hands it back to whatever opened it on close. */
export function createFocusManager() {
  const openers = new Map() // dialog element -> element that had focus when it opened
  return function sync() {
    for (const [dlg, opener] of openers) {
      if (dlg.isConnected) continue
      openers.delete(dlg)
      const a = document.activeElement
      const lost = !a || a === document.body || !document.contains(a)
      if (lost && opener && opener.isConnected && typeof opener.focus === 'function') opener.focus()
    }
    document.querySelectorAll('[role="dialog"]').forEach((dlg) => {
      if (openers.has(dlg)) return
      openers.set(dlg, document.activeElement)
      if (dlg.contains(document.activeElement)) return
      const items = focusableIn(dlg)
      const target = items.find((el) => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) || items[0]
      if (target) target.focus()
      else { dlg.setAttribute('tabindex', '-1'); dlg.focus() }
    })
  }
}

export default function useDialogLabels() {
  useEffect(() => {
    const sync = createFocusManager()
    const run = () => { labelDialogs(); sync() }
    run()
    const observer = new MutationObserver(run)
    observer.observe(document.body, { childList: true, subtree: true })
    document.addEventListener('keydown', trapTab, true)
    return () => { observer.disconnect(); document.removeEventListener('keydown', trapTab, true) }
  }, [])
}
