import { describe, it, expect, beforeEach } from 'vitest'
import { labelDialogs } from '../hooks/useDialogLabels'

describe('labelDialogs', () => {
  beforeEach(() => { document.body.innerHTML = '' })

  it('names a dialog from its heading', () => {
    document.body.innerHTML = '<div role="dialog"><h2>Manage View Rates</h2></div>'
    labelDialogs()
    const dlg = document.querySelector('[role=dialog]')
    const id = dlg.getAttribute('aria-labelledby')
    expect(document.getElementById(id).textContent).toBe('Manage View Rates')
  })

  it('does not override an existing label', () => {
    document.body.innerHTML = '<div role="dialog" aria-label="Confirm"><h2>Other</h2></div>'
    labelDialogs()
    expect(document.querySelector('[role=dialog]').hasAttribute('aria-labelledby')).toBe(false)
  })

  it('skips dialogs without a heading', () => {
    document.body.innerHTML = '<div role="dialog"><p>hi</p></div>'
    labelDialogs()
    expect(document.querySelector('[role=dialog]').hasAttribute('aria-labelledby')).toBe(false)
  })
})
