/**
 * Safety checks shared by the seed scripts. Pure functions so they can be
 * tested without a database.
 */

/** True when the environment looks like production (or is not clearly dev). */
export function isProductionEnv(env = process.env) {
  const profile = env.APP_PROFILE || (env.NODE_ENV === 'production' ? 'prod' : 'dev')
  return env.NODE_ENV === 'production' || profile === 'prod'
}

/**
 * Throws unless it is safe to write demo data. Demo titles must never reach a
 * real catalogue, so this needs a dev/staging profile AND an explicit opt-in.
 */
export function assertSafeToSeedDemo(env = process.env) {
  if (isProductionEnv(env)) {
    throw new Error('Refusing to seed demo data: this is a production environment.')
  }
  if (env.ALLOW_DEMO_SEED !== '1') {
    throw new Error('Set ALLOW_DEMO_SEED=1 to confirm you want demo titles written to this database.')
  }
}

/** Guards destructive seed operations (`--force` wipes every title). */
export function assertSafeToWipe(env = process.env) {
  if (isProductionEnv(env)) {
    throw new Error('Refusing to delete content: this is a production environment.')
  }
}
