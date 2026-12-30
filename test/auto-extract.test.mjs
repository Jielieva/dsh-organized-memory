import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryStore } from '../lib/store.js'
import {
  buildExistingMemoryDigest,
  buildExtractionRequest,
  collectTurnTranscript,
  parseExtractionOutput,
  saveExtractedMemories,
} from '../lib/auto-extract.js'

test('turn transcripts keep only direct user and assistant text', () => {
  const messages = [
    { role: 'system', content: [{ type: 'text', text: 'system prompt' }] },
    { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '我喜欢 PowerShell。' }] },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: '好的，记住了。' },
        { type: 'tool-call', id: 'call-1', name: 'memory', arguments: '{}' },
      ],
    },
    { role: 'user', source: { kind: 'organized-memory', form: 'recall' }, content: [{ type: 'text', text: '[Memory recall] 旧记忆' }] },
    { role: 'tool', content: [{ type: 'text', text: 'tool output' }] },
  ]
  const result = collectTurnTranscript(messages, { maxMessages: 2, maxChars: 1000 })
  assert.equal(result.count, 2)
  assert.match(result.transcript, /User: 我喜欢 PowerShell。/)
  assert.match(result.transcript, /Assistant: 好的，记住了。/)
  assert.doesNotMatch(result.transcript, /system prompt|Memory recall|tool output|tool-call/)
})

test('turn transcripts stay bounded and keep the most recent messages', () => {
  const messages = []
  for (let index = 0; index < 6; index += 1) {
    messages.push({
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: `消息 ${index}` }],
    })
  }
  const result = collectTurnTranscript(messages, { maxMessages: 2, maxChars: 1000 })
  assert.equal(result.count, 2)
  assert.doesNotMatch(result.transcript, /消息 0/)
  assert.match(result.transcript, /消息 5/)
  const longMessages = messages.map((message, index) => ({
    ...message,
    content: [{ type: 'text', text: `消息 ${index} ${'内容'.repeat(100)}` }],
  }))
  const clipped = collectTurnTranscript(longMessages, { maxMessages: 6, maxChars: 500 })
  assert.ok(clipped.transcript.length <= 500)
  assert.ok(clipped.transcript.startsWith('…'))
})

test('existing-memory digest is high-tier first and bounded', () => {
  const entries = [
    { id: 'mem_temp', category: 'project', tier: 'temporary', title: '临时', content: '临时内容', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'mem_perm', category: 'identity', tier: 'permanent', title: '身份', content: '永久内容', updatedAt: '2025-01-01T00:00:00.000Z' },
    { id: 'mem_imp', category: 'rule', tier: 'important', title: '规则', content: '重要内容', updatedAt: '2026-01-02T00:00:00.000Z' },
  ]
  const digest = buildExistingMemoryDigest(entries, { maxEntries: 2 })
  assert.match(digest, /\[mem_perm\]/)
  assert.match(digest, /\[mem_imp\]/)
  assert.doesNotMatch(digest, /\[mem_temp\]/)
  assert.equal(buildExistingMemoryDigest([]), '')
})

test('extraction requests contain the transcript, existing memories, and tier rules', () => {
  const request = buildExtractionRequest({
    transcript: 'User: 我喜欢简洁回复。\n\nAssistant: 好的。',
    existingMemories: '- [mem_1] (preference, longterm) 回复: 简洁',
    maxEntries: 2,
  })
  assert.match(request.system, /temporary/)
  assert.match(request.system, /longterm/)
  assert.match(request.system, /important/)
  assert.match(request.system, /permanent/)
  assert.match(request.system, /Only a JSON array|ONLY a JSON array/)
  assert.match(request.user, /User: 我喜欢简洁回复。/)
  assert.match(request.user, /mem_1/)
  assert.match(request.user, /at most 2 memory entries/)
})

