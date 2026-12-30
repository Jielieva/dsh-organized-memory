/**
 * Keyword-triggered recall: when a direct user message mentions an entry's
 * tag, title term, or an explicit #keyword, the matching memories are woken
 * for that model step. Pure functions, so they can be unit-tested without
 * DeepSeek Harness services.
 */

import { tierRank } from './tiers.js'

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'had', 'are', 'was', 'were',
  'you', 'your', 'yours', 'not', 'but', 'can', 'will', 'would', 'should', 'could', 'about', 'into',
  'over', 'under', 'after', 'before', 'then', 'than', 'them', 'they', 'their', 'there', 'here',
  'what', 'when', 'where', 'which', 'who', 'whom', 'why', 'how', 'all', 'any', 'some', 'more', 'most',
  'other', 'such', 'only', 'also', 'just', 'very', 'too', 'please', 'thanks', 'thank', 'hello', 'hi',
  'i', 'me', 'my', 'we', 'our', 'us', 'it', 'its', 'is', 'to', 'of', 'in', 'on', 'at', 'by', 'as',
  'be', 'do', 'does', 'did', 'if', 'or', 'an', 'a',
])

function normalizeText(value) {
  return String(value === null || value === undefined ? '' : value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
}

function compact(value) {
  return normalizeText(value).replace(/[^\p{L}\p{N}]+/gu, '')
}

function oneLine(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim()
}

function latinWordsOf(text) {
  return normalizeText(text).match(/[a-z][a-z0-9_-]*/g) || []
}

function explicitTriggers(text) {
  const source = String(text === null || text === undefined ? '' : text)
  const found = []
  const pattern = /[#＃]([\p{L}\p{N}_-]{2,})/gu
  let match
  while ((match = pattern.exec(source)) !== null) {
    const raw = normalizeText(match[1])
    const key = compact(raw)
    if (!key || found.some(item => item.compact === key)) continue
    found.push({ raw, compact: key })
  }
  return found
}

function buildContext(text) {
  const normalized = normalizeText(text)
  return {
    normalized,
    compact: compact(text),
    words: new Set(normalized.match(/[a-z0-9][a-z0-9_-]*/g) || []),
    explicit: explicitTriggers(text),
  }
}

function tagMatches(tag, context) {
  const normalized = normalizeText(tag)
  if (!normalized) return false
  const key = compact(normalized)
  if (key.length < 2) return false
  if (/^[a-z0-9]+$/.test(normalized)) {
    return context.words.has(normalized)
      || (normalized.length >= 5 && context.normalized.includes(normalized))
  }
  return context.compact.includes(key)
}

function scoreEntry(entry, context) {
  let score = 0
  const title = normalizeText(entry.title)
  const titleCompact = compact(title)
  if (titleCompact.length >= 2 && context.compact.includes(titleCompact)) score += 10

  const titleWords = new Set(latinWordsOf(title).filter(word => word.length >= 3 && !STOPWORDS.has(word)))
  for (const word of titleWords) {
    if (context.words.has(word)) score += 3
  }

  const grams = new Set()
  for (const run of title.match(/[\u3400-\u9fff]+/g) || []) {
    for (let size = 2; size <= 3; size += 1) {
      for (let index = 0; index + size <= run.length; index += 1) {
        const gram = run.slice(index, index + size)
        if (grams.has(gram)) continue
        grams.add(gram)
        if (context.compact.includes(gram)) score += size === 3 ? 3 : 2
      }
    }
  }

  for (const tag of entry.tags || []) {
    if (tagMatches(tag, context)) score += 6
  }

  for (const term of context.explicit) {
    const tagHit = (entry.tags || []).some(tag => {
      const key = compact(tag)
      return key.length >= 2 && (key.includes(term.compact) || term.compact.includes(key))
    })
    if (tagHit) score += 8
    if (titleCompact.includes(term.compact)) score += 8
    if (compact(entry.content).includes(term.compact)) score += 6
  }
  return score
}

function positiveInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

/**
 * Find entries woken by keywords in a user message.
 * @param {object[]} entries
 * @param {string} text
 * @param {{ maxEntries?: number, minScore?: number }} [options]
 * @returns {{ matches: object[], total: number }}
 */
export function recallEntries(entries, text, options = {}) {
  const maxEntries = positiveInt(options.maxEntries, 3, 1, 10)
  const minScore = Number.isFinite(options.minScore) ? options.minScore : 5
  if (!Array.isArray(entries) || entries.length === 0) return { matches: [], total: 0 }
  const context = buildContext(text)
  if (!context.compact && context.explicit.length === 0) return { matches: [], total: 0 }
  const scored = []
  for (const entry of entries) {
    const score = scoreEntry(entry, context)
    if (score >= minScore) scored.push({ entry, score })
  }
  scored.sort((a, b) => (b.score - a.score)
    || (tierRank(b.entry.tier) - tierRank(a.entry.tier))
    || (a.entry.updatedAt < b.entry.updatedAt ? 1 : a.entry.updatedAt > b.entry.updatedAt ? -1 : 0)
    || String(a.entry.id).localeCompare(String(b.entry.id)))
  return {
    matches: scored.slice(0, maxEntries).map(item => item.entry),
    total: scored.length,
  }
}

/**
 * Render the recall context injected after a keyword-bearing user message.
 * @param {object[]} entries
 * @param {{ total?: number, maxChars?: number }} [options]
 */
export function renderRecall(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return ''
  const budget = positiveInt(options.maxChars, 1200, 400, 6000)
  const header = '[Memory recall] Keywords in the current user message match these saved long-term memories. '
    + 'This is background from earlier conversations; if it conflicts with what the user says now, '
    + 'trust the current message and update the memory.'
  const lineFor = entry => {
    const text = oneLine(entry.content)
    const short = text.length > 320 ? `${text.slice(0, 319)}…` : text
    return `\n- [${entry.id}] (${entry.category}) ${entry.title}: ${short}`
  }
  const footerReserve = 90
  let out = header
  let included = 0
  for (const entry of entries) {
    const line = lineFor(entry)
    if (out.length + line.length + footerReserve > budget) continue
    out += line
    included += 1
  }
  if (included === 0) {
    out = `${header}${lineFor(entries[0])}`
    included = 1
  }
  const total = Number.isFinite(options.total) ? options.total : entries.length
  const omitted = Math.max(0, total - included)
  if (omitted > 0) {
    const footer = `\n(${omitted} more matching ${omitted === 1 ? 'memory' : 'memories'} not shown; use the memory tool action "search".)`
    if (out.length + footer.length <= budget) out += footer
  }
  if (out.length > budget) out = `${out.slice(0, budget - 1)}…`
  return out
}

/**
 * Extract text from direct user messages in a pre-step batch. Runtime-context,
 * recall, and tool messages are ignored so recall never feeds on itself.
 * @param {readonly object[]} messages
 */
export function collectDirectUserText(messages) {
  const parts = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || message.role !== 'user') continue
    if (!message.source || message.source.kind !== 'user') continue
    if (!Array.isArray(message.content)) continue
    const text = message.content
      .filter(block => block && block.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
    if (text) parts.push(text)
  }
  return parts.join('\n')
}
