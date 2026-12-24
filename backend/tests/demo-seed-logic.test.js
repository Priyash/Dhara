import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildDemoCatalog, parseVideoIds } from '../scripts/lib/demoCatalog.js'
import { assertSafeToSeedDemo, assertSafeToWipe, isProductionEnv } from '../scripts/lib/seedGuard.js'

const G1 = '11111111-1111-4111-8111-111111111111'
const G2 = '22222222-2222-4222-8222-222222222222'

describe('seed guards', () => {
  it('treats NODE_ENV=production and the prod profile as production', () => {
    assert.equal(isProductionEnv({ NODE_ENV: 'production' }), true)
    assert.equal(isProductionEnv({ APP_PROFILE: 'prod' }), true)
    assert.equal(isProductionEnv({ NODE_ENV: 'development' }), false)
    assert.equal(isProductionEnv({}), false)
  })

  it('refuses demo seeding in production even with the opt-in', () => {
    assert.throws(() => assertSafeToSeedDemo({ NODE_ENV: 'production', ALLOW_DEMO_SEED: '1' }), /production/)
    assert.throws(() => assertSafeToSeedDemo({ APP_PROFILE: 'prod', ALLOW_DEMO_SEED: '1' }), /production/)
  })

  it('needs the explicit opt-in outside production', () => {
    assert.throws(() => assertSafeToSeedDemo({}), /ALLOW_DEMO_SEED=1/)
    assert.doesNotThrow(() => assertSafeToSeedDemo({ APP_PROFILE: 'dev', ALLOW_DEMO_SEED: '1' }))
  })

  it('never wipes content in production', () => {
    assert.throws(() => assertSafeToWipe({ NODE_ENV: 'production' }), /production/)
    assert.doesNotThrow(() => assertSafeToWipe({ APP_PROFILE: 'staging' }))
  })
})

describe('buildDemoCatalog', () => {
  const docs = buildDemoCatalog({ videoIds: [G1, G2], year: 2026 })

  it('marks every title as fictional demo data', () => {
    assert.ok(docs.length >= 10)
    for (const d of docs) {
      assert.equal(d.isDemo, true)
      assert.match(d.title, /^Demo: /)
      assert.deepEqual(d.cast ?? [], [])
      assert.equal(d.posterUrl, undefined)   // gradient only: no third-party artwork
    }
  })

  it('has unique titles and a search key for each', () => {
    assert.equal(new Set(docs.map((d) => d.title)).size, docs.length)
    for (const d of docs) assert.ok(d.searchKey)
  })

  it('hands out the video ids in rotation so every title plays', () => {
    const films = docs.filter((d) => d.type === 'Film')
    assert.ok(films.every((d) => [G1, G2].includes(d.bunnyVideoId)))
    assert.notEqual(films[0].bunnyVideoId, films[1].bunnyVideoId)
    const series = docs.find((d) => d.type === 'Series')
    assert.equal(series.seasons.length, 2)
    assert.ok(series.seasons.every((s) => s.episodes.every((e) => e.bunnyVideoId)))
  })

  it('builds browse-only titles when no video ids are given', () => {
    const bare = buildDemoCatalog()
    assert.ok(bare.every((d) => d.type === 'Series' || d.bunnyVideoId === undefined))
  })
})

describe('parseVideoIds', () => {
  it('keeps valid GUIDs and drops everything else', () => {
    assert.deepEqual(parseVideoIds(` ${G1}, not-a-guid ,${G2},, `), [G1, G2])
    assert.deepEqual(parseVideoIds(undefined), [])
  })
})
