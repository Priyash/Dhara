const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * True when `value` looks like a stream session id issued by GET /:id/stream
 * (crypto.randomUUID). Used to validate the `replace` query parameter before
 * it reaches a Mongo query.
 */
export function isReplaceableSessionId(value) {
  return typeof value === 'string' && SESSION_ID_RE.test(value)
}
