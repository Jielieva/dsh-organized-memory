/**
 * Persistent, organized cross-session memory store.
 *
 * The authoritative data lives in `<dir>/memory.json`; `<dir>/memory.md` is a
 * human-readable mirror regenerated on every write. Entries are kept in
 * categories and deduplicated by category + title; there is no hard entry cap.
 * The store has no dependency on DeepSeek Harness packages so it can be
 * tested (and used) with plain Node.js.
 */
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  DEFAULT_TIER,
  TIER_IDS,
  applyForgettingCurve,
  higherTier,
  nextReviewAt as computeNextReviewAt,
  normalizeTier,
  reviewCurveEntry,
  reviewStateOf,
  tierFromImportance,
  tierRank,
} from './tiers.js'

export const MEMORY_VERSION = 2

const ARCHIVE_VERSION = 1
const ARCHIVE_LIMIT = 1000

/** Fixed, ordered category vocabulary. Order is also the digest display order. */
export const CATEGORIES = Object.freeze([
  { id: 'identity', en: 'Identity', label: '身份与背景' },
  { id: 'preference', en: 'Preferences', label: '偏好与习惯' },
  { id: 'rule', en: 'Rules', label: '约定与要求' },
  { id: 'project', en: 'Projects', label: '项目与工作' },
  { id: 'knowledge', en: 'Knowledge', label: '知识与资料' },
  { id: 'other', en: 'Other', label: '其他' },
])

export const CATEGORY_IDS = Object.freeze(CATEGORIES.map(category => category.id))
const CATEGORY_BY_ID = new Map(CATEGORIES.map(category => [category.id, category]))

export const ENTRY_LIMITS = Object.freeze({
  id: 64,
  title: 120,
  content: 2000,
  tags: 8,
  tag: 32,
  digestContent: 280,
})

export class MemoryError extends Error {
  constructor(message, code = 'MEMORY_ERROR') {
    super(message)
    this.name = 'MemoryError'
    this.code = code
  }
}

function fail(message, code) {
  throw new MemoryError(message, code)
}

/**
 * High-confidence credential patterns. Memory is shared by every conversation,
 * so saving something that looks like a secret is refused instead of trusted
 * to the model's own restraint. This is a best-effort screen, not a guarantee.
 */
const SECRET_PATTERNS = Object.freeze([
  { name: 'a private key block', pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: 'an API key', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: 'an AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'a GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: 'a Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'a Google API key', pattern: /\bAIza[0-9A-Za-z_-]{30,}/ },
  { name: 'a JSON Web Token', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: 'a credential assignment', pattern: /\b(?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|secret|password|passwd)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{8,}/i },
  { name: 'a bearer token', pattern: /\bBearer\s+[A-Za-z0-9._-]{20,}/i },
])

/**
 * Report the first credential-like pattern found in text.
 * @param {string} text
 * @returns {string | null} a human-readable pattern name, or null.
 */
export function detectSecret(text) {
  if (typeof text !== 'string' || !text) return null
  for (const entry of SECRET_PATTERNS) {
    if (entry.pattern.test(text)) return entry.name
  }
  return null
}

function assertNoSecrets(entry) {
  for (const [field, value] of [['content', entry.content], ['title', entry.title], ['tags', entry.tags.join(' ')]]) {
    const found = detectSecret(value)
    if (found !== null) {
      fail(`The ${field} looks like it contains ${found}; the shared memory store refuses to save credentials. Remove the secret and save only the non-sensitive fact.`, 'SECRET_DETECTED')
    }
  }
}

function nowIso() {
  return new Date().toISOString()
}

function oneLine(text) {
  return String(text).replace(/\s+/g, ' ').trim()
}

function comparable(a, b) {
  if (a === b) return 0
  return a > b ? 1 : -1
}

function normalizeCategory(value, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) fail(`category is required; choose one of: ${CATEGORY_IDS.join(', ')}`, 'INVALID_CATEGORY')
    return undefined
  }
  if (typeof value !== 'string') fail('category must be a string', 'INVALID_CATEGORY')
  const id = value.trim().toLowerCase()
  if (!CATEGORY_IDS.includes(id)) {
    fail(`unknown category "${value}"; choose one of: ${CATEGORY_IDS.join(', ')}`, 'INVALID_CATEGORY')
  }
  return id
}

function normalizeId(value) {
  if (typeof value !== 'string') fail('id must be a string', 'INVALID_ID')
  const id = value.trim()
  if (!id || id.length > ENTRY_LIMITS.id) fail('id is invalid', 'INVALID_ID')
  return id
}

function normalizeTitle(value, { required = true } = {}) {
  if (value === undefined || value === null) {
    if (required) fail('title is required', 'INVALID_TITLE')
    return undefined
  }
  if (typeof value !== 'string') fail('title must be a string', 'INVALID_TITLE')
  const title = value.replace(/\s+/g, ' ').trim()
  if (!title) fail('title must not be empty', 'INVALID_TITLE')
  if (!normalizeTitleIdentity(title)) fail('title must contain at least one letter or number', 'INVALID_TITLE')
  if (title.length > ENTRY_LIMITS.title) {
    fail(`title is too long (${title.length} characters); keep it at most ${ENTRY_LIMITS.title} characters`, 'INVALID_TITLE')
  }
  return title
}

function normalizeContent(value, { required = true } = {}) {
  if (value === undefined || value === null) {
    if (required) fail('content is required', 'INVALID_CONTENT')
    return undefined
  }
  if (typeof value !== 'string') fail('content must be a string', 'INVALID_CONTENT')
  const content = value.trim()
  if (!content) fail('content must not be empty', 'INVALID_CONTENT')
  if (content.length > ENTRY_LIMITS.content) {
    fail(`content is too long (${content.length} characters); keep it at most ${ENTRY_LIMITS.content} characters`, 'INVALID_CONTENT')
  }
  return content
}

function normalizeTags(value) {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) fail('tags must be an array of strings', 'INVALID_TAGS')
  const tags = []
  const seen = new Set()
  for (const raw of value) {
    if (typeof raw !== 'string') fail('each tag must be a string', 'INVALID_TAGS')
    const tag = raw.replace(/\s+/g, ' ').trim()
    if (!tag) continue
    if (tag.length > ENTRY_LIMITS.tag) {
      fail(`tag "${tag.slice(0, 20)}…" is too long; keep each tag at most ${ENTRY_LIMITS.tag} characters`, 'INVALID_TAGS')
    }
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
    if (tags.length > ENTRY_LIMITS.tags) {
      fail(`at most ${ENTRY_LIMITS.tags} tags are allowed per entry`, 'INVALID_TAGS')
    }
  }
  return tags
}

