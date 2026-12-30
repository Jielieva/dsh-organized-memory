import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, inject, name } from '../index.js'

async function setup(t, config = {}) {
  const home = await fs.mkdtemp(join(tmpdir(), 'organized-memory-plugin-'))
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  const tools = []
  const sections = []
  const contexts = []
  const warnings = []
  const cleanups = []
  const events = {}
  const llmCalls = []
  let llmResponse = '[]'
  const llm = {
    stream(options) {
      llmCalls.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: llmResponse }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ctx = {
    llm,
    on(eventName, handler) {
      events[eventName] = handler
      return () => {
        if (events[eventName] === handler) delete events[eventName]
      }
    },
    logger: {
      warn: message => warnings.push(String(message)),
      error: message => warnings.push(`error: ${message}`),
      info() {},
    },
    tools: {
      register(definition) {
        tools.push(definition)
        return () => {
          const index = tools.indexOf(definition)
          if (index >= 0) tools.splice(index, 1)
        }
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section)
        return () => {
          const index = sections.indexOf(section)
          if (index >= 0) sections.splice(index, 1)
        }
      },
      context(context) {
        contexts.push(context)
        return () => {
          const index = contexts.indexOf(context)
          if (index >= 0) contexts.splice(index, 1)
        }
      },
    },
    get(serviceName) {
      return serviceName === 'profileContext' ? { home } : undefined
    },
    effect(callback) {
      const cleanup = callback()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return () => { if (typeof cleanup === 'function') cleanup() }
    },
  }
  await apply(ctx, config)
  return {
    home, tools, sections, contexts, warnings, events, ctx, llmCalls,
    setLlmResponse(value) { llmResponse = String(value) },
  }
}

test('exports the expected plugin shape and registers tool, guidance, and digest', async (t) => {
  assert.equal(name, 'organized-memory')
  assert.deepEqual(inject, ['tools', 'systemPrompt'])
  const { tools, sections, contexts, home } = await setup(t)
  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'memory')
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'memory:organized-guidance')
  assert.equal(sections[0].order, 9100)
  assert.equal(contexts.length, 1)
  assert.equal(contexts[0].name, 'memory:organized-digest')
  assert.equal(contexts[0].order, 300)
  assert.equal(contexts[0].required, false, 'the digest is optional runtime context by default')
  assert.equal(contexts[0].text(), '', 'empty memory contributes no digest')
  assert.match(sections[0].text, /memory/)
  assert.match(sections[0].text, /forgetting curve/i)
  assert.ok(home)
})

test('memory tool saves, searches, lists, gets, and deletes through the store', async (t) => {
  const { tools, contexts, home } = await setup(t)
  const tool = tools[0]
  const exec = {
    agent: { session: { id: 'session-1', header: { cwd: 'D:/work/demo' } } },
  }

  const saved = await tool.execute({
    action: 'save',
    category: 'preference',
    title: '回复偏好',
    content: '用户喜欢简洁、直接的中文回复',
    tags: ['语言', '风格'],
    tier: 'important',
  }, exec)
  assert.equal(saved.ok, true)
  assert.equal(saved.created, true)
  assert.match(saved.id, /^mem_/)
  assert.equal(saved.total, 1)
  assert.equal(saved.tier, 'important')
  assert.equal(saved.reviewCount, 0)
  assert.equal(saved.nextReviewAt.length > 0, true)

  const dataFile = join(home, 'plugins-data', 'dsh-organized-memory', 'memory.json')
  const raw = JSON.parse(await fs.readFile(dataFile, 'utf8'))
  assert.equal(raw.entries[0].source.sessionId, 'session-1')
  assert.equal(raw.entries[0].source.cwd, undefined, 'local working-directory paths are not persisted')

  const listed = await tool.execute({ action: 'list' }, exec)
  assert.equal(listed.ok, true)
  assert.equal(listed.count, 1)
  assert.equal(listed.memory.count, 1)
  assert.equal('maxEntries' in listed.memory, false, 'there is no hard entry cap')
  assert.equal(listed.entries[0].id, saved.id)
  assert.equal('content' in listed.entries[0], false)

  const searched = await tool.execute({ action: 'search', query: '简洁' }, exec)
  assert.equal(searched.ok, true)
  assert.equal(searched.entries[0].id, saved.id)
  assert.equal(searched.entries[0].content, '用户喜欢简洁、直接的中文回复')
  assert.equal(searched.entries[0].contentTruncated, false)

  const fetched = await tool.execute({ action: 'get', id: saved.id }, exec)
  assert.equal(fetched.entry.id, saved.id)
  assert.deepEqual(fetched.entry.tags, ['语言', '风格'])
  assert.equal(fetched.entry.reviewCount, 1, 'get counts as retrieval practice')
  assert.ok(fetched.review.retention > 0.99)

  const digest = contexts[0].text()
  assert.match(digest, /回复偏好/)
  assert.ok(digest.includes(saved.id))

  const updated = await tool.execute({
    action: 'save', id: saved.id, content: '用户喜欢简洁、直接的中文/英文回复',
  }, exec)
  assert.equal(updated.created, false)
  assert.equal(updated.content, '用户喜欢简洁、直接的中文/英文回复')

  const deleted = await tool.execute({ action: 'delete', id: saved.id }, exec)
  assert.equal(deleted.ok, true)
  assert.equal(deleted.remaining, 0)
  assert.equal(contexts[0].text(), '')

  await assert.rejects(() => tool.execute({ action: 'delete', id: saved.id }, exec), /no memory entry/)
  await assert.rejects(() => tool.execute({ action: 'save', category: 'nonsense', title: 'x', content: 'y' }, exec), /unknown category/)
  await assert.rejects(() => tool.execute({ action: 'get' }, exec), /requires id/)
})

