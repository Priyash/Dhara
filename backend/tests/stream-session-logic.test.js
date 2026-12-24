import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { isReplaceableSessionId } from '../src/routes/content.helpers.js'

describe('isReplaceableSessionId', () => {
  it('accepts ids issued by the stream route', () => {
    assert.equal(isReplaceableSessionId(randomUUID()), true)
  })

  it('rejects anything else before it reaches Mongo', () => {
    for (const v of ['', 'abc', null, undefined, 42, { $ne: null }, ['x'], 'not-a-uuid-0000-0000-000000000000']) {
      assert.equal(isReplaceableSessionId(v), false, String(v))
    }
  })
})

import { holdsStreamSlot } from '../src/routes/content.helpers.js'

describe('holdsStreamSlot', () => {
  const a = { sessionId: 'a' }, b = { sessionId: 'b' }

  it('keeps the slot when this session is among the oldest `max`', () => {
    assert.equal(holdsStreamSlot([a], 'a'), true)
    assert.equal(holdsStreamSlot([a, b], 'b'), true)
  })

  it('loses the slot when older sessions fill the limit', () => {
    // one-stream plan: the oldest session is `a`, so a racing `b` must back off
    assert.equal(holdsStreamSlot([a], 'b'), false)
  })

  it('fails closed on bad input', () => {
    assert.equal(holdsStreamSlot(null, 'a'), false)
    assert.equal(holdsStreamSlot([], 'a'), false)
    assert.equal(holdsStreamSlot([null], 'a'), false)
  })
})