/** Normalize a tier, falling back to the legacy importance 1-5 alias when needed. */
function normalizeTierInput(tier, importance) {
  let legacy = importance
  if (legacy === undefined && typeof tier === 'number') legacy = tier
  let normalized
  if (typeof tier === 'string' && tier.trim()) {
    normalized = normalizeTier(tier)
    if (normalized === undefined) {
      fail(`unknown tier "${tier}"; choose one of: ${TIER_IDS.join(', ')}`, 'INVALID_TIER')
    }
  }
  if (normalized === undefined && legacy !== undefined && legacy !== null && legacy !== '') {
    const number = typeof legacy === 'number' ? legacy : Number(legacy)
    if (!Number.isInteger(number) || number < 1 || number > 5) {
      fail(`tier must be one of: ${TIER_IDS.join(', ')} (legacy importance is 1-5)`, 'INVALID_TIER')
    }
    normalized = tierFromImportance(number)
  }
  return normalized
}

function validTime(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  return Number.isFinite(Date.parse(value)) ? value : null
}

function clampLimit(value, fallback, maximum) {
  if (value === undefined || value === null) return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) fail('limit must be a number', 'INVALID_LIMIT')
  return Math.min(maximum, Math.max(1, Math.trunc(number)))
}

/** Normalize a title for identity: width/case/whitespace-insensitive, trailing punctuation ignored. */
function normalizeTitleIdentity(title) {
  return String(title).normalize('NFKC').toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。、！？；：,.!?;:]+$/g, '')
}

function titleKey(category, title) {
  return `${category}\u0000${normalizeTitleIdentity(title)}`
}

/** Normalize content for exact-duplicate detection. */
function contentKey(content) {
  return String(content).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

function cloneEntry(entry) {
  return {
    ...entry,
    tags: [...entry.tags],
    ...(entry.source === undefined ? {} : { source: { ...entry.source } }),
  }
}

/** Sort higher tier first, then most recently updated first. */
function compareEntries(a, b) {
  return (tierRank(b.tier) - tierRank(a.tier))
    || comparable(b.updatedAt, a.updatedAt)
    || comparable(a.id, b.id)
}

function newId(entries) {
  const taken = new Set(entries.map(entry => entry.id))
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const id = `mem_${randomUUID().replace(/-/g, '').slice(0, 10)}`
    if (!taken.has(id)) return id
  }
  throw new MemoryError('could not allocate a unique memory id', 'ID_ALLOCATION')
}

/** Fold a group of equivalent entries into one, preserving the most important/newest title. */
function mergeEntryGroup(group) {
  const sorted = group.map(cloneEntry).sort((a, b) => (compareEntries(a, b) || (b.title.length - a.title.length)))
  const target = sorted[0]
  const seenLines = new Set()
  const lines = []
  for (const entry of sorted) {
    for (const rawLine of entry.content.split('\n')) {
      const line = rawLine.trim()
      if (!line) continue
      const key = line.toLowerCase()
      if (seenLines.has(key)) continue
      seenLines.add(key)
      lines.push(line)
    }
  }
  let content = lines.join('\n')
  if (content.length > ENTRY_LIMITS.content) content = target.content
  const seenTags = new Set()
  const tags = []
  for (const entry of sorted) {
    for (const tag of entry.tags) {
      const key = tag.toLowerCase()
      if (seenTags.has(key)) continue
      seenTags.add(key)
      tags.push(tag)
    }
  }
  const tier = sorted.reduce((acc, entry) => higherTier(acc, entry.tier), target.tier)
  const reviewCount = Math.max(...sorted.map(entry => Number.isInteger(entry.reviewCount) ? entry.reviewCount : 0))
  const lastReviewedAt = sorted.map(entry => validTime(entry.lastReviewedAt)).filter(Boolean).sort().slice(-1)[0]
    || target.lastReviewedAt
  const nextReviewAt = computeNextReviewAt(tier, reviewCount, lastReviewedAt)
  const createdAt = sorted.map(entry => entry.createdAt).filter(Boolean).sort()[0] || target.createdAt
  const updatedAt = sorted.map(entry => entry.updatedAt).filter(Boolean).sort().slice(-1)[0] || target.updatedAt
  return {
    target: {
      ...target,
      content,
      tags: tags.slice(0, ENTRY_LIMITS.tags),
      tier,
      reviewCount,
      lastReviewedAt,
      nextReviewAt,
      createdAt,
      updatedAt,
    },
    removedIds: sorted.slice(1).map(entry => entry.id),
  }
}

/**
 * Conservatively tidy entries: merge entries sharing a normalized category+title
 * and (optionally) entries with identical normalized content in one category.
 * Never drops a title group's text silently beyond the content limit.
 * @returns {{ entries: object[], merged: number, remap: Map<string, string> }}
 */
function tidyEntries(entries, options = {}) {
  const includeContent = options.content !== false
  let list = entries.map(cloneEntry)
  let merged = 0
  const remap = new Map()

  function phase(keyFor) {
    const groups = new Map()
    for (const entry of list) {
      const key = keyFor(entry)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(entry)
    }
    const info = new Map()
    for (const [key, group] of groups) {
      if (group.length < 2) continue
      const result = mergeEntryGroup(group)
      info.set(key, {
        merged: result.target,
        ids: new Set(group.map(entry => entry.id)),
      })
      merged += result.removedIds.length
      for (const removed of result.removedIds) remap.set(removed, result.target.id)
    }
    if (info.size === 0) return
    const next = []
    const emitted = new Set()
    for (const entry of list) {
      const key = keyFor(entry)
      const group = info.get(key)
      if (group === undefined) {
        next.push(entry)
        continue
      }
      if (emitted.has(key)) continue
      emitted.add(key)
      next.push(group.merged)
    }
    list = next
  }

  phase(entry => titleKey(entry.category, entry.title))
  if (includeContent) phase(entry => `${entry.category}\u0000${contentKey(entry.content)}`)

  // Resolve chains so every removed id points at the surviving entry.
  for (const [removed, target] of [...remap]) {
    let finalTarget = target
    const visited = new Set([removed])
    while (remap.has(finalTarget) && !visited.has(finalTarget)) {
      visited.add(finalTarget)
      finalTarget = remap.get(finalTarget)
    }
    remap.set(removed, finalTarget)
  }
  return { entries: list, merged, remap }
}

/**
 * Fold low-tier entries (temporary, or temporary + long-term when configured)
 * into compact per-category "compressed" entries. The original facts are kept
 * as one line each in a generated entry, so the entry count drops without
 * throwing information away. Entries already marked compressed and entries in
 * `excludeIds` are left untouched. Important and permanent entries are never
 * compressed.
 * @returns {{ entries: object[], compressed: number, groups: number, remap: Map<string, string> }}
 */
