// Quality capping for hls.js: the plan's max height, optionally tightened by
// the viewer's Data saver setting.

/** Height Data saver caps playback at (mobile data friendly). */
export const DATA_SAVER_HEIGHT = 480

/** The cap actually applied to automatic quality selection. */
export function effectiveCap(maxQualityHeight, dataSaver = false) {
  const plan = maxQualityHeight ?? null
  if (!dataSaver) return plan
  return plan === null ? DATA_SAVER_HEIGHT : Math.min(plan, DATA_SAVER_HEIGHT)
}

/**
 * Caps hls.js automatic quality at the plan's max height (and Data saver when
 * on) and returns the levels the viewer may pick manually — those within the
 * plan. A manual pick above the applied cap drops back to auto.
 */
export function applyQualityCap(hls, levels, maxQualityHeight, { dataSaver = false } = {}) {
  const cap = effectiveCap(maxQualityHeight, dataSaver)
  if (!levels.length) return levels
  if (cap === null) {
    hls.autoLevelCapping = -1
  } else {
    const capIdx = levels.reduce((best, l, i) => ((l.height ?? 0) <= cap ? i : best), -1)
    hls.autoLevelCapping = capIdx >= 0 ? capIdx : 0
    if (hls.manualLevel > hls.autoLevelCapping) hls.nextLevel = -1
  }
  const plan = maxQualityHeight ?? null
  return plan === null ? levels : levels.filter((l) => (l.height ?? 0) <= plan)
}
