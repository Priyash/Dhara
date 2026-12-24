import { describe, it, expect, beforeEach } from 'vitest'
import { useStore } from '../store/useStore'

describe('session expired notice', () => {
  beforeEach(() => useStore.setState({ showAuth: false, authNotice: '' }))

  it('opens sign-in with an explanation', () => {
    useStore.getState().openSessionExpired()
    const s = useStore.getState()
    expect(s.showAuth).toBe(true)
    expect(s.authMode).toBe('signin')
    expect(s.authNotice).toMatch(/session expired/i)
  })

  it('clears the notice when the modal closes', () => {
    useStore.getState().openSessionExpired()
    useStore.getState().closeAuth()
    expect(useStore.getState().authNotice).toBe('')
  })

  it('a normal sign-in open carries no stale notice', () => {
    useStore.getState().openSessionExpired()
    useStore.getState().closeAuth()
    useStore.getState().openAuth('signin')
    expect(useStore.getState().authNotice).toBe('')
  })
})