function compressLowTier(entries, options = {}) {
  const maxTier = normalizeTier(options.maxTier) === 'longterm' ? 'longterm' : 'temporary'
  const maxRank = tierRank(maxTier)
  const trigger = Number.isFinite(options.trigger) ? options.trigger : Infinity
  const force = options.force === true
  const excluded = new Set(Array.isArray(options.excludeIds) ? options.excludeIds : [])
  if (!force && entries.length < trigger) {
    return { entries, compressed: 0, groups: 0, remap: new Map() }
  }
  const eligible = entries.filter(entry => entry.compressed !== true
    && tierRank(entry.tier) <= maxRank
    && !excluded.has(entry.id))
  if (eligible.length < 2) {
    return { entries, compressed: 0, groups: 0, remap: new Map() }
  }
  const byCategory = new Map()
  for (const entry of eligible) {
    if (!byCategory.has(entry.category)) byCategory.set(entry.category, [])
    byCategory.get(entry.category).push(entry)
  }
  const titleTaken = new Set(entries.map(entry => titleKey(entry.category, entry.title)))
  const removed = new Set()
  const added = []
  const remap = new Map()
  let compressed = 0
  let groups = 0
  const nowMs = Number.isFinite(options.now) ? options.now : Date.now()
  const now = new Date(nowMs).toISOString()
  for (const [category, group] of byCategory) {
    if (group.length < 2) continue
    const bags = []
    let bag = { lines: [], entries: [], size: 0 }
    for (const entry of group) {
      const line = `- ${entry.title}: ${entry.content.replace(/\s+/g, ' ').trim()}`
      if (line.length + 8 > ENTRY_LIMITS.content) continue
      if (bag.lines.length > 0 && bag.size + 1 + line.length > ENTRY_LIMITS.content) {
        bags.push(bag)
        bag = { lines: [], entries: [], size: 0 }
      }
      bag.lines.push(line)
      bag.entries.push(entry)
      bag.size += (bag.lines.length > 1 ? 1 : 0) + line.length
    }
    if (bag.lines.length > 0) bags.push(bag)
    for (const item of bags) {
      if (item.entries.length < 2) continue
      let title = ''
      for (let number = 1; number < 10000; number += 1) {
        const candidate = `压缩记忆 ${number}`
        if (!titleTaken.has(titleKey(category, candidate))) {
          title = candidate
          break
        }
      }
      if (!title) continue
      titleTaken.add(titleKey(category, title))
      const seenTags = new Set()
      const tags = []
      for (const entry of item.entries) {
        for (const tag of entry.tags) {
          const key = tag.toLowerCase()
          if (seenTags.has(key)) continue
          seenTags.add(key)
          tags.push(tag)
          if (tags.length >= ENTRY_LIMITS.tags) break
        }
        if (tags.length >= ENTRY_LIMITS.tags) break
      }
      const id = newId([...entries, ...added])
      const tier = item.entries.reduce((acc, entry) => higherTier(acc, entry.tier), 'temporary')
      const compressedEntry = {
        id,
        category,
        title,
        content: item.lines.join('\n'),
        tags,
        tier,
        reviewCount: 0,
        lastReviewedAt: now,
        nextReviewAt: computeNextReviewAt(tier, 0, now),
        createdAt: item.entries.map(entry => entry.createdAt).filter(Boolean).sort()[0] || now,
        updatedAt: now,
        compressed: true,
      }
      for (const entry of item.entries) {
        removed.add(entry.id)
        remap.set(entry.id, id)
      }
      compressed += item.entries.length
      groups += 1
      added.push(compressedEntry)
    }
  }
  if (removed.size === 0) {
    return { entries, compressed: 0, groups: 0, remap: new Map() }
  }
  const next = entries.filter(entry => !removed.has(entry.id)).map(cloneEntry).concat(added)
  return { entries: next, compressed, groups, remap }
}

/** Repair a stored record, returning null when it cannot be made valid. */
function normalizeStoredEntry(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!id || id.length > ENTRY_LIMITS.id) return null
  if (typeof raw.title !== 'string' || !raw.title.trim()) return null
  if (typeof raw.content !== 'string' || !raw.content.trim()) return null
  const category = typeof raw.category === 'string' && CATEGORY_BY_ID.has(raw.category) ? raw.category : 'other'
  const title = raw.title.replace(/\s+/g, ' ').trim().slice(0, ENTRY_LIMITS.title)
  const content = raw.content.trim().slice(0, ENTRY_LIMITS.content)
  const tags = []
  if (Array.isArray(raw.tags)) {
    const seen = new Set()
    for (const value of raw.tags) {
      if (typeof value !== 'string') continue
      const tag = value.replace(/\s+/g, ' ').trim().slice(0, ENTRY_LIMITS.tag)
      if (!tag) continue
      const key = tag.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      tags.push(tag)
      if (tags.length >= ENTRY_LIMITS.tags) break
    }
  }
  let tier = normalizeTier(raw.tier)
  if (tier === undefined) {
    tier = raw.compressed === true ? 'longterm' : (tierFromImportance(raw.importance) ?? DEFAULT_TIER)
  }
  const reviewCount = Number.isInteger(raw.reviewCount) && raw.reviewCount >= 0
    ? Math.min(999, raw.reviewCount)
    : 0
  const createdAt = validTime(raw.createdAt) || nowIso()
  const updatedAt = validTime(raw.updatedAt) || createdAt
  const lastReviewedAt = validTime(raw.lastReviewedAt) || updatedAt
  const nextReviewAt = computeNextReviewAt(tier, reviewCount, lastReviewedAt)
  const source = raw.source !== null && typeof raw.source === 'object' && !Array.isArray(raw.source)
    ? { ...raw.source }
    : undefined
  return {
    id,
    category,
    title,
    content,
    tags,
    tier,
    reviewCount,
    lastReviewedAt,
    nextReviewAt,
    createdAt,
    updatedAt,
    ...(source === undefined ? {} : { source }),
    ...(raw.compressed === true ? { compressed: true } : {}),
  }
}

function scoreEntry(entry, rawQuery, keywords) {
  let score = 0
  if (rawQuery) {
    const title = entry.title.toLowerCase()
    const content = entry.content.toLowerCase()
    const tags = entry.tags.map(tag => tag.toLowerCase())
    if (title.includes(rawQuery)) score += 20
    if (tags.some(tag => tag.includes(rawQuery))) score += 14
    if (content.includes(rawQuery)) score += 8
    if (entry.category === rawQuery) score += 6
    for (const keyword of keywords) {
      if (title.includes(keyword)) score += 5
      if (tags.some(tag => tag.includes(keyword))) score += 3
      if (content.includes(keyword)) score += 1
    }
  }
  return score * 10 + tierRank(entry.tier) * 3
}

