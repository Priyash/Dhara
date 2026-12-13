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
