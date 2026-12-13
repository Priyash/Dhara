import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { signBunnyUrl, signedHlsUrl, signedFileUrl, DEFAULT_PLAYBACK_TTL_SECONDS } from '../src/services/bunnyToken.js'

// Test vectors from Bunny's reference implementation
// (github.com/BunnyWay/BunnyCDN.TokenAuthentication, nodejs/token.test.js).
const KEY = 'SecurityKey'
const EXPIRES = 1598024587

describe('signBunnyUrl — matches Bunny reference vectors', () => {
  it('query token with path allowed', () => {
    assert.equal(
      signBunnyUrl({ host: 'token-tester.b-cdn.net', path: '/abc/300kb.jpg', key: KEY, expires: EXPIRES, tokenPath: '/abc' }),
      'https://token-tester.b-cdn.net/abc/300kb.jpg?token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ&token_path=%2Fabc&expires=1598024587',
    )
  })

  it('directory (path-based) token with path allowed', () => {
    assert.equal(
      signBunnyUrl({ host: 'token-tester.b-cdn.net', path: '/abc/', key: KEY, expires: EXPIRES, tokenPath: '/abc', pathBased: true }),
      'https://token-tester.b-cdn.net/bcdn_token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ&token_path=%2Fabc&expires=1598024587/abc/',
    )
  })

  it('throws without a key', () => {
    assert.throws(() => signBunnyUrl({ host: 'h', path: '/a', key: '', expires: 1 }), /key is required/)
  })
})

describe('signedHlsUrl', () => {
  const url = signedHlsUrl({ host: 'vz-test.b-cdn.net', videoId: 'guid-1', key: KEY, ttlSeconds: 100, now: 1_000_000_000_000 })

  it('puts the token in the path so segment URLs inherit it', () => {
    assert.match(url, /^https:\/\/vz-test\.b-cdn\.net\/bcdn_token=HS256-[A-Za-z0-9_-]+&token_path=%2Fguid-1%2F&expires=1000000100\/guid-1\/playlist\.m3u8$/)
  })

  it('relative rendition and segment URLs keep the token', () => {
    const rendition = new URL('720p/video.m3u8', url).href
    const segment   = new URL('video0.ts', rendition).href
    assert.ok(rendition.includes('/bcdn_token=HS256-'))
    assert.ok(segment.includes('/bcdn_token=HS256-'))
    assert.ok(segment.endsWith('/guid-1/720p/video0.ts'))
  })

  it('defaults to a TTL long enough for a full film', () => {
    assert.ok(DEFAULT_PLAYBACK_TTL_SECONDS >= 4 * 3600)
  })
})

describe('signedFileUrl', () => {
  it('signs a single MP4 with a query token', () => {
    const url = signedFileUrl({ host: 'vz-test.b-cdn.net', path: '/guid-1/play_720p.mp4', key: KEY, ttlSeconds: 60, now: 0 })
    assert.match(url, /^https:\/\/vz-test\.b-cdn\.net\/guid-1\/play_720p\.mp4\?token=HS256-[A-Za-z0-9_-]+&expires=60$/)
  })
})