/** Render the compact digest placed in model context. Deterministic for unchanged memory. */
export function renderDigest(entries, { maxChars = 3500, revision = 0, updatedAt = null } = {}) {
  if (entries.length === 0) return ''
  const snapshot = `revision ${revision}${updatedAt ? `, updated ${updatedAt}` : ''}`
  const header = `[Cross-session memory] organized-memory digest (${snapshot}; `
    + `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}). Background from earlier conversations; `
    + 'if it conflicts with the current user statement, trust the statement and update the memory. '
    + 'Use the memory tool for current details.'
  const budget = Math.max(200, maxChars)
  const footerReserve = 80
  let out = header
  let omitted = 0
  for (const category of CATEGORIES) {
    const items = entries.filter(entry => entry.category === category.id).sort(compareEntries)
    if (items.length === 0) continue
    let headingAdded = false
    for (const entry of items) {
      const text = oneLine(entry.content)
      const short = text.length > ENTRY_LIMITS.digestContent
        ? `${text.slice(0, ENTRY_LIMITS.digestContent - 1)}…`
        : text
      const line = `- [${entry.id}] ${entry.title}: ${short}`
      const addition = headingAdded
        ? `\n${line}`
        : `\n\n## ${category.id} — ${category.label}\n${line}`
      if (out.length + addition.length + footerReserve > budget) {
        omitted += 1
        continue
      }
      out += addition
      headingAdded = true
    }
  }
  if (omitted > 0) {
    const footer = `\n\n(+${omitted} more not shown; use the memory tool "list" or "search".)`
    if (out.length + footer.length <= budget) out += footer
  }
  if (out.length > budget) out = `${out.slice(0, budget - 1)}…`
  return out
}

/** Render the human-readable mirror written beside memory.json. */
export function renderMemoryMarkdown(entries, { revision = 0, updatedAt = null } = {}) {
  const lines = [
    '# Organized memory',
    '',
    '> Readable mirror of `memory.json`, maintained by the organized-memory plugin.',
    '> Change memory through the assistant\'s memory tool; this file is regenerated on every write.',
    `> Revision ${revision}${updatedAt ? ` · updated ${updatedAt}` : ''} · ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`,
  ]
  for (const category of CATEGORIES) {
    const items = entries.filter(entry => entry.category === category.id).sort(compareEntries)
    if (items.length === 0) continue
    lines.push('', `## ${category.label} (\`${category.id}\`)`)
    for (const entry of items) {
      lines.push('', `### ${entry.title}`, `- id: \`${entry.id}\` · tier: ${entry.tier} · reviews: ${entry.reviewCount} · next review: ${entry.nextReviewAt ?? 'never'} · updated: ${entry.updatedAt}`)
      if (entry.tags.length > 0) lines.push(`- tags: ${entry.tags.join(', ')}`)
      lines.push('', entry.content)
    }
  }
  return `${lines.join('\n')}\n`
}

/**
 * Create one memory store rooted at a directory.
 * @param {object} options
 * @param {string} options.dir Directory holding memory.json and memory.md.
 * @param {number} [options.briefMaxChars] Character budget of the context digest.
 * @param {boolean} [options.autoTidy] Merge equivalent entries automatically (default true).
 * @param {boolean} [options.autoCompress] Fold low-tier entries when the entry count reaches a threshold (default true).
 * @param {number} [options.compressTriggerEntries] Entry count that triggers automatic compression (default 800).
 * @param {'temporary'|'longterm'} [options.compressMaxTier] Highest tier eligible for compression (default temporary).
 * @param {boolean} [options.autoForget] Apply the forgetting curve on load and maintenance (default true).
 * @param {number} [options.forgetRetention] Retention threshold for forgetting/demotion (default 0.05).
 * @param {number} [options.promoteAfterReviews] Temporary reviews needed to graduate to longterm; 0 disables (default 3).
 * @param {() => number} [options.now] Clock used by the forgetting curve (default Date.now; injectable for tests).
 * @param {(message: string) => void} [options.onWarn] Warning sink.
 */
