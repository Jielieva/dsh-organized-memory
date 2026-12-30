/**
 * Four memory tiers and the forgetting-curve model.
 *
 * Retention follows the Ebbinghaus curve R(t) = exp(-t / S), where S is the
 * entry's stability in days. A review strengthens S by the tier's growth
 * factor, which pushes the next review further out (spaced repetition).
 * Only temporary and long-term entries can be forgotten automatically:
 *   - temporary: removed when retention falls below the forgetting threshold.
 *   - longterm: demoted to temporary when retention falls below the threshold,
 *     then given one temporary grace period before being forgotten.
 *   - important: never forgotten or demoted; reviews still extend its schedule.
 *   - permanent: never forgotten, demoted, or scheduled for review.
 *
 * Pure helpers with no Node-specific imports so both the Host store and tests
 * can use them.
 */

export const TIER_IDS = Object.freeze(['temporary', 'longterm', 'important', 'permanent'])
export const DEFAULT_TIER = 'longterm'

export const TIER_POLICIES = Object.freeze({
  temporary: Object.freeze({
    id: 'temporary', en: 'Temporary', rank: 1,
    stabilityDays: 2, growth: 2, maxStabilityDays: 30,
  }),
  longterm: Object.freeze({
    id: 'longterm', en: 'Long-term', rank: 2,
    stabilityDays: 14, growth: 2, maxStabilityDays: 180,
  }),
  important: Object.freeze({
    id: 'important', en: 'Important', rank: 3,
    stabilityDays: 30, growth: 2, maxStabilityDays: 365,
  }),
  permanent: Object.freeze({
    id: 'permanent', en: 'Permanent', rank: 4,
    stabilityDays: Infinity, growth: 1, maxStabilityDays: Infinity,
  }),
})

const DAY_MS = 86_400_000

const TIER_ALIASES = new Map([
  ['temporary', 'temporary'], ['temp', 'temporary'], ['临时', 'temporary'], ['短期', 'temporary'],
  ['longterm', 'longterm'], ['long-term', 'longterm'], ['long_term', 'longterm'],
  ['长期', 'longterm'],
  ['important', 'important'], ['重要', 'important'],
  ['permanent', 'permanent'], ['forever', 'permanent'], ['永久', 'permanent'],
])

function compact(value) {
  return String(value).normalize('NFKC').toLowerCase().trim().replace(/[\s_-]+/g, '')
}

/**
 * Normalize a tier name or alias (English ids or Chinese labels).
 * @returns {'temporary'|'longterm'|'important'|'permanent'|undefined}
 */
export function normalizeTier(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined
  return TIER_ALIASES.get(compact(value))
}

/** Map a legacy importance value (1-5) onto a tier. */
export function tierFromImportance(value) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 5) return undefined
  if (number <= 2) return 'temporary'
  if (number === 3) return 'longterm'
  if (number === 4) return 'important'
  return 'permanent'
}

/** The tier with the higher rank; ties keep `current`. */
export function higherTier(a, b) {
  return tierRank(a) >= tierRank(b) ? a : b
}

export function tierRank(tier) {
  return TIER_POLICIES[tier]?.rank ?? 0
}

/** Stability in days after `reviewCount` successful reviews. */
export function stabilityDays(tier, reviewCount) {
  const policy = TIER_POLICIES[tier]
  if (!policy) return 0
  if (!Number.isFinite(policy.stabilityDays)) return Infinity
  const count = Math.max(0, Math.min(64, Math.trunc(Number(reviewCount) || 0)))
  return Math.min(policy.maxStabilityDays, policy.stabilityDays * Math.pow(policy.growth, count))
}

function timeOf(value) {
  const time = typeof value === 'number' ? value : Date.parse(String(value ?? ''))
  return Number.isFinite(time) ? time : null
}

/** When the next spaced review is due; permanent entries have no schedule. */
export function nextReviewAt(tier, reviewCount, lastReviewedAt) {
  if (tier === 'permanent') return null
  const base = timeOf(lastReviewedAt)
  if (base === null) return null
  const stability = stabilityDays(tier, reviewCount)
  if (!Number.isFinite(stability)) return null
  return new Date(base + stability * DAY_MS).toISOString()
}

