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

import { createFocusManager, trapTab } from '../hooks/useDialogLabels'

describe('dialog focus', () => {
  beforeEach(() => { document.body.innerHTML = '<button id="opener">open</button>'; document.getElementById('opener').focus() })

  it('moves focus into a new dialog, preferring form fields, and restores it on close', () => {
    const sync = createFocusManager()
    const dlg = document.createElement('div')
    dlg.setAttribute('role', 'dialog')
    dlg.innerHTML = '<button id="x">Close</button><input id="name" />'
    document.body.appendChild(dlg)
    sync()
    expect(document.activeElement.id).toBe('name')
    dlg.remove()
    document.activeElement.blur?.()
    sync()
    expect(document.activeElement.id).toBe('opener')
  })

  it('leaves focus alone when the dialog already took it', () => {
    const sync = createFocusManager()
    const dlg = document.createElement('div')
    dlg.setAttribute('role', 'dialog')
    dlg.innerHTML = '<input id="a" /><input id="b" />'
    document.body.appendChild(dlg)
    dlg.querySelector('#b').focus()
    sync()
    expect(document.activeElement.id).toBe('b')
  })

  it('wraps Tab and Shift+Tab inside the dialog', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><button id="f">1</button><button id="l">2</button></div>')
    document.getElementById('l').focus()
    const tab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
    trapTab(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement.id).toBe('f')
    const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true })
    trapTab(back)
    expect(document.activeElement.id).toBe('l')
  })

  it('pulls focus back in when it has escaped the dialog', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><button id="f">1</button></div>')
    document.getElementById('opener').focus()
    trapTab(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    expect(document.activeElement.id).toBe('f')
  })
})
