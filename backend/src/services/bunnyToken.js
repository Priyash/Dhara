import { createHmac } from 'node:crypto'

/**
 * Bunny CDN token authentication (current HS256 format).
 *
 * Matches Bunny's reference implementation (github.com/BunnyWay/BunnyCDN.TokenAuthentication):
 *   token = "HS256-" + base64url( HMAC-SHA256(key, signaturePath + expires + signingData) )
 *   signaturePath = token_path when set, otherwise the URL path
 *   signingData   = signed params (here only token_path) as sorted key=value pairs
 *
 * Two URL shapes:
 *   query  → https://zone/abc/file.mp4?token=…&expires=…              (single file)
 *   path   → https://zone/bcdn_token=…&token_path=%2Fabc%2F&expires=…/abc/playlist.m3u8
 *
 * HLS must use the path shape with a directory token_path: the player builds
 * rendition and segment URLs relative to the manifest, so a query-string token
 * is dropped and every segment request returns 403.
 */

/** Default validity for playback tokens. Long enough for a full film plus pauses. */
export const DEFAULT_PLAYBACK_TTL_SECONDS = 6 * 60 * 60

export function playbackTtlSeconds() {
  const fromEnv = Number(process.env.BUNNY_TOKEN_TTL_SECONDS)
  return Number.isFinite(fromEnv) && fromEnv > 0 ? Math.floor(fromEnv) : DEFAULT_PLAYBACK_TTL_SECONDS
}

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * Signs a Bunny CDN URL.
 *
 * @param {object}  opts
 * @param {string}  opts.host        Pull zone hostname, e.g. vz-abc.b-cdn.net
 * @param {string}  opts.path        File path starting with "/", e.g. /guid/playlist.m3u8
 * @param {string}  opts.key         Pull zone token authentication key
 * @param {number}  opts.expires     Unix timestamp (seconds) when the URL stops working
 * @param {string} [opts.tokenPath]  Path prefix the token unlocks, e.g. /guid/ (directory token)
 * @param {boolean}[opts.pathBased]  Put the token in the URL path (required for HLS)
 * @returns {string}
 */
export function signBunnyUrl({ host, path, key, expires, tokenPath = '', pathBased = false }) {
  if (!key) throw new Error('signBunnyUrl: key is required')
  if (!host || !path || !path.startsWith('/')) throw new Error('signBunnyUrl: host and absolute path are required')

  const exp = String(Math.floor(Number(expires)))
  const signaturePath = tokenPath || path
  const signingData = tokenPath ? `token_path=${tokenPath}` : ''
  const urlData = tokenPath ? `&token_path=${encodeURIComponent(tokenPath)}` : ''

  const hmac = createHmac('sha256', key)
  hmac.update(signaturePath)
  hmac.update(exp)
  hmac.update(signingData)
  const token = `HS256-${base64url(hmac.digest())}`

  return pathBased
    ? `https://${host}/bcdn_token=${token}${urlData}&expires=${exp}${path}`
    : `https://${host}${path}?token=${token}${urlData}&expires=${exp}`
}

/**
 * Signed HLS manifest URL for a Bunny Stream video. The token covers every file
 * under /{videoId}/ (renditions, segments, thumbnails) via a directory token.
 */
export function signedHlsUrl({ host, videoId, key, ttlSeconds = playbackTtlSeconds(), now = Date.now() }) {
  const expires = Math.floor(now / 1000) + ttlSeconds
  return signBunnyUrl({
    host,
    path:      `/${videoId}/playlist.m3u8`,
    key,
    expires,
    tokenPath: `/${videoId}/`,
    pathBased: true,
  })
}

/** Signed single-file URL (MP4 fallback, thumbnails, frame extraction). */
export function signedFileUrl({ host, path, key, ttlSeconds = playbackTtlSeconds(), now = Date.now() }) {
  const expires = Math.floor(now / 1000) + ttlSeconds
  return signBunnyUrl({ host, path, key, expires })
}
