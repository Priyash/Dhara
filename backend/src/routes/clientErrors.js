import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import report from '../integrations/sentryReporter.js'

// Browser crash reports. Without this a white-screen on a viewer's phone is
// invisible to us. Unauthenticated by design (the crash may be a sign-in
// failure), so: tight per-IP limit, hard size caps, no data stored.
const router = Router()

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
})

const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '')

export function buildClientErrorReport(body = {}) {
  return {
    message: clip(body.message, 300) || 'Unknown client error',
    stack: clip(body.stack, 2000),
    componentStack: clip(body.componentStack, 1500),
    page: clip(body.page, 200),
    kind: ['boundary', 'error', 'rejection'].includes(body.kind) ? body.kind : 'error',
    build: clip(body.build, 40),
  }
}

router.post('/', limiter, (req, res) => {
  const r = buildClientErrorReport(req.body)
  console.error('[client-error]', JSON.stringify(r))
  try { report(new Error(`[client] ${r.message}`), r) } catch { /* reporting must never fail the request */ }
  res.status(204).end()
})

export default router
