import { signedHlsUrl } from '../services/bunnyToken.js'

/**
 * Builds a Bunny CDN HLS URL.
 * Reels are always signed — they require auth to watch but have no subscription gate.
 * Uses a path-based directory token so rendition/segment requests inherit it
 * (see services/bunnyToken.js).
 */
export function buildHlsUrl(videoId) {
  const pullZone = process.env.BUNNY_CDN_PULL_ZONE
  const base     = `https://${pullZone}/${videoId}/playlist.m3u8`
  const key      = process.env.BUNNY_CDN_TOKEN_AUTH_KEY || ''

  if (!key) return base  // dev fallback — unsigned

  return signedHlsUrl({ host: pullZone, videoId, key })
}
