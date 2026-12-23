import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import useUnloadGuard from '../hooks/useUnloadGuard'

describe('useUnloadGuard', () => {
  it('blocks unload only while active', () => {
    const { rerender } = renderHook(({ on }) => useUnloadGuard(on), { initialProps: { on: false } })
    const idle = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(idle)
    expect(idle.defaultPrevented).toBe(false)
    rerender({ on: true })
    const busy = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(busy)
    expect(busy.defaultPrevented).toBe(true)
    rerender({ on: false })
    const after = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })
})
