import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TIER_IDS,
  applyForgettingCurve,
  higherTier,
  nextReviewAt,
  normalizeTier,
  retentionAt,
  reviewCurveEntry,
  stabilityDays,
  tierFromImportance,
  tierRank,
} from '../lib/tiers.js'

const DAY = 86_400_000
const START = Date.parse('2026-01-01T00:00:00.000Z')

test('tier vocabulary has four ordered levels and accepts English/Chinese aliases', () => {
  assert.deepEqual(TIER_IDS, ['temporary', 'longterm', 'important', 'permanent'])
  assert.equal(normalizeTier('临时'), 'temporary')
  assert.equal(normalizeTier('Temporary'), 'temporary')
  assert.equal(normalizeTier('long-term'), 'longterm')
  assert.equal(normalizeTier('长期'), 'longterm')
  assert.equal(normalizeTier('重要'), 'important')
  assert.equal(normalizeTier('永久'), 'permanent')
  assert.equal(normalizeTier('nonsense'), undefined)
  assert.equal(normalizeTier(5), undefined)
  assert.equal(higherTier('longterm', 'important'), 'important')
  assert.equal(tierRank('permanent') > tierRank('temporary'), true)
  assert.equal(tierFromImportance(1), 'temporary')
  assert.equal(tierFromImportance(2), 'temporary')
  assert.equal(tierFromImportance(3), 'longterm')
  assert.equal(tierFromImportance(4), 'important')
  assert.equal(tierFromImportance(5), 'permanent')
  assert.equal(tierFromImportance(6), undefined)
})

test('forgetting-curve stability grows with reviews and next review follows it', () => {
  assert.equal(stabilityDays('temporary', 0), 2)
  assert.equal(stabilityDays('temporary', 1), 4)
  assert.equal(stabilityDays('temporary', 10), 30)
  assert.equal(stabilityDays('longterm', 0), 14)
  assert.equal(stabilityDays('longterm', 2), 56)
  assert.equal(stabilityDays('important', 0), 30)
  assert.equal(stabilityDays('permanent', 99), Infinity)
  assert.equal(nextReviewAt('permanent', 0, new Date(START).toISOString()), null)
  assert.equal(nextReviewAt('longterm', 0, new Date(START).toISOString()), new Date(START + 14 * DAY).toISOString())
})

test('retention follows exp(-t / S) and review extends the schedule', () => {
  const entry = {
    tier: 'longterm', reviewCount: 0, lastReviewedAt: new Date(START).toISOString(),
    updatedAt: new Date(START).toISOString(),
  }
  assert.equal(retentionAt(entry, START), 1)
  assert.ok(Math.abs(retentionAt(entry, START + 14 * DAY) - Math.exp(-1)) < 1e-9)
  assert.ok(retentionAt(entry, START + 14 * DAY) < 0.4)
  const reviewed = reviewCurveEntry(entry, START + 14 * DAY)
  assert.equal(reviewed.reviewCount, 1)
  assert.equal(reviewed.lastReviewedAt, new Date(START + 14 * DAY).toISOString())
  assert.equal(reviewed.nextReviewAt, new Date(START + 42 * DAY).toISOString(), '14 + 28 days')
  assert.equal(retentionAt(reviewed, START + 14 * DAY), 1)
  const permanent = { ...entry, tier: 'permanent' }
  assert.equal(reviewCurveEntry(permanent, START + 14 * DAY), permanent)
})

test('temporary entries graduate after enough reviews', () => {
  const entry = {
    tier: 'temporary', reviewCount: 1, lastReviewedAt: new Date(START).toISOString(),
    updatedAt: new Date(START).toISOString(),
  }
  const promoted = reviewCurveEntry(entry, START + DAY, { promoteAfterReviews: 2 })
  assert.equal(promoted.tier, 'longterm')
  assert.equal(promoted.reviewCount, 0)
  assert.equal(promoted.nextReviewAt, new Date(START + 15 * DAY).toISOString())
})

test('applyForgettingCurve forgets temporary, demotes longterm, and protects important/permanent', () => {
  const at = START + 6 * DAY
  const old = new Date(START).toISOString()
  const entries = [
    { id: 'temp', tier: 'temporary', reviewCount: 0, lastReviewedAt: old, updatedAt: old, tags: [] },
    { id: 'long', tier: 'longterm', reviewCount: 0, lastReviewedAt: old, updatedAt: old, tags: [] },
    { id: 'imp', tier: 'important', reviewCount: 0, lastReviewedAt: old, updatedAt: old, tags: [] },
    { id: 'perm', tier: 'permanent', reviewCount: 0, lastReviewedAt: old, updatedAt: old, tags: [] },
  ]
  const result = applyForgettingCurve(entries, at, { forgetRetention: 0.05 })
  assert.equal(result.changed, true)
  assert.deepEqual(result.removed.map(entry => entry.id), ['temp'])
  assert.equal(result.demoted, 0)
  assert.deepEqual(result.entries.map(entry => entry.id), ['long', 'imp', 'perm'])

  const later = applyForgettingCurve(entries, START + 45 * DAY, { forgetRetention: 0.05 })
  assert.equal(later.demoted, 1)
  assert.equal(later.entries.find(entry => entry.id === 'long').tier, 'temporary')
  assert.deepEqual(later.removed.map(entry => entry.id), ['temp'])
  assert.equal(later.entries.find(entry => entry.id === 'imp').tier, 'important')
  assert.equal(later.entries.find(entry => entry.id === 'perm').tier, 'permanent')

  assert.equal(applyForgettingCurve(entries, later, { enabled: false }).changed, false)
})
