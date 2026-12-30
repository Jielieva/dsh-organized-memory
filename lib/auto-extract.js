/**
 * Automatic memory screening helpers.
 *
 * After each completed turn the Host plugin pulls the turn's direct dialogue
 * out of the session log and asks the current model to screen it for durable,
 * tiered memories. These functions are pure or take an explicit store so the
 * filtering, prompt construction, validation, and persistence can be tested
 * without a model provider.
 */

import { CATEGORY_IDS } from './store.js'
import { normalizeTier, tierRank } from './tiers.js'

function positiveInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function cleanLine(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanBlock(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function textOfMessage(message) {
  if (!message) return ''
  const content = message.content
  if (typeof content === 'string') return cleanBlock(content)
  if (!Array.isArray(content)) return ''
  return cleanBlock(content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n'))
}

/**
 * Build the transcript for one completed turn from derived session messages.
 * Only direct user messages and assistant text blocks enter the transcript;
 * tool messages, system/developer context, and injected recall or plugin
 * context are ignored.
 *
 * @param {readonly object[]} messages
 * @param {{ maxMessages?: number, maxChars?: number }} [options]
 * @returns {{ transcript: string, count: number }}
 */
export function collectTurnTranscript(messages, options = {}) {
  const maxMessages = positiveInt(options.maxMessages, 12, 2, 40)
  const maxChars = positiveInt(options.maxChars, 6000, 500, 20000)
  const lines = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message) continue
    let speaker
    if (message.role === 'user') {
      if (!message.source || message.source.kind !== 'user') continue
      speaker = 'User'
    } else if (message.role === 'assistant') {
      speaker = 'Assistant'
    } else {
      continue
    }
    const text = textOfMessage(message)
    if (!text) continue
    lines.push(`${speaker}: ${text}`)
  }
  const kept = lines.slice(-maxMessages)
  let transcript = kept.join('\n\n')
  if (transcript.length > maxChars) transcript = `…${transcript.slice(-(maxChars - 1))}`
  return { transcript, count: kept.length }
}

/**
 * Build a compact, high-tier-first index of existing memories for the model to
 * use only for duplicate/correction detection.
 *
 * @param {readonly object[]} entries
 * @param {{ maxEntries?: number, previewChars?: number }} [options]
 */
export function buildExistingMemoryDigest(entries, options = {}) {
  const maxEntries = positiveInt(options.maxEntries, 30, 1, 80)
  const previewChars = positiveInt(options.previewChars, 140, 40, 500)
  const list = (Array.isArray(entries) ? entries : [])
    .slice()
    .sort((a, b) => (tierRank(b.tier) - tierRank(a.tier))
      || (String(b.updatedAt || '') > String(a.updatedAt || '') ? 1 : String(b.updatedAt || '') < String(a.updatedAt || '') ? -1 : 0)
      || String(a.id).localeCompare(String(b.id)))
    .slice(0, maxEntries)
  if (list.length === 0) return ''
  return list.map(entry => {
    let preview = cleanLine(entry.content)
    if (preview.length > previewChars) preview = `${preview.slice(0, previewChars - 1)}…`
    return `- [${entry.id}] (${entry.category}, ${entry.tier}) ${entry.title}: ${preview}`
  }).join('\n')
}

export const AUTO_EXTRACT_SYSTEM_PROMPT = [
  'You are the memory screener for DeepSeek Harness, a long-term memory plugin shared by every conversation.',
  'Read the conversation excerpt from the current turn and decide what, if anything, should be remembered for future conversations.',
  '',
  'Save only durable, self-contained facts that will help later:',
  '- identity: stable facts about the user (name, role, background, location, languages).',
  '- preference: stable likes, dislikes, working style, habits.',
  '- rule: standing instructions, boundaries, or ways the user wants the assistant to behave.',
  '- project: ongoing projects, goals, decisions, constraints, or key context.',
  '- knowledge: reusable facts, procedures, or references.',
  '- other: durable facts that do not fit the categories above.',
  '',
  'Never save: passwords, credentials, API keys, tokens, private keys, financial or medical identifiers, one-off task instructions, transient states, tool output, raw chat logs, speculation, the assistant\'s own guesses, or sensitive traits that were not explicitly stated.',
  'If a fact is already covered by an existing memory, omit it. This screener only adds new memories; it never rewrites or deletes existing entries.',
  '',
  'Assign exactly one retention tier to each entry:',
  '- permanent: identity facts or standing rules explicitly stated as permanent/always true, core relationship facts, or things the user explicitly says to never forget. Use sparingly.',
  '- important: explicit "must remember" facts, critical constraints, strong long-term preferences, and important project decisions. These are never auto-forgotten.',
  '- longterm: the default for stable preferences, recurring working style, projects, and useful knowledge. These persist unless unreviewed for a long time.',
  '- temporary: short-lived context, tentative plans, or things valid only for a few days or for one task.',
  'Prefer longterm unless there is clear evidence for another tier. When uncertain between temporary and longterm, choose temporary; between important and permanent, choose important.',
  '',
  'Return ONLY a JSON array (no Markdown fences, no prose). Each element must have:',
  '{"category":"identity|preference|rule|project|knowledge|other","title":"short specific title","content":"one self-contained fact","tags":["0-4 specific wake keywords"],"tier":"temporary|longterm|important|permanent","reason":"short reason"}',
  'Use the user\'s language for title, content, and tags. Titles must be short and specific. Content must contain one self-contained fact. Tags should be likely to appear in later user messages. Return [] when nothing qualifies.',
].join('\n')

export function buildExtractionRequest({ transcript, existingMemories, maxEntries } = {}) {
  const limit = positiveInt(maxEntries, 3, 1, 10)
  const excerpt = String(transcript === null || transcript === undefined ? '' : transcript).trim()
  const existing = String(existingMemories === null || existingMemories === undefined ? '' : existingMemories).trim()
  const user = [
    'Conversation excerpt from the current turn:',
    '<<<',
    excerpt || '(empty)',
    '>>>',
    '',
    'Existing memories (use only to avoid duplicates; do not treat them as new facts and do not return facts already covered):',
    existing || '(none)',
    '',
    `Return a JSON array of at most ${limit} memory entries. Return [] if nothing qualifies.`,
  ].join('\n')
  return { system: AUTO_EXTRACT_SYSTEM_PROMPT, user }
}

function extractJsonArray(raw) {
  let text = String(raw === null || raw === undefined ? '' : raw).trim()
  if (!text) return ''
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start >= 0 && end >= start) return text.slice(start, end + 1)
  return text
}

