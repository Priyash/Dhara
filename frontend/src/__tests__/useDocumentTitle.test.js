import { describe, it, expect, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import useDocumentTitle from '../hooks/useDocumentTitle'

describe('useDocumentTitle', () => {
  afterEach(() => { document.title = '' })

  it('sets the title and restores the previous one on unmount', () => {
    document.title = 'Home'
    const { unmount } = renderHook(() => useDocumentTitle('Bela Seshe'))
    expect(document.title).toBe('Bela Seshe · Dhara')
    unmount()
    expect(document.title).toBe('Home')
  })

  it('leaves the title alone when given nothing', () => {
    document.title = 'Home'
    renderHook(() => useDocumentTitle(''))
    expect(document.title).toBe('Home')
  })
})
