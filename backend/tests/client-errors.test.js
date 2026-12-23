import test from 'node:test'
import assert from 'node:assert/strict'
import { buildClientErrorReport } from '../src/routes/clientErrors.js'

test('caps field sizes so a hostile client cannot flood logs', () => {
  const r = buildClientErrorReport({ message: 'x'.repeat(5000), stack: 'y'.repeat(9000), page: 'z'.repeat(999) })
  assert.equal(r.message.length, 300)
  assert.equal(r.stack.length, 2000)
  assert.equal(r.page.length, 200)
})

test('ignores non-string fields and unknown kinds', () => {
  const r = buildClientErrorReport({ message: { a: 1 }, stack: 42, kind: 'sql; drop table' })
  assert.equal(r.message, 'Unknown client error')
  assert.equal(r.stack, '')
  assert.equal(r.kind, 'error')
})

test('tolerates an empty body', () => {
  assert.equal(buildClientErrorReport(undefined).kind, 'error')
})