/** Current retention in [0, 1] from the forgetting curve. */
export function retentionAt(entry, now = Date.now()) {
  if (!entry || entry.tier === 'permanent') return 1
  const base = timeOf(entry.lastReviewedAt) ?? timeOf(entry.updatedAt) ?? timeOf(entry.createdAt)
  if (base === null) return 0
  const nowMs = timeOf(now) ?? Date.now()
  const stability = stabilityDays(entry.tier, entry.reviewCount)
  if (!Number.isFinite(stability) || stability <= 0) return 0
  const elapsedDays = Math.max(0, (nowMs - base) / DAY_MS)
  return Math.max(0, Math.min(1, Math.exp(-elapsedDays / stability)))
}

/** A UI-friendly snapshot of an entry's review state. */
export function reviewStateOf(entry, now = Date.now()) {
  const nowMs = timeOf(now) ?? Date.now()
  const next = entry?.nextReviewAt ?? nextReviewAt(entry?.tier, entry?.reviewCount, entry?.lastReviewedAt)
  return {
    tier: entry?.tier,
    retention: retentionAt(entry, nowMs),
    stabilityDays: stabilityDays(entry?.tier, entry?.reviewCount),
    nextReviewAt: entry?.tier === 'permanent' ? null : next,
    due: entry?.tier !== 'permanent' && typeof next === 'string' && nowMs >= (timeOf(next) ?? Infinity),
    reviewCount: Number.isInteger(entry?.reviewCount) ? entry.reviewCount : 0,
  }
}

function cloneEntry(entry) {
  return {
    ...entry,
    tags: Array.isArray(entry.tags) ? [...entry.tags] : [],
    ...(entry.source !== undefined && entry.source !== null ? { source: { ...entry.source } } : {}),
  }
}

/**
 * Apply one successful review: bump the review count, strengthen stability,
 * and schedule the next review. Temporary entries graduate to long-term after
 * `promoteAfterReviews` reviews (0 disables graduation). Permanent entries are
 * left unchanged.
 */
export function reviewCurveEntry(entry, now = Date.now(), options = {}) {
  const nowMs = timeOf(now) ?? Date.now()
  if (!entry) return entry
  if (entry.tier === 'permanent') return entry
  const nowText = new Date(nowMs).toISOString()
  let tier = TIER_POLICIES[entry.tier] ? entry.tier : DEFAULT_TIER
  let reviewCount = Math.min(999, Math.max(0, (Number.isInteger(entry.reviewCount) ? entry.reviewCount : 0) + 1))
  const promoteAfter = Number.isInteger(options.promoteAfterReviews) ? options.promoteAfterReviews : 3
  if (tier === 'temporary' && promoteAfter > 0 && reviewCount >= promoteAfter) {
    tier = 'longterm'
    reviewCount = 0
  }
  return {
    ...cloneEntry(entry),
    tier,
    reviewCount,
    lastReviewedAt: nowText,
    nextReviewAt: nextReviewAt(tier, reviewCount, nowText),
  }
}

/**
 * Apply forgetting/demotion for the current time.
 * @returns {{ entries: object[], removed: object[], demoted: number, changed: boolean }}
 */
export function applyForgettingCurve(entries, now = Date.now(), options = {}) {
  if (!Array.isArray(entries)) return { entries: [], removed: [], demoted: 0, changed: false }
  if (options.enabled === false) return { entries, removed: [], demoted: 0, changed: false }
  const rawThreshold = Number(options.forgetRetention)
  const threshold = Number.isFinite(rawThreshold)
    ? Math.min(0.9, Math.max(0.0001, rawThreshold))
    : 0.05
  const nowMs = timeOf(now) ?? Date.now()
  const nowText = new Date(nowMs).toISOString()
  const kept = []
  const removed = []
  let demoted = 0
  let changed = false
  for (const entry of entries) {
    if (entry.tier === 'longterm' && retentionAt(entry, nowMs) < threshold) {
      kept.push({
        ...cloneEntry(entry),
        tier: 'temporary',
        reviewCount: 0,
        lastReviewedAt: nowText,
        nextReviewAt: nextReviewAt('temporary', 0, nowText),
      })
      demoted += 1
      changed = true
      continue
    }
    if (entry.tier === 'temporary' && retentionAt(entry, nowMs) < threshold) {
      removed.push(cloneEntry(entry))
      changed = true
      continue
    }
    kept.push(entry)
  }
  return { entries: kept, removed, demoted, changed }
}