function normalizeTags(raw) {
  let source = raw
  if (typeof source === 'string') source = source.split(/[,，]/)
  if (!Array.isArray(source)) return []
  const tags = []
  const seen = new Set()
  for (const value of source) {
    const tag = cleanLine(value)
    if (!tag) continue
    const short = tag.length > 32 ? tag.slice(0, 32) : tag
    const key = short.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(short)
    if (tags.length >= 8) break
  }
  return tags
}

function keyOf(value) {
  return cleanLine(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .replace(/[.,，。!?！？;；:：]+$/u, '')
}

function contentKeyOf(value) {
  return cleanBlock(value).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
}

function normalizeExtractedItem(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const title = cleanLine(raw.title)
  const content = cleanBlock(raw.content)
  if (!title || !content) return null
  const category = CATEGORY_IDS.includes(raw.category) ? raw.category : 'other'
  const tier = normalizeTier(raw.tier) || 'longterm'
  const existingId = typeof raw.existingId === 'string' ? raw.existingId.trim() : ''
  return {
    category,
    title: title.length > 120 ? title.slice(0, 120) : title,
    content: content.length > 2000 ? `${content.slice(0, 1999)}…` : content,
    tags: normalizeTags(raw.tags),
    tier,
    ...(existingId ? { existingId } : {}),
  }
}

/**
 * Parse and validate the model's JSON response. Unknown fields are ignored.
 *
 * @param {string} raw
 * @param {{ maxEntries?: number }} [options]
 * @returns {{ items: object[], error: string | null }}
 */
export function parseExtractionOutput(raw, options = {}) {
  const limit = positiveInt(options.maxEntries, 3, 1, 10)
  const text = extractJsonArray(raw)
  if (!text) return { items: [], error: 'empty response' }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return { items: [], error: 'response is not valid JSON' }
  }
  if (!Array.isArray(parsed)) {
    return { items: [], error: 'response is not a JSON array' }
  }
  const items = []
  const seen = new Set()
  for (const rawItem of parsed) {
    const item = normalizeExtractedItem(rawItem)
    if (item === null) continue
    const key = `${item.category}\u0000${item.title.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    items.push(item)
    if (items.length >= limit) break
  }
  return { items, error: null }
}

/**
 * Persist validated extractions through the normal store path so credential
 * checks, review scheduling, and compression rules still apply. Automatic
 * screening is additive only: existing memories are never rewritten, and a
 * candidate that repeats an existing category + title or category + content is
 * skipped. Users (or the model's explicit memory tool calls) remain the only
 * way to edit an existing entry.
 *
 * @param {object} store
 * @param {object[]} items
 * @param {{ sessionId?: string }} [source]
 */
export async function saveExtractedMemories(store, items, source) {
  const results = []
  const list = Array.isArray(items) ? items : []
  for (const item of list) {
    try {
      if (typeof item.existingId === 'string' && item.existingId) {
        results.push({
          ok: false,
          skipped: true,
          code: 'ALREADY_COVERED',
          title: item.title || '',
          ...(item.existingId ? { existingId: item.existingId } : {}),
        })
        continue
      }
      const snapshot = store.snapshot()
      const titleMatch = snapshot.find(entry => entry.category === item.category
        && keyOf(entry.title) === keyOf(item.title))
      if (titleMatch) {
        results.push({ ok: false, skipped: true, code: 'ALREADY_COVERED', id: titleMatch.id, title: item.title || '' })
        continue
      }
      const itemContent = contentKeyOf(item.content)
      const contentMatch = snapshot.find(entry => entry.category === item.category
        && contentKeyOf(entry.content) === itemContent)
      if (contentMatch) {
        results.push({ ok: false, skipped: true, code: 'ALREADY_COVERED', id: contentMatch.id, title: item.title || '' })
        continue
      }
      const saved = await store.save({
        category: item.category,
        title: item.title,
        content: item.content,
        tags: item.tags,
        tier: item.tier,
      }, source)
      results.push({
        ok: true,
        id: saved.entry.id,
        created: saved.created === true,
        category: saved.entry.category,
        title: saved.entry.title,
        tier: saved.entry.tier,
      })
    } catch (error) {
      results.push({
        ok: false,
        title: item && item.title ? item.title : '',
        code: error && error.code ? String(error.code) : 'ERROR',
        message: error && error.message ? String(error.message) : String(error),
      })
    }
  }
  return results
}
