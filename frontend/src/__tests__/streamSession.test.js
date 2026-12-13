import { readStoredStreamSession, storeStreamSession, clearStreamSession } from '../utils/streamSession'

beforeEach(() => sessionStorage.clear())

test('stores and reads the tab session', () => {
  storeStreamSession('s1')
  expect(readStoredStreamSession()).toBe('s1')
})

test('clear only removes the matching session', () => {
  storeStreamSession('s2')
  clearStreamSession('s1')
  expect(readStoredStreamSession()).toBe('s2')
  clearStreamSession('s2')
  expect(readStoredStreamSession()).toBeNull()
})

test('storing null removes it', () => {
  storeStreamSession('s3')
  storeStreamSession(null)
  expect(readStoredStreamSession()).toBeNull()
})
