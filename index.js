/**
 * organized-memory — organized cross-session long-term memory for DeepSeek Harness.
 *
 * Host plugin. It contributes:
 *   - one model-facing `memory` tool (save / search / list / get / merge / delete),
 *   - a short system-prompt guide on when and how to curate memory,
 *   - a dynamic runtime-context digest of the memory, shared by every conversation,
 *   - the browser <-> Host RPC endpoints behind the Web "Memory" page.
 *
 * Only Node.js built-ins and this package's own modules are imported, so the
 * plugin does not depend on optional peer packages being present in the
 * profile.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  CATEGORY_IDS,
  MemoryError,
  createMemoryStore,
} from './lib/store.js'
import { installMemoryRpc } from './lib/rpc.js'
import { collectDirectUserText, recallEntries, renderRecall } from './lib/recall.js'
import {
  buildExistingMemoryDigest,
  buildExtractionRequest,
  collectTurnTranscript,
  parseExtractionOutput,
  saveExtractedMemories,
} from './lib/auto-extract.js'
import { TIER_IDS, normalizeTier } from './lib/tiers.js'

export const name = 'organized-memory'
export const inject = ['tools', 'systemPrompt']

const DEFAULTS = {
  briefMaxChars: 3500,
  toolName: 'memory',
  includeDigest: true,
  includeGuidance: true,
  requiredDigest: false,
  autoTidy: true,
  autoCompress: true,
  compressTriggerEntries: 800,
  compressMaxTier: 'temporary',
  autoForget: true,
  forgetRetention: 0.05,
  promoteAfterReviews: 3,
  recallEnabled: true,
  recallMaxEntries: 3,
  recallMaxChars: 1200,
  recallMinScore: 5,
  autoExtract: true,
  autoExtractMaxEntries: 3,
  autoExtractMaxMessages: 12,
  autoExtractMaxChars: 6000,
  autoExtractMinChars: 24,
  autoExtractTimeoutMs: 30000,
}

const DATA_DIR_NAME = 'dsh-organized-memory'

const TOOL_PARAMETERS = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['save', 'search', 'list', 'get', 'delete', 'merge'],
      description: 'What to do: "save" creates or updates an entry; "search" finds entries and returns content previews; "list" returns the compact index; "get" reads one entry; "delete" removes one entry; "merge" folds one or more entries into a target entry.',
    },
    id: {
      type: 'string',
      description: 'Entry id. Required for "get", "delete", and "merge" (the target); optional for "save" to update that entry (only the provided fields change).',
    },
    mergeIds: {
      type: 'array',
      items: { type: 'string' },
      description: 'For "merge": ids of entries to fold into the target id. Their content and tags are combined into the target and the source entries are removed.',
    },
    category: {
      type: 'string',
      enum: CATEGORY_IDS,
      description: 'Category: identity (who the user is and their background), preference (stable preferences and habits), rule (standing rules and requests), project (projects, goals, and decisions), knowledge (reusable facts and procedures), other. Required when creating an entry; also filters "search" and "list".',
    },
    tier: {
      type: 'string',
      enum: TIER_IDS,
      description: 'Memory tier: temporary (short-lived; forgotten after about 6 days without a review), longterm (default; fades after about 6 weeks without a review), important (never automatically forgotten), permanent (never forgotten and never scheduled for review). A review (get, keyword recall, or an update) strengthens the entry and pushes its next review further out; temporary entries graduate to longterm after 3 reviews. Also filters "search" and "list".',
    },
    title: {
      type: 'string',
      description: 'Short subject label (required when creating; at most 120 characters). An existing entry in the same category with the same title is updated instead of duplicated.',
    },
    content: {
      type: 'string',
      description: 'The fact itself, short and self-contained (required when creating; at most 2000 characters).',
    },
    tags: {
      type: 'array',
      items: { type: 'string' },
      description: 'Optional retrieval keywords (at most 8 tags, each at most 32 characters). Supplying tags replaces the entry\'s tags. Tags also wake this memory when a later user message mentions them.',
    },
    importance: {
      type: 'integer',
      description: 'Deprecated legacy alias for tier: 1-2 maps to temporary, 3 to longterm, 4 to important, 5 to permanent. Prefer tier.',
    },
    query: {
      type: 'string',
      description: 'Search words; every word must match the title, content, tags, or category. Omit to rank entries by tier and recency.',
    },
    tag: {
      type: 'string',
      description: 'Filter "search" to entries carrying this exact tag (case-insensitive).',
    },
    limit: {
      type: 'integer',
      description: 'Maximum results: "search" allows 1-20 (default 5); "list" allows 1-200 (default 50).',
    },
  },
  required: ['action'],
  additionalProperties: false,
}

function boundedInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function resolveDshHome(ctx) {
  try {
    const profile = typeof ctx.get === 'function' ? ctx.get('profileContext') : undefined
    if (profile !== null && typeof profile === 'object' && typeof profile.home === 'string' && profile.home.trim()) {
      return profile.home.trim()
    }
  } catch {}
  const env = process.env.DSH_HOME
  if (typeof env === 'string' && env.trim()) return env.trim()
  return join(homedir(), '.dsh')
}

function sessionSource(exec) {
  try {
    const sessionId = exec?.agent?.session?.id
    if (typeof sessionId === 'string' && sessionId) return { sessionId }
  } catch {}
  return undefined
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key])
    Object.freeze(value)
  }
  return value
}

function guideText(toolName) {
  return [
    '[Cross-session memory]',
    `You have a shared long-term memory maintained by the organized-memory plugin. When non-empty, a compact digest of it is included in your session context; the \`${toolName}\` tool reads and edits the memory.`,
    '- Save durable facts that will help in later conversations: who the user is, stable preferences, standing rules or requests, active projects and decisions, and reusable knowledge. Keep entries short, self-contained facts, and prefer updating or merging existing entries over creating duplicates.',
    '- Choose a tier when saving: temporary (short-lived context; fades after about 6 days without a review), longterm (default; durable but eventually fades if unreviewed), important (never automatically forgotten), permanent (never forgotten and never scheduled for review).',
    '- The store follows a forgetting curve: each entry has a retention strength that decays over time. Retrieval strengthens it: keyword recall, "get", and updates count as reviews and push the next review further out. Temporary entries graduate to longterm after repeated reviews (3 by default); faded longterm entries are demoted to temporary before being forgotten. Entries forgotten automatically are kept in memory-archive.json.',
    '- Tags and titles are wake keywords: choose specific tags. When a later user message mentions a tag, a title term, or an explicit #keyword, the matching memories are recalled automatically for that step.',
    '- Equivalent entries are merged automatically; when the entry count reaches the compression threshold (default 800), low-tier entries (temporary, or temporary + longterm when configured) are compressed into grouped entries. There is no hard entry cap; you can still tidy, edit, or delete entries explicitly.',
    '- A background screener also reviews each completed turn and may save new tiered memories automatically. It only adds entries and never rewrites existing ones; do not duplicate memory entries it already created. Use the memory tool for explicit user requests, corrections, or when the user asks you to remember/forget something.',
    '- Memory can be stale or incomplete. When a task depends on it, verify with the memory tool; if the user\'s current statement conflicts with memory, trust the current statement and update the memory.',
  ].join('\n')
}

function toolDescription(toolName) {
  return `Shared long-term memory persisting across all conversations, organized by category. New sessions automatically receive a compact digest of this memory. Keep it useful and tidy:\n`
    + `- "search" existing entries before saving; returns matching entries with content previews (use "get" for full content). Optional query, category, and tag filters.\n`
    + `- "save" creates an entry or updates one. Without id, an entry with the same category + title is updated instead of duplicated; with id, only the provided fields change. Creating requires category, title, and content.\n`
    + `- "merge" folds one or more entries (mergeIds) into a target id, combining content and tags and removing the sources. Pass title/content/category/tags/tier to set the final values.\n`
    + `- "list" returns the compact index (id, category, title, tags, tier, next review); "get" reads one entry by id and counts as a review; "delete" removes one entry by id.\n`
    + `Tiers and the forgetting curve: temporary fades after about 6 days without a review; longterm is demoted after about 6 weeks without a review and then forgotten about 6 days later; important is never automatically forgotten; permanent is never forgotten or scheduled for review. Keyword recall and "get"/updates are reviews that strengthen an entry and push its next review further out; temporary graduates to longterm after repeated reviews (3 by default). Forgotten entries are archived in memory-archive.json.\n`
    + `Tags and titles are recall keywords: when a later user message mentions a tag or title term (or an explicit #keyword), matching memories are recalled automatically.\n`
    + `Equivalent entries are merged automatically, and when the entry count reaches the compression threshold low-tier entries (temporary, or temporary + longterm when configured) are compressed into grouped entries. There is no hard entry cap; only save durable facts useful in future conversations. Never save passwords, API keys, tokens, or other secrets: the memory store refuses credential-like content. Do not save ephemeral context or raw conversation dumps.\n`
    + `The digest can be stale: if the user's current statement conflicts with it, trust the current statement and update the entry. A background screener also adds new tiered memories automatically after each completed turn (it never rewrites existing entries); do not duplicate those entries.`
}

export async function apply(ctx, rawConfig) {
  const config = rawConfig !== null && typeof rawConfig === 'object' && !Array.isArray(rawConfig) ? rawConfig : {}
  const briefMaxChars = boundedInt(config.briefMaxChars, DEFAULTS.briefMaxChars, 600, 12000)
  const includeDigest = config.includeDigest !== false
  const includeGuidance = config.includeGuidance !== false
  const requiredDigest = config.requiredDigest === true
  const autoTidy = config.autoTidy !== false
  const autoCompress = config.autoCompress !== false
  const compressTriggerEntries = boundedInt(config.compressTriggerEntries, DEFAULTS.compressTriggerEntries, 10, 100000)
  let compressMaxTier = normalizeTier(config.compressMaxTier) === 'longterm' ? 'longterm' : 'temporary'
  if (config.compressMaxTier === undefined && config.compressImportanceMax !== undefined) {
    compressMaxTier = boundedInt(config.compressImportanceMax, 2, 1, 5) >= 3 ? 'longterm' : 'temporary'
  }
  const autoForget = config.autoForget !== false
  const rawForgetRetention = Number(config.forgetRetention)
  const forgetRetention = Number.isFinite(rawForgetRetention)
    ? Math.min(0.5, Math.max(0.0001, rawForgetRetention))
    : DEFAULTS.forgetRetention
  const promoteAfterReviews = boundedInt(config.promoteAfterReviews, DEFAULTS.promoteAfterReviews, 0, 10)
  const recallEnabled = config.recallEnabled !== false
  const recallMaxEntries = boundedInt(config.recallMaxEntries, DEFAULTS.recallMaxEntries, 1, 10)
  const recallMaxChars = boundedInt(config.recallMaxChars, DEFAULTS.recallMaxChars, 400, 6000)
  const recallMinScore = boundedInt(config.recallMinScore, DEFAULTS.recallMinScore, 1, 50)
  const autoExtract = config.autoExtract !== false
  const autoExtractMaxEntries = boundedInt(config.autoExtractMaxEntries, DEFAULTS.autoExtractMaxEntries, 1, 10)
  const autoExtractMaxMessages = boundedInt(config.autoExtractMaxMessages, DEFAULTS.autoExtractMaxMessages, 2, 40)
  const autoExtractMaxChars = boundedInt(config.autoExtractMaxChars, DEFAULTS.autoExtractMaxChars, 500, 20000)
  const autoExtractMinChars = boundedInt(config.autoExtractMinChars, DEFAULTS.autoExtractMinChars, 10, 500)
  const autoExtractTimeoutMs = boundedInt(config.autoExtractTimeoutMs, DEFAULTS.autoExtractTimeoutMs, 5000, 120000)
  const autoExtractProvider = typeof config.autoExtractProvider === 'string' ? config.autoExtractProvider.trim() : ''
  const autoExtractModel = typeof config.autoExtractModel === 'string' ? config.autoExtractModel.trim() : ''
  const autoExtractRouteOverride = autoExtractProvider && autoExtractModel
    ? { provider: autoExtractProvider, model: autoExtractModel }
    : null
  const rawToolName = typeof config.toolName === 'string' ? config.toolName.trim() : ''
  const toolName = /^[A-Za-z][A-Za-z0-9_-]{1,48}$/.test(rawToolName) ? rawToolName : DEFAULTS.toolName

  const log = (level, message) => {
    try {
      const logger = ctx.logger
      if (logger !== null && typeof logger === 'object' && typeof logger[level] === 'function') {
        logger[level](message)
      } else if (logger !== null && typeof logger === 'object' && typeof logger.warn === 'function') {
        logger.warn(message)
      } else {
        console.warn(message)
      }
    } catch {}
  }

  const dir = join(resolveDshHome(ctx), 'plugins-data', DATA_DIR_NAME)
  const store = createMemoryStore({
    dir,
    briefMaxChars,
    autoTidy,
    autoCompress,
    compressTriggerEntries,
    compressMaxTier,
    autoForget,
    forgetRetention,
    promoteAfterReviews,
    onWarn: message => log('warn', `organized-memory: ${message}`),
  })

  try {
    const loaded = await store.load()
    if (loaded?.recovered) {
      log('warn', `organized-memory: started with an empty memory; the unreadable file was kept${loaded.backup ? ` at ${loaded.backup}` : ''}`)
    }
  } catch (error) {
    log('error', `organized-memory: could not load ${store.file}: ${error?.message ?? String(error)}. The memory tool retries loading on its next call.`)
  }

  try {
    installMemoryRpc({ ctx, store, log })
  } catch (error) {
    log('warn', `organized-memory: could not install the memory page RPC channel: ${error?.message ?? String(error)}`)
  }

  const autoExtractTurnStarts = new Map()
  const autoExtractQueues = new Map()
  const autoExtractControllers = new Set()
  const autoExtractWarnings = new Set()
  let autoExtractDisposed = false

  const warnAutoExtractOnce = (key, message) => {
    if (autoExtractWarnings.has(key)) return
    autoExtractWarnings.add(key)
    log('warn', `organized-memory: ${message}`)
  }

  const resolveLlmService = () => {
    try {
      if (ctx.llm && typeof ctx.llm.stream === 'function') return ctx.llm
    } catch {}
    try {
      const service = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
      if (service && typeof service.stream === 'function') return service
    } catch {}
    return null
  }

  const agentRouteOf = agent => {
    try {
      const model = agent && agent.model
      if (model && typeof model.current === 'function') {
        const selection = model.current()
        if (selection && typeof selection.provider === 'string' && selection.provider
          && typeof selection.model === 'string' && selection.model) {
          return { provider: selection.provider, model: selection.model }
        }
      }
    } catch {}
    try {
      const options = agent && agent.options
      if (options && typeof options.provider === 'string' && options.provider
        && typeof options.model === 'string' && options.model) {
        return { provider: options.provider, model: options.model }
      }
    } catch {}
    return null
  }

  const recordTurnStart = payload => {
    if (!autoExtract || !payload) return
    try {
      const session = payload.agent && payload.agent.session
      if (!session || typeof session.deriveMessages !== 'function' || !Number.isInteger(payload.turn)) return
      const sessionId = typeof session.id === 'string' ? session.id : ''
      if (!sessionId) return
      const existing = autoExtractTurnStarts.get(sessionId)
      if (existing && existing.turn === payload.turn) return
      const messages = session.deriveMessages()
      autoExtractTurnStarts.set(sessionId, {
        turn: payload.turn,
        count: Array.isArray(messages) ? messages.length : 0,
      })
    } catch (error) {
      warnAutoExtractOnce('track', `could not inspect the start of a turn: ${error?.message ?? String(error)}`)
    }
  }

  const runAutoExtract = async ({ turn, route, transcript, source }) => {
    if (autoExtractDisposed) return
    const llm = resolveLlmService()
    if (!llm) {
      warnAutoExtractOnce('llm', 'no LLM service is available; automatic memory screening is paused')
      return
    }
    try {
      await store.load()
      try {
        await store.maintain()
      } catch (error) {
        log('warn', `organized-memory: forgetting-curve maintenance before automatic screening failed: ${error?.message ?? String(error)}`)
      }
      if (autoExtractDisposed) return
      const existingDigest = buildExistingMemoryDigest(store.snapshot())
      const request = buildExtractionRequest({
        transcript,
        existingMemories: existingDigest,
        maxEntries: autoExtractMaxEntries,
      })
      const controller = new AbortController()
      autoExtractControllers.add(controller)
      let timedOut = false
      const timeout = setTimeout(() => {
        timedOut = true
        try { controller.abort() } catch {}
      }, autoExtractTimeoutMs)
      if (typeof timeout.unref === 'function') timeout.unref()
      try {
        const stream = llm.stream({
          provider: route.provider,
          model: route.model,
          system: request.system,
          messages: [{ role: 'user', content: [{ type: 'text', text: request.user }] }],
          maxTokens: 1200,
          temperature: 0,
          signal: controller.signal,
          purpose: 'organized-memory-extraction',
          sessionId: source.sessionId,
        })
        let output = ''
        let finish = ''
        for await (const chunk of stream) {
          if (!chunk || typeof chunk !== 'object') continue
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
          else if (chunk.type === 'finish') {
            finish = chunk.reason && typeof chunk.reason.kind === 'string' ? chunk.reason.kind : ''
          }
        }
        if (autoExtractDisposed) return
        if (timedOut) {
          warnAutoExtractOnce('timeout', `automatic memory screening timed out after ${autoExtractTimeoutMs}ms`)
          return
        }
        if (finish === 'error' || finish === 'aborted') {
          warnAutoExtractOnce('finish', `automatic memory screening did not finish (${finish})`)
          return
        }
        if (!output.trim()) return
        const parsed = parseExtractionOutput(output, { maxEntries: autoExtractMaxEntries })
        if (parsed.error) {
          warnAutoExtractOnce('parse', `automatic memory screening returned ${parsed.error}`)
          return
        }
        if (parsed.items.length === 0) return
        const results = await saveExtractedMemories(store, parsed.items, source)
        const saved = results.filter(result => result.ok)
        if (saved.length > 0) {
          log('info', `organized-memory: automatically screened and saved ${saved.length} ${saved.length === 1 ? 'memory' : 'memories'} from turn ${turn}`)
        }
        for (const result of results) {
          if (!result.ok && !result.skipped) {
            log('warn', `organized-memory: an automatically screened memory was not saved (${result.code || 'ERROR'}): ${result.message || ''}`)
          }
        }
      } catch (error) {
        if (error && error.name === 'AbortError') return
        if (autoExtractDisposed) return
        warnAutoExtractOnce('stream', `automatic memory screening failed: ${error?.message ?? String(error)}`)
      } finally {
        clearTimeout(timeout)
        autoExtractControllers.delete(controller)
      }
    } catch (error) {
      if (autoExtractDisposed) return
      warnAutoExtractOnce('run', `automatic memory screening failed: ${error?.message ?? String(error)}`)
    }
  }

  const captureTurn = payload => {
    if (!autoExtract || autoExtractDisposed) return
    try {
      const agent = payload && payload.agent
      const session = agent && agent.session
      if (!session || typeof session.deriveMessages !== 'function') return
      const sessionId = typeof session.id === 'string' ? session.id : ''
      if (!sessionId) return
      const turn = Number.isInteger(payload.turn) ? payload.turn : null
      const start = autoExtractTurnStarts.get(sessionId) || null
      if (start && turn !== null && start.turn === turn) autoExtractTurnStarts.delete(sessionId)
      const messages = session.deriveMessages()
      if (!Array.isArray(messages)) return
      const slice = start ? messages.slice(Math.min(Math.max(0, start.count), messages.length)) : messages
      const extracted = collectTurnTranscript(slice, {
        maxMessages: autoExtractMaxMessages,
        maxChars: autoExtractMaxChars,
      })
      if (extracted.count === 0 || extracted.transcript.length < autoExtractMinChars) return
      const route = autoExtractRouteOverride || agentRouteOf(agent)
      if (!route) {
        warnAutoExtractOnce('route', 'no model route is available for automatic memory screening')
        return
      }
      const source = { sessionId }
      const previous = autoExtractQueues.get(sessionId) || Promise.resolve()
      const task = previous.catch(() => {}).then(() => runAutoExtract({
        turn,
        route,
        transcript: extracted.transcript,
        source,
      }))
      autoExtractQueues.set(sessionId, task)
      task.catch(error => {
        warnAutoExtractOnce('task', `automatic memory screening failed: ${error?.message ?? String(error)}`)
      }).finally(() => {
        if (autoExtractQueues.get(sessionId) === task) autoExtractQueues.delete(sessionId)
      })
    } catch (error) {
      warnAutoExtractOnce('capture', `could not prepare automatic memory screening: ${error?.message ?? String(error)}`)
    }
  }

  if (autoExtract && (autoExtractProvider || autoExtractModel) && !autoExtractRouteOverride) {
    log('warn', 'organized-memory: autoExtractProvider and autoExtractModel must be set together; falling back to the session route')
  }
  if (autoExtract && typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      autoExtractDisposed = true
      for (const controller of autoExtractControllers) {
        try { controller.abort() } catch {}
      }
      autoExtractControllers.clear()
      autoExtractTurnStarts.clear()
    })
  }

  let createRecallUserMessage = null
  try {
    const llmModule = await import('@deepseek-ai/dsh-llm')
    if (llmModule && typeof llmModule.createUserMessage === 'function') {
      createRecallUserMessage = llmModule.createUserMessage
    }
  } catch {}
  const buildRecallMessage = text => {
    const content = [{ type: 'text', text }]
    const source = { kind: 'organized-memory', form: 'recall' }
    if (createRecallUserMessage !== null) return createRecallUserMessage({ content, source })
    return deepFreeze(structuredClone({ id: randomUUID(), role: 'user', content, source }))
  }
  if ((recallEnabled || autoExtract) && typeof ctx.on === 'function') {
    let recallWarned = false
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (autoExtract) recordTurnStart(payload)
      if (!recallEnabled) return decision
      if (!decision || decision.kind !== 'enter') return decision
      try {
        if (!Array.isArray(decision.messages) || decision.messages.length === 0) return decision
        const text = collectDirectUserText(decision.messages)
        if (!text) return decision
        await store.load()
        try {
          await store.maintain()
        } catch (error) {
          if (!recallWarned) {
            recallWarned = true
            log('warn', `organized-memory: forgetting-curve maintenance failed: ${error?.message ?? String(error)}`)
          }
        }
        const result = recallEntries(store.snapshot(), text, {
          maxEntries: recallMaxEntries,
          minScore: recallMinScore,
        })
        if (result.matches.length === 0) return decision
        const recallText = renderRecall(result.matches, { total: result.total, maxChars: recallMaxChars })
        if (!recallText) return decision
        try {
          await store.reviewMany(result.matches.map(entry => entry.id))
        } catch (error) {
          if (!recallWarned) {
            recallWarned = true
            log('warn', `organized-memory: could not record recall review: ${error?.message ?? String(error)}`)
          }
        }
        return { ...decision, messages: [...decision.messages, buildRecallMessage(recallText)] }
      } catch (error) {
        if (!recallWarned) {
          recallWarned = true
          log('warn', `organized-memory: keyword recall failed: ${error?.message ?? String(error)}`)
        }
        return decision
      }
    })
  }
  if (autoExtract && typeof ctx.on === 'function') {
    ctx.on('agent/turn-stopping', captureTurn)
  }

  const disposeTool = ctx.tools.register({
    name: toolName,
    description: toolDescription(toolName),
    parameters: TOOL_PARAMETERS,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const input = args !== null && typeof args === 'object' ? args : {}
      // Retry a load that failed at activation so the tool can recover without a restart.
      await store.load()
      // Time may have passed since the last access; apply the forgetting curve first.
      try {
        await store.maintain()
      } catch (error) {
        log('warn', `organized-memory: forgetting-curve maintenance failed: ${error?.message ?? String(error)}`)
      }
      switch (input.action) {
        case 'save': {
          const result = await store.save({
            id: input.id,
            category: input.category,
            title: input.title,
            content: input.content,
            tags: input.tags,
            tier: input.tier,
            importance: input.importance,
          }, sessionSource(exec))
          const entry = result.entry
          return {
            ok: true,
            action: 'save',
            created: result.created,
            updated: !result.created,
            tidyMerged: result.tidyMerged || 0,
            compressed: result.compressed || 0,
            id: entry.id,
            category: entry.category,
            title: entry.title,
            content: entry.content,
            tags: entry.tags,
            tier: entry.tier,
            reviewCount: entry.reviewCount,
            lastReviewedAt: entry.lastReviewedAt,
            nextReviewAt: entry.nextReviewAt,
            updatedAt: entry.updatedAt,
            message: result.created
              ? 'Saved a new memory entry.'
              : 'Updated the existing entry in place instead of duplicating it.',
            total: store.stats().count,
          }
        }
        case 'search': {
          const result = store.search({
            query: input.query,
            category: input.category,
            tag: input.tag,
            tier: input.tier,
            limit: input.limit,
          })
          const preview = text => (text.length > 500 ? `${text.slice(0, 499)}…` : text)
          return {
            ok: true,
            action: 'search',
            total: result.total,
            count: result.entries.length,
            entries: result.entries.map(entry => ({
              ...entry,
              content: preview(entry.content),
              contentTruncated: entry.content.length > 500,
            })),
          }
        }
        case 'list': {
          const result = store.list({ category: input.category, tier: input.tier, limit: input.limit })
          const memory = store.stats()
          return {
            ok: true,
            action: 'list',
            total: result.total,
            count: result.entries.length,
            entries: result.entries,
            memory: {
              count: memory.count,
              byCategory: memory.byCategory,
              byTier: memory.byTier,
              dueCount: memory.dueCount,
              revision: memory.revision,
              updatedAt: memory.updatedAt,
            },
          }
        }
        case 'get': {
          if (typeof input.id !== 'string' || !input.id.trim()) {
            throw new MemoryError('action "get" requires id', 'INVALID_INPUT')
          }
          const existing = store.get(input.id)
          if (existing === null) throw new MemoryError(`no memory entry with id "${input.id}"`, 'NOT_FOUND')
          // Reading an entry is retrieval practice: strengthen it and push its next review out.
          await store.reviewMany([existing.id])
          const entry = store.get(existing.id) ?? existing
          return { ok: true, action: 'get', entry, review: store.reviewInfo(entry) }
        }
        case 'delete': {
          if (typeof input.id !== 'string' || !input.id.trim()) {
            throw new MemoryError('action "delete" requires id', 'INVALID_INPUT')
          }
          const result = await store.remove(input.id)
          return {
            ok: true,
            action: 'delete',
            id: input.id.trim(),
            deleted: {
              id: result.removed.id,
              category: result.removed.category,
              title: result.removed.title,
            },
            remaining: result.remaining,
          }
        }
        case 'merge': {
          if (typeof input.id !== 'string' || !input.id.trim()) {
            throw new MemoryError('action "merge" requires id (the target entry)', 'INVALID_INPUT')
          }
          const result = await store.merge({
            id: input.id,
            mergeIds: input.mergeIds,
            category: input.category,
            title: input.title,
            content: input.content,
            tags: input.tags,
            tier: input.tier,
            importance: input.importance,
          })
          return {
            ok: true,
            action: 'merge',
            entry: result.entry,
            mergedIds: result.mergedIds,
            remaining: result.remaining,
            tidyMerged: result.tidyMerged || 0,
            compressed: result.compressed || 0,
            message: `Merged ${result.mergedIds.length} entr${result.mergedIds.length === 1 ? 'y' : 'ies'} into ${result.entry.id}.`,
          }
        }
        default:
          throw new MemoryError(`unknown action "${String(input.action)}"; use save, search, list, get, merge, or delete`, 'INVALID_ACTION')
      }
    },
  })
  if (typeof disposeTool === 'function' && typeof ctx.effect === 'function') {
    // `register` is already effect-owned by the calling context; keep the
    // returned disposer as a safety net for loaders that do not track it.
    let disposed = false
    ctx.effect(() => () => {
      if (disposed) return
      disposed = true
      try { disposeTool() } catch {}
    })
  }

  if (includeGuidance && typeof ctx.systemPrompt.section === 'function') {
    ctx.systemPrompt.section({
      name: 'memory:organized-guidance',
      order: 9100,
      interpolate: false,
      text: guideText(toolName),
    })
  }

  if (includeDigest) {
    if (typeof ctx.systemPrompt.context === 'function') {
      let warned = false
      ctx.systemPrompt.context({
        name: 'memory:organized-digest',
        order: 300,
        required: requiredDigest,
        interpolate: false,
        text: () => {
          try {
            return store.digest()
          } catch (error) {
            if (!warned) {
              warned = true
              log('warn', `organized-memory: memory digest unavailable: ${error?.message ?? String(error)}`)
            }
            return ''
          }
        },
      })
    } else {
      log('warn', 'organized-memory: this DeepSeek Harness version has no systemPrompt.context(); the memory tool and prompt guidance still work, but new sessions will not receive the automatic digest.')
    }
  }
}