test('extraction output parsing handles fences, validates fields, and deduplicates', () => {
  const raw = '```json\n' + JSON.stringify([
    {
      category: 'preference',
      title: '回复风格',
      content: '用户喜欢简洁直接的中文回复。',
      tags: ['回复风格', '回复风格', '简洁'],
      tier: 'important',
      existingId: 'mem_1',
      reason: '长期偏好',
    },
    {
      category: 'not-a-category',
      title: '其他事实',
      content: '用户的项目叫星图。',
      tags: '项目, 星图',
      tier: 'bogus',
    },
    {
      category: 'preference',
      title: '回复风格',
      content: '重复条目',
      tier: 'permanent',
    },
    {
      category: 'project',
      title: '',
      content: '没有标题',
      tier: 'temporary',
    },
  ]) + '\n```'
  const parsed = parseExtractionOutput(raw, { maxEntries: 5 })
  assert.equal(parsed.error, null)
  assert.equal(parsed.items.length, 2)
  assert.deepEqual(parsed.items[0], {
    category: 'preference',
    title: '回复风格',
    content: '用户喜欢简洁直接的中文回复。',
    tags: ['回复风格', '简洁'],
    tier: 'important',
    existingId: 'mem_1',
  })
  assert.equal(parsed.items[1].category, 'other')
  assert.equal(parsed.items[1].tier, 'longterm')
  assert.deepEqual(parsed.items[1].tags, ['项目', '星图'])

  const limited = parseExtractionOutput(JSON.stringify([
    { category: 'identity', title: 'A', content: 'a' },
    { category: 'identity', title: 'B', content: 'b' },
    { category: 'identity', title: 'C', content: 'c' },
  ]), { maxEntries: 2 })
  assert.equal(limited.items.length, 2)
  assert.equal(limited.items[0].tier, 'longterm', 'an omitted tier defaults to longterm')

  assert.match(parseExtractionOutput('not json').error, /JSON/)
  assert.match(parseExtractionOutput('').error, /empty/)
  assert.match(parseExtractionOutput('{"foo":1}').error, /array/)
})

test('validated extractions only add new entries and never rewrite existing memories', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'organized-memory-auto-extract-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = createMemoryStore({ dir })
  await store.load()

  const parsed = parseExtractionOutput(JSON.stringify([
    {
      category: 'rule',
      title: '回复要简洁',
      content: '用户要求回答尽量简洁，不要铺垫。',
      tags: ['回复', '简洁'],
      tier: 'important',
    },
    {
      category: 'project',
      title: '星图项目',
      content: '用户正在做一个记忆星图插件。',
      tags: ['星图'],
      tier: 'temporary',
    },
  ]))
  const results = await saveExtractedMemories(store, parsed.items, { sessionId: 'session-1' })
  assert.equal(results.length, 2)
  assert.equal(results.every(result => result.ok), true)
  assert.equal(results[0].tier, 'important')
  assert.equal(results[1].tier, 'temporary')
  const first = store.snapshot().find(entry => entry.title === '回复要简洁')
  assert.ok(first)
  assert.equal(first.source.sessionId, 'session-1')
  assert.deepEqual(first.tags, ['回复', '简洁'])

  const existing = await saveExtractedMemories(store, [{
    category: 'rule',
    title: '回复要简洁',
    content: '用户要求回答简洁，并只用中文。',
    tags: ['回复', '简洁', '中文'],
    tier: 'important',
    existingId: first.id,
  }], { sessionId: 'session-2' })
  assert.equal(existing[0].ok, false)
  assert.equal(existing[0].skipped, true)
  assert.equal(existing[0].code, 'ALREADY_COVERED')
  assert.equal(store.get(first.id).content, '用户要求回答尽量简洁，不要铺垫。')
  assert.equal(store.get(first.id).tier, 'important', 'automatic screening does not change an existing tier')
  assert.equal(store.stats().count, 2)

  const sameTitle = await saveExtractedMemories(store, [{
    category: 'rule',
    title: '回复要简洁',
    content: '另一条内容，但标题与已有条目相同。',
    tags: [],
    tier: 'permanent',
  }])
  assert.equal(sameTitle[0].skipped, true)
  assert.equal(store.stats().count, 2, 'same category and title is skipped instead of overwritten')

  const sameContent = await saveExtractedMemories(store, [{
    category: 'rule',
    title: '另一个标题',
    content: '用户要求回答尽量简洁，不要铺垫。',
    tags: [],
    tier: 'permanent',
  }])
  assert.equal(sameContent[0].skipped, true)
  assert.equal(store.stats().count, 2, 'same category and content is skipped instead of duplicated')

  const secret = await saveExtractedMemories(store, [{
    category: 'other',
    title: '密钥',
    content: 'sk-1234567890abcdefghijklmnop',
    tags: [],
    tier: 'important',
  }])
  assert.equal(secret[0].ok, false)
  assert.equal(secret[0].code, 'SECRET_DETECTED')
  assert.equal(store.stats().count, 2)

  const missingId = await saveExtractedMemories(store, [{
    category: 'other',
    title: '无效来源',
    content: '这条记忆引用了不存在的旧 id。',
    tags: [],
    tier: 'longterm',
    existingId: 'mem_missing',
  }])
  assert.equal(missingId[0].skipped, true)
  assert.equal(store.stats().count, 2, 'an item that claims to update an existing entry is skipped')
})
