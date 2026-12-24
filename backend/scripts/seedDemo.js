#!/usr/bin/env node
/**
 * Dev-only demo catalogue.
 *
 *   ALLOW_DEMO_SEED=1 DEMO_BUNNY_VIDEO_IDS="<guid>,<guid>" node scripts/seedDemo.js
 *   ALLOW_DEMO_SEED=1 node scripts/seedDemo.js --remove      # delete demo titles only
 *
 * Refuses to run in production. Titles are fictional and artwork is a gradient,
 * so no third-party metadata or posters (TMDB's free tier is non-commercial
 * only) ever enter the database. Playable streams come from videos you upload
 * to a dev Bunny library: list their GUIDs in DEMO_BUNNY_VIDEO_IDS. The Blender
 * open movies (Big Buck Bunny, Sintel, Tears of Steel; CC-BY) make good ones.
 */
import '../src/config/env.js'
import mongoose from 'mongoose'
import { connectMongoDB } from '../src/config/mongodb.js'
import { Content } from '../src/models/Content.js'
import { assertSafeToSeedDemo } from './lib/seedGuard.js'
import { buildDemoCatalog, parseVideoIds } from './lib/demoCatalog.js'

try {
  assertSafeToSeedDemo()
} catch (err) {
  console.error(`[seed:demo] ${err.message}`)
  process.exit(1)
}

await connectMongoDB()
try {
  if (process.argv.includes('--remove')) {
    const res = await Content.deleteMany({ isDemo: true })
    console.log(`[seed:demo] Removed ${res.deletedCount} demo titles.`)
  } else {
    const videoIds = parseVideoIds(process.env.DEMO_BUNNY_VIDEO_IDS)
    await Content.deleteMany({ isDemo: true })   // re-running replaces the set
    const docs = buildDemoCatalog({ videoIds })
    await Content.insertMany(docs)
    console.log(`[seed:demo] Added ${docs.length} demo titles.`)
    if (!videoIds.length) {
      console.warn('[seed:demo] No valid DEMO_BUNNY_VIDEO_IDS: titles will browse but not play.')
    }
  }
} finally {
  await mongoose.disconnect()
}