export function createMemoryStore(options = {}) {
  const dir = options.dir
  if (typeof dir !== 'string' || !dir) throw new MemoryError('memory store requires a directory', 'INVALID_DIR')
  const file = join(dir, 'memory.json')
  const mirror = join(dir, 'memory.md')
  const archiveFile = join(dir, 'memory-archive.json')
  const briefMaxChars = Number.isInteger(options.briefMaxChars) && options.briefMaxChars > 0 ? options.briefMaxChars : 3500
  const autoTidy = options.autoTidy !== false
  const autoCompress = options.autoCompress !== false
  const autoForget = options.autoForget !== false
  const compressMaxTier = normalizeTier(options.compressMaxTier) === 'longterm' ? 'longterm' : 'temporary'
  const compressTrigger = Number.isInteger(options.compressTriggerEntries) && options.compressTriggerEntries > 0
    ? options.compressTriggerEntries
    : 800
  const rawForgetRetention = Number(options.forgetRetention)
  const forgetRetention = Number.isFinite(rawForgetRetention)
    ? Math.min(0.5, Math.max(0.0001, rawForgetRetention))
    : 0.05
  const promoteAfterReviews = Number.isInteger(options.promoteAfterReviews)
    ? Math.min(10, Math.max(0, options.promoteAfterReviews))
    : 3
  const clock = typeof options.now === 'function' ? options.now : () => Date.now()
  const onWarn = typeof options.onWarn === 'function' ? options.onWarn : () => {}

  let entries = []
  let revision = 0
  let updatedAt = null
  let loaded = false
  let loading = null
  let queue = Promise.resolve()

  function assertLoaded() {
    if (!loaded) throw new MemoryError('memory store is not loaded yet', 'NOT_LOADED')
  }

  function enqueue(task) {
    const run = queue.then(task, task)
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  async function load() {
    if (loaded) return { loaded: true, recovered: false }
    if (loading) return loading
    loading = (async () => {
      await fs.mkdir(dir, { recursive: true })
      let raw
      try {
        raw = await fs.readFile(file, 'utf8')
      } catch (error) {
        if (error && error.code === 'ENOENT') {
          loaded = true
          return { loaded: true, recovered: false }
        }
        throw error
      }
      try {
        const data = JSON.parse(raw)
        const list = Array.isArray(data?.entries) ? data.entries : []
        const byId = new Map()
        let dropped = 0
        let migrated = 0
        for (const candidate of list) {
          if (candidate !== null && typeof candidate === 'object'
            && (normalizeTier(candidate.tier) === undefined || candidate.importance !== undefined)) {
            migrated += 1
          }
          const entry = normalizeStoredEntry(candidate)
          if (!entry || byId.has(entry.id)) {
            dropped += 1
            continue
          }
          byId.set(entry.id, entry)
        }
        const tidied = tidyEntries([...byId.values()], { content: autoTidy })
        const nowMs = clock()
        let forgotten = { entries: tidied.entries, removed: [], demoted: 0, changed: false }
        if (autoForget) {
          forgotten = applyForgettingCurve(tidied.entries, nowMs, { forgetRetention })
          if (forgotten.removed.length > 0) {
            try {
              await appendForgottenArchive(forgotten.removed, nowMs)
            } catch (error) {
              onWarn(`memory.json: could not archive forgotten entries (${error?.message ?? String(error)}); skipped automatic forgetting this pass`)
              forgotten = { entries: tidied.entries, removed: [], demoted: 0, changed: false }
            }
          }
        }
        let compressed = { entries: forgotten.entries, compressed: 0, groups: 0, remap: new Map() }
        if (autoCompress) {
          compressed = compressLowTier(forgotten.entries, {
            maxTier: compressMaxTier,
            trigger: compressTrigger,
            force: false,
            now: nowMs,
          })
        }
        entries = compressed.entries.slice().sort(compareEntries)
        revision = Number.isInteger(data?.revision) && data.revision >= 0 ? data.revision : 0
        updatedAt = typeof data?.updatedAt === 'string' ? data.updatedAt : null
        loaded = true
        if (dropped > 0) onWarn(`memory.json: ignored ${dropped} invalid or repeated-id entr${dropped === 1 ? 'y' : 'ies'}`)
        if (migrated > 0) onWarn(`memory.json: migrated ${migrated} legacy entr${migrated === 1 ? 'y' : 'ies'} to four-tier memory`)
        if (tidied.merged > 0) onWarn(`memory.json: merged ${tidied.merged} duplicate entr${tidied.merged === 1 ? 'y' : 'ies'}`)
        if (compressed.compressed > 0) {
          onWarn(`memory.json: compressed ${compressed.compressed} low-tier entr${compressed.compressed === 1 ? 'y' : 'ies'} into ${compressed.groups} grouped entr${compressed.groups === 1 ? 'y' : 'ies'}`)
        }
        if (forgotten.removed.length > 0) {
          onWarn(`memory.json: forgot ${forgotten.removed.length} temporary entr${forgotten.removed.length === 1 ? 'y' : 'ies'} by the forgetting curve; kept a copy in memory-archive.json`)
        }
        if (forgotten.demoted > 0) {
          onWarn(`memory.json: demoted ${forgotten.demoted} faded long-term entr${forgotten.demoted === 1 ? 'y' : 'ies'} to temporary`)
        }
        if (tidied.merged > 0 || compressed.compressed > 0 || forgotten.changed || migrated > 0) {
          const now = new Date(nowMs).toISOString()
          const nextRevision = revision + 1
          try {
            await persist(entries, nextRevision, now)
            revision = nextRevision
            updatedAt = now
          } catch (error) {
            onWarn(`memory.json: could not persist automatic tidying: ${error?.message ?? String(error)}`)
          }
        }
        return {
          loaded: true,
          recovered: false,
          dropped,
          merged: tidied.merged,
          compressed: compressed.compressed,
          forgotten: forgotten.removed.length,
          demoted: forgotten.demoted,
          migrated,
        }
      } catch (error) {
        const stamp = Date.now()
        let backup = null
        try {
          backup = join(dir, `memory.corrupt-${stamp}.json`)
          await fs.rename(file, backup)
        } catch {
          backup = null
        }
        // Do not leave a mirror showing entries the model can no longer see.
        let mirrorBackup = null
        try {
          mirrorBackup = join(dir, `memory.corrupt-${stamp}.md`)
          await fs.rename(mirror, mirrorBackup)
        } catch {
          mirrorBackup = null
        }
        try {
          await fs.writeFile(mirror, renderMemoryMarkdown([], { revision: 0, updatedAt: null }), 'utf8')
        } catch {}
        onWarn(`memory.json could not be read (${error?.message ?? String(error)}); `
          + `${backup ? `moved it to ${backup}` : 'left it in place'} and started with an empty memory`)
        entries = []
        revision = 0
        updatedAt = null
        loaded = true
        return { loaded: true, recovered: true, backup, mirrorBackup }
      }
    })()
    try {
      return await loading
    } finally {
      loading = null
    }
  }

  async function persist(nextEntries, nextRevision, nextUpdatedAt) {
    const document = {
      version: MEMORY_VERSION,
      revision: nextRevision,
      updatedAt: nextUpdatedAt,
      entries: nextEntries,
    }
    const json = `${JSON.stringify(document, null, 2)}\n`
    await fs.mkdir(dir, { recursive: true })
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`
    try {
      await fs.writeFile(temp, json, 'utf8')
      try {
        await fs.rename(temp, file)
      } catch (error) {
        // Windows can refuse to replace an open target; fall back to a copy.
        if (error && (error.code === 'EEXIST' || error.code === 'EPERM' || error.code === 'EACCES')) {
          await fs.copyFile(temp, file)
          await fs.unlink(temp)
        } else {
          throw error
        }
      }
    } catch (error) {
      try { await fs.unlink(temp) } catch {}
      throw error
    }
    try {
      await fs.writeFile(mirror, renderMemoryMarkdown(nextEntries, { revision: nextRevision, updatedAt: nextUpdatedAt }), 'utf8')
    } catch (error) {
      onWarn(`memory.md mirror could not be written: ${error?.message ?? String(error)}`)
    }
  }

  /** Append entries forgotten by the curve to memory-archive.json (atomic write). */
  async function appendForgottenArchive(removedEntries, nowMs) {
    const now = new Date(nowMs).toISOString()
    let document = { version: ARCHIVE_VERSION, updatedAt: null, entries: [] }
    try {
      const raw = await fs.readFile(archiveFile, 'utf8')
      try {
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) {
          throw new Error('archive has an unexpected shape')
        }
        document = { version: ARCHIVE_VERSION, updatedAt: parsed.updatedAt ?? null, entries: parsed.entries }
      } catch (error) {
        const backup = join(dir, `memory-archive.corrupt-${Date.now()}.json`)
        try {
          await fs.rename(archiveFile, backup)
          onWarn(`memory-archive.json could not be read (${error?.message ?? String(error)}); moved it to ${backup}`)
        } catch {
          throw error
        }
      }
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error
    }
    const additions = removedEntries.map(entry => ({
      ...cloneEntry(entry),
      forgottenAt: now,
      forgottenReason: 'forgetting-curve',
    }))
    const next = {
      version: ARCHIVE_VERSION,
      updatedAt: now,
      entries: [...document.entries, ...additions].slice(-ARCHIVE_LIMIT),
    }
    await fs.mkdir(dir, { recursive: true })
    const temp = `${archiveFile}.${process.pid}.${Date.now()}.tmp`
    try {
      await fs.writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      try {
        await fs.rename(temp, archiveFile)
      } catch (error) {
        if (error && (error.code === 'EEXIST' || error.code === 'EPERM' || error.code === 'EACCES')) {
          await fs.copyFile(temp, archiveFile)
          await fs.unlink(temp)
        } else {
          throw error
        }
      }
    } catch (error) {
      try { await fs.unlink(temp) } catch {}
      throw error
    }
  }

  /** Create an entry, or update the existing entry with the same category + title / supplied id. */
  async function save(input, source) {
    return enqueue(async () => {
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        fail('save expects an object with category, title, and content', 'INVALID_INPUT')
      }
      if (!loaded) await load()
      const rawId = input.id === undefined || input.id === null || input.id === '' ? undefined : normalizeId(input.id)
      const updatingById = rawId !== undefined
      const category = normalizeCategory(input.category, { required: !updatingById })
      const title = normalizeTitle(input.title, { required: !updatingById })
      const content = normalizeContent(input.content, { required: !updatingById })
      const tags = normalizeTags(input.tags)
      const tier = normalizeTierInput(input.tier, input.importance)
      if (updatingById && category === undefined && title === undefined && content === undefined
        && tags === undefined && tier === undefined) {
        fail('save with an id needs at least one of category, title, content, tags, or tier to change', 'INVALID_INPUT')
      }

      const nowMs = clock()
      const now = new Date(nowMs).toISOString()
      let working = entries
      let preCompressed = 0
      if (autoCompress && working.length >= compressTrigger) {
        const compressed = compressLowTier(working, {
          maxTier: compressMaxTier,
          trigger: compressTrigger,
          force: false,
          excludeIds: updatingById ? [rawId] : [],
          now: nowMs,
        })
        if (compressed.compressed > 0) {
          working = compressed.entries
          preCompressed = compressed.compressed
        }
      }

      let index = -1
      if (updatingById) {
        index = working.findIndex(entry => entry.id === rawId)
        if (index < 0) {
          fail(`no memory entry with id "${rawId}"; use action "list" or "search" to find entries`, 'NOT_FOUND')
        }
        if (typeof input.expectedUpdatedAt === 'string' && working[index].updatedAt !== input.expectedUpdatedAt) {
          fail('this entry changed while you were editing it; reload it and try again', 'CONFLICT')
        }
      } else {
        index = working.findIndex(entry => titleKey(entry.category, entry.title) === titleKey(category, title))
      }

      let created = false
      let next
      const cleanSource = source !== null && typeof source === 'object'
        && (typeof source.sessionId === 'string' || typeof source.cwd === 'string')
        ? { ...source }
        : undefined

      if (index >= 0) {
        const current = working[index]
        const effectiveCategory = category ?? current.category
        const effectiveTitle = title ?? current.title
        const clash = working.findIndex((entry, i) => i !== index
          && titleKey(entry.category, entry.title) === titleKey(effectiveCategory, effectiveTitle))
        if (clash >= 0) {
          fail(`another entry (${working[clash].id}) already uses category "${effectiveCategory}" with title "${effectiveTitle}"; update that entry instead`, 'DUPLICATE_TITLE')
        }
        next = working.map(cloneEntry)
        const effectiveTier = tier ?? current.tier
        const reviewed = tier !== undefined && tier !== current.tier
          ? {
              ...current,
              tier: effectiveTier,
              reviewCount: 0,
              lastReviewedAt: now,
              nextReviewAt: computeNextReviewAt(effectiveTier, 0, now),
            }
          : reviewCurveEntry({ ...current, tier: effectiveTier }, nowMs, { promoteAfterReviews })
        const updated = {
          ...reviewed,
          category: effectiveCategory,
          title: effectiveTitle,
          content: content ?? current.content,
          tags: tags ?? current.tags,
          updatedAt: now,
        }
        delete updated.compressed
        if (cleanSource !== undefined) updated.source = cleanSource
        next[index] = updated
      } else {
        const entryTier = tier ?? DEFAULT_TIER
        const entry = {
          id: newId(working),
          category,
          title,
          content,
          tags: tags ?? [],
          tier: entryTier,
          reviewCount: 0,
          lastReviewedAt: now,
          nextReviewAt: computeNextReviewAt(entryTier, 0, now),
          createdAt: now,
          updatedAt: now,
          ...(cleanSource === undefined ? {} : { source: cleanSource }),
        }
        next = [...working.map(cloneEntry), entry]
        index = next.length - 1
        created = true
      }

      const savedId = next[index].id
      assertNoSecrets(next[index])
      let finalEntries = next
      let remap = new Map()
      let tidyMerged = 0
      if (autoTidy) {
        const tidied = tidyEntries(next)
        finalEntries = tidied.entries
        remap = tidied.remap
        tidyMerged = tidied.merged
      }
      const finalId = remap.get(savedId) || savedId
      let postCompressed = 0
      if (autoCompress && finalEntries.length >= compressTrigger) {
        const compressed = compressLowTier(finalEntries, {
          maxTier: compressMaxTier,
          trigger: compressTrigger,
          force: false,
          excludeIds: [savedId, finalId],
          now: nowMs,
        })
        if (compressed.compressed > 0) {
          finalEntries = compressed.entries
          postCompressed = compressed.compressed
        }
      }
      const finalIndex = finalEntries.findIndex(entry => entry.id === finalId)
      if (finalIndex < 0) throw new MemoryError('saved entry disappeared during automatic tidying', 'INTERNAL')
      const createdFinal = created && finalId === savedId
      const nextRevision = revision + 1
      await persist(finalEntries, nextRevision, now)
      entries = finalEntries
      revision = nextRevision
      updatedAt = now
      return {
        entry: cloneEntry(entries[finalIndex]),
        created: createdFinal,
        tidyMerged,
        compressed: preCompressed + postCompressed,
      }
    })
  }

  /** Delete one entry by id. */
  async function remove(id) {
    return enqueue(async () => {
      if (!loaded) await load()
      const cleanId = normalizeId(id)
      const index = entries.findIndex(entry => entry.id === cleanId)
      if (index < 0) fail(`no memory entry with id "${cleanId}"`, 'NOT_FOUND')
      const removed = entries[index]
      const next = entries.filter((_, i) => i !== index).map(cloneEntry)
      const now = new Date(clock()).toISOString()
      const nextRevision = revision + 1
      await persist(next, nextRevision, now)
      entries = next
      revision = nextRevision
      updatedAt = now
      return { removed: cloneEntry(removed), remaining: entries.length }
    })
  }

  /** Fold source entries into a target entry, combining content and tags and deleting the sources. */
  async function merge(input) {
    return enqueue(async () => {
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        fail('merge expects an object with id and mergeIds', 'INVALID_INPUT')
      }
      if (!loaded) await load()
      const targetId = normalizeId(input.id)
      if (!Array.isArray(input.mergeIds) || input.mergeIds.length === 0) {
        fail('merge requires mergeIds: an array with one or more entry ids to fold into id', 'INVALID_INPUT')
      }
      const sourceIds = []
      for (const raw of input.mergeIds) {
        const sourceId = normalizeId(raw)
        if (sourceId === targetId) fail('merge cannot fold an entry into itself', 'INVALID_INPUT')
        if (!sourceIds.includes(sourceId)) sourceIds.push(sourceId)
      }
      const target = entries.find(entry => entry.id === targetId)
      if (target === undefined) fail(`no memory entry with id "${targetId}"`, 'NOT_FOUND')
      if (typeof input.expectedUpdatedAt === 'string' && target.updatedAt !== input.expectedUpdatedAt) {
        fail('the target entry changed while you were merging; reload it and try again', 'CONFLICT')
      }
      const sources = []
      for (const sourceId of sourceIds) {
        const source = entries.find(entry => entry.id === sourceId)
        if (source === undefined) fail(`no memory entry with id "${sourceId}"`, 'NOT_FOUND')
        sources.push(source)
      }

      const categoryInput = normalizeCategory(input.category)
      const titleInput = normalizeTitle(input.title, { required: false })
      const contentInput = normalizeContent(input.content, { required: false })
      const tagsInput = normalizeTags(input.tags)
      const tierInput = normalizeTierInput(input.tier, input.importance)
      const category = categoryInput ?? target.category
      const title = titleInput ?? target.title

      let content = contentInput
      if (content === undefined) {
        const parts = []
        const seen = new Set()
        for (const entry of [target, ...sources]) {
          const part = entry.content.trim()
          const key = part.toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          parts.push(part)
        }
        content = parts.join('\n')
        if (content.length > ENTRY_LIMITS.content) {
          fail(`merged content would be ${content.length} characters (limit ${ENTRY_LIMITS.content}); pass content with the final consolidated fact`, 'INVALID_CONTENT')
        }
      }
      let tags = tagsInput
      if (tags === undefined) {
        const union = new Map()
        for (const entry of [target, ...sources]) {
          for (const tag of entry.tags) {
            const key = tag.toLowerCase()
            if (!union.has(key)) union.set(key, tag)
          }
        }
        tags = [...union.values()]
        if (tags.length > ENTRY_LIMITS.tags) {
          fail(`merging these entries would produce ${tags.length} tags (limit ${ENTRY_LIMITS.tags}); pass tags with the final values`, 'INVALID_TAGS')
        }
      }
      let tier = tierInput
      if (tier === undefined) {
        tier = target.tier
        for (const source of sources) tier = higherTier(tier, source.tier)
      }
      const merging = new Set([targetId, ...sourceIds])
      const clash = entries.find(entry => !merging.has(entry.id)
        && titleKey(entry.category, entry.title) === titleKey(category, title))
      if (clash !== undefined) {
        fail(`another entry (${clash.id}) already uses category "${category}" with title "${title}"; merge into that entry or choose another title`, 'DUPLICATE_TITLE')
      }

      const nowMs = clock()
      const now = new Date(nowMs).toISOString()
      const { compressed: _compressed, ...targetRest } = target
      const updated = {
        ...targetRest,
        category,
        title,
        content,
        tags,
        tier,
        reviewCount: 0,
        lastReviewedAt: now,
        nextReviewAt: computeNextReviewAt(tier, 0, now),
        updatedAt: now,
      }
      assertNoSecrets(updated)
      const next = []
      for (const entry of entries) {
        if (entry.id === targetId) next.push(updated)
        else if (!merging.has(entry.id)) next.push(cloneEntry(entry))
      }
      let finalEntries = next
      let remap = new Map()
      let tidyMerged = 0
      if (autoTidy) {
        const tidied = tidyEntries(next)
        finalEntries = tidied.entries
        remap = tidied.remap
        tidyMerged = tidied.merged
      }
      const finalId = remap.get(targetId) || targetId
      let compressed = 0
      if (autoCompress && finalEntries.length >= compressTrigger) {
        const result = compressLowTier(finalEntries, {
          maxTier: compressMaxTier,
          trigger: compressTrigger,
          force: false,
          excludeIds: [targetId, finalId],
          now: nowMs,
        })
        if (result.compressed > 0) {
          finalEntries = result.entries
          compressed = result.compressed
        }
      }
      const finalEntry = finalEntries.find(entry => entry.id === finalId)
      if (finalEntry === undefined) throw new MemoryError('merged entry disappeared during automatic tidying', 'INTERNAL')
      const nextRevision = revision + 1
      await persist(finalEntries, nextRevision, updated.updatedAt)
      entries = finalEntries
      revision = nextRevision
      updatedAt = updated.updatedAt
      return {
        entry: cloneEntry(finalEntry),
        mergedIds: sourceIds,
        remaining: entries.length,
        tidyMerged,
        compressed,
      }
    })
  }

  /** Manually merge duplicates and compress low-tier entries into grouped entries. */
  async function tidy() {
    return enqueue(async () => {
      if (!loaded) await load()
      const mergedResult = tidyEntries(entries)
      const compressedResult = compressLowTier(mergedResult.entries, {
        maxTier: compressMaxTier,
        force: true,
        now: clock(),
      })
      const changed = mergedResult.merged > 0 || compressedResult.compressed > 0
      if (!changed) {
        return { merged: 0, compressed: 0, groups: 0, remaining: entries.length, stats: stats() }
      }
      const now = new Date(clock()).toISOString()
      const nextRevision = revision + 1
      await persist(compressedResult.entries, nextRevision, now)
      entries = compressedResult.entries
      revision = nextRevision
      updatedAt = now
      return {
        merged: mergedResult.merged,
        compressed: compressedResult.compressed,
        groups: compressedResult.groups,
        remaining: entries.length,
        stats: stats(),
      }
    })
  }

  /** Apply the forgetting curve now. Called before reads/tool actions when time may have passed. */
  async function maintain() {
    return enqueue(async () => {
      if (!loaded) await load()
      if (!autoForget) return { forgotten: 0, demoted: 0 }
      const nowMs = clock()
      const plan = applyForgettingCurve(entries, nowMs, { forgetRetention })
      if (!plan.changed) return { forgotten: 0, demoted: 0 }
      if (plan.removed.length > 0) {
        try {
          await appendForgottenArchive(plan.removed, nowMs)
        } catch (error) {
          onWarn(`memory.json: could not archive forgotten entries (${error?.message ?? String(error)}); skipped automatic forgetting`)
          return { forgotten: 0, demoted: 0 }
        }
      }
      const now = new Date(nowMs).toISOString()
      const nextRevision = revision + 1
      await persist(plan.entries, nextRevision, now)
      entries = plan.entries
      revision = nextRevision
      updatedAt = now
      if (plan.removed.length > 0) {
        onWarn(`memory.json: forgot ${plan.removed.length} temporary entr${plan.removed.length === 1 ? 'y' : 'ies'} by the forgetting curve; kept a copy in memory-archive.json`)
      }
      if (plan.demoted > 0) {
        onWarn(`memory.json: demoted ${plan.demoted} faded long-term entr${plan.demoted === 1 ? 'y' : 'ies'} to temporary`)
      }
      return { forgotten: plan.removed.length, demoted: plan.demoted }
    })
  }

  /** Mark entries as reviewed (retrieval practice). Temporary entries may graduate to longterm. */
  async function reviewMany(ids) {
    return enqueue(async () => {
      if (!loaded) await load()
      const targets = new Set()
      for (const raw of Array.isArray(ids) ? ids : []) {
        try { targets.add(normalizeId(raw)) } catch {}
      }
      if (targets.size === 0) return { reviewed: [], promoted: [] }
      const nowMs = clock()
      const now = new Date(nowMs).toISOString()
      const reviewed = []
      const promoted = []
      const next = entries.map(entry => {
        if (!targets.has(entry.id)) return entry
        const updated = reviewCurveEntry(entry, nowMs, { promoteAfterReviews })
        if (updated === entry) return entry
        reviewed.push(entry.id)
        if (updated.tier !== entry.tier) promoted.push(entry.id)
        return updated
      })
      if (reviewed.length === 0) return { reviewed: [], promoted: [] }
      const nextRevision = revision + 1
      await persist(next, nextRevision, now)
      entries = next
      revision = nextRevision
      updatedAt = now
      return { reviewed, promoted }
    })
  }

  /** Snapshot of an entry's current retention and review schedule. */
  function reviewInfo(entryOrId, nowMs = clock()) {
    assertLoaded()
    const entry = typeof entryOrId === 'string'
      ? entries.find(candidate => candidate.id === entryOrId)
      : entryOrId
    return entry === undefined || entry === null ? null : reviewStateOf(entry, nowMs)
  }

  function get(id) {
    assertLoaded()
    const cleanId = normalizeId(id)
    const entry = entries.find(candidate => candidate.id === cleanId)
    return entry === undefined ? null : cloneEntry(entry)
  }

  /** Compact index of entries (no content), highest tier / most recent first. */
  function list({ category, tier, limit } = {}) {
    assertLoaded()
    const cleanCategory = normalizeCategory(category)
    let cleanTier
    if (tier !== undefined && tier !== null && tier !== '') {
      cleanTier = normalizeTier(tier)
      if (cleanTier === undefined) fail(`unknown tier "${String(tier)}"; choose one of: ${TIER_IDS.join(', ')}`, 'INVALID_TIER')
    }
    const max = clampLimit(limit, 50, 200)
    const filtered = entries
      .filter(entry => (cleanCategory === undefined || entry.category === cleanCategory)
        && (cleanTier === undefined || entry.tier === cleanTier))
      .sort(compareEntries)
    return {
      total: filtered.length,
      entries: filtered.slice(0, max).map(entry => ({
        id: entry.id,
        category: entry.category,
        title: entry.title,
        tags: [...entry.tags],
        tier: entry.tier,
        reviewCount: entry.reviewCount,
        lastReviewedAt: entry.lastReviewedAt,
        nextReviewAt: entry.nextReviewAt,
        updatedAt: entry.updatedAt,
        ...(entry.compressed === true ? { compressed: true } : {}),
      })),
    }
  }

  /** Full-text search over title, content, tags, and category; returns full entries. */
  function search({ query, category, tag, tier, limit } = {}) {
    assertLoaded()
    const cleanCategory = normalizeCategory(category)
    let cleanTier
    if (tier !== undefined && tier !== null && tier !== '') {
      cleanTier = normalizeTier(tier)
      if (cleanTier === undefined) fail(`unknown tier "${String(tier)}"; choose one of: ${TIER_IDS.join(', ')}`, 'INVALID_TIER')
    }
    if (query !== undefined && query !== null && typeof query !== 'string') fail('query must be a string', 'INVALID_QUERY')
    if (tag !== undefined && tag !== null && typeof tag !== 'string') fail('tag must be a string', 'INVALID_TAG')
    const rawQuery = typeof query === 'string' ? query.trim().toLowerCase() : ''
    const keywords = rawQuery.split(/\s+/).filter(Boolean)
    const cleanTag = typeof tag === 'string' && tag.trim() ? tag.trim().toLowerCase() : undefined
    const max = clampLimit(limit, 5, 20)
    const matched = []
    for (const entry of entries) {
      if (cleanCategory !== undefined && entry.category !== cleanCategory) continue
      if (cleanTier !== undefined && entry.tier !== cleanTier) continue
      if (cleanTag !== undefined && !entry.tags.some(value => value.toLowerCase() === cleanTag)) continue
      if (keywords.length > 0) {
        const fields = [
          entry.title.toLowerCase(),
          entry.content.toLowerCase(),
          entry.tags.join(' ').toLowerCase(),
          entry.category,
        ]
        if (!keywords.every(keyword => fields.some(field => field.includes(keyword)))) continue
      }
      matched.push({ entry, score: scoreEntry(entry, rawQuery, keywords) })
    }
    matched.sort((a, b) => (b.score - a.score) || compareEntries(a.entry, b.entry))
    return {
      total: matched.length,
      entries: matched.slice(0, max).map(match => cloneEntry(match.entry)),
    }
  }

  function stats() {
    assertLoaded()
    const nowMs = clock()
    const byCategory = Object.fromEntries(CATEGORY_IDS.map(id => [id, 0]))
    const byTier = Object.fromEntries(TIER_IDS.map(id => [id, 0]))
    let dueCount = 0
    for (const entry of entries) {
      byCategory[entry.category] = (byCategory[entry.category] ?? 0) + 1
      byTier[entry.tier] = (byTier[entry.tier] ?? 0) + 1
      if (reviewStateOf(entry, nowMs).due) dueCount += 1
    }
    return { count: entries.length, revision, updatedAt, byCategory, byTier, dueCount }
  }

  function digest() {
    assertLoaded()
    if (entries.length === 0) return ''
    return renderDigest(entries, { maxChars: briefMaxChars, revision, updatedAt })
  }

  function snapshot() {
    assertLoaded()
    return entries.map(cloneEntry)
  }

  return {
    load,
    save,
    merge,
    tidy,
    maintain,
    reviewMany,
    reviewInfo,
    remove,
    get,
    list,
    search,
    stats,
    digest,
    snapshot,
    get file() { return file },
    get mirrorFile() { return mirror },
    get archiveFile() { return archiveFile },
    get archiveLimit() { return ARCHIVE_LIMIT },
  }
}