test('configuration controls the tool name and prompt contributions while keeping entries uncapped', async (t) => {
  const { tools, sections, contexts } = await setup(t, {
    toolName: 'memory_bank',
    includeGuidance: false,
    includeDigest: false,
  })
  assert.equal(tools[0].name, 'memory_bank')
  assert.equal(sections.length, 0)
  assert.equal(contexts.length, 0)
  const listed = await tools[0].execute({ action: 'list' }, {})
  assert.equal(listed.memory.count, 0)
  assert.equal('maxEntries' in listed.memory, false)
})

test('keyword recall injects a recall context message before the model step', async (t) => {
  const { tools, events } = await setup(t)
  const tool = tools[0]
  await tool.execute({
    action: 'save', category: 'preference', title: '回复风格',
    content: '用户喜欢简洁直接的中文回复', tags: ['回复风格', '简洁'], tier: 'important',
  }, {})
  const original = {
    id: 'msg-1',
    role: 'user',
    content: [{ type: 'text', text: '以后回复请按照我的回复风格来' }],
    source: { kind: 'user' },
  }
  const decision = { kind: 'enter', messages: [original], startsRequestSeries: true }
  let nextCalls = 0
  const result = await events['agent/pre-step']({}, async () => {
    nextCalls += 1
    return decision
  })
  assert.equal(nextCalls, 1)
  assert.equal(result.kind, 'enter')
  assert.equal(result.startsRequestSeries, true, 'other decision fields survive recall injection')
  assert.equal(result.messages.length, 2)
  const recall = result.messages[1]
  assert.equal(recall.role, 'user')
  assert.equal(recall.source.kind, 'organized-memory')
  assert.equal(recall.source.form, 'recall')
  assert.match(recall.id, /^[0-9a-f-]{36}$/)
  assert.match(recall.content[0].text, /\[Memory recall\]/)
  assert.match(recall.content[0].text, /回复风格/)
  assert.ok(Object.isFrozen(recall), 'the fallback message is deeply frozen like a created message')
  const afterRecall = await tool.execute({ action: 'list' }, {})
  assert.equal(afterRecall.entries[0].reviewCount, 1, 'a keyword recall counts as a review')

  const unrelated = await events['agent/pre-step']({}, async () => ({
    kind: 'enter', messages: [{ ...original, content: [{ type: 'text', text: '今天天气不错' }] }],
  }))
  assert.equal(unrelated.messages.length, 1, 'unrelated messages add no recall context')
})

test('keyword recall and automatic screening can each be disabled by configuration', async (t) => {
  const { events } = await setup(t, { recallEnabled: false, autoExtract: false })
  assert.equal(events['agent/pre-step'], undefined)
  assert.equal(events['agent/turn-stopping'], undefined)
})

test('a missing or invalid tool name falls back to "memory"', async (t) => {
  const { tools } = await setup(t, { toolName: 'bad name!' })
  assert.equal(tools[0].name, 'memory')
})

test('digest can be marked required by configuration', async (t) => {
  const { contexts } = await setup(t, { requiredDigest: true })
  assert.equal(contexts[0].required, true)
})

test('memory tool merges entries, rejects credentials, and returns search previews', async (t) => {
  const { tools } = await setup(t)
  const tool = tools[0]
  const first = await tool.execute({
    action: 'save', category: 'preference', title: '编辑器', content: '使用 VS Code',
  }, {})
  const second = await tool.execute({
    action: 'save', category: 'preference', title: 'Vim 键位', content: '编辑器开启 Vim 键位',
  }, {})
  const merged = await tool.execute({ action: 'merge', id: first.id, mergeIds: [second.id] }, {})
  assert.equal(merged.ok, true)
  assert.equal(merged.action, 'merge')
  assert.equal(merged.entry.id, first.id)
  assert.deepEqual(merged.mergedIds, [second.id])
  assert.equal(merged.remaining, 1)
  assert.equal(merged.entry.content, '使用 VS Code\n编辑器开启 Vim 键位')

  await assert.rejects(
    () => tool.execute({ action: 'save', category: 'other', title: '密钥', content: 'sk-1234567890abcdefghijklmnop' }, {}),
    /credential/i,
  )
  assert.equal((await tool.execute({ action: 'list' }, {})).memory.count, 1, 'a refused save leaves memory unchanged')

  const long = '很长'.repeat(400)
  const saved = await tool.execute({ action: 'save', category: 'knowledge', title: '长条目', content: long }, {})
  const found = await tool.execute({ action: 'search', query: '长条目' }, {})
  assert.equal(found.entries[0].contentTruncated, true)
  assert.ok(found.entries[0].content.length <= 500)
  const full = await tool.execute({ action: 'get', id: saved.id }, {})
  assert.equal(full.entry.content, long)
})

test('a completed turn is automatically screened and tiered in the background', async (t) => {
  const { tools, events, llmCalls, setLlmResponse } = await setup(t, {
    recallEnabled: false,
    autoExtractMaxEntries: 2,
  })
  setLlmResponse(JSON.stringify([
    {
      category: 'preference',
      title: '回复风格',
      content: '用户喜欢简洁直接的中文回复，并偏好使用 PowerShell。',
      tags: ['回复风格', 'PowerShell'],
      tier: 'important',
      reason: '明确的长期偏好',
    },
  ]))
  const messages = [
    { id: 'sys', role: 'system', content: [{ type: 'text', text: 'system' }] },
  ]
  const agent = {
    session: {
      id: 'session-auto',
      deriveMessages() { return messages },
    },
    model: {
      current() { return { provider: 'deepseek', model: 'test-model' } },
    },
  }
  const result = await events['agent/pre-step']({ agent, turn: 1, step: 1, messages: [] }, async () => ({
    kind: 'enter', messages: [],
  }))
  assert.equal(result.kind, 'enter')
  messages.push(
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '我喜欢简洁直接的中文回复，以后也用 PowerShell。' }] },
    { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '好的，记住了。' }] },
  )
  events['agent/turn-stopping']({ agent, turn: 1, signal: new AbortController().signal })

  let listed = null
  for (let attempt = 0; attempt < 100; attempt += 1) {
    listed = await tools[0].execute({ action: 'list' }, {})
    if (listed.memory.count > 0) break
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(listed.memory.count, 1)
  assert.equal(listed.entries[0].title, '回复风格')
  assert.equal(listed.entries[0].tier, 'important')
  assert.equal(llmCalls.length, 1)
  assert.equal(llmCalls[0].provider, 'deepseek')
  assert.equal(llmCalls[0].model, 'test-model')
  assert.equal(llmCalls[0].purpose, 'organized-memory-extraction')
  assert.match(llmCalls[0].system, /memory screener/i)
  assert.match(llmCalls[0].messages[0].content[0].text, /我喜欢简洁直接的中文回复/)
  const found = await tools[0].execute({ action: 'search', query: '简洁' }, {})
  assert.equal(found.entries[0].category, 'preference')
  assert.equal(found.entries[0].source.sessionId, 'session-auto')
  assert.deepEqual(found.entries[0].tags, ['回复风格', 'PowerShell'])
})
